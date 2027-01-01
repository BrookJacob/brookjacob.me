/**
 * Instant Preview Cache & Lazy Tab-Discard Restore Hooks for Interactive Studios
 *
 * Paints the last rendered studio output immediately from IndexedDB (`outputPreviews`).
 *
 * - On a normal load / reload: displays the cached WebP preview while the source image
 *   decodes and the Web Worker computes live buffers seamlessly behind it.
 * - On a browser tab-discard reload (`document.wasDiscarded === true` or returning to a
 *   tab that was hidden >= 10s before reload on browsers without `wasDiscarded`):
 *   stays idle at 0% CPU showing the restored preview until the user interacts (edits a
 *   setting, switches view/compare mode, picks a canvas tool, opens export/editor, replaces
 *   the image, or clicks "Recalculate").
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
export const TAB_DISCARD_HIDDEN_THRESHOLD_MS = 10_000;
const PREVIEW_WEBP_QUALITY = 0.86;
const TAB_HIDDEN_KEY_PREFIX = 'brookjacob:studio-hidden-at:';

export interface CachedStudioPreview {
  /** Object URL backed by the cached IndexedDB preview Blob. */
  url: string;
  /** Logical output canvas width in pixels (matches live canvas aspect ratio). */
  width: number;
  /** Logical output canvas height in pixels (matches live canvas aspect ratio). */
  height: number;
}

export type LazyRestorePhase = 'idle' | 'checking' | 'suspended' | 'awake';

export interface UseStudioPreviewRestoreParams {
  /** Unique IndexedDB key per studio (e.g. `'quantization'`, `'pastel-chalk'`). Omit to disable. */
  studioKey?: string;
  /** Disable restoring cached preview (e.g. when `initialImageSrc` is provided). */
  disableRestore?: boolean;
  /** When true (default), reloading a discarded/evicted tab pauses compute until `wake()`. */
  lazyOnDiscard?: boolean;
  /** When true, immediately wakes any lazy-suspended state (e.g. non-composite or split view). */
  forceWake?: boolean;
}

export interface StudioPreviewRestoreHandle {
  /** Active cached preview while live output is not yet ready. */
  cachedPreview: CachedStudioPreview | null;
  /** True while the studio is intentionally paused after a tab discard at 0% CPU. */
  isLazySuspended: boolean;
  /** True while initial photo decoding & worker computation should wait. */
  shouldDeferCompute: boolean;
  /** Wake a lazy-suspended studio to decode the source photo and compute live buffers. */
  wake: () => void;
  /** Dismiss the cached preview once live output is painted (keeps IndexedDB record). */
  dismissPreview: () => void;
  /** Clear any cached preview from memory and IndexedDB (e.g. on Reset or source replacement). */
  clearPreview: () => void;
  /** Internal sequence ref shared with `useStudioPreviewCache` so saves invalidate stale loads. */
  _bumpSaveSeq: () => number;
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
  /** Optional pre-created restore handle (called before `useStudioImageSource` to gate initial load). */
  restore?: StudioPreviewRestoreHandle;
}

export interface StudioPreviewCacheHandle {
  /** Active cached preview to display while `!hasLiveOutput`, or `null` once live output is ready. */
  cachedPreview: CachedStudioPreview | null;
  /** True while paused at 0% CPU after a browser tab discard. */
  isLazySuspended: boolean;
  /** True while initial photo decoding & worker computation should wait. */
  shouldDeferCompute: boolean;
  /** Wake a lazy-suspended studio immediately. */
  wake: () => void;
  /** Clear any cached preview from memory and IndexedDB (e.g. on Reset or source replacement). */
  clearPreview: () => void;
}

export function getTabHiddenStorageKey(studioKey: string): string {
  return `${TAB_HIDDEN_KEY_PREFIX}${studioKey}`;
}

function getSafeSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function markTabHiddenTimestamp(
  studioKey: string,
  storage: Pick<Storage, 'setItem'> | null = getSafeSessionStorage(),
  now: number = Date.now()
): void {
  if (!studioKey || !storage) return;
  try {
    storage.setItem(getTabHiddenStorageKey(studioKey), String(now));
  } catch {
    // Ignore private-browsing / quota errors
  }
}

export function clearTabHiddenTimestamp(
  studioKey: string,
  storage: Pick<Storage, 'removeItem'> | null = getSafeSessionStorage()
): void {
  if (!studioKey || !storage) return;
  try {
    storage.removeItem(getTabHiddenStorageKey(studioKey));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Detects whether this page load is resuming a background tab that the browser discarded/evicted.
 * - Uses `document.wasDiscarded` natively on Chromium (Chrome / Edge / Brave / Arc).
 * - Falls back to a `sessionStorage` hidden-duration marker (>= `minHiddenMs`) for browsers
 *   like Safari and Firefox that evict inactive tabs without setting `document.wasDiscarded`.
 * - Always consumes the stored marker so a subsequent manual reload runs normally.
 */
export function detectTabDiscardRestore(
  studioKey: string,
  options?: {
    wasDiscarded?: boolean;
    storage?: Pick<Storage, 'getItem' | 'removeItem'> | null;
    now?: number;
    minHiddenMs?: number;
  }
): boolean {
  if (!studioKey) return false;
  const storage = options?.storage !== undefined ? options.storage : getSafeSessionStorage();
  const minHiddenMs = options?.minHiddenMs ?? TAB_DISCARD_HIDDEN_THRESHOLD_MS;
  const now = options?.now ?? Date.now();
  const key = getTabHiddenStorageKey(studioKey);

  let hiddenAt: number | null = null;
  if (storage) {
    try {
      const raw = storage.getItem(key);
      storage.removeItem(key);
      if (raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          hiddenAt = parsed;
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  const nativeDiscarded =
    options?.wasDiscarded !== undefined
      ? options.wasDiscarded
      : typeof document !== 'undefined' &&
        Boolean((document as Document & { wasDiscarded?: boolean }).wasDiscarded);

  if (nativeDiscarded) return true;
  if (hiddenAt !== null && now - hiddenAt >= minHiddenMs) return true;
  return false;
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

/**
 * Loads the cached IndexedDB output preview and manages lazy tab-discard suspension.
 * Call this *before* `useStudioImageSource` / `useImageSource` so `shouldDeferCompute`
 * can gate initial photo decoding and worker dispatch cleanly without circular hook deps.
 */
export function useStudioPreviewRestore({
  studioKey,
  disableRestore = false,
  lazyOnDiscard = true,
  forceWake = false,
}: UseStudioPreviewRestoreParams): StudioPreviewRestoreHandle {
  const canRestore = Boolean(studioKey) && !disableRestore;
  const [cachedPreview, setCachedPreview] = useState<CachedStudioPreview | null>(null);
  const [lazyPhase, setLazyPhase] = useState<LazyRestorePhase>(() =>
    canRestore && lazyOnDiscard ? 'idle' : 'awake'
  );

  const objectUrlRef = useRef<string | null>(null);
  const saveSeqRef = useRef<number>(0);
  const dismissedRef = useRef<boolean>(false);
  const wokeRef = useRef<boolean>(false);
  const forceWakeRef = useRef<boolean>(forceWake);
  forceWakeRef.current = forceWake;
  const studioKeyRef = useRef<string | undefined>(studioKey);
  studioKeyRef.current = studioKey;

  const revokePreviewUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      revokePreviewUrl();
    };
  }, [revokePreviewUrl]);

  const wake = useCallback(() => {
    wokeRef.current = true;
    setLazyPhase('awake');
  }, []);

  // Wake immediately if the studio enters a state that requires live computation (e.g. split/source/diagnostic view)
  useEffect(() => {
    if (forceWake && lazyPhase !== 'awake') {
      wake();
    }
  }, [forceWake, lazyPhase, wake]);

  // Track hidden/visible transitions in sessionStorage so tab evictions on Safari/Firefox are detected
  useEffect(() => {
    if (typeof document === 'undefined' || !studioKey || disableRestore) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        markTabHiddenTimestamp(studioKey);
      } else {
        clearTabHiddenTimestamp(studioKey);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [studioKey, disableRestore]);

  // Hydrate cached preview on mount and enter lazy-suspended mode when resuming a discarded tab
  useEffect(() => {
    if (!studioKey || disableRestore || isHandoffUrl() || dismissedRef.current) {
      setLazyPhase('awake');
      return;
    }

    const shouldLazyRestore =
      lazyOnDiscard &&
      !wokeRef.current &&
      !forceWakeRef.current &&
      detectTabDiscardRestore(studioKey);

    setLazyPhase(shouldLazyRestore ? 'checking' : 'awake');

    let cancelled = false;
    const seqAtLoad = saveSeqRef.current;

    void (async () => {
      const record = await loadOutputPreview(studioKey);
      if (cancelled || dismissedRef.current || saveSeqRef.current !== seqAtLoad) {
        if (!cancelled && shouldLazyRestore) {
          setLazyPhase('awake');
        }
        return;
      }
      if (!record) {
        if (shouldLazyRestore) {
          setLazyPhase('awake');
        }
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
      if (shouldLazyRestore) {
        setLazyPhase(wokeRef.current || forceWakeRef.current ? 'awake' : 'suspended');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [studioKey, disableRestore, lazyOnDiscard, revokePreviewUrl]);

  const dismissPreview = useCallback(() => {
    dismissedRef.current = true;
    wokeRef.current = true;
    setLazyPhase('awake');
    if (objectUrlRef.current) {
      revokePreviewUrl();
      setCachedPreview(null);
    }
  }, [revokePreviewUrl]);

  const clearPreview = useCallback(() => {
    saveSeqRef.current++;
    wokeRef.current = true;
    setLazyPhase('awake');
    revokePreviewUrl();
    setCachedPreview(null);
    if (studioKeyRef.current) {
      void clearOutputPreview(studioKeyRef.current);
    }
  }, [revokePreviewUrl]);

  const _bumpSaveSeq = useCallback(() => ++saveSeqRef.current, []);

  const isLazySuspended = lazyPhase === 'suspended' && Boolean(cachedPreview);
  const shouldDeferCompute = lazyPhase !== 'awake';

  return {
    cachedPreview,
    isLazySuspended,
    shouldDeferCompute,
    wake,
    dismissPreview,
    clearPreview,
    _bumpSaveSeq,
  };
}

/**
 * Automatically wakes a lazy-suspended studio whenever a tracked parameter or UI
 * dependency changes *after* initial draft hydration has settled.
 */
export function useLazyWakeOnChange(
  shouldDeferCompute: boolean,
  isHydrated: boolean,
  wakeKey: string,
  wake: () => void
): void {
  const baselineRef = useRef<string | null>(null);

  useEffect(() => {
    if (!shouldDeferCompute) {
      baselineRef.current = null;
      return;
    }
    if (!isHydrated) return;
    if (baselineRef.current === null) {
      baselineRef.current = wakeKey;
      return;
    }
    if (baselineRef.current !== wakeKey) {
      baselineRef.current = null;
      wake();
    }
  }, [shouldDeferCompute, isHydrated, wakeKey, wake]);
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
  restore: externalRestore,
}: UseStudioPreviewCacheParams): StudioPreviewCacheHandle {
  const internalRestore = useStudioPreviewRestore({
    studioKey: externalRestore ? undefined : studioKey,
    disableRestore: externalRestore ? true : disableRestore,
    lazyOnDiscard: false,
  });
  const activeRestore = externalRestore ?? internalRestore;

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

  const localSaveSeqRef = useRef<number>(0);
  const dirtyRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);
  const idleCancelRef = useRef<(() => void) | null>(null);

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

  // Cancel timers on unmount
  useEffect(() => {
    return () => {
      cancelPendingSave();
    };
  }, [cancelPendingSave]);

  // Dismiss cached preview immediately once live output renders
  const dismissPreview = activeRestore.dismissPreview;
  useEffect(() => {
    if (!hasLiveOutput) return;
    dismissPreview();
  }, [hasLiveOutput, dismissPreview]);

  const bumpSaveSeq = activeRestore._bumpSaveSeq;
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

    const seq = ++localSaveSeqRef.current;
    bumpSaveSeq();
    dirtyRef.current = false;
    const logicalWidth = canvas.width;
    const logicalHeight = canvas.height;

    const blob = await encodeCanvasPreviewBlob(canvas, maxDimRef.current);
    if (!blob || seq !== localSaveSeqRef.current) return;

    await saveOutputPreview(key, blob, logicalWidth, logicalHeight);
  }, [outputCanvasRef, bumpSaveSeq]);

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
  }, [
    studioKey,
    hasLiveOutput,
    isProcessing,
    skipEncoding,
    renderToken,
    debounceMs,
    cancelPendingSave,
    persistNow,
  ]);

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

  const clearRestorePreview = activeRestore.clearPreview;
  const clearPreview = useCallback(() => {
    localSaveSeqRef.current++;
    dirtyRef.current = false;
    cancelPendingSave();
    clearRestorePreview();
  }, [cancelPendingSave, clearRestorePreview]);

  return {
    cachedPreview: hasLiveOutput ? null : activeRestore.cachedPreview,
    isLazySuspended: hasLiveOutput ? false : activeRestore.isLazySuspended,
    shouldDeferCompute: hasLiveOutput ? false : activeRestore.shouldDeferCompute,
    wake: activeRestore.wake,
    clearPreview,
  };
}
