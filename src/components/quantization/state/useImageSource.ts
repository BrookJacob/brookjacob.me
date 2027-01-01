/**
 * Source image management for Quantization Studio: built-in presets, URL loading,
 * local uploads, non-destructive crop/rotate/flip/straighten/tone transforms,
 * and re-drawing at a new max working size.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type MutableRefObject,
  type RefObject,
} from 'react';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  imageTransformsEqual,
  renderTransformedImageToCanvas,
  type ImageTransforms,
} from '../../../lib/imageTransforms';
import { drawSampleImage, drawWaveImage, drawForestImage } from '../../../lib/studioPresets';
import type { RawImageSourceInfo } from '../../studios/shared/ImageEditorDialog';
import {
  clearPhotoDraft,
  loadPhotoDraft,
  saveFilePhotoDraft,
  savePresetPhotoDraft,
} from '../../studios/shared/studioPhotoDraftDb';
import { PRESET_LABELS } from './studioFileUtils';

const PRESET_WIDTH = 600;
const PRESET_HEIGHT = 400;

type BuiltInPresetId = 'sunset' | 'wave' | 'forest';

const PRESET_DRAWERS: Record<BuiltInPresetId, typeof drawSampleImage> = {
  sunset: drawSampleImage,
  wave: drawWaveImage,
  forest: drawForestImage,
};

function isBuiltInPreset(value: string): value is BuiltInPresetId {
  return value === 'sunset' || value === 'wave' || value === 'forest';
}

export interface UseImageSourceParams {
  initialImageSrc?: string;
  /** Optional IndexedDB draft key (e.g. `'quantization'`) to persist uploaded photos and preset choice. */
  draftStorageKey?: string;
  /** Defer initial IndexedDB/preset restore (e.g. until draft hydration settles or a lazy discarded tab wakes). */
  deferInitialLoad?: boolean;
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  maxDimension: number;
  /** Non-destructive source transforms applied before quantization. */
  transforms?: ImageTransforms;
  /** Called when the user explicitly uploads a new file or switches presets. */
  onSourceReplaced?: () => void;
  /**
   * Ref to the worker's processing setter. A ref is used because the worker hook
   * consumes `imageVersion` from this hook and is therefore created afterwards.
   */
  setIsProcessingRef: MutableRefObject<(value: boolean) => void>;
}

export const useImageSource = ({
  initialImageSrc,
  draftStorageKey,
  deferInitialLoad = false,
  originalCanvasRef,
  maxDimension,
  transforms = DEFAULT_IMAGE_TRANSFORMS,
  onSourceReplaced,
  setIsProcessingRef,
}: UseImageSourceParams) => {
  const [imageVersion, setImageVersion] = useState<number>(0);
  const [selectedPreset, setSelectedPreset] = useState<string>(initialImageSrc ? 'initial' : 'sunset');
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

  const setIsProcessing = (value: boolean) => setIsProcessingRef.current(value);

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
    const origCanvas = originalCanvasRef.current;
    if (origCanvas && origCanvas.width > 0 && origCanvas.height > 0) {
      return { source: origCanvas, width: origCanvas.width, height: origCanvas.height };
    }
    return null;
  }, [originalCanvasRef]);

  const renderRawToCanvas = useCallback(
    (
      raw: RawImageSourceInfo,
      maxDim: number,
      activeTransforms: ImageTransforms,
      skipIfSameSize = false
    ): boolean => {
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) return false;

      if (skipIfSameSize) {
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
        if (origCanvas.width === expectedW && origCanvas.height === expectedH) {
          return true;
        }
      }

      renderTransformedImageToCanvas(
        raw.source,
        raw.width,
        raw.height,
        origCanvas,
        activeTransforms,
        maxDim
      );
      prevAppliedTransformsRef.current = activeTransforms;
      hasRenderedSourceRef.current = true;
      setImageVersion((v) => v + 1);
      return true;
    },
    [originalCanvasRef]
  );

  /** Draw a procedural preset (or the default sample) at the fixed preset size. */
  const drawPreset = useCallback(
    (
      draw: typeof drawSampleImage,
      activeTransforms: ImageTransforms = transformsRef.current
    ): boolean => {
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) return false;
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

      return renderRawToCanvas(
        { source: rawCanvas, width: PRESET_WIDTH, height: PRESET_HEIGHT },
        maxDimensionRef.current,
        activeTransforms
      );
    },
    [originalCanvasRef, renderRawToCanvas]
  );

  // Draw a loaded HTMLImageElement onto the source canvas constrained to maxDim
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

  // Load image from URL into the source canvas
  const loadImageFromUrl = useCallback(
    (
      url: string,
      seq = ++loadSeqRef.current,
      activeTransforms: ImageTransforms = transformsRef.current
    ) => {
      setLoadError(null);
      setIsProcessing(true);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (seq !== loadSeqRef.current) return;
        revokeActiveObjectUrl();
        loadedImageRef.current = img;
        rawPresetCanvasRef.current = null;
        drawLoadedImageToCanvas(img, maxDimensionRef.current, activeTransforms);
      };
      img.onerror = () => {
        if (seq !== loadSeqRef.current) return;
        revokeActiveObjectUrl();
        loadedImageRef.current = null;
        setLoadError('Could not load the requested image. Showing the default Mountain Sunset sample instead.');
        if (!drawPreset(drawSampleImage, DEFAULT_IMAGE_TRANSFORMS)) {
          setIsProcessing(false);
        }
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
          if (!drawPreset(drawSampleImage, DEFAULT_IMAGE_TRANSFORMS)) {
            setIsProcessing(false);
          }
        } else {
          setLoadError('Could not decode the selected image. Please try a PNG, JPEG, or WebP file.');
          setIsProcessing(false);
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

  // Initialize sample canvas (or restore saved IndexedDB photo draft) on mount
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
        setIsProcessing(true);
        loadBlobIntoCanvas(draft.blob, {
          isRestore: true,
          seq,
          transforms: transformsRef.current,
        });
        return;
      }
      if (draft?.kind === 'preset' && isBuiltInPreset(draft.presetId)) {
        setSelectedPreset(draft.presetId);
        drawPreset(PRESET_DRAWERS[draft.presetId], transformsRef.current);
        return;
      }
      drawPreset(drawSampleImage, transformsRef.current);
    })();

    return () => {
      cancelled = true;
    };
    // Runs once per initial source / draft key once `deferInitialLoad` clears; loaders read latest values via refs.
  }, [deferInitialLoad, initialImageSrc, draftStorageKey]);

  // Re-draw loaded or preset image when maxDimension setting changes (debounced for slider drags)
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

  // Handle a File from local input or Google Photos Picker
  const handleFile = useCallback(
    (file: File) => {
      const seq = ++loadSeqRef.current;
      setSelectedPreset('custom');
      setLoadError(null);
      onSourceReplacedRef.current?.();
      loadBlobIntoCanvas(file, {
        isRestore: false,
        seq,
        transforms: DEFAULT_IMAGE_TRANSFORMS,
      });
      if (draftStorageKey) {
        void saveFilePhotoDraft(draftStorageKey, file, file.name || 'custom-image');
      }
    },
    [draftStorageKey, loadBlobIntoCanvas]
  );

  // Handle custom image upload
  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    handleFile(file);
    e.target.value = '';
  };

  // Handle preset switching
  const handlePresetChange = (val: string) => {
    const seq = ++loadSeqRef.current;
    setSelectedPreset(val);
    setLoadError(null);
    onSourceReplacedRef.current?.();
    if (!originalCanvasRef.current) return;

    if (isBuiltInPreset(val)) {
      revokeActiveObjectUrl();
      loadedImageRef.current = null;
      drawPreset(PRESET_DRAWERS[val], DEFAULT_IMAGE_TRANSFORMS);
      if (draftStorageKey) {
        void savePresetPhotoDraft(draftStorageKey, val);
      }
    } else if (val === 'initial' && initialImageSrc) {
      originalCanvasRef.current.width = PRESET_WIDTH;
      originalCanvasRef.current.height = PRESET_HEIGHT;
      loadImageFromUrl(initialImageSrc, seq, DEFAULT_IMAGE_TRANSFORMS);
    }
  };

  return {
    imageVersion,
    selectedPreset,
    selectedPresetLabel: PRESET_LABELS[selectedPreset] ?? 'Custom',
    hasInitialImage: Boolean(initialImageSrc),
    loadError,
    setLoadError,
    handleFile,
    handleFileUpload,
    handlePresetChange,
    getRawSource,
  };
};

export type ImageSource = ReturnType<typeof useImageSource>;
