/**
 * Pastel & Chalk Studio — Lightweight Types, Presets, Surface Compositor & Notes
 *
 * Main-thread-safe module (zero DOM dependencies, zero heavy stroke-synthesis DSP).
 * Re-exported by `pastelChalk.ts` for full backward compatibility so UI components,
 * touch-up physics, calibration, and export helpers can import here without pulling
 * the ~250 KB worker-only stroke synthesis engine into the main-thread bundle.
 */
import { hexToRgb } from './colorMath';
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
  describeOpacity,
  formatLightfastnessStars,
  getDisabledCodesForSetSize,
  getNonArchivalStickCodes,
  type NeocolorLightfastness,
  type NeocolorOpacityClass,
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
  describeOpacity,
  formatLightfastnessStars,
  getDisabledCodesForSetSize,
  getNonArchivalStickCodes,
  type NeocolorLightfastness,
  type NeocolorOpacityClass,
  type NeocolorSetCoverage,
  type NeocolorSetSize,
  type NeocolorShoppingReport,
  type NeocolorStickDefinition,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export type PastelMedium = 'soft-pastel' | 'neocolor-ii' | 'oil-pastel';

export type PastelFormMode =
  | 'classic-scatter'
  | 'curved-ribbons'
  | 'planar-regions'
  | 'edge-locked'
  | 'sculpted-facets'
  | 'error-guided'
  | 'line-and-mass';

export interface PastelFormModeOption {
  id: PastelFormMode;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
}

export const PASTEL_FORM_MODE_OPTIONS: ReadonlyArray<PastelFormModeOption> = [
  {
    id: 'classic-scatter',
    label: 'Classic Scatter',
    shortLabel: 'Classic',
    badge: 'Default',
    description:
      'Original impressionist grid of straight, overlapping stick strokes that build forms organically across layers.',
  },
  {
    id: 'curved-ribbons',
    label: 'Curved Ribbons',
    shortLabel: 'Ribbons',
    badge: 'Flow',
    description:
      'Streamline strokes that bend continuously along contour tangents and stop cleanly at object edges.',
  },
  {
    id: 'planar-regions',
    label: 'Planar Regions',
    shortLabel: 'Planar',
    badge: 'Shapes',
    description:
      'Groups the artwork into coherent organic color shapes and clips pastel fills inside each boundary with optional perimeter lines.',
  },
  {
    id: 'edge-locked',
    label: 'Edge-Locked',
    shortLabel: 'Edge Lock',
    badge: 'Crisp',
    description:
      'Keeps loose painterly brushwork inside forms while bilateral edge clipping sharpens silhouettes and fine features.',
  },
  {
    id: 'sculpted-facets',
    label: 'Sculpted Facets',
    shortLabel: 'Facets',
    badge: 'Planes',
    description:
      'Breaks objects into bold angular value planes where each facet hatches at its own tilted orientation.',
  },
  {
    id: 'error-guided',
    label: 'Error-Guided',
    shortLabel: 'Guided',
    badge: 'Adaptive',
    description:
      'Coarse-to-fine construction: leaves quiet backgrounds airy and concentrates refined strokes on unresolved edges and details.',
  },
  {
    id: 'line-and-mass',
    label: 'Line & Mass',
    shortLabel: 'Line+Mass',
    badge: 'Sketch',
    description:
      'Blocks interior forms with broad flat-side masses, then traces crisp stick-tip contour and crease lines along major edges.',
  },
];

const VALID_FORM_MODES = new Set<string>(PASTEL_FORM_MODE_OPTIONS.map((o) => o.id));

export function isValidPastelFormMode(value: unknown): value is PastelFormMode {
  return typeof value === 'string' && VALID_FORM_MODES.has(value);
}

export function getPastelFormModeLabel(mode?: PastelFormMode): string {
  const target = mode ?? 'classic-scatter';
  return PASTEL_FORM_MODE_OPTIONS.find((o) => o.id === target)?.label ?? 'Classic Scatter';
}

export type PastelPaperType = 'laid' | 'sanded' | 'cold-press' | 'canvas';

export type PastelViewMode =
  | 'composite'
  | 'wet-wash'
  | 'paper-tooth'
  | 'tooth-fill'
  | 'stroke-flow'
  | 'stick-map';

export type StickGripMode = 'tip' | 'flat' | 'broad';

export const PASTEL_LAYERS_MIN = 1;
export const PASTEL_LAYERS_MAX = 10;

export interface PaperToothCapacityProfile {
  /** Base dry-layer capacity of this paper substrate before tooth clogs. */
  baseLayers: number;
  /** Effective layer capacity accounting for medium waxiness and wet-wash valley recovery. */
  effectiveLayers: number;
  /** Recommended healthy physical range [min, max] (e.g. [4, 6] for UArt 400 grit). */
  sweetSpotRange: readonly [number, number];
  /** Short physical substrate name shown in UI and notes. */
  substrateLabel: string;
}

/**
 * Derive physical layering capacity for the active paper & medium.
 * Sanded board is calibrated to UArt 400 Grit (4–6 pastel layers well, plus wet underpainting).
 */
export function getPaperToothCapacity(
  paperType: PastelPaperType,
  medium: PastelMedium,
  waterWash = 0
): PaperToothCapacityProfile {
  let baseLayers: number;
  let sweetSpotRange: readonly [number, number];
  let substrateLabel: string;
  let wetRecoveryScale: number;

  if (paperType === 'sanded') {
    baseLayers = 5.5;
    sweetSpotRange = [4, 6];
    substrateLabel = 'UArt 400 Sanded';
    wetRecoveryScale = 1.1;
  } else if (paperType === 'cold-press') {
    baseLayers = 4.0;
    sweetSpotRange = [3, 4];
    substrateLabel = '300gsm Cold-Press Rag';
    wetRecoveryScale = 0.85;
  } else if (paperType === 'canvas') {
    baseLayers = 4.5;
    sweetSpotRange = [3, 5];
    substrateLabel = 'Primed Linen Canvas';
    wetRecoveryScale = 0.45;
  } else {
    baseLayers = 3.0;
    sweetSpotRange = [2, 3];
    substrateLabel = 'Ingres Laid';
    wetRecoveryScale = 0.25;
  }

  const mediumMult =
    medium === 'soft-pastel' ? 1.04 : medium === 'neocolor-ii' ? 0.96 : 0.82;
  const effectiveWash = medium === 'oil-pastel' ? 0 : clamp(waterWash, 0, 1);
  const wetBonus = effectiveWash > 0.05 ? effectiveWash * wetRecoveryScale : 0;
  const effectiveLayers =
    Math.round(clamp(baseLayers * mediumMult + wetBonus, 2.0, 9.5) * 10) / 10;

  return {
    baseLayers,
    effectiveLayers,
    sweetSpotRange,
    substrateLabel,
  };
}

export interface LayerCurvePoint {
  /** 1-based layer number (1..N). */
  layer: number;
  /** Short descriptive name for this pass. */
  label: string;
  /** Mean perceptual CIELAB error (ΔE76) vs. tuned source image after this layer. */
  meanDeltaE: number;
  /** Marginal ΔE reduction contributed by this layer (positive = gain, negative = overworked muddying). */
  marginalDeltaEGain: number;
  /** Cumulative fidelity percentage [0..100] relative to bare paper (0%) and target (100%). */
  fidelityPct: number;
  /** Marginal fidelity percentage points contributed by this layer. */
  marginalGainPct: number;
  /** Mean paper tooth fill percentage across the sheet (100% = full substrate capacity). */
  meanToothFillPct: number;
  /** Percentage of pixels at or above 90% tooth capacity (burnished / clogged). */
  cloggedAreaPct: number;
  /** Average remaining tooth grip percentage [0..100] experienced during this layer. */
  avgGripPct: number;
}

export interface LayerDiminishingReturnsAnalysis {
  /** Active substrate capacity profile (e.g. UArt 400 Sanded: 4–6 layers). */
  capacity: PaperToothCapacityProfile;
  /** Evaluated progressive layer curve (always at least layers 1..8). */
  points: LayerCurvePoint[];
  /** Recommended stopping layer before diminishing returns / tooth clogging dominate. */
  recommendedLayers: number;
  /** Short plain-language rationale for `recommendedLayers` on this specific image. */
  recommendationReason: string;
  /** Baseline mean CIELAB ΔE of bare toned paper vs. source image (Layer 0). */
  barePaperDeltaE: number;
  /** 1-based layer after which the wet underpainting wash was applied (1 = Base, 2 = Early Midtones, null = dry). */
  washAppliedAfterLayer: number | null;
}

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
  // Section 15 Full Physics calibration fields (3 pressures + over-black opacity)
  dryLightHex?: string;
  dryLightRgb?: readonly [number, number, number];
  dryHeavyHex?: string;
  dryHeavyRgb?: readonly [number, number, number];
  wetLightHex?: string;
  wetLightRgb?: readonly [number, number, number];
  wetHeavyHex?: string;
  wetHeavyRgb?: readonly [number, number, number];
  overBlackHex?: string;
  overBlackRgb?: readonly [number, number, number];
  /** Measured pigment hiding power [0.25..0.98] from swatching over printed black (K0) vs paper. */
  measuredOpacity?: number;
  /** Measured water solubility [0.2..0.98] from dry-to-wet shift across pressures. */
  measuredSolubility?: number;
  /** Measured paper staining/retention [0.1..0.95] from heavy wetted chroma/value depth. */
  measuredStaining?: number;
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
    label: 'UArt 400 Sanded Ochre',
    paperType: 'sanded',
    paperHex: '#d8c5a3',
    notes: '400-grit mineral sanded board holding 4–6 pastel layers cleanly plus wet underpainting.',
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
  opacity: NeocolorOpacityClass;
  opacityFactor: number;
  tintStrength: number;
  minSetSize: NeocolorSetSize;
  coveragePct: number;
}

/** Summary of a 2-stick Kubelka-Munk color mix used across the artwork. */
export interface PastelMixRecipeSummary {
  primaryCode: string;
  primaryName: string;
  primaryHex: string;
  secondaryCode: string;
  secondaryName: string;
  secondaryHex: string;
  /** Physical stick proportion of primary stick (0..1). */
  primaryRatio: number;
  /** Physical stick proportion of secondary stick (0..1). */
  secondaryRatio: number;
  /** Predicted Kubelka-Munk mixed hex color. */
  mixedHex: string;
  mixedRgb: readonly [number, number, number];
  /** Percentage of total artwork pixels using this 2-stick mix. */
  coveragePct: number;
  /** Practical physical mixing cue (e.g., tinting strength dominance). */
  note?: string;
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
  /** Progressive pastel stroke layers (1..10). UArt 400 sanded paper holds 4–6 layers cleanly before tooth clogs. */
  layers: number;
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
  /** Brush mechanical agitation during automatic Neocolor II wash (0.15 = damp keeps lines, 0.42 = loaded, 0.9 = scrubbing). */
  brushAgitation?: number;
  /** Board tilt angle in degrees (0..35) pulling wet Neocolor II washes downward with gravity. */
  boardTiltDeg?: number;
  /** Paper fiber absorbency (0.1..1.0) governing water absorption & capillary damp creep. */
  paperAbsorbency?: number;
  /** Evaporation / drying speed multiplier (0..2.5) governing coffee-ring rim darkening. */
  dryingSpeed?: number;
  /** Which early layer receives the global wet underpainting wash before dry upper layers are added (1 = Base, 2 = Early Midtones). */
  washAfterLayer?: 1 | 2;
  /** Oil pastel / pigment vibrancy boost (0.6..1.6). */
  vibrancy: number;
  /** When true, render strokes using exact listed (or calibrated) Neocolor II hex values without medium/vibrancy/chalkiness tinting. */
  trueStickColor: boolean;
  /** Enable physically-based Kubelka-Munk subtractive mixing across overlapping strokes, smudging, and wet washes (default true). */
  subtractiveMixing?: boolean;
  /** Expand the enabled tin with deliberate 2-stick Kubelka-Munk color mixes to reach intermediate hues (default true). */
  allowStickMixes?: boolean;
  /** Balance between airy optical broken-color layering (0) and physically blended/burnished 2-stick mixes (1). Default 0.6. */
  mixBlendStrength?: number;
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
  /** How forms and objects are shaped when laying down pastel strokes (default 'classic-scatter'). */
  formMode?: PastelFormMode;
  /** Edge clipping / bilateral boundary sensitivity (0..1) for Edge-Locked, Curved Ribbons, Planar Regions, Sculpted Facets, Error-Guided & Line-and-Mass. */
  edgeLockStrength?: number;
  /** Curved Ribbons: streamline bend tightness & arc sweep along object contours (0..1). */
  ribbonCurvature?: number;
  /** Planar Regions & Sculpted Facets: shape/facet size scale multiplier (0.25..2.5). */
  regionScale?: number;
  /** Sculpted Facets & Planar Regions: per-plane stroke angle contrast in degrees (0..90). */
  facetAngleSpreadDeg?: number;
  /** Error-Guided: how strongly upper layers skip quiet areas to focus on unresolved edges & details (0..1). */
  errorFocus?: number;
  /** Line & Mass: density & weight of tip-drawn contour/crease lines (0..1). */
  contourLineStrength?: number;
  /** Line & Mass: stick-tip width multiplier for constructive contour lines (0.4..1.6). */
  contourLineWidth?: number;
  /** Planar Regions: optional crisp stick-tip outline along shape perimeters (0..1, default 0). */
  planarOutlineStrength?: number;
  /** Stick-scale detail simplification (0..1, default 0.55): smooths fine foliage/skyline intricacy into bold pastel masses before shaping. */
  formSimplification?: number;
  /** Non-uniform mark variety & detail-fill accents (0..1, default 0.35): mixes broad sweeps, tapered flicks, and short corner-tip dabs to fill in detail organically. */
  markVariation?: number;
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
  layers: 4,
  contourFollow: 0.8,
  strokeAngleDeg: 38,
  colorAngleSpreadDeg: 0,
  stickAngles: {},
  smudgeAmount: 0.22,
  chalkiness: 0.28,
  impastoRelief: 0.42,
  waterWash: 0.28,
  waterLoad: 0.55,
  brushAgitation: 0.42,
  boardTiltDeg: 0,
  paperAbsorbency: 0.58,
  dryingSpeed: 1.0,
  washAfterLayer: 1,
  vibrancy: 1.08,
  trueStickColor: false,
  subtractiveMixing: true,
  allowStickMixes: true,
  mixBlendStrength: 0.6,
  stickCount: 30,
  disabledStickCodes: [],
  seed: 108,
  drawingWidthIn: 11,
  formMode: 'classic-scatter',
  edgeLockStrength: 0.72,
  ribbonCurvature: 0.72,
  regionScale: 1.0,
  facetAngleSpreadDeg: 45,
  errorFocus: 0.68,
  contourLineStrength: 0.72,
  contourLineWidth: 0.75,
  planarOutlineStrength: 0,
  formSimplification: 0.55,
  markVariation: 0.35,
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
  formMode: PastelFormMode;
  paperType: PastelPaperType;
  substrateLabel: string;
  physicalWidthMm: number;
  physicalHeightMm: number;
  effectiveStrokeWidthPx: number;
  effectiveStrokeLengthPx: number;
  stickWidthMm: number;
  strokeLengthMm: number;
  layers: number;
  recommendedLayers: number;
  toothCapacityLayers: number;
  meanToothFillPct: number;
  cloggedAreaPct: number;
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
  /** Per-pixel cumulative pigment tooth load in equivalent layers (0 .. ~1.6 * toothCapacity). */
  toothLoad: Float32Array;
  /** Effective paper tooth capacity in layers used to normalize `toothLoad` for the Tooth Fill heatmap. */
  toothCapacity: number;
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
  /** Top 2-stick Kubelka-Munk mixes discovered for the enabled tin (sorted by coverage). */
  mixRecipes: PastelMixRecipeSummary[];
  /** Per-image diminishing-returns analysis across layers 1..N (default 1..8). */
  layerAnalysis: LayerDiminishingReturnsAnalysis;
  /** Finish parameters used to render `compositeRgba` so callers can skip redundant re-compositing. */
  compositedWith?: {
    paperHex: string;
    toothStrength: number;
    impastoRelief: number;
  };
  preflight: PastelPreflight;
}

export interface PastelProgressFrame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Human-readable label for the current synthesis stage. */
  stage: string;
  /** Overall synthesis progress estimate in [0, 100]. */
  percent: number;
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

export interface ResolvedStickEntry {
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
  opacity: NeocolorOpacityClass;
  opacityFactor: number;
  tintStrength: number;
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
      opacity: def.opacity,
      opacityFactor: def.opacityFactor,
      tintStrength: def.tintStrength,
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
    opacity: def.opacity,
    opacityFactor:
      typeof cal.measuredOpacity === 'number' && Number.isFinite(cal.measuredOpacity)
        ? clamp(cal.measuredOpacity, 0.25, 0.98)
        : def.opacityFactor,
    tintStrength: def.tintStrength,
    minSetSize: def.minSetSize,
  };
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

export interface WetCompositeBuffers {
  wetPigmentRgb: Uint8ClampedArray;
  wetDeposit: Float32Array;
  wetEdgeRing: Float32Array;
}

export interface PastelCompositeRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Dirty-rectangle surface compositing pass: writes directly into `targetRgba` strictly
 * within `rect` (expanded by 1px for directional relief shading) so manual touch-up
 * brush drags and undo/redo repaint in < 1 ms even on 4068px canvases.
 */
export function compositePastelSurfaceRect(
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
  targetRgba: Uint8ClampedArray,
  rect: PastelCompositeRect,
  wetBuffers?: WetCompositeBuffers
): PastelCompositeRect {
  const n = width * height;
  if (n === 0 || targetRgba.length < n * 4) {
    return { x0: 0, y0: 0, x1: 0, y1: 0 };
  }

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
  const pad = useDirectionalRelief ? 1 : 0;

  const x0 = clamp(Math.floor(rect.x0) - pad, 0, width - 1);
  const y0 = clamp(Math.floor(rect.y0) - pad, 0, height - 1);
  const x1 = clamp(Math.ceil(rect.x1) + pad, x0, width - 1);
  const y1 = clamp(Math.ceil(rect.y1) + pad, y0, height - 1);

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    const yPrev = Math.max(0, y - 1) * width;
    const yNext = Math.min(height - 1, y + 1) * width;
    for (let x = x0; x <= x1; x++) {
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
          const stainR = pr * (wr / 255) * 0.44 + wr * 0.56;
          const stainG = pg * (wg / 255) * 0.44 + wg * 0.56;
          const stainB = pb * (wb / 255) * 0.44 + wb * 0.56;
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
        targetRgba[i] = clamp(Math.round(baseR + shade * 1.02), 0, 255);
        targetRgba[i + 1] = clamp(Math.round(baseG + shade), 0, 255);
        targetRgba[i + 2] = clamp(Math.round(baseB + shade * 0.94), 0, 255);
        targetRgba[i + 3] = 255;
      } else {
        const dustScale = isNeocolor ? 16 : 28;
        const dust = (ph - 0.5) * dustScale * toothStrength * (0.45 + 0.55 * dDep);
        targetRgba[i] = clamp(Math.round(baseR + dust), 0, 255);
        targetRgba[i + 1] = clamp(Math.round(baseG + dust), 0, 255);
        targetRgba[i + 2] = clamp(Math.round(baseB + dust), 0, 255);
        targetRgba[i + 3] = 255;
      }
    }
  }
  return { x0, y0, x1, y1 };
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
  compositePastelSurfaceRect(
    dryPigmentRgb,
    paperHeight,
    dryDeposit,
    impastoHeight,
    width,
    height,
    medium,
    paperHex,
    toothStrengthRaw,
    impastoReliefRaw,
    out,
    { x0: 0, y0: 0, x1: width - 1, y1: height - 1 },
    wetBuffers
  );
  return out;
}

/**
 * Map a normalized tooth fill ratio (`toothLoad / localCapacity`, where 1.0 = full substrate tooth)
 * to a perceptual heatmap RGB color with subtle paper grain shading:
 *   0.00 (bare paper) -> cool slate-blue
 *   0.35 (light)      -> teal
 *   0.65 (sweet spot) -> fresh green
 *   0.85 (nearing full) -> amber
 *   1.00 (clogged)    -> red
 *   1.20+ (burnished) -> deep crimson-magenta
 */
export function sampleToothFillHeatmapRgb(
  fillRatio: number,
  paperHeight = 0.5
): [number, number, number] {
  const f = clamp(fillRatio, 0, 1.25);
  let r: number;
  let g: number;
  let b: number;

  if (f < 0.35) {
    const t = f / 0.35;
    r = 226 + (45 - 226) * t;
    g = 238 + (212 - 238) * t;
    b = 247 + (191 - 247) * t;
  } else if (f < 0.65) {
    const t = (f - 0.35) / 0.3;
    r = 45 + (132 - 45) * t;
    g = 212 + (204 - 212) * t;
    b = 191 + (22 - 191) * t;
  } else if (f < 0.85) {
    const t = (f - 0.65) / 0.2;
    r = 132 + (245 - 132) * t;
    g = 204 + (158 - 204) * t;
    b = 22 + (11 - 22) * t;
  } else if (f < 1.0) {
    const t = (f - 0.85) / 0.15;
    r = 245 + (239 - 245) * t;
    g = 158 + (68 - 158) * t;
    b = 11 + (68 - 11) * t;
  } else {
    const t = clamp((f - 1.0) / 0.25, 0, 1);
    r = 239 + (159 - 239) * t;
    g = 68 + (18 - 68) * t;
    b = 68 + (57 - 68) * t;
  }

  const grainShade = 0.91 + clamp(paperHeight, 0, 1) * 0.18;
  return [
    clamp(Math.round(r * grainShade), 0, 255),
    clamp(Math.round(g * grainShade), 0, 255),
    clamp(Math.round(b * grainShade), 0, 255),
  ];
}

/**
 * Dirty-rectangle view renderer writing directly into an existing `targetRgba` buffer
 * (supports `'composite'`, `'wet-wash'`, and `'tooth-fill'` live touch-up repaints without scanning the full canvas).
 */
export function renderPastelViewRectRgba(
  result: PastelChalkResult,
  viewMode: PastelViewMode,
  paperHex: string,
  targetRgba: Uint8ClampedArray,
  rect: PastelCompositeRect,
  finishOpts?: { toothStrength: number; impastoRelief: number }
): PastelCompositeRect {
  const {
    width,
    height,
    dryPigmentRgb,
    dryDeposit,
    wetPigmentRgb,
    wetDeposit,
    waterMap,
    wetEdgeRing,
    paperHeight,
    toothLoad,
    toothCapacity,
    impastoHeight,
  } = result;
  const n = width * height;
  if (n === 0 || targetRgba.length < n * 4) return { x0: 0, y0: 0, x1: 0, y1: 0 };

  if (viewMode === 'composite') {
    return compositePastelSurfaceRect(
      dryPigmentRgb,
      paperHeight,
      dryDeposit,
      impastoHeight,
      width,
      height,
      result.medium,
      paperHex,
      finishOpts?.toothStrength ?? 0.62,
      finishOpts?.impastoRelief ?? 0.42,
      targetRgba,
      rect,
      { wetPigmentRgb, wetDeposit, wetEdgeRing }
    );
  }

  const x0 = clamp(Math.floor(rect.x0), 0, width - 1);
  const y0 = clamp(Math.floor(rect.y0), 0, height - 1);
  const x1 = clamp(Math.ceil(rect.x1), x0, width - 1);
  const y1 = clamp(Math.ceil(rect.y1), y0, height - 1);

  if (viewMode === 'wet-wash') {
    const paper = hexToRgb(paperHex);
    for (let y = y0; y <= y1; y++) {
      const row = y * width;
      for (let x = x0; x <= x1; x++) {
        const p = row + x;
        const i = p * 4;
        const j = p * 3;
        const wDep = clamp(wetDeposit[p], 0, 1);
        const water = clamp(waterMap[p], 0, 1);
        const ring = wetEdgeRing[p];
        if (wDep > 0.005) {
          const edgeDark = 1 - ring * 0.48;
          const wr = wetPigmentRgb[j] * edgeDark;
          const wg = wetPigmentRgb[j + 1] * edgeDark;
          const wb = wetPigmentRgb[j + 2] * edgeDark;
          targetRgba[i] = clamp(Math.round(paper.r * (1 - wDep) + wr * wDep), 0, 255);
          targetRgba[i + 1] = clamp(Math.round(paper.g * (1 - wDep) + wg * wDep), 0, 255);
          targetRgba[i + 2] = clamp(Math.round(paper.b * (1 - wDep) + wb * wDep), 0, 255);
        } else {
          const tint = water * 0.14;
          targetRgba[i] = clamp(Math.round(paper.r * (1 - tint) + 160 * tint), 0, 255);
          targetRgba[i + 1] = clamp(Math.round(paper.g * (1 - tint) + 200 * tint), 0, 255);
          targetRgba[i + 2] = clamp(Math.round(paper.b * (1 - tint) + 235 * tint), 0, 255);
        }
        targetRgba[i + 3] = 255;
      }
    }
    return { x0, y0, x1, y1 };
  }

  if (viewMode === 'tooth-fill') {
    const capBase = Math.max(1.5, toothCapacity || 5);
    for (let y = y0; y <= y1; y++) {
      const row = y * width;
      for (let x = x0; x <= x1; x++) {
        const p = row + x;
        const i = p * 4;
        const ph = paperHeight[p];
        const localCap = capBase * (0.88 + 0.24 * (1 - ph));
        const fillRatio = (toothLoad[p] ?? 0) / localCap;
        const [hr, hg, hb] = sampleToothFillHeatmapRgb(fillRatio, ph);
        targetRgba[i] = hr;
        targetRgba[i + 1] = hg;
        targetRgba[i + 2] = hb;
        targetRgba[i + 3] = 255;
      }
    }
    return { x0, y0, x1, y1 };
  }

  // Fallback for static diagnostic views ('paper-tooth', 'stroke-flow', 'stick-map')
  const full = renderPastelViewRgba(result, viewMode, paperHex, finishOpts);
  targetRgba.set(full);
  return { x0: 0, y0: 0, x1: width - 1, y1: height - 1 };
}

/**
 * Render the active diagnostic or proof view to an RGBA pixel buffer.
 * When `targetRgba` (length >= width * height * 4) is supplied, writes directly into it
 * to avoid allocating a multi-megabyte intermediate buffer on main-thread repaints.
 */
export function renderPastelViewRgba(
  result: PastelChalkResult,
  viewMode: PastelViewMode,
  paperHex: string,
  finishOpts?: { toothStrength: number; impastoRelief: number },
  targetRgba?: Uint8ClampedArray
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
    toothLoad,
    toothCapacity,
    depositMap,
    impastoHeight,
    flowAngle,
    stickMap,
    sticks,
  } = result;
  const n = width * height;
  if (n === 0) return targetRgba ?? new Uint8ClampedArray(0);
  const hasTarget = Boolean(targetRgba && targetRgba.length >= n * 4);

  if (viewMode === 'composite') {
    if (finishOpts && dryPigmentRgb.length === n * 3 && impastoHeight.length === n) {
      // Zero-cost fast path: reuse worker-rendered compositeRgba when finish parameters match identically
      const cw = result.compositedWith;
      if (
        cw &&
        compositeRgba.length === n * 4 &&
        cw.paperHex.toLowerCase() === paperHex.toLowerCase() &&
        Math.abs(cw.toothStrength - clamp(finishOpts.toothStrength, 0, 1)) < 1e-4 &&
        Math.abs(cw.impastoRelief - finishOpts.impastoRelief) < 1e-4
      ) {
        if (hasTarget) {
          targetRgba!.set(compositeRgba);
          return targetRgba!;
        }
        return compositeRgba;
      }
      if (hasTarget) {
        compositePastelSurfaceRect(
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
          targetRgba!,
          { x0: 0, y0: 0, x1: width - 1, y1: height - 1 },
          { wetPigmentRgb, wetDeposit, wetEdgeRing }
        );
        return targetRgba!;
      }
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
    if (hasTarget) {
      targetRgba!.set(compositeRgba);
      return targetRgba!;
    }
    return compositeRgba;
  }

  const out = hasTarget ? targetRgba! : new Uint8ClampedArray(n * 4);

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

  if (viewMode === 'tooth-fill') {
    const capBase = Math.max(1.5, toothCapacity || 5);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const ph = paperHeight[p];
      const localCap = capBase * (0.88 + 0.24 * (1 - ph));
      const fillRatio = (toothLoad[p] ?? 0) / localCap;
      const [hr, hg, hb] = sampleToothFillHeatmapRgb(fillRatio, ph);
      out[i] = hr;
      out[i + 1] = hg;
      out[i + 2] = hb;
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
    `Medium: ${mediumLabel} | Form: ${getPastelFormModeLabel(params.formMode)} | Paper: ${result.preflight.substrateLabel} (${params.paperHex})`,
    `Layers: ${result.preflight.layers} (Recommended: ${result.preflight.recommendedLayers} · Capacity ~${result.preflight.toothCapacityLayers.toFixed(1)} layers · Mean Tooth Fill ${result.preflight.meanToothFillPct.toFixed(0)}%, Clogged ${result.preflight.cloggedAreaPct.toFixed(0)}%)`,
    `Size: ${params.drawingWidthIn.toFixed(1)} in (${result.preflight.physicalWidthMm} × ${result.preflight.physicalHeightMm} mm) | Stick Tip: ${result.preflight.stickWidthMm.toFixed(1)} mm (${result.preflight.effectiveStrokeWidthPx.toFixed(1)} px) | Stroke Length: ${Math.round(result.preflight.strokeLengthMm)} mm (${result.preflight.effectiveStrokeLengthPx.toFixed(1)} px${params.physicalScaleLock ? ', Physical Scale' : ''})`,
    `Pressure: ${Math.round(params.pressure * 100)}% | Tooth: ${Math.round(params.toothStrength * 100)}% | Contour Follow: ${Math.round(params.contourFollow * 100)}% | Angle: ${Math.round(params.strokeAngleDeg)}°${(params.colorAngleSpreadDeg ?? 0) > 0 ? ` (±${Math.round((params.colorAngleSpreadDeg ?? 0) / 2)}° color spread)` : ''}${params.stickAngles && Object.keys(params.stickAngles).length > 0 ? ` | ${Object.keys(params.stickAngles).length} custom stick angle(s)` : ''}${(params.markVariation ?? 0) > 0.01 ? ` | Non-Uniform Marks: ${Math.round((params.markVariation ?? 0) * 100)}%` : ''}`,
    params.medium === 'oil-pastel'
      ? `Oil Impasto Relief: ${Math.round(params.impastoRelief * 100)}% | Vibrancy: ${Math.round(params.vibrancy * 100)}%${params.trueStickColor ? ' | True Stick Color: On' : ''}`
      : params.medium === 'neocolor-ii'
        ? `Underpainting Wash: ${Math.round(params.waterWash * 100)}% after L${params.washAfterLayer === 2 ? '2 (Early Midtones)' : '1 (Base)'} (Load ${Math.round(params.waterLoad * 100)}%) | Wax Relief: ${Math.round(params.impastoRelief * 100)}% | Vibrancy: ${Math.round(params.vibrancy * 100)}%${params.trueStickColor ? ' | True Stick Color: On' : ''}`
        : `Soft Smudge: ${Math.round(params.smudgeAmount * 100)}% | Matte Chalkiness: ${Math.round(params.chalkiness * 100)}% | Underpainting Wash: ${Math.round(params.waterWash * 100)}% after L${params.washAfterLayer === 2 ? '2' : '1'}${params.trueStickColor ? ' | True Stick Color: On' : ''}`,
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

  if (result.mixRecipes && result.mixRecipes.length > 0) {
    lines.push('', '2-STICK SUBTRACTIVE MIX RECIPES (KUBELKA-MUNK):');
    for (const mx of result.mixRecipes) {
      const p1 = Math.round(mx.primaryRatio * 100);
      const p2 = Math.round(mx.secondaryRatio * 100);
      lines.push(
        `  • ${mx.primaryCode} ${mx.primaryName} (${p1}%) + ${mx.secondaryCode} ${mx.secondaryName} (${p2}%) -> ${mx.mixedHex.toUpperCase()} (${mx.coveragePct.toFixed(1)}% area)${mx.note ? ` — ${mx.note}` : ''}`
      );
    }
  }

  return lines.join('\n');
}
