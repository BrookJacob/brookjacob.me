/**
 * Pastel & Chalk Studio DSP Engine
 *
 * Pure TypeScript module (zero DOM dependencies) emulating physical pastel
 * drawing grounded in the Caran d'Ache Neocolor II Box of 30 (7500.330):
 *   1. Neocolor II Water-Soluble Wax (native): creamy, velvety wax laydown
 *      sitting between chalk pastel and oil pastel, with high water solubility
 *      for wet-brush washes, capillary valley pooling, and drying edge darkening.
 *   2. Soft / Chalk Pastel: dry pigment catching raised paper tooth (scumbling),
 *      toned substrate peek-through in valleys, matte chalk lift, and directional
 *      finger/chamois smudging along contour tangents.
 *   3. Oil Pastel: opaque buttery directional impasto strokes with internal wax
 *      striations, chroma richness, subtle sgraffito drag, and raking-light
 *      impasto ridge shading (wax-resistant to water).
 *   4. Procedural Paper Substrates & Physical Stick Sizing: Ingres Laid, Sanded
 *      Pastel Board, Cold-Press Cotton Rag, and Woven Canvas scaled to physical
 *      sheet dimensions (`drawingWidthIn`) and real Ø 8.65 mm stick width.
 *   5. Caran d'Ache Neocolor II Palette Engine: CIELAB matching (with optional
 *      scanned Dry & Wet swatch calibration profiles), optimal subset selection,
 *      and two-stick optical broken-color layering.
 */
import { hexToRgb, rgbToLab } from './colorMath';
import { boxBlurFloat } from './dspUtils';
import {
  NEOCOLOR_II_30_SET,
  NEOCOLOR_II_BY_CODE,
  NEOCOLOR_II_DIAMETER_MM,
  NEOCOLOR_II_LENGTH_MM,
  NEOCOLOR_II_SET_REFS,
  NEOCOLOR_II_10_CODES,
  NEOCOLOR_II_15_CODES,
  analyzeNeocolorShopping,
  describeLightfastness,
  formatLightfastnessStars,
  getDisabledCodesForSetSize,
  getNonArchivalStickCodes,
  type NeocolorLightfastness,
  type NeocolorSetCoverage,
  type NeocolorSetSize,
  type NeocolorShoppingReport,
  type NeocolorStickDefinition,
} from './neocolorCatalog';

export {
  NEOCOLOR_II_30_SET,
  NEOCOLOR_II_BY_CODE,
  NEOCOLOR_II_DIAMETER_MM,
  NEOCOLOR_II_LENGTH_MM,
  NEOCOLOR_II_SET_REFS,
  NEOCOLOR_II_10_CODES,
  NEOCOLOR_II_15_CODES,
  analyzeNeocolorShopping,
  describeLightfastness,
  formatLightfastnessStars,
  getDisabledCodesForSetSize,
  getNonArchivalStickCodes,
  type NeocolorLightfastness,
  type NeocolorSetCoverage,
  type NeocolorSetSize,
  type NeocolorShoppingReport,
  type NeocolorStickDefinition,
};

export type PastelMedium = 'soft-pastel' | 'neocolor-ii' | 'oil-pastel';

export type PastelPaperType = 'laid' | 'sanded' | 'cold-press' | 'canvas';

export type PastelViewMode = 'composite' | 'wet-wash' | 'paper-tooth' | 'stroke-flow' | 'stick-map';

export type StickGripMode = 'tip' | 'flat' | 'broad';

export const STICK_GRIP_WIDTH_MM: Record<StickGripMode, number> = {
  tip: 3.4,
  flat: NEOCOLOR_II_DIAMETER_MM, // 8.65 mm
  broad: 16.0,
};

/** Scanned/measured Dry & Wet swatch calibration entry for a single Neocolor II stick. */
export interface CalibratedStickSwatch {
  code: string;
  dryHex: string;
  dryRgb: readonly [number, number, number];
  dryLab: readonly [number, number, number];
  wetHex?: string;
  wetRgb?: readonly [number, number, number];
  wetLab?: readonly [number, number, number];
  dryStdDev?: number;
  wetStdDev?: number;
}

export interface PastelPaperPreset {
  id: string;
  label: string;
  paperType: PastelPaperType;
  paperHex: string;
  notes: string;
}

export const PASTEL_PAPER_PRESETS: ReadonlyArray<PastelPaperPreset> = [
  {
    id: 'mi-teintes-sand',
    label: 'Mi-Teintes Sand',
    paperType: 'laid',
    paperHex: '#e7dbc6',
    notes: 'Warm buff laid paper — classic Degas & portrait soft-pastel tone.',
  },
  {
    id: 'warm-grey-laid',
    label: 'Ingres Warm Grey',
    paperType: 'laid',
    paperHex: '#cdc7bc',
    notes: 'Neutral mid-value laid stock that lets both bright chalk highlights and darks pop.',
  },
  {
    id: 'uart-sanded',
    label: 'UArt Sanded Ochre',
    paperType: 'sanded',
    paperHex: '#d8c5a3',
    notes: 'Fine mineral-grit sanded board holding heavy multi-layer pastel pigment.',
  },
  {
    id: 'deep-slate',
    label: 'Deep Slate Charcoal',
    paperType: 'laid',
    paperHex: '#3f454d',
    notes: 'Dark moody toned paper for luminous nocturnal chalk highlights.',
  },
  {
    id: 'terracotta-earth',
    label: 'Sienna Terracotta',
    paperType: 'cold-press',
    paperHex: '#b87654',
    notes: 'Warm earth-toned cotton rag for vibrant landscape skies and flesh undertones.',
  },
  {
    id: 'cold-press-white',
    label: '300gsm Cold-Press Rag',
    paperType: 'cold-press',
    paperHex: '#f5f1e8',
    notes: 'Bright 100% cotton watercolor rag ideal for Neocolor II wet-brush washes and pooling.',
  },
  {
    id: 'linen-canvas',
    label: 'Primed Linen Canvas',
    paperType: 'canvas',
    paperHex: '#f1ece1',
    notes: 'Woven linen tooth tailored for rich, buttery oil-pastel impasto.',
  },
];

export const PAPER_TYPE_OPTIONS: ReadonlyArray<{ id: PastelPaperType; label: string }> = [
  { id: 'laid', label: 'Laid (Ingres)' },
  { id: 'sanded', label: 'Sanded Board' },
  { id: 'cold-press', label: 'Cold-Press Rag' },
  { id: 'canvas', label: 'Woven Canvas' },
];

export interface PastelStickSwatch {
  index: number;
  /** Official 3-digit Caran d'Ache Neocolor II code (e.g. '140'). */
  code: string;
  /** Official Caran d'Ache color name (e.g. 'Ultramarine'). */
  name: string;
  hex: string;
  r: number;
  g: number;
  b: number;
  /** Calibrated or wet-activated RGB used when pigment dissolves in water. */
  wetR: number;
  wetG: number;
  wetB: number;
  /** True when RGB/Lab came from a user-scanned swatch calibration profile. */
  isCalibrated: boolean;
  lightfastness: NeocolorLightfastness;
  minSetSize: NeocolorSetSize;
  coveragePct: number;
}

export interface PastelChalkParams {
  medium: PastelMedium;
  paperType: PastelPaperType;
  paperHex: string;
  /** Physical paper grain scale multiplier (0.6..2.4). */
  paperScale: number;
  /** How strongly paper tooth breaks up strokes and reveals substrate (0..1). */
  toothStrength: number;
  /** Manual stroke width in working pixels (3..18) when physicalScaleLock is false. */
  strokeWidth: number;
  /** Manual stroke length in working pixels (6..80) when physicalScaleLock is false. */
  strokeLength: number;
  /** When true, derive pixel stroke width, stroke length, and paper grain pitch from drawingWidthIn, stickTipWidthMm & strokeLengthMm. */
  physicalScaleLock: boolean;
  /** Physical contact width of the stick tip in millimeters (2.5..18; Ø 8.65 mm is full Neocolor II stick). */
  stickTipWidthMm: number;
  /** Physical stroke length on paper in millimeters (4..80) when physicalScaleLock is true. */
  strokeLengthMm: number;
  /** Hand pressure: lower = airy dry scumble showing paper, higher = full packed coverage (0.2..1.0). */
  pressure: number;
  /** Contour-following alignment vs. uniform overall stroke angle (0..1). */
  contourFollow: number;
  /** Overall base stroke angle in degrees (0..180). Controls uniform hatching at contourFollow=0 and flat regions + angle anchor when following contours. */
  strokeAngleDeg: number;
  /** Automatic angular spread across distinct pastel sticks in degrees (0..90) for optical cross-hatching by color. */
  colorAngleSpreadDeg: number;
  /** Optional explicit per-stick angle overrides in degrees (0..180), keyed by 3-digit Neocolor II code (e.g. { '140': 0 }). */
  stickAngles?: Record<string, number>;
  /** Soft pastel / Neocolor II: directional finger/chamois smudge blending (0..1). */
  smudgeAmount: number;
  /** Soft pastel: matte calcium-carbonate chalk lift (0..1). */
  chalkiness: number;
  /** Oil pastel / Neocolor II: raking-light 3D impasto ridge relief (0..1). */
  impastoRelief: number;
  /** Global wet-brush wash intensity (0 = fully dry, 1 = heavy wash dissolution across canvas). */
  waterWash: number;
  /** Water load for wet-brush dissolution: controls capillary valley flow distance & edge darkening (0.1..1.0). */
  waterLoad: number;
  /** Oil pastel / pigment vibrancy boost (0.6..1.6). */
  vibrancy: number;
  /** When true, render strokes using exact listed (or calibrated) Neocolor II hex values without medium/vibrancy/chalkiness tinting. */
  trueStickColor: boolean;
  /** Maximum number of sticks pulled from the Caran d'Ache Neocolor II Box of 30 (4..30). */
  stickCount: number;
  /** Optional list of Neocolor II 3-digit codes excluded from the tin (e.g. ['009']). */
  disabledStickCodes: string[];
  /** Optional active scanned swatch calibration profile entries keyed by 3-digit Neocolor II code. */
  calibratedPalette?: Record<string, CalibratedStickSwatch>;
  /** Deterministic stroke & grain seed. */
  seed: number;
  /** Physical drawing width in inches (4..30) for physical stick sizing and transfer/print output. */
  drawingWidthIn: number;
}

export const DEFAULT_PASTEL_PARAMS: PastelChalkParams = {
  medium: 'neocolor-ii',
  paperType: 'cold-press',
  paperHex: '#f5f1e8',
  paperScale: 1.0,
  toothStrength: 0.62,
  strokeWidth: 7,
  strokeLength: 22,
  physicalScaleLock: true,
  stickTipWidthMm: NEOCOLOR_II_DIAMETER_MM,
  strokeLengthMm: 27,
  pressure: 0.76,
  contourFollow: 0.8,
  strokeAngleDeg: 38,
  colorAngleSpreadDeg: 0,
  stickAngles: {},
  smudgeAmount: 0.22,
  chalkiness: 0.28,
  impastoRelief: 0.42,
  waterWash: 0.28,
  waterLoad: 0.55,
  vibrancy: 1.08,
  trueStickColor: false,
  stickCount: 30,
  disabledStickCodes: [],
  seed: 108,
  drawingWidthIn: 11,
};

export interface PhysicalStrokeMetrics {
  pxPerMm: number;
  effectiveStrokeWidthPx: number;
  effectiveStrokeLengthPx: number;
  effectivePaperScale: number;
  stickWidthMm: number;
  strokeLengthMm: number;
  minResolvableDetailMm: number;
}

/** Physical substrate tooth pitch in mm for realistic scale derivation across drawingWidthIn. */
const PAPER_TOOTH_PITCH_MM: Record<PastelPaperType, number> = {
  laid: 1.35, // Classic Ingres laid horizontal rib spacing
  sanded: 0.55, // UArt 400–500 grit mineral grain
  'cold-press': 1.85, // 300gsm cotton rag dimples
  canvas: 1.1, // Primed medium linen weave thread spacing
};

/** Reference pixel pitch at paperScale=1.0 for each substrate generator. */
const PAPER_REFERENCE_PITCH_PX: Record<PastelPaperType, number> = {
  laid: 2.2,
  sanded: 1.4,
  'cold-press': 3.6,
  canvas: 2.0,
};

/**
 * Derive working-pixel stroke width, stroke length, and paper grain scale from physical
 * sheet width (`drawingWidthIn`), real stick tip width (`stickTipWidthMm`), and physical
 * stroke length (`strokeLengthMm`) when `physicalScaleLock` is enabled.
 */
export function resolvePhysicalStrokeMetrics(
  widthPx: number,
  params: Pick<
    PastelChalkParams,
    'drawingWidthIn' | 'physicalScaleLock' | 'stickTipWidthMm' | 'strokeWidth' | 'strokeLength' | 'paperType' | 'paperScale'
  > & { strokeLengthMm?: number }
): PhysicalStrokeMetrics {
  const safeW = Math.max(1, widthPx);
  const physWidthMm = Math.max(20, params.drawingWidthIn * 25.4);
  const pxPerMm = safeW / physWidthMm;

  if (!params.physicalScaleLock) {
    const sw = clamp(params.strokeWidth, 2, 48);
    const sl = clamp(params.strokeLength, 4, 160);
    const derivedStickMm = Math.round((sw / pxPerMm) * 10) / 10;
    const derivedStrokeLengthMm = Math.round((sl / pxPerMm) * 10) / 10;
    return {
      pxPerMm,
      effectiveStrokeWidthPx: sw,
      effectiveStrokeLengthPx: sl,
      effectivePaperScale: clamp(params.paperScale, 0.45, 3.0),
      stickWidthMm: derivedStickMm,
      strokeLengthMm: derivedStrokeLengthMm,
      minResolvableDetailMm: Math.round(derivedStickMm * 0.65 * 10) / 10,
    };
  }

  const stickWidthMm = clamp(params.stickTipWidthMm, 2.0, 22.0);
  const rawStrokeLenMm =
    typeof params.strokeLengthMm === 'number' && Number.isFinite(params.strokeLengthMm)
      ? params.strokeLengthMm
      : stickWidthMm * 3.1;
  const strokeLengthMm = clamp(rawStrokeLenMm, 4.0, 80.0);
  const maxWidthPx = Math.max(56, safeW * 0.15);
  const maxLenPx = Math.max(180, safeW * 0.45);
  const effectiveStrokeWidthPx = clamp(stickWidthMm * pxPerMm, 1.8, maxWidthPx);
  const effectiveStrokeLengthPx = clamp(strokeLengthMm * pxPerMm, 4, maxLenPx);

  const pitchMm = PAPER_TOOTH_PITCH_MM[params.paperType];
  const refPitchPx = PAPER_REFERENCE_PITCH_PX[params.paperType];
  const physicalGrainScale = clamp((pitchMm * pxPerMm) / refPitchPx, 0.45, 2.5);
  const effectivePaperScale = clamp(physicalGrainScale * params.paperScale, 0.25, 3.6);

  return {
    pxPerMm,
    effectiveStrokeWidthPx,
    effectiveStrokeLengthPx,
    effectivePaperScale,
    stickWidthMm,
    strokeLengthMm,
    minResolvableDetailMm: Math.round(stickWidthMm * 0.65 * 10) / 10,
  };
}

export interface PastelPreflight {
  medium: PastelMedium;
  paperType: PastelPaperType;
  physicalWidthMm: number;
  physicalHeightMm: number;
  effectiveStrokeWidthPx: number;
  effectiveStrokeLengthPx: number;
  stickWidthMm: number;
  strokeLengthMm: number;
  pigmentCoveragePct: number;
  wetWashCoveragePct: number;
  paperShowThroughPct: number;
  strokeCount: number;
  stickCount: number;
  fugitiveStickCount: number;
  status: 'safe' | 'caution';
  warnings: string[];
}

export interface PastelChalkResult {
  width: number;
  height: number;
  medium: PastelMedium;
  /** Final composite RGBA pixels (length = width * height * 4). */
  compositeRgba: Uint8ClampedArray;
  /** Combined pre-paper pigment RGB buffer (length = width * height * 3) for backwards compatibility. */
  pigmentRgb: Uint8ClampedArray;
  /** Dry pastel pigment RGB buffer (length = width * height * 3). */
  dryPigmentRgb: Uint8ClampedArray;
  /** Dry pastel pigment deposit thickness map in [0, 1]. */
  dryDeposit: Float32Array;
  /** Dissolved wet-wash pigment RGB buffer (length = width * height * 3). */
  wetPigmentRgb: Uint8ClampedArray;
  /** Dissolved wet-wash pigment density in [0, 1.35] (pools in paper valleys). */
  wetDeposit: Float32Array;
  /** Applied water load map in [0, 1] marking wetted zones. */
  waterMap: Float32Array;
  /** Drying backrun / coffee-ring edge darkening intensity in [0, 1]. */
  wetEdgeRing: Float32Array;
  /** Procedural paper substrate heightmap in [0, 1]. */
  paperHeight: Float32Array;
  /** Combined dry + wet deposit thickness map in [0, 1]. */
  depositMap: Float32Array;
  /** 3D waxy impasto ridge heightmap for fast raking-light re-shading. */
  impastoHeight: Float32Array;
  /** Local contour tangent angle in [0, PI] for flow diagnostics. */
  flowAngle: Float32Array;
  /** Nearest extracted pastel stick index per pixel (0..sticks.length-1). */
  stickMap: Uint8Array;
  /** Extracted pastel stick palette sorted from darkest to lightest. */
  sticks: PastelStickSwatch[];
  preflight: PastelPreflight;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Normalize any angle in degrees into [0, 180). */
export function normalizeStrokeAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const mod = ((deg % 180) + 180) % 180;
  return mod;
}

/**
 * Deterministic per-stick angular offset in degrees within [-spreadDeg/2, +spreadDeg/2].
 * Uses golden-ratio ordering so neighboring tonal sticks cross-hatch at well-separated angles.
 */
export function computeAutoStickAngleOffsetDeg(
  stickIndex: number,
  totalSticks: number,
  spreadDeg: number
): number {
  const spread = clamp(spreadDeg, 0, 90);
  if (spread <= 0.01 || totalSticks <= 1) return 0;
  if (totalSticks === 2) return stickIndex === 0 ? -spread * 0.5 : spread * 0.5;
  const frac = ((stickIndex * 0.61803398875 + 0.25) % 1) - 0.5;
  return frac * spread;
}

/** Compute the effective base stroke angle (0..180°) for a stick given global angle, color spread, and optional override. */
export function resolveEffectiveStickAngleDeg(
  stickIndex: number,
  totalSticks: number,
  strokeAngleDeg: number,
  colorAngleSpreadDeg: number,
  overrideDeg?: number
): number {
  if (typeof overrideDeg === 'number' && Number.isFinite(overrideDeg)) {
    return normalizeStrokeAngleDeg(overrideDeg);
  }
  const offset = computeAutoStickAngleOffsetDeg(stickIndex, totalSticks, colorAngleSpreadDeg);
  return normalizeStrokeAngleDeg(strokeAngleDeg + offset);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-6) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

function hash01(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const n00 = hash01(ix, iy, seed);
  const n10 = hash01(ix + 1, iy, seed);
  const n01 = hash01(ix, iy + 1, seed);
  const n11 = hash01(ix + 1, iy + 1, seed);
  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

/** Generate procedural 2D paper heightmap in [0, 1] for laid, sanded, cold-press, or canvas substrates. */
export function buildPaperHeightmap(
  width: number,
  height: number,
  paperType: PastelPaperType,
  scale: number,
  seed: number
): Float32Array {
  const n = width * height;
  const out = new Float32Array(n);
  const s = clamp(scale, 0.25, 3.6);
  const invS = 1 / s;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let h = 0.5;
      if (paperType === 'laid') {
        // Fine horizontal Ingres laid ribs + perpendicular subtle chain lines + cotton pulp grain
        const ribPhase = y * invS * 1.45 + (valueNoise2D(x * 0.04 * invS, y * 0.04 * invS, seed + 5) - 0.5) * 0.8;
        const laidRib = 0.5 + 0.5 * Math.sin(ribPhase * Math.PI);
        const chainPhase = x * invS * 0.21;
        const chainLine = Math.pow(0.5 + 0.5 * Math.cos(chainPhase * Math.PI), 6);
        const pulp =
          valueNoise2D(x * 0.45 * invS, y * 0.45 * invS, seed + 17) * 0.65 +
          valueNoise2D(x * 0.16 * invS, y * 0.16 * invS, seed + 31) * 0.35;
        h = clamp(laidRib * 0.46 + pulp * 0.44 + chainLine * 0.14 - 0.04, 0, 1);
      } else if (paperType === 'sanded') {
        // High-frequency uniform mineral grit (UArt / Sennelier sanded pastel card)
        const gritFine = hash01(Math.floor(x * invS * 1.15), Math.floor(y * invS * 1.15), seed + 43);
        const gritMed = valueNoise2D(x * 0.85 * invS, y * 0.85 * invS, seed + 59);
        const gritCoarse = valueNoise2D(x * 0.28 * invS, y * 0.28 * invS, seed + 71);
        h = clamp(gritFine * 0.45 + gritMed * 0.38 + gritCoarse * 0.17, 0, 1);
      } else if (paperType === 'cold-press') {
        // Organic rolling watercolor / cotton rag valleys and dimples
        const o1 = valueNoise2D(x * 0.15 * invS, y * 0.15 * invS, seed + 83);
        const o2 = valueNoise2D(x * 0.36 * invS, y * 0.36 * invS, seed + 97);
        const o3 = valueNoise2D(x * 0.78 * invS, y * 0.78 * invS, seed + 109);
        const raw = o1 * 0.45 + o2 * 0.35 + o3 * 0.2;
        h = clamp((raw - 0.5) * 1.35 + 0.5, 0, 1);
      } else {
        // Woven linen canvas: alternating orthogonal warp & weft threads
        const warp = 0.5 + 0.5 * Math.sin(x * invS * 1.15 * Math.PI);
        const weft = 0.5 + 0.5 * Math.sin(y * invS * 1.15 * Math.PI);
        const checker =
          Math.sin(x * invS * 0.575 * Math.PI) * Math.sin(y * invS * 0.575 * Math.PI) > 0 ? 1 : 0;
        const weave = checker ? warp * 0.7 + weft * 0.3 : weft * 0.7 + warp * 0.3;
        const slub = valueNoise2D(x * 0.25 * invS, y * 0.25 * invS, seed + 127) * 0.22;
        h = clamp(weave * 0.82 + slub - 0.04, 0, 1);
      }
      out[row + x] = h;
    }
  }
  return out;
}

/** Derive default wet-activated pigment RGB when no scanned wet calibration swatch is present. */
export function deriveWetActivatedRgb(r: number, g: number, b: number): [number, number, number] {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Water-soluble wax binder deepens and boosts chroma slightly when wetted on rag paper
  const sat = 1.14;
  const nr = (lum + (r - lum) * sat) * 0.93;
  const ng = (lum + (g - lum) * sat) * 0.93;
  const nb = (lum + (b - lum) * sat) * 0.93;
  return [clamp(Math.round(nr), 0, 255), clamp(Math.round(ng), 0, 255), clamp(Math.round(nb), 0, 255)];
}

/** Adjust pigment color vibrancy and medium-specific tonal response (in RGB 0..255). */
export function tunePigmentRgb(
  r: number,
  g: number,
  b: number,
  medium: PastelMedium,
  vibrancy: number,
  chalkiness: number
): [number, number, number] {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const vibMult = medium === 'oil-pastel' ? 1.1 : medium === 'neocolor-ii' ? 1.04 : 1.0;
  const vib = clamp(vibrancy, 0.5, 1.7) * vibMult;
  let nr = lum + (r - lum) * vib;
  let ng = lum + (g - lum) * vib;
  let nb = lum + (b - lum) * vib;

  if (medium === 'soft-pastel') {
    // Calcium carbonate / kaolin chalk binder lifts very deep blacks slightly and softens matte pastel tone
    const ch = clamp(chalkiness, 0, 1);
    const lift = ch * 26;
    const matte = 1 - ch * 0.14;
    nr = nr * matte + lift + (lum - nr) * (ch * 0.12);
    ng = ng * matte + lift + (lum - ng) * (ch * 0.12);
    nb = nb * matte + lift + (lum - nb) * (ch * 0.12);
  } else if (medium === 'neocolor-ii') {
    // Velvety water-soluble wax: minimal chalk lift (satin finish), clean pigment clarity
    const ch = clamp(chalkiness, 0, 1) * 0.22;
    const lift = ch * 10;
    nr = nr * (1 - ch * 0.06) + lift;
    ng = ng * (1 - ch * 0.06) + lift;
    nb = nb * (1 - ch * 0.06) + lift;
  } else {
    // Oil pastel wax binder deepens shadows slightly with subtle S-curve richness
    nr = (nr - 128) * 1.05 + 126;
    ng = (ng - 128) * 1.05 + 126;
    nb = (nb - 128) * 1.05 + 126;
  }

  return [clamp(nr, 0, 255), clamp(ng, 0, 255), clamp(nb, 0, 255)];
}

/** Solubility of each medium when exposed to water brush or global wash. */
export function getMediumSolubility(medium: PastelMedium): number {
  if (medium === 'neocolor-ii') return 0.88;
  if (medium === 'soft-pastel') return 0.52;
  return 0.08; // oil-pastel wax resists water
}

interface ResolvedStickEntry {
  code: string;
  name: string;
  hex: string;
  r: number;
  g: number;
  b: number;
  wetR: number;
  wetG: number;
  wetB: number;
  lab: readonly [number, number, number];
  isCalibrated: boolean;
  lightfastness: NeocolorLightfastness;
  minSetSize: NeocolorSetSize;
}

/** Resolve stick RGB/Lab using optional scanned dry & wet swatch calibration profile. */
export function resolveStickCatalogEntry(
  def: NeocolorStickDefinition,
  calibratedPalette?: Record<string, CalibratedStickSwatch>,
  waterWash = 0
): ResolvedStickEntry {
  const cal = calibratedPalette?.[def.code];
  if (!cal) {
    const [wetR, wetG, wetB] = deriveWetActivatedRgb(def.r, def.g, def.b);
    return {
      code: def.code,
      name: def.name,
      hex: def.hex,
      r: def.r,
      g: def.g,
      b: def.b,
      wetR,
      wetG,
      wetB,
      lab: def.lab,
      isCalibrated: false,
      lightfastness: def.lightfastness,
      minSetSize: def.minSetSize,
    };
  }

  const [dryR, dryG, dryB] = cal.dryRgb;
  const [wetR, wetG, wetB] = cal.wetRgb ?? deriveWetActivatedRgb(dryR, dryG, dryB);
  const wetMix = clamp(waterWash, 0, 1);
  // Blend matching Lab toward wet calibrated swatch when global water wash is high
  const matchLab: readonly [number, number, number] =
    cal.wetLab && wetMix > 0.05
      ? [
          cal.dryLab[0] * (1 - wetMix) + cal.wetLab[0] * wetMix,
          cal.dryLab[1] * (1 - wetMix) + cal.wetLab[1] * wetMix,
          cal.dryLab[2] * (1 - wetMix) + cal.wetLab[2] * wetMix,
        ]
      : cal.dryLab;

  return {
    code: def.code,
    name: def.name,
    hex: cal.dryHex,
    r: dryR,
    g: dryG,
    b: dryB,
    wetR,
    wetG,
    wetB,
    lab: matchLab,
    isCalibrated: true,
    lightfastness: def.lightfastness,
    minSetSize: def.minSetSize,
  };
}

/**
 * Match every pixel to the Caran d'Ache Neocolor II Box of 30 (Ref. 7500.330)
 * in perceptual CIELAB space (honoring any active scanned swatch calibration).
 * When `stickCount < eligible.length`, uses greedy CIELAB perceptual error
 * reduction (k-medoids) to pull the optimal real sticks from the tin.
 */
function matchNeocolorStickBox(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  stickCount: number,
  disabledStickCodes: ReadonlyArray<string>,
  medium: PastelMedium,
  vibrancy: number,
  chalkiness: number,
  waterWash: number,
  calibratedPalette?: Record<string, CalibratedStickSwatch>
): {
  sticks: PastelStickSwatch[];
  stickMap: Uint8Array;
  secondStickMap: Uint8Array;
  secondStickProb: Uint8Array;
  tunedRgb: Float32Array;
} {
  const n = width * height;
  const disabledSet = new Set(disabledStickCodes);
  const effectiveWash = medium === 'oil-pastel' ? 0 : waterWash;
  let eligible = NEOCOLOR_II_30_SET.filter((st) => !disabledSet.has(st.code)).map((st) =>
    resolveStickCatalogEntry(st, calibratedPalette, effectiveWash)
  );
  if (eligible.length === 0) {
    eligible = NEOCOLOR_II_30_SET.map((st) =>
      resolveStickCatalogEntry(st, calibratedPalette, effectiveWash)
    );
  }
  const maxSticks = clamp(Math.round(stickCount), 1, eligible.length);

  // Pre-tune source pixels before Lab matching (controls how warmth/vibrancy biases stick selection)
  const tunedRgb = new Float32Array(n * 3);
  for (let p = 0, i = 0, j = 0; p < n; p++, i += 4, j += 3) {
    const [tr, tg, tb] = tunePigmentRgb(
      rgba[i],
      rgba[i + 1],
      rgba[i + 2],
      medium,
      vibrancy,
      chalkiness
    );
    tunedRgb[j] = tr;
    tunedRgb[j + 1] = tg;
    tunedRgb[j + 2] = tb;
  }

  // Optimal greedy CIELAB subset selection when pulling fewer than all eligible sticks
  let activeDefs: ResolvedStickEntry[] = eligible;
  if (maxSticks < eligible.length) {
    const stride = Math.max(1, Math.floor(n / 1800));
    const sampleCount = Math.ceil(n / stride);
    const m = eligible.length;
    const distMatrix = new Float32Array(sampleCount * m);

    for (let s = 0, p = 0; s < sampleCount && p < n; s++, p += stride) {
      const j = p * 3;
      const [L, a, b] = rgbToLab(tunedRgb[j], tunedRgb[j + 1], tunedRgb[j + 2]);
      const rowOff = s * m;
      for (let c = 0; c < m; c++) {
        const [cL, cA, cB] = eligible[c].lab;
        const dL = L - cL;
        const da = a - cA;
        const db = b - cB;
        distMatrix[rowOff + c] = dL * dL + da * da + db * db;
      }
    }

    const bestErr = new Float32Array(sampleCount).fill(Infinity);
    const chosenFlags = new Uint8Array(m);
    const chosenIndices: number[] = [];

    for (let step = 0; step < maxSticks; step++) {
      let bestCand = -1;
      let bestTotalErr = Infinity;
      for (let c = 0; c < m; c++) {
        if (chosenFlags[c]) continue;
        let total = 0;
        for (let s = 0; s < sampleCount; s++) {
          const d = distMatrix[s * m + c];
          total += d < bestErr[s] ? d : bestErr[s];
        }
        if (total < bestTotalErr) {
          bestTotalErr = total;
          bestCand = c;
        }
      }
      if (bestCand < 0) break;
      chosenFlags[bestCand] = 1;
      chosenIndices.push(bestCand);
      for (let s = 0; s < sampleCount; s++) {
        const d = distMatrix[s * m + bestCand];
        if (d < bestErr[s]) bestErr[s] = d;
      }
    }

    activeDefs = chosenIndices.map((idx) => eligible[idx]);
  }

  // Sort active Neocolor II sticks darkest -> lightest by Lab L*
  const sortedDefs = [...activeDefs].sort((a, b) => a.lab[0] - b.lab[0]);
  const k = sortedDefs.length;

  // Build 5-bit (32x32x32) exact CIELAB lookup table for O(1) per-pixel 1st & 2nd stick lookup
  const lutBest1 = new Uint8Array(32768);
  const lutBest2 = new Uint8Array(32768);
  const lutMix2 = new Uint8Array(32768);
  const lutComputed = new Uint8Array(32768);

  const stickMap = new Uint8Array(n);
  const secondStickMap = new Uint8Array(n);
  const secondStickProb = new Uint8Array(n);
  const primaryCounts = new Uint32Array(k);
  const secondaryCounts = new Uint32Array(k);
  const weightedUsage = new Float64Array(k);

  for (let p = 0, j = 0; p < n; p++, j += 3) {
    const r = tunedRgb[j];
    const g = tunedRgb[j + 1];
    const b = tunedRgb[j + 2];
    const r5 = (r >> 3) & 31;
    const g5 = (g >> 3) & 31;
    const b5 = (b >> 3) & 31;
    const bin = (r5 << 10) | (g5 << 5) | b5;

    if (lutComputed[bin] === 0) {
      const [L, a, bl] = rgbToLab((r5 << 3) + 4, (g5 << 3) + 4, (b5 << 3) + 4);
      let b1 = 0;
      let d1 = Infinity;
      let b2 = 0;
      let d2 = Infinity;

      for (let c = 0; c < k; c++) {
        const [cL, cA, cB] = sortedDefs[c].lab;
        const dL = L - cL;
        const da = a - cA;
        const db = bl - cB;
        const d = dL * dL + da * da + db * db;
        if (d < d1) {
          d2 = d1;
          b2 = b1;
          d1 = d;
          b1 = c;
        } else if (d < d2) {
          d2 = d;
          b2 = c;
        }
      }

      lutBest1[bin] = b1;
      lutBest2[bin] = k > 1 ? b2 : b1;

      // Optical broken-color layering probability when color sits between two Neocolor II sticks
      let mixProb = 0;
      if (k > 1 && d1 > 28 && d2 < Infinity) {
        const e1 = Math.sqrt(d1);
        const e2 = Math.sqrt(d2);
        const ratio = e1 / Math.max(1e-4, e1 + e2); // [0..0.5]
        mixProb = clamp((ratio - 0.16) * 1.15, 0, 0.42);
        if (mixProb <= 0.01) mixProb = 0;
      }
      lutMix2[bin] = Math.round(mixProb * 255);
      lutComputed[bin] = 1;
    }

    const s1 = lutBest1[bin];
    const s2 = lutBest2[bin];
    const s2Prob = lutMix2[bin];
    stickMap[p] = s1;
    secondStickMap[p] = s2;
    secondStickProb[p] = s2Prob;
    primaryCounts[s1]++;
    if (s2Prob > 0 && s2 !== s1) {
      const w2 = s2Prob / 255;
      secondaryCounts[s2]++;
      weightedUsage[s1] += 1 - w2;
      weightedUsage[s2] += w2;
    } else {
      weightedUsage[s1] += 1;
    }
  }

  // Compact to only sticks actually used as primary or secondary broken-color layering sticks
  const remap = new Int16Array(k).fill(-1);
  const sticks: PastelStickSwatch[] = [];
  for (let c = 0; c < k; c++) {
    if (primaryCounts[c] === 0 && secondaryCounts[c] === 0) continue;
    const def = sortedDefs[c];
    const newIdx = sticks.length;
    remap[c] = newIdx;
    sticks.push({
      index: newIdx,
      code: def.code,
      name: def.name,
      hex: def.hex,
      r: def.r,
      g: def.g,
      b: def.b,
      wetR: def.wetR,
      wetG: def.wetG,
      wetB: def.wetB,
      isCalibrated: def.isCalibrated,
      lightfastness: def.lightfastness,
      minSetSize: def.minSetSize,
      coveragePct: n > 0 ? Math.round((weightedUsage[c] / n) * 1000) / 10 : 0,
    });
  }

  // If any unused sticks were dropped, remap stickMap and secondStickMap cleanly
  if (sticks.length < k) {
    for (let p = 0; p < n; p++) {
      const mapped1 = remap[stickMap[p]];
      stickMap[p] = mapped1 >= 0 ? mapped1 : 0;
      const mapped2 = remap[secondStickMap[p]];
      if (secondStickProb[p] > 0 && mapped2 >= 0) {
        secondStickMap[p] = mapped2;
      } else {
        secondStickMap[p] = stickMap[p];
        secondStickProb[p] = 0;
      }
    }
  }

  return { sticks, stickMap, secondStickMap, secondStickProb, tunedRgb };
}

/**
 * Compute contour-tangent stroke orientation field via smoothed 2×2 structure tensor.
 * Blends local contour tangent with `strokeAngleDeg` according to `contourFollow`.
 */
function computeStrokeFlowField(
  tunedRgb: Float32Array,
  width: number,
  height: number,
  contourFollow: number,
  strokeAngleDeg: number
): { tx: Float32Array; ty: Float32Array; gradMag: Float32Array; flowAngle: Float32Array } {
  const n = width * height;
  const luma = new Float32Array(n);
  for (let p = 0, j = 0; p < n; p++, j += 3) {
    luma[p] = (0.2126 * tunedRgb[j] + 0.7152 * tunedRgb[j + 1] + 0.0722 * tunedRgb[j + 2]) / 255;
  }

  const smooth = boxBlurFloat(luma, width, height, 2);
  const jxx = new Float32Array(n);
  const jxy = new Float32Array(n);
  const jyy = new Float32Array(n);
  const gradMag = new Float32Array(n);

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const gx =
        -smooth[idx - width - 1] +
        smooth[idx - width + 1] -
        2 * smooth[idx - 1] +
        2 * smooth[idx + 1] -
        smooth[idx + width - 1] +
        smooth[idx + width + 1];
      const gy =
        -smooth[idx - width - 1] -
        2 * smooth[idx - width] -
        smooth[idx - width + 1] +
        smooth[idx + width - 1] +
        2 * smooth[idx + width] +
        smooth[idx + width + 1];
      jxx[idx] = gx * gx;
      jxy[idx] = gx * gy;
      jyy[idx] = gy * gy;
      gradMag[idx] = Math.hypot(gx, gy);
    }
  }

  const sxx = boxBlurFloat(jxx, width, height, 4);
  const sxy = boxBlurFloat(jxy, width, height, 4);
  const syy = boxBlurFloat(jyy, width, height, 4);

  const tx = new Float32Array(n);
  const ty = new Float32Array(n);
  const flowAngle = new Float32Array(n);
  const baseRad = ((strokeAngleDeg % 180) * Math.PI) / 180;
  const baseCos = Math.cos(baseRad);
  const baseSin = Math.sin(baseRad);
  const follow = clamp(contourFollow, 0, 1);

  for (let p = 0; p < n; p++) {
    const a = sxx[p];
    const b = sxy[p];
    const c = syy[p];
    const trace = a + c;
    const diff = a - c;
    const disc = Math.sqrt(diff * diff + 4 * b * b);
    const coh = trace > 1e-6 ? clamp(disc / trace, 0, 1) : 0;

    // Eigenvector of smaller eigenvalue = tangent along contour
    const gradAngle = 0.5 * Math.atan2(2 * b, diff);
    const tanAngle = gradAngle + Math.PI * 0.5;
    let cx = Math.cos(tanAngle);
    let cy = Math.sin(tanAngle);

    // Align orientation hemisphere consistently with base hatch angle
    if (cx * baseCos + cy * baseSin < 0) {
      cx = -cx;
      cy = -cy;
    }

    const w = follow * smoothstep(0.06, 0.45, coh * Math.min(1, trace * 18));
    const fx = baseCos * (1 - w) + cx * w;
    const fy = baseSin * (1 - w) + cy * w;
    const len = Math.hypot(fx, fy) || 1;
    tx[p] = fx / len;
    ty[p] = fy / len;
    let ang = Math.atan2(ty[p], tx[p]);
    if (ang < 0) ang += Math.PI;
    flowAngle[p] = ang;
  }

  return { tx, ty, gradMag, flowAngle };
}

export interface WetBrushSimInput {
  width: number;
  height: number;
  paperHeight: Float32Array;
  dryPigmentRgb: Uint8ClampedArray;
  dryDeposit: Float32Array;
  wetPigmentRgb: Uint8ClampedArray;
  wetDeposit: Float32Array;
  waterMap: Float32Array;
  wetEdgeRing: Float32Array;
  impastoHeight: Float32Array;
  medium: PastelMedium;
  waterLoad: number;
  /** Optional bounding box [x0..x1] × [y0..y1] (inclusive) for fast local manual wet brush updates. */
  bounds?: { x0: number; y0: number; x1: number; y1: number };
  /** Optional per-pixel freshly applied water impulse (defaults to `waterMap`). */
  impulseWater?: Float32Array;
  /** Optional per-pixel target wet RGB (from calibrated wet swatches). */
  wetColorHintRgb?: Uint8ClampedArray;
}

/**
 * Physical wet-brush dissolution, valley-seeking capillary flow, and drying backrun edge darkening.
 * Operates in-place over `bounds` (or the entire canvas) so both global washes and interactive
 * manual Wet Brush strokes share identical pigment physics.
 */
export function applyWetBrushSimulation(input: WetBrushSimInput): void {
  const {
    width,
    height,
    paperHeight,
    dryPigmentRgb,
    dryDeposit,
    wetPigmentRgb,
    wetDeposit,
    waterMap,
    wetEdgeRing,
    impastoHeight,
    medium,
    bounds,
    impulseWater,
    wetColorHintRgb,
  } = input;

  if (width <= 0 || height <= 0) return;

  const waterLoad = clamp(input.waterLoad, 0.05, 1.0);
  const solubility = getMediumSolubility(medium);

  const x0 = clamp(Math.floor(bounds?.x0 ?? 0), 0, width - 1);
  const y0 = clamp(Math.floor(bounds?.y0 ?? 0), 0, height - 1);
  const x1 = clamp(Math.ceil(bounds?.x1 ?? width - 1), x0, width - 1);
  const y1 = clamp(Math.ceil(bounds?.y1 ?? height - 1), y0, height - 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const bn = bw * bh;

  // Step 1: Dissolve dry pigment into the wet wash buffer where water is present
  let anyWet = false;
  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const p = row + x;
      const wApplied = impulseWater ? impulseWater[p] : waterMap[p];
      if (wApplied <= 0.004) {
        if (waterMap[p] > 0.015 && wetDeposit[p] > 0.005) anyWet = true;
        continue;
      }
      anyWet = true;
      const dDep = dryDeposit[p];
      if (dDep > 0.004) {
        const dissolveFrac = clamp(wApplied * solubility * (0.42 + 0.58 * waterLoad), 0, 0.92);
        const lifted = dDep * dissolveFrac;
        dryDeposit[p] = Math.max(0, dDep - lifted);
        impastoHeight[p] *= 1 - dissolveFrac * 0.78;

        const j = p * 3;
        let wr: number;
        let wg: number;
        let wb: number;
        if (wetColorHintRgb && wetColorHintRgb.length === width * height * 3) {
          wr = wetColorHintRgb[j];
          wg = wetColorHintRgb[j + 1];
          wb = wetColorHintRgb[j + 2];
        } else {
          const [ar, ag, ab] = deriveWetActivatedRgb(
            dryPigmentRgb[j],
            dryPigmentRgb[j + 1],
            dryPigmentRgb[j + 2]
          );
          wr = ar;
          wg = ag;
          wb = ab;
        }

        const prevW = wetDeposit[p];
        const nextW = prevW + lifted;
        if (nextW > 1e-5) {
          const t = lifted / nextW;
          wetPigmentRgb[j] = clamp(Math.round(wetPigmentRgb[j] * (1 - t) + wr * t), 0, 255);
          wetPigmentRgb[j + 1] = clamp(Math.round(wetPigmentRgb[j + 1] * (1 - t) + wg * t), 0, 255);
          wetPigmentRgb[j + 2] = clamp(Math.round(wetPigmentRgb[j + 2] * (1 - t) + wb * t), 0, 255);
        }
        wetDeposit[p] = clamp(nextW, 0, 1.35);
      }
    }
  }

  if (!anyWet) return;

  // Step 2: Iterative valley-seeking capillary flow & pigment pooling in local scratch buffers
  const locMass = new Float32Array(bn);
  const locR = new Float32Array(bn);
  const locG = new Float32Array(bn);
  const locB = new Float32Array(bn);
  const locWater = new Float32Array(bn);

  const nextMass = new Float32Array(bn);
  const nextR = new Float32Array(bn);
  const nextG = new Float32Array(bn);
  const nextB = new Float32Array(bn);
  const nextWater = new Float32Array(bn);

  for (let ly = 0; ly < bh; ly++) {
    const gy = y0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      const gx = x0 + lx;
      const gp = gy * width + gx;
      const lp = ly * bw + lx;
      const m = wetDeposit[gp];
      locMass[lp] = m;
      locWater[lp] = waterMap[gp];
      const gj = gp * 3;
      locR[lp] = wetPigmentRgb[gj] * m;
      locG[lp] = wetPigmentRgb[gj + 1] * m;
      locB[lp] = wetPigmentRgb[gj + 2] * m;
    }
  }

  const iters = Math.round(3 + waterLoad * 7);
  const flowBaseRate = 0.2 + waterLoad * 0.34;
  const valleyGain = 3.4 + waterLoad * 1.6;
  const capillaryBleed = 0.14 * waterLoad;

  for (let iter = 0; iter < iters; iter++) {
    nextMass.fill(0);
    nextR.fill(0);
    nextG.fill(0);
    nextB.fill(0);
    nextWater.fill(0);

    for (let ly = 0; ly < bh; ly++) {
      const gy = y0 + ly;
      const lRow = ly * bw;
      const gRow = gy * width;

      for (let lx = 0; lx < bw; lx++) {
        const lp = lRow + lx;
        const m = locMass[lp];
        const w = locWater[lp];

        if (w <= 0.012) {
          nextMass[lp] += m;
          nextR[lp] += locR[lp];
          nextG[lp] += locG[lp];
          nextB[lp] += locB[lp];
          nextWater[lp] += w;
          continue;
        }

        const ph = paperHeight[gRow + x0 + lx];
        // Gather 4-neighbor valley-biased weights
        let wL = 0;
        let wR = 0;
        let wU = 0;
        let wD = 0;

        if (lx > 0) {
          const nbW = locWater[lp - 1];
          const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
          if (damp > 0) {
            const dh = ph - paperHeight[gRow + x0 + lx - 1];
            wL = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
          }
        }
        if (lx + 1 < bw) {
          const nbW = locWater[lp + 1];
          const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
          if (damp > 0) {
            const dh = ph - paperHeight[gRow + x0 + lx + 1];
            wR = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
          }
        }
        if (ly > 0) {
          const nbW = locWater[lp - bw];
          const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
          if (damp > 0) {
            const dh = ph - paperHeight[gRow - width + x0 + lx];
            wU = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
          }
        }
        if (ly + 1 < bh) {
          const nbW = locWater[lp + bw];
          const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
          if (damp > 0) {
            const dh = ph - paperHeight[gRow + width + x0 + lx];
            wD = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
          }
        }

        const sumW = wL + wR + wU + wD;
        if (sumW <= 1e-6) {
          nextMass[lp] += m;
          nextR[lp] += locR[lp];
          nextG[lp] += locG[lp];
          nextB[lp] += locB[lp];
          nextWater[lp] += w;
          continue;
        }

        // Peaks drain faster than deep valleys so pigment settles in paper grooves
        const valleyRetention = 0.58 + 0.42 * ph;
        const outFrac = clamp(flowBaseRate * w * valleyRetention, 0, 0.62);
        const keepFrac = 1 - outFrac;

        nextMass[lp] += m * keepFrac;
        nextR[lp] += locR[lp] * keepFrac;
        nextG[lp] += locG[lp] * keepFrac;
        nextB[lp] += locB[lp] * keepFrac;

        const waterOutFrac = outFrac * 0.35;
        nextWater[lp] += w * (1 - waterOutFrac);

        const invSum = 1 / sumW;
        const send = (nbIdx: number, weight: number) => {
          if (weight <= 0) return;
          const share = weight * invSum;
          const f = outFrac * share;
          nextMass[nbIdx] += m * f;
          nextR[nbIdx] += locR[lp] * f;
          nextG[nbIdx] += locG[lp] * f;
          nextB[nbIdx] += locB[lp] * f;
          nextWater[nbIdx] += w * waterOutFrac * share;
        };

        send(lp - 1, wL);
        send(lp + 1, wR);
        send(lp - bw, wU);
        send(lp + bw, wD);
      }
    }

    locMass.set(nextMass);
    locR.set(nextR);
    locG.set(nextG);
    locB.set(nextB);
    locWater.set(nextWater);
  }

  // Write settled wash back to full buffers + Step 3: Compute drying edge darkening (backrun blooms)
  for (let ly = 0; ly < bh; ly++) {
    const gy = y0 + ly;
    const lRow = ly * bw;
    const gRow = gy * width;
    for (let lx = 0; lx < bw; lx++) {
      const lp = lRow + lx;
      const gp = gRow + x0 + lx;
      const m = clamp(locMass[lp], 0, 1.35);
      wetDeposit[gp] = m;
      waterMap[gp] = clamp(locWater[lp], 0, 1);
      if (m > 1e-4) {
        const gj = gp * 3;
        wetPigmentRgb[gj] = clamp(Math.round(locR[lp] / m), 0, 255);
        wetPigmentRgb[gj + 1] = clamp(Math.round(locG[lp] / m), 0, 255);
        wetPigmentRgb[gj + 2] = clamp(Math.round(locB[lp] / m), 0, 255);
      }
    }
  }

  for (let ly = 0; ly < bh; ly++) {
    const gy = y0 + ly;
    const gRow = gy * width;
    for (let lx = 0; lx < bw; lx++) {
      const gx = x0 + lx;
      const gp = gRow + gx;
      const w = waterMap[gp];
      const m = wetDeposit[gp];
      if (w <= 0.02 || m <= 0.015) {
        wetEdgeRing[gp] *= 0.85;
        continue;
      }

      const wL = gx > 0 ? waterMap[gp - 1] : w;
      const wR = gx + 1 < width ? waterMap[gp + 1] : w;
      const wU = gy > 0 ? waterMap[gp - width] : w;
      const wD = gy + 1 < height ? waterMap[gp + width] : w;

      const minNbW = Math.min(wL, wR, wU, wD);
      const meanNbW = (wL + wR + wU + wD) * 0.25;
      // Strong backrun ring where wet pool borders dry paper; subtle bloom along puddle density steps
      const boundaryDrop = Math.max(0, w - minNbW) * 1.45 + Math.max(0, w - meanNbW) * 0.8;

      const mL = gx > 0 ? wetDeposit[gp - 1] : m;
      const mR = gx + 1 < width ? wetDeposit[gp + 1] : m;
      const mU = gy > 0 ? wetDeposit[gp - width] : m;
      const mD = gy + 1 < height ? wetDeposit[gp + width] : m;
      const poolGrad =
        (Math.abs(m - mL) + Math.abs(m - mR) + Math.abs(m - mU) + Math.abs(m - mD)) * 0.35;

      const edgeVal = clamp(
        (boundaryDrop * 1.15 + poolGrad * 0.55) * (0.45 + 0.75 * waterLoad) * clamp(m * 1.5, 0, 1),
        0,
        1
      );
      wetEdgeRing[gp] = Math.max(wetEdgeRing[gp] * 0.65, edgeVal);
    }
  }
}

/** Combine dry and wet pigment buffers into a single preview RGB + combined deposit map. */
export function syncCombinedPigmentBuffers(
  dryPigmentRgb: Uint8ClampedArray,
  dryDeposit: Float32Array,
  wetPigmentRgb: Uint8ClampedArray,
  wetDeposit: Float32Array,
  outPigmentRgb: Uint8ClampedArray,
  outDepositMap: Float32Array
): void {
  const n = dryDeposit.length;
  for (let p = 0, j = 0; p < n; p++, j += 3) {
    const dDep = clamp(dryDeposit[p], 0, 1);
    const wDep = clamp(wetDeposit[p], 0, 1);
    const total = clamp(dDep + wDep * (1 - dDep), 0, 1);
    outDepositMap[p] = total;
    if (wDep <= 0.001) {
      outPigmentRgb[j] = dryPigmentRgb[j];
      outPigmentRgb[j + 1] = dryPigmentRgb[j + 1];
      outPigmentRgb[j + 2] = dryPigmentRgb[j + 2];
    } else if (dDep <= 0.001) {
      outPigmentRgb[j] = wetPigmentRgb[j];
      outPigmentRgb[j + 1] = wetPigmentRgb[j + 1];
      outPigmentRgb[j + 2] = wetPigmentRgb[j + 2];
    } else {
      const wVis = wDep * (1 - dDep);
      const invSum = 1 / Math.max(1e-5, dDep + wVis);
      outPigmentRgb[j] = clamp(Math.round((dryPigmentRgb[j] * dDep + wetPigmentRgb[j] * wVis) * invSum), 0, 255);
      outPigmentRgb[j + 1] = clamp(Math.round((dryPigmentRgb[j + 1] * dDep + wetPigmentRgb[j + 1] * wVis) * invSum), 0, 255);
      outPigmentRgb[j + 2] = clamp(Math.round((dryPigmentRgb[j + 2] * dDep + wetPigmentRgb[j + 2] * wVis) * invSum), 0, 255);
    }
  }
}

/** Main DSP entry point: synthesize Neocolor II, Soft/Chalk Pastel, or Oil Pastel artwork. */
export function generatePastelChalk(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: PastelChalkParams
): PastelChalkResult {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const n = safeW * safeH;

  if (n === 0) {
    return {
      width: 0,
      height: 0,
      medium: params.medium,
      compositeRgba: new Uint8ClampedArray(0),
      pigmentRgb: new Uint8ClampedArray(0),
      dryPigmentRgb: new Uint8ClampedArray(0),
      dryDeposit: new Float32Array(0),
      wetPigmentRgb: new Uint8ClampedArray(0),
      wetDeposit: new Float32Array(0),
      waterMap: new Float32Array(0),
      wetEdgeRing: new Float32Array(0),
      paperHeight: new Float32Array(0),
      depositMap: new Float32Array(0),
      impastoHeight: new Float32Array(0),
      flowAngle: new Float32Array(0),
      stickMap: new Uint8Array(0),
      sticks: [],
      preflight: {
        medium: params.medium,
        paperType: params.paperType,
        physicalWidthMm: Math.round(params.drawingWidthIn * 254) / 10,
        physicalHeightMm: Math.round(params.drawingWidthIn * 254) / 10,
        effectiveStrokeWidthPx: params.strokeWidth,
        effectiveStrokeLengthPx: params.strokeLength,
        stickWidthMm: params.stickTipWidthMm,
        strokeLengthMm: params.strokeLengthMm,
        pigmentCoveragePct: 0,
        wetWashCoveragePct: 0,
        paperShowThroughPct: 100,
        strokeCount: 0,
        stickCount: 0,
        fugitiveStickCount: 0,
        status: 'safe',
        warnings: [],
      },
    };
  }

  const physMetrics = resolvePhysicalStrokeMetrics(safeW, params);

  const paperHeight = buildPaperHeightmap(
    safeW,
    safeH,
    params.paperType,
    physMetrics.effectivePaperScale,
    params.seed
  );

  const effectiveWaterWash =
    params.medium === 'oil-pastel' ? 0 : clamp(params.waterWash ?? 0, 0, 1);

  const { sticks, stickMap, secondStickMap, secondStickProb, tunedRgb } = matchNeocolorStickBox(
    rgba,
    safeW,
    safeH,
    params.stickCount,
    params.disabledStickCodes ?? [],
    params.medium,
    params.vibrancy,
    params.chalkiness,
    effectiveWaterWash,
    params.calibratedPalette
  );

  const { tx, ty, gradMag, flowAngle } = computeStrokeFlowField(
    tunedRgb,
    safeW,
    safeH,
    params.contourFollow,
    params.strokeAngleDeg
  );

  // Separate dry pigment accumulation layer + wet wash buffers
  const paperRgb = hexToRgb(params.paperHex);
  const dryPigmentR = new Float32Array(n);
  const dryPigmentG = new Float32Array(n);
  const dryPigmentB = new Float32Array(n);
  const dryDeposit = new Float32Array(n);
  const impastoHeight = new Float32Array(n);
  const toothCap = new Float32Array(n);

  const isOil = params.medium === 'oil-pastel';
  const isNeocolor = params.medium === 'neocolor-ii';
  const baseWidth = physMetrics.effectiveStrokeWidthPx;
  const baseLength = physMetrics.effectiveStrokeLengthPx;
  const pressure = clamp(params.pressure, 0.2, 1.0);
  const toothStrength = clamp(params.toothStrength, 0, 1);

  // Valley threshold: soft chalk skips valleys most, Neocolor II wax sits in between, oil fills deepest
  const valleyCut = isOil
    ? toothStrength * (0.54 - 0.34 * pressure)
    : isNeocolor
      ? toothStrength * (0.64 - 0.38 * pressure)
      : toothStrength * (0.76 - 0.42 * pressure);

  for (let p = 0; p < n; p++) {
    const ph = paperHeight[p];
    const shade = 1 + (ph - 0.5) * (0.08 + toothStrength * 0.24);
    dryPigmentR[p] = clamp(paperRgb.r * shade, 0, 255);
    dryPigmentG[p] = clamp(paperRgb.g * shade, 0, 255);
    dryPigmentB[p] = clamp(paperRgb.b * shade, 0, 255);

    if (toothStrength <= 0.001) {
      toothCap[p] = 1.0;
    } else {
      const accept = smoothstep(valleyCut - 0.14, valleyCut + 0.24, ph);
      const packFactor = isOil ? 0.35 : isNeocolor ? 0.27 : 0.18;
      const valleyResistance = toothStrength * (1 - packFactor * pressure * pressure);
      toothCap[p] = clamp(1 - valleyResistance * (1 - accept), 0, 1);
    }
  }

  // Pre-compute rendered dry & wet pigment RGB for each active Neocolor II stick.
  // When trueStickColor is enabled, deposit exact listed (or calibrated) hex RGB without tinting.
  const stickRenderRgb: Array<[number, number, number]> = params.trueStickColor
    ? sticks.map((st) => [st.r, st.g, st.b])
    : sticks.map((st) =>
        tunePigmentRgb(st.r, st.g, st.b, params.medium, params.vibrancy, params.chalkiness)
      );

  const stickWetRenderRgb: Array<[number, number, number]> = params.trueStickColor
    ? sticks.map((st) => [st.wetR, st.wetG, st.wetB])
    : sticks.map((st) =>
        tunePigmentRgb(st.wetR, st.wetG, st.wetB, params.medium, params.vibrancy, params.chalkiness * 0.4)
      );

  // Build per-pixel wet color hint buffer for wash dissolution (uses calibrated wet swatches when available)
  const wetColorHintRgb = new Uint8ClampedArray(n * 3);
  for (let p = 0, j = 0; p < n; p++, j += 3) {
    const wRgb = stickWetRenderRgb[stickMap[p]] ?? stickWetRenderRgb[0];
    if (wRgb) {
      wetColorHintRgb[j] = clamp(Math.round(wRgb[0]), 0, 255);
      wetColorHintRgb[j + 1] = clamp(Math.round(wRgb[1]), 0, 255);
      wetColorHintRgb[j + 2] = clamp(Math.round(wRgb[2]), 0, 255);
    }
  }

  // Resolve pigment & stick index from the Caran d'Ache Neocolor II Box of 30 sticks with two-stick optical layering.
  const pickStickAt = (
    p: number,
    passIdx: number,
    jitterSeed: number
  ): { stickIdx: number; r: number; g: number; b: number } => {
    const prob2 = secondStickProb[p] / 255;
    let useSecond = false;
    if (prob2 > 0.01) {
      const roll = hash01(p, jitterSeed, 211);
      const threshold = passIdx === 0 ? Math.min(0.65, prob2 * 1.45) : passIdx === 1 ? prob2 * 0.75 : 0;
      useSecond = roll < threshold;
    }
    const stickIdx = useSecond ? secondStickMap[p] : stickMap[p];
    const rgb = stickRenderRgb[stickIdx] ?? stickRenderRgb[0];
    if (!rgb) return { stickIdx: 0, r: paperRgb.r, g: paperRgb.g, b: paperRgb.b };
    return { stickIdx, r: rgb[0], g: rgb[1], b: rgb[2] };
  };

  // Precompute per-stick angle overrides and automatic color-spread rotations
  const colorSpreadDeg = clamp(params.colorAngleSpreadDeg ?? 0, 0, 90);
  const stickOverrides = params.stickAngles ?? {};
  const stickHasAngleOverride = new Uint8Array(sticks.length);
  const stickOverrideCos = new Float32Array(sticks.length);
  const stickOverrideSin = new Float32Array(sticks.length);
  const stickOffsetCos = new Float32Array(sticks.length).fill(1);
  const stickOffsetSin = new Float32Array(sticks.length);
  let hasPerStickAngles = colorSpreadDeg > 0.01 && sticks.length > 1;

  for (let c = 0; c < sticks.length; c++) {
    const overrideDeg = stickOverrides[sticks[c].code];
    if (typeof overrideDeg === 'number' && Number.isFinite(overrideDeg)) {
      const rad = (normalizeStrokeAngleDeg(overrideDeg) * Math.PI) / 180;
      stickHasAngleOverride[c] = 1;
      stickOverrideCos[c] = Math.cos(rad);
      stickOverrideSin[c] = Math.sin(rad);
      hasPerStickAngles = true;
    } else if (colorSpreadDeg > 0.01 && sticks.length > 1) {
      const offDeg = computeAutoStickAngleOffsetDeg(c, sticks.length, colorSpreadDeg);
      const rad = (offDeg * Math.PI) / 180;
      stickOffsetCos[c] = Math.cos(rad);
      stickOffsetSin[c] = Math.sin(rad);
    }
  }

  // Update flowAngle & smudge vectors when per-stick angles or color angle spread are active
  let smudgeTx = tx;
  let smudgeTy = ty;
  let effectiveFlowAngle = flowAngle;
  if (hasPerStickAngles && sticks.length > 0) {
    smudgeTx = new Float32Array(n);
    smudgeTy = new Float32Array(n);
    effectiveFlowAngle = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const sIdx = stickMap[p];
      let dx: number;
      let dy: number;
      if (stickHasAngleOverride[sIdx]) {
        dx = stickOverrideCos[sIdx];
        dy = stickOverrideSin[sIdx];
      } else {
        const oc = stickOffsetCos[sIdx];
        const os = stickOffsetSin[sIdx];
        dx = tx[p] * oc - ty[p] * os;
        dy = tx[p] * os + ty[p] * oc;
      }
      smudgeTx[p] = dx;
      smudgeTy[p] = dy;
      let ang = Math.atan2(dy, dx);
      if (ang < 0) ang += Math.PI;
      effectiveFlowAngle[p] = ang;
    }
  }

  let strokeCount = 0;

  // Deposit one oriented pastel stick stroke centered at (cx, cy)
  const stampPastelStroke = (
    cx: number,
    cy: number,
    dirX: number,
    dirY: number,
    halfLen: number,
    halfW: number,
    pr: number,
    pg: number,
    pb: number,
    strokePressure: number,
    strokeId: number
  ): void => {
    const perpX = -dirY;
    const perpY = dirX;
    const padX = Math.ceil((Math.abs(dirX) * halfLen + Math.abs(dirY) * halfW) * 1.03) + 1;
    const padY = Math.ceil((Math.abs(dirY) * halfLen + Math.abs(dirX) * halfW) * 1.03) + 1;
    const x0 = Math.max(0, Math.floor(cx - padX));
    const x1 = Math.min(safeW - 1, Math.ceil(cx + padX));
    const y0 = Math.max(0, Math.floor(cy - padY));
    const y1 = Math.min(safeH - 1, Math.ceil(cy + padY));

    const invHalfLen = 1 / Math.max(1, halfLen);
    const invHalfW = 1 / Math.max(0.75, halfW);
    const phaseA = hash01(strokeId, params.seed, 307) * Math.PI * 2;
    const phaseB = hash01(strokeId, params.seed, 313) * Math.PI * 2;

    const dryCutoff = isOil
      ? (1 - strokePressure * 0.78) * toothStrength * 0.56
      : isNeocolor
        ? (1 - strokePressure * 0.75) * toothStrength * 0.70
        : (1 - strokePressure * 0.72) * toothStrength * 0.86;

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const row = y * safeW;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const u = (dx * dirX + dy * dirY) * invHalfLen;
        const v = (dx * perpX + dy * perpY) * invHalfW;
        const absU = Math.abs(u);
        const absV = Math.abs(v);
        if (absU > 1.02 || absV > 1.02) continue;

        const corner = Math.max(0, absU - 0.62) / 0.38;
        const tipFade = 1 - corner * corner;
        if (tipFade <= 0.01) continue;

        const edgeFade = smoothstep(1.02, isOil ? 0.72 : isNeocolor ? 0.64 : 0.55, absV);
        const p = row + x;
        const cap = toothCap[p];
        if (cap <= 0.015) continue;
        const ph = paperHeight[p];

        const striation =
          0.5 +
          0.32 * Math.sin(v * 9.5 + phaseA + u * 0.8) +
          0.18 * Math.cos(v * 19.0 + phaseB);

        if (isOil) {
          const toothMask = smoothstep(dryCutoff - 0.14, dryCutoff + 0.22, ph + (1 - absU) * 0.08);
          const waxCoverage = clamp(
            edgeFade * tipFade * (1 - toothStrength * (1 - toothMask)) * (0.68 + 0.32 * striation) * (0.55 + 0.45 * strokePressure),
            0,
            0.96
          );
          if (waxCoverage <= 0.02) continue;

          const prevDep = dryDeposit[p];
          const colorBlend = prevDep < 0.02 ? 1.0 : waxCoverage;
          const invC = 1 - colorBlend;
          dryPigmentR[p] = dryPigmentR[p] * invC + pr * colorBlend;
          dryPigmentG[p] = dryPigmentG[p] * invC + pg * colorBlend;
          dryPigmentB[p] = dryPigmentB[p] * invC + pb * colorBlend;

          dryDeposit[p] = Math.min(cap, prevDep + (cap - prevDep) * waxCoverage * 0.78);

          const edgeBead = 0.55 + 0.45 * smoothstep(0.45, 0.9, absV) * (1 - smoothstep(0.9, 1.02, absV));
          const ridge = waxCoverage * (0.55 + 0.45 * striation) * edgeBead * cap;
          impastoHeight[p] = Math.min(1.6, impastoHeight[p] * 0.72 + ridge * 0.85);
        } else if (isNeocolor) {
          // Neocolor II water-soluble wax: creamy, dense satin laydown with subtle wax tooth catch
          const tailDepletion = 1 - Math.max(0, u) * 0.16;
          const waxGrain = ph * 0.84 + striation * 0.16;
          const toothCatch = smoothstep(dryCutoff - 0.13, dryCutoff + 0.22, waxGrain * tailDepletion);
          const coverage = clamp(
            edgeFade * tipFade * (1 - toothStrength * (1 - toothCatch)) * (0.76 + 0.24 * striation) * (0.52 + 0.48 * strokePressure),
            0,
            0.94
          );
          if (coverage <= 0.02) continue;

          const prevDep = dryDeposit[p];
          const colorBlend = prevDep < 0.02 ? 1.0 : coverage;
          const invC = 1 - colorBlend;
          dryPigmentR[p] = dryPigmentR[p] * invC + pr * colorBlend;
          dryPigmentG[p] = dryPigmentG[p] * invC + pg * colorBlend;
          dryPigmentB[p] = dryPigmentB[p] * invC + pb * colorBlend;

          dryDeposit[p] = Math.min(cap, prevDep + (cap - prevDep) * coverage * 0.76);
          const ridge = coverage * (0.65 + 0.35 * striation) * cap;
          impastoHeight[p] = Math.min(1.1, impastoHeight[p] * 0.78 + ridge * 0.45);
        } else {
          // Soft / chalk pastel: dry pigment catches raised paper peaks, skipping deep valleys
          const tailDepletion = 1 - Math.max(0, u) * 0.28;
          const chalkGrain = ph * 0.8 + striation * 0.2;
          const toothCatch = smoothstep(
            dryCutoff - 0.12,
            dryCutoff + 0.22,
            chalkGrain * tailDepletion
          );
          const dryOpacity = clamp(
            edgeFade * tipFade * (1 - toothStrength * (1 - toothCatch)) * (0.45 + 0.55 * strokePressure),
            0,
            0.9
          );
          if (dryOpacity <= 0.02) continue;

          const prevDep = dryDeposit[p];
          const colorBlend = prevDep < 0.02 ? 1.0 : dryOpacity;
          const invC = 1 - colorBlend;
          dryPigmentR[p] = dryPigmentR[p] * invC + pr * colorBlend;
          dryPigmentG[p] = dryPigmentG[p] * invC + pg * colorBlend;
          dryPigmentB[p] = dryPigmentB[p] * invC + pb * colorBlend;

          dryDeposit[p] = Math.min(cap, prevDep + (cap - prevDep) * dryOpacity * 0.72);
          impastoHeight[p] = Math.min(1, impastoHeight[p] + dryOpacity * 0.35 * cap);
        }
      }
    }
  };

  const passes: Array<{
    stepMult: number;
    widthMult: number;
    lenMult: number;
    pressureMult: number;
    detailOnly: boolean;
  }> = [
    {
      stepMult: 1.05,
      widthMult: 1.45,
      lenMult: 1.3,
      pressureMult: isOil ? 0.78 : isNeocolor ? 0.72 : 0.62,
      detailOnly: false,
    },
    {
      stepMult: 0.68,
      widthMult: 1.0,
      lenMult: 1.0,
      pressureMult: 1.0,
      detailOnly: false,
    },
    {
      stepMult: 0.55,
      widthMult: 0.58,
      lenMult: 0.68,
      pressureMult: isOil ? 1.15 : isNeocolor ? 1.1 : 1.08,
      detailOnly: true,
    },
  ];

  for (let passIdx = 0; passIdx < passes.length; passIdx++) {
    const pass = passes[passIdx];
    const stepX = Math.max(2.2, baseWidth * pass.stepMult);
    const stepY = Math.max(2.2, baseWidth * pass.stepMult);
    const cols = Math.ceil(safeW / stepX);
    const rows = Math.ceil(safeH / stepY);
    const totalCells = cols * rows;

    const primeStep = 7919;
    let perm = (params.seed * 31 + passIdx * 997) % Math.max(1, totalCells);

    for (let idx = 0; idx < totalCells; idx++) {
      perm = (perm + primeStep) % totalCells;
      const gx = perm % cols;
      const gy = (perm / cols) | 0;

      const jx = (hash01(gx, gy, params.seed + passIdx * 41 + 3) - 0.5) * stepX * 0.85;
      const jy = (hash01(gx, gy, params.seed + passIdx * 41 + 9) - 0.5) * stepY * 0.85;
      const cx = clamp((gx + 0.5) * stepX + jx, 0, safeW - 1);
      const cy = clamp((gy + 0.5) * stepY + jy, 0, safeH - 1);
      const p = (cy | 0) * safeW + (cx | 0);

      if (pass.detailOnly) {
        const lum = (0.2126 * tunedRgb[p * 3] + 0.7152 * tunedRgb[p * 3 + 1] + 0.0722 * tunedRgb[p * 3 + 2]) / 255;
        if (gradMag[p] < 0.22 && lum < 0.74) continue;
      }

      const { stickIdx, r: pr, g: pg, b: pb } = pickStickAt(p, passIdx, passIdx * 101 + idx);

      let baseDirX = tx[p];
      let baseDirY = ty[p];
      if (hasPerStickAngles && stickIdx < sticks.length) {
        if (stickHasAngleOverride[stickIdx]) {
          baseDirX = stickOverrideCos[stickIdx];
          baseDirY = stickOverrideSin[stickIdx];
        } else {
          const oc = stickOffsetCos[stickIdx];
          const os = stickOffsetSin[stickIdx];
          baseDirX = tx[p] * oc - ty[p] * os;
          baseDirY = tx[p] * os + ty[p] * oc;
        }
      }

      const jitterAng = (hash01(gx, gy, params.seed + passIdx * 53 + 19) - 0.5) * 0.16;
      const ca = Math.cos(jitterAng);
      const sa = Math.sin(jitterAng);
      const dirX = baseDirX * ca - baseDirY * sa;
      const dirY = baseDirX * sa + baseDirY * ca;

      const lenVar = 0.75 + hash01(gx, gy, params.seed + passIdx * 61 + 23) * 0.5;
      const wVar = 0.82 + hash01(gx, gy, params.seed + passIdx * 67 + 29) * 0.36;
      const halfLen = Math.max(1.8, baseLength * pass.lenMult * lenVar * 0.5);
      const halfW = Math.max(1.0, baseWidth * pass.widthMult * wVar * 0.5);
      const effPressure = clamp(pressure * pass.pressureMult, 0.15, 1.0);

      stampPastelStroke(
        cx,
        cy,
        dirX,
        dirY,
        halfLen,
        halfW,
        pr,
        pg,
        pb,
        effPressure,
        strokeCount
      );
      strokeCount++;
    }
  }

  // Dry pigment chamois smudging (soft-pastel & Neocolor II dry blending)
  const dryPigmentRgb = new Uint8ClampedArray(n * 3);

  if (!isOil && params.smudgeAmount > 0.01) {
    const smudge = clamp(params.smudgeAmount, 0, 1) * (isNeocolor ? 0.65 : 1.0);
    const smudgeDist = 1.5 + smudge * 4.5;

    for (let y = 0; y < safeH; y++) {
      const row = y * safeW;
      for (let x = 0; x < safeW; x++) {
        const p = row + x;
        const dx = smudgeTx[p] * smudgeDist;
        const dy = smudgeTy[p] * smudgeDist;

        let accR = dryPigmentR[p] * 0.36;
        let accG = dryPigmentG[p] * 0.36;
        let accB = dryPigmentB[p] * 0.36;
        let wSum = 0.36;

        const taps: Array<[number, number]> = [
          [-1.0, 0.12],
          [-0.5, 0.2],
          [0.5, 0.2],
          [1.0, 0.12],
        ];
        for (let t = 0; t < taps.length; t++) {
          const sx = clamp(Math.round(x + dx * taps[t][0]), 0, safeW - 1);
          const sy = clamp(Math.round(y + dy * taps[t][0]), 0, safeH - 1);
          const sp = sy * safeW + sx;
          if (dryDeposit[sp] < 0.03) continue;
          const colorDiff =
            Math.abs(dryPigmentR[sp] - dryPigmentR[p]) +
            Math.abs(dryPigmentG[sp] - dryPigmentG[p]) +
            Math.abs(dryPigmentB[sp] - dryPigmentB[p]);
          const edgeKeep = colorDiff < 140 ? 1 : 0.22;
          const wt = taps[t][1] * edgeKeep;
          accR += dryPigmentR[sp] * wt;
          accG += dryPigmentG[sp] * wt;
          accB += dryPigmentB[sp] * wt;
          wSum += wt;
        }

        const blend = smudge * 0.78 * (0.35 + 0.65 * dryDeposit[p]);
        const invB = 1 - blend;
        const j = p * 3;
        dryPigmentRgb[j] = clamp(Math.round(dryPigmentR[p] * invB + (accR / wSum) * blend), 0, 255);
        dryPigmentRgb[j + 1] = clamp(Math.round(dryPigmentG[p] * invB + (accG / wSum) * blend), 0, 255);
        dryPigmentRgb[j + 2] = clamp(Math.round(dryPigmentB[p] * invB + (accB / wSum) * blend), 0, 255);
      }
    }
  } else {
    for (let p = 0, j = 0; p < n; p++, j += 3) {
      dryPigmentRgb[j] = clamp(Math.round(dryPigmentR[p]), 0, 255);
      dryPigmentRgb[j + 1] = clamp(Math.round(dryPigmentG[p]), 0, 255);
      dryPigmentRgb[j + 2] = clamp(Math.round(dryPigmentB[p]), 0, 255);
    }
  }

  // Wet / dissolved wash buffers (separate from dry pigment so manual wet-brush painting & global washes layer naturally)
  const wetPigmentRgb = new Uint8ClampedArray(n * 3);
  const wetDeposit = new Float32Array(n);
  const waterMap = new Float32Array(n);
  const wetEdgeRing = new Float32Array(n);

  if (effectiveWaterWash > 0.01) {
    // Organic brush-wash field modulated by low-frequency noise so global wash has authentic hand-brushed puddles & edges
    const noiseScale = 0.022 / Math.max(0.5, physMetrics.effectivePaperScale * 0.65);
    for (let y = 0; y < safeH; y++) {
      const row = y * safeW;
      for (let x = 0; x < safeW; x++) {
        const p = row + x;
        const brushVar =
          valueNoise2D(x * noiseScale, y * noiseScale, params.seed + 503) * 0.65 +
          valueNoise2D(x * noiseScale * 2.3, y * noiseScale * 2.3, params.seed + 521) * 0.35;
        // At low waterWash, selectively wets broad puddles leaving dry highlights; at high waterWash, wets across the sheet
        const thresh = (1 - effectiveWaterWash) * 0.68;
        const localW = smoothstep(thresh - 0.14, thresh + 0.22, brushVar) * clamp(effectiveWaterWash * 1.15, 0, 1);
        waterMap[p] = localW;
      }
    }

    applyWetBrushSimulation({
      width: safeW,
      height: safeH,
      paperHeight,
      dryPigmentRgb,
      dryDeposit,
      wetPigmentRgb,
      wetDeposit,
      waterMap,
      wetEdgeRing,
      impastoHeight,
      medium: params.medium,
      waterLoad: params.waterLoad ?? 0.55,
      wetColorHintRgb,
    });
  }

  const combinedPigmentRgb = new Uint8ClampedArray(n * 3);
  const depositMap = new Float32Array(n);
  syncCombinedPigmentBuffers(
    dryPigmentRgb,
    dryDeposit,
    wetPigmentRgb,
    wetDeposit,
    combinedPigmentRgb,
    depositMap
  );

  const outRgba = compositePastelSurface(
    dryPigmentRgb,
    paperHeight,
    dryDeposit,
    impastoHeight,
    safeW,
    safeH,
    params.medium,
    params.paperHex,
    toothStrength,
    params.impastoRelief,
    {
      wetPigmentRgb,
      wetDeposit,
      wetEdgeRing,
    }
  );

  // Compute pigment coverage, wet wash coverage & paper show-through metrics
  let sumDeposit = 0;
  let barePaperPixels = 0;
  let wetPixels = 0;
  for (let p = 0; p < n; p++) {
    sumDeposit += depositMap[p];
    if (depositMap[p] < 0.35) barePaperPixels++;
    if (wetDeposit[p] > 0.08) wetPixels++;
  }
  const pigmentCoveragePct = Math.round((sumDeposit / n) * 1000) / 10;
  const wetWashCoveragePct = Math.round((wetPixels / n) * 1000) / 10;
  const paperShowThroughPct = Math.round((barePaperPixels / n) * 1000) / 10;
  const physicalWidthMm = Math.round(Math.max(20, params.drawingWidthIn * 25.4) * 10) / 10;
  const physicalHeightMm = Math.round(physicalWidthMm * (safeH / safeW) * 10) / 10;

  const fugitiveSticks = sticks.filter((s) => s.lightfastness === 1);
  const warnings: string[] = [];
  let status: PastelPreflight['status'] = 'safe';
  if (params.medium === 'soft-pastel' && pressure > 0.92 && toothStrength > 0.25) {
    warnings.push(
      'Very heavy soft-pastel pressure fills the paper tooth completely — lower pressure slightly to let toned paper breathe.'
    );
    status = 'caution';
  }
  if (isOil && params.paperType === 'sanded' && toothStrength > 0.75) {
    warnings.push(
      'Coarse sanded board chews through soft oil-pastel sticks rapidly; Cold-Press Rag or Woven Canvas gives smoother buttery drags.'
    );
    status = 'caution';
  }
  if (isNeocolor && effectiveWaterWash > 0.2 && params.paperType === 'laid') {
    warnings.push(
      'Thin laid Ingres paper buckles under wet Neocolor II washes — switch to 300gsm Cold-Press Rag or UArt Sanded board for wet brushing.'
    );
    status = 'caution';
  }
  if (fugitiveSticks.length > 0) {
    warnings.push(
      `${fugitiveSticks.length} ★ (Good / lower lightfastness) stick${fugitiveSticks.length === 1 ? '' : 's'} used (${fugitiveSticks.slice(0, 3).map((s) => `${s.code} ${s.name}`).join(', ')}${fugitiveSticks.length > 3 ? '…' : ''}) — use the Archival filter if framing in bright light.`
    );
    status = 'caution';
  }

  return {
    width: safeW,
    height: safeH,
    medium: params.medium,
    compositeRgba: outRgba,
    pigmentRgb: combinedPigmentRgb,
    dryPigmentRgb,
    dryDeposit,
    wetPigmentRgb,
    wetDeposit,
    waterMap,
    wetEdgeRing,
    paperHeight,
    depositMap,
    impastoHeight,
    flowAngle: effectiveFlowAngle,
    stickMap,
    sticks,
    preflight: {
      medium: params.medium,
      paperType: params.paperType,
      physicalWidthMm,
      physicalHeightMm,
      effectiveStrokeWidthPx: Math.round(physMetrics.effectiveStrokeWidthPx * 10) / 10,
      effectiveStrokeLengthPx: Math.round(physMetrics.effectiveStrokeLengthPx * 10) / 10,
      stickWidthMm: physMetrics.stickWidthMm,
      strokeLengthMm: physMetrics.strokeLengthMm,
      pigmentCoveragePct,
      wetWashCoveragePct,
      paperShowThroughPct,
      strokeCount,
      stickCount: sticks.length,
      fugitiveStickCount: fugitiveSticks.length,
      status,
      warnings,
    },
  };
}

export interface WetCompositeBuffers {
  wetPigmentRgb: Uint8ClampedArray;
  wetDeposit: Float32Array;
  wetEdgeRing: Float32Array;
}

/**
 * Fast surface compositing pass: layers dissolved wet wash (with valley granulation
 * and drying backrun edge darkening) under dry pastel pigment over toned paper + raking-light relief.
 */
export function compositePastelSurface(
  dryPigmentRgb: Uint8ClampedArray,
  paperHeight: Float32Array,
  dryDeposit: Float32Array,
  impastoHeight: Float32Array,
  width: number,
  height: number,
  medium: PastelMedium,
  paperHex: string,
  toothStrengthRaw: number,
  impastoReliefRaw: number,
  wetBuffers?: WetCompositeBuffers
): Uint8ClampedArray {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  if (n === 0) return out;

  const paperRgb = hexToRgb(paperHex);
  const toothStrength = clamp(toothStrengthRaw, 0, 1);
  const isOil = medium === 'oil-pastel';
  const isNeocolor = medium === 'neocolor-ii';
  const hasWet =
    Boolean(wetBuffers) &&
    wetBuffers!.wetDeposit.length === n &&
    wetBuffers!.wetPigmentRgb.length === n * 3;
  const wetPigmentRgb = hasWet ? wetBuffers!.wetPigmentRgb : null;
  const wetDeposit = hasWet ? wetBuffers!.wetDeposit : null;
  const wetEdgeRing = hasWet ? wetBuffers!.wetEdgeRing : null;

  const relief = isOil
    ? clamp(impastoReliefRaw, 0, 1)
    : isNeocolor
      ? clamp(impastoReliefRaw, 0, 1) * 0.55
      : 0;
  const useDirectionalRelief = isOil || (isNeocolor && relief > 0.01);
  const paperReliefW = (isOil ? 0.55 : 0.35) * toothStrength;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const yPrev = Math.max(0, y - 1) * width;
    const yNext = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const i = p * 4;
      const j = p * 3;
      const ph = paperHeight[p];
      const paperShade = 1 + (ph - 0.5) * (0.08 + toothStrength * 0.24);
      const pr = clamp(paperRgb.r * paperShade, 0, 255);
      const pg = clamp(paperRgb.g * paperShade, 0, 255);
      const pb = clamp(paperRgb.b * paperShade, 0, 255);

      // Layer 1: Wet dissolved wash staining the paper & pooling in valleys
      let surfaceR = pr;
      let surfaceG = pg;
      let surfaceB = pb;
      if (wetDeposit && wetPigmentRgb && wetEdgeRing) {
        const wDepRaw = wetDeposit[p];
        if (wDepRaw > 0.002) {
          const wDep = clamp(wDepRaw, 0, 0.96);
          const edgeDark = 1 - wetEdgeRing[p] * 0.34;
          const valleyGran = 1 - (1 - ph) * 0.14 * clamp(wDepRaw, 0, 1.2);
          const wr = wetPigmentRgb[j] * edgeDark * valleyGran;
          const wg = wetPigmentRgb[j + 1] * edgeDark * valleyGran;
          const wb = wetPigmentRgb[j + 2] * edgeDark * valleyGran;
          // Semi-translucent watercolor stain blends paper luminance with dissolved pigment
          const stainR = (pr * (wr / 255)) * 0.44 + wr * 0.56;
          const stainG = (pg * (wg / 255)) * 0.44 + wg * 0.56;
          const stainB = (pb * (wb / 255)) * 0.44 + wb * 0.56;
          const invW = 1 - wDep;
          surfaceR = pr * invW + stainR * wDep;
          surfaceG = pg * invW + stainG * wDep;
          surfaceB = pb * invW + stainB * wDep;
        }
      }

      // Layer 2: Dry pastel / wax strokes sitting on top of paper & wash
      const dDep = clamp(dryDeposit[p], 0, 1);
      const invD = 1 - dDep;
      const baseR = surfaceR * invD + dryPigmentRgb[j] * dDep;
      const baseG = surfaceG * invD + dryPigmentRgb[j + 1] * dDep;
      const baseB = surfaceB * invD + dryPigmentRgb[j + 2] * dDep;

      if (useDirectionalRelief) {
        let shade = (ph - 0.5) * (isOil ? 20 : 14) * toothStrength;
        if (relief > 0.01 || toothStrength > 0.01) {
          const xPrev = Math.max(0, x - 1);
          const xNext = Math.min(width - 1, x + 1);
          const hL = impastoHeight[row + xPrev] * relief + paperHeight[row + xPrev] * paperReliefW;
          const hR = impastoHeight[row + xNext] * relief + paperHeight[row + xNext] * paperReliefW;
          const hU = impastoHeight[yPrev + x] * relief + paperHeight[yPrev + x] * paperReliefW;
          const hD = impastoHeight[yNext + x] * relief + paperHeight[yNext + x] * paperReliefW;
          const directional = -((hR - hL) * 0.72 + (hD - hU) * 0.72);
          shade += directional * (isOil ? 36 : 26);
        }
        out[i] = clamp(Math.round(baseR + shade * 1.02), 0, 255);
        out[i + 1] = clamp(Math.round(baseG + shade), 0, 255);
        out[i + 2] = clamp(Math.round(baseB + shade * 0.94), 0, 255);
        out[i + 3] = 255;
      } else {
        const dustScale = isNeocolor ? 16 : 28;
        const dust = (ph - 0.5) * dustScale * toothStrength * (0.45 + 0.55 * dDep);
        out[i] = clamp(Math.round(baseR + dust), 0, 255);
        out[i + 1] = clamp(Math.round(baseG + dust), 0, 255);
        out[i + 2] = clamp(Math.round(baseB + dust), 0, 255);
        out[i + 3] = 255;
      }
    }
  }
  return out;
}

/** Render the active diagnostic or proof view to an RGBA pixel buffer. */
export function renderPastelViewRgba(
  result: PastelChalkResult,
  viewMode: PastelViewMode,
  paperHex: string,
  finishOpts?: { toothStrength: number; impastoRelief: number }
): Uint8ClampedArray {
  const {
    width,
    height,
    compositeRgba,
    dryPigmentRgb,
    dryDeposit,
    wetPigmentRgb,
    wetDeposit,
    waterMap,
    wetEdgeRing,
    paperHeight,
    depositMap,
    impastoHeight,
    flowAngle,
    stickMap,
    sticks,
  } = result;
  const n = width * height;
  if (n === 0) return new Uint8ClampedArray(0);

  if (viewMode === 'composite') {
    if (finishOpts && dryPigmentRgb.length === n * 3 && impastoHeight.length === n) {
      return compositePastelSurface(
        dryPigmentRgb,
        paperHeight,
        dryDeposit,
        impastoHeight,
        width,
        height,
        result.medium,
        paperHex,
        finishOpts.toothStrength,
        finishOpts.impastoRelief,
        { wetPigmentRgb, wetDeposit, wetEdgeRing }
      );
    }
    return compositeRgba;
  }

  const out = new Uint8ClampedArray(n * 4);

  if (viewMode === 'wet-wash') {
    // Diagnostic view showing dissolved wash pools over bare paper, with darkened drying edge blooms
    const paper = hexToRgb(paperHex);
    for (let p = 0, i = 0, j = 0; p < n; p++, i += 4, j += 3) {
      const wDep = clamp(wetDeposit[p], 0, 1);
      const water = clamp(waterMap[p], 0, 1);
      const ring = wetEdgeRing[p];
      if (wDep > 0.005) {
        const edgeDark = 1 - ring * 0.48;
        const wr = wetPigmentRgb[j] * edgeDark;
        const wg = wetPigmentRgb[j + 1] * edgeDark;
        const wb = wetPigmentRgb[j + 2] * edgeDark;
        out[i] = clamp(Math.round(paper.r * (1 - wDep) + wr * wDep), 0, 255);
        out[i + 1] = clamp(Math.round(paper.g * (1 - wDep) + wg * wDep), 0, 255);
        out[i + 2] = clamp(Math.round(paper.b * (1 - wDep) + wb * wDep), 0, 255);
      } else {
        // Subtle cool water tint where damp with no dissolved pigment yet
        const tint = water * 0.14;
        out[i] = clamp(Math.round(paper.r * (1 - tint) + 160 * tint), 0, 255);
        out[i + 1] = clamp(Math.round(paper.g * (1 - tint) + 200 * tint), 0, 255);
        out[i + 2] = clamp(Math.round(paper.b * (1 - tint) + 235 * tint), 0, 255);
      }
      out[i + 3] = 255;
    }
    return out;
  }

  if (viewMode === 'paper-tooth') {
    const paper = hexToRgb(paperHex);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const h = paperHeight[p];
      const shade = 0.65 + h * 0.55;
      out[i] = clamp(Math.round(paper.r * shade), 0, 255);
      out[i + 1] = clamp(Math.round(paper.g * shade), 0, 255);
      out[i + 2] = clamp(Math.round(paper.b * shade), 0, 255);
      out[i + 3] = 255;
    }
    return out;
  }

  if (viewMode === 'stroke-flow') {
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const ang = flowAngle[p] * 2;
      const dep = 0.28 + 0.72 * depositMap[p];
      const r = (0.5 + 0.5 * Math.cos(ang)) * dep;
      const g = (0.5 + 0.5 * Math.cos(ang - 2.094)) * dep;
      const b = (0.5 + 0.5 * Math.cos(ang + 2.094)) * dep;
      out[i] = clamp(Math.round(r * 255), 0, 255);
      out[i + 1] = clamp(Math.round(g * 255), 0, 255);
      out[i + 2] = clamp(Math.round(b * 255), 0, 255);
      out[i + 3] = 255;
    }
    return out;
  }

  // 'stick-map': clean flat swatch regions showing which pastel stick belongs in each area
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const st = sticks[stickMap[p]];
    if (st) {
      out[i] = st.r;
      out[i + 1] = st.g;
      out[i + 2] = st.b;
    } else {
      out[i] = 240;
      out[i + 1] = 236;
      out[i + 2] = 228;
    }
    out[i + 3] = 255;
  }
  return out;
}

/** Build printable pastel box, shopping recommendation, lightfastness & recipe notes text. */
export function buildPastelRecipeNotes(
  title: string,
  params: PastelChalkParams,
  result: PastelChalkResult
): string {
  const mediumLabel =
    params.medium === 'oil-pastel'
      ? 'Oil Pastel (Impasto)'
      : params.medium === 'neocolor-ii'
        ? 'Neocolor II (Water-Soluble Wax)'
        : 'Soft / Chalk Pastel';
  const shopping = analyzeNeocolorShopping(result.sticks);

  const lines: string[] = [
    `--- ${title.toUpperCase()} — PASTEL & CHALK STUDIO SHEET ---`,
    `Medium: ${mediumLabel} | Paper: ${params.paperType} (${params.paperHex})`,
    `Size: ${params.drawingWidthIn.toFixed(1)} in (${result.preflight.physicalWidthMm} × ${result.preflight.physicalHeightMm} mm) | Stick Tip: ${result.preflight.stickWidthMm.toFixed(1)} mm (${result.preflight.effectiveStrokeWidthPx.toFixed(1)} px) | Stroke Length: ${Math.round(result.preflight.strokeLengthMm)} mm (${result.preflight.effectiveStrokeLengthPx.toFixed(1)} px${params.physicalScaleLock ? ', Physical Scale' : ''})`,
    `Pressure: ${Math.round(params.pressure * 100)}% | Tooth: ${Math.round(params.toothStrength * 100)}% | Contour Follow: ${Math.round(params.contourFollow * 100)}% | Angle: ${Math.round(params.strokeAngleDeg)}°${(params.colorAngleSpreadDeg ?? 0) > 0 ? ` (±${Math.round((params.colorAngleSpreadDeg ?? 0) / 2)}° color spread)` : ''}${params.stickAngles && Object.keys(params.stickAngles).length > 0 ? ` | ${Object.keys(params.stickAngles).length} custom stick angle(s)` : ''}`,
    params.medium === 'oil-pastel'
      ? `Oil Impasto Relief: ${Math.round(params.impastoRelief * 100)}% | Vibrancy: ${Math.round(params.vibrancy * 100)}%${params.trueStickColor ? ' | True Stick Color: On' : ''}`
      : params.medium === 'neocolor-ii'
        ? `Water Wash: ${Math.round(params.waterWash * 100)}% (Load ${Math.round(params.waterLoad * 100)}%) | Wax Relief: ${Math.round(params.impastoRelief * 100)}% | Vibrancy: ${Math.round(params.vibrancy * 100)}%${params.trueStickColor ? ' | True Stick Color: On' : ''}`
        : `Soft Smudge: ${Math.round(params.smudgeAmount * 100)}% | Matte Chalkiness: ${Math.round(params.chalkiness * 100)}% | Water Wash: ${Math.round(params.waterWash * 100)}%${params.trueStickColor ? ' | True Stick Color: On' : ''}`,
    `Pigment Coverage: ${result.preflight.pigmentCoveragePct.toFixed(1)}% (Wet Wash: ${result.preflight.wetWashCoveragePct.toFixed(1)}%) | Paper Peek-Through: ${result.preflight.paperShowThroughPct.toFixed(1)}%`,
    `Recommended Tin: ${shopping.recommended.summary}`,
  ];

  if (result.sticks.length > 0) {
    lines.push(
      '',
      `CARAN D'ACHE NEOCOLOR II · BOX OF 30 (7500.330) — ${result.sticks.length} STICKS USED (DARK -> LIGHT):`
    );
    for (const st of result.sticks) {
      const stars = formatLightfastnessStars(st.lightfastness).padEnd(3, ' ');
      lines.push(
        `  • ${st.code} ${st.name.padEnd(16, ' ')} ${st.hex.toUpperCase()} ${stars} [Box ${st.minSetSize}] (${st.coveragePct.toFixed(1)}%)${st.isCalibrated ? ' *Calibrated' : ''}`
      );
    }
  }

  return lines.join('\n');
}
