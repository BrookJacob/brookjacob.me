/**
 * Shared Pure DSP / Image-Grid Utilities
 *
 * Zero-DOM numeric helpers reused across engraving flow fields and proof
 * low-frequency pressure/roll-up diagnostics.
 */

/** Fast separable 2D box blur on a Float32Array scalar field. */
export function boxBlurFloat(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  const win = 2 * r + 1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let dx = -r; dx <= r; dx++) {
      const cx = dx < 0 ? 0 : dx >= width ? width - 1 : dx;
      sum += src[row + cx];
    }
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum / win;
      const rem = x - r < 0 ? 0 : x - r;
      const add = x + r + 1 >= width ? width - 1 : x + r + 1;
      sum += src[row + add] - src[row + rem];
    }
  }

  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let dy = -r; dy <= r; dy++) {
      const cy = dy < 0 ? 0 : dy >= height ? height - 1 : dy;
      sum += tmp[cy * width + x];
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / win;
      const rem = y - r < 0 ? 0 : y - r;
      const add = y + r + 1 >= height ? height - 1 : y + r + 1;
      sum += tmp[add * width + x] - tmp[rem * width + x];
    }
  }

  return dst;
}
