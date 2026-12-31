/**
 * Shared Canvas & ImageData Helpers
 *
 * Eliminates unnecessary full-resolution TypedArray copies and avoids
 * reallocating GPU canvas backing stores when dimensions haven't changed.
 */

export interface CanvasDirtyRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const canvasImageDataCache = new WeakMap<HTMLCanvasElement, ImageData>();

/**
 * Wrap an RGBA `Uint8ClampedArray` in an `ImageData` without copying its backing buffer
 * whenever the buffer is already a standard `ArrayBuffer` (the normal Worker / CPU case).
 */
export function createZeroCopyImageData(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): ImageData {
  if (rgba.buffer instanceof ArrayBuffer) {
    return new ImageData(
      rgba as Uint8ClampedArray<ArrayBuffer>,
      width,
      height
    );
  }
  return new ImageData(new Uint8ClampedArray(rgba), width, height);
}

/**
 * Return a cached `ImageData` sized `(width, height)` for `canvas`, creating a new one
 * only when dimensions change. Avoids multi-megabyte allocations on repeated repaints.
 */
export function getReusableImageData(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): ImageData {
  const cached = canvasImageDataCache.get(canvas);
  if (cached && cached.width === width && cached.height === height) {
    return cached;
  }
  const fresh = ctx.createImageData(width, height);
  canvasImageDataCache.set(canvas, fresh);
  return fresh;
}

/**
 * Upload an RGBA buffer onto `canvas` while preserving the GPU backing store when
 * `width`/`height` are unchanged and avoiding redundant buffer copies.
 */
export function putRgbaToCanvas(
  canvas: HTMLCanvasElement,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  dirtyRect?: CanvasDirtyRect | null
): void {
  if (width <= 0 || height <= 0) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const imgData = createZeroCopyImageData(rgba, width, height);
  if (dirtyRect) {
    const x0 = Math.max(0, Math.min(width - 1, Math.floor(dirtyRect.x0)));
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(dirtyRect.y0)));
    const x1 = Math.max(x0, Math.min(width - 1, Math.ceil(dirtyRect.x1)));
    const y1 = Math.max(y0, Math.min(height - 1, Math.ceil(dirtyRect.y1)));
    ctx.putImageData(imgData, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  } else {
    ctx.putImageData(imgData, 0, 0);
  }
}
