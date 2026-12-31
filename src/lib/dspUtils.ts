/**
 * Shared Pure DSP / Image-Grid Utilities
 *
 * Zero-DOM numeric helpers reused across engraving flow fields and proof
 * low-frequency pressure/roll-up diagnostics.
 */

/**
 * Fast separable 2D box blur on a Float32Array scalar field, writing into caller-provided `dst`.
 * Both horizontal and vertical passes traverse memory in row-major order to avoid L1/L2 cache
 * thrashing at high resolutions (up to 4068px).
 */
export function boxBlurFloatInto(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  tmp: Float32Array,
  dst: Float32Array
): Float32Array {
  if (width <= 0 || height <= 0) return dst;
  const r = Math.max(1, Math.round(radius));
  const win = 2 * r + 1;
  const invWin = 1 / win;
  const maxX = width - 1;
  const maxY = height - 1;

  // Horizontal pass (row-major)
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let dx = -r; dx <= r; dx++) {
      const cx = dx < 0 ? 0 : dx > maxX ? maxX : dx;
      sum += src[row + cx];
    }
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum * invWin;
      const rem = x - r < 0 ? 0 : x - r;
      const add = x + r + 1 > maxX ? maxX : x + r + 1;
      sum += src[row + add] - src[row + rem];
    }
  }

  // Vertical pass (row-major using a 1D Float64 running column-sum strip for exact 64-bit parity & sequential access)
  const colSum = new Float64Array(width);
  for (let dy = -r; dy <= r; dy++) {
    const cy = dy < 0 ? 0 : dy > maxY ? maxY : dy;
    const rowOff = cy * width;
    for (let x = 0; x < width; x++) {
      colSum[x] += tmp[rowOff + x];
    }
  }
  for (let y = 0; y < height; y++) {
    const dstRow = y * width;
    const remRow = (y - r < 0 ? 0 : y - r) * width;
    const addRow = (y + r + 1 > maxY ? maxY : y + r + 1) * width;
    for (let x = 0; x < width; x++) {
      dst[dstRow + x] = colSum[x] * invWin;
      colSum[x] += tmp[addRow + x] - tmp[remRow + x];
    }
  }

  return dst;
}

/** Fast separable 2D box blur on a Float32Array scalar field. */
export function boxBlurFloat(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  return boxBlurFloatInto(src, width, height, radius, tmp, dst);
}
