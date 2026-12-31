/**
 * Xiaolin Wu (1992) 3D Variance-Minimizing Color Quantizer
 *
 * Operates on the 5-bit-per-channel (32x32x32) RGB histogram using 3D summed-area
 * moment tables (33x33x33) so any axis-aligned box's total weight, mean RGB, and
 * exact squared-error variance can be queried in O(1) time.
 *
 * Used to deterministically seed perceptual K-Means refinement (Celebi, 2011)
 * with either raw pixel counts ("wu-kmeans") or sublinear chroma/extremity
 * accent weights ("accent-wu-kmeans").
 */

const SIDE = 33;
const CUBE_SIZE = SIDE * SIDE * SIDE;

const cubeIndex = (r: number, g: number, b: number): number =>
  (r * SIDE + g) * SIDE + b;

export interface WuHistogramBin {
  /** 5-bit quantized channel indices in [0, 31] */
  r5: number;
  g5: number;
  b5: number;
  /** True mean sRGB values in [0, 255] for this bin */
  avgR: number;
  avgG: number;
  avgB: number;
  /** Positive weight (pixel count or accent-boosted weight) */
  weight: number;
}

export interface WuCentroid {
  r: number;
  g: number;
  b: number;
  weight: number;
}

interface WuBox {
  r0: number;
  r1: number;
  g0: number;
  g1: number;
  b0: number;
  b1: number;
  vol: number;
}

type Axis = 'r' | 'g' | 'b';

const boxSum = (box: WuBox, m: Float64Array): number =>
  m[cubeIndex(box.r1, box.g1, box.b1)] -
  m[cubeIndex(box.r1, box.g1, box.b0)] -
  m[cubeIndex(box.r1, box.g0, box.b1)] +
  m[cubeIndex(box.r1, box.g0, box.b0)] -
  m[cubeIndex(box.r0, box.g1, box.b1)] +
  m[cubeIndex(box.r0, box.g1, box.b0)] +
  m[cubeIndex(box.r0, box.g0, box.b1)] -
  m[cubeIndex(box.r0, box.g0, box.b0)];

const boxBottom = (box: WuBox, axis: Axis, m: Float64Array): number => {
  if (axis === 'r') {
    return (
      -m[cubeIndex(box.r0, box.g1, box.b1)] +
      m[cubeIndex(box.r0, box.g1, box.b0)] +
      m[cubeIndex(box.r0, box.g0, box.b1)] -
      m[cubeIndex(box.r0, box.g0, box.b0)]
    );
  }
  if (axis === 'g') {
    return (
      -m[cubeIndex(box.r1, box.g0, box.b1)] +
      m[cubeIndex(box.r1, box.g0, box.b0)] +
      m[cubeIndex(box.r0, box.g0, box.b1)] -
      m[cubeIndex(box.r0, box.g0, box.b0)]
    );
  }
  return (
    -m[cubeIndex(box.r1, box.g1, box.b0)] +
    m[cubeIndex(box.r1, box.g0, box.b0)] +
    m[cubeIndex(box.r0, box.g1, box.b0)] -
    m[cubeIndex(box.r0, box.g0, box.b0)]
  );
};

const boxTop = (box: WuBox, axis: Axis, pos: number, m: Float64Array): number => {
  if (axis === 'r') {
    return (
      m[cubeIndex(pos, box.g1, box.b1)] -
      m[cubeIndex(pos, box.g1, box.b0)] -
      m[cubeIndex(pos, box.g0, box.b1)] +
      m[cubeIndex(pos, box.g0, box.b0)]
    );
  }
  if (axis === 'g') {
    return (
      m[cubeIndex(box.r1, pos, box.b1)] -
      m[cubeIndex(box.r1, pos, box.b0)] -
      m[cubeIndex(box.r0, pos, box.b1)] +
      m[cubeIndex(box.r0, pos, box.b0)]
    );
  }
  return (
    m[cubeIndex(box.r1, box.g1, pos)] -
    m[cubeIndex(box.r1, box.g0, pos)] -
    m[cubeIndex(box.r0, box.g1, pos)] +
    m[cubeIndex(box.r0, box.g0, pos)]
  );
};

/**
 * Compute accent-preserving perceptual bin weight from raw pixel count and CIELAB coordinates.
 *
 * Sublinear count compression (`count^0.55`) keeps large uniform backgrounds from claiming
 * multiple ink passes, while chroma and tonal-extremity boosts preserve small vibrant focal
 * accents and crisp highlights/shadows.
 */
export const computeAccentBinWeight = (
  count: number,
  L: number,
  a: number,
  b: number
): number => {
  if (count <= 0) return 0;
  const chroma = Math.sqrt(a * a + b * b);
  const chromaNorm = chroma >= 80 ? 1 : chroma / 80;
  const lightnessExtremity = (L - 50) / 50;
  const extremityBoost = lightnessExtremity * lightnessExtremity;
  return Math.pow(count, 0.55) * (1 + 0.85 * chromaNorm + 0.45 * extremityBoost);
};

/**
 * Partition weighted 5-bit RGB histogram bins into up to `maxColors` variance-minimizing
 * boxes using Wu's 1992 algorithm, returning deterministic RGB centroids sorted by weight.
 */
export const wuQuantizeBins = (
  bins: readonly WuHistogramBin[],
  maxColors: number
): WuCentroid[] => {
  if (bins.length === 0 || maxColors <= 0) return [];

  if (bins.length <= maxColors) {
    return bins
      .filter((bin) => bin.weight > 0)
      .map((bin) => ({
        r: bin.avgR,
        g: bin.avgG,
        b: bin.avgB,
        weight: bin.weight,
      }))
      .sort((a, b) => b.weight - a.weight);
  }

  const wt = new Float64Array(CUBE_SIZE);
  const mr = new Float64Array(CUBE_SIZE);
  const mg = new Float64Array(CUBE_SIZE);
  const mb = new Float64Array(CUBE_SIZE);
  const m2 = new Float64Array(CUBE_SIZE);

  for (let i = 0; i < bins.length; i++) {
    const bin = bins[i];
    if (bin.weight <= 0) continue;
    const idx = cubeIndex(bin.r5 + 1, bin.g5 + 1, bin.b5 + 1);
    const w = bin.weight;
    wt[idx] += w;
    mr[idx] += w * bin.avgR;
    mg[idx] += w * bin.avgG;
    mb[idx] += w * bin.avgB;
    m2[idx] += w * (bin.avgR * bin.avgR + bin.avgG * bin.avgG + bin.avgB * bin.avgB);
  }

  // Build 3D cumulative moment tables in a single pass
  const areaWt = new Float64Array(SIDE);
  const areaR = new Float64Array(SIDE);
  const areaG = new Float64Array(SIDE);
  const areaB = new Float64Array(SIDE);
  const area2 = new Float64Array(SIDE);

  for (let r = 1; r < SIDE; r++) {
    areaWt.fill(0);
    areaR.fill(0);
    areaG.fill(0);
    areaB.fill(0);
    area2.fill(0);

    for (let g = 1; g < SIDE; g++) {
      let lineWt = 0;
      let lineR = 0;
      let lineG = 0;
      let lineB = 0;
      let line2 = 0;

      for (let b = 1; b < SIDE; b++) {
        const idx = cubeIndex(r, g, b);
        lineWt += wt[idx];
        lineR += mr[idx];
        lineG += mg[idx];
        lineB += mb[idx];
        line2 += m2[idx];

        areaWt[b] += lineWt;
        areaR[b] += lineR;
        areaG[b] += lineG;
        areaB[b] += lineB;
        area2[b] += line2;

        const prev = cubeIndex(r - 1, g, b);
        wt[idx] = wt[prev] + areaWt[b];
        mr[idx] = mr[prev] + areaR[b];
        mg[idx] = mg[prev] + areaG[b];
        mb[idx] = mb[prev] + areaB[b];
        m2[idx] = m2[prev] + area2[b];
      }
    }
  }

  const variance = (box: WuBox): number => {
    const w = boxSum(box, wt);
    if (w <= 0) return 0;
    const dr = boxSum(box, mr);
    const dg = boxSum(box, mg);
    const db = boxSum(box, mb);
    const xx = boxSum(box, m2);
    const v = xx - (dr * dr + dg * dg + db * db) / w;
    return v > 0 ? v : 0;
  };

  const maximize = (
    box: WuBox,
    axis: Axis,
    first: number,
    last: number,
    wholeR: number,
    wholeG: number,
    wholeB: number,
    wholeW: number
  ): { max: number; cut: number } => {
    const baseR = boxBottom(box, axis, mr);
    const baseG = boxBottom(box, axis, mg);
    const baseB = boxBottom(box, axis, mb);
    const baseW = boxBottom(box, axis, wt);

    let max = 0;
    let cut = -1;

    for (let i = first; i < last; i++) {
      const halfW = baseW + boxTop(box, axis, i, wt);
      if (halfW <= 0) continue;
      const remW = wholeW - halfW;
      if (remW <= 0) continue;

      const halfR = baseR + boxTop(box, axis, i, mr);
      const halfG = baseG + boxTop(box, axis, i, mg);
      const halfB = baseB + boxTop(box, axis, i, mb);

      const remR = wholeR - halfR;
      const remG = wholeG - halfG;
      const remB = wholeB - halfB;

      const score =
        (halfR * halfR + halfG * halfG + halfB * halfB) / halfW +
        (remR * remR + remG * remG + remB * remB) / remW;

      if (score > max) {
        max = score;
        cut = i;
      }
    }

    return { max, cut };
  };

  const cutBox = (set1: WuBox, set2: WuBox): boolean => {
    const wholeR = boxSum(set1, mr);
    const wholeG = boxSum(set1, mg);
    const wholeB = boxSum(set1, mb);
    const wholeW = boxSum(set1, wt);

    if (wholeW <= 0) return false;

    const maxR = maximize(set1, 'r', set1.r0 + 1, set1.r1, wholeR, wholeG, wholeB, wholeW);
    const maxG = maximize(set1, 'g', set1.g0 + 1, set1.g1, wholeR, wholeG, wholeB, wholeW);
    const maxB = maximize(set1, 'b', set1.b0 + 1, set1.b1, wholeR, wholeG, wholeB, wholeW);

    let axis: Axis;
    let cutPos: number;

    if (maxR.max >= maxG.max && maxR.max >= maxB.max) {
      axis = 'r';
      cutPos = maxR.cut;
    } else if (maxG.max >= maxR.max && maxG.max >= maxB.max) {
      axis = 'g';
      cutPos = maxG.cut;
    } else {
      axis = 'b';
      cutPos = maxB.cut;
    }

    if (cutPos < 0) return false;

    set2.r1 = set1.r1;
    set2.g1 = set1.g1;
    set2.b1 = set1.b1;

    if (axis === 'r') {
      set2.r0 = set1.r1 = cutPos;
      set2.g0 = set1.g0;
      set2.b0 = set1.b0;
    } else if (axis === 'g') {
      set2.g0 = set1.g1 = cutPos;
      set2.r0 = set1.r0;
      set2.b0 = set1.b0;
    } else {
      set2.b0 = set1.b1 = cutPos;
      set2.r0 = set1.r0;
      set2.g0 = set1.g0;
    }

    set1.vol = (set1.r1 - set1.r0) * (set1.g1 - set1.g0) * (set1.b1 - set1.b0);
    set2.vol = (set2.r1 - set2.r0) * (set2.g1 - set2.g0) * (set2.b1 - set2.b0);
    return true;
  };

  const boxes: WuBox[] = [
    { r0: 0, r1: 32, g0: 0, g1: 32, b0: 0, b1: 32, vol: 32 * 32 * 32 },
  ];
  const vv: number[] = [variance(boxes[0])];

  let next = 0;
  for (let i = 1; i < maxColors; i++) {
    if (vv[next] <= 0) break;
    const newBox: WuBox = { r0: 0, r1: 0, g0: 0, g1: 0, b0: 0, b1: 0, vol: 0 };
    if (cutBox(boxes[next], newBox)) {
      vv[next] = boxes[next].vol > 1 ? variance(boxes[next]) : 0;
      boxes.push(newBox);
      vv.push(newBox.vol > 1 ? variance(newBox) : 0);
    } else {
      vv[next] = 0;
      i--;
    }

    let bestIdx = -1;
    let bestVar = 0;
    for (let k = 0; k < boxes.length; k++) {
      if (vv[k] > bestVar) {
        bestVar = vv[k];
        bestIdx = k;
      }
    }

    if (bestIdx < 0) break;
    next = bestIdx;
  }

  const centroids: WuCentroid[] = [];
  for (let k = 0; k < boxes.length; k++) {
    const w = boxSum(boxes[k], wt);
    if (w > 0) {
      centroids.push({
        r: boxSum(boxes[k], mr) / w,
        g: boxSum(boxes[k], mg) / w,
        b: boxSum(boxes[k], mb) / w,
        weight: w,
      });
    }
  }

  return centroids.sort((a, b) => b.weight - a.weight);
};
