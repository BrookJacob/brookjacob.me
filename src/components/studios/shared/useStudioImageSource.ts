/**
 * Shared studio image source hook: procedural presets, URL loading,
 * local file upload, non-destructive crop/rotate/flip/straighten/tone transforms,
 * filename stem tracking, and native-resolution access.
 *
 * Uses callbacks instead of coupling to a specific worker hook so any
 * interactive studio can reuse it cleanly with zero module-level globals.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type RefObject,
} from 'react';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  imageTransformsEqual,
  renderTransformedImageToCanvas,
  type ImageTransforms,
} from '../../../lib/imageTransforms';
import {
  drawSampleImage,
  drawWaveImage,
  drawForestImage,
  drawPearInSunlightImage,
} from '../../../lib/studioPresets';
import { getFilenameStem, PRESET_LABELS } from './downloadUtils';
import type { RawImageSourceInfo } from './ImageEditorDialog';
import {
  clearPhotoDraft,
  loadPhotoDraft,
  saveFilePhotoDraft,
  savePresetPhotoDraft,
} from './studioPhotoDraftDb';

const PRESET_WIDTH = 600;
const PRESET_HEIGHT = 400;

/** Unified working-resolution bounds across all interactive studios (matches Quantization Studio's max). */
export const STUDIO_WORKING_RES_MIN = 200;
export const STUDIO_WORKING_RES_MAX = 4068;
export const STUDIO_WORKING_RES_DEFAULT = 800;

export function clampWorkingResolution(
  value: unknown,
  fallback: number = STUDIO_WORKING_RES_DEFAULT
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(STUDIO_WORKING_RES_MAX, Math.max(STUDIO_WORKING_RES_MIN, Math.round(value)));
}

export type StudioPresetId = 'sunset' | 'wave' | 'forest' | 'pear';

export interface UseStudioImageSourceParams {
  initialImageSrc?: string;
  /** Optional IndexedDB draft key (e.g. `'rgb-dot-matrix'`) to persist uploaded photos and preset choice. */
  draftStorageKey?: string;
  /** Defer initial IndexedDB/preset restore (e.g. while an incoming `?handoff=1` payload is being loaded). */
  deferInitialLoad?: boolean;
  sourceCanvasRef: RefObject<HTMLCanvasElement | null>;
  maxDimension: number;
  /** Non-destructive source transforms applied before studio processing. */
  transforms?: ImageTransforms;
  /** Called when the user explicitly uploads a new file or switches presets. */
  onSourceReplaced?: () => void;
  onLoadStart?: () => void;
  onImageReady?: () => void;
}

const PRESET_DRAWERS: Record<StudioPresetId, typeof drawSampleImage> = {
  sunset: drawSampleImage,
  wave: drawWaveImage,
  forest: drawForestImage,
  pear: drawPearInSunlightImage,
};

function isBuiltInPreset(value: string): value is StudioPresetId {
  return value === 'sunset' || value === 'wave' || value === 'forest' || value === 'pear';
}

export const useStudioImageSource = ({
  initialImageSrc,
  draftStorageKey,
  deferInitialLoad = false,
  sourceCanvasRef,
  maxDimension,
  transforms = DEFAULT_IMAGE_TRANSFORMS,
  onSourceReplaced,
  onLoadStart,
  onImageReady,
}: UseStudioImageSourceParams) => {
  const [imageVersion, setImageVersion] = useState<number>(0);
  const [selectedPreset, setSelectedPreset] = useState<string>(initialImageSrc ? 'initial' : 'sunset');
  const [sourceFilenameStem, setSourceFilenameStem] = useState<string>(
    initialImageSrc ? 'artwork' : 'sunset'
  );
  const [nativeSize, setNativeSize] = useState<{ width: number; height: number }>({
    width: PRESET_WIDTH,
    height: PRESET_HEIGHT,
  });
  const [workingSize, setWorkingSize] = useState<{ width: number; height: number }>({
    width: PRESET_WIDTH,
    height: PRESET_HEIGHT,
  });
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const rawPresetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const loadSeqRef = useRef<number>(0);
  const maxDimensionRef = useRef<number>(maxDimension);
  maxDimensionRef.current = maxDimension;
  const transformsRef = useRef<ImageTransforms>(transforms);
  const prevAppliedTransformsRef = useRef<ImageTransforms>(transforms);
  transformsRef.current = transforms;
  const hasRenderedSourceRef = useRef<boolean>(false);
  const onSourceReplacedRef = useRef(onSourceReplaced);
  onSourceReplacedRef.current = onSourceReplaced;
  const onLoadStartRef = useRef(onLoadStart);
  onLoadStartRef.current = onLoadStart;
  const onImageReadyRef = useRef(onImageReady);
  onImageReadyRef.current = onImageReady;

  const revokeActiveObjectUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => revokeActiveObjectUrl();
  }, [revokeActiveObjectUrl]);

  const getRawSource = useCallback((): RawImageSourceInfo | null => {
    const img = loadedImageRef.current;
    if (img) {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (w > 0 && h > 0) {
        return { source: img, width: w, height: h };
      }
    }
    const presetCanvas = rawPresetCanvasRef.current;
    if (presetCanvas && presetCanvas.width > 0 && presetCanvas.height > 0) {
      return { source: presetCanvas, width: presetCanvas.width, height: presetCanvas.height };
    }
    const canvas = sourceCanvasRef.current;
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      return { source: canvas, width: canvas.width, height: canvas.height };
    }
    return null;
  }, [sourceCanvasRef]);

  const renderRawToCanvas = useCallback(
    (
      raw: RawImageSourceInfo,
      maxDim: number,
      activeTransforms: ImageTransforms,
      skipIfSameSize = false
    ) => {
      const canvas = sourceCanvasRef.current;
      if (!canvas) return;

      if (skipIfSameSize) {
        const previewCheck = renderTransformedImageToCanvas;
        void previewCheck;
        // Recompute expected working dimensions before drawing
        const orientedW =
          activeTransforms.rotate90 === 90 || activeTransforms.rotate90 === 270
            ? raw.height
            : raw.width;
        const orientedH =
          activeTransforms.rotate90 === 90 || activeTransforms.rotate90 === 270
            ? raw.width
            : raw.height;
        const natW = Math.max(1, Math.round(orientedW * activeTransforms.crop.width));
        const natH = Math.max(1, Math.round(orientedH * activeTransforms.crop.height));
        const ratio =
          natW > maxDim || natH > maxDim ? Math.min(maxDim / natW, maxDim / natH) : 1;
        const expectedW = Math.max(1, Math.round(natW * ratio));
        const expectedH = Math.max(1, Math.round(natH * ratio));
        if (canvas.width === expectedW && canvas.height === expectedH) {
          return;
        }
      }

      const dims = renderTransformedImageToCanvas(
        raw.source,
        raw.width,
        raw.height,
        canvas,
        activeTransforms,
        maxDim
      );
      prevAppliedTransformsRef.current = activeTransforms;
      hasRenderedSourceRef.current = true;
      setNativeSize({ width: dims.nativeWidth, height: dims.nativeHeight });
      setWorkingSize({ width: dims.workingWidth, height: dims.workingHeight });
      setImageVersion((v) => v + 1);
      onImageReadyRef.current?.();
    },
    [sourceCanvasRef]
  );

  const drawPreset = useCallback(
    (
      draw: typeof drawSampleImage,
      activeTransforms: ImageTransforms = transformsRef.current
    ): boolean => {
      const canvas = sourceCanvasRef.current;
      if (!canvas) return false;
      let rawCanvas = rawPresetCanvasRef.current;
      if (!rawCanvas) {
        rawCanvas = document.createElement('canvas');
        rawPresetCanvasRef.current = rawCanvas;
      }
      rawCanvas.width = PRESET_WIDTH;
      rawCanvas.height = PRESET_HEIGHT;
      const rawCtx = rawCanvas.getContext('2d', { willReadFrequently: true });
      if (!rawCtx) return false;
      draw(rawCtx, PRESET_WIDTH, PRESET_HEIGHT);

      renderRawToCanvas(
        { source: rawCanvas, width: PRESET_WIDTH, height: PRESET_HEIGHT },
        maxDimensionRef.current,
        activeTransforms
      );
      return true;
    },
    [renderRawToCanvas, sourceCanvasRef]
  );

  const drawLoadedImageToCanvas = useCallback(
    (
      img: HTMLImageElement,
      maxDim: number,
      activeTransforms: ImageTransforms = transformsRef.current,
      skipIfSameSize = false
    ) => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (w <= 0 || h <= 0) return;
      renderRawToCanvas({ source: img, width: w, height: h }, maxDim, activeTransforms, skipIfSameSize);
    },
    [renderRawToCanvas]
  );

  const loadImageFromUrl = useCallback(
    (
      url: string,
      seq = ++loadSeqRef.current,
      activeTransforms: ImageTransforms = transformsRef.current
    ) => {
      setLoadError(null);
      onLoadStartRef.current?.();
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (seq !== loadSeqRef.current) return;
        revokeActiveObjectUrl();
        loadedImageRef.current = img;
        rawPresetCanvasRef.current = null;
        setSourceFilenameStem(getFilenameStem(url));
        drawLoadedImageToCanvas(img, maxDimensionRef.current, activeTransforms);
      };
      img.onerror = () => {
        if (seq !== loadSeqRef.current) return;
        revokeActiveObjectUrl();
        loadedImageRef.current = null;
        setSourceFilenameStem('sunset');
        setLoadError('Could not load the requested image. Showing the default Mountain Sunset sample instead.');
        drawPreset(drawSampleImage, DEFAULT_IMAGE_TRANSFORMS);
      };
      img.src = url;
    },
    [drawLoadedImageToCanvas, drawPreset, revokeActiveObjectUrl]
  );

  const loadBlobIntoCanvas = useCallback(
    (
      blob: Blob,
      options: { isRestore: boolean; seq: number; transforms: ImageTransforms }
    ) => {
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        if (options.seq !== loadSeqRef.current) return;
        if (options.isRestore) {
          if (draftStorageKey) {
            void clearPhotoDraft(draftStorageKey);
          }
          revokeActiveObjectUrl();
          loadedImageRef.current = null;
          setSelectedPreset('sunset');
          setSourceFilenameStem('sunset');
          drawPreset(drawSampleImage, DEFAULT_IMAGE_TRANSFORMS);
        } else {
          setLoadError('Could not decode the selected image. Please try a PNG, JPEG, or WebP file.');
          onImageReadyRef.current?.();
        }
      };
      img.onload = () => {
        if (options.seq !== loadSeqRef.current) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        revokeActiveObjectUrl();
        activeObjectUrlRef.current = objectUrl;
        loadedImageRef.current = img;
        rawPresetCanvasRef.current = null;
        drawLoadedImageToCanvas(img, maxDimensionRef.current, options.transforms);
      };
      img.src = objectUrl;
    },
    [draftStorageKey, drawLoadedImageToCanvas, drawPreset, revokeActiveObjectUrl]
  );

  useEffect(() => {
    if (deferInitialLoad) return;
    if (loadSeqRef.current > 0 && !initialImageSrc) return;
    const seq = ++loadSeqRef.current;
    if (initialImageSrc) {
      loadImageFromUrl(initialImageSrc, seq, transformsRef.current);
      return;
    }
    if (!draftStorageKey) {
      drawPreset(drawSampleImage, transformsRef.current);
      return;
    }

    let cancelled = false;
    void (async () => {
      const draft = await loadPhotoDraft(draftStorageKey);
      if (cancelled || seq !== loadSeqRef.current) return;

      if (draft?.kind === 'file') {
        setSelectedPreset('custom');
        setSourceFilenameStem(getFilenameStem(draft.fileName || 'custom'));
        onLoadStartRef.current?.();
        loadBlobIntoCanvas(draft.blob, {
          isRestore: true,
          seq,
          transforms: transformsRef.current,
        });
        return;
      }
      if (draft?.kind === 'preset' && isBuiltInPreset(draft.presetId)) {
        setSelectedPreset(draft.presetId);
        setSourceFilenameStem(draft.presetId);
        drawPreset(PRESET_DRAWERS[draft.presetId], transformsRef.current);
        return;
      }
      drawPreset(drawSampleImage, transformsRef.current);
    })();

    return () => {
      cancelled = true;
    };
  }, [deferInitialLoad, initialImageSrc, draftStorageKey, loadImageFromUrl, loadBlobIntoCanvas, drawPreset]);

  // Re-draw when maxDimension changes (debounced for slider drags)
  useEffect(() => {
    if (!hasRenderedSourceRef.current) return;
    const raw = getRawSource();
    if (!raw) return;
    const timer = window.setTimeout(() => {
      renderRawToCanvas(raw, maxDimension, transformsRef.current, true);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [maxDimension, getRawSource, renderRawToCanvas]);

  // Re-draw immediately when non-destructive transforms change
  useEffect(() => {
    if (!hasRenderedSourceRef.current) return;
    if (imageTransformsEqual(transforms, prevAppliedTransformsRef.current)) return;
    const raw = getRawSource();
    if (!raw) return;
    renderRawToCanvas(raw, maxDimensionRef.current, transforms);
  }, [transforms, getRawSource, renderRawToCanvas]);

  const handleFile = useCallback(
    (file: File, options?: { notifySourceReplaced?: boolean }) => {
      const seq = ++loadSeqRef.current;
      const fileName = file.name || 'pasted-image';
      setSelectedPreset('custom');
      setSourceFilenameStem(getFilenameStem(fileName));
      setLoadError(null);
      if (options?.notifySourceReplaced !== false) {
        onSourceReplacedRef.current?.();
      }
      onLoadStartRef.current?.();

      loadBlobIntoCanvas(file, {
        isRestore: false,
        seq,
        transforms: DEFAULT_IMAGE_TRANSFORMS,
      });
      if (draftStorageKey) {
        void saveFilePhotoDraft(draftStorageKey, file, fileName);
      }
    },
    [draftStorageKey, loadBlobIntoCanvas]
  );

  const handleFileUpload = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      handleFile(file);
      e.target.value = '';
    },
    [handleFile]
  );

  const handlePresetChange = useCallback(
    (val: string) => {
      const seq = ++loadSeqRef.current;
      setSelectedPreset(val);
      setLoadError(null);
      onSourceReplacedRef.current?.();
      if (isBuiltInPreset(val)) {
        revokeActiveObjectUrl();
        loadedImageRef.current = null;
        setSourceFilenameStem(val);
        drawPreset(PRESET_DRAWERS[val], DEFAULT_IMAGE_TRANSFORMS);
        if (draftStorageKey) {
          void savePresetPhotoDraft(draftStorageKey, val);
        }
      } else if (val === 'initial' && initialImageSrc) {
        loadImageFromUrl(initialImageSrc, seq, DEFAULT_IMAGE_TRANSFORMS);
      }
    },
    [draftStorageKey, drawPreset, initialImageSrc, loadImageFromUrl, revokeActiveObjectUrl]
  );

  /** Reads full native RGBA pixels with active crop/rotate/flip/straighten/tone transforms applied. */
  const readNativePixels = useCallback((): {
    pixels: Uint8ClampedArray;
    width: number;
    height: number;
  } | null => {
    const raw = getRawSource();
    if (raw) {
      const off = document.createElement('canvas');
      const dims = renderTransformedImageToCanvas(
        raw.source,
        raw.width,
        raw.height,
        off,
        transformsRef.current,
        Infinity
      );
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      return {
        pixels: ctx.getImageData(0, 0, dims.workingWidth, dims.workingHeight).data,
        width: dims.workingWidth,
        height: dims.workingHeight,
      };
    }
    const canvas = sourceCanvasRef.current;
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    return {
      pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      width: canvas.width,
      height: canvas.height,
    };
  }, [getRawSource, sourceCanvasRef]);

  return {
    imageVersion,
    selectedPreset,
    selectedPresetLabel: PRESET_LABELS[selectedPreset] ?? 'Custom',
    sourceFilenameStem,
    nativeSize,
    workingSize,
    isDownscaled:
      nativeSize.width > workingSize.width || nativeSize.height > workingSize.height,
    hasInitialImage: Boolean(initialImageSrc),
    loadError,
    setLoadError,
    handleFile,
    handleFileUpload,
    handlePresetChange,
    getRawSource,
    readNativePixels,
  };
};
