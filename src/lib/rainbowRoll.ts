import { linearToSrgb, rgbToHex, rgbToLab, labToRgb, srgbToLinear } from './colorMath';
import type { RgbColor } from './color';
import { PAPER_EDIT_VALUE } from './labels';

export type GradientColorSpace = 'oklab' | 'lab' | 'srgb';
export type GradientBoundsMode = 'region' | 'canvas';
export type GradientStopSpacing = 'bands' | 'auto' | 'even';

export const DEFAULT_BLEND_SOFTNESS = 65;
export const MIN_BAND_WIDTH_SHARE = 0.03;

export interface RainbowRoll {
  id: string;
  /** Ordered member ink IDs (at least 2) */
  inkIds: string[];
  /** Gradient direction in CSS degrees (0 = up, 90 = right, 180 = down, 270 = left) */
  angle: number;
  /** Interpolation color space */
  colorSpace: GradientColorSpace;
  /** Map gradient across member pixels' spatial span ('region') or entire canvas ('canvas') */
  boundsMode: GradientBoundsMode;
  /** How color stops are positioned: measured/custom band lengths ('bands'), centroids ('auto'), or uniform ('even') */
  stopSpacing: GradientStopSpacing;
  /** Flip stop colors along the gradient direction */
  reversed: boolean;
  /** Seam blend softness (0..100, default 65) used when `stopSpacing === 'bands'` */
  blendSoftness?: number;
  /** Optional manual band width weights keyed by ink ID (overrides auto-measured band lengths) */
  bandWeights?: Record<string, number>;
}

export interface GradientStop {
  /** Normalized position in [0, 1] */
  t: number;
  r: number;
  g: number;
  b: number;
}

export interface ResolvedBandStop {
  inkId: string;
  passIndex: number;
  /** Normalized width share in [0, 1], summing to 1 across all bands */
  widthShare: number;
  /** Band interval [start, end] in [0, 1] along the gradient axis */
  start: number;
  end: number;
  /** Band midpoint (start + end) / 2 */
  center: number;
}

export interface CompiledRainbowRoll {
  id: string;
  memberIndices: number[];
  /** Ordered band intervals along the gradient axis (reflecting width/length shares) */
  bands: ResolvedBandStop[];
  /** Resolved gradient color stops used to generate the LUT and UI preview */
  stops: GradientStop[];
  /** Precomputed 256-entry RGB lookup tables */
  lutR: Uint8Array;
  lutG: Uint8Array;
  lutB: Uint8Array;
  /** Affine projection into [0, 255] in output canvas pixel coordinates: rawT = x*dx + y*dy + offset */
  dx: number;
  dy: number;
  offset: number;
}

export interface CompiledRainbowRollSet {
  rolls: CompiledRainbowRoll[];
  /** Length K: maps pass index -> index into `rolls`, or -1 if solid pass */
  passToRoll: Int8Array;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clampByte = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

export const normalizeAngle = (deg: number): number => {
  const mod = ((deg % 360) + 360) % 360;
  return Math.round(mod) % 360;
};

/** Unit vector (ux, uy) in image coordinates (x right, y down) matching CSS linear-gradient angles. */
export const angleToUnitVector = (angleDeg: number): [number, number] => {
  const rad = (angleDeg * Math.PI) / 180;
  return [Math.sin(rad), -Math.cos(rad)];
};

/** Convert sRGB byte triple (0..255) to OKLab [L, a, b]. */
export const rgbToOklab = (r: number, g: number, b: number): [number, number, number] => {
  const lr = srgbToLinear(r / 255);
  const lg = srgbToLinear(g / 255);
  const lb = srgbToLinear(b / 255);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

/** Convert OKLab [L, a, b] back to sRGB byte triple (0..255), clamped to sRGB gamut. */
export const oklabToRgb = (L: number, a: number, b: number): [number, number, number] => {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [
    clampByte(linearToSrgb(lr) * 255),
    clampByte(linearToSrgb(lg) * 255),
    clampByte(linearToSrgb(lb) * 255),
  ];
};

/** Interpolate between two RGB colors at factor t in [0, 1] in the requested color space. */
export const interpolateRgb = (
  c0: { r: number; g: number; b: number },
  c1: { r: number; g: number; b: number },
  t: number,
  colorSpace: GradientColorSpace
): [number, number, number] => {
  const u = clamp01(t);
  if (u <= 0) return [clampByte(c0.r), clampByte(c0.g), clampByte(c0.b)];
  if (u >= 1) return [clampByte(c1.r), clampByte(c1.g), clampByte(c1.b)];

  if (colorSpace === 'srgb') {
    return [
      clampByte(c0.r + (c1.r - c0.r) * u),
      clampByte(c0.g + (c1.g - c0.g) * u),
      clampByte(c0.b + (c1.b - c0.b) * u),
    ];
  }

  if (colorSpace === 'lab') {
    const lab0 = rgbToLab(c0.r, c0.g, c0.b);
    const lab1 = rgbToLab(c1.r, c1.g, c1.b);
    return labToRgb(
      lab0[0] + (lab1[0] - lab0[0]) * u,
      lab0[1] + (lab1[1] - lab0[1]) * u,
      lab0[2] + (lab1[2] - lab0[2]) * u
    );
  }

  const ok0 = rgbToOklab(c0.r, c0.g, c0.b);
  const ok1 = rgbToOklab(c1.r, c1.g, c1.b);
  return oklabToRgb(
    ok0[0] + (ok1[0] - ok0[0]) * u,
    ok0[1] + (ok1[1] - ok0[1]) * u,
    ok0[2] + (ok1[2] - ok0[2]) * u
  );
};

/** Precompute a 256-entry RGB lookup table from sorted gradient stops. */
export const buildRainbowRollLut = (
  stops: GradientStop[],
  colorSpace: GradientColorSpace
): { lutR: Uint8Array; lutG: Uint8Array; lutB: Uint8Array } => {
  const lutR = new Uint8Array(256);
  const lutG = new Uint8Array(256);
  const lutB = new Uint8Array(256);

  if (stops.length === 0) return { lutR, lutG, lutB };

  const sorted = [...stops].sort((a, b) => a.t - b.t);
  const lastIdx = sorted.length - 1;

  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    if (sorted.length === 1 || t <= sorted[0].t) {
      lutR[i] = clampByte(sorted[0].r);
      lutG[i] = clampByte(sorted[0].g);
      lutB[i] = clampByte(sorted[0].b);
      continue;
    }
    if (t >= sorted[lastIdx].t) {
      lutR[i] = clampByte(sorted[lastIdx].r);
      lutG[i] = clampByte(sorted[lastIdx].g);
      lutB[i] = clampByte(sorted[lastIdx].b);
      continue;
    }

    let seg = 0;
    while (seg < lastIdx - 1 && t > sorted[seg + 1].t) {
      seg++;
    }
    const s0 = sorted[seg];
    const s1 = sorted[seg + 1];
    const span = s1.t - s0.t;
    const localT = span > 1e-6 ? (t - s0.t) / span : 0;
    const [r, g, b] = interpolateRgb(s0, s1, localT, colorSpace);
    lutR[i] = r;
    lutG[i] = g;
    lutB[i] = b;
  }

  return { lutR, lutG, lutB };
};

interface CentroidStat {
  count: number;
  cx: number;
  cy: number;
}

const computeMemberCentroids = (
  labels: Uint8Array,
  width: number,
  height: number,
  memberIndices: number[],
  editLayer?: Uint8Array | null,
  k?: number
): CentroidStat[] => {
  const memberSlot = new Int16Array(Math.max(256, (k ?? 0) + 1));
  memberSlot.fill(-1);
  for (let m = 0; m < memberIndices.length; m++) {
    const idx = memberIndices[m];
    if (idx >= 0 && idx < memberSlot.length) {
      memberSlot[idx] = m;
    }
  }

  const counts = new Float64Array(memberIndices.length);
  const sumX = new Float64Array(memberIndices.length);
  const sumY = new Float64Array(memberIndices.length);
  const hasEdits = Boolean(editLayer && editLayer.length === width * height);
  const maxK = k ?? 255;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const editVal = hasEdits ? editLayer![p] : 0;
      if (editVal === PAPER_EDIT_VALUE) continue;
      const idx = editVal > 0 && editVal - 1 < maxK ? editVal - 1 : labels[p];
      const slot = idx < memberSlot.length ? memberSlot[idx] : -1;
      if (slot >= 0) {
        counts[slot]++;
        sumX[slot] += x;
        sumY[slot] += y;
      }
    }
  }

  return memberIndices.map((_, m) => ({
    count: counts[m],
    cx: counts[m] > 0 ? sumX[m] / counts[m] : width / 2,
    cy: counts[m] > 0 ? sumY[m] / counts[m] : height / 2,
  }));
};

/**
 * Estimate the natural spatial gradient angle (CSS degrees) from the ordered
 * member ink layers' pixel centroids. Falls back to 180° (top-to-bottom).
 */
export const estimateRainbowRollAngle = (
  labels: Uint8Array,
  width: number,
  height: number,
  memberIndices: number[],
  editLayer?: Uint8Array | null,
  k?: number
): number => {
  if (memberIndices.length < 2 || width <= 0 || height <= 0) return 180;

  const stats = computeMemberCentroids(labels, width, height, memberIndices, editLayer, k);
  const denom = memberIndices.length - 1;

  let totalW = 0;
  let sumS = 0;
  let sumX = 0;
  let sumY = 0;

  for (let m = 0; m < stats.length; m++) {
    const w = stats[m].count;
    if (w <= 0) continue;
    const s = m / denom;
    totalW += w;
    sumS += w * s;
    sumX += w * stats[m].cx;
    sumY += w * stats[m].cy;
  }

  if (totalW <= 0) return 180;

  const meanS = sumS / totalW;
  const meanX = sumX / totalW;
  const meanY = sumY / totalW;

  let vx = 0;
  let vy = 0;
  for (let m = 0; m < stats.length; m++) {
    const w = stats[m].count;
    if (w <= 0) continue;
    const ds = m / denom - meanS;
    vx += w * ds * (stats[m].cx - meanX);
    vy += w * ds * (stats[m].cy - meanY);
  }

  if (Math.hypot(vx, vy) < 1e-3) return 180;
  const deg = (Math.atan2(vx, -vy) * 180) / Math.PI;
  return normalizeAngle(deg);
};

const computeCanvasProjectionBounds = (
  width: number,
  height: number,
  ux: number,
  uy: number
): { minProj: number; maxProj: number } => {
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);
  const minProj = Math.min(0, maxX * ux) + Math.min(0, maxY * uy);
  const maxProj = Math.max(0, maxX * ux) + Math.max(0, maxY * uy);
  return { minProj, maxProj };
};

const computeRegionProjectionBounds = (
  labels: Uint8Array,
  width: number,
  height: number,
  memberSet: Uint8Array,
  ux: number,
  uy: number,
  editLayer?: Uint8Array | null,
  k?: number
): { minProj: number; maxProj: number; count: number } => {
  const hasEdits = Boolean(editLayer && editLayer.length === width * height);
  const maxK = k ?? 255;

  let rawMin = Infinity;
  let rawMax = -Infinity;
  let count = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const yProj = y * uy;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const editVal = hasEdits ? editLayer![p] : 0;
      if (editVal === PAPER_EDIT_VALUE) continue;
      const idx = editVal > 0 && editVal - 1 < maxK ? editVal - 1 : labels[p];
      if (idx < memberSet.length && memberSet[idx]) {
        const proj = x * ux + yProj;
        if (proj < rawMin) rawMin = proj;
        if (proj > rawMax) rawMax = proj;
        count++;
      }
    }
  }

  if (count === 0 || !Number.isFinite(rawMin) || !Number.isFinite(rawMax)) {
    const fallback = computeCanvasProjectionBounds(width, height, ux, uy);
    return { ...fallback, count: 0 };
  }

  // Trim extreme 1% outlier specks when region is large enough so single dots don't flatten the roll
  const span = rawMax - rawMin;
  if (count >= 100 && span > 2) {
    const bins = new Uint32Array(256);
    const invSpan = 255 / span;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      const yProj = y * uy;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        const editVal = hasEdits ? editLayer![p] : 0;
        const idx = editVal > 0 && editVal - 1 < maxK ? editVal - 1 : labels[p];
        if (idx < memberSet.length && memberSet[idx]) {
          const b = Math.max(0, Math.min(255, Math.round((x * ux + yProj - rawMin) * invSpan)));
          bins[b]++;
        }
      }
    }

    const trimTarget = Math.floor(count * 0.01);
    let acc = 0;
    let loBin = 0;
    for (let b = 0; b < 256; b++) {
      acc += bins[b];
      if (acc > trimTarget) {
        loBin = b;
        break;
      }
    }
    acc = 0;
    let hiBin = 255;
    for (let b = 255; b >= 0; b--) {
      acc += bins[b];
      if (acc > trimTarget) {
        hiBin = b;
        break;
      }
    }
    if (hiBin > loBin) {
      return {
        minProj: rawMin + (loBin / 255) * span,
        maxProj: rawMin + (hiBin / 255) * span,
        count,
      };
    }
  }

  return { minProj: rawMin, maxProj: rawMax, count };
};

/**
 * Measure each member pass's physical band length along the gradient axis using
 * slice-normalized projection occupancy (256 bins from `minProj` to `maxProj`).
 *
 * Normalizing within each occupied slice measures true band length along the roll
 * direction rather than raw pixel area, so foreground silhouettes (mountains, trees)
 * cutting into a sky band don't artificially shrink that band's length.
 */
export const measureBandProjectionShares = (params: {
  labels: Uint8Array;
  width: number;
  height: number;
  memberIndices: number[];
  ux: number;
  uy: number;
  minProj: number;
  maxProj: number;
  editLayer?: Uint8Array | null;
  k?: number;
}): { shares: number[]; meanProjs: number[] } => {
  const { labels, width, height, memberIndices, ux, uy, minProj, maxProj, editLayer, k } = params;
  const m = memberIndices.length;
  if (m === 0) return { shares: [], meanProjs: [] };

  const span = maxProj - minProj;
  if (width <= 0 || height <= 0 || span <= 1e-6) {
    return {
      shares: memberIndices.map(() => 1 / m),
      meanProjs: memberIndices.map((_, i) => (m > 1 ? i / (m - 1) : 0.5)),
    };
  }

  const memberSlot = new Int16Array(Math.max(256, (k ?? 0) + 1));
  memberSlot.fill(-1);
  for (let slot = 0; slot < m; slot++) {
    const idx = memberIndices[slot];
    if (idx >= 0 && idx < memberSlot.length) {
      memberSlot[idx] = slot;
    }
  }

  const NUM_BINS = 256;
  const binCounts = new Float64Array(NUM_BINS * m);
  const binTotals = new Float64Array(NUM_BINS);
  const pixCounts = new Float64Array(m);
  const projSums = new Float64Array(m);
  const hasEdits = Boolean(editLayer && editLayer.length === width * height);
  const maxK = k ?? 255;
  const invSpan = (NUM_BINS - 1) / span;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const yProj = y * uy;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const editVal = hasEdits ? editLayer![p] : 0;
      if (editVal === PAPER_EDIT_VALUE) continue;
      const idx = editVal > 0 && editVal - 1 < maxK ? editVal - 1 : labels[p];
      const slot = idx < memberSlot.length ? memberSlot[idx] : -1;
      if (slot < 0) continue;

      const proj = x * ux + yProj;
      pixCounts[slot]++;
      projSums[slot] += proj;

      const rawBin = Math.round((proj - minProj) * invSpan);
      const bin = rawBin < 0 ? 0 : rawBin >= NUM_BINS ? NUM_BINS - 1 : rawBin;
      binCounts[bin * m + slot]++;
      binTotals[bin]++;
    }
  }

  const rawLengths = new Float64Array(m);
  let occupiedBins = 0;
  for (let b = 0; b < NUM_BINS; b++) {
    const total = binTotals[b];
    if (total <= 0) continue;
    occupiedBins++;
    const base = b * m;
    for (let slot = 0; slot < m; slot++) {
      rawLengths[slot] += binCounts[base + slot] / total;
    }
  }

  const shares: number[] = new Array(m);
  const meanProjs: number[] = new Array(m);
  for (let slot = 0; slot < m; slot++) {
    shares[slot] = occupiedBins > 0 ? rawLengths[slot] / occupiedBins : 1 / m;
    meanProjs[slot] =
      pixCounts[slot] > 0
        ? (projSums[slot] / pixCounts[slot] - minProj) / span
        : m > 1
        ? slot / (m - 1)
        : 0.5;
  }

  return { shares, meanProjs };
};

/**
 * Convert ordered band intervals + seam softness (0..100) into color stops for LUT / CSS rendering.
 */
export const buildBandGradientStops = (
  bands: ResolvedBandStop[],
  stackColors: Array<{ r: number; g: number; b: number }>,
  blendSoftness: number = DEFAULT_BLEND_SOFTNESS
): GradientStop[] => {
  const m = bands.length;
  if (m === 0) return [];

  const s = clamp01(blendSoftness / 100);
  const stops: GradientStop[] = [];

  for (let i = 0; i < m; i++) {
    const band = bands[i];
    const color = stackColors[band.passIndex];
    if (!color) continue;

    const w = Math.max(0, band.end - band.start);
    const hLeft = i === 0 ? 0 : clamp01(band.start + s * (w / 2));
    const hRight = i === m - 1 ? 1 : clamp01(band.end - s * (w / 2));

    stops.push({ t: hLeft, r: color.r, g: color.g, b: color.b });
    if (hRight > hLeft + 1e-6) {
      stops.push({ t: hRight, r: color.r, g: color.g, b: color.b });
    }
  }

  return stops;
};

/**
 * Compile active RainbowRolls into fast per-pixel LUT + affine projection structures
 * ready for `renderLutToCanvas` and `renderDirtyRectToCanvas`.
 */
export const compileRainbowRolls = (params: {
  rolls: RainbowRoll[];
  inkIds: string[];
  stackColors: Array<{ r: number; g: number; b: number }>;
  labels: Uint8Array;
  baseWidth: number;
  baseHeight: number;
  outputWidth: number;
  outputHeight: number;
  editLayer?: Uint8Array | null;
}): CompiledRainbowRollSet | undefined => {
  const {
    rolls,
    inkIds,
    stackColors,
    labels,
    baseWidth,
    baseHeight,
    outputWidth,
    outputHeight,
    editLayer,
  } = params;

  const k = inkIds.length;
  if (!rolls || rolls.length === 0 || k === 0 || baseWidth <= 0 || baseHeight <= 0) {
    return undefined;
  }

  const idToIndex = new Map<string, number>();
  for (let i = 0; i < k; i++) {
    idToIndex.set(inkIds[i], i);
  }

  const passToRoll = new Int8Array(k);
  passToRoll.fill(-1);
  const compiled: CompiledRainbowRoll[] = [];

  const scaleX = outputWidth > 0 ? outputWidth / baseWidth : 1;
  const scaleY = outputHeight > 0 ? outputHeight / baseHeight : 1;

  for (const roll of rolls) {
    // Resolve member indices, deduplicated and ordered by pass index
    const memberSet = new Uint8Array(k);
    const memberIndices: number[] = [];
    for (const id of roll.inkIds) {
      const idx = idToIndex.get(id);
      if (idx !== undefined && idx < stackColors.length && !memberSet[idx] && passToRoll[idx] === -1) {
        memberSet[idx] = 1;
        memberIndices.push(idx);
      }
    }
    if (memberIndices.length < 2) continue;
    memberIndices.sort((a, b) => a - b);

    const [ux, uy] = angleToUnitVector(roll.angle);
    const bounds =
      roll.boundsMode === 'region'
        ? computeRegionProjectionBounds(
            labels,
            baseWidth,
            baseHeight,
            memberSet,
            ux,
            uy,
            editLayer,
            k
          )
        : computeCanvasProjectionBounds(baseWidth, baseHeight, ux, uy);

    const span = bounds.maxProj - bounds.minProj;

    let bands: ResolvedBandStop[];
    let stops: GradientStop[];

    if (roll.stopSpacing === 'bands') {
      const measured = measureBandProjectionShares({
        labels,
        width: baseWidth,
        height: baseHeight,
        memberIndices,
        ux,
        uy,
        minProj: bounds.minProj,
        maxProj: bounds.maxProj,
        editLayer,
        k,
      });

      // Order members spatially along the gradient axis, then apply optional reversal
      const ordered = memberIndices.map((passIndex, slot) => {
        const inkId = inkIds[passIndex];
        const manualWeight = roll.bandWeights?.[inkId];
        const weight =
          typeof manualWeight === 'number' && Number.isFinite(manualWeight) && manualWeight > 0
            ? manualWeight
            : measured.shares[slot];
        return {
          inkId,
          passIndex,
          meanProj: measured.meanProjs[slot],
          weight,
        };
      });
      ordered.sort((a, b) => a.meanProj - b.meanProj || a.passIndex - b.passIndex);
      if (roll.reversed) {
        ordered.reverse();
      }

      const totalWeight = ordered.reduce((acc, item) => acc + item.weight, 0);
      const fallbackShare = 1 / ordered.length;
      let cursor = 0;
      bands = ordered.map((item, idx) => {
        const widthShare = totalWeight > 1e-6 ? item.weight / totalWeight : fallbackShare;
        const start = cursor;
        const end = idx === ordered.length - 1 ? 1 : clamp01(cursor + widthShare);
        cursor = end;
        return {
          inkId: item.inkId,
          passIndex: item.passIndex,
          widthShare: end - start,
          start,
          end,
          center: (start + end) / 2,
        };
      });

      const softness =
        typeof roll.blendSoftness === 'number' && Number.isFinite(roll.blendSoftness)
          ? roll.blendSoftness
          : DEFAULT_BLEND_SOFTNESS;
      stops = buildBandGradientStops(bands, stackColors, softness);
    } else {
      // Legacy 'auto' (centroid-stretched) or 'even' spacing
      let stopPositions: number[];
      if (roll.stopSpacing === 'auto' && span > 1e-3) {
        const centroids = computeMemberCentroids(
          labels,
          baseWidth,
          baseHeight,
          memberIndices,
          editLayer,
          k
        );
        const rawT = centroids.map((c, m) =>
          c.count > 0
            ? clamp01((c.cx * ux + c.cy * uy - bounds.minProj) / span)
            : m / (memberIndices.length - 1)
        );
        const minT = Math.min(...rawT);
        const maxT = Math.max(...rawT);
        if (maxT - minT > 0.05) {
          stopPositions = rawT.map((t) => clamp01((t - minT) / (maxT - minT)));
        } else {
          stopPositions = memberIndices.map((_, m) => m / (memberIndices.length - 1));
        }
      } else {
        stopPositions = memberIndices.map((_, m) => m / (memberIndices.length - 1));
      }

      const pairs = memberIndices.map((idx, m) => ({
        t: stopPositions[m],
        passIndex: idx,
        inkId: inkIds[idx],
        color: stackColors[idx],
      }));
      pairs.sort((a, b) => a.t - b.t);

      stops = pairs.map((pair, idx) => {
        const colorSrc = roll.reversed ? pairs[pairs.length - 1 - idx].color : pair.color;
        return {
          t: pair.t,
          r: colorSrc.r,
          g: colorSrc.g,
          b: colorSrc.b,
        };
      });

      const orderedForBands = roll.reversed ? [...pairs].reverse() : pairs;
      bands = orderedForBands.map((pair, idx) => {
        const start = idx / orderedForBands.length;
        const end = (idx + 1) / orderedForBands.length;
        return {
          inkId: pair.inkId,
          passIndex: pair.passIndex,
          widthShare: end - start,
          start,
          end,
          center: (start + end) / 2,
        };
      });
    }

    const { lutR, lutG, lutB } = buildRainbowRollLut(stops, roll.colorSpace);

    let dx = 0;
    let dy = 0;
    let offset = 127.5;
    if (span > 1e-6) {
      const invSpan = 255 / span;
      dx = (ux / scaleX) * invSpan;
      dy = (uy / scaleY) * invSpan;
      offset = -bounds.minProj * invSpan;
    }

    const rollIdx = compiled.length;
    for (const idx of memberIndices) {
      passToRoll[idx] = rollIdx;
    }

    compiled.push({
      id: roll.id,
      memberIndices,
      bands,
      stops,
      lutR,
      lutG,
      lutB,
      dx,
      dy,
      offset,
    });
  }

  if (compiled.length === 0) return undefined;
  return { rolls: compiled, passToRoll };
};

/** Remap rainbow rolls through a `remapByNearestColor` ID map; drops rolls with < 2 unique matched inks. */
export const remapRainbowRolls = (
  rolls: RainbowRoll[],
  idMap: Map<string, string>
): { nextRolls: RainbowRoll[]; droppedCount: number } => {
  if (rolls.length === 0) return { nextRolls: [], droppedCount: 0 };

  const claimed = new Set<string>();
  const nextRolls: RainbowRoll[] = [];
  let droppedCount = 0;

  for (const roll of rolls) {
    const mappedIds: string[] = [];
    let nextBandWeights: Record<string, number> | undefined;
    for (const oldId of roll.inkIds) {
      const mapped = idMap.get(oldId);
      if (mapped && !claimed.has(mapped) && !mappedIds.includes(mapped)) {
        mappedIds.push(mapped);
        if (roll.bandWeights && typeof roll.bandWeights[oldId] === 'number') {
          if (!nextBandWeights) nextBandWeights = {};
          nextBandWeights[mapped] = roll.bandWeights[oldId];
        }
      }
    }
    if (mappedIds.length >= 2) {
      for (const id of mappedIds) claimed.add(id);
      nextRolls.push({
        ...roll,
        inkIds: mappedIds,
        ...(nextBandWeights ? { bandWeights: nextBandWeights } : { bandWeights: undefined }),
      });
    } else {
      droppedCount++;
    }
  }

  return { nextRolls, droppedCount };
};

/** Format a compact pass-range label such as "Passes 1–4" or "Passes 1, 3, 5". */
export const formatPassRangeLabel = (passIndices: number[]): string => {
  if (passIndices.length === 0) return '';
  const sorted = [...passIndices].sort((a, b) => a - b);
  const isContiguous = sorted.every((val, i) => i === 0 || val === sorted[i - 1] + 1);
  if (isContiguous && sorted.length >= 2) {
    return `Passes ${sorted[0] + 1}–${sorted[sorted.length - 1] + 1}`;
  }
  return `Passes ${sorted.map((i) => i + 1).join(', ')}`;
};

/** Build a CSS linear-gradient string for UI preview strips (progressive `--in-oklab` when supported). */
export const buildCssGradientPreview = (
  colors: Array<Pick<RgbColor, 'hex'>>,
  angleDeg: number = 90,
  reversed: boolean = false,
  colorSpace: GradientColorSpace = 'oklab'
): string => {
  if (colors.length === 0) return 'transparent';
  const ordered = reversed ? [...colors].reverse() : colors;
  if (ordered.length === 1) return ordered[0].hex;
  const stops = ordered.map((c) => c.hex).join(', ');
  const spaceVar =
    colorSpace === 'oklab'
      ? ' var(--in-oklab)'
      : colorSpace === 'lab'
      ? ' var(--in-lab)'
      : '';
  return `linear-gradient(${normalizeAngle(angleDeg)}deg${spaceVar}, ${stops})`;
};

/** Build a CSS linear-gradient string from explicit positioned `GradientStop[]`. */
export const buildCssGradientPreviewFromStops = (
  stops: GradientStop[],
  angleDeg: number = 90,
  colorSpace: GradientColorSpace = 'oklab'
): string => {
  if (stops.length === 0) return 'transparent';
  if (stops.length === 1) return rgbToHex(stops[0].r, stops[0].g, stops[0].b);
  const spaceVar =
    colorSpace === 'oklab'
      ? ' var(--in-oklab)'
      : colorSpace === 'lab'
      ? ' var(--in-lab)'
      : '';
  const formatted = stops
    .map((s) => `${rgbToHex(s.r, s.g, s.b)} ${(clamp01(s.t) * 100).toFixed(1)}%`)
    .join(', ');
  return `linear-gradient(${normalizeAngle(angleDeg)}deg${spaceVar}, ${formatted})`;
};

const bandWeightsEqual = (
  a?: Record<string, number>,
  b?: Record<string, number>
): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (a[key] !== b[key]) return false;
  }
  return true;
};

/** Equality check for snapshot history comparison. */
export const rainbowRollsEqual = (a: RainbowRoll[], b: RainbowRoll[]): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ra = a[i];
    const rb = b[i];
    if (
      ra.id !== rb.id ||
      ra.angle !== rb.angle ||
      ra.colorSpace !== rb.colorSpace ||
      ra.boundsMode !== rb.boundsMode ||
      ra.stopSpacing !== rb.stopSpacing ||
      ra.reversed !== rb.reversed ||
      (ra.blendSoftness ?? DEFAULT_BLEND_SOFTNESS) !==
        (rb.blendSoftness ?? DEFAULT_BLEND_SOFTNESS) ||
      !bandWeightsEqual(ra.bandWeights, rb.bandWeights) ||
      ra.inkIds.length !== rb.inkIds.length
    ) {
      return false;
    }
    for (let j = 0; j < ra.inkIds.length; j++) {
      if (ra.inkIds[j] !== rb.inkIds[j]) return false;
    }
  }
  return true;
};
