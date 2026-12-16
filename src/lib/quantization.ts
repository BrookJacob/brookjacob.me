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

export { buildLabBuffer, type ColorSpaceMode, type ColorSwatch };

export interface QuantizeRequestPayload {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  paletteSize: number;
  motherMix: number;
  motherHex: string;
  pinnedColors: string[];
  colorSpace: ColorSpaceMode;
  speckleCleanup: number;
  labBuffer?: Float32Array;
}

export interface QuantizeResultPayload {
  swatches: ColorSwatch[];
  rawIndices: Uint8Array;
  indices: Uint8Array;
  width: number;
  height: number;
  speckleCleanup: number;
}

// Map speckle cleanup level (0..25) to minimum carvable island area in pixels
export const getMinIslandArea = (level: number): number => {
  if (level <= 0) return 0;
  return Math.max(4, level * level * 2);
};

// Smooth quantized label map with a 3x3 mode/majority filter + min-area island removal
// Keeps crisp edges while eliminating uncarvable speckles and tiny isolated islands
export const cleanLabelMap = (
  rawIndices: Uint8Array,
  width: number,
  height: number,
  numLabels: number,
  strength: number
): Uint8Array => {
  const numPixels = width * height;
  if (strength <= 0 || numLabels <= 1 || numPixels === 0) {
    return rawIndices;
  }

  // Pass 1: Iterative 3x3 Mode / Majority Filter (ties preserve center pixel for crisp edges)
  const modePasses = strength >= 16 ? 3 : strength >= 8 ? 2 : 1;
  const bufA = new Uint8Array(numPixels);
  const bufB = modePasses > 1 ? new Uint8Array(numPixels) : null;
  const counts = new Int32Array(numLabels);

  let src: Uint8Array = rawIndices;
  let dst: Uint8Array = bufA;

  for (let pass = 0; pass < modePasses; pass++) {
    for (let y = 0; y < height; y++) {
      const yUp = y > 0 ? y - 1 : 0;
      const yDown = y < height - 1 ? y + 1 : height - 1;
      const row = y * width;
      const rowUp = yUp * width;
      const rowDown = yDown * width;

      for (let x = 0; x < width; x++) {
        const idx = row + x;
        const center = src[idx];

        // Fast path for flat interior regions
        if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
          if (
            src[idx - 1] === center &&
            src[idx + 1] === center &&
            src[idx - width] === center &&
            src[idx + width] === center
          ) {
            dst[idx] = center;
            continue;
          }
        }

        counts.fill(0);
        const xLeft = x > 0 ? x - 1 : 0;
        const xRight = x < width - 1 ? x + 1 : width - 1;

        counts[src[rowUp + xLeft]]++;
        counts[src[rowUp + x]]++;
        counts[src[rowUp + xRight]]++;
        counts[src[row + xLeft]]++;
        counts[center]++;
        counts[src[row + xRight]]++;
        counts[src[rowDown + xLeft]]++;
        counts[src[rowDown + x]]++;
        counts[src[rowDown + xRight]]++;

        let bestLabel = center;
        let bestCount = counts[center];
        for (let l = 0; l < numLabels; l++) {
          if (counts[l] > bestCount) {
            bestCount = counts[l];
            bestLabel = l;
          }
        }
        dst[idx] = bestLabel;
      }
    }

    if (pass + 1 < modePasses && bufB) {
      src = dst;
      dst = dst === bufA ? bufB : bufA;
    }
  }

  const labels = dst;

  // Pass 2: Connected-Component Island Removal (merge islands smaller than minArea into dominant neighbor)
  const minArea = getMinIslandArea(strength);
  const visited = new Uint8Array(numPixels);
  const queue = new Int32Array(numPixels);
  const borderCounts = new Int32Array(numLabels);

  for (let islandPass = 0; islandPass < 2; islandPass++) {
    visited.fill(0);
    let mergedAny = false;

    for (let p = 0; p < numPixels; p++) {
      if (visited[p]) continue;

      const label = labels[p];
      visited[p] = 1;
      queue[0] = p;
      let head = 0;
      let tail = 1;

      while (head < tail) {
        const curr = queue[head++];
        const y = Math.floor(curr / width);
        const x = curr - y * width;

        if (x > 0) {
          const n = curr - 1;
          if (!visited[n] && labels[n] === label) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (x < width - 1) {
          const n = curr + 1;
          if (!visited[n] && labels[n] === label) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (y > 0) {
          const n = curr - width;
          if (!visited[n] && labels[n] === label) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (y < height - 1) {
          const n = curr + width;
          if (!visited[n] && labels[n] === label) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      if (tail < minArea) {
        borderCounts.fill(0);
        for (let i = 0; i < tail; i++) {
          const curr = queue[i];
          const y = Math.floor(curr / width);
          const x = curr - y * width;

          if (x > 0) {
            const nl = labels[curr - 1];
            if (nl !== label) borderCounts[nl]++;
          }
          if (x < width - 1) {
            const nl = labels[curr + 1];
            if (nl !== label) borderCounts[nl]++;
          }
          if (y > 0) {
            const nl = labels[curr - width];
            if (nl !== label) borderCounts[nl]++;
          }
          if (y < height - 1) {
            const nl = labels[curr + width];
            if (nl !== label) borderCounts[nl]++;
          }
        }

        let replacement = -1;
        let maxBorder = 0;
        for (let l = 0; l < numLabels; l++) {
          if (borderCounts[l] > maxBorder) {
            maxBorder = borderCounts[l];
            replacement = l;
          }
        }

        if (replacement !== -1) {
          for (let i = 0; i < tail; i++) {
            labels[queue[i]] = replacement;
          }
          mergedAny = true;
        }
      }
    }

    if (!mergedAny) break;
  }

  return labels;
};

// Full quantization pipeline: 5-bit weighted histogram -> seeded K-Means++ -> weighted K-Means
// -> mother color harmony -> CIELAB L* sort -> pixel assignment -> label-map speckle cleanup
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
    speckleCleanup,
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

  const weightedBins: { coord: [number, number, number]; weight: number }[] = [];
  let totalWeight = 0;
  for (let binIdx = 0; binIdx < 32768; binIdx++) {
    const count = binCounts[binIdx];
    if (count > 0) {
      weightedBins.push({
        coord: toClusterSpace(
          binSumR[binIdx] / count,
          binSumG[binIdx] / count,
          binSumB[binIdx] / count
        ),
        weight: count,
      });
      totalWeight += count;
    }
  }

  const centroids: [number, number, number][] = [];
  const pinnedRgbList = pinnedColors.map(hexToRgb);

  pinnedRgbList.forEach((c) => {
    centroids.push(toClusterSpace(c.r, c.g, c.b));
  });

  // Deterministic seeded PRNG (Mulberry32) for repeatable K-Means++ D^2 initialization
  let rngState = 0x6d2b79f5;
  const nextRand = () => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  if (weightedBins.length > 0 && centroids.length < paletteSize) {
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

  // Weighted K-Means clustering in active color space
  const numPinned = pinnedRgbList.length;
  const kCount = centroids.length;
  const numBins = weightedBins.length;
  const binAssignments = new Int16Array(numBins);
  binAssignments.fill(-1);

  const sum0 = new Float64Array(kCount);
  const sum1 = new Float64Array(kCount);
  const sum2 = new Float64Array(kCount);
  const weightSum = new Float64Array(kCount);

  for (let iter = 0; iter < 10 && kCount > numPinned; iter++) {
    sum0.fill(0);
    sum1.fill(0);
    sum2.fill(0);
    weightSum.fill(0);
    let changed = false;

    for (let i = 0; i < numBins; i++) {
      const { coord, weight } = weightedBins[i];
      let minDist = Infinity;
      let bestK = 0;
      for (let k = 0; k < kCount; k++) {
        const dist = labDistSq(coord, centroids[k]);
        if (dist < minDist) {
          minDist = dist;
          bestK = k;
        }
      }
      if (binAssignments[i] !== bestK) {
        binAssignments[i] = bestK;
        changed = true;
      }
      sum0[bestK] += coord[0] * weight;
      sum1[bestK] += coord[1] * weight;
      sum2[bestK] += coord[2] * weight;
      weightSum[bestK] += weight;
    }

    for (let k = numPinned; k < kCount; k++) {
      const w = weightSum[k];
      if (w > 0) {
        centroids[k] = [sum0[k] / w, sum1[k] / w, sum2[k] / w];
      }
    }

    if (!changed) break;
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

  const rawSwatches = harmonizedCentroids.map(([r, g, b]) => {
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
  for (const s of rawSwatches) {
    if (!uniqueSwatchesMap.has(s.hex)) {
      uniqueSwatchesMap.set(s.hex, s);
    }
  }

  const swatchesList: ColorSwatch[] = Array.from(uniqueSwatchesMap.values()).sort(
    (a, b) => b.lightness - a.lightness
  );

  swatchesList.forEach((s, idx) => {
    s.inkPass = idx + 1;
  });

  // Pre-calculate LAB coordinates for each swatch based on active colorSpace mode
  const swatchLabs = swatchesList.map((s) => ({
    swatch: s,
    lab: colorSpace === 'false-lab' ? rgbToFalseLab(s.r, s.g, s.b) : rgbToLab(s.r, s.g, s.b),
  }));

  // Assign each pixel to closest swatch index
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
      for (let sIdx = 0; sIdx < swatchesList.length; sIdx++) {
        const swatch = swatchesList[sIdx];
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

  const cleanedIndices = cleanLabelMap(rawIndices, width, height, swatchesList.length, speckleCleanup);

  return {
    swatches: swatchesList,
    rawIndices,
    indices: cleanedIndices,
    width,
    height,
    speckleCleanup,
  };
};
