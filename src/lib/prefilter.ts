import { labToRgb } from './colorMath';

export type PreFilterMode = 'off' | 'gaussian' | 'median' | 'kuwahara';

/**
 * Single pass of a separable box blur on a 3-channel Float32Array (Lab) with clamp-to-edge borders.
 * O(W * H) independent of radius.
 */
const boxBlurLabPass = (
  src: Float32Array,
  temp: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  r: number
): void => {
  const diam = 2 * r + 1;
  const invDiam = 1 / diam;

  // Horizontal pass (src -> temp)
  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 3;
    let s0 = src[rowOff] * (r + 1);
    let s1 = src[rowOff + 1] * (r + 1);
    let s2 = src[rowOff + 2] * (r + 1);

    for (let k = 1; k <= r; k++) {
      const idx = rowOff + Math.min(k, width - 1) * 3;
      s0 += src[idx];
      s1 += src[idx + 1];
      s2 += src[idx + 2];
    }

    for (let x = 0; x < width; x++) {
      const outIdx = rowOff + x * 3;
      temp[outIdx] = s0 * invDiam;
      temp[outIdx + 1] = s1 * invDiam;
      temp[outIdx + 2] = s2 * invDiam;

      const leftIdx = rowOff + Math.max(0, x - r) * 3;
      const rightIdx = rowOff + Math.min(width - 1, x + r + 1) * 3;
      s0 += src[rightIdx] - src[leftIdx];
      s1 += src[rightIdx + 1] - src[leftIdx + 1];
      s2 += src[rightIdx + 2] - src[leftIdx + 2];
    }
  }

  // Vertical pass (temp -> dst) using row-major running column sums for L1 cache locality
  const rowStride = width * 3;
  const colSums = new Float64Array(rowStride);
  for (let i = 0; i < rowStride; i++) {
    colSums[i] = temp[i] * (r + 1);
  }
  for (let k = 1; k <= r; k++) {
    const srcOff = Math.min(k, height - 1) * rowStride;
    for (let i = 0; i < rowStride; i++) {
      colSums[i] += temp[srcOff + i];
    }
  }
  for (let y = 0; y < height; y++) {
    const dstOff = y * rowStride;
    const topOff = Math.max(0, y - r) * rowStride;
    const botOff = Math.min(height - 1, y + r + 1) * rowStride;
    for (let i = 0; i < rowStride; i++) {
      dst[dstOff + i] = colSums[i] * invDiam;
      colSums[i] += temp[botOff + i] - temp[topOff + i];
    }
  }
};

/**
 * Separable Gaussian approximation via 3 box-blur passes on CIELAB Float32Array.
 * Clamp-to-edge borders; O(W * H) independent of radius.
 */
export const filterLabGaussian = (
  lab: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array => {
  const r = Math.floor(radius);
  if (r <= 0 || width <= 0 || height <= 0) return lab;

  const temp = new Float32Array(lab.length);
  let bufA = new Float32Array(lab.length);
  let bufB = new Float32Array(lab.length);

  // Distribute total blur radius across up to 3 box passes so every integer slider step is distinct
  const total = r === 1 ? 1 : Math.round(r * 1.74);
  const r1 = Math.ceil(total / 3);
  const r2 = Math.ceil((total - r1) / 2);
  const r3 = total - r1 - r2;

  boxBlurLabPass(lab, temp, bufA, width, height, r1);
  if (r2 > 0) {
    boxBlurLabPass(bufA, temp, bufB, width, height, r2);
    if (r3 > 0) {
      boxBlurLabPass(bufB, temp, bufA, width, height, r3);
      return bufA;
    }
    return bufB;
  }

  return bufA;
};

/**
 * Edge-preserving Median filter on CIELAB Float32Array using a 256-bin sliding histogram
 * per channel (Huang's algorithm). Clamp-to-edge borders.
 */
export const filterLabMedian = (
  lab: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array => {
  const r = Math.floor(radius);
  if (r <= 0 || width <= 0 || height <= 0) return lab;

  const numPixels = width * height;
  const q0 = new Uint8Array(numPixels);
  const q1 = new Uint8Array(numPixels);
  const q2 = new Uint8Array(numPixels);

  // Quantize Lab channels to 0..255 bins: L* [0..100], a* [-128..127], b* [-128..127]
  for (let p = 0, j = 0; p < numPixels; p++, j += 3) {
    const l = Math.round((lab[j] / 100) * 255);
    const a = Math.round(lab[j + 1] + 128);
    const b = Math.round(lab[j + 2] + 128);
    q0[p] = l < 0 ? 0 : l > 255 ? 255 : l;
    q1[p] = a < 0 ? 0 : a > 255 ? 255 : a;
    q2[p] = b < 0 ? 0 : b > 255 ? 255 : b;
  }

  const out = new Float32Array(lab.length);
  const hist0 = new Int32Array(256);
  const hist1 = new Int32Array(256);
  const hist2 = new Int32Array(256);
  const diam = 2 * r + 1;
  const half = (diam * diam) >> 1;

  const findMedian = (hist: Int32Array): number => {
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc > half) return i;
    }
    return 255;
  };

  for (let y = 0; y < height; y++) {
    hist0.fill(0);
    hist1.fill(0);
    hist2.fill(0);

    // Initialize window at x = 0 with clamp-to-edge
    for (let dy = -r; dy <= r; dy++) {
      const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
      const rowOff = sy * width;
      // Left clamped pixels (dx = -r..0) all map to x = 0
      const p0 = rowOff;
      hist0[q0[p0]] += r + 1;
      hist1[q1[p0]] += r + 1;
      hist2[q2[p0]] += r + 1;
      for (let dx = 1; dx <= r; dx++) {
        const sx = dx >= width ? width - 1 : dx;
        const p = rowOff + sx;
        hist0[q0[p]]++;
        hist1[q1[p]]++;
        hist2[q2[p]]++;
      }
    }

    for (let x = 0; x < width; x++) {
      const outIdx = (y * width + x) * 3;
      out[outIdx] = (findMedian(hist0) / 255) * 100;
      out[outIdx + 1] = findMedian(hist1) - 128;
      out[outIdx + 2] = findMedian(hist2) - 128;

      if (x + 1 < width) {
        const removeX = x - r < 0 ? 0 : x - r;
        const addX = x + r + 1 >= width ? width - 1 : x + r + 1;
        for (let dy = -r; dy <= r; dy++) {
          const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
          const rowOff = sy * width;
          const pRem = rowOff + removeX;
          const pAdd = rowOff + addX;
          hist0[q0[pRem]]--;
          hist1[q1[pRem]]--;
          hist2[q2[pRem]]--;
          hist0[q0[pAdd]]++;
          hist1[q1[pAdd]]++;
          hist2[q2[pAdd]]++;
        }
      }
    }
  }

  return out;
};

/**
 * Painterly edge-preserving Kuwahara filter on CIELAB Float32Array using
 * Summed-Area Tables (SATs) for O(1)-per-pixel quadrant mean & variance at any radius.
 * Clamp-to-edge borders.
 */
export const filterLabKuwahara = (
  lab: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array => {
  const r = Math.floor(radius);
  if (r <= 0 || width <= 0 || height <= 0) return lab;

  const sw = width + 1;
  const sh = height + 1;
  const satLen = sw * sh;

  // Float64 SATs prevent catastrophic cancellation on large images (up to 4068px)
  const satL = new Float64Array(satLen);
  const satA = new Float64Array(satLen);
  const satB = new Float64Array(satLen);
  const satSq = new Float64Array(satLen); // L^2 + a^2 + b^2 for total Lab variance

  for (let y = 0; y < height; y++) {
    let rowL = 0;
    let rowA = 0;
    let rowB = 0;
    let rowSq = 0;
    const dstRow = (y + 1) * sw;
    const prevRow = y * sw;
    const srcRow = y * width * 3;

    for (let x = 0; x < width; x++) {
      const idx = srcRow + x * 3;
      const L = lab[idx];
      const a = lab[idx + 1];
      const b = lab[idx + 2];
      rowL += L;
      rowA += a;
      rowB += b;
      rowSq += L * L + a * a + b * b;

      const pos = dstRow + x + 1;
      const above = prevRow + x + 1;
      satL[pos] = satL[above] + rowL;
      satA[pos] = satA[above] + rowA;
      satB[pos] = satB[above] + rowB;
      satSq[pos] = satSq[above] + rowSq;
    }
  }

  const out = new Float32Array(lab.length);

  for (let y = 0; y < height; y++) {
    const yTop = Math.max(0, y - r);
    const yBot1 = Math.min(height - 1, y + r) + 1;
    const yMid1 = y + 1;
    const rowTop = yTop * sw;
    const rowMid0 = y * sw;
    const rowMid1 = yMid1 * sw;
    const rowBot1 = yBot1 * sw;
    const hTop = yMid1 - yTop;
    const hBot = yBot1 - y;
    const outRow = y * width * 3;

    for (let x = 0; x < width; x++) {
      const xLeft = Math.max(0, x - r);
      const xRight1 = Math.min(width - 1, x + r) + 1;
      const xMid1 = x + 1;
      const wLeft = xMid1 - xLeft;
      const wRight = xRight1 - x;

      // Quadrant 0: TL [xLeft..x] x [yTop..y]
      let invCount = 1 / (wLeft * hTop);
      let i11 = rowMid1 + xMid1;
      let i01 = rowMid1 + xLeft;
      let i10 = rowTop + xMid1;
      let i00 = rowTop + xLeft;
      let mL = (satL[i11] - satL[i01] - satL[i10] + satL[i00]) * invCount;
      let mA = (satA[i11] - satA[i01] - satA[i10] + satA[i00]) * invCount;
      let mB = (satB[i11] - satB[i01] - satB[i10] + satB[i00]) * invCount;
      let bestVar =
        (satSq[i11] - satSq[i01] - satSq[i10] + satSq[i00]) * invCount -
        (mL * mL + mA * mA + mB * mB);
      let bestL = mL;
      let bestA = mA;
      let bestB = mB;

      // Quadrant 1: TR [x..xRight] x [yTop..y]
      invCount = 1 / (wRight * hTop);
      i11 = rowMid1 + xRight1;
      i01 = rowMid1 + x;
      i10 = rowTop + xRight1;
      i00 = rowTop + x;
      mL = (satL[i11] - satL[i01] - satL[i10] + satL[i00]) * invCount;
      mA = (satA[i11] - satA[i01] - satA[i10] + satA[i00]) * invCount;
      mB = (satB[i11] - satB[i01] - satB[i10] + satB[i00]) * invCount;
      let v =
        (satSq[i11] - satSq[i01] - satSq[i10] + satSq[i00]) * invCount -
        (mL * mL + mA * mA + mB * mB);
      if (v < bestVar) {
        bestVar = v;
        bestL = mL;
        bestA = mA;
        bestB = mB;
      }

      // Quadrant 2: BL [xLeft..x] x [y..yBot]
      invCount = 1 / (wLeft * hBot);
      i11 = rowBot1 + xMid1;
      i01 = rowBot1 + xLeft;
      i10 = rowMid0 + xMid1;
      i00 = rowMid0 + xLeft;
      mL = (satL[i11] - satL[i01] - satL[i10] + satL[i00]) * invCount;
      mA = (satA[i11] - satA[i01] - satA[i10] + satA[i00]) * invCount;
      mB = (satB[i11] - satB[i01] - satB[i10] + satB[i00]) * invCount;
      v =
        (satSq[i11] - satSq[i01] - satSq[i10] + satSq[i00]) * invCount -
        (mL * mL + mA * mA + mB * mB);
      if (v < bestVar) {
        bestVar = v;
        bestL = mL;
        bestA = mA;
        bestB = mB;
      }

      // Quadrant 3: BR [x..xRight] x [y..yBot]
      invCount = 1 / (wRight * hBot);
      i11 = rowBot1 + xRight1;
      i01 = rowBot1 + x;
      i10 = rowMid0 + xRight1;
      i00 = rowMid0 + x;
      mL = (satL[i11] - satL[i01] - satL[i10] + satL[i00]) * invCount;
      mA = (satA[i11] - satA[i01] - satA[i10] + satA[i00]) * invCount;
      mB = (satB[i11] - satB[i01] - satB[i10] + satB[i00]) * invCount;
      v =
        (satSq[i11] - satSq[i01] - satSq[i10] + satSq[i00]) * invCount -
        (mL * mL + mA * mA + mB * mB);
      if (v < bestVar) {
        bestL = mL;
        bestA = mA;
        bestB = mB;
      }

      const outIdx = outRow + x * 3;
      out[outIdx] = bestL;
      out[outIdx + 1] = bestA;
      out[outIdx + 2] = bestB;
    }
  }

  return out;
};

/**
 * Dispatch Stage A pre-filter on a cached CIELAB Float32Array.
 */
export const applyLabPreFilter = (
  lab: Float32Array,
  width: number,
  height: number,
  mode: PreFilterMode,
  radius: number
): Float32Array => {
  if (mode === 'off' || radius <= 0) return lab;
  if (mode === 'gaussian') return filterLabGaussian(lab, width, height, radius);
  if (mode === 'median') return filterLabMedian(lab, width, height, radius);
  return filterLabKuwahara(lab, width, height, radius);
};

/**
 * Convert a CIELAB Float32Array back to an RGBA Uint8ClampedArray for histogram / non-Lab spaces.
 */
export const labBufferToRgba = (lab: Float32Array, numPixels: number): Uint8ClampedArray => {
  const rgba = new Uint8ClampedArray(numPixels * 4);
  for (let p = 0, i = 0, j = 0; p < numPixels; p++, i += 4, j += 3) {
    const [r, g, b] = labToRgb(lab[j], lab[j + 1], lab[j + 2]);
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  return rgba;
};
