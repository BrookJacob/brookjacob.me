export type ColorSpaceMode = 'lab' | 'false-lab' | 'rgb';

export interface ColorSwatch {
  r: number;
  g: number;
  b: number;
  hex: string;
  lightness: number;
  inkPass: number;
  isPinned?: boolean;
  inkR?: number;
  inkG?: number;
  inkB?: number;
  inkHex?: string;
}

export interface NearDuplicatePair {
  indexA: number;
  indexB: number;
  swatchA: ColorSwatch;
  swatchB: ColorSwatch;
  deltaE: number;
}

export const NEAR_DUPLICATE_DELTA_E = 10;

// Convert normalized sRGB channel (0..1) to linear light (0..1)
export const srgbToLinear = (c: number): number => {
  const clamped = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return clamped > 0.04045 ? Math.pow((clamped + 0.055) / 1.055, 2.4) : clamped / 12.92;
};

// Convert linear light channel (0..1) to normalized sRGB (0..1)
export const linearToSrgb = (v: number): number => {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v > 0.0031308 ? 1.055 * Math.pow(v, 1 / 2.4) - 0.055 : 12.92 * v;
};

// Exact Float64 LUT for integer 8-bit sRGB bytes -> linear light (preserves bit-identical IEEE-754 parity)
const SRGB_BYTE_TO_LINEAR_LUT = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  SRGB_BYTE_TO_LINEAR_LUT[i] = srgbToLinear(i / 255);
}

// High-resolution LUT for linear light (> 0.0031308) -> 8-bit sRGB bytes
const LINEAR_TO_SRGB_LUT_SIZE = 8192;
const LINEAR_TO_SRGB_BYTE_LUT = new Uint8ClampedArray(LINEAR_TO_SRGB_LUT_SIZE + 1);
for (let i = 0; i <= LINEAR_TO_SRGB_LUT_SIZE; i++) {
  LINEAR_TO_SRGB_BYTE_LUT[i] = Math.min(
    255,
    Math.max(0, Math.round(linearToSrgb(i / LINEAR_TO_SRGB_LUT_SIZE) * 255))
  );
}

const fastSrgbByteToLinear = (c: number): number => {
  if ((c | 0) === c && c >= 0 && c <= 255) {
    return SRGB_BYTE_TO_LINEAR_LUT[c];
  }
  return srgbToLinear(c / 255);
};

const fastLinearToSrgbByte = (v: number): number => {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  if (v <= 0.0031308) return Math.round(v * 3294.6); // 12.92 * 255 exact
  return LINEAR_TO_SRGB_BYTE_LUT[(v * LINEAR_TO_SRGB_LUT_SIZE + 0.5) | 0];
};

// Convert hex string to RGB
export const hexToRgb = (hex: string): { r: number; g: number; b: number } => {
  const cleaned = hex.replace('#', '');
  const num = parseInt(cleaned, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
};

// Convert RGB to hex string
export const rgbToHex = (r: number, g: number, b: number): string => {
  return '#' + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
};

const LAB_EPS = 0.008856;
const LAB_OFFSET = 16 / 116;

// Allocation-free sRGB -> CIELAB (L*a*b*) writing into out[offset..offset+2]
export const rgbToLabInto = (
  r: number,
  g: number,
  b: number,
  out: Float32Array | Float64Array | number[],
  offset: number
): void => {
  const sr = fastSrgbByteToLinear(r);
  const sg = fastSrgbByteToLinear(g);
  const sb = fastSrgbByteToLinear(b);

  const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
  const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750) / 1.00000;
  const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;

  const fx = x > LAB_EPS ? Math.cbrt(x) : 7.787 * x + LAB_OFFSET;
  const fy = y > LAB_EPS ? Math.cbrt(y) : 7.787 * y + LAB_OFFSET;
  const fz = z > LAB_EPS ? Math.cbrt(z) : 7.787 * z + LAB_OFFSET;

  out[offset] = 116 * fy - 16;
  out[offset + 1] = 500 * (fx - fy);
  out[offset + 2] = 200 * (fy - fz);
};

// Convert sRGB to CIELAB (L*a*b*) matching main.py (cv2.COLOR_RGB2Lab)
export const rgbToLab = (r: number, g: number, b: number): [number, number, number] => {
  const sr = fastSrgbByteToLinear(r);
  const sg = fastSrgbByteToLinear(g);
  const sb = fastSrgbByteToLinear(b);

  const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
  const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750) / 1.00000;
  const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;

  const fx = x > LAB_EPS ? Math.cbrt(x) : 7.787 * x + LAB_OFFSET;
  const fy = y > LAB_EPS ? Math.cbrt(y) : 7.787 * y + LAB_OFFSET;
  const fz = z > LAB_EPS ? Math.cbrt(z) : 7.787 * z + LAB_OFFSET;

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};

// Squared Euclidean distance in 3D color space (Delta E^2 in CIELAB)
export const labDistSq = (c1: [number, number, number], c2: [number, number, number]): number => {
  const dL = c1[0] - c2[0];
  const da = c1[1] - c2[1];
  const db = c1[2] - c2[2];
  return dL * dL + da * da + db * db;
};

// False CIELAB conversion - falsely interprets sRGB [R, G, B] bytes directly as [L*, a*, b*]
// This happy accident produced the iconic palette in the physical print "View From A Distance"!
export const rgbToFalseLab = (r: number, g: number, b: number): [number, number, number] => {
  const L = (r / 255) * 100;
  const a = g - 128;
  const bVal = b - 128;
  return [L, a, bVal];
};

// Allocation-free CIELAB [L*, a*, b*] -> 8-bit sRGB writing into out[offset..offset+2]
export const labToRgbInto = (
  L: number,
  a: number,
  b: number,
  out: Uint8ClampedArray | Uint8Array,
  offset: number
): void => {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const fx3 = fx * fx * fx;
  const fy3 = fy * fy * fy;
  const fz3 = fz * fz * fz;

  const x = (fx3 > LAB_EPS ? fx3 : (fx - LAB_OFFSET) / 7.787) * 0.95047;
  const y = (fy3 > LAB_EPS ? fy3 : (fy - LAB_OFFSET) / 7.787) * 1.00000;
  const z = (fz3 > LAB_EPS ? fz3 : (fz - LAB_OFFSET) / 7.787) * 1.08883;

  const rLinear = x * 3.2406 + y * -1.5372 + z * -0.4986;
  const gLinear = x * -0.9689 + y * 1.8758 + z * 0.0415;
  const bLinear = x * 0.0557 + y * -0.2040 + z * 1.0570;

  out[offset] = fastLinearToSrgbByte(rLinear);
  out[offset + 1] = fastLinearToSrgbByte(gLinear);
  out[offset + 2] = fastLinearToSrgbByte(bLinear);
};

// Convert CIELAB [L*, a*, b*] back to sRGB [R, G, B]
export const labToRgb = (L: number, a: number, b: number): [number, number, number] => {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const fx3 = fx * fx * fx;
  const fy3 = fy * fy * fy;
  const fz3 = fz * fz * fz;

  const x = (fx3 > LAB_EPS ? fx3 : (fx - LAB_OFFSET) / 7.787) * 0.95047;
  const y = (fy3 > LAB_EPS ? fy3 : (fy - LAB_OFFSET) / 7.787) * 1.00000;
  const z = (fz3 > LAB_EPS ? fz3 : (fz - LAB_OFFSET) / 7.787) * 1.08883;

  const rLinear = x * 3.2406 + y * -1.5372 + z * -0.4986;
  const gLinear = x * -0.9689 + y * 1.8758 + z * 0.0415;
  const bLinear = x * 0.0557 + y * -0.2040 + z * 1.0570;

  return [
    fastLinearToSrgbByte(rLinear),
    fastLinearToSrgbByte(gLinear),
    fastLinearToSrgbByte(bLinear),
  ];
};

// Precompute a packed Float32Array [L*, a*, b*, ...] buffer for an entire RGBA pixel buffer
export const buildLabBuffer = (pixels: Uint8ClampedArray, numPixels: number): Float32Array => {
  const labBuffer = new Float32Array(numPixels * 3);
  for (let p = 0, i = 0, j = 0; p < numPixels; p++, i += 4, j += 3) {
    rgbToLabInto(pixels[i], pixels[i + 1], pixels[i + 2], labBuffer, j);
  }
  return labBuffer;
};

// Find all swatch pairs with perceptual CIELAB Delta E below threshold, sorted closest-first
export const findNearDuplicatePairs = (
  swatches: ColorSwatch[],
  threshold: number = NEAR_DUPLICATE_DELTA_E
): NearDuplicatePair[] => {
  if (swatches.length < 2) return [];
  const labs = swatches.map((s) => rgbToLab(s.r, s.g, s.b));
  const pairs: NearDuplicatePair[] = [];

  for (let i = 0; i < swatches.length; i++) {
    for (let j = i + 1; j < swatches.length; j++) {
      const deltaE = Math.sqrt(labDistSq(labs[i], labs[j]));
      if (deltaE < threshold) {
        pairs.push({
          indexA: i,
          indexB: j,
          swatchA: swatches[i],
          swatchB: swatches[j],
          deltaE,
        });
      }
    }
  }

  return pairs.sort((a, b) => a.deltaE - b.deltaE);
};

// Merge two swatches in a label map without re-running K-Means, re-sorting by CIELAB L*
export const mergeSwatchPair = (
  sList: ColorSwatch[],
  rawIndices: Uint8Array,
  indexA: number,
  indexB: number
): { nextSwatches: ColorSwatch[]; nextRawIndices: Uint8Array } => {
  const keepIdx = Math.min(indexA, indexB);
  const dropIdx = Math.max(indexA, indexB);
  const swatchA = sList[keepIdx];
  const swatchB = sList[dropIdx];

  let countA = 0;
  let countB = 0;
  for (let p = 0; p < rawIndices.length; p++) {
    const idx = rawIndices[p];
    if (idx === keepIdx) countA++;
    else if (idx === dropIdx) countB++;
  }

  let r: number;
  let g: number;
  let b: number;
  let isPinned = false;

  if (swatchA.isPinned && !swatchB.isPinned) {
    ({ r, g, b } = swatchA);
    isPinned = true;
  } else if (swatchB.isPinned && !swatchA.isPinned) {
    ({ r, g, b } = swatchB);
    isPinned = true;
  } else {
    const total = countA + countB;
    if (total > 0) {
      r = Math.round((swatchA.r * countA + swatchB.r * countB) / total);
      g = Math.round((swatchA.g * countA + swatchB.g * countB) / total);
      b = Math.round((swatchA.b * countA + swatchB.b * countB) / total);
    } else {
      r = Math.round((swatchA.r + swatchB.r) / 2);
      g = Math.round((swatchA.g + swatchB.g) / 2);
      b = Math.round((swatchA.b + swatchB.b) / 2);
    }
    isPinned = Boolean(swatchA.isPinned && swatchB.isPinned);
  }

  const mergedSwatch: ColorSwatch = {
    r,
    g,
    b,
    hex: rgbToHex(r, g, b),
    lightness: rgbToLab(r, g, b)[0],
    inkPass: 1,
    isPinned,
  };

  const tagged: { swatch: ColorSwatch; oldIndices: number[] }[] = [];
  for (let i = 0; i < sList.length; i++) {
    if (i === keepIdx) {
      tagged.push({ swatch: mergedSwatch, oldIndices: [keepIdx, dropIdx] });
    } else if (i !== dropIdx) {
      tagged.push({ swatch: { ...sList[i] }, oldIndices: [i] });
    }
  }

  tagged.sort((a, b) => b.swatch.lightness - a.swatch.lightness);

  const oldToNew = new Uint8Array(sList.length);
  const nextSwatches: ColorSwatch[] = tagged.map((entry, newIdx) => {
    entry.swatch.inkPass = newIdx + 1;
    for (const oldIdx of entry.oldIndices) {
      oldToNew[oldIdx] = newIdx;
    }
    return entry.swatch;
  });

  const nextRawIndices = new Uint8Array(rawIndices.length);
  for (let p = 0; p < rawIndices.length; p++) {
    nextRawIndices[p] = oldToNew[rawIndices[p]];
  }

  return { nextSwatches, nextRawIndices };
};

// Iteratively merge all near-duplicate swatch pairs (closest Delta E first) until none remain
export const mergeAllNearDuplicateSwatches = (
  sList: ColorSwatch[],
  rawIndices: Uint8Array,
  threshold: number = NEAR_DUPLICATE_DELTA_E
): { nextSwatches: ColorSwatch[]; nextRawIndices: Uint8Array } => {
  let currentSwatches = sList;
  let currentRawIndices = rawIndices;

  while (currentSwatches.length > 2) {
    const labs = currentSwatches.map((s) => rgbToLab(s.r, s.g, s.b));
    let bestI = -1;
    let bestJ = -1;
    let bestDeltaE = threshold;

    for (let i = 0; i < currentSwatches.length; i++) {
      for (let j = i + 1; j < currentSwatches.length; j++) {
        const dE = Math.sqrt(labDistSq(labs[i], labs[j]));
        if (dE < bestDeltaE) {
          bestDeltaE = dE;
          bestI = i;
          bestJ = j;
        }
      }
    }

    if (bestI === -1) break;

    const merged = mergeSwatchPair(currentSwatches, currentRawIndices, bestI, bestJ);
    currentSwatches = merged.nextSwatches;
    currentRawIndices = merged.nextRawIndices;
  }

  return { nextSwatches: currentSwatches, nextRawIndices: currentRawIndices };
};
