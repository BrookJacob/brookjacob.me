/**
 * Source image management: built-in presets, URL loading, local uploads,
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
import { drawSampleImage, drawWaveImage, drawForestImage } from '../../../lib/studioPresets';
import { fitWithin, PRESET_LABELS } from './studioFileUtils';

const PRESET_WIDTH = 600;
const PRESET_HEIGHT = 400;

export interface UseImageSourceParams {
  initialImageSrc?: string;
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  maxDimension: number;
  /**
   * Ref to the worker's processing setter. A ref is used because the worker hook
   * consumes `imageVersion` from this hook and is therefore created afterwards.
   */
  setIsProcessingRef: MutableRefObject<(value: boolean) => void>;
}

export const useImageSource = ({
  initialImageSrc,
  originalCanvasRef,
  maxDimension,
  setIsProcessingRef,
}: UseImageSourceParams) => {
  const [imageVersion, setImageVersion] = useState<number>(0);
  const [selectedPreset, setSelectedPreset] = useState<string>(initialImageSrc ? 'initial' : 'sunset');
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const maxDimensionRef = useRef<number>(maxDimension);
  maxDimensionRef.current = maxDimension;

  const setIsProcessing = (value: boolean) => setIsProcessingRef.current(value);

  const getSourceContext = (): CanvasRenderingContext2D | null =>
    originalCanvasRef.current?.getContext('2d', { willReadFrequently: true }) ?? null;

  /** Draw a procedural preset (or the default sample) at the fixed preset size. */
  const drawPreset = (draw: typeof drawSampleImage): boolean => {
    const origCanvas = originalCanvasRef.current;
    const ctx = getSourceContext();
    if (!origCanvas || !ctx) return false;
    origCanvas.width = PRESET_WIDTH;
    origCanvas.height = PRESET_HEIGHT;
    draw(ctx, PRESET_WIDTH, PRESET_HEIGHT);
    setImageVersion((v) => v + 1);
    return true;
  };

  // Draw a loaded HTMLImageElement onto the source canvas constrained to maxDim
  const drawLoadedImageToCanvas = useCallback(
    (img: HTMLImageElement, maxDim: number, skipIfSameSize = false) => {
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) return;
      const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const { width: w, height: h } = fitWithin(img.width, img.height, maxDim);

      if (skipIfSameSize && origCanvas.width === w && origCanvas.height === h) {
        return;
      }

      origCanvas.width = w;
      origCanvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);
      setImageVersion((v) => v + 1);
    },
    [originalCanvasRef]
  );

  // Load image from URL into the source canvas
  const loadImageFromUrl = (url: string) => {
    setLoadError(null);
    setIsProcessing(true);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loadedImageRef.current = img;
      drawLoadedImageToCanvas(img, maxDimensionRef.current);
    };
    img.onerror = () => {
      loadedImageRef.current = null;
      setLoadError('Could not load the requested image. Showing the default Mountain Sunset sample instead.');
      if (!drawPreset(drawSampleImage)) {
        setIsProcessing(false);
      }
    };
    img.src = url;
  };

  // Initialize sample canvas on mount
  useEffect(() => {
    if (initialImageSrc) {
      loadImageFromUrl(initialImageSrc);
    } else {
      drawPreset(drawSampleImage);
    }
    // Runs once per initial source; loaders read latest values via refs.
  }, [initialImageSrc]);

  // Re-draw loaded image when maxDimension setting changes (debounced for slider drags)
  useEffect(() => {
    const img = loadedImageRef.current;
    if (!img) return;

    const timer = window.setTimeout(() => {
      drawLoadedImageToCanvas(img, maxDimension, true);
    }, 200);

    return () => window.clearTimeout(timer);
  }, [maxDimension, drawLoadedImageToCanvas]);

  // Handle a File from local input or Google Photos Picker
  const handleFile = useCallback(
    (file: File) => {
      setSelectedPreset('custom');
      setLoadError(null);
      const reader = new FileReader();
      reader.onerror = () => {
        setLoadError('Could not read the selected file. Please try a different image.');
        setIsProcessing(false);
      };
      reader.onload = (event) => {
        const img = new Image();
        img.onerror = () => {
          setLoadError('Could not decode the selected image. Please try a PNG, JPEG, or WebP file.');
          setIsProcessing(false);
        };
        img.onload = () => {
          loadedImageRef.current = img;
          drawLoadedImageToCanvas(img, maxDimensionRef.current);
        };
        img.src = event.target?.result as string;
      };
      reader.readAsDataURL(file);
    },
    [drawLoadedImageToCanvas]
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
    setSelectedPreset(val);
    setLoadError(null);
    if (!getSourceContext()) return;

    if (val === 'sunset' || val === 'wave' || val === 'forest') {
      loadedImageRef.current = null;
      drawPreset(val === 'sunset' ? drawSampleImage : val === 'wave' ? drawWaveImage : drawForestImage);
    } else if (val === 'initial' && initialImageSrc) {
      const origCanvas = originalCanvasRef.current;
      if (origCanvas) {
        origCanvas.width = PRESET_WIDTH;
        origCanvas.height = PRESET_HEIGHT;
      }
      loadImageFromUrl(initialImageSrc);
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
  };
};

export type ImageSource = ReturnType<typeof useImageSource>;
