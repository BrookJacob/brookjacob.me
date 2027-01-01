/**
 * Instant Preview Cache Hook for Interactive Studios
 *
 * Paints the last rendered studio output immediately from IndexedDB (`outputPreviews`)
 * while the source image decodes and the Web Worker recomputes full interactive buffers
 * (layers, hit-test maps, stats, export geometry) in the background.
 *
 * - Never mutates `outputCanvasRef` (renders as an isolated `<img>` until live output arrives),
 *   so exports, eyedroppers, and paint tools never read stale cached pixels.
 * - Automatically skips restore when opened with `initialImageSrc` or `?handoff=1`.
 * - Encodes downscaled WebP previews off the hot path (debounced + idle callback) and flushes
 *   on `visibilitychange` / `pagehide` so Chrome Memory Saver discards keep the latest preview.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  clearOutputPreview,
  loadOutputPreview,
  saveOutputPreview,
} from './studioPhotoDraftDb';

export const DEFAULT_PREVIEW_DEBOUNCE_MS = 1000;
export const DEFAULT_MAX_PREVIEW_DIMENSION = 1200;
const PREVIEW_WEBP_QUALITY = 0.86;

export interface CachedStudioPreview {
  /** Object URL backed by the cached IndexedDB preview Blob. */
  url: string;
  /** Logical output canvas width in pixels (matches live canvas aspect ratio). */
  width: number;
  /** Logical output canvas height in pixels (matches live canvas aspect ratio). */
  height: number;
}

export interface UseStudioPreviewCacheParams {
  /** Unique IndexedDB key per studio (e.g. `'quantization'`, `'pastel-chalk'`). Omit to disable. */
  studioKey?: string;
  /** Ref to the live output `<canvas>` to capture previews from. */
  outputCanvasRef: RefObject<HTMLCanvasElement | null>;
  /** True once the studio has rendered live worker output onto `outputCanvasRef`. */
  hasLiveOutput: boolean;
  /** True while the worker is actively computing (defers encoding until settled). */
  isProcessing?: boolean;
  /** Monotonic counter/token that changes whenever `outputCanvasRef` is repainted. */
  renderToken: number;
  /** Disable restoring cached preview (e.g. when `initialImageSrc` is provided). */
  disableRestore?: boolean;
  /** Debounce delay in ms before encoding & persisting preview. */
  debounceMs?: number;
  /** Maximum pixel dimension (longest edge) for the stored preview image. */
  maxPreviewDimension?: number;
  /** Skip encoding/persisting previews while displaying transient diagnostic overlays (e.g. heatmaps). */
  skipEncoding?: boolean;
}

export interface StudioPreviewCacheHandle {
  /** Active cached preview to display while `!hasLiveOutput`, or `null` once live output is ready. */
  cachedPreview: CachedStudioPreview | null;
  /** Clear any cached preview from memory and IndexedDB (e.g. on Reset or source replacement). */
  clearPreview: () => void;
}

/** Pure aspect-preserving resize helper for lightweight preview encoding. */
export function computePreviewDimensions(
  width: number,
  height: number,
  maxDim: number = DEFAULT_MAX_PREVIEW_DIMENSION
): { width: number; height: number } {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { width: 0, height: 0 };
  }
  const safeMax = Number.isFinite(maxDim) && maxDim > 0 ? maxDim : DEFAULT_MAX_PREVIEW_DIMENSION;
  const longest = Math.max(width, height);
  if (longest <= safeMax) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = safeMax / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function isHandoffUrl(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('handoff') === '1';
  } catch {
    return false;
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/** Encodes a canvas into a lightweight WebP (with PNG fallback) preview Blob, preferring OffscreenCanvas when available. */
export async function encodeCanvasPreviewBlob(
  canvas: HTMLCanvasElement,
  maxDim: number = DEFAULT_MAX_PREVIEW_DIMENSION
): Promise<Blob | null> {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;
  const target = computePreviewDimensions(canvas.width, canvas.height, maxDim);
  if (target.width <= 0 || target.height <= 0) return null;

  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      const off = new OffscreenCanvas(target.width, target.height);
      const ctx = off.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, target.width, target.height);
        if (typeof off.convertToBlob === 'function') {
          const webp = await off
            .convertToBlob({ type: 'image/webp', quality: PREVIEW_WEBP_QUALITY })
            .catch(() => null);
          if (webp && webp.size > 0) return webp;
          const png = await off.convertToBlob({ type: 'image/png' }).catch(() => null);
          if (png && png.size > 0) return png;
        }
      }
    } catch {
      // Fall through to standard HTMLCanvasElement.toBlob path
    }
  }

  let source: HTMLCanvasElement = canvas;
  if (target.width < canvas.width || target.height < canvas.height) {
    const offscreen = document.createElement('canvas');
    offscreen.width = target.width;
    offscreen.height = target.height;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, target.width, target.height);
    source = offscreen;
  }

  const webp = await canvasToBlob(source, 'image/webp', PREVIEW_WEBP_QUALITY);
  if (webp && webp.size > 0) return webp;

  const png = await canvasToBlob(source, 'image/png');
  return png && png.size > 0 ? png : null;
}

type IdleHandle = number;

function scheduleIdle(cb: () => void): { cancel: () => void } {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id: IdleHandle = window.requestIdleCallback(() => cb(), { timeout: 1000 });
    return { cancel: () => window.cancelIdleCallback(id) };
  }
  const id = window.setTimeout(cb, 0);
  return { cancel: () => window.clearTimeout(id) };
}

export function useStudioPreviewCache({
  studioKey,
  outputCanvasRef,
  hasLiveOutput,
  isProcessing = false,
  renderToken,
  disableRestore = false,
  debounceMs = DEFAULT_PREVIEW_DEBOUNCE_MS,
  maxPreviewDimension = DEFAULT_MAX_PREVIEW_DIMENSION,
  skipEncoding = false,
}: UseStudioPreviewCacheParams): StudioPreviewCacheHandle {
  const [cachedPreview, setCachedPreview] = useState<CachedStudioPreview | null>(null);

  const objectUrlRef = useRef<string | null>(null);
  const hasLiveOutputRef = useRef<boolean>(hasLiveOutput);
  hasLiveOutputRef.current = hasLiveOutput;
  const isProcessingRef = useRef<boolean>(isProcessing);
  isProcessingRef.current = isProcessing;
  const skipEncodingRef = useRef<boolean>(skipEncoding);
  skipEncodingRef.current = skipEncoding;
  const studioKeyRef = useRef<string | undefined>(studioKey);
  studioKeyRef.current = studioKey;
  const maxDimRef = useRef<number>(maxPreviewDimension);
  maxDimRef.current = maxPreviewDimension;

  const saveSeqRef = useRef<number>(0);
  const dirtyRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);
  const idleCancelRef = useRef<(() => void) | null>(null);

  const revokePreviewUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const cancelPendingSave = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (idleCancelRef.current) {
      idleCancelRef.current();
      idleCancelRef.current = null;
    }
  }, []);

  // Revoke object URL and cancel timers on unmount
  useEffect(() => {
    return () => {
      cancelPendingSave();
      revokePreviewUrl();
    };
  }, [cancelPendingSave, revokePreviewUrl]);

  // Hydrate cached preview on mount before worker finishes
  useEffect(() => {
    if (!studioKey || disableRestore || isHandoffUrl() || hasLiveOutputRef.current) {
      return;
    }

    let cancelled = false;
    const seqAtLoad = saveSeqRef.current;

    void (async () => {
      const record = await loadOutputPreview(studioKey);
      if (
        cancelled ||
        !record ||
        hasLiveOutputRef.current ||
        saveSeqRef.current !== seqAtLoad
      ) {
        return;
      }
      const url = URL.createObjectURL(record.blob);
      revokePreviewUrl();
      objectUrlRef.current = url;
      setCachedPreview({
        url,
        width: record.width,
        height: record.height,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [studioKey, disableRestore, revokePreviewUrl]);

  // Dismiss cached preview immediately once live output renders
  useEffect(() => {
    if (!hasLiveOutput) return;
    if (objectUrlRef.current) {
      revokePreviewUrl();
      setCachedPreview(null);
    }
  }, [hasLiveOutput, revokePreviewUrl]);

  const persistNow = useCallback(async () => {
    const key = studioKeyRef.current;
    const canvas = outputCanvasRef.current;
    if (
      !key ||
      !canvas ||
      !hasLiveOutputRef.current ||
      isProcessingRef.current ||
      skipEncodingRef.current ||
      canvas.width <= 0 ||
      canvas.height <= 0
    ) {
      return;
    }

    const seq = ++saveSeqRef.current;
    dirtyRef.current = false;
    const logicalWidth = canvas.width;
    const logicalHeight = canvas.height;

    const blob = await encodeCanvasPreviewBlob(canvas, maxDimRef.current);
    if (!blob || seq !== saveSeqRef.current) return;

    await saveOutputPreview(key, blob, logicalWidth, logicalHeight);
  }, [outputCanvasRef]);

  // Schedule debounced + idle preview persistence whenever live output repaints and settles
  useEffect(() => {
    if (!studioKey || !hasLiveOutput || renderToken <= 0 || skipEncoding) {
      if (skipEncoding) cancelPendingSave();
      return;
    }

    dirtyRef.current = true;
    cancelPendingSave();

    if (isProcessing) return;

    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      const idle = scheduleIdle(() => {
        idleCancelRef.current = null;
        void persistNow();
      });
      idleCancelRef.current = idle.cancel;
    }, debounceMs);

    return () => {
      cancelPendingSave();
    };
  }, [studioKey, hasLiveOutput, isProcessing, skipEncoding, renderToken, debounceMs, cancelPendingSave, persistNow]);

  // Flush dirty preview when tab is hidden or page is unloading (survives Memory Saver discards)
  useEffect(() => {
    if (typeof window === 'undefined' || !studioKey) return;

    const flushIfDirty = () => {
      if (
        !dirtyRef.current ||
        !hasLiveOutputRef.current ||
        isProcessingRef.current ||
        skipEncodingRef.current
      ) {
        return;
      }
      cancelPendingSave();
      void persistNow();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushIfDirty();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', flushIfDirty);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', flushIfDirty);
    };
  }, [studioKey, cancelPendingSave, persistNow]);

  const clearPreview = useCallback(() => {
    saveSeqRef.current++;
    dirtyRef.current = false;
    cancelPendingSave();
    revokePreviewUrl();
    setCachedPreview(null);
    if (studioKeyRef.current) {
      void clearOutputPreview(studioKeyRef.current);
    }
  }, [cancelPendingSave, revokePreviewUrl]);

  return {
    cachedPreview: hasLiveOutput ? null : cachedPreview,
    clearPreview,
  };
}
