/**
 * High-Resolution Client-Side Scan Loader
 *
 * Uses `createImageBitmap` (with HTMLImageElement fallback) and raw header sniffing
 * (`detectImageIccProfile`) so 20+ megapixel camera photos and flatbed scans never
 * freeze the main thread or trigger base64 DataURL memory spikes.
 *
 * Everything stays strictly on-device.
 */
import { putRgbaToCanvas } from './canvasUtils';
import { detectImageIccProfile } from './scanAlignment';

export interface DecodedScanImage {
  fileName: string;
  fileSizeBytes: number;
  nativeWidth: number;
  nativeHeight: number;
  /** Working preview RGBA buffer (longest edge <= maxPreviewDim) */
  previewRgba: Uint8ClampedArray;
  previewWidth: number;
  previewHeight: number;
  /** Object URL for fast full-res readback or display; caller should call revoke() when replaced. */
  iccInfo: {
    hasEmbeddedProfile: boolean;
    isLikelySrgb: boolean;
    note?: string;
  };
  /** Read full-resolution RGBA lazily when running final high-precision alignment/diffing. */
  readFullResRgba: (maxDim?: number) => Promise<{
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
  }>;
  dispose: () => void;
}

export async function loadScanFile(
  file: File,
  maxPreviewDim = 1600
): Promise<DecodedScanImage> {
  if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name)) {
    throw new Error('Unsupported file type. Please choose a PNG, JPEG, or WebP scan.');
  }

  // Sniff first 128 KB for embedded ICC profile chunks without loading the whole file twice
  const headBuf = new Uint8Array(await file.slice(0, 131072).arrayBuffer());
  const iccInfo = detectImageIccProfile(headBuf);

  const objectUrl = URL.createObjectURL(file);
  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  let nativeWidth = 0;
  let nativeHeight = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      nativeWidth = bitmap.width;
      nativeHeight = bitmap.height;
    } else {
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not decode image file.'));
        el.src = objectUrl;
      });
      nativeWidth = imgEl.naturalWidth || imgEl.width;
      nativeHeight = imgEl.naturalHeight || imgEl.height;
    }
  } catch {
    URL.revokeObjectURL(objectUrl);
    throw new Error(
      'Could not decode that image. Try re-saving as PNG or JPEG (HEIC/TIFF may not decode in all browsers).'
    );
  }

  if (nativeWidth <= 0 || nativeHeight <= 0) {
    bitmap?.close();
    URL.revokeObjectURL(objectUrl);
    throw new Error('Image dimensions are invalid (0×0).');
  }

  const drawAtMax = (maxDim: number): { rgba: Uint8ClampedArray; width: number; height: number } => {
    const longest = Math.max(nativeWidth, nativeHeight);
    const scale = longest > maxDim ? maxDim / longest : 1;
    const width = Math.max(1, Math.round(nativeWidth * scale));
    const height = Math.max(1, Math.round(nativeHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D canvas context unavailable.');
    ctx.drawImage((bitmap ?? imgEl) as CanvasImageSource, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    return { rgba: new Uint8ClampedArray(imgData.data), width, height };
  };

  const preview = drawAtMax(maxPreviewDim);

  return {
    fileName: file.name,
    fileSizeBytes: file.size,
    nativeWidth,
    nativeHeight,
    previewRgba: preview.rgba,
    previewWidth: preview.width,
    previewHeight: preview.height,
    iccInfo,
    readFullResRgba: async (maxDim = 3200) => drawAtMax(maxDim),
    dispose: () => {
      bitmap?.close();
      bitmap = null;
      imgEl = null;
      URL.revokeObjectURL(objectUrl);
    },
  };
}

/**
 * Helper to draw an RGBA buffer onto a canvas element sized to match.
 * Uses `putRgbaToCanvas` for zero-copy upload when `rgba` is a `Uint8ClampedArray`.
 */
export function drawRgbaToCanvas(
  canvas: HTMLCanvasElement | null,
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): void {
  if (!canvas || width <= 0 || height <= 0) return;
  const clamped =
    rgba instanceof Uint8ClampedArray
      ? rgba
      : new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  putRgbaToCanvas(canvas, clamped, width, height);
}

/**
 * Encode an RGBA buffer directly to a PNG Blob via an offscreen canvas.
 */
export async function rgbaToPngBlob(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  drawRgbaToCanvas(canvas, rgba, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  if (!blob) throw new Error('Failed to encode PNG from image buffer.');
  return blob;
}

/**
 * Downsample an RGBA buffer to fit within maxDim using nearest/box sampling (fast, pure).
 */
export function downsampleRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  maxDim: number
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxDim) {
    return {
      rgba: rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba),
      width: srcW,
      height: srcH,
    };
  }
  const scale = maxDim / longest;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) / scale));
      const si = (sy * srcW + sx) * 4;
      const di = (y * width + x) * 4;
      out[di] = rgba[si];
      out[di + 1] = rgba[si + 1];
      out[di + 2] = rgba[si + 2];
      out[di + 3] = 255;
    }
  }
  return { rgba: out, width, height };
}
