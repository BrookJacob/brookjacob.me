import type { ColorSwatch } from './colorMath';

export interface SmoothingStats {
  specksRemoved: number;
  changedPixels: number;
  totalPixels: number;
  reassignedPercent: number;
  droppedInks: number;
  coverage: number[];
}

export interface SmoothLabelMapOptions {
  shapeSmoothing: number; // 0..8 vote radius
  minIslandArea: number; // 0..500+ px
  protectDarkestInk: boolean;
  enablePreview2x?: boolean;
}

export interface SmoothLabelMapResult {
  activeSwatches: ColorSwatch[];
  indices: Uint8Array; // 1x smoothed & reindexed labels
  previewIndices: Uint8Array; // 2x edge-smoothed labels (or 1x if smoothing === 0 / large image)
  previewWidth: number;
  previewHeight: number;
  changedMask: Uint8Array; // 1x mask: 1 if label changed vs rawIndices
  stats: SmoothingStats;
}

const MAX_2X_SOURCE_PIXELS = 1_000_000;

/**
 * Single pass of a separable box blur on a 1-channel Float32Array with clamp-to-edge borders.
 * O(W * H) independent of radius.
 */
const boxBlurFloatPass = (
  src: Float32Array,
  temp: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  r: number
): void => {
  const diam = 2 * r + 1;
  const invDiam = 1 / diam;

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    let sum = src[rowOff] * (r + 1);
    for (let k = 1; k <= r; k++) {
      sum += src[rowOff + Math.min(k, width - 1)];
    }

    for (let x = 0; x < width; x++) {
      temp[rowOff + x] = sum * invDiam;
      const leftIdx = rowOff + Math.max(0, x - r);
      const rightIdx = rowOff + Math.min(width - 1, x + r + 1);
      sum += src[rightIdx] - src[leftIdx];
    }
  }

  // Vertical pass using row-major running column sums for L1 cache locality
  const colSums = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    colSums[x] = temp[x] * (r + 1);
  }
  for (let k = 1; k <= r; k++) {
    const srcRow = Math.min(k, height - 1) * width;
    for (let x = 0; x < width; x++) {
      colSums[x] += temp[srcRow + x];
    }
  }
  for (let y = 0; y < height; y++) {
    const dstRow = y * width;
    const topRow = Math.max(0, y - r) * width;
    const botRow = Math.min(height - 1, y + r + 1) * width;
    for (let x = 0; x < width; x++) {
      dst[dstRow + x] = colSums[x] * invDiam;
      colSums[x] += temp[botRow + x] - temp[topRow + x];
    }
  }
};

/**
 * Stage B1: Gaussian-weighted soft majority vote implemented via 3 separable box-blur passes
 * per ink mask. Uses clamp-to-edge borders and breaks ties by keeping the original label.
 */
export const softMajorityVote = (
  labels: Uint8Array,
  width: number,
  height: number,
  numLabels: number,
  radius: number,
  protectLabel: number = -1
): Uint8Array => {
  const r = Math.floor(radius);
  const numPixels = width * height;
  if (r <= 0 || numLabels <= 1 || numPixels === 0) {
    return labels;
  }

  const mask = new Float32Array(numPixels);
  const temp = new Float32Array(numPixels);
  const bufA = new Float32Array(numPixels);
  const bufB = new Float32Array(numPixels);
  const bestScore = new Float32Array(numPixels);
  bestScore.fill(-1);
  const bestLabel = new Uint8Array(numPixels);
  const origScore = new Float32Array(numPixels);

  for (let k = 0; k < numLabels; k++) {
    let count = 0;
    for (let p = 0; p < numPixels; p++) {
      if (labels[p] === k) {
        mask[p] = 1;
        count++;
      } else {
        mask[p] = 0;
      }
    }
    if (count === 0) continue;

    // 3 box-blur passes approximate a Gaussian kernel in O(W*H) independent of radius
    boxBlurFloatPass(mask, temp, bufA, width, height, r);
    boxBlurFloatPass(bufA, temp, bufB, width, height, r);
    boxBlurFloatPass(bufB, temp, bufA, width, height, r);

    for (let p = 0; p < numPixels; p++) {
      const score = bufA[p];
      if (labels[p] === k) {
        origScore[p] = score;
      }
      if (score > bestScore[p]) {
        bestScore[p] = score;
        bestLabel[p] = k;
      }
    }
  }

  // Tie-break in favor of original label, and protect darkest ink if requested
  for (let p = 0; p < numPixels; p++) {
    const orig = labels[p];
    if (orig === protectLabel || bestScore[p] <= origScore[p] + 1e-6) {
      bestLabel[p] = orig;
    }
  }

  return bestLabel;
};

/**
 * Stage B2: Idempotent 4-connected island removal.
 * Repeatedly merges regions smaller than `minArea` into the neighbor sharing the longest border
 * until no qualifying islands remain.
 */
export const removeSmallIslands = (
  labels: Uint8Array,
  width: number,
  height: number,
  numLabels: number,
  minArea: number,
  protectLabel: number = -1
): { labels: Uint8Array; specksRemoved: number } => {
  const numPixels = width * height;
  if (minArea <= 1 || numLabels <= 1 || numPixels === 0) {
    return { labels, specksRemoved: 0 };
  }

  const out = new Uint8Array(labels);
  const visited = new Uint8Array(numPixels);
  const queue = new Int32Array(numPixels);
  const borderCounts = new Int32Array(numLabels);
  let specksRemoved = 0;

  for (let round = 0; round < 32; round++) {
    visited.fill(0);
    let mergedAny = false;

    for (let p = 0; p < numPixels; p++) {
      if (visited[p]) continue;

      const label = out[p];
      visited[p] = 1;
      queue[0] = p;
      let head = 0;
      let tail = 1;

      while (head < tail) {
        const curr = queue[head++];
        const y = (curr / width) | 0;
        const x = curr - y * width;

        if (x > 0) {
          const n = curr - 1;
          if (!visited[n] && out[n] === label) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (x < width - 1) {
          const n = curr + 1;
          if (!visited[n] && out[n] === label) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (y > 0) {
          const n = curr - width;
          if (!visited[n] && out[n] === label) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (y < height - 1) {
          const n = curr + width;
          if (!visited[n] && out[n] === label) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      if (label === protectLabel) continue;

      if (tail < minArea) {
        borderCounts.fill(0);
        for (let i = 0; i < tail; i++) {
          const curr = queue[i];
          const y = (curr / width) | 0;
          const x = curr - y * width;

          if (x > 0) {
            const nl = out[curr - 1];
            if (nl !== label) borderCounts[nl]++;
          }
          if (x < width - 1) {
            const nl = out[curr + 1];
            if (nl !== label) borderCounts[nl]++;
          }
          if (y > 0) {
            const nl = out[curr - width];
            if (nl !== label) borderCounts[nl]++;
          }
          if (y < height - 1) {
            const nl = out[curr + width];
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
            out[queue[i]] = replacement;
          }
          specksRemoved++;
          mergedAny = true;
        }
      }
    }

    if (!mergedAny) break;
  }

  return { labels: out, specksRemoved };
};

/**
 * Stage B3: Drop inks whose pixel count dropped to 0, reindex labels,
 * renumber inkPass (1..K'), and compute exact per-ink coverage percentages summing to 100%.
 */
export const dropEmptyInks = (
  swatches: ColorSwatch[],
  indices: Uint8Array
): {
  activeSwatches: ColorSwatch[];
  indices: Uint8Array;
  coverage: number[];
  droppedInks: number;
} => {
  const k = swatches.length;
  const numPixels = indices.length;
  if (k === 0 || numPixels === 0) {
    return { activeSwatches: swatches, indices, coverage: [], droppedInks: 0 };
  }

  const counts = new Uint32Array(k);
  for (let p = 0; p < numPixels; p++) {
    counts[indices[p]]++;
  }

  const oldToNew = new Uint8Array(k);
  const activeSwatches: ColorSwatch[] = [];
  const coverage: number[] = [];

  for (let i = 0; i < k; i++) {
    if (counts[i] > 0) {
      const newIdx = activeSwatches.length;
      oldToNew[i] = newIdx;
      activeSwatches.push({
        ...swatches[i],
        inkPass: newIdx + 1,
      });
      coverage.push((counts[i] / numPixels) * 100);
    }
  }

  if (activeSwatches.length === 0) {
    return {
      activeSwatches: swatches,
      indices,
      coverage: swatches.map((_, i) => (i === 0 ? 100 : 0)),
      droppedInks: 0,
    };
  }

  const droppedInks = k - activeSwatches.length;
  if (droppedInks === 0) {
    return { activeSwatches, indices, coverage, droppedInks: 0 };
  }

  const remapped = new Uint8Array(numPixels);
  for (let p = 0; p < numPixels; p++) {
    remapped[p] = oldToNew[indices[p]];
  }

  return { activeSwatches, indices: remapped, coverage, droppedInks };
};

/**
 * Stage C: 2x preview edge smoothing.
 * Blurs each active ink's 0/1 mask at 1x, samples bilinearly at 2x resolution, and takes argmax
 * to eliminate pixel staircases on curved boundaries.
 */
export const supersampleEdges2x = (
  labels: Uint8Array,
  width: number,
  height: number,
  numLabels: number,
  protectLabel: number = -1
): { previewIndices: Uint8Array; previewWidth: number; previewHeight: number } => {
  const numPixels = width * height;
  if (numLabels <= 1 || numPixels === 0 || numPixels > MAX_2X_SOURCE_PIXELS) {
    return { previewIndices: labels, previewWidth: width, previewHeight: height };
  }

  const outW = width * 2;
  const outH = height * 2;
  const outPixels = outW * outH;

  // Identify 1x boundary pixels within radius 2 of any label transition:
  // interior pixels (isNearEdge === 0) have uniform 5x5 neighborhoods, so their 4 subpixels
  // identically inherit the 1x label without needing K bilinear passes.
  const isEdge1 = new Uint8Array(numPixels);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const y0 = y > 0 ? row - width : row;
    const y1 = y + 1 < height ? row + width : row;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const l = labels[p];
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      if (
        labels[row + xm] !== l ||
        labels[row + xp] !== l ||
        labels[y0 + xm] !== l ||
        labels[y0 + x] !== l ||
        labels[y0 + xp] !== l ||
        labels[y1 + xm] !== l ||
        labels[y1 + x] !== l ||
        labels[y1 + xp] !== l
      ) {
        isEdge1[p] = 1;
      }
    }
  }

  const isNearEdge = new Uint8Array(numPixels);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const y0 = y > 0 ? row - width : row;
    const y1 = y + 1 < height ? row + width : row;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      if (
        isEdge1[p] ||
        isEdge1[row + xm] ||
        isEdge1[row + xp] ||
        isEdge1[y0 + xm] ||
        isEdge1[y0 + x] ||
        isEdge1[y0 + xp] ||
        isEdge1[y1 + xm] ||
        isEdge1[y1 + x] ||
        isEdge1[y1 + xp]
      ) {
        isNearEdge[p] = 1;
      }
    }
  }

  const mask = new Float32Array(numPixels);
  const temp = new Float32Array(numPixels);
  const blurred = new Float32Array(numPixels);
  const bestScore = new Float32Array(outPixels);
  bestScore.fill(-1);
  const bestLabel = new Uint8Array(outPixels);
  const origScore = new Float32Array(outPixels);

  // Fast-fill interior 2x2 blocks once
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const oy0 = (y * 2) * outW;
    const oy1 = oy0 + outW;
    for (let x = 0; x < width; x++) {
      if (!isNearEdge[row + x]) {
        const l = labels[row + x];
        const ox = x * 2;
        bestLabel[oy0 + ox] = l;
        bestLabel[oy0 + ox + 1] = l;
        bestLabel[oy1 + ox] = l;
        bestLabel[oy1 + ox + 1] = l;
        bestScore[oy0 + ox] = 1;
        bestScore[oy0 + ox + 1] = 1;
        bestScore[oy1 + ox] = 1;
        bestScore[oy1 + ox + 1] = 1;
        origScore[oy0 + ox] = 1;
        origScore[oy0 + ox + 1] = 1;
        origScore[oy1 + ox] = 1;
        origScore[oy1 + ox + 1] = 1;
      }
    }
  }

  for (let k = 0; k < numLabels; k++) {
    let count = 0;
    for (let p = 0; p < numPixels; p++) {
      if (labels[p] === k) {
        mask[p] = 1;
        count++;
      } else {
        mask[p] = 0;
      }
    }
    if (count === 0) continue;

    // Gentle 1px box blur before bilinear 2x sampling softens diagonal staircases
    boxBlurFloatPass(mask, temp, blurred, width, height, 1);

    for (let oy = 0; oy < outH; oy++) {
      const sy = (oy + 0.5) * 0.5 - 0.5;
      const y0 = sy < 0 ? 0 : Math.floor(sy);
      const y1 = y0 + 1 < height ? y0 + 1 : height - 1;
      const fy = sy < 0 ? 0 : sy > height - 1 ? 0 : sy - y0;
      const wy0 = 1 - fy;
      const ny = oy >> 1;
      const nearRow = ny * width;
      const row0 = y0 * width;
      const row1 = y1 * width;
      const outRow = oy * outW;

      for (let ox = 0; ox < outW; ox++) {
        const nx = ox >> 1;
        if (!isNearEdge[nearRow + nx]) continue;

        const sx = (ox + 0.5) * 0.5 - 0.5;
        const x0 = sx < 0 ? 0 : Math.floor(sx);
        const x1 = x0 + 1 < width ? x0 + 1 : width - 1;
        const fx = sx < 0 ? 0 : sx > width - 1 ? 0 : sx - x0;
        const wx0 = 1 - fx;

        const v00 = blurred[row0 + x0];
        const v10 = blurred[row0 + x1];
        const v01 = blurred[row1 + x0];
        const v11 = blurred[row1 + x1];

        const score = (v00 * wx0 + v10 * fx) * wy0 + (v01 * wx0 + v11 * fx) * fy;
        const outIdx = outRow + ox;

        if (labels[nearRow + nx] === k) {
          origScore[outIdx] = score;
        }
        if (score > bestScore[outIdx]) {
          bestScore[outIdx] = score;
          bestLabel[outIdx] = k;
        }
      }
    }
  }

  for (let oy = 0; oy < outH; oy++) {
    const ny = oy >> 1;
    const srcRow = ny * width;
    const outRow = oy * outW;
    for (let ox = 0; ox < outW; ox++) {
      const outIdx = outRow + ox;
      const orig = labels[srcRow + (ox >> 1)];
      if (orig === protectLabel || bestScore[outIdx] <= origScore[outIdx] + 1e-6) {
        bestLabel[outIdx] = orig;
      }
    }
  }

  return { previewIndices: bestLabel, previewWidth: outW, previewHeight: outH };
};

/**
 * Full Stage B + Stage C pipeline on raw cluster assignments.
 * When shapeSmoothing === 0 and minIslandArea === 0, returns identical crisp labels.
 */
export const smoothLabelMap = (
  rawIndices: Uint8Array,
  rawSwatches: ColorSwatch[],
  width: number,
  height: number,
  options: SmoothLabelMapOptions
): SmoothLabelMapResult => {
  const {
    shapeSmoothing,
    minIslandArea,
    protectDarkestInk,
    enablePreview2x = true,
  } = options;

  const numPixels = width * height;
  const numLabels = rawSwatches.length;
  const protectLabel = protectDarkestInk && numLabels > 0 ? numLabels - 1 : -1;

  // Stage B1: Soft majority vote
  const voted =
    shapeSmoothing > 0
      ? softMajorityVote(rawIndices, width, height, numLabels, shapeSmoothing, protectLabel)
      : rawIndices;

  // Stage B2: Idempotent 4-connected island removal
  const { labels: cleaned, specksRemoved } =
    minIslandArea > 1
      ? removeSmallIslands(voted, width, height, numLabels, minIslandArea, protectLabel)
      : { labels: voted, specksRemoved: 0 };

  // Compute changedMask and reassigned area stats against rawIndices
  const changedMask = new Uint8Array(numPixels);
  let changedPixels = 0;
  if (cleaned !== rawIndices) {
    for (let p = 0; p < numPixels; p++) {
      if (cleaned[p] !== rawIndices[p]) {
        changedMask[p] = 1;
        changedPixels++;
      }
    }
  }

  // Stage B3: Drop empty inks & compute exact coverage %
  const { activeSwatches, indices, coverage, droppedInks } = dropEmptyInks(
    rawSwatches,
    cleaned
  );

  // Stage C: 2x bilinear edge smoothing for preview when shapeSmoothing > 0
  const activeProtectLabel =
    protectDarkestInk && activeSwatches.length > 0 ? activeSwatches.length - 1 : -1;
  const { previewIndices, previewWidth, previewHeight } =
    enablePreview2x && shapeSmoothing > 0
      ? supersampleEdges2x(
          indices,
          width,
          height,
          activeSwatches.length,
          activeProtectLabel
        )
      : { previewIndices: indices, previewWidth: width, previewHeight: height };

  return {
    activeSwatches,
    indices,
    previewIndices,
    previewWidth,
    previewHeight,
    changedMask,
    stats: {
      specksRemoved,
      changedPixels,
      totalPixels: numPixels,
      reassignedPercent: numPixels > 0 ? (changedPixels / numPixels) * 100 : 0,
      droppedInks,
      coverage,
    },
  };
};
