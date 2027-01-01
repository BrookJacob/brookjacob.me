import {
  hexToRgb,
  rgbToHex,
  rgbToLab,
  labDistSq,
  rgbToFalseLab,
  labToRgb,
  buildLabBuffer,
  type ColorSpaceMode,
  type ColorSwatch,
} from './colorMath';
import {
  smoothLabelMap,
  type SmoothingStats,
} from './labelSmoothing';
import {
  computeAccentBinWeight,
  wuQuantizeBins,
  type WuHistogramBin,
} from './wuQuantizer';

export { buildLabBuffer, type ColorSpaceMode, type ColorSwatch };

export type SamplingMethod = 'wu-kmeans' | 'accent-wu-kmeans' | 'kmeans';

export const isSamplingMethod = (value: unknown): value is SamplingMethod =>
  value === 'wu-kmeans' || value === 'accent-wu-kmeans' || value === 'kmeans';

export interface QuantizeRequestPayload {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  paletteSize: number;
  motherMix: number;
  motherHex: string;
  pinnedColors: string[];
  colorSpace: ColorSpaceMode;
  samplingMethod?: SamplingMethod;
  shapeSmoothing: number;
  minIslandArea: number;
  protectDarkestInk: boolean;
  labBuffer?: Float32Array;
}

export interface QuantizeResultPayload {
  rawSwatches: ColorSwatch[];
  swatches: ColorSwatch[];
  rawIndices: Uint8Array;
  indices: Uint8Array;
  previewIndices: Uint8Array;
  previewWidth: number;
  previewHeight: number;
  changedMask: Uint8Array;
  stats: SmoothingStats;
  width: number;
  height: number;
  shapeSmoothing: number;
  minIslandArea: number;
  protectDarkestInk: boolean;
}

// Full quantization pipeline: 5-bit weighted histogram -> Wu/Celebi or K-Means++ seeding -> weighted K-Means
// -> mother color harmony -> CIELAB L* sort -> pixel assignment -> Stage B/C label smoothing
export const quantizeImage = (req: QuantizeRequestPayload): QuantizeResultPayload => {
  const {
    pixels: sourceData,
    width,
    height,
    paletteSize,
    motherMix,
    motherHex,
    pinnedColors,
    colorSpace,
    samplingMethod = 'kmeans',
    shapeSmoothing,
    minIslandArea,
    protectDarkestInk,
  } = req;

  const toClusterSpace = (r: number, g: number, b: number): [number, number, number] => {
    if (colorSpace === 'lab') return rgbToLab(r, g, b);
    if (colorSpace === 'false-lab') return rgbToFalseLab(r, g, b);
    return [r, g, b];
  };

  const fromClusterSpace = (c0: number, c1: number, c2: number): [number, number, number] => {
    if (colorSpace === 'lab') return labToRgb(c0, c1, c2);
    if (colorSpace === 'false-lab') {
      return [
        Math.min(255, Math.max(0, Math.round((c0 / 100) * 255))),
        Math.min(255, Math.max(0, Math.round(c1 + 128))),
        Math.min(255, Math.max(0, Math.round(c2 + 128))),
      ];
    }
    return [
      Math.min(255, Math.max(0, Math.round(c0))),
      Math.min(255, Math.max(0, Math.round(c1))),
      Math.min(255, Math.max(0, Math.round(c2))),
    ];
  };

  // Build full-image weighted 5-bit-per-channel color histogram (32x32x32 = 32,768 bins)
  const binCounts = new Uint32Array(32768);
  const binSumR = new Uint32Array(32768);
  const binSumG = new Uint32Array(32768);
  const binSumB = new Uint32Array(32768);

  for (let i = 0; i < sourceData.length; i += 4) {
    const r = sourceData[i];
    const g = sourceData[i + 1];
    const b = sourceData[i + 2];
    const binIdx = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    binCounts[binIdx]++;
    binSumR[binIdx] += r;
    binSumG[binIdx] += g;
    binSumB[binIdx] += b;
  }

  const useAccentWeights = samplingMethod === 'accent-wu-kmeans';
  const useWuInit = samplingMethod === 'wu-kmeans' || useAccentWeights;

  const weightedBins: { coord: [number, number, number]; weight: number }[] = [];
  const wuBins: WuHistogramBin[] = [];
  let totalWeight = 0;

  for (let binIdx = 0; binIdx < 32768; binIdx++) {
    const count = binCounts[binIdx];
    if (count > 0) {
      const avgR = binSumR[binIdx] / count;
      const avgG = binSumG[binIdx] / count;
      const avgB = binSumB[binIdx] / count;
      const coord = toClusterSpace(avgR, avgG, avgB);

      let weight = count;
      if (useAccentWeights) {
        const lab = colorSpace === 'lab' ? coord : rgbToLab(avgR, avgG, avgB);
        weight = computeAccentBinWeight(count, lab[0], lab[1], lab[2]);
      }

      weightedBins.push({ coord, weight });
      totalWeight += weight;

      if (useWuInit) {
        wuBins.push({
          r5: (binIdx >> 10) & 31,
          g5: (binIdx >> 5) & 31,
          b5: binIdx & 31,
          avgR,
          avgG,
          avgB,
          weight,
        });
      }
    }
  }

  const centroids: [number, number, number][] = [];
  const pinnedRgbList = pinnedColors.map(hexToRgb);

  pinnedRgbList.forEach((c) => {
    centroids.push(toClusterSpace(c.r, c.g, c.b));
  });

  if (useWuInit && weightedBins.length > 0 && centroids.length < paletteSize) {
    const targetWuColors =
      centroids.length === 0
        ? paletteSize
        : Math.min(32, paletteSize + centroids.length);
    const wuCentroids = wuQuantizeBins(wuBins, targetWuColors);
    const candidates = wuCentroids.map((c) => toClusterSpace(c.r, c.g, c.b));

    if (centroids.length === 0) {
      for (let i = 0; i < candidates.length && centroids.length < paletteSize; i++) {
        centroids.push(candidates[i]);
      }
    } else {
      // Greedily pick Wu candidates farthest from existing (pinned + selected) centroids
      const used = new Uint8Array(candidates.length);
      while (centroids.length < paletteSize) {
        let bestIdx = -1;
        let bestMinDist = -1;
        for (let i = 0; i < candidates.length; i++) {
          if (used[i]) continue;
          let minDist = Infinity;
          for (let j = 0; j < centroids.length; j++) {
            const d = labDistSq(candidates[i], centroids[j]);
            if (d < minDist) minDist = d;
          }
          if (minDist > bestMinDist) {
            bestMinDist = minDist;
            bestIdx = i;
          }
        }
        if (bestIdx < 0) break;
        used[bestIdx] = 1;
        centroids.push(candidates[bestIdx]);
      }
    }
  } else if (weightedBins.length > 0 && centroids.length < paletteSize) {
    // Deterministic seeded PRNG (Mulberry32) for repeatable K-Means++ D^2 initialization
    let rngState = 0x6d2b79f5;
    const nextRand = () => {
      rngState = (rngState + 0x6d2b79f5) | 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const numBins = weightedBins.length;
    const minDistSq = new Float64Array(numBins);
    minDistSq.fill(Infinity);

    if (centroids.length === 0) {
      const target = nextRand() * totalWeight;
      let acc = 0;
      let chosenIdx = numBins - 1;
      for (let i = 0; i < numBins; i++) {
        acc += weightedBins[i].weight;
        if (acc >= target) {
          chosenIdx = i;
          break;
        }
      }
      centroids.push([...weightedBins[chosenIdx].coord]);
    }

    for (let i = 0; i < numBins; i++) {
      const coord = weightedBins[i].coord;
      let best = Infinity;
      for (const c of centroids) {
        const d = labDistSq(coord, c);
        if (d < best) best = d;
      }
      minDistSq[i] = best;
    }

    while (centroids.length < paletteSize) {
      let totalWeightedDist = 0;
      for (let i = 0; i < numBins; i++) {
        totalWeightedDist += weightedBins[i].weight * minDistSq[i];
      }
      if (totalWeightedDist <= 0) break;

      const target = nextRand() * totalWeightedDist;
      let acc = 0;
      let chosenIdx = numBins - 1;
      for (let i = 0; i < numBins; i++) {
        acc += weightedBins[i].weight * minDistSq[i];
        if (acc >= target) {
          chosenIdx = i;
          break;
        }
      }

      const newCentroid: [number, number, number] = [...weightedBins[chosenIdx].coord];
      centroids.push(newCentroid);

      for (let i = 0; i < numBins; i++) {
        const d = labDistSq(weightedBins[i].coord, newCentroid);
        if (d < minDistSq[i]) {
          minDistSq[i] = d;
        }
      }
    }
  }

  // Weighted K-Means clustering in active color space (flattened typed arrays for cache locality, bit-exact Float64 math)
  const numPinned = pinnedRgbList.length;
  const kCount = centroids.length;
  const numBins = weightedBins.length;
  const binAssignments = new Int16Array(numBins);
  binAssignments.fill(-1);

  const binC0 = new Float64Array(numBins);
  const binC1 = new Float64Array(numBins);
  const binC2 = new Float64Array(numBins);
  const binW = new Float64Array(numBins);
  for (let i = 0; i < numBins; i++) {
    const { coord, weight } = weightedBins[i];
    binC0[i] = coord[0];
    binC1[i] = coord[1];
    binC2[i] = coord[2];
    binW[i] = weight;
  }

  const cent0 = new Float64Array(kCount);
  const cent1 = new Float64Array(kCount);
  const cent2 = new Float64Array(kCount);
  for (let k = 0; k < kCount; k++) {
    cent0[k] = centroids[k][0];
    cent1[k] = centroids[k][1];
    cent2[k] = centroids[k][2];
  }

  const sum0 = new Float64Array(kCount);
  const sum1 = new Float64Array(kCount);
  const sum2 = new Float64Array(kCount);
  const weightSum = new Float64Array(kCount);
  const maxIterations = useWuInit ? 20 : 10;

  for (let iter = 0; iter < maxIterations && kCount > numPinned; iter++) {
    sum0.fill(0);
    sum1.fill(0);
    sum2.fill(0);
    weightSum.fill(0);
    let changed = false;

    for (let i = 0; i < numBins; i++) {
      const c0 = binC0[i];
      const c1 = binC1[i];
      const c2 = binC2[i];
      const weight = binW[i];
      let minDist = Infinity;
      let bestK = 0;
      for (let k = 0; k < kCount; k++) {
        const d0 = c0 - cent0[k];
        const d1 = c1 - cent1[k];
        const d2 = c2 - cent2[k];
        const dist = d0 * d0 + d1 * d1 + d2 * d2;
        if (dist < minDist) {
          minDist = dist;
          bestK = k;
        }
      }
      if (binAssignments[i] !== bestK) {
        binAssignments[i] = bestK;
        changed = true;
      }
      sum0[bestK] += c0 * weight;
      sum1[bestK] += c1 * weight;
      sum2[bestK] += c2 * weight;
      weightSum[bestK] += weight;
    }

    for (let k = numPinned; k < kCount; k++) {
      const w = weightSum[k];
      if (w > 0) {
        cent0[k] = sum0[k] / w;
        cent1[k] = sum1[k] / w;
        cent2[k] = sum2[k] / w;
      }
    }

    if (!changed) break;
  }

  for (let k = numPinned; k < kCount; k++) {
    centroids[k] = [cent0[k], cent1[k], cent2[k]];
  }

  // Convert clustered centroids back to sRGB (preserving exact RGB for pinned colors)
  const rgbCentroids: [number, number, number][] = centroids.map((c, idx) => {
    if (idx < numPinned) {
      const pinned = pinnedRgbList[idx];
      return [pinned.r, pinned.g, pinned.b];
    }
    return fromClusterSpace(c[0], c[1], c[2]);
  });

  // Mother Color Harmony Integration & False CIELAB Translation
  const motherRgb = hexToRgb(motherHex);
  const mixRatio = motherMix / 100;

  const harmonizedCentroids = rgbCentroids.map(([r, g, b], idx) => {
    if (idx < numPinned) {
      return [r, g, b];
    }

    let cr = r;
    let cg = g;
    let cb = b;
    if (motherMix > 0) {
      cr = Math.round(r * (1 - mixRatio) + motherRgb.r * mixRatio);
      cg = Math.round(g * (1 - mixRatio) + motherRgb.g * mixRatio);
      cb = Math.round(b * (1 - mixRatio) + motherRgb.b * mixRatio);
    }

    if (colorSpace === 'false-lab') {
      const [fl, fa, fb] = rgbToFalseLab(cr, cg, cb);
      return labToRgb(fl, fa, fb);
    }

    return [cr, cg, cb];
  });

  // Deduplicate Swatches & Sort by CIELAB Lightness L* (Lightest to Darkest)
  const pinnedSet = new Set(pinnedColors.map((h) => h.toLowerCase()));

  const rawSwatchesUnsorted = harmonizedCentroids.map(([r, g, b]) => {
    const lightness = rgbToLab(r, g, b)[0];
    const hex = rgbToHex(r, g, b);
    return {
      r,
      g,
      b,
      hex,
      lightness,
      inkPass: 1,
      isPinned: pinnedSet.has(hex.toLowerCase()),
    };
  });

  const uniqueSwatchesMap = new Map<string, ColorSwatch>();
  for (const s of rawSwatchesUnsorted) {
    if (!uniqueSwatchesMap.has(s.hex)) {
      uniqueSwatchesMap.set(s.hex, s);
    }
  }

  const rawSwatches: ColorSwatch[] = Array.from(uniqueSwatchesMap.values()).sort(
    (a, b) => b.lightness - a.lightness
  );

  rawSwatches.forEach((s, idx) => {
    s.inkPass = idx + 1;
  });

  // Pre-calculate LAB coordinates for each swatch based on active colorSpace mode
  const swatchLabs = rawSwatches.map((s) => ({
    swatch: s,
    lab: colorSpace === 'false-lab' ? rgbToFalseLab(s.r, s.g, s.b) : rgbToLab(s.r, s.g, s.b),
  }));

  // Assign each pixel to closest swatch index (using target colors only)
  const numPixels = width * height;
  const rawIndices = new Uint8Array(numPixels);

  if (colorSpace === 'lab') {
    const labBuf =
      req.labBuffer && req.labBuffer.length === numPixels * 3
        ? req.labBuffer
        : buildLabBuffer(sourceData, numPixels);

    for (let p = 0, j = 0; p < numPixels; p++, j += 3) {
      const L = labBuf[j];
      const a = labBuf[j + 1];
      const b = labBuf[j + 2];

      let minDist = Infinity;
      let bestIdx = 0;
      for (let sIdx = 0; sIdx < swatchLabs.length; sIdx++) {
        const slab = swatchLabs[sIdx].lab;
        const dL = L - slab[0];
        const da = a - slab[1];
        const db = b - slab[2];
        const dist = dL * dL + da * da + db * db;
        if (dist < minDist) {
          minDist = dist;
          bestIdx = sIdx;
        }
      }
      rawIndices[p] = bestIdx;
    }
  } else if (colorSpace === 'false-lab') {
    for (let p = 0, i = 0; p < numPixels; p++, i += 4) {
      const L = (sourceData[i] / 255) * 100;
      const a = sourceData[i + 1] - 128;
      const b = sourceData[i + 2] - 128;

      let minDist = Infinity;
      let bestIdx = 0;
      for (let sIdx = 0; sIdx < swatchLabs.length; sIdx++) {
        const slab = swatchLabs[sIdx].lab;
        const dL = L - slab[0];
        const da = a - slab[1];
        const db = b - slab[2];
        const dist = dL * dL + da * da + db * db;
        if (dist < minDist) {
          minDist = dist;
          bestIdx = sIdx;
        }
      }
      rawIndices[p] = bestIdx;
    }
  } else {
    for (let p = 0, i = 0; p < numPixels; p++, i += 4) {
      const r = sourceData[i];
      const g = sourceData[i + 1];
      const b = sourceData[i + 2];

      let minDist = Infinity;
      let bestIdx = 0;
      for (let sIdx = 0; sIdx < rawSwatches.length; sIdx++) {
        const swatch = rawSwatches[sIdx];
        const dr = r - swatch.r;
        const dg = g - swatch.g;
        const db = b - swatch.b;
        const dist = dr * dr + dg * dg + db * db;
        if (dist < minDist) {
          minDist = dist;
          bestIdx = sIdx;
        }
      }
      rawIndices[p] = bestIdx;
    }
  }

  // Stage B + C: Soft majority vote, idempotent island removal, drop empty inks, 2x edge preview
  const smoothed = smoothLabelMap(rawIndices, rawSwatches, width, height, {
    shapeSmoothing,
    minIslandArea,
    protectDarkestInk,
    enablePreview2x: true,
  });

  return {
    rawSwatches,
    swatches: smoothed.activeSwatches,
    rawIndices,
    indices: smoothed.indices,
    previewIndices: smoothed.previewIndices,
    previewWidth: smoothed.previewWidth,
    previewHeight: smoothed.previewHeight,
    changedMask: smoothed.changedMask,
    stats: smoothed.stats,
    width,
    height,
    shapeSmoothing,
    minIslandArea,
    protectDarkestInk,
  };
};
