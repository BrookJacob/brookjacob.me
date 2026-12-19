/**
 * Shared studio image source hook: procedural presets, URL loading,
 * local file upload, filename stem tracking, and native-resolution access.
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
import { drawSampleImage, drawWaveImage, drawForestImage } from '../../../lib/studioPresets';
import { fitWithin, getFilenameStem, PRESET_LABELS } from './downloadUtils';

const PRESET_WIDTH = 600;
const PRESET_HEIGHT = 400;

export type StudioPresetId = 'sunset' | 'wave' | 'forest';

export interface UseStudioImageSourceParams {
  initialImageSrc?: string;
  sourceCanvasRef: RefObject<HTMLCanvasElement | null>;
  maxDimension: number;
  onLoadStart?: () => void;
  onImageReady?: () => void;
}

export const useStudioImageSource = ({
  initialImageSrc,
  sourceCanvasRef,
  maxDimension,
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
  const maxDimensionRef = useRef<number>(maxDimension);
  maxDimensionRef.current = maxDimension;
  const onLoadStartRef = useRef(onLoadStart);
  onLoadStartRef.current = onLoadStart;
  const onImageReadyRef = useRef(onImageReady);
  onImageReadyRef.current = onImageReady;

  const getSourceContext = (): CanvasRenderingContext2D | null =>
    sourceCanvasRef.current?.getContext('2d', { willReadFrequently: true }) ?? null;

  const drawPreset = useCallback(
    (draw: typeof drawSampleImage): boolean => {
      const canvas = sourceCanvasRef.current;
      const ctx = getSourceContext();
      if (!canvas || !ctx) return false;
      canvas.width = PRESET_WIDTH;
      canvas.height = PRESET_HEIGHT;
      draw(ctx, PRESET_WIDTH, PRESET_HEIGHT);
      setNativeSize({ width: PRESET_WIDTH, height: PRESET_HEIGHT });
      setWorkingSize({ width: PRESET_WIDTH, height: PRESET_HEIGHT });
      setImageVersion((v) => v + 1);
      onImageReadyRef.current?.();
      return true;
    },
    [sourceCanvasRef]
  );

  const drawLoadedImageToCanvas = useCallback(
    (img: HTMLImageElement, maxDim: number, skipIfSameSize = false) => {
      const canvas = sourceCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const { width: w, height: h } = fitWithin(img.naturalWidth || img.width, img.naturalHeight || img.height, maxDim);

      if (skipIfSameSize && canvas.width === w && canvas.height === h) {
        return;
      }

      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);
      setNativeSize({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
      });
      setWorkingSize({ width: w, height: h });
      setImageVersion((v) => v + 1);
      onImageReadyRef.current?.();
    },
    [sourceCanvasRef]
  );

  const loadImageFromUrl = useCallback(
    (url: string) => {
      setLoadError(null);
      onLoadStartRef.current?.();
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        loadedImageRef.current = img;
        setSourceFilenameStem(getFilenameStem(url));
        drawLoadedImageToCanvas(img, maxDimensionRef.current);
      };
      img.onerror = () => {
        loadedImageRef.current = null;
        setSourceFilenameStem('sunset');
        setLoadError('Could not load the requested image. Showing the default Mountain Sunset sample instead.');
        drawPreset(drawSampleImage);
      };
      img.src = url;
    },
    [drawLoadedImageToCanvas, drawPreset]
  );

  useEffect(() => {
    if (initialImageSrc) {
      loadImageFromUrl(initialImageSrc);
    } else {
      drawPreset(drawSampleImage);
    }
  }, [initialImageSrc, loadImageFromUrl, drawPreset]);

  useEffect(() => {
    const img = loadedImageRef.current;
    if (!img) return;
    const timer = window.setTimeout(() => {
      drawLoadedImageToCanvas(img, maxDimension, true);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [maxDimension, drawLoadedImageToCanvas]);

  const handleFile = useCallback(
    (file: File) => {
      setSelectedPreset('custom');
      setSourceFilenameStem(getFilenameStem(file.name || 'pasted-image'));
      setLoadError(null);
      onLoadStartRef.current?.();

      const reader = new FileReader();
      reader.onerror = () => {
        setLoadError('Could not read the selected file. Please try a different image.');
        onImageReadyRef.current?.();
      };
      reader.onload = (event) => {
        const img = new Image();
        img.onerror = () => {
          setLoadError('Could not decode the selected image. Please try a PNG, JPEG, or WebP file.');
          onImageReadyRef.current?.();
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
      setSelectedPreset(val);
      setLoadError(null);
      if (val === 'sunset' || val === 'wave' || val === 'forest') {
        loadedImageRef.current = null;
        setSourceFilenameStem(val);
        drawPreset(
          val === 'sunset' ? drawSampleImage : val === 'wave' ? drawWaveImage : drawForestImage
        );
      } else if (val === 'initial' && initialImageSrc) {
        loadImageFromUrl(initialImageSrc);
      }
    },
    [drawPreset, initialImageSrc, loadImageFromUrl]
  );

  /** Reads full native RGBA pixels (from uploaded/URL image if larger than working preview). */
  const readNativePixels = useCallback((): {
    pixels: Uint8ClampedArray;
    width: number;
    height: number;
  } | null => {
    const img = loadedImageRef.current;
    if (img) {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (w > 0 && h > 0) {
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, w, h);
        return { pixels: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
      }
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
  }, [sourceCanvasRef]);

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
    readNativePixels,
  };
};
