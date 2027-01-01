/**
 * Pure Halftone & Screen-Printing Engine
 *
 * Zero mutable module-level globals. Powers both RGB (with optional choked
 * White Underbase plate) and CMYK (with GCR black generation) workflows:
 *   1. O(1) cell/quadrant averaging via Float64Array 2D summed-area tables.
 *   2. Sub-pixel Float32Array positions, radii, and screen-angle rotations.
 *   3. Area-linear halftone sizing (r ∝ sqrt(tone)) + dot-gain compensation.
 *   4. Placement modes: Triangle, 24-permutation Sub-sample, & Angled Grid.
 *   5. Dot shapes: Circle, Ellipse (rotated along screen angle), & Square + deterministic jitter.
 *   6. Mesh-count preflight (effective LPI, min printable dot diameter, Keep/Drop/Clamp).
 *   7. Physically-based 16-band Spectral Kubelka-Munk ink compositing, plus Multiply / Source-Over / Additive.
 *   8. Press-ready film export: sheet presets (Letter/Tabloid/13×19"), mirror for exposure,
 *      staggered plate labels, 10–100% exposure step wedge, trap/spread & underbase choke.
 */
import {
  compositeSpectralLayersToRgba,
  type InkOpticsMode,
  type SpectralInkSpec,
} from './inkBlending';
import { hexToRgb } from './colorMath';
import { createZeroCopyImageData } from './canvasUtils';

export type ColorModel = 'rgb' | 'cmyk' | 'spot';
export type DotShape = 'circle' | 'ellipse' | 'square' | 'diamond' | 'line' | 'crosshatch';
export type DotBlendMode = 'spectral-km' | 'multiply' | 'source-over' | 'additive';
export type DotSamplingMode = 'cell-average' | 'center-pixel';
export type DotPlacementMode = 'triangle' | 'subsample' | 'angled-grid' | 'fm-stochastic';
export type HalftoneCurve = 'area-linear' | 'radius-linear';
export type MinDotPolicy = 'keep' | 'drop' | 'clamp';
export type PlatePolarity = 'positive' | 'negative';
export type PhysicalUnit = 'in' | 'mm';
export type SheetPresetId = 'custom' | 'letter' | 'tabloid' | 'super-b';
export type MeshCount = 110 | 156 | 200 | 230 | 305 | 355;

export type ChannelKey = 'r' | 'g' | 'b' | 'w' | 'c' | 'm' | 'y' | 'k' | 's1' | 's2' | 's3';
export type DotViewMode = 'composite' | 'plates' | 'tac-heatmap' | ChannelKey;

export interface MeshPresetInfo {
  mesh: MeshCount;
  label: string;
  minDotMm: number;
  recommendedMaxLpi: number;
  useCase: string;
}

export const MESH_PRESETS: Record<MeshCount, MeshPresetInfo> = {
  110: { mesh: 110, label: '110 mesh', minDotMm: 0.55, recommendedMaxLpi: 35, useCase: 'Heavy opaque / coarse textile' },
  156: { mesh: 156, label: '156 mesh', minDotMm: 0.38, recommendedMaxLpi: 45, useCase: 'Standard textile / bold poster' },
  200: { mesh: 200, label: '200 mesh', minDotMm: 0.30, recommendedMaxLpi: 55, useCase: 'Fine textile / mid-detail art' },
  230: { mesh: 230, label: '230 mesh', minDotMm: 0.25, recommendedMaxLpi: 65, useCase: 'Detailed poster / halftone' },
  305: { mesh: 305, label: '305 mesh', minDotMm: 0.18, recommendedMaxLpi: 85, useCase: 'Fine halftone / cotton rag' },
  355: { mesh: 355, label: '355 mesh', minDotMm: 0.14, recommendedMaxLpi: 100, useCase: 'Ultra-fine detail / UV film' },
};

export const MESH_OPTIONS: MeshCount[] = [110, 156, 200, 230, 305, 355];

export interface SheetPresetInfo {
  id: SheetPresetId;
  label: string;
  widthIn: number | null;
  heightIn: number | null;
}

export const SHEET_PRESETS: Record<SheetPresetId, SheetPresetInfo> = {
  custom: { id: 'custom', label: 'Custom Fit', widthIn: null, heightIn: null },
  letter: { id: 'letter', label: 'Letter (8.5 × 11 in)', widthIn: 8.5, heightIn: 11 },
  tabloid: { id: 'tabloid', label: 'Tabloid (11 × 17 in)', widthIn: 11, heightIn: 17 },
  'super-b': { id: 'super-b', label: 'Super B (13 × 19 in)', widthIn: 13, heightIn: 19 },
};

export const ELLIPSE_MAJOR_RATIO = 1.32;
export const ELLIPSE_MINOR_RATIO = 1 / ELLIPSE_MAJOR_RATIO; // area-preserving vs circle

export const CHANNEL_META: Record<
  ChannelKey,
  { label: string; plateName: string; shortLabel: string; defaultColor: string }
> = {
  r: { label: 'Red', plateName: 'RED', shortLabel: 'R', defaultColor: '#e62e2e' },
  g: { label: 'Green', plateName: 'GREEN', shortLabel: 'G', defaultColor: '#1ca64c' },
  b: { label: 'Blue', plateName: 'BLUE', shortLabel: 'B', defaultColor: '#1e50d9' },
  w: { label: 'White Base', plateName: 'WHITE BASE', shortLabel: 'W', defaultColor: '#f7f5f0' },
  c: { label: 'Cyan', plateName: 'CYAN', shortLabel: 'C', defaultColor: '#00a6e6' },
  m: { label: 'Magenta', plateName: 'MAGENTA', shortLabel: 'M', defaultColor: '#e6007e' },
  y: { label: 'Yellow', plateName: 'YELLOW', shortLabel: 'Y', defaultColor: '#ffdd00' },
  k: { label: 'Black (K)', plateName: 'BLACK', shortLabel: 'K', defaultColor: '#1c1b1a' },
  s1: { label: 'Spot 1', plateName: 'SPOT 1', shortLabel: 'S1', defaultColor: '#0b4f8a' },
  s2: { label: 'Spot 2', plateName: 'SPOT 2', shortLabel: 'S2', defaultColor: '#c83e2b' },
  s3: { label: 'Spot 3', plateName: 'SPOT 3', shortLabel: 'S3', defaultColor: '#f0c419' },
};

export const CLASSIC_ANGLES_RGB: Record<'r' | 'g' | 'b' | 'w', number> = {
  r: 15,
  g: 75,
  b: 45,
  w: 0,
};

export const CLASSIC_ANGLES_CMYK: Record<'c' | 'm' | 'y' | 'k', number> = {
  c: 15,
  m: 75,
  y: 0,
  k: 45,
};

export const CLASSIC_ANGLES_SPOT: Record<'s1' | 's2' | 's3', number> = {
  s1: 15,
  s2: 45,
  s3: 75,
};

export const DEFAULT_INK_COLORS: Record<ChannelKey, string> = {
  r: CHANNEL_META.r.defaultColor,
  g: CHANNEL_META.g.defaultColor,
  b: CHANNEL_META.b.defaultColor,
  w: CHANNEL_META.w.defaultColor,
  c: CHANNEL_META.c.defaultColor,
  m: CHANNEL_META.m.defaultColor,
  y: CHANNEL_META.y.defaultColor,
  k: CHANNEL_META.k.defaultColor,
  s1: CHANNEL_META.s1.defaultColor,
  s2: CHANNEL_META.s2.defaultColor,
  s3: CHANNEL_META.s3.defaultColor,
};

export const DEFAULT_SUBSTRATE_RGB = '#141413';
export const DEFAULT_SUBSTRATE_CMYK = '#faf8f5';

export interface HalftoneParams {
  colorModel: ColorModel;
  gridSpacing: number;
  scaleFactor: number;
  minRadius: number;
  maxRadius: number;
  allowOverlap: boolean;
  gamma: number;
  halftoneCurve: HalftoneCurve;
  dotGainPercent: number; // 0..35 (midtone pre-press pullback)
  dotShape: DotShape;
  samplingMode: DotSamplingMode;
  placementMode: DotPlacementMode;
  jitterPercent: number; // 0..100 deterministic stochastic offset
  angles: Record<ChannelKey, number>; // degrees 0..180
  gcrAmount: number; // 0..1 for CMYK black generation
  /** Soft Total Ink Coverage (TAC) cap % (180..400, default 280) to prevent pooling on uncoated rag. */
  tacLimitPercent?: number;
  /** Number of custom spot inks when colorModel === 'spot' (2 = duotone, 3 = tritone). */
  spotCount?: 2 | 3;
  whiteUnderbase: boolean; // RGB dark-stock 4th plate
  underbaseChokeMm: number; // 0..0.8 mm inward choke for W plate
  trapChokeMm: number; // -0.5..+0.5 mm plate spread (+) or choke (-)
  meshCount: MeshCount;
  printWidthIn: number; // shared with export physical width for live LPI & preflight
  minDotPolicy: MinDotPolicy;
  inkColors: Record<ChannelKey, string>;
  substrateHex: string;
  blendMode: DotBlendMode;
  alphaEnabled: boolean;
  opacityPercent: number; // 0..100
  inkThickness: number; // 0.2..2.5 for spectral Kubelka-Munk optics
}

export type DotGeometryParams = Pick<
  HalftoneParams,
  | 'colorModel'
  | 'gridSpacing'
  | 'scaleFactor'
  | 'minRadius'
  | 'maxRadius'
  | 'allowOverlap'
  | 'gamma'
  | 'halftoneCurve'
  | 'dotGainPercent'
  | 'dotShape'
  | 'samplingMode'
  | 'placementMode'
  | 'jitterPercent'
  | 'angles'
  | 'gcrAmount'
  | 'tacLimitPercent'
  | 'spotCount'
  | 'whiteUnderbase'
  | 'underbaseChokeMm'
  | 'trapChokeMm'
  | 'meshCount'
  | 'printWidthIn'
  | 'minDotPolicy'
> & {
  /** Optional ink colors used when colorModel === 'spot' for subtractive tone unmixing. */
  inkColors?: Partial<Record<ChannelKey, string>>;
};

export const DEFAULT_HALFTONE_PARAMS: HalftoneParams = {
  colorModel: 'cmyk',
  gridSpacing: 16,
  scaleFactor: 0.8,
  minRadius: 0,
  maxRadius: 6,
  allowOverlap: false,
  gamma: 1.0,
  halftoneCurve: 'area-linear',
  dotGainPercent: 12,
  dotShape: 'circle',
  samplingMode: 'cell-average',
  placementMode: 'angled-grid',
  jitterPercent: 0,
  angles: {
    ...CLASSIC_ANGLES_RGB,
    ...CLASSIC_ANGLES_CMYK,
    ...CLASSIC_ANGLES_SPOT,
  },
  gcrAmount: 0.7,
  tacLimitPercent: 280,
  spotCount: 2,
  whiteUnderbase: false,
  underbaseChokeMm: 0.2,
  trapChokeMm: 0,
  meshCount: 230,
  printWidthIn: 8,
  minDotPolicy: 'keep',
  inkColors: { ...DEFAULT_INK_COLORS },
  substrateHex: DEFAULT_SUBSTRATE_CMYK,
  blendMode: 'spectral-km',
  alphaEnabled: false,
  opacityPercent: 85,
  inkThickness: 1.0,
};

export const HALFTONE_LIMITS = {
  gridSpacingMin: 5,
  gridSpacingMax: 100,
  scaleFactorMin: 0.01,
  scaleFactorMax: 1.0,
  minRadiusMin: 0,
  maxRadiusMin: 0.5,
  maxRadiusHardMax: 50,
  gammaMin: 0.1,
  gammaMax: 5.0,
  dotGainMin: 0,
  dotGainMax: 35,
  jitterMin: 0,
  jitterMax: 100,
  opacityMin: 0,
  opacityMax: 100,
  thicknessMin: 0.2,
  thicknessMax: 2.5,
  gcrMin: 0,
  gcrMax: 1,
  chokeMin: 0,
  chokeMax: 0.8,
  trapMin: -0.5,
  trapMax: 0.5,
} as const;

export interface DotChannelGeometry {
  key: ChannelKey;
  angleDeg: number;
  x: Float32Array;
  y: Float32Array;
  radius: Float32Array; // <= 0 means skipped
}

export interface PreflightStats {
  meshCount: MeshCount;
  effectiveLpi: number;
  minPrintableDiameterMm: number;
  minPrintableRadiusPx: number;
  subPrintableCount: number; // before drop/clamp (so warnings remain accurate)
  droppedCount: number;
  clampedCount: number;
  peakInkCoveragePct: number; // max channel sum % (especially useful for CMYK)
  minDotDiameterMm: number;
}

export interface DotMatrixResult {
  width: number;
  height: number;
  colorModel: ColorModel;
  gridSpacing: number;
  dotShape: DotShape;
  channelOrder: ChannelKey[]; // composite draw order (e.g. ['w','r','g','b'] or ['c','m','y','k'])
  channels: Partial<Record<ChannelKey, DotChannelGeometry>>;
  cellCount: number;
  activeDotCount: number;
  preflight: PreflightStats;
}

export interface IntegralRgb {
  width: number;
  height: number;
  stride: number;
  sumR: Uint32Array | Float64Array;
  sumG: Uint32Array | Float64Array;
  sumB: Uint32Array | Float64Array;
}

export interface PrintLayoutSpec {
  srcWidth: number;
  srcHeight: number;
  physicalWidth: number;
  unit: PhysicalUnit;
  dpi: number;
  registrationMarks: boolean;
  marginValue: number;
  sheetPreset: SheetPresetId;
  mirrorForExposure: boolean;
  staggeredLabels: boolean;
  exposureStepWedge: boolean;
}

export interface RegistrationMarkPoint {
  x: number;
  y: number;
  kind: 'corner' | 'edge';
}

export interface PrintLayout {
  unit: PhysicalUnit;
  dpi: number;
  sheetPreset: SheetPresetId;
  physicalWidthIn: number;
  physicalHeightIn: number;
  totalWidthIn: number;
  totalHeightIn: number;
  totalWidthUnit: number;
  totalHeightUnit: number;
  artWidthPx: number;
  artHeightPx: number;
  canvasWidthPx: number;
  canvasHeightPx: number;
  marginPx: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  strokeWidthPx: number;
  markRadiusPx: number;
  fontSizePx: number;
  registrationMarks: boolean;
  mirrorForExposure: boolean;
  staggeredLabels: boolean;
  exposureStepWedge: boolean;
  fitsOnSheet: boolean;
  marks: RegistrationMarkPoint[];
  footerY: number;
  wedgeRect: { x: number; y: number; width: number; height: number } | null;
}

export interface CompositeRenderOptions {
  blendMode: DotBlendMode;
  substrateHex: string;
  inkColors: Record<ChannelKey, string>;
  inkThickness: number;
  alphaEnabled: boolean;
  opacityPercent: number;
  layerPool?: Partial<Record<ChannelKey, HTMLCanvasElement>>;
  layout?: PrintLayout;
}

export interface PlateRenderOptions {
  polarity: PlatePolarity;
  layout?: PrintLayout;
  plateIndex?: number;
  plateCount?: number;
  channelLabel?: string;
}

const QUADRANT_ORDER = [0, 1, 2, 3] as const;

const DISTINCT_QUADRANT_PERMUTATIONS: ReadonlyArray<readonly [number, number, number]> = (() => {
  const perms: Array<[number, number, number]> = [];
  for (const r of QUADRANT_ORDER) {
    for (const g of QUADRANT_ORDER) {
      if (g === r) continue;
      for (const b of QUADRANT_ORDER) {
        if (b === r || b === g) continue;
        perms.push([r, g, b]);
      }
    }
  }
  return perms;
})();

/** Active channels in physical composite print order (bottom layer first). */
export function getChannelOrder(
  colorModel: ColorModel,
  whiteUnderbase: boolean,
  spotCount: 2 | 3 = 2
): ChannelKey[] {
  if (colorModel === 'cmyk') return ['y', 'm', 'c', 'k'];
  if (colorModel === 'spot') return spotCount === 3 ? ['s3', 's2', 's1'] : ['s2', 's1'];
  return whiteUnderbase ? ['w', 'r', 'g', 'b'] : ['r', 'g', 'b'];
}

interface PrecomputedSpotBases {
  k: number;
  r: Float64Array;
  g: Float64Array;
  b: Float64Array;
  invNormSq: Float64Array;
}

function precomputeSpotBases(spotHexes: ReadonlyArray<string>): PrecomputedSpotBases {
  const k = spotHexes.length;
  const r = new Float64Array(k);
  const g = new Float64Array(k);
  const b = new Float64Array(k);
  const invNormSq = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    const rgb = hexToRgb(spotHexes[j]);
    const br = Math.max(0.02, 1 - rgb.r / 255);
    const bg = Math.max(0.02, 1 - rgb.g / 255);
    const bb = Math.max(0.02, 1 - rgb.b / 255);
    r[j] = br;
    g[j] = bg;
    b[j] = bb;
    const normSq = br * br + bg * bg + bb * bb;
    invNormSq[j] = normSq > 1e-6 ? 1 / normSq : 0;
  }
  return { k, r, g, b, invNormSq };
}

function rgbToSpotTonesWithBases(
  r: number,
  g: number,
  b: number,
  bases: PrecomputedSpotBases,
  out: number[]
): number[] {
  const k = bases.k;
  if (k === 0) return out;
  const tR = Math.max(0, Math.min(1, 1 - r / 255));
  const tG = Math.max(0, Math.min(1, 1 - g / 255));
  const tB = Math.max(0, Math.min(1, 1 - b / 255));
  for (let j = 0; j < k; j++) out[j] = 0;

  // Coordinate-descent NNLS (8 iterations is exact & sub-microsecond for 2..3 bases)
  for (let iter = 0; iter < 8; iter++) {
    for (let j = 0; j < k; j++) {
      let resR = tR;
      let resG = tG;
      let resB = tB;
      for (let m = 0; m < k; m++) {
        if (m === j) continue;
        const wm = out[m];
        resR -= wm * bases.r[m];
        resG -= wm * bases.g[m];
        resB -= wm * bases.b[m];
      }
      const dot = resR * bases.r[j] + resG * bases.g[j] + resB * bases.b[j];
      const val = dot * bases.invNormSq[j];
      out[j] = val <= 0 ? 0 : val >= 1 ? 1 : val;
    }
  }
  return out;
}

/**
 * Unmix an RGB color (0..255) into 2 or 3 arbitrary spot-ink tones (0..1) via
 * non-negative projected least-squares in subtractive absorption space (1 - rgb).
 */
export function rgbToSpotTones(
  r: number,
  g: number,
  b: number,
  spotHexes: ReadonlyArray<string>
): number[] {
  const bases = precomputeSpotBases(spotHexes);
  return rgbToSpotTonesWithBases(r, g, b, bases, new Array<number>(bases.k));
}

/** Soft-clamp total ink coverage across channels when exceeding `tacLimitPercent`. */
function applyTacLimit(tones: number[], tacLimitPercent = 400): number[] {
  const cap = Math.max(1.2, Math.min(4.0, tacLimitPercent / 100));
  let sum = 0;
  for (let i = 0; i < tones.length; i++) sum += tones[i];
  if (sum <= cap || sum <= 1e-6) return tones;
  const scale = cap / sum;
  return tones.map((t) => t * scale);
}

/** Round-half-to-even (Python 3 `round()` parity). */
export function pyRound(value: number): number {
  const floor = Math.floor(value);
  const frac = value - floor;
  if (frac < 0.5) return floor;
  if (frac > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Deterministic integer hash -> float in [-1, 1] for flicker-free stochastic jitter. */
function hashToSignedUnit(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h / 4294967295) * 2 - 1;
}

/** Compute the safe max dot radius cap when overlap guarding is active. */
export function getMaxRadiusCap(gridSpacing: number, allowOverlap: boolean): number {
  if (allowOverlap) return HALFTONE_LIMITS.maxRadiusHardMax;
  return Math.max(HALFTONE_LIMITS.maxRadiusMin, gridSpacing / 2);
}

/** Clamp min/max dot radii consistently relative to gridSpacing and allowOverlap. */
export function clampRadiusParams(
  gridSpacing: number,
  minRadius: number,
  maxRadius: number,
  allowOverlap: boolean
): { minRadius: number; maxRadius: number; maxCap: number } {
  const safeSpacing = Math.max(
    HALFTONE_LIMITS.gridSpacingMin,
    Math.min(HALFTONE_LIMITS.gridSpacingMax, Math.round(gridSpacing))
  );
  const maxCap = getMaxRadiusCap(safeSpacing, allowOverlap);
  const clampedMax = Math.max(HALFTONE_LIMITS.maxRadiusMin, Math.min(maxCap, maxRadius));
  const clampedMin = Math.max(HALFTONE_LIMITS.minRadiusMin, Math.min(clampedMax, minRadius));
  return { minRadius: clampedMin, maxRadius: clampedMax, maxCap };
}

/** Minimum center-to-center distance between adjacent channels inside a cell. */
export function getMinIntraCellSeparation(
  gridSpacing: number,
  scaleFactor: number,
  placementMode: DotPlacementMode
): number {
  if (placementMode === 'angled-grid') return gridSpacing;
  const baseDistance = placementMode === 'subsample' ? gridSpacing * 0.5 : gridSpacing;
  return baseDistance * Math.max(0, scaleFactor);
}

/** Apply parabolic pre-press dot-gain compensation pulling midtones down before film output. */
export function applyDotGainCompensation(tone01: number, dotGainPercent: number): number {
  const t = Math.max(0, Math.min(1, tone01));
  if (dotGainPercent <= 0 || t <= 0 || t >= 1) return t;
  const gain = Math.max(0, Math.min(0.4, dotGainPercent / 100));
  return Math.max(0, Math.min(1, t - gain * 4 * t * (1 - t)));
}

/**
 * Compute sub-pixel dot radius from normalized tone (0..1).
 * - 'area-linear': radius ∝ sqrt(tone^gamma) so printed ink AREA scales linearly with tone.
 * - 'radius-linear': radius ∝ tone^gamma (legacy `main.py` behavior).
 */
export function calculateDotRadiusFromTone(
  tone01: number,
  minRadius: number,
  maxRadius: number,
  gamma: number,
  curve: HalftoneCurve = 'area-linear',
  dotGainPercent = 0
): number {
  if (maxRadius <= 0) return 0;
  if (maxRadius <= minRadius) return Math.max(0, minRadius);

  const compensated = applyDotGainCompensation(tone01, dotGainPercent);
  if (compensated <= 0) return Math.max(0, minRadius);

  const safeGamma = Number.isFinite(gamma) && gamma > 0 ? gamma : 1;
  const gammaApplied = safeGamma === 1 ? compensated : Math.pow(compensated, safeGamma);
  const radialFactor = curve === 'area-linear' ? Math.sqrt(gammaApplied) : gammaApplied;
  return Math.max(0, minRadius + radialFactor * (maxRadius - minRadius));
}

/** Convenience wrapper accepting 0..255 channel intensity. */
export function calculateDotRadius(
  channelValue: number,
  minRadius: number,
  maxRadius: number,
  gamma: number,
  curve: HalftoneCurve = 'area-linear',
  dotGainPercent = 0
): number {
  return calculateDotRadiusFromTone(channelValue / 255, minRadius, maxRadius, gamma, curve, dotGainPercent);
}

/** Convert RGB (0..255) to CMYK (0..1) using configurable GCR black generation. */
export function rgbToCmyk(
  r: number,
  g: number,
  b: number,
  gcrAmount = 0.7
): [number, number, number, number] {
  const rn = Math.max(0, Math.min(1, r / 255));
  const gn = Math.max(0, Math.min(1, g / 255));
  const bn = Math.max(0, Math.min(1, b / 255));

  const c0 = 1 - rn;
  const m0 = 1 - gn;
  const y0 = 1 - bn;
  const kMax = Math.min(c0, m0, y0);
  const k = kMax * Math.max(0, Math.min(1, gcrAmount));

  const denom = 1 - k;
  if (denom <= 1e-6) {
    return [0, 0, 0, 1];
  }
  return [
    Math.max(0, Math.min(1, (c0 - k) / denom)),
    Math.max(0, Math.min(1, (m0 - k) / denom)),
    Math.max(0, Math.min(1, (y0 - k) / denom)),
    k,
  ];
}

/** Build a 2D summed-area table for RGBA pixels (Uint32Array up to 16.8 MP for 2× less RAM, Float64Array above). */
export function buildIntegralRgb(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): IntegralRgb {
  const stride = width + 1;
  const len = stride * (height + 1);
  // 4096 * 4096 * 255 = 4,278,190,080 < 2^32 - 1 (4,294,967,295)
  const useU32 = width * height <= 16_800_000;
  const sumR = useU32 ? new Uint32Array(len) : new Float64Array(len);
  const sumG = useU32 ? new Uint32Array(len) : new Float64Array(len);
  const sumB = useU32 ? new Uint32Array(len) : new Float64Array(len);

  for (let y = 0; y < height; y++) {
    let rowR = 0;
    let rowG = 0;
    let rowB = 0;
    const prevRowOff = y * stride;
    const curRowOff = (y + 1) * stride;
    const pxRowOff = y * width * 4;

    for (let x = 0; x < width; x++) {
      const i = pxRowOff + x * 4;
      rowR += pixels[i];
      rowG += pixels[i + 1];
      rowB += pixels[i + 2];

      const idx = curRowOff + x + 1;
      const aboveIdx = prevRowOff + x + 1;
      sumR[idx] = sumR[aboveIdx] + rowR;
      sumG[idx] = sumG[aboveIdx] + rowG;
      sumB[idx] = sumB[aboveIdx] + rowB;
    }
  }

  return { width, height, stride, sumR, sumG, sumB };
}

/** Query exact average [r, g, b] inside half-open integer box [left, right) × [top, bottom) in O(1). */
export function queryRectAverage(
  integral: IntegralRgb,
  left: number,
  top: number,
  right: number,
  bottom: number
): [number, number, number] {
  const x0 = Math.max(0, Math.min(integral.width, pyRound(left)));
  const y0 = Math.max(0, Math.min(integral.height, pyRound(top)));
  const x1 = Math.max(0, Math.min(integral.width, pyRound(right)));
  const y1 = Math.max(0, Math.min(integral.height, pyRound(bottom)));

  if (x1 <= x0 || y1 <= y0) return [0, 0, 0];

  const area = (x1 - x0) * (y1 - y0);
  const s = integral.stride;
  const br = y1 * s + x1;
  const tr = y0 * s + x1;
  const bl = y1 * s + x0;
  const tl = y0 * s + x0;

  return [
    (integral.sumR[br] - integral.sumR[tr] - integral.sumR[bl] + integral.sumR[tl]) / area,
    (integral.sumG[br] - integral.sumG[tr] - integral.sumG[bl] + integral.sumG[tl]) / area,
    (integral.sumB[br] - integral.sumB[tr] - integral.sumB[bl] + integral.sumB[tl]) / area,
  ];
}

/** Optimal 24-permutation distinct-quadrant assignment by channel excess. */
export function assignOptimalQuadrants(
  quadAverages: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ]
): [number, number, number] {
  const scoreR: [number, number, number, number] = [0, 0, 0, 0];
  const scoreG: [number, number, number, number] = [0, 0, 0, 0];
  const scoreB: [number, number, number, number] = [0, 0, 0, 0];

  for (let q = 0; q < 4; q++) {
    const [r, g, b] = quadAverages[q];
    scoreR[q] = r - 0.5 * (g + b);
    scoreG[q] = g - 0.5 * (r + b);
    scoreB[q] = b - 0.5 * (r + g);
  }

  let bestScore = -Infinity;
  let bestPerm: readonly [number, number, number] = DISTINCT_QUADRANT_PERMUTATIONS[0];

  for (let i = 0; i < DISTINCT_QUADRANT_PERMUTATIONS.length; i++) {
    const perm = DISTINCT_QUADRANT_PERMUTATIONS[i];
    const total = scoreR[perm[0]] + scoreG[perm[1]] + scoreB[perm[2]];
    if (total > bestScore) {
      bestScore = total;
      bestPerm = perm;
    }
  }

  return [bestPerm[0], bestPerm[1], bestPerm[2]];
}

function samplePointRgb(
  pixels: Uint8ClampedArray | Uint8Array,
  integral: IntegralRgb | null,
  width: number,
  height: number,
  cx: number,
  cy: number,
  halfBox: number,
  samplingMode: DotSamplingMode
): [number, number, number] {
  if (samplingMode === 'cell-average' && integral) {
    return queryRectAverage(integral, cx - halfBox, cy - halfBox, cx + halfBox, cy + halfBox);
  }
  const xi = Math.max(0, Math.min(width - 1, Math.floor(cx)));
  const yi = Math.max(0, Math.min(height - 1, Math.floor(cy)));
  const off = (yi * width + xi) * 4;
  return [pixels[off], pixels[off + 1], pixels[off + 2]];
}

/** Generate rotated halftone lattice for a single channel at `angleDeg`. */
function generateRotatedChannel(
  channelKey: ChannelKey,
  angleDeg: number,
  pixels: Uint8ClampedArray | Uint8Array,
  integral: IntegralRgb | null,
  width: number,
  height: number,
  params: DotGeometryParams,
  minRadius: number,
  maxRadius: number,
  trapPx: number,
  underbaseChokePx: number,
  minPrintableRadiusPx: number,
  seed: number,
  peakInkTracker: { value: number }
): {
  geom: DotChannelGeometry;
  subPrintable: number;
  dropped: number;
  clamped: number;
  minDiaPx: number;
} {
  const step = params.gridSpacing;
  const halfBox = step * 0.5;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cxImg = width * 0.5;
  const cyImg = height * 0.5;

  // Bounding radius covering all 4 corners of the image from its center
  const maxR = Math.hypot(cxImg, cyImg) + step;
  const jitterAmp = step * 0.4 * (Math.max(0, Math.min(100, params.jitterPercent)) / 100);

  const xs: number[] = [];
  const ys: number[] = [];
  const rs: number[] = [];

  let subPrintable = 0;
  let dropped = 0;
  let clamped = 0;
  let minDiaPx = Infinity;

  // Hoist spot-channel hex parsing & basis precomputation outside the per-dot loop
  const isSpot = params.colorModel === 'spot';
  const spotChannels: ChannelKey[] = isSpot
    ? (params.spotCount ?? 2) === 3
      ? ['s1', 's2', 's3']
      : ['s1', 's2']
    : [];
  const spotBases = isSpot
    ? precomputeSpotBases(spotChannels.map((ch) => params.inkColors?.[ch] ?? DEFAULT_INK_COLORS[ch]))
    : null;
  const spotChannelIdx = isSpot ? spotChannels.indexOf(channelKey) : -1;
  const spotScratch = isSpot ? new Array<number>(spotChannels.length) : [];

  for (let v = -maxR, iv = 0; v <= maxR; v += step, iv++) {
    for (let u = -maxR, iu = 0; u <= maxR; u += step, iu++) {
      let x = cxImg + u * cos - v * sin;
      let y = cyImg + u * sin + v * cos;

      if (jitterAmp > 0) {
        x += hashToSignedUnit(iu, iv, seed) * jitterAmp;
        y += hashToSignedUnit(iu, iv, seed + 17) * jitterAmp;
      }

      if (x < -halfBox || x > width + halfBox || y < -halfBox || y > height + halfBox) {
        continue;
      }

      const [sr, sg, sb] = samplePointRgb(pixels, integral, width, height, x, y, halfBox, params.samplingMode);
      let tone = 0;

      if (params.colorModel === 'cmyk') {
        const rawCmyk = rgbToCmyk(sr, sg, sb, params.gcrAmount);
        const cmyk =
          params.tacLimitPercent !== undefined && params.tacLimitPercent < 395
            ? applyTacLimit(rawCmyk, params.tacLimitPercent)
            : rawCmyk;
        const totalPct = (cmyk[0] + cmyk[1] + cmyk[2] + cmyk[3]) * 100;
        if (totalPct > peakInkTracker.value) peakInkTracker.value = totalPct;
        tone =
          channelKey === 'c' ? cmyk[0] : channelKey === 'm' ? cmyk[1] : channelKey === 'y' ? cmyk[2] : cmyk[3];
      } else if (isSpot && spotBases) {
        const rawSpots = rgbToSpotTonesWithBases(sr, sg, sb, spotBases, spotScratch);
        const clampedSpots =
          params.tacLimitPercent !== undefined && params.tacLimitPercent < 395
            ? applyTacLimit(rawSpots, params.tacLimitPercent)
            : rawSpots;
        let totalPct = 0;
        for (let si = 0; si < clampedSpots.length; si++) totalPct += clampedSpots[si];
        totalPct *= 100;
        if (totalPct > peakInkTracker.value) peakInkTracker.value = totalPct;
        tone = spotChannelIdx >= 0 ? clampedSpots[spotChannelIdx] : 0;
      } else {
        const rn = sr / 255;
        const gn = sg / 255;
        const bn = sb / 255;
        if (channelKey === 'w') {
          tone = Math.max(rn, gn, bn);
        } else {
          const totalPct = (rn + gn + bn) * 100;
          if (totalPct > peakInkTracker.value) peakInkTracker.value = totalPct;
          tone = channelKey === 'r' ? rn : channelKey === 'g' ? gn : bn;
        }
      }

      let r = calculateDotRadiusFromTone(
        tone,
        minRadius,
        maxRadius,
        params.gamma,
        params.halftoneCurve,
        params.dotGainPercent
      );

      if (r > 0) {
        r += channelKey === 'w' ? -underbaseChokePx : trapPx;
        if (r <= 0) r = 0;
      }

      if (r > 0 && r < minPrintableRadiusPx) {
        subPrintable++;
        if (params.minDotPolicy === 'drop') {
          r = 0;
          dropped++;
        } else if (params.minDotPolicy === 'clamp') {
          r = minPrintableRadiusPx;
          clamped++;
        }
      }

      if (r > 0 && r * 2 < minDiaPx) {
        minDiaPx = r * 2;
      }

      xs.push(x);
      ys.push(y);
      rs.push(r);
    }
  }

  return {
    geom: {
      key: channelKey,
      angleDeg,
      x: new Float32Array(xs),
      y: new Float32Array(ys),
      radius: new Float32Array(rs),
    },
    subPrintable,
    dropped,
    clamped,
    minDiaPx,
  };
}

/** Generate full multi-channel halftone geometry & mesh preflight statistics. */
export function generateDotMatrix(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: DotGeometryParams,
  precomputedIntegral?: IntegralRgb | null
): DotMatrixResult {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const gridSpacing = Math.max(
    HALFTONE_LIMITS.gridSpacingMin,
    Math.min(HALFTONE_LIMITS.gridSpacingMax, Math.round(params.gridSpacing))
  );
  const scaleFactor = Math.max(
    HALFTONE_LIMITS.scaleFactorMin,
    Math.min(HALFTONE_LIMITS.scaleFactorMax, params.scaleFactor)
  );
  const { minRadius, maxRadius } = clampRadiusParams(
    gridSpacing,
    params.minRadius,
    params.maxRadius,
    params.allowOverlap
  );

  const channelOrder = getChannelOrder(
    params.colorModel,
    params.whiteUnderbase,
    params.spotCount ?? 2
  );
  const printWidthIn = Math.max(0.5, params.printWidthIn);
  const pxPerIn = safeW > 0 ? safeW / printWidthIn : 100;
  const pxPerMm = pxPerIn / 25.4;
  const meshInfo = MESH_PRESETS[params.meshCount] ?? MESH_PRESETS[230];
  const minPrintableRadiusPx = (meshInfo.minDotMm * 0.5) * pxPerMm;
  const effectiveLpi = pxPerIn / gridSpacing;
  const trapPx = params.trapChokeMm * pxPerMm;
  const underbaseChokePx = Math.max(0, params.underbaseChokeMm) * pxPerMm;

  const emptyChannels: Partial<Record<ChannelKey, DotChannelGeometry>> = {};
  if (safeW === 0 || safeH === 0) {
    for (const ch of channelOrder) {
      emptyChannels[ch] = {
        key: ch,
        angleDeg: params.angles[ch] ?? 0,
        x: new Float32Array(0),
        y: new Float32Array(0),
        radius: new Float32Array(0),
      };
    }
    return {
      width: safeW,
      height: safeH,
      colorModel: params.colorModel,
      gridSpacing,
      dotShape: params.dotShape,
      channelOrder,
      channels: emptyChannels,
      cellCount: 0,
      activeDotCount: 0,
      preflight: {
        meshCount: params.meshCount,
        effectiveLpi,
        minPrintableDiameterMm: meshInfo.minDotMm,
        minPrintableRadiusPx,
        subPrintableCount: 0,
        droppedCount: 0,
        clampedCount: 0,
        peakInkCoveragePct: 0,
        minDotDiameterMm: 0,
      },
    };
  }

  const normalizedParams: DotGeometryParams = { ...params, gridSpacing, scaleFactor, minRadius, maxRadius };
  const needsIntegral = params.samplingMode === 'cell-average' || params.placementMode === 'subsample';
  const integral = needsIntegral
    ? precomputedIntegral &&
      precomputedIntegral.width === safeW &&
      precomputedIntegral.height === safeH
      ? precomputedIntegral
      : buildIntegralRgb(pixels, safeW, safeH)
    : null;

  const channels: Partial<Record<ChannelKey, DotChannelGeometry>> = {};
  const peakInkTracker = { value: 0 };
  let totalSubPrintable = 0;
  let totalDropped = 0;
  let totalClamped = 0;
  let activeDotCount = 0;
  let minDiaPx = Infinity;

  // FM Stochastic Atkinson error-diffusion screening (moiré-free micro-dots)
  if (params.placementMode === 'fm-stochastic') {
    const cellStep = Math.max(3, Math.round(gridSpacing * 0.55));
    const cols = Math.ceil(safeW / cellStep);
    const rows = Math.ceil(safeH / cellStep);
    const fmCap = params.allowOverlap ? maxRadius : Math.min(maxRadius, cellStep * 0.65);
    const fmBaseRadius = Math.max(0.5, Math.max(minRadius, fmCap));
    const fmJitterAmp = cellStep * (0.08 + (Math.max(0, Math.min(100, params.jitterPercent)) / 100) * 0.44);
    const safeGamma = Math.max(HALFTONE_LIMITS.gammaMin, Math.min(HALFTONE_LIMITS.gammaMax, params.gamma));
    const spotChannels: ChannelKey[] =
      (params.spotCount ?? 2) === 3 ? ['s1', 's2', 's3'] : ['s1', 's2'];
    const spotHexes = spotChannels.map((ch) => params.inkColors?.[ch] ?? DEFAULT_INK_COLORS[ch]);
    const spotBases = params.colorModel === 'spot' ? precomputeSpotBases(spotHexes) : null;
    const spotOut = new Array<number>(spotHexes.length);

    const toneGrids: Partial<Record<ChannelKey, Float32Array>> = {};
    for (const ch of channelOrder) toneGrids[ch] = new Float32Array(cols * rows);

    for (let gy = 0; gy < rows; gy++) {
      const y0 = gy * cellStep;
      const y1 = Math.min(safeH, y0 + cellStep);
      const cy = (y0 + y1) * 0.5;
      for (let gx = 0; gx < cols; gx++) {
        const x0 = gx * cellStep;
        const x1 = Math.min(safeW, x0 + cellStep);
        const cx = (x0 + x1) * 0.5;
        const [sr, sg, sb] = samplePointRgb(
          pixels,
          integral,
          safeW,
          safeH,
          cx,
          cy,
          cellStep * 0.5,
          params.samplingMode
        );
        const idx = gy * cols + gx;
        if (params.colorModel === 'cmyk') {
          const rawCmyk = rgbToCmyk(sr, sg, sb, params.gcrAmount);
          const cmyk =
            params.tacLimitPercent !== undefined && params.tacLimitPercent < 395
              ? applyTacLimit(rawCmyk, params.tacLimitPercent)
              : rawCmyk;
          const tot = (cmyk[0] + cmyk[1] + cmyk[2] + cmyk[3]) * 100;
          if (tot > peakInkTracker.value) peakInkTracker.value = tot;
          toneGrids.c![idx] = cmyk[0];
          toneGrids.m![idx] = cmyk[1];
          toneGrids.y![idx] = cmyk[2];
          toneGrids.k![idx] = cmyk[3];
        } else if (params.colorModel === 'spot' && spotBases) {
          const rawSpots = rgbToSpotTonesWithBases(sr, sg, sb, spotBases, spotOut);
          const spots =
            params.tacLimitPercent !== undefined && params.tacLimitPercent < 395
              ? applyTacLimit(rawSpots, params.tacLimitPercent)
              : rawSpots;
          const tot = spots.reduce((a, b) => a + b, 0) * 100;
          if (tot > peakInkTracker.value) peakInkTracker.value = tot;
          spotChannels.forEach((ch, ci) => {
            if (toneGrids[ch]) toneGrids[ch]![idx] = spots[ci] ?? 0;
          });
        } else {
          const rn = sr / 255;
          const gn = sg / 255;
          const bn = sb / 255;
          const tot = (rn + gn + bn) * 100;
          if (tot > peakInkTracker.value) peakInkTracker.value = tot;
          if (toneGrids.r) toneGrids.r[idx] = rn;
          if (toneGrids.g) toneGrids.g[idx] = gn;
          if (toneGrids.b) toneGrids.b[idx] = bn;
          if (toneGrids.w) toneGrids.w[idx] = Math.max(rn, gn, bn);
        }
      }
    }

    // Pre-apply gamma & dot-gain once to source tone grids BEFORE Atkinson error diffusion
    // so diffused quantization error is never repeatedly distorted.
    channelOrder.forEach((ch, chIdx) => {
      const grid = toneGrids[ch]!;
      for (let i = 0; i < grid.length; i++) {
        const t = Math.max(0, Math.min(1, grid[i]));
        const g = safeGamma === 1 ? t : Math.pow(t, safeGamma);
        grid[i] = applyDotGainCompensation(g, params.dotGainPercent);
      }

      const xs: number[] = [];
      const ys: number[] = [];
      const rs: number[] = [];
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          const oldVal = grid[idx];
          const newVal = oldVal >= 0.5 ? 1 : 0;
          const err = (oldVal - newVal) / 8; // Atkinson diffuses 6/8 of error for crisp highlights
          if (gx + 1 < cols) grid[idx + 1] += err;
          if (gx + 2 < cols) grid[idx + 2] += err;
          if (gy + 1 < rows) {
            if (gx - 1 >= 0) grid[idx + cols - 1] += err;
            grid[idx + cols] += err;
            if (gx + 1 < cols) grid[idx + cols + 1] += err;
          }
          if (gy + 2 < rows) grid[idx + cols * 2] += err;

          if (newVal === 1) {
            const jx = hashToSignedUnit(gx, gy, (chIdx + 1) * 53) * fmJitterAmp;
            const jy = hashToSignedUnit(gx, gy, (chIdx + 1) * 97) * fmJitterAmp;
            let r = Math.max(0, fmBaseRadius + (ch === 'w' ? -underbaseChokePx : trapPx));
            if (r > 0 && r < minPrintableRadiusPx) {
              totalSubPrintable++;
              if (params.minDotPolicy === 'drop') {
                r = 0;
                totalDropped++;
              } else if (params.minDotPolicy === 'clamp') {
                r = minPrintableRadiusPx;
                totalClamped++;
              }
            }
            if (r > 0) {
              xs.push(gx * cellStep + cellStep * 0.5 + jx);
              ys.push(gy * cellStep + cellStep * 0.5 + jy);
              rs.push(r);
              activeDotCount++;
              if (r * 2 < minDiaPx) minDiaPx = r * 2;
            }
          }
        }
      }
      channels[ch] = {
        key: ch,
        angleDeg: params.angles[ch] ?? 0,
        x: new Float32Array(xs),
        y: new Float32Array(ys),
        radius: new Float32Array(rs),
      };
    });

    return {
      width: safeW,
      height: safeH,
      colorModel: params.colorModel,
      gridSpacing: cellStep,
      dotShape: params.dotShape,
      channelOrder,
      channels,
      cellCount: cols * rows,
      activeDotCount,
      preflight: {
        meshCount: params.meshCount,
        effectiveLpi: pxPerIn / cellStep,
        minPrintableDiameterMm: meshInfo.minDotMm,
        minPrintableRadiusPx,
        subPrintableCount: totalSubPrintable,
        droppedCount: totalDropped,
        clampedCount: totalClamped,
        peakInkCoveragePct: Math.round(peakInkTracker.value),
        minDotDiameterMm: Number.isFinite(minDiaPx) ? minDiaPx / pxPerMm : 0,
      },
    };
  }

  // Angled halftone grid mode (works for RGB+W, CMYK, and Custom Spot!)
  if (params.placementMode === 'angled-grid' || params.colorModel === 'spot') {
    channelOrder.forEach((ch, idx) => {
      const res = generateRotatedChannel(
        ch,
        params.angles[ch] ?? 0,
        pixels,
        integral,
        safeW,
        safeH,
        normalizedParams,
        minRadius,
        maxRadius,
        trapPx,
        underbaseChokePx,
        minPrintableRadiusPx,
        (idx + 1) * 101,
        peakInkTracker
      );
      channels[ch] = res.geom;
      totalSubPrintable += res.subPrintable;
      totalDropped += res.dropped;
      totalClamped += res.clamped;
      if (res.minDiaPx < minDiaPx) minDiaPx = res.minDiaPx;
      for (let i = 0; i < res.geom.radius.length; i++) {
        if (res.geom.radius[i] > 0) activeDotCount++;
      }
    });

    const cellCount = channels[channelOrder[0]]?.radius.length ?? 0;
    return {
      width: safeW,
      height: safeH,
      colorModel: params.colorModel,
      gridSpacing,
      dotShape: params.dotShape,
      channelOrder,
      channels,
      cellCount,
      activeDotCount,
      preflight: {
        meshCount: params.meshCount,
        effectiveLpi,
        minPrintableDiameterMm: meshInfo.minDotMm,
        minPrintableRadiusPx,
        subPrintableCount: totalSubPrintable,
        droppedCount: totalDropped,
        clampedCount: totalClamped,
        peakInkCoveragePct: Math.round(peakInkTracker.value),
        minDotDiameterMm: Number.isFinite(minDiaPx) ? minDiaPx / pxPerMm : 0,
      },
    };
  }

  // Axis-aligned Triangle / Sub-sample lattice
  const cols = Math.ceil(safeW / gridSpacing);
  const rows = Math.ceil(safeH / gridSpacing);
  const cellCount = cols * rows;
  const jitterAmp = gridSpacing * 0.4 * (Math.max(0, Math.min(100, params.jitterPercent)) / 100);

  for (const ch of channelOrder) {
    channels[ch] = {
      key: ch,
      angleDeg: params.angles[ch] ?? 0,
      x: new Float32Array(cellCount),
      y: new Float32Array(cellCount),
      radius: new Float32Array(cellCount),
    };
  }

  const applyPolicyAndTrack = (ch: ChannelKey, rawR: number): number => {
    let r = rawR;
    if (r > 0) {
      r += ch === 'w' ? -underbaseChokePx : trapPx;
      if (r <= 0) r = 0;
    }
    if (r > 0 && r < minPrintableRadiusPx) {
      totalSubPrintable++;
      if (params.minDotPolicy === 'drop') {
        r = 0;
        totalDropped++;
      } else if (params.minDotPolicy === 'clamp') {
        r = minPrintableRadiusPx;
        totalClamped++;
      }
    }
    if (r > 0) {
      activeDotCount++;
      if (r * 2 < minDiaPx) minDiaPx = r * 2;
    }
    return r;
  };

  let cellIdx = 0;
  for (let y0 = 0, iy = 0; y0 < safeH; y0 += gridSpacing, iy++) {
    const y1 = Math.min(y0 + gridSpacing, safeH);
    const cy = (y0 + y1) * 0.5;
    const cyInt = Math.min(safeH - 1, Math.floor(cy));

    for (let x0 = 0, ix = 0; x0 < safeW; x0 += gridSpacing, ix++) {
      const x1 = Math.min(x0 + gridSpacing, safeW);
      const cx = (x0 + x1) * 0.5;

      let sampleR: number;
      let sampleG: number;
      let sampleB: number;
      if (params.samplingMode === 'cell-average' && integral) {
        [sampleR, sampleG, sampleB] = queryRectAverage(integral, x0, y0, x1, y1);
      } else {
        const cxInt = Math.min(safeW - 1, Math.floor(cx));
        const pxOff = (cyInt * safeW + cxInt) * 4;
        sampleR = pixels[pxOff];
        sampleG = pixels[pxOff + 1];
        sampleB = pixels[pxOff + 2];
      }

      // Compute anchor coordinates (4 corners / quadrant centers)
      let anchors: Array<[number, number]>;
      if (params.placementMode === 'subsample' && integral) {
        const xm = (x0 + x1) * 0.5;
        const ym = (y0 + y1) * 0.5;
        const qCenters: ReadonlyArray<readonly [number, number]> = [
          [(x0 + xm) * 0.5, (y0 + ym) * 0.5],
          [(xm + x1) * 0.5, (y0 + ym) * 0.5],
          [(x0 + xm) * 0.5, (ym + y1) * 0.5],
          [(xm + x1) * 0.5, (ym + y1) * 0.5],
        ];
        const qAvgs: [
          [number, number, number],
          [number, number, number],
          [number, number, number],
          [number, number, number],
        ] = [
          queryRectAverage(integral, x0, y0, xm, ym),
          queryRectAverage(integral, xm, y0, x1, ym),
          queryRectAverage(integral, x0, ym, xm, y1),
          queryRectAverage(integral, xm, ym, x1, y1),
        ];
        const [q0, q1, q2] = assignOptimalQuadrants(qAvgs);
        const q3 = [0, 1, 2, 3].find((q) => q !== q0 && q !== q1 && q !== q2) ?? 3;
        anchors = [q0, q1, q2, q3].map((q) => [
          cx + scaleFactor * (qCenters[q][0] - cx),
          cy + scaleFactor * (qCenters[q][1] - cy),
        ]);
      } else {
        // Triangle anchors: tl, tr, bl, br (4th used for K in CMYK mode)
        anchors = [
          [cx + scaleFactor * (x0 - cx), cy + scaleFactor * (y0 - cy)],
          [cx + scaleFactor * (x1 - cx), cy + scaleFactor * (y0 - cy)],
          [cx + scaleFactor * (x0 - cx), cy + scaleFactor * (y1 - cy)],
          [cx + scaleFactor * (x1 - cx), cy + scaleFactor * (y1 - cy)],
        ];
      }

      if (params.colorModel === 'cmyk') {
        const rawCmyk = rgbToCmyk(sampleR, sampleG, sampleB, params.gcrAmount);
        const cmyk =
          params.tacLimitPercent !== undefined && params.tacLimitPercent < 395
            ? applyTacLimit(rawCmyk, params.tacLimitPercent)
            : rawCmyk;
        const totalPct = (cmyk[0] + cmyk[1] + cmyk[2] + cmyk[3]) * 100;
        if (totalPct > peakInkTracker.value) peakInkTracker.value = totalPct;

        const map: Array<[ChannelKey, number, number]> = [
          ['c', cmyk[0], 0],
          ['m', cmyk[1], 1],
          ['y', cmyk[2], 2],
          ['k', cmyk[3], 3],
        ];
        for (const [ch, tone, anchorIdx] of map) {
          const g = channels[ch]!;
          const jx = jitterAmp > 0 ? hashToSignedUnit(ix, iy, anchorIdx * 37 + 11) * jitterAmp : 0;
          const jy = jitterAmp > 0 ? hashToSignedUnit(ix, iy, anchorIdx * 37 + 23) * jitterAmp : 0;
          g.x[cellIdx] = anchors[anchorIdx][0] + jx;
          g.y[cellIdx] = anchors[anchorIdx][1] + jy;
          const rawR = calculateDotRadiusFromTone(
            tone,
            minRadius,
            maxRadius,
            params.gamma,
            params.halftoneCurve,
            params.dotGainPercent
          );
          g.radius[cellIdx] = applyPolicyAndTrack(ch, rawR);
        }
      } else {
        const rn = sampleR / 255;
        const gn = sampleG / 255;
        const bn = sampleB / 255;
        const totalPct = (rn + gn + bn) * 100;
        if (totalPct > peakInkTracker.value) peakInkTracker.value = totalPct;

        const rgbMap: Array<[ChannelKey, number, number]> = [
          ['r', rn, 0],
          ['g', gn, 1],
          ['b', bn, 2],
        ];
        let maxDotR = 0;
        for (const [ch, tone, anchorIdx] of rgbMap) {
          const g = channels[ch]!;
          const jx = jitterAmp > 0 ? hashToSignedUnit(ix, iy, anchorIdx * 41 + 5) * jitterAmp : 0;
          const jy = jitterAmp > 0 ? hashToSignedUnit(ix, iy, anchorIdx * 41 + 19) * jitterAmp : 0;
          g.x[cellIdx] = anchors[anchorIdx][0] + jx;
          g.y[cellIdx] = anchors[anchorIdx][1] + jy;
          const rawR = calculateDotRadiusFromTone(
            tone,
            minRadius,
            maxRadius,
            params.gamma,
            params.halftoneCurve,
            params.dotGainPercent
          );
          const finalR = applyPolicyAndTrack(ch, rawR);
          g.radius[cellIdx] = finalR;
          if (finalR > maxDotR) maxDotR = finalR;
        }

        if (params.whiteUnderbase && channels.w) {
          const gw = channels.w;
          gw.x[cellIdx] = cx;
          gw.y[cellIdx] = cy;
          const baseRaw = calculateDotRadiusFromTone(
            Math.max(rn, gn, bn),
            minRadius,
            maxRadius,
            params.gamma,
            params.halftoneCurve,
            params.dotGainPercent
          );
          gw.radius[cellIdx] = applyPolicyAndTrack('w', baseRaw);
        }
      }

      cellIdx++;
    }
  }

  return {
    width: safeW,
    height: safeH,
    colorModel: params.colorModel,
    gridSpacing,
    dotShape: params.dotShape,
    channelOrder,
    channels,
    cellCount,
    activeDotCount,
    preflight: {
      meshCount: params.meshCount,
      effectiveLpi,
      minPrintableDiameterMm: meshInfo.minDotMm,
      minPrintableRadiusPx,
      subPrintableCount: totalSubPrintable,
      droppedCount: totalDropped,
      clampedCount: totalClamped,
      peakInkCoveragePct: Math.round(peakInkTracker.value),
      minDotDiameterMm: Number.isFinite(minDiaPx) ? minDiaPx / pxPerMm : 0,
    },
  };
}

/**
 * Compute physical print layout, optional transparency sheet centering
 * (Letter / Tabloid / Super B), registration crosshairs, and exposure wedge rect.
 */
export function computePrintLayout(spec: PrintLayoutSpec): PrintLayout {
  const safeSrcW = Math.max(1, spec.srcWidth);
  const safeSrcH = Math.max(1, spec.srcHeight);
  const safeDpi = Math.max(36, Math.round(spec.dpi));
  const safePhysW = Math.max(0.5, spec.physicalWidth);

  const unitFactor = spec.unit === 'mm' ? 1 / 25.4 : 1;
  const physicalWidthIn = safePhysW * unitFactor;
  const physicalHeightIn = physicalWidthIn * (safeSrcH / safeSrcW);

  const artWidthPx = Math.max(1, Math.round(physicalWidthIn * safeDpi));
  const artHeightPx = Math.max(1, Math.round(physicalHeightIn * safeDpi));
  const scale = artWidthPx / safeSrcW;

  const minMarginIn = spec.registrationMarks ? Math.max(0.2, spec.marginValue * unitFactor) : 0;
  const marginPx = spec.registrationMarks ? Math.max(30, Math.round(minMarginIn * safeDpi)) : 0;

  const neededW = artWidthPx + marginPx * 2;
  const neededH = artHeightPx + marginPx * 2;

  const sheet = SHEET_PRESETS[spec.sheetPreset] ?? SHEET_PRESETS.custom;
  let canvasWidthPx = neededW;
  let canvasHeightPx = neededH;
  let fitsOnSheet = true;

  if (sheet.widthIn !== null && sheet.heightIn !== null) {
    // Auto-orient sheet (portrait vs landscape) to best match the artwork
    const artLandscape = artWidthPx > artHeightPx;
    const sheetWIn = artLandscape ? Math.max(sheet.widthIn, sheet.heightIn) : Math.min(sheet.widthIn, sheet.heightIn);
    const sheetHIn = artLandscape ? Math.min(sheet.widthIn, sheet.heightIn) : Math.max(sheet.widthIn, sheet.heightIn);
    const sheetWPx = Math.round(sheetWIn * safeDpi);
    const sheetHPx = Math.round(sheetHIn * safeDpi);
    fitsOnSheet = neededW <= sheetWPx && neededH <= sheetHPx;
    canvasWidthPx = Math.max(sheetWPx, neededW);
    canvasHeightPx = Math.max(sheetHPx, neededH);
  }

  const offsetX = Math.round((canvasWidthPx - artWidthPx) * 0.5);
  const offsetY = Math.round((canvasHeightPx - artHeightPx) * 0.5);

  const strokeWidthPx = Math.max(1, safeDpi / 144);
  const markRadiusPx = Math.max(6, Math.min((marginPx || 40) * 0.24, safeDpi * 0.1));
  const fontSizePx = Math.max(9, Math.min((marginPx || 36) * 0.24, safeDpi * 0.08));

  const marks: RegistrationMarkPoint[] = [];
  if (spec.registrationMarks) {
    const cornerOff = Math.max(markRadiusPx * 2.0, marginPx * 0.48);
    marks.push(
      { x: offsetX - cornerOff, y: offsetY - cornerOff, kind: 'corner' },
      { x: offsetX + artWidthPx + cornerOff, y: offsetY - cornerOff, kind: 'corner' },
      { x: offsetX - cornerOff, y: offsetY + artHeightPx + cornerOff, kind: 'corner' },
      { x: offsetX + artWidthPx + cornerOff, y: offsetY + artHeightPx + cornerOff, kind: 'corner' }
    );
    marks.push(
      { x: offsetX + artWidthPx * 0.5, y: offsetY - cornerOff, kind: 'edge' },
      { x: offsetX + artWidthPx * 0.5, y: offsetY + artHeightPx + cornerOff, kind: 'edge' },
      { x: offsetX - cornerOff, y: offsetY + artHeightPx * 0.5, kind: 'edge' },
      { x: offsetX + artWidthPx + cornerOff, y: offsetY + artHeightPx * 0.5, kind: 'edge' }
    );
  }

  const wedgeRect =
    spec.registrationMarks && spec.exposureStepWedge
      ? {
          x: offsetX,
          y: Math.max(4, Math.round(offsetY - marginPx * 0.72)),
          width: Math.min(Math.round(artWidthPx * 0.42), Math.round(safeDpi * 2.5)),
          height: Math.max(8, Math.round(Math.min(marginPx * 0.24, safeDpi * 0.12))),
        }
      : null;

  const totalWidthIn = canvasWidthPx / safeDpi;
  const totalHeightIn = canvasHeightPx / safeDpi;
  const toUnit = spec.unit === 'mm' ? 25.4 : 1;

  return {
    unit: spec.unit,
    dpi: safeDpi,
    sheetPreset: spec.sheetPreset,
    physicalWidthIn,
    physicalHeightIn,
    totalWidthIn,
    totalHeightIn,
    totalWidthUnit: totalWidthIn * toUnit,
    totalHeightUnit: totalHeightIn * toUnit,
    artWidthPx,
    artHeightPx,
    canvasWidthPx,
    canvasHeightPx,
    marginPx,
    offsetX,
    offsetY,
    scale,
    strokeWidthPx,
    markRadiusPx,
    fontSizePx,
    registrationMarks: spec.registrationMarks,
    mirrorForExposure: spec.mirrorForExposure,
    staggeredLabels: spec.staggeredLabels,
    exposureStepWedge: spec.exposureStepWedge,
    fitsOnSheet,
    marks,
    footerY: Math.min(
      canvasHeightPx - Math.max(fontSizePx * 0.5, 6),
      offsetY + artHeightPx + Math.max(fontSizePx * 1.4, marginPx * 0.88)
    ),
    wedgeRect,
  };
}

function buildPlateFooterText(layout: PrintLayout, label: string): string {
  const toUnit = layout.unit === 'mm' ? 25.4 : 1;
  const artW = (layout.physicalWidthIn * toUnit).toFixed(layout.unit === 'mm' ? 1 : 2);
  const artH = (layout.physicalHeightIn * toUnit).toFixed(layout.unit === 'mm' ? 1 : 2);
  const mirrorTag = layout.mirrorForExposure ? ' · MIRRORED' : '';
  return `${label} · ${artW}×${artH}${layout.unit} · ${layout.dpi}DPI${mirrorTag}`;
}

export function drawChannelDots(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  geom: DotChannelGeometry,
  color: string,
  dotShape: DotShape,
  scale = 1,
  offsetX = 0,
  offsetY = 0
): void {
  const { x, y, radius, angleDeg } = geom;
  const angleRad = (angleDeg * Math.PI) / 180;
  const TWO_PI = Math.PI * 2;
  const BATCH_LIMIT = 2000;
  ctx.fillStyle = color;

  if (dotShape === 'circle') {
    let count = 0;
    ctx.beginPath();
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const cx = x[i] * scale + offsetX;
      const cy = y[i] * scale + offsetY;
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, TWO_PI);
      if (++count >= BATCH_LIMIT) {
        ctx.fill();
        ctx.beginPath();
        count = 0;
      }
    }
    if (count > 0) ctx.fill();
  } else if (dotShape === 'ellipse') {
    let count = 0;
    ctx.beginPath();
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const cx = x[i] * scale + offsetX;
      const cy = y[i] * scale + offsetY;
      const rx = r * ELLIPSE_MAJOR_RATIO;
      const ry = r * ELLIPSE_MINOR_RATIO;
      ctx.moveTo(cx + rx * Math.cos(angleRad), cy + rx * Math.sin(angleRad));
      ctx.ellipse(cx, cy, rx, ry, angleRad, 0, TWO_PI);
      if (++count >= BATCH_LIMIT) {
        ctx.fill();
        ctx.beginPath();
        count = 0;
      }
    }
    if (count > 0) ctx.fill();
  } else if (dotShape === 'diamond') {
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    let count = 0;
    ctx.beginPath();
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale * 1.25;
      if (r <= 0) continue;
      const cx = x[i] * scale + offsetX;
      const cy = y[i] * scale + offsetY;
      const rCos = r * cos;
      const rSin = r * sin;
      ctx.moveTo(cx + rCos, cy + rSin);
      ctx.lineTo(cx - rSin, cy + rCos);
      ctx.lineTo(cx - rCos, cy - rSin);
      ctx.lineTo(cx + rSin, cy - rCos);
      ctx.closePath();
      if (++count >= BATCH_LIMIT) {
        ctx.fill();
        ctx.beginPath();
        count = 0;
      }
    }
    if (count > 0) ctx.fill();
  } else if (dotShape === 'line' || dotShape === 'crosshatch') {
    // Draw pre-rotated bar polygons in batched paths (eliminates per-dot save/translate/rotate/restore)
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    const isCross = dotShape === 'crosshatch';
    let count = 0;
    ctx.beginPath();
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const cx = x[i] * scale + offsetX;
      const cy = y[i] * scale + offsetY;
      const hl = Math.max(r * 2.4, 2 * scale) * 0.5;
      const ht = Math.max(0.8, r * 1.15) * 0.5;

      const ux = cos * hl;
      const uy = sin * hl;
      const vx = -sin * ht;
      const vy = cos * ht;
      ctx.moveTo(cx - ux - vx, cy - uy - vy);
      ctx.lineTo(cx + ux - vx, cy + uy - vy);
      ctx.lineTo(cx + ux + vx, cy + uy + vy);
      ctx.lineTo(cx - ux + vx, cy - uy + vy);
      ctx.closePath();

      if (isCross) {
        const ux2 = cos * ht;
        const uy2 = sin * ht;
        const vx2 = -sin * hl;
        const vy2 = cos * hl;
        ctx.moveTo(cx - ux2 - vx2, cy - uy2 - vy2);
        ctx.lineTo(cx + ux2 - vx2, cy + uy2 - vy2);
        ctx.lineTo(cx + ux2 + vx2, cy + uy2 + vy2);
        ctx.lineTo(cx - ux2 + vx2, cy - uy2 + vy2);
        ctx.closePath();
      }

      if (++count >= BATCH_LIMIT) {
        ctx.fill();
        ctx.beginPath();
        count = 0;
      }
    }
    if (count > 0) ctx.fill();
  } else {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const size = r * 2;
      ctx.fillRect(x[i] * scale + offsetX - r, y[i] * scale + offsetY - r, size, size);
    }
  }
}

function drawMarksAndWedge(
  ctx: CanvasRenderingContext2D,
  layout: PrintLayout,
  inkColor: string,
  bgColor: string,
  channelLabel: string,
  plateIndex = 0,
  plateCount = 1
): void {
  if (!layout.registrationMarks) return;

  const r = layout.markRadiusPx;
  const arm = r * 1.65;
  ctx.save();
  ctx.strokeStyle = inkColor;
  ctx.fillStyle = inkColor;
  ctx.lineWidth = layout.strokeWidthPx;

  // Crop / artwork trim border
  ctx.strokeRect(
    layout.offsetX - layout.strokeWidthPx * 0.5,
    layout.offsetY - layout.strokeWidthPx * 0.5,
    layout.artWidthPx + layout.strokeWidthPx,
    layout.artHeightPx + layout.strokeWidthPx
  );

  // Corner & edge bullseye crosshairs (identical absolute coords on all plates)
  for (const mark of layout.marks) {
    ctx.beginPath();
    ctx.arc(mark.x, mark.y, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(mark.x - arm, mark.y);
    ctx.lineTo(mark.x + arm, mark.y);
    ctx.moveTo(mark.x, mark.y - arm);
    ctx.lineTo(mark.x, mark.y + arm);
    ctx.stroke();
  }

  // 10% -> 100% exposure step wedge bar in top margin
  if (layout.wedgeRect) {
    const { x, y, width, height } = layout.wedgeRect;
    const steps = 10;
    const stepW = width / steps;
    ctx.strokeRect(x, y, width, height);
    for (let s = 0; s < steps; s++) {
      const cov = (s + 1) / steps;
      ctx.save();
      ctx.globalAlpha = cov;
      ctx.fillStyle = inkColor;
      ctx.fillRect(x + s * stepW, y, stepW, height);
      ctx.restore();
    }
    ctx.fillStyle = inkColor;
    ctx.font = `600 ${Math.max(7, Math.round(layout.fontSizePx * 0.72))}px "IBM Plex Mono", ui-monospace, monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('10–100%', x + width + Math.max(4, layout.strokeWidthPx * 4), y + height * 0.5);
  }

  // Staggered plate label so stacked transparent films remain readable on a light table
  const fullLabel = buildPlateFooterText(layout, channelLabel);
  const slotW = layout.staggeredLabels && plateCount > 1 ? layout.artWidthPx / plateCount : 0;
  const labelX = layout.offsetX + plateIndex * slotW;
  const labelText =
    layout.staggeredLabels && plateCount > 1 ? channelLabel : fullLabel;

  ctx.font = `700 ${layout.fontSizePx.toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`;
  const metrics = ctx.measureText(labelText);
  const pad = Math.max(2, layout.fontSizePx * 0.2);

  // Subtle knockout halo behind label so it stays crisp
  ctx.fillStyle = bgColor;
  ctx.fillRect(labelX - pad, layout.footerY - layout.fontSizePx, metrics.width + pad * 2, layout.fontSizePx * 1.25);

  ctx.fillStyle = inkColor;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText(labelText, labelX, layout.footerY);

  // Always place shared specs right-aligned on bottom margin when using staggered short labels
  if (layout.staggeredLabels && plateCount > 1) {
    ctx.font = `500 ${Math.max(8, layout.fontSizePx * 0.8).toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`;
    ctx.textAlign = 'right';
    ctx.fillText(
      buildPlateFooterText(layout, ''),
      layout.offsetX + layout.artWidthPx,
      layout.footerY
    );
  }

  ctx.restore();
}

function getPoolCanvas(
  key: ChannelKey,
  width: number,
  height: number,
  pool?: Partial<Record<ChannelKey, HTMLCanvasElement>>
): HTMLCanvasElement {
  let c = pool?.[key];
  if (!c) {
    c = document.createElement('canvas');
    if (pool) pool[key] = c;
  }
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx?.clearRect(0, 0, width, height);
  return c;
}

/**
 * Composite active channels over substrate using the selected blend model:
 * - 'spectral-km': physically realistic 16-band Kubelka-Munk / Beer-Lambert ink optics
 * - 'multiply'   : subtractive RGB multiply
 * - 'source-over': painter's order (legacy `main.py` behavior)
 * - 'additive'   : digital light mixing (`lighter`)
 */
export function renderCompositeToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  options: CompositeRenderOptions
): void {
  const layout = options.layout;
  const targetW = layout ? layout.canvasWidthPx : result.width;
  const targetH = layout ? layout.canvasHeightPx : result.height;
  const scale = layout ? layout.scale : 1;
  const offsetX = layout ? layout.offsetX : 0;
  const offsetY = layout ? layout.offsetY : 0;

  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const drawContent = (targetCtx: CanvasRenderingContext2D) => {
    targetCtx.save();
    if (layout?.mirrorForExposure) {
      targetCtx.translate(targetW, 0);
      targetCtx.scale(-1, 1);
    }

    if (options.blendMode === 'spectral-km') {
      // Render pure grayscale coverage alpha per channel, then run exact 16-band spectral KM
      const alphaMasks: Uint8Array[] = [];
      const inkSpecs: SpectralInkSpec[] = [];
      const optics: InkOpticsMode =
        result.colorModel === 'cmyk' || result.colorModel === 'spot' ? 'transparent' : 'opaque-km';
      const thickness = options.alphaEnabled
        ? options.inkThickness * (options.opacityPercent / 100)
        : options.inkThickness;

      for (const ch of result.channelOrder) {
        const geom = result.channels[ch];
        if (!geom) continue;
        const layerCanvas = getPoolCanvas(ch, targetW, targetH, options.layerPool);
        const lctx = layerCanvas.getContext('2d', { willReadFrequently: true });
        if (!lctx) continue;
        drawChannelDots(lctx, geom, '#000000', result.dotShape, scale, offsetX, offsetY);

        const data = lctx.getImageData(0, 0, targetW, targetH).data;
        const mask = new Uint8Array(targetW * targetH);
        for (let p = 0, i = 3; p < mask.length; p++, i += 4) {
          mask[p] = data[i];
        }
        alphaMasks.push(mask);
        inkSpecs.push({
          hex: options.inkColors[ch] ?? DEFAULT_INK_COLORS[ch],
          opacity: ch === 'w' ? Math.max(1.5, thickness * 1.6) : thickness,
          optics: ch === 'w' ? 'opaque-km' : optics,
        });
      }

      const rgba = compositeSpectralLayersToRgba(
        options.substrateHex,
        inkSpecs,
        alphaMasks,
        targetW * targetH
      );
      targetCtx.putImageData(createZeroCopyImageData(rgba, targetW, targetH), 0, 0);
    } else {
      targetCtx.globalCompositeOperation = 'source-over';
      targetCtx.globalAlpha = 1;
      targetCtx.fillStyle = options.blendMode === 'additive' ? '#000000' : options.substrateHex;
      targetCtx.fillRect(0, 0, targetW, targetH);

      const alpha = options.alphaEnabled
        ? Math.max(0, Math.min(1, options.opacityPercent / 100))
        : 1;
      const op: GlobalCompositeOperation =
        options.blendMode === 'additive'
          ? 'lighter'
          : options.blendMode === 'multiply'
          ? 'multiply'
          : 'source-over';

      for (const ch of result.channelOrder) {
        const geom = result.channels[ch];
        if (!geom) continue;
        const layerCanvas = getPoolCanvas(ch, targetW, targetH, options.layerPool);
        const lctx = layerCanvas.getContext('2d');
        if (!lctx) continue;
        drawChannelDots(
          lctx,
          geom,
          options.inkColors[ch] ?? DEFAULT_INK_COLORS[ch],
          result.dotShape,
          scale,
          offsetX,
          offsetY
        );
        targetCtx.globalAlpha = alpha;
        targetCtx.globalCompositeOperation = op;
        targetCtx.drawImage(layerCanvas, 0, 0);
      }
      targetCtx.globalAlpha = 1;
      targetCtx.globalCompositeOperation = 'source-over';
    }

    targetCtx.restore();
  };

  drawContent(ctx);

  // Registration marks stay right-reading outside the artwork trim
  if (layout?.registrationMarks) {
    const isDarkSub = options.blendMode === 'additive' || options.substrateHex.toLowerCase() < '#808080';
    drawMarksAndWedge(
      ctx,
      layout,
      isDarkSub ? '#e5e7eb' : '#1c1b1a',
      isDarkSub ? '#000000' : options.substrateHex,
      result.colorModel === 'cmyk' ? 'CMYK COMPOSITE' : 'RGB COMPOSITE',
      0,
      1
    );
  }
}

/** Render a single channel preview over dark or light substrate depending on ink brightness. */
export function renderSingleChannelToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  channel: ChannelKey,
  inkColor: string,
  substrateHex: string
): void {
  const geom = result.channels[channel];
  if (canvas.width !== result.width) canvas.width = result.width;
  if (canvas.height !== result.height) canvas.height = result.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const bg =
    channel === 'w'
      ? '#141413'
      : result.colorModel === 'cmyk' || result.colorModel === 'spot'
      ? substrateHex
      : '#000000';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, result.width, result.height);
  if (geom) {
    drawChannelDots(ctx, geom, inkColor, result.dotShape);
  }
}

/** Render a press-ready screen-printing plate directly from pure channel geometry. */
export function renderPlateToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  channel: ChannelKey,
  options: PlateRenderOptions
): void {
  const layout = options.layout;
  const targetW = layout ? layout.canvasWidthPx : result.width;
  const targetH = layout ? layout.canvasHeightPx : result.height;
  const scale = layout ? layout.scale : 1;
  const offsetX = layout ? layout.offsetX : 0;
  const offsetY = layout ? layout.offsetY : 0;

  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const isPositive = options.polarity === 'positive';
  const bg = isPositive ? '#ffffff' : '#000000';
  const fg = isPositive ? '#000000' : '#ffffff';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, targetW, targetH);

  const geom = result.channels[channel];
  if (geom) {
    ctx.save();
    if (layout?.mirrorForExposure) {
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
    }
    drawChannelDots(ctx, geom, fg, result.dotShape, scale, offsetX, offsetY);
    ctx.restore();
  }

  if (layout?.registrationMarks) {
    drawMarksAndWedge(
      ctx,
      layout,
      fg,
      bg,
      options.channelLabel ?? `${CHANNEL_META[channel].plateName} (${geom?.angleDeg ?? 0}°)`,
      options.plateIndex ?? 0,
      options.plateCount ?? result.channelOrder.length
    );
  }
}

/** Render a side-by-side contact sheet preview of all active plates. */
export function renderPlatesContactSheetToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  polarity: PlatePolarity
): void {
  const count = result.channelOrder.length;
  const cols = count === 4 ? 2 : count;
  const rows = Math.ceil(count / cols);
  const gap = Math.max(12, Math.round(result.width * 0.03));
  const headerH = Math.max(24, Math.round(result.height * 0.07));
  const pad = gap;
  const sheetW = result.width * cols + gap * (cols - 1) + pad * 2;
  const sheetH = (result.height + headerH) * rows + gap * (rows - 1) + pad * 2;

  if (canvas.width !== sheetW) canvas.width = sheetW;
  if (canvas.height !== sheetH) canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const isPositive = polarity === 'positive';
  const outerBg = isPositive ? '#eceae4' : '#1b1a18';
  const plateBg = isPositive ? '#ffffff' : '#000000';
  const fg = isPositive ? '#000000' : '#ffffff';
  const labelColor = isPositive ? '#1c1b1a' : '#e6e4dd';

  ctx.fillStyle = outerBg;
  ctx.fillRect(0, 0, sheetW, sheetH);

  const fontSize = Math.max(14, Math.round(headerH * 0.5));
  ctx.font = `700 ${fontSize}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  result.channelOrder.forEach((ch, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = pad + col * (result.width + gap);
    const oy = pad + row * (result.height + headerH + gap) + headerH;
    const geom = result.channels[ch];

    ctx.fillStyle = labelColor;
    ctx.fillText(
      `${CHANNEL_META[ch].plateName} (${geom?.angleDeg ?? 0}°)`,
      ox,
      oy - headerH * 0.55
    );

    ctx.fillStyle = plateBg;
    ctx.fillRect(ox, oy, result.width, result.height);
    ctx.strokeStyle = isPositive ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = Math.max(1, result.width / 400);
    ctx.strokeRect(ox, oy, result.width, result.height);

    if (geom) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, result.width, result.height);
      ctx.clip();
      drawChannelDots(ctx, geom, fg, result.dotShape, 1, ox, oy);
      ctx.restore();
    }
  });
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function serializeDotElements(
  geom: DotChannelGeometry,
  dotShape: DotShape,
  scale: number,
  offsetX: number,
  offsetY: number
): string {
  const { x, y, radius, angleDeg } = geom;
  const parts: string[] = [];

  if (dotShape === 'circle') {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      parts.push(
        `<circle cx="${fmt(x[i] * scale + offsetX)}" cy="${fmt(y[i] * scale + offsetY)}" r="${fmt(r)}"/>`
      );
    }
  } else if (dotShape === 'ellipse') {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const cx = fmt(x[i] * scale + offsetX);
      const cy = fmt(y[i] * scale + offsetY);
      const rx = fmt(r * ELLIPSE_MAJOR_RATIO);
      const ry = fmt(r * ELLIPSE_MINOR_RATIO);
      const rot = angleDeg !== 0 ? ` transform="rotate(${fmt(angleDeg)} ${cx} ${cy})"` : '';
      parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${rot}/>`);
    }
  } else if (dotShape === 'diamond') {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale * 1.25;
      if (r <= 0) continue;
      const cx = x[i] * scale + offsetX;
      const cy = y[i] * scale + offsetY;
      parts.push(
        `<polygon points="${fmt(cx + r * cos)},${fmt(cy + r * sin)} ${fmt(cx - r * sin)},${fmt(
          cy + r * cos
        )} ${fmt(cx - r * cos)},${fmt(cy - r * sin)} ${fmt(cx + r * sin)},${fmt(cy - r * cos)}"/>`
      );
    }
  } else if (dotShape === 'line' || dotShape === 'crosshatch') {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const cx = x[i] * scale + offsetX;
      const cy = y[i] * scale + offsetY;
      const len = Math.max(r * 2.4, 2 * scale);
      const thick = Math.max(0.8, r * 1.15);
      const rot = angleDeg !== 0 ? ` transform="rotate(${fmt(angleDeg)} ${fmt(cx)} ${fmt(cy)})"` : '';
      parts.push(
        `<rect x="${fmt(cx - len * 0.5)}" y="${fmt(cy - thick * 0.5)}" width="${fmt(
          len
        )}" height="${fmt(thick)}"${rot}/>`
      );
      if (dotShape === 'crosshatch') {
        parts.push(
          `<rect x="${fmt(cx - thick * 0.5)}" y="${fmt(cy - len * 0.5)}" width="${fmt(
            thick
          )}" height="${fmt(len)}"${rot}/>`
        );
      }
    }
  } else {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const size = r * 2;
      parts.push(
        `<rect x="${fmt(x[i] * scale + offsetX - r)}" y="${fmt(y[i] * scale + offsetY - r)}" width="${fmt(size)}" height="${fmt(size)}"/>`
      );
    }
  }

  return parts.join('');
}

function serializeMarksAndWedgeSvg(
  layout: PrintLayout,
  strokeColor: string,
  bgColor: string,
  channelLabel: string,
  plateIndex = 0,
  plateCount = 1
): string {
  if (!layout.registrationMarks) return '';
  const r = layout.markRadiusPx;
  const arm = r * 1.65;
  const sw = fmt(layout.strokeWidthPx);
  const parts: string[] = [
    `<g id="registration-marks" fill="none" stroke="${strokeColor}" stroke-width="${sw}">`,
    `<rect x="${fmt(layout.offsetX)}" y="${fmt(layout.offsetY)}" width="${fmt(layout.artWidthPx)}" height="${fmt(layout.artHeightPx)}"/>`,
  ];

  for (const mark of layout.marks) {
    parts.push(
      `<circle cx="${fmt(mark.x)}" cy="${fmt(mark.y)}" r="${fmt(r)}"/>`,
      `<line x1="${fmt(mark.x - arm)}" y1="${fmt(mark.y)}" x2="${fmt(mark.x + arm)}" y2="${fmt(mark.y)}"/>`,
      `<line x1="${fmt(mark.x)}" y1="${fmt(mark.y - arm)}" x2="${fmt(mark.x)}" y2="${fmt(mark.y + arm)}"/>`
    );
  }
  parts.push('</g>');

  if (layout.wedgeRect) {
    const { x, y, width, height } = layout.wedgeRect;
    const steps = 10;
    const stepW = width / steps;
    parts.push(`<g id="exposure-step-wedge">`);
    parts.push(`<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(height)}" fill="none" stroke="${strokeColor}" stroke-width="${sw}"/>`);
    for (let s = 0; s < steps; s++) {
      parts.push(
        `<rect x="${fmt(x + s * stepW)}" y="${fmt(y)}" width="${fmt(stepW)}" height="${fmt(height)}" fill="${strokeColor}" opacity="${fmt((s + 1) / steps)}"/>`
      );
    }
    parts.push(
      `<text x="${fmt(x + width + Math.max(4, layout.strokeWidthPx * 4))}" y="${fmt(y + height * 0.72)}" fill="${strokeColor}" font-family="IBM Plex Mono, ui-monospace, monospace" font-weight="600" font-size="${fmt(Math.max(7, layout.fontSizePx * 0.72))}">10–100%</text>`
    );
    parts.push('</g>');
  }

  const slotW = layout.staggeredLabels && plateCount > 1 ? layout.artWidthPx / plateCount : 0;
  const labelX = layout.offsetX + plateIndex * slotW;
  const labelText = escapeXml(
    layout.staggeredLabels && plateCount > 1 ? channelLabel : buildPlateFooterText(layout, channelLabel)
  );
  parts.push(
    `<g id="plate-label">`,
    `<text x="${fmt(labelX)}" y="${fmt(layout.footerY)}" fill="${strokeColor}" stroke="${bgColor}" stroke-width="${fmt(layout.strokeWidthPx * 2)}" paint-order="stroke fill" font-family="IBM Plex Mono, ui-monospace, monospace" font-weight="700" font-size="${fmt(layout.fontSizePx)}">${labelText}</text>`
  );

  if (layout.staggeredLabels && plateCount > 1) {
    parts.push(
      `<text x="${fmt(layout.offsetX + layout.artWidthPx)}" y="${fmt(layout.footerY)}" text-anchor="end" fill="${strokeColor}" font-family="IBM Plex Mono, ui-monospace, monospace" font-weight="500" font-size="${fmt(Math.max(8, layout.fontSizePx * 0.8))}">${escapeXml(buildPlateFooterText(layout, ''))}</text>`
    );
  }
  parts.push('</g>');

  return parts.join('');
}

/** Generate vector composite SVG (note: SVG viewers approximate Kubelka-Munk via multiply/screen). */
export function buildCompositeSvg(
  result: DotMatrixResult,
  options: Omit<CompositeRenderOptions, 'layerPool'>
): string {
  const layout = options.layout;
  const w = layout ? layout.canvasWidthPx : result.width;
  const h = layout ? layout.canvasHeightPx : result.height;
  const scale = layout ? layout.scale : 1;
  const offsetX = layout ? layout.offsetX : 0;
  const offsetY = layout ? layout.offsetY : 0;

  const widthAttr = layout ? `${fmt(layout.totalWidthUnit)}${layout.unit}` : String(w);
  const heightAttr = layout ? `${fmt(layout.totalHeightUnit)}${layout.unit}` : String(h);
  const bg = options.blendMode === 'additive' ? '#000000' : options.substrateHex;
  const alpha = options.alphaEnabled ? Math.max(0, Math.min(1, options.opacityPercent / 100)) : 1;
  const opacityAttr = alpha < 1 ? ` opacity="${fmt(alpha)}"` : '';
  const blendCss =
    options.blendMode === 'additive'
      ? ' style="mix-blend-mode:screen"'
      : options.blendMode === 'multiply' ||
        (options.blendMode === 'spectral-km' && result.colorModel === 'cmyk')
      ? ' style="mix-blend-mode:multiply"'
      : '';

  const mirrorOpen = layout?.mirrorForExposure ? `<g transform="translate(${w} 0) scale(-1 1)">` : '';
  const mirrorClose = layout?.mirrorForExposure ? '</g>' : '';

  const layers = result.channelOrder
    .map((ch) => {
      const geom = result.channels[ch];
      if (!geom) return '';
      const elements = serializeDotElements(geom, result.dotShape, scale, offsetX, offsetY);
      return `<g id="layer-${ch}" fill="${options.inkColors[ch] ?? DEFAULT_INK_COLORS[ch]}"${opacityAttr}${blendCss}>${elements}</g>`;
    })
    .join('');

  const isDarkSub = options.blendMode === 'additive' || bg.toLowerCase() < '#808080';
  const marks = layout?.registrationMarks
    ? serializeMarksAndWedgeSvg(
        layout,
        isDarkSub ? '#e5e7eb' : '#1c1b1a',
        bg,
        result.colorModel === 'cmyk' ? 'CMYK COMPOSITE' : 'RGB COMPOSITE',
        0,
        1
      )
    : '';
  const dpiAttr = layout ? ` data-dpi="${layout.dpi}"` : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthAttr}" height="${heightAttr}" viewBox="0 0 ${w} ${h}"${dpiAttr}>`,
    `<rect width="${w}" height="${h}" fill="${bg}"/>`,
    `${mirrorOpen}<g style="isolation:isolate">${layers}</g>${mirrorClose}`,
    marks,
    '</svg>',
  ].join('');
}

/**
 * Render a spatial Total Ink Coverage (TAC) heatmap showing where overlapping
 * plates approach or exceed `tacLimitPercent` (blue = safe, amber = near cap, crimson = pooling risk).
 */
export function renderTacHeatmapToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  tacLimitPercent = 280,
  layerPool?: Partial<Record<ChannelKey, HTMLCanvasElement>>
): void {
  const w = result.width;
  const h = result.height;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx || w === 0 || h === 0) return;

  const sumCov = new Float32Array(w * h);
  for (const ch of result.channelOrder) {
    if (ch === 'w') continue;
    const geom = result.channels[ch];
    if (!geom) continue;
    const lc = getPoolCanvas(ch, w, h, layerPool);
    const lctx = lc.getContext('2d', { willReadFrequently: true });
    if (!lctx) continue;
    drawChannelDots(lctx, geom, '#000000', result.dotShape);
    const data = lctx.getImageData(0, 0, w, h).data;
    for (let p = 0, i = 3; p < sumCov.length; p++, i += 4) {
      sumCov[p] += data[i] / 255;
    }
  }

  const out = ctx.createImageData(w, h);
  const cap = Math.max(1.5, tacLimitPercent / 100);
  for (let p = 0, i = 0; p < sumCov.length; p++, i += 4) {
    const cov = sumCov[p]; // 0..4
    if (cov <= 0.02) {
      out.data[i] = 246;
      out.data[i + 1] = 245;
      out.data[i + 2] = 240;
      out.data[i + 3] = 255;
      continue;
    }
    const ratio = cov / cap;
    if (ratio < 0.65) {
      out.data[i] = 30;
      out.data[i + 1] = 115;
      out.data[i + 2] = 190;
    } else if (ratio < 0.92) {
      out.data[i] = 42;
      out.data[i + 1] = 168;
      out.data[i + 2] = 122;
    } else if (ratio < 1.05) {
      out.data[i] = 238;
      out.data[i + 1] = 178;
      out.data[i + 2] = 38;
    } else {
      out.data[i] = 215;
      out.data[i + 1] = 32;
      out.data[i + 2] = 68;
    }
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
}

/** Generate a press-ready vector film-positive (or negative) SVG for one channel. */
export function buildPlateSvg(
  result: DotMatrixResult,
  channel: ChannelKey,
  options: PlateRenderOptions
): string {
  const layout = options.layout;
  const w = layout ? layout.canvasWidthPx : result.width;
  const h = layout ? layout.canvasHeightPx : result.height;
  const scale = layout ? layout.scale : 1;
  const offsetX = layout ? layout.offsetX : 0;
  const offsetY = layout ? layout.offsetY : 0;

  const widthAttr = layout ? `${fmt(layout.totalWidthUnit)}${layout.unit}` : String(w);
  const heightAttr = layout ? `${fmt(layout.totalHeightUnit)}${layout.unit}` : String(h);
  const isPositive = options.polarity === 'positive';
  const bg = isPositive ? '#ffffff' : '#000000';
  const fg = isPositive ? '#000000' : '#ffffff';
  const geom = result.channels[channel];
  const plateName = CHANNEL_META[channel].plateName;
  const dpiAttr = layout ? ` data-dpi="${layout.dpi}"` : '';
  const mirrorAttr = layout?.mirrorForExposure ? ' data-mirrored="true"' : '';
  const mirrorOpen = layout?.mirrorForExposure ? `<g transform="translate(${w} 0) scale(-1 1)">` : '';
  const mirrorClose = layout?.mirrorForExposure ? '</g>' : '';

  const elements = geom ? serializeDotElements(geom, result.dotShape, scale, offsetX, offsetY) : '';
  const marks = layout?.registrationMarks
    ? serializeMarksAndWedgeSvg(
        layout,
        fg,
        bg,
        options.channelLabel ?? `${plateName} (${geom?.angleDeg ?? 0}°)`,
        options.plateIndex ?? 0,
        options.plateCount ?? result.channelOrder.length
      )
    : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthAttr}" height="${heightAttr}" viewBox="0 0 ${w} ${h}" data-plate="${plateName}" data-polarity="${options.polarity}"${dpiAttr}${mirrorAttr}>`,
    `<rect width="${w}" height="${h}" fill="${bg}"/>`,
    `${mirrorOpen}<g id="plate-${channel}" fill="${fg}">${elements}</g>${mirrorClose}`,
    marks,
    '</svg>',
  ].join('');
}
