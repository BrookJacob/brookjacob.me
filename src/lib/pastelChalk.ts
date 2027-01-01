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
import { hexToRgb, rgbToHex, rgbToLab } from './colorMath';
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
import {
  FAST_BANDS,
  computePastelScatteringScale,
  ks8ToSrgbBytes,
  mixRgbSubtractiveFast,
  rgbBytesToK8,
} from './pastelMixing';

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

const TRIG_LUT_SIZE = 1024;
const TRIG_LUT_MASK = TRIG_LUT_SIZE - 1;
const TWO_PI = Math.PI * 2;
const RAD_TO_LUT = TRIG_LUT_SIZE / TWO_PI;
const SIN_LUT = new Float32Array(TRIG_LUT_SIZE);
const COS_LUT = new Float32Array(TRIG_LUT_SIZE);
for (let i = 0; i < TRIG_LUT_SIZE; i++) {
  const ang = (i * TWO_PI) / TRIG_LUT_SIZE;
  SIN_LUT[i] = Math.sin(ang);
  COS_LUT[i] = Math.cos(ang);
}

const GRIP_LUT_SIZE = 256;
const GRIP_CURVE_LUT = new Float32Array(GRIP_LUT_SIZE + 1);
for (let i = 0; i <= GRIP_LUT_SIZE; i++) {
  GRIP_CURVE_LUT[i] = Math.max(0.05, 1 - Math.pow(i / GRIP_LUT_SIZE, 2.2));
}

function fastSin(rad: number): number {
  return SIN_LUT[(Math.floor(rad * RAD_TO_LUT) & TRIG_LUT_MASK)];
}

function fastCos(rad: number): number {
  return COS_LUT[(Math.floor(rad * RAD_TO_LUT) & TRIG_LUT_MASK)];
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

function periodicValueNoise2D(x: number, y: number, periodMask: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const x0 = ix & periodMask;
  const x1 = (ix + 1) & periodMask;
  const y0 = iy & periodMask;
  const y1 = (iy + 1) & periodMask;
  const n00 = hash01(x0, y0, seed);
  const n10 = hash01(x1, y0, seed);
  const n01 = hash01(x0, y1, seed);
  const n11 = hash01(x1, y1, seed);
  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

const PAPER_TILE_SIZE = 512;
const PAPER_TILE_MASK = PAPER_TILE_SIZE - 1;
const PAPER_TILE_CACHE_MAX = 6;
const paperTileCache = new Map<string, Float32Array>();

function getOrBuildPaperHeightTile(paperType: PastelPaperType, seed: number): Float32Array {
  const key = `${paperType}|${seed}`;
  const cached = paperTileCache.get(key);
  if (cached) return cached;

  const tile = new Float32Array(PAPER_TILE_SIZE * PAPER_TILE_SIZE);
  // Exact integer cycles per 512 texels for mathematically seamless tiling
  const laidRibFreq = (371 * TWO_PI) / PAPER_TILE_SIZE; // ~0.7246 cycles/px (matches 1.45*PI/2)
  const laidChainFreq = (54 * TWO_PI) / PAPER_TILE_SIZE; // ~0.1055 cycles/px (matches 0.21*PI/2)
  const canvasWeaveFreq = (294 * TWO_PI) / PAPER_TILE_SIZE; // ~0.5742 cycles/px (matches 1.15*PI/2)
  const canvasCheckerFreq = (147 * TWO_PI) / PAPER_TILE_SIZE; // exact half of 294 -> seamless

  for (let y = 0; y < PAPER_TILE_SIZE; y++) {
    const row = y * PAPER_TILE_SIZE;
    for (let x = 0; x < PAPER_TILE_SIZE; x++) {
      let h = 0.5;
      if (paperType === 'laid') {
        const warpNoise = periodicValueNoise2D(x * 0.03125, y * 0.03125, 15, seed + 5) - 0.5;
        const laidRib = 0.5 + 0.5 * Math.sin(y * laidRibFreq + warpNoise * 0.8 * Math.PI);
        const chainBase = 0.5 + 0.5 * Math.cos(x * laidChainFreq);
        const c2 = chainBase * chainBase;
        const chainLine = c2 * c2 * c2;
        const pulp =
          periodicValueNoise2D(x * 0.5, y * 0.5, 255, seed + 17) * 0.65 +
          periodicValueNoise2D(x * 0.125, y * 0.125, 63, seed + 31) * 0.35;
        h = clamp(laidRib * 0.46 + pulp * 0.44 + chainLine * 0.14 - 0.04, 0, 1);
      } else if (paperType === 'sanded') {
        const gritFine = hash01(x & PAPER_TILE_MASK, y & PAPER_TILE_MASK, seed + 43);
        const gritMed = periodicValueNoise2D(x * 0.5, y * 0.5, 255, seed + 59);
        const gritCoarse = periodicValueNoise2D(x * 0.25, y * 0.25, 127, seed + 71);
        h = clamp(gritFine * 0.45 + gritMed * 0.38 + gritCoarse * 0.17, 0, 1);
      } else if (paperType === 'cold-press') {
        const o1 = periodicValueNoise2D(x * 0.125, y * 0.125, 63, seed + 83);
        const o2 = periodicValueNoise2D(x * 0.25, y * 0.25, 127, seed + 97);
        const o3 = periodicValueNoise2D(x * 0.5, y * 0.5, 255, seed + 109);
        const raw = o1 * 0.45 + o2 * 0.35 + o3 * 0.2;
        h = clamp((raw - 0.5) * 1.35 + 0.5, 0, 1);
      } else {
        const warp = 0.5 + 0.5 * Math.sin(x * canvasWeaveFreq);
        const weft = 0.5 + 0.5 * Math.sin(y * canvasWeaveFreq);
        const checker =
          Math.sin(x * canvasCheckerFreq) * Math.sin(y * canvasCheckerFreq) > 0 ? 1 : 0;
        const weave = checker ? warp * 0.7 + weft * 0.3 : weft * 0.7 + warp * 0.3;
        const slub = periodicValueNoise2D(x * 0.25, y * 0.25, 127, seed + 127) * 0.22;
        h = clamp(weave * 0.82 + slub - 0.04, 0, 1);
      }
      tile[row + x] = h;
    }
  }

  if (paperTileCache.size >= PAPER_TILE_CACHE_MAX) {
    const oldest = paperTileCache.keys().next().value;
    if (oldest !== undefined) paperTileCache.delete(oldest);
  }
  paperTileCache.set(key, tile);
  return tile;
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
  if (n === 0) return out;
  const s = clamp(scale, 0.25, 3.6);
  const invS = 1 / s;
  const tile = getOrBuildPaperHeightTile(paperType, seed);

  // Fast bilinear sampling from the seamless 512×512 periodic tile
  if (Math.abs(invS - 1) < 1e-4) {
    for (let y = 0; y < height; y++) {
      const tRow = (y & PAPER_TILE_MASK) * PAPER_TILE_SIZE;
      const outRow = y * width;
      for (let x = 0; x < width; x++) {
        out[outRow + x] = tile[tRow + (x & PAPER_TILE_MASK)];
      }
    }
    return out;
  }

  for (let y = 0; y < height; y++) {
    const ty = y * invS;
    const y0 = Math.floor(ty);
    const fy = ty - y0;
    const r0 = (y0 & PAPER_TILE_MASK) * PAPER_TILE_SIZE;
    const r1 = ((y0 + 1) & PAPER_TILE_MASK) * PAPER_TILE_SIZE;
    const outRow = y * width;
    for (let x = 0; x < width; x++) {
      const tx = x * invS;
      const x0 = Math.floor(tx);
      const fx = tx - x0;
      const c0 = x0 & PAPER_TILE_MASK;
      const c1 = (x0 + 1) & PAPER_TILE_MASK;
      const h0 = tile[r0 + c0] + (tile[r0 + c1] - tile[r0 + c0]) * fx;
      const h1 = tile[r1 + c0] + (tile[r1 + c1] - tile[r1 + c0]) * fx;
      out[outRow + x] = h0 + (h1 - h0) * fy;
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
    opacityFactor: def.opacityFactor,
    tintStrength: def.tintStrength,
    minSetSize: def.minSetSize,
  };
}

interface VirtualMixEntry {
  /** Index of primary (higher-ratio) stick in `sortedDefs`. */
  primary: number;
  /** Index of secondary (lower-ratio) stick in `sortedDefs`. */
  secondary: number;
  /** Physical ratio of secondary stick in (0..0.5]. */
  secondaryRatio: number;
  L: number;
  a: number;
  b: number;
  r: number;
  g: number;
  bRgb: number;
}

const VIRTUAL_MIX_CACHE_MAX = 16;
const virtualMixCache = new Map<string, VirtualMixEntry[]>();

function getOrBuildVirtualMixes(
  sortedDefs: ReadonlyArray<ResolvedStickEntry>,
  medium: PastelMedium
): VirtualMixEntry[] {
  const k = sortedDefs.length;
  if (k <= 1) return [];
  let key = `${medium}|`;
  for (let i = 0; i < k; i++) {
    const d = sortedDefs[i];
    key += `${d.code}:${d.r},${d.g},${d.b};`;
  }
  const cached = virtualMixCache.get(key);
  if (cached) return cached;

  const virtualMixes: VirtualMixEntry[] = [];
  const stickS = sortedDefs.map((d) =>
    computePastelScatteringScale(d.opacityFactor, medium, false)
  );
  for (let i = 0; i < k; i++) {
    const dA = sortedDefs[i];
    for (let j = i + 1; j < k; j++) {
      const dB = sortedDefs[j];
      // Include fine 12% step when one pigment has much stronger tinting power (e.g. Yellow + Prussian Blue)
      const tintRatio =
        Math.max(dA.tintStrength, dB.tintStrength) /
        Math.max(0.1, Math.min(dA.tintStrength, dB.tintStrength));
      const bRatios = tintRatio >= 1.6 ? [0.12, 0.25, 0.5, 0.75, 0.88] : [0.25, 0.5, 0.75];

      for (const rB of bRatios) {
        const [mr, mg, mb] = mixRgbSubtractiveFast(
          dA.r,
          dA.g,
          dA.b,
          dB.r,
          dB.g,
          dB.b,
          rB,
          dA.tintStrength,
          dB.tintStrength,
          stickS[i],
          stickS[j]
        );
        const [mL, mA, mB] = rgbToLab(mr, mg, mb);
        // Skip mixes barely distinguishable from either parent stick
        const distA =
          (mL - dA.lab[0]) ** 2 + (mA - dA.lab[1]) ** 2 + (mB - dA.lab[2]) ** 2;
        const distB =
          (mL - dB.lab[0]) ** 2 + (mA - dB.lab[1]) ** 2 + (mB - dB.lab[2]) ** 2;
        if (distA < 25 || distB < 25) continue;

        if (rB <= 0.5) {
          virtualMixes.push({
            primary: i,
            secondary: j,
            secondaryRatio: rB,
            L: mL,
            a: mA,
            b: mB,
            r: mr,
            g: mg,
            bRgb: mb,
          });
        } else {
          virtualMixes.push({
            primary: j,
            secondary: i,
            secondaryRatio: 1 - rB,
            L: mL,
            a: mA,
            b: mB,
            r: mr,
            g: mg,
            bRgb: mb,
          });
        }
      }
    }
  }

  // Sort by L* ascending so nearest-neighbor LUT search can branch-and-bound outward from L
  virtualMixes.sort((a, b) => a.L - b.L);

  if (virtualMixCache.size >= VIRTUAL_MIX_CACHE_MAX) {
    const oldest = virtualMixCache.keys().next().value;
    if (oldest !== undefined) virtualMixCache.delete(oldest);
  }
  virtualMixCache.set(key, virtualMixes);
  return virtualMixes;
}

/**
 * Match every pixel to the Caran d'Ache Neocolor II Box of 30 (Ref. 7500.330)
 * in perceptual CIELAB space (honoring any active scanned swatch calibration).
 * When `stickCount < eligible.length`, uses greedy CIELAB perceptual error
 * reduction (k-medoids) to pull the optimal real sticks from the tin.
 * When `allowStickMixes` is true, expands the enabled sticks with pairwise
 * Kubelka-Munk subtractive 2-stick blends (accounting for tint strength & opacity)
 * so limited tins can hit secondary & muted hues accurately.
 */
interface StickMatchStageResult {
  sticks: PastelStickSwatch[];
  stickMap: Uint8Array;
  secondStickMap: Uint8Array;
  secondStickProb: Uint8Array;
  isKmMixMap: Uint8Array;
  tunedRgb: Float32Array;
  mixRecipes: PastelMixRecipeSummary[];
}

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
  calibratedPalette?: Record<string, CalibratedStickSwatch>,
  allowStickMixes = true
): StickMatchStageResult {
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

  // Build (or reuse cached L*-sorted) virtual 2-stick Kubelka-Munk palette from the active sticks
  const virtualMixes: VirtualMixEntry[] =
    allowStickMixes && k > 1 ? getOrBuildVirtualMixes(sortedDefs, medium) : [];

  // Build 5-bit (32x32x32) exact CIELAB lookup table for O(1) per-pixel 1st & 2nd stick lookup
  const lutBest1 = new Uint8Array(32768);
  const lutBest2 = new Uint8Array(32768);
  const lutMix2 = new Uint8Array(32768);
  const lutIsKmMix = new Uint8Array(32768);
  const lutMixIdx = new Int32Array(32768).fill(-1);
  const lutComputed = new Uint8Array(32768);

  const stickMap = new Uint8Array(n);
  const secondStickMap = new Uint8Array(n);
  const secondStickProb = new Uint8Array(n);
  const isKmMixMap = new Uint8Array(n);
  const primaryCounts = new Uint32Array(k);
  const secondaryCounts = new Uint32Array(k);
  const weightedUsage = new Float64Array(k);
  const virtualMixCounts = new Uint32Array(virtualMixes.length);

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

      // Check whether a 2-stick Kubelka-Munk mix beats the closest pure stick significantly.
      // Because `virtualMixes` is sorted by L*, binary-search to L and branch-and-bound outward.
      let bestMixIdx = -1;
      let bestMixDist = d1 - 14;
      const vmLen = virtualMixes.length;
      if (vmLen > 0 && d1 > 20 && bestMixDist > 0) {
        let lo = 0;
        let hi = vmLen - 1;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (virtualMixes[mid].L < L) lo = mid + 1;
          else hi = mid;
        }
        // Scan upward from lo
        for (let m = lo; m < vmLen; m++) {
          const vm = virtualMixes[m];
          const dL = vm.L - L;
          const dL2 = dL * dL;
          if (dL2 >= bestMixDist) break;
          const da = a - vm.a;
          const db = bl - vm.b;
          const dm = dL2 + da * da + db * db;
          if (dm < bestMixDist) {
            bestMixDist = dm;
            bestMixIdx = m;
          }
        }
        // Scan downward from lo - 1
        for (let m = lo - 1; m >= 0; m--) {
          const vm = virtualMixes[m];
          const dL = L - vm.L;
          const dL2 = dL * dL;
          if (dL2 >= bestMixDist) break;
          const da = a - vm.a;
          const db = bl - vm.b;
          const dm = dL2 + da * da + db * db;
          if (dm < bestMixDist) {
            bestMixDist = dm;
            bestMixIdx = m;
          }
        }
      }

      if (bestMixIdx >= 0) {
        const vm = virtualMixes[bestMixIdx];
        lutBest1[bin] = vm.primary;
        lutBest2[bin] = vm.secondary;
        lutMix2[bin] = Math.round(vm.secondaryRatio * 255);
        lutIsKmMix[bin] = 1;
        lutMixIdx[bin] = bestMixIdx;
      } else {
        lutBest1[bin] = b1;
        lutBest2[bin] = k > 1 ? b2 : b1;
        lutIsKmMix[bin] = 0;
        lutMixIdx[bin] = -1;

        // Subtle optical broken-color layering when color sits between two Neocolor II sticks
        let mixProb = 0;
        if (k > 1 && d1 > 28 && d2 < Infinity) {
          const e1 = Math.sqrt(d1);
          const e2 = Math.sqrt(d2);
          const ratio = e1 / Math.max(1e-4, e1 + e2); // [0..0.5]
          mixProb = clamp((ratio - 0.16) * 1.15, 0, 0.42);
          if (mixProb <= 0.01) mixProb = 0;
        }
        lutMix2[bin] = Math.round(mixProb * 255);
      }

      lutComputed[bin] = 1;
    }

    const s1 = lutBest1[bin];
    const s2 = lutBest2[bin];
    const s2Prob = lutMix2[bin];
    const kmFlag = lutIsKmMix[bin];
    stickMap[p] = s1;
    secondStickMap[p] = s2;
    secondStickProb[p] = s2Prob;
    isKmMixMap[p] = kmFlag;
    primaryCounts[s1]++;

    if (kmFlag && lutMixIdx[bin] >= 0) {
      virtualMixCounts[lutMixIdx[bin]]++;
    }

    if (s2Prob > 0 && s2 !== s1) {
      const w2 = s2Prob / 255;
      secondaryCounts[s2]++;
      weightedUsage[s1] += 1 - w2;
      weightedUsage[s2] += w2;
    } else {
      weightedUsage[s1] += 1;
    }
  }

  // Compact to only sticks actually used as primary or secondary mixing sticks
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
      opacity: def.opacity,
      opacityFactor: def.opacityFactor,
      tintStrength: def.tintStrength,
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
        isKmMixMap[p] = 0;
      }
    }
  }

  // Aggregate top 2-stick Kubelka-Munk mix recipes for UI & printable notes
  const mixRecipes: PastelMixRecipeSummary[] = [];
  if (virtualMixes.length > 0 && n > 0) {
    const usedMixes: Array<{ vm: VirtualMixEntry; count: number }> = [];
    for (let m = 0; m < virtualMixes.length; m++) {
      if (virtualMixCounts[m] > 0) {
        usedMixes.push({ vm: virtualMixes[m], count: virtualMixCounts[m] });
      }
    }
    usedMixes.sort((a, b) => b.count - a.count);

    for (const item of usedMixes) {
      const pct = Math.round((item.count / n) * 1000) / 10;
      if (pct < 0.5 && mixRecipes.length >= 3) break;
      const d1 = sortedDefs[item.vm.primary];
      const d2 = sortedDefs[item.vm.secondary];
      const secRatio = Math.round(item.vm.secondaryRatio * 100) / 100;
      const priRatio = Math.round((1 - secRatio) * 100) / 100;

      let note: string | undefined;
      if (d2.tintStrength / Math.max(0.1, d1.tintStrength) >= 1.6) {
        note = `Touch in ${d2.code} ${d2.name} lightly (strong tinting power).`;
      } else if (d1.tintStrength / Math.max(0.1, d2.tintStrength) >= 1.6) {
        note = `Lay ${d2.code} ${d2.name} first, then glaze ${d1.code} ${d1.name} softly.`;
      }

      mixRecipes.push({
        primaryCode: d1.code,
        primaryName: d1.name,
        primaryHex: d1.hex,
        secondaryCode: d2.code,
        secondaryName: d2.name,
        secondaryHex: d2.hex,
        primaryRatio: priRatio,
        secondaryRatio: secRatio,
        mixedHex: rgbToHex(item.vm.r, item.vm.g, item.vm.bRgb),
        mixedRgb: [item.vm.r, item.vm.g, item.vm.bRgb],
        coveragePct: pct,
        note,
      });
      if (mixRecipes.length >= 10) break;
    }
  }

  return { sticks, stickMap, secondStickMap, secondStickProb, isKmMixMap, tunedRgb, mixRecipes };
}

interface StructureTensorStageResult {
  sxx: Float32Array;
  sxy: Float32Array;
  syy: Float32Array;
  gradMag: Float32Array;
}

/** Compute smoothed 2×2 luminance structure tensor (independent of contourFollow / strokeAngleDeg). */
function computeStructureTensor(
  tunedRgb: Float32Array,
  width: number,
  height: number
): StructureTensorStageResult {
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
  return { sxx, sxy, syy, gradMag };
}

/**
 * Resolve contour-tangent stroke orientation field from a precomputed 2×2 structure tensor.
 * Blends local contour tangent with `strokeAngleDeg` according to `contourFollow`.
 */
function resolveStrokeFlowField(
  tensor: StructureTensorStageResult,
  n: number,
  contourFollow: number,
  strokeAngleDeg: number
): { tx: Float32Array; ty: Float32Array; gradMag: Float32Array; flowAngle: Float32Array } {
  const { sxx, sxy, syy, gradMag } = tensor;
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
  /** Optional local-bounds freshly applied water impulse (length = bw * bh matching `bounds`). */
  impulseLocal?: Float32Array;
  /** Optional per-pixel target wet RGB (from calibrated wet swatches). */
  wetColorHintRgb?: Uint8ClampedArray;
  /** Use Kubelka-Munk subtractive pigment advection & mixing in wet wash (default true). */
  subtractiveMixing?: boolean;
  /** Optional callback fired after pigment dissolution (before capillary flow advection). */
  onDissolved?: () => void;
}

const HIGH_RES_WET_PROXY_THRESHOLD = 1600;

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
    impulseLocal,
    wetColorHintRgb,
  } = input;

  if (width <= 0 || height <= 0) return;

  const waterLoad = clamp(input.waterLoad, 0.05, 1.0);
  const solubility = getMediumSolubility(medium);
  const useSubtractive = input.subtractiveMixing !== false;
  const wetS = computePastelScatteringScale(0.74, medium, true);

  const x0 = clamp(Math.floor(bounds?.x0 ?? 0), 0, width - 1);
  const y0 = clamp(Math.floor(bounds?.y0 ?? 0), 0, height - 1);
  const x1 = clamp(Math.ceil(bounds?.x1 ?? width - 1), x0, width - 1);
  const y1 = clamp(Math.ceil(bounds?.y1 ?? height - 1), y0, height - 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const bn = bw * bh;
  const useLocalImpulse = Boolean(impulseLocal && impulseLocal.length === bn);

  // Step 1: Dissolve dry pigment into the wet wash buffer where water is present
  let anyWet = false;
  for (let ly = 0; ly < bh; ly++) {
    const y = y0 + ly;
    const row = y * width;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      const x = x0 + lx;
      const p = row + x;
      const wApplied = useLocalImpulse
        ? impulseLocal![lRow + lx]
        : impulseWater
          ? impulseWater[p]
          : waterMap[p];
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
          if (useSubtractive && prevW > 0.002) {
            const [mr, mg, mb] = mixRgbSubtractiveFast(
              wetPigmentRgb[j],
              wetPigmentRgb[j + 1],
              wetPigmentRgb[j + 2],
              wr,
              wg,
              wb,
              t,
              1.0,
              1.0,
              wetS,
              wetS
            );
            wetPigmentRgb[j] = mr;
            wetPigmentRgb[j + 1] = mg;
            wetPigmentRgb[j + 2] = mb;
          } else {
            wetPigmentRgb[j] = clamp(Math.round(wetPigmentRgb[j] * (1 - t) + wr * t), 0, 255);
            wetPigmentRgb[j + 1] = clamp(Math.round(wetPigmentRgb[j + 1] * (1 - t) + wg * t), 0, 255);
            wetPigmentRgb[j + 2] = clamp(Math.round(wetPigmentRgb[j + 2] * (1 - t) + wb * t), 0, 255);
          }
        }
        wetDeposit[p] = clamp(nextW, 0, 1.35);
      }
    }
  }

  if (!anyWet) return;

  // Step 2: Iterative valley-seeking capillary flow & pigment pooling in local scratch buffers.
  // For very high-res regions (> 1600px), run capillary diffusion on a 1/2-res grid (4× less RAM
  // and ~5× faster) and bilinearly upsample back to full res before full-res edge-ring calculation.
  input.onDissolved?.();
  const useHalfRes = Math.max(bw, bh) > HIGH_RES_WET_PROXY_THRESHOLD;
  const sw = useHalfRes ? Math.ceil(bw / 2) : bw;
  const sh = useHalfRes ? Math.ceil(bh / 2) : bh;
  const sn = sw * sh;

  let curMass = new Float32Array(sn);
  let curWater = new Float32Array(sn);
  let nxtMass = new Float32Array(sn);
  let nxtWater = new Float32Array(sn);
  const simPaper = useHalfRes ? new Float32Array(sn) : null;

  const fullIters = Math.round(3 + waterLoad * 7);
  const iters = useHalfRes ? Math.max(2, Math.round(fullIters * 0.65)) : fullIters;
  const flowBaseRate = 0.2 + waterLoad * 0.34;
  const valleyGain = 3.4 + waterLoad * 1.6;
  const capillaryBleed = 0.14 * waterLoad;

  if (useSubtractive) {
    // 8-band Kubelka-Munk K/S capillary advection: yellow & blue washes flowing into the same valley mix to green
    let curK = new Float32Array(sn * FAST_BANDS);
    let nxtK = new Float32Array(sn * FAST_BANDS);
    const scratchK = new Float32Array(FAST_BANDS);

    if (useHalfRes && simPaper) {
      for (let sy = 0; sy < sh; sy++) {
        const ly0 = sy * 2;
        const ly1 = Math.min(bh - 1, ly0 + 1);
        const sRow = sy * sw;
        for (let sx = 0; sx < sw; sx++) {
          const lx0 = sx * 2;
          const lx1 = Math.min(bw - 1, lx0 + 1);
          const sp = sRow + sx;
          let sumM = 0;
          let sumW = 0;
          let sumP = 0;
          let cnt = 0;
          const kOff = sp * FAST_BANDS;
          for (let ly = ly0; ly <= ly1; ly++) {
            const gRow = (y0 + ly) * width;
            for (let lx = lx0; lx <= lx1; lx++) {
              const gp = gRow + x0 + lx;
              const m = wetDeposit[gp];
              sumM += m;
              sumW += waterMap[gp];
              sumP += paperHeight[gp];
              cnt++;
              if (m > 1e-4) {
                const gj = gp * 3;
                rgbBytesToK8(wetPigmentRgb[gj], wetPigmentRgb[gj + 1], wetPigmentRgb[gj + 2], wetS, scratchK, 0);
                for (let b = 0; b < FAST_BANDS; b++) {
                  curK[kOff + b] += scratchK[b] * m;
                }
              }
            }
          }
          const invCnt = 1 / cnt;
          curMass[sp] = sumM * invCnt;
          curWater[sp] = sumW * invCnt;
          simPaper[sp] = sumP * invCnt;
          for (let b = 0; b < FAST_BANDS; b++) curK[kOff + b] *= invCnt;
        }
      }
    } else {
      for (let ly = 0; ly < bh; ly++) {
        const gRow = (y0 + ly) * width;
        const lRow = ly * bw;
        for (let lx = 0; lx < bw; lx++) {
          const gp = gRow + x0 + lx;
          const lp = lRow + lx;
          const m = wetDeposit[gp];
          curMass[lp] = m;
          curWater[lp] = waterMap[gp];
          if (m > 1e-4) {
            const gj = gp * 3;
            rgbBytesToK8(wetPigmentRgb[gj], wetPigmentRgb[gj + 1], wetPigmentRgb[gj + 2], wetS, scratchK, 0);
            const kOff = lp * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) {
              curK[kOff + b] = scratchK[b] * m;
            }
          }
        }
      }
    }

    for (let iter = 0; iter < iters; iter++) {
      nxtMass.fill(0);
      nxtWater.fill(0);
      nxtK.fill(0);

      for (let ly = 0; ly < sh; ly++) {
        const lRow = ly * sw;
        const gRow = (y0 + ly) * width;

        for (let lx = 0; lx < sw; lx++) {
          const lp = lRow + lx;
          const m = curMass[lp];
          const w = curWater[lp];
          const kOff = lp * FAST_BANDS;

          if (w <= 0.012) {
            nxtMass[lp] += m;
            nxtWater[lp] += w;
            if (m > 1e-6) {
              for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b];
            }
            continue;
          }

          const ph = simPaper ? simPaper[lp] : paperHeight[gRow + x0 + lx];
          let wL = 0;
          let wR = 0;
          let wU = 0;
          let wD = 0;

          if (lx > 0) {
            const nbW = curWater[lp - 1];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - 1] : paperHeight[gRow + x0 + lx - 1];
              const dh = ph - nbPh;
              wL = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (lx + 1 < sw) {
            const nbW = curWater[lp + 1];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + 1] : paperHeight[gRow + x0 + lx + 1];
              const dh = ph - nbPh;
              wR = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (ly > 0) {
            const nbW = curWater[lp - sw];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - sw] : paperHeight[gRow - width + x0 + lx];
              const dh = ph - nbPh;
              wU = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (ly + 1 < sh) {
            const nbW = curWater[lp + sw];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + sw] : paperHeight[gRow + width + x0 + lx];
              const dh = ph - nbPh;
              wD = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }

          const sumW = wL + wR + wU + wD;
          if (sumW <= 1e-6) {
            nxtMass[lp] += m;
            nxtWater[lp] += w;
            if (m > 1e-6) {
              for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b];
            }
            continue;
          }

          const valleyRetention = 0.58 + 0.42 * ph;
          const outFrac = clamp(flowBaseRate * w * valleyRetention, 0, 0.62);
          const keepFrac = 1 - outFrac;
          const hasMass = m > 1e-6;

          nxtMass[lp] += m * keepFrac;
          if (hasMass) {
            for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b] * keepFrac;
          }

          const waterOutFrac = outFrac * 0.35;
          nxtWater[lp] += w * (1 - waterOutFrac);

          const invSum = 1 / sumW;
          const waterOutScale = w * waterOutFrac * invSum;
          const massOutScale = outFrac * invSum;

          if (wL > 0) {
            const nb = lp - 1;
            const f = wL * massOutScale;
            nxtMass[nb] += m * f;
            nxtWater[nb] += wL * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            }
          }
          if (wR > 0) {
            const nb = lp + 1;
            const f = wR * massOutScale;
            nxtMass[nb] += m * f;
            nxtWater[nb] += wR * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            }
          }
          if (wU > 0) {
            const nb = lp - sw;
            const f = wU * massOutScale;
            nxtMass[nb] += m * f;
            nxtWater[nb] += wU * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            }
          }
          if (wD > 0) {
            const nb = lp + sw;
            const f = wD * massOutScale;
            nxtMass[nb] += m * f;
            nxtWater[nb] += wD * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            }
          }
        }
      }

      // Ping-pong swap avoids copying hundreds of MB per iteration
      const tmpM = curMass; curMass = nxtMass; nxtMass = tmpM;
      const tmpW = curWater; curWater = nxtWater; nxtWater = tmpW;
      const tmpK = curK; curK = nxtK; nxtK = tmpK;
    }

    if (useHalfRes) {
      // Resolve half-res K-M pigment RGB once, then bilinearly upsample mass, water, and pigment RGB
      const halfRgb = new Uint8ClampedArray(sn * 3);
      for (let sp = 0; sp < sn; sp++) {
        const rawM = curMass[sp];
        if (rawM > 1e-4) {
          const [rr, gg, bb] = ks8ToSrgbBytes(curK, sp * FAST_BANDS, wetS * rawM);
          const sj = sp * 3;
          halfRgb[sj] = rr;
          halfRgb[sj + 1] = gg;
          halfRgb[sj + 2] = bb;
        }
      }
      const maxSx = sw - 1;
      const maxSy = sh - 1;
      for (let ly = 0; ly < bh; ly++) {
        const fy = (ly + 0.5) * 0.5 - 0.5;
        const sy0 = fy < 0 ? 0 : fy > maxSy ? maxSy : Math.floor(fy);
        const sy1 = sy0 < maxSy ? sy0 + 1 : maxSy;
        const ty = fy < 0 ? 0 : fy > maxSy ? 0 : fy - sy0;
        const r0 = sy0 * sw;
        const r1 = sy1 * sw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < bw; lx++) {
          const fx = (lx + 0.5) * 0.5 - 0.5;
          const sx0 = fx < 0 ? 0 : fx > maxSx ? maxSx : Math.floor(fx);
          const sx1 = sx0 < maxSx ? sx0 + 1 : maxSx;
          const tx = fx < 0 ? 0 : fx > maxSx ? 0 : fx - sx0;
          const i00 = r0 + sx0;
          const i10 = r0 + sx1;
          const i01 = r1 + sx0;
          const i11 = r1 + sx1;
          const w00 = (1 - tx) * (1 - ty);
          const w10 = tx * (1 - ty);
          const w01 = (1 - tx) * ty;
          const w11 = tx * ty;

          const m = curMass[i00] * w00 + curMass[i10] * w10 + curMass[i01] * w01 + curMass[i11] * w11;
          const wv = curWater[i00] * w00 + curWater[i10] * w10 + curWater[i01] * w01 + curWater[i11] * w11;
          const gp = gRow + x0 + lx;
          wetDeposit[gp] = clamp(m, 0, 1.35);
          waterMap[gp] = clamp(wv, 0, 1);
          if (m > 1e-4) {
            const mw00 = curMass[i00] * w00;
            const mw10 = curMass[i10] * w10;
            const mw01 = curMass[i01] * w01;
            const mw11 = curMass[i11] * w11;
            const invMw = 1 / Math.max(1e-6, mw00 + mw10 + mw01 + mw11);
            const j00 = i00 * 3;
            const j10 = i10 * 3;
            const j01 = i01 * 3;
            const j11 = i11 * 3;
            const gj = gp * 3;
            wetPigmentRgb[gj] = clamp(Math.round((halfRgb[j00] * mw00 + halfRgb[j10] * mw10 + halfRgb[j01] * mw01 + halfRgb[j11] * mw11) * invMw), 0, 255);
            wetPigmentRgb[gj + 1] = clamp(Math.round((halfRgb[j00 + 1] * mw00 + halfRgb[j10 + 1] * mw10 + halfRgb[j01 + 1] * mw01 + halfRgb[j11 + 1] * mw11) * invMw), 0, 255);
            wetPigmentRgb[gj + 2] = clamp(Math.round((halfRgb[j00 + 2] * mw00 + halfRgb[j10 + 2] * mw10 + halfRgb[j01 + 2] * mw01 + halfRgb[j11 + 2] * mw11) * invMw), 0, 255);
          }
        }
      }
    } else {
      for (let ly = 0; ly < bh; ly++) {
        const lRow = ly * bw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < bw; lx++) {
          const lp = lRow + lx;
          const gp = gRow + x0 + lx;
          const rawM = curMass[lp];
          const m = clamp(rawM, 0, 1.35);
          wetDeposit[gp] = m;
          waterMap[gp] = clamp(curWater[lp], 0, 1);
          if (rawM > 1e-4) {
            const gj = gp * 3;
            // Passing `wetS * rawM` evaluates (curK / rawM) / wetS without dividing 8 bands
            const [rr, gg, bb] = ks8ToSrgbBytes(curK, lp * FAST_BANDS, wetS * rawM);
            wetPigmentRgb[gj] = rr;
            wetPigmentRgb[gj + 1] = gg;
            wetPigmentRgb[gj + 2] = bb;
          }
        }
      }
    }
  } else {
    let curR = new Float32Array(sn);
    let curG = new Float32Array(sn);
    let curB = new Float32Array(sn);
    let nxtR = new Float32Array(sn);
    let nxtG = new Float32Array(sn);
    let nxtB = new Float32Array(sn);

    if (useHalfRes && simPaper) {
      for (let sy = 0; sy < sh; sy++) {
        const ly0 = sy * 2;
        const ly1 = Math.min(bh - 1, ly0 + 1);
        const sRow = sy * sw;
        for (let sx = 0; sx < sw; sx++) {
          const lx0 = sx * 2;
          const lx1 = Math.min(bw - 1, lx0 + 1);
          const sp = sRow + sx;
          let sumM = 0;
          let sumW = 0;
          let sumP = 0;
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let cnt = 0;
          for (let ly = ly0; ly <= ly1; ly++) {
            const gRow = (y0 + ly) * width;
            for (let lx = lx0; lx <= lx1; lx++) {
              const gp = gRow + x0 + lx;
              const m = wetDeposit[gp];
              const gj = gp * 3;
              sumM += m;
              sumW += waterMap[gp];
              sumP += paperHeight[gp];
              sumR += wetPigmentRgb[gj] * m;
              sumG += wetPigmentRgb[gj + 1] * m;
              sumB += wetPigmentRgb[gj + 2] * m;
              cnt++;
            }
          }
          const invCnt = 1 / cnt;
          curMass[sp] = sumM * invCnt;
          curWater[sp] = sumW * invCnt;
          simPaper[sp] = sumP * invCnt;
          curR[sp] = sumR * invCnt;
          curG[sp] = sumG * invCnt;
          curB[sp] = sumB * invCnt;
        }
      }
    } else {
      for (let ly = 0; ly < bh; ly++) {
        const gRow = (y0 + ly) * width;
        const lRow = ly * bw;
        for (let lx = 0; lx < bw; lx++) {
          const gp = gRow + x0 + lx;
          const lp = lRow + lx;
          const m = wetDeposit[gp];
          curMass[lp] = m;
          curWater[lp] = waterMap[gp];
          const gj = gp * 3;
          curR[lp] = wetPigmentRgb[gj] * m;
          curG[lp] = wetPigmentRgb[gj + 1] * m;
          curB[lp] = wetPigmentRgb[gj + 2] * m;
        }
      }
    }

    for (let iter = 0; iter < iters; iter++) {
      nxtMass.fill(0);
      nxtR.fill(0);
      nxtG.fill(0);
      nxtB.fill(0);
      nxtWater.fill(0);

      for (let ly = 0; ly < sh; ly++) {
        const lRow = ly * sw;
        const gRow = (y0 + ly) * width;

        for (let lx = 0; lx < sw; lx++) {
          const lp = lRow + lx;
          const m = curMass[lp];
          const w = curWater[lp];

          if (w <= 0.012) {
            nxtMass[lp] += m;
            nxtR[lp] += curR[lp];
            nxtG[lp] += curG[lp];
            nxtB[lp] += curB[lp];
            nxtWater[lp] += w;
            continue;
          }

          const ph = simPaper ? simPaper[lp] : paperHeight[gRow + x0 + lx];
          let wL = 0;
          let wR = 0;
          let wU = 0;
          let wD = 0;

          if (lx > 0) {
            const nbW = curWater[lp - 1];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - 1] : paperHeight[gRow + x0 + lx - 1];
              const dh = ph - nbPh;
              wL = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (lx + 1 < sw) {
            const nbW = curWater[lp + 1];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + 1] : paperHeight[gRow + x0 + lx + 1];
              const dh = ph - nbPh;
              wR = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (ly > 0) {
            const nbW = curWater[lp - sw];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - sw] : paperHeight[gRow - width + x0 + lx];
              const dh = ph - nbPh;
              wU = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (ly + 1 < sh) {
            const nbW = curWater[lp + sw];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + sw] : paperHeight[gRow + width + x0 + lx];
              const dh = ph - nbPh;
              wD = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }

          const sumW = wL + wR + wU + wD;
          if (sumW <= 1e-6) {
            nxtMass[lp] += m;
            nxtR[lp] += curR[lp];
            nxtG[lp] += curG[lp];
            nxtB[lp] += curB[lp];
            nxtWater[lp] += w;
            continue;
          }

          const valleyRetention = 0.58 + 0.42 * ph;
          const outFrac = clamp(flowBaseRate * w * valleyRetention, 0, 0.62);
          const keepFrac = 1 - outFrac;
          const rVal = curR[lp];
          const gVal = curG[lp];
          const bVal = curB[lp];

          nxtMass[lp] += m * keepFrac;
          nxtR[lp] += rVal * keepFrac;
          nxtG[lp] += gVal * keepFrac;
          nxtB[lp] += bVal * keepFrac;

          const waterOutFrac = outFrac * 0.35;
          nxtWater[lp] += w * (1 - waterOutFrac);

          const invSum = 1 / sumW;
          const waterOutScale = w * waterOutFrac * invSum;
          const massOutScale = outFrac * invSum;

          if (wL > 0) {
            const nb = lp - 1;
            const f = wL * massOutScale;
            nxtMass[nb] += m * f;
            nxtR[nb] += rVal * f;
            nxtG[nb] += gVal * f;
            nxtB[nb] += bVal * f;
            nxtWater[nb] += wL * waterOutScale;
          }
          if (wR > 0) {
            const nb = lp + 1;
            const f = wR * massOutScale;
            nxtMass[nb] += m * f;
            nxtR[nb] += rVal * f;
            nxtG[nb] += gVal * f;
            nxtB[nb] += bVal * f;
            nxtWater[nb] += wR * waterOutScale;
          }
          if (wU > 0) {
            const nb = lp - sw;
            const f = wU * massOutScale;
            nxtMass[nb] += m * f;
            nxtR[nb] += rVal * f;
            nxtG[nb] += gVal * f;
            nxtB[nb] += bVal * f;
            nxtWater[nb] += wU * waterOutScale;
          }
          if (wD > 0) {
            const nb = lp + sw;
            const f = wD * massOutScale;
            nxtMass[nb] += m * f;
            nxtR[nb] += rVal * f;
            nxtG[nb] += gVal * f;
            nxtB[nb] += bVal * f;
            nxtWater[nb] += wD * waterOutScale;
          }
        }
      }

      const tmpM = curMass; curMass = nxtMass; nxtMass = tmpM;
      const tmpW = curWater; curWater = nxtWater; nxtWater = tmpW;
      const tmpR = curR; curR = nxtR; nxtR = tmpR;
      const tmpG = curG; curG = nxtG; nxtG = tmpG;
      const tmpB = curB; curB = nxtB; nxtB = tmpB;
    }

    if (useHalfRes) {
      const maxSx = sw - 1;
      const maxSy = sh - 1;
      for (let ly = 0; ly < bh; ly++) {
        const fy = (ly + 0.5) * 0.5 - 0.5;
        const sy0 = fy < 0 ? 0 : fy > maxSy ? maxSy : Math.floor(fy);
        const sy1 = sy0 < maxSy ? sy0 + 1 : maxSy;
        const ty = fy < 0 ? 0 : fy > maxSy ? 0 : fy - sy0;
        const r0 = sy0 * sw;
        const r1 = sy1 * sw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < bw; lx++) {
          const fx = (lx + 0.5) * 0.5 - 0.5;
          const sx0 = fx < 0 ? 0 : fx > maxSx ? maxSx : Math.floor(fx);
          const sx1 = sx0 < maxSx ? sx0 + 1 : maxSx;
          const tx = fx < 0 ? 0 : fx > maxSx ? 0 : fx - sx0;
          const i00 = r0 + sx0;
          const i10 = r0 + sx1;
          const i01 = r1 + sx0;
          const i11 = r1 + sx1;
          const w00 = (1 - tx) * (1 - ty);
          const w10 = tx * (1 - ty);
          const w01 = (1 - tx) * ty;
          const w11 = tx * ty;

          const m = curMass[i00] * w00 + curMass[i10] * w10 + curMass[i01] * w01 + curMass[i11] * w11;
          const wv = curWater[i00] * w00 + curWater[i10] * w10 + curWater[i01] * w01 + curWater[i11] * w11;
          const gp = gRow + x0 + lx;
          wetDeposit[gp] = clamp(m, 0, 1.35);
          waterMap[gp] = clamp(wv, 0, 1);
          if (m > 1e-4) {
            const rr = curR[i00] * w00 + curR[i10] * w10 + curR[i01] * w01 + curR[i11] * w11;
            const gg = curG[i00] * w00 + curG[i10] * w10 + curG[i01] * w01 + curG[i11] * w11;
            const bb = curB[i00] * w00 + curB[i10] * w10 + curB[i01] * w01 + curB[i11] * w11;
            const gj = gp * 3;
            wetPigmentRgb[gj] = clamp(Math.round(rr / m), 0, 255);
            wetPigmentRgb[gj + 1] = clamp(Math.round(gg / m), 0, 255);
            wetPigmentRgb[gj + 2] = clamp(Math.round(bb / m), 0, 255);
          }
        }
      }
    } else {
      for (let ly = 0; ly < bh; ly++) {
        const lRow = ly * bw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < bw; lx++) {
          const lp = lRow + lx;
          const gp = gRow + x0 + lx;
          const m = clamp(curMass[lp], 0, 1.35);
          wetDeposit[gp] = m;
          waterMap[gp] = clamp(curWater[lp], 0, 1);
          if (m > 1e-4) {
            const gj = gp * 3;
            wetPigmentRgb[gj] = clamp(Math.round(curR[lp] / m), 0, 255);
            wetPigmentRgb[gj + 1] = clamp(Math.round(curG[lp] / m), 0, 255);
            wetPigmentRgb[gj + 2] = clamp(Math.round(curB[lp] / m), 0, 255);
          }
        }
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

export interface PastelProgressFrame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Human-readable label for the current synthesis stage. */
  stage: string;
  /** Overall synthesis progress estimate in [0, 100]. */
  percent: number;
}

export interface PastelDryStageSnapshot {
  dryPigmentRgb: Uint8ClampedArray;
  dryDeposit: Float32Array;
  toothLoad: Float32Array;
  impastoHeight: Float32Array;
  flowAngle: Float32Array;
  strokeCount: number;
}

export interface PastelUnderpaintingWashSnapshot {
  dryPigmentRgb: Uint8ClampedArray;
  dryDeposit: Float32Array;
  toothLoad: Float32Array;
  impastoHeight: Float32Array;
  flowAngle: Float32Array;
  strokeCount: number;
  wetPigmentRgb: Uint8ClampedArray;
  wetDeposit: Float32Array;
  waterMap: Float32Array;
  wetEdgeRing: Float32Array;
}

/**
 * Optional persistent stage cache reused across invocations inside `pastelChalk.worker.ts`
 * so slider tweaks skip unchanged upstream stages (paper, stick matching, structure tensor,
 * base dry laydown, wet underpainting wash, diminishing-returns analysis, and final dry synthesis).
 */
export interface PastelEngineCache {
  paperKey?: string;
  paperHeight?: Float32Array;
  stickMatchKey?: string;
  stickMatch?: StickMatchStageResult;
  tensorKey?: string;
  tensor?: StructureTensorStageResult;
  ribbonFlowKey?: string;
  ribbonFlowTx?: Float32Array;
  ribbonFlowTy?: Float32Array;
  regionKey?: string;
  regionSeg?: FormRegionSegmentation;
  baseDryKey?: string;
  baseDryStage?: PastelDryStageSnapshot;
  underpaintingWashKey?: string;
  underpaintingWashStage?: PastelUnderpaintingWashSnapshot;
  dryStageKey?: string;
  dryStage?: PastelDryStageSnapshot;
  layerAnalysisKey?: string;
  layerAnalysis?: LayerDiminishingReturnsAnalysis;
}

interface FormRegionSegmentation {
  regionId: Int32Array;
  numRegions: number;
  /** Per-region unified direction cos/sin (absolute angle for both planar-regions and sculpted-facets). */
  regionCos: Float32Array;
  regionSin: Float32Array;
  /** Dominant stick index per region. */
  regionStick: Uint8Array;
  /** Mean tuned RGB of each region (used for accurate 1-stick or 2-stick K-M planar color matching). */
  regionMeanR: Float32Array;
  regionMeanG: Float32Array;
  regionMeanB: Float32Array;
  /** Subtle directional lighting tilt [-1..+1] per facet based on its tilted plane angle. */
  regionToneTilt: Float32Array;
  /** 1 on pixels adjacent to a different regionId. */
  isBorder: Uint8Array;
}

/** 2-pass box-blurred RGB guide image used to simplify sub-stick photographic intricacy (leaves, twigs, wires) into bold pastel masses. */
function buildSmoothedGuideRgb(
  rgb: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const r = Math.max(0, Math.round(radius));
  if (r <= 0) return rgb;
  const n = width * height;
  const chR = new Float32Array(n);
  const chG = new Float32Array(n);
  const chB = new Float32Array(n);
  for (let p = 0, j = 0; p < n; p++, j += 3) {
    chR[p] = rgb[j];
    chG[p] = rgb[j + 1];
    chB[p] = rgb[j + 2];
  }
  const bR = r >= 2 ? boxBlurFloat(boxBlurFloat(chR, width, height, r), width, height, r) : boxBlurFloat(chR, width, height, r);
  const bG = r >= 2 ? boxBlurFloat(boxBlurFloat(chG, width, height, r), width, height, r) : boxBlurFloat(chG, width, height, r);
  const bB = r >= 2 ? boxBlurFloat(boxBlurFloat(chB, width, height, r), width, height, r) : boxBlurFloat(chB, width, height, r);
  const out = new Float32Array(n * 3);
  for (let p = 0, j = 0; p < n; p++, j += 3) {
    out[j] = bR[p];
    out[j + 1] = bG[p];
    out[j + 2] = bB[p];
  }
  return out;
}

/**
 * Segment the artwork into either organic edge-hugging color regions (`planar-regions`, SLIC +
 * adjacent color merging + morphological shape smoothing) or angular polygonal value planes
 * (`sculpted-facets`, staggered Voronoi with tonal plane bias). Runs in O(n) via local 2S×2S search windows.
 */
function buildFormRegionSegmentation(
  tunedRgb: Float32Array,
  stickMap: Uint8Array,
  stickCount: number,
  gradMag: Float32Array,
  tx: Float32Array,
  ty: Float32Array,
  width: number,
  height: number,
  mode: 'planar-regions' | 'sculpted-facets',
  regionScale: number,
  edgeLockStrength: number,
  facetAngleSpreadDeg: number,
  seed: number,
  baseWidthPx = 8,
  formSimplification = 0.55
): FormRegionSegmentation {
  const n = width * height;
  const minDim = Math.max(8, Math.min(width, height));
  const scale = clamp(regionScale, 0.25, 2.5);
  const edgeLock = clamp(edgeLockStrength, 0, 1);
  const spreadDeg = clamp(facetAngleSpreadDeg, 0, 90);
  const simp = clamp(formSimplification, 0, 1);

  // Pre-smooth RGB at stick scale before clustering so intricate leaves/twigs simplify into bold pastel masses
  const preBlurR = simp > 0.02 ? clamp(Math.round(baseWidthPx * (0.12 + simp * 0.36)), 1, 14) : 0;
  const segRgb = preBlurR > 0 ? buildSmoothedGuideRgb(tunedRgb, width, height, preBlurR) : tunedRgb;

  const isFacet = mode === 'sculpted-facets';
  const baseFrac = isFacet ? 0.105 : 0.088;
  const S = clamp(Math.round(minDim * baseFrac * scale * (0.9 + simp * 0.35)), isFacet ? 6 : 5, 148);
  const cols = Math.max(2, Math.ceil(width / S));
  const rows = Math.max(2, Math.ceil(height / S));
  const initK = cols * rows;

  const cx = new Float32Array(initK);
  const cy = new Float32Array(initK);
  const cR = new Float32Array(initK);
  const cG = new Float32Array(initK);
  const cB = new Float32Array(initK);
  const cL = new Float32Array(initK);

  // Seed centers: staggered triangular lattice for facets, jittered grid nudged off edges for planar regions
  for (let gy = 0; gy < rows; gy++) {
    const rowStagger = isFacet && (gy & 1) === 1 ? 0.5 : 0;
    for (let gx = 0; gx < cols; gx++) {
      const k = gy * cols + gx;
      const jx = (hash01(gx, gy, seed + 701) - 0.5) * S * (isFacet ? 0.64 : 0.3);
      const jy = (hash01(gx, gy, seed + 709) - 0.5) * S * (isFacet ? 0.64 : 0.3);
      let sx = clamp(Math.round((gx + 0.5 + rowStagger) * S + jx), 0, width - 1);
      let sy = clamp(Math.round((gy + 0.5) * S + jy), 0, height - 1);

      // Nudge seed to lowest-gradient pixel in 3x3 neighborhood so centers sit inside forms
      let bestG = gradMag[sy * width + sx];
      let bx = sx;
      let by = sy;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = sy + dy;
        if (ny < 0 || ny >= height) continue;
        const rOff = ny * width;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = sx + dx;
          if (nx < 0 || nx >= width) continue;
          const g = gradMag[rOff + nx];
          if (g < bestG) {
            bestG = g;
            bx = nx;
            by = ny;
          }
        }
      }
      sx = bx;
      sy = by;
      cx[k] = sx;
      cy[k] = sy;
      const j = (sy * width + sx) * 3;
      cR[k] = segRgb[j];
      cG[k] = segRgb[j + 1];
      cB[k] = segRgb[j + 2];
      cL[k] = 0.2126 * cR[k] + 0.7152 * cG[k] + 0.0722 * cB[k];
    }
  }

  const labels = new Int32Array(n);
  const dists = new Float32Array(n);
  const sumX = new Float64Array(initK);
  const sumY = new Float64Array(initK);
  const sumR = new Float64Array(initK);
  const sumG = new Float64Array(initK);
  const sumB = new Float64Array(initK);
  const counts = new Uint32Array(initK);

  const iters = isFacet ? 2 : 3;
  const searchR = Math.ceil(S * (isFacet ? 1.55 : 1.35));
  const invS2 = 1 / Math.max(1, S * S);
  // Planar: color-dominant SLIC; Facets: spatial Voronoi with moderate tonal-plane alignment
  const planarSpatialW = (14 + (1 - edgeLock) * 38 + simp * 18) * (14 + (1 - edgeLock) * 38 + simp * 18) * invS2;
  const facetTonalW = (0.04 + 0.22 * edgeLock * (1 - simp * 0.4)) * (S / 16) * (S / 16);

  for (let iter = 0; iter < iters; iter++) {
    dists.fill(Infinity);
    for (let k = 0; k < initK; k++) {
      const kx = cx[k];
      const ky = cy[k];
      const kr = cR[k];
      const kg = cG[k];
      const kb = cB[k];
      const kl = cL[k];
      const x0 = Math.max(0, Math.floor(kx - searchR));
      const x1 = Math.min(width - 1, Math.ceil(kx + searchR));
      const y0 = Math.max(0, Math.floor(ky - searchR));
      const y1 = Math.min(height - 1, Math.ceil(ky + searchR));

      for (let y = y0; y <= y1; y++) {
        const dy = y - ky;
        const dy2 = dy * dy;
        const row = y * width;
        for (let x = x0; x <= x1; x++) {
          const p = row + x;
          const dx = x - kx;
          const dSp = dx * dx + dy2;
          let d: number;
          if (isFacet) {
            const j = p * 3;
            const lum = 0.2126 * segRgb[j] + 0.7152 * segRgb[j + 1] + 0.0722 * segRgb[j + 2];
            const dl = lum - kl;
            d = dSp + dl * dl * facetTonalW;
          } else {
            const j = p * 3;
            const dr = segRgb[j] - kr;
            const dg = segRgb[j + 1] - kg;
            const db = segRgb[j + 2] - kb;
            d = dr * dr + dg * dg + db * db + dSp * planarSpatialW;
          }
          if (d < dists[p]) {
            dists[p] = d;
            labels[p] = k;
          }
        }
      }
    }

    if (iter < iters - 1) {
      sumX.fill(0);
      sumY.fill(0);
      sumR.fill(0);
      sumG.fill(0);
      sumB.fill(0);
      counts.fill(0);
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const p = row + x;
          const k = labels[p];
          const j = p * 3;
          sumX[k] += x;
          sumY[k] += y;
          sumR[k] += segRgb[j];
          sumG[k] += segRgb[j + 1];
          sumB[k] += segRgb[j + 2];
          counts[k]++;
        }
      }
      for (let k = 0; k < initK; k++) {
        const cnt = counts[k];
        if (cnt === 0) continue;
        const inv = 1 / cnt;
        // Keep facet centers anchored closer to angular Voronoi lattice for straighter edges
        if (isFacet) {
          cx[k] = cx[k] * 0.68 + sumX[k] * inv * 0.32;
          cy[k] = cy[k] * 0.68 + sumY[k] * inv * 0.32;
        } else {
          cx[k] = sumX[k] * inv;
          cy[k] = sumY[k] * inv;
        }
        cR[k] = sumR[k] * inv;
        cG[k] = sumG[k] * inv;
        cB[k] = sumB[k] * inv;
        cL[k] = 0.2126 * cR[k] + 0.7152 * cG[k] + 0.0722 * cB[k];
      }
    }
  }

  // Recompute final cluster means from smoothed guide RGB
  sumR.fill(0);
  sumG.fill(0);
  sumB.fill(0);
  counts.fill(0);
  for (let p = 0, j = 0; p < n; p++, j += 3) {
    const k = labels[p];
    sumR[k] += segRgb[j];
    sumG[k] += segRgb[j + 1];
    sumB[k] += segRgb[j + 2];
    counts[k]++;
  }
  for (let k = 0; k < initK; k++) {
    if (counts[k] > 0) {
      const inv = 1 / counts[k];
      cR[k] = sumR[k] * inv;
      cG[k] = sumG[k] * inv;
      cB[k] = sumB[k] * inv;
    }
  }

  // Planar Regions: merge adjacent superpixels with similar color & absorb tiny leaf/skyline slivers
  if (!isFacet) {
    const parent = new Int32Array(initK);
    for (let k = 0; k < initK; k++) parent[k] = k;
    const find = (a: number): number => {
      let r = a;
      while (parent[r] !== r) r = parent[r];
      let cur = a;
      while (parent[cur] !== r) {
        const next = parent[cur];
        parent[cur] = r;
        cur = next;
      }
      return r;
    };
    const mergeThresh = 16 + (1 - edgeLock) * 26;
    const mergeThresh2 = mergeThresh * mergeThresh * 3;
    const minArea = Math.round(baseWidthPx * baseWidthPx * (0.28 + simp * 0.85));
    const tryMerge = (a: number, b: number, forceSmall = false) => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return;
      const dr = cR[ra] - cR[rb];
      const dg = cG[ra] - cG[rb];
      const db = cB[ra] - cB[rb];
      const d2 = dr * dr + dg * dg + db * db;
      const isTiny = forceSmall && (counts[ra] < minArea || counts[rb] < minArea);
      if (d2 <= mergeThresh2 || (isTiny && d2 <= mergeThresh2 * 1.45)) {
        const total = counts[ra] + counts[rb];
        if (total > 0) {
          cR[ra] = (cR[ra] * counts[ra] + cR[rb] * counts[rb]) / total;
          cG[ra] = (cG[ra] * counts[ra] + cG[rb] * counts[rb]) / total;
          cB[ra] = (cB[ra] * counts[ra] + cB[rb] * counts[rb]) / total;
          counts[ra] = total;
        }
        parent[rb] = ra;
      }
    };

    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        const a = labels[p];
        if (x + 1 < width && labels[p + 1] !== a) tryMerge(a, labels[p + 1], false);
        if (y + 1 < height && labels[p + width] !== a) tryMerge(a, labels[p + width], false);
      }
    }
    if (simp > 0.05) {
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const p = row + x;
          const a = labels[p];
          if (x + 1 < width && labels[p + 1] !== a) tryMerge(a, labels[p + 1], true);
          if (y + 1 < height && labels[p + width] !== a) tryMerge(a, labels[p + width], true);
        }
      }
    }
    for (let p = 0; p < n; p++) {
      labels[p] = find(labels[p]);
    }

    // Morphological radial majority smoothing: removes lacy twig cutouts & tiny sky pinholes inside trees
    const smoothPasses = simp > 0.2 ? 2 : 1;
    const rad = clamp(Math.round(1 + simp * Math.min(4, baseWidthPx * 0.28)), 1, 5);
    const scratch = new Int32Array(n);
    const candIds = new Int32Array(9);
    const candCnt = new Uint8Array(9);
    for (let sp = 0; sp < smoothPasses; sp++) {
      scratch.set(labels);
      for (let y = rad; y < height - rad; y++) {
        const row = y * width;
        for (let x = rad; x < width - rad; x++) {
          const p = row + x;
          const cur = labels[p];
          // Fast skip interior pixels whose cardinal + diagonal neighbors all match
          const n1 = labels[p - rad];
          const n2 = labels[p + rad];
          const n3 = labels[p - rad * width];
          const n4 = labels[p + rad * width];
          if (n1 === cur && n2 === cur && n3 === cur && n4 === cur) continue;
          const rDiag = Math.max(1, (rad * 7) >> 3);
          const n5 = labels[(y - rDiag) * width + (x - rDiag)];
          const n6 = labels[(y - rDiag) * width + (x + rDiag)];
          const n7 = labels[(y + rDiag) * width + (x - rDiag)];
          const n8 = labels[(y + rDiag) * width + (x + rDiag)];
          candIds[0] = cur;
          candIds[1] = n1;
          candIds[2] = n2;
          candIds[3] = n3;
          candIds[4] = n4;
          candIds[5] = n5;
          candIds[6] = n6;
          candIds[7] = n7;
          candIds[8] = n8;
          let bestId = cur;
          let bestVotes = 0;
          for (let i = 0; i < 9; i++) {
            const id = candIds[i];
            let v = 0;
            for (let j = 0; j < 9; j++) {
              if (candIds[j] === id) v++;
            }
            candCnt[i] = v;
            if (v > bestVotes) {
              bestVotes = v;
              bestId = id;
            }
          }
          if (bestVotes >= 5) scratch[p] = bestId;
        }
      }
      labels.set(scratch);
    }
  }

  // Compact active region IDs to 0..numRegions-1
  const idMap = new Int32Array(initK).fill(-1);
  let numRegions = 0;
  for (let p = 0; p < n; p++) {
    const raw = labels[p];
    let mapped = idMap[raw];
    if (mapped < 0) {
      mapped = numRegions++;
      idMap[raw] = mapped;
    }
    labels[p] = mapped;
  }

  // Compute per-region mean RGB, dominant stick, unified plane orientation, lighting tilt, and border mask
  const regCos = new Float32Array(numRegions);
  const regSin = new Float32Array(numRegions);
  const regStick = new Uint8Array(numRegions);
  const regMeanR = new Float32Array(numRegions);
  const regMeanG = new Float32Array(numRegions);
  const regMeanB = new Float32Array(numRegions);
  const regToneTilt = new Float32Array(numRegions);
  const isBorder = new Uint8Array(n);

  const regSumCos2 = new Float64Array(numRegions);
  const regSumSin2 = new Float64Array(numRegions);
  const regSumR = new Float64Array(numRegions);
  const regSumG = new Float64Array(numRegions);
  const regSumB = new Float64Array(numRegions);
  const regCnt = new Uint32Array(numRegions);
  const regStickVotes = new Uint32Array(numRegions * Math.max(1, stickCount));
  const safeStickCount = Math.max(1, stickCount);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const rid = labels[p];
      if (
        (x + 1 < width && labels[p + 1] !== rid) ||
        (y + 1 < height && labels[p + width] !== rid)
      ) {
        isBorder[p] = 1;
      }
      const j = p * 3;
      regSumR[rid] += tunedRgb[j];
      regSumG[rid] += tunedRgb[j + 1];
      regSumB[rid] += tunedRgb[j + 2];
      regCnt[rid]++;
      const vx = tx[p];
      const vy = ty[p];
      regSumCos2[rid] += vx * vx - vy * vy;
      regSumSin2[rid] += 2 * vx * vy;
      const sIdx = stickMap[p];
      if (sIdx < safeStickCount) {
        regStickVotes[rid * safeStickCount + sIdx]++;
      }
    }
  }

  for (let r = 0; r < numRegions; r++) {
    const cnt = Math.max(1, regCnt[r]);
    regMeanR[r] = regSumR[r] / cnt;
    regMeanG[r] = regSumG[r] / cnt;
    regMeanB[r] = regSumB[r] / cnt;

    let bestS = 0;
    let bestCnt = 0;
    const baseOff = r * safeStickCount;
    for (let s = 0; s < safeStickCount; s++) {
      const vote = regStickVotes[baseOff + s];
      if (vote > bestCnt) {
        bestCnt = vote;
        bestS = s;
      }
    }
    regStick[r] = bestS;

    // Deterministic golden-ratio / hash angular offset per plane
    const offsetFrac = ((r * 0.61803398875 + hash01(r, seed, 823) * 0.35) % 1) - 0.5;
    const offRad = (offsetFrac * spreadDeg * Math.PI) / 180;
    const meanAng = 0.5 * Math.atan2(regSumSin2[r], regSumCos2[r]);
    const finalAng = meanAng + offRad;
    regCos[r] = Math.cos(finalAng);
    regSin[r] = Math.sin(finalAng);
    // Subtle directional raking-light plane tilt for angular facets
    regToneTilt[r] = isFacet ? Math.cos(finalAng - 0.785) : 0;
  }

  return {
    regionId: labels,
    numRegions,
    regionCos: regCos,
    regionSin: regSin,
    regionStick: regStick,
    regionMeanR: regMeanR,
    regionMeanG: regMeanG,
    regionMeanB: regMeanB,
    regionToneTilt: regToneTilt,
    isBorder,
  };
}

interface LayerPassConfig {
  layer: number;
  label: string;
  progressLabel: string;
  stepMult: number;
  widthMult: number;
  lenMult: number;
  pressureMult: number;
  detailMode: 'all' | 'medium-detail' | 'fine-detail';
  loadCost: number;
}

function buildLayerPassSchedule(layerCount: number, medium: PastelMedium): LayerPassConfig[] {
  const isOil = medium === 'oil-pastel';
  const isNeocolor = medium === 'neocolor-ii';
  const count = clamp(Math.round(layerCount), PASTEL_LAYERS_MIN, PASTEL_LAYERS_MAX);

  const templates: ReadonlyArray<Omit<LayerPassConfig, 'layer'>> = [
    {
      label: 'Underpainting',
      progressLabel: 'Layer 1 · Broad underpainting…',
      stepMult: 1.04,
      widthMult: 1.42,
      lenMult: 1.3,
      pressureMult: isOil ? 0.72 : isNeocolor ? 0.68 : 0.6,
      detailMode: 'all',
      loadCost: 0.72,
    },
    {
      label: 'Primary Forms',
      progressLabel: 'Layer 2 · Blocking primary forms…',
      stepMult: 0.82,
      widthMult: 1.12,
      lenMult: 1.08,
      pressureMult: isOil ? 0.86 : isNeocolor ? 0.84 : 0.78,
      detailMode: 'all',
      loadCost: 0.88,
    },
    {
      label: 'Midtones',
      progressLabel: 'Layer 3 · Modeling midtones…',
      stepMult: 0.68,
      widthMult: 0.96,
      lenMult: 0.96,
      pressureMult: 0.96,
      detailMode: 'all',
      loadCost: 0.96,
    },
    {
      label: 'Refinement',
      progressLabel: 'Layer 4 · Refining contours & mixes…',
      stepMult: 0.62,
      widthMult: 0.78,
      lenMult: 0.82,
      pressureMult: 1.02,
      detailMode: 'all',
      loadCost: 1.02,
    },
    {
      label: 'Highlights',
      progressLabel: 'Layer 5 · Details & highlights…',
      stepMult: 0.56,
      widthMult: 0.62,
      lenMult: 0.7,
      pressureMult: isOil ? 1.12 : 1.08,
      detailMode: 'medium-detail',
      loadCost: 1.06,
    },
    {
      label: 'Fine Accents',
      progressLabel: 'Layer 6 · Crisp fine accents…',
      stepMult: 0.52,
      widthMult: 0.52,
      lenMult: 0.6,
      pressureMult: isOil ? 1.14 : 1.1,
      detailMode: 'fine-detail',
      loadCost: 1.08,
    },
  ];

  const out: LayerPassConfig[] = [];
  for (let i = 0; i < count; i++) {
    if (i < templates.length) {
      out.push({ layer: i + 1, ...templates[i] });
    } else {
      const layerNum = i + 1;
      out.push({
        layer: layerNum,
        label: `Heavy Layer ${layerNum}`,
        progressLabel: `Layer ${layerNum} · Heavy over-layering…`,
        stepMult: 0.56,
        widthMult: 0.54,
        lenMult: 0.62,
        pressureMult: 1.12,
        detailMode: 'all',
        loadCost: 1.12,
      });
    }
  }
  return out;
}

interface PassCompleteSnapshot {
  passIdx: number;
  layer: number;
  label: string;
  avgGrip: number;
  dryPigmentR: Float32Array;
  dryPigmentG: Float32Array;
  dryPigmentB: Float32Array;
  dryDeposit: Float32Array;
  toothLoad: Float32Array;
  dryK: Float32Array | null;
  dryS: Float32Array | null;
  dryErrR: Float32Array | null;
  dryErrG: Float32Array | null;
  dryErrB: Float32Array | null;
  dryStickState: Int16Array | null;
}

export interface PastelGenerateOptions {
  /** Optional callback invoked periodically with intermediate composite preview frames. */
  onProgress?: (frame: PastelProgressFrame) => void;
  /** Minimum elapsed ms before emitting the first progressive frame (avoids flicker on fast renders). */
  minInitialDelayMs?: number;
  /** Minimum ms between consecutive progressive preview frames. */
  minIntervalMs?: number;
  /** Maximum longest-edge dimension (px) for intermediate preview frames. */
  maxPreviewDimension?: number;
  /** Optional persistent stage cache owned by the caller (e.g. Web Worker). */
  cache?: PastelEngineCache;
  /** Stable identifier for the current source pixels (e.g. imageVersion + dims) used to key stage caches. */
  imageKey?: string;
  /** Skip the 8-layer diminishing-returns analysis pass (used for interactive proxy frames). */
  skipLayerAnalysis?: boolean;
  /** Fast interactive proxy mode: skip diminishing-returns analysis, combined buffers, and preflight metrics. */
  previewOnly?: boolean;
}

interface DryStageRunInput {
  safeW: number;
  safeH: number;
  params: PastelChalkParams;
  physMetrics: PhysicalStrokeMetrics;
  paperHeight: Float32Array;
  stickMatch: StickMatchStageResult;
  tensor?: StructureTensorStageResult;
  precomputedRibbonFlow?: { tx: Float32Array; ty: Float32Array };
  tx: Float32Array;
  ty: Float32Array;
  gradMag: Float32Array;
  flowAngle: Float32Array;
  regionSeg?: FormRegionSegmentation;
  effectiveWaterWash: number;
  useSubtractive: boolean;
  mixBlendStrength: number;
  layerCount: number;
  startPassIdx?: number;
  endPassIdx?: number;
  initialStrokeCount?: number;
  initialDry?: {
    dryPigmentRgb: Uint8ClampedArray;
    dryDeposit: Float32Array;
    toothLoad: Float32Array;
    impastoHeight: Float32Array;
  };
  wetPreviewOverlay?: {
    wetPigmentRgb: Uint8ClampedArray;
    wetDeposit: Float32Array;
    wetEdgeRing: Float32Array;
  };
  progressStartPct?: number;
  progressEndPct?: number;
  toothCapacity: PaperToothCapacityProfile;
  skipSmudge?: boolean;
  resolveDryRgb?: boolean;
  onPassComplete?: (snap: PassCompleteSnapshot) => void;
  onProgress?: (frame: PastelProgressFrame) => void;
  minInitialDelayMs: number;
  minIntervalMs: number;
  maxPreviewDim: number;
  startTimeMs: number;
  progressState: { lastEmitMs: number; hasEmittedProgress: boolean };
  emitWetPreview: (
    stage: string,
    percent: number,
    dryDeposit: Float32Array,
    impastoHeight: Float32Array,
    opts?: {
      dryPigmentR?: Float32Array;
      dryPigmentG?: Float32Array;
      dryPigmentB?: Float32Array;
      dryK?: Float32Array | null;
      dryS?: Float32Array | null;
      dryErrR?: Float32Array | null;
      dryErrG?: Float32Array | null;
      dryErrB?: Float32Array | null;
      dryStickState?: Int16Array | null;
      dryResolved?: Uint8ClampedArray;
      wet?: {
        wetPigmentRgb: Uint8ClampedArray;
        wetDeposit: Float32Array;
        wetEdgeRing: Float32Array;
      };
    },
    force?: boolean
  ) => void;
}

interface LocalRegionPairMix {
  s1: number;
  s2: number;
  p2: number;
  L: number;
  a: number;
  b: number;
  r: number;
  g: number;
  bRgb: number;
  sVal: number;
  tint: number;
  errR: number;
  errG: number;
  errB: number;
  k8: Float32Array;
}

const REGION_PAIR_MIX_CACHE_MAX = 8;
const regionPairMixCache = new Map<string, LocalRegionPairMix[]>();

function getOrBuildRegionPairMixes(
  sticks: ReadonlyArray<PastelStickSwatch>,
  stickRenderRgb: ReadonlyArray<[number, number, number]>,
  stickK8: Float32Array,
  stickS8: Float32Array,
  stickTint: Float32Array,
  stickErrR: Float32Array,
  stickErrG: Float32Array,
  stickErrB: Float32Array,
  medium: PastelMedium,
  useSubtractive: boolean
): LocalRegionPairMix[] {
  const kSticks = sticks.length;
  if (kSticks <= 1) return [];
  let key = `${medium}|${useSubtractive ? 1 : 0}|`;
  for (let i = 0; i < kSticks; i++) {
    const rgb = stickRenderRgb[i];
    key += `${sticks[i].code}:${rgb[0].toFixed(1)},${rgb[1].toFixed(1)},${rgb[2].toFixed(1)};`;
  }
  const cached = regionPairMixCache.get(key);
  if (cached) return cached;

  const pairMixes: LocalRegionPairMix[] = [];
  const ratios = [0.22, 0.42, 0.62, 0.8];
  for (let s1 = 0; s1 < kSticks; s1++) {
    const t1 = Math.max(0.15, stickTint[s1]);
    const o1 = s1 * FAST_BANDS;
    for (let s2 = s1 + 1; s2 < kSticks; s2++) {
      const t2 = Math.max(0.15, stickTint[s2]);
      const o2 = s2 * FAST_BANDS;
      for (let m = 0; m < ratios.length; m++) {
        const p2 = ratios[m];
        const w1 = (1 - p2) * t1;
        const w2 = p2 * t2;
        const invW = 1 / Math.max(1e-6, w1 + w2);
        const a1 = w1 * invW;
        const a2 = w2 * invW;
        const sMix = stickS8[s1] * a1 + stickS8[s2] * a2;
        const k8 = new Float32Array(FAST_BANDS);
        let mr: number;
        let mg: number;
        let mb: number;
        let er = 0;
        let eg = 0;
        let eb = 0;
        if (useSubtractive) {
          for (let b = 0; b < FAST_BANDS; b++) {
            k8[b] = stickK8[o1 + b] * a1 + stickK8[o2 + b] * a2;
          }
          er = stickErrR[s1] * a1 + stickErrR[s2] * a2;
          eg = stickErrG[s1] * a1 + stickErrG[s2] * a2;
          eb = stickErrB[s1] * a1 + stickErrB[s2] * a2;
          const [kr, kg, kb] = ks8ToSrgbBytes(k8, 0, sMix);
          mr = clamp(kr + er, 0, 255);
          mg = clamp(kg + eg, 0, 255);
          mb = clamp(kb + eb, 0, 255);
        } else {
          const rgb1 = stickRenderRgb[s1];
          const rgb2 = stickRenderRgb[s2];
          mr = rgb1[0] * (1 - p2) + rgb2[0] * p2;
          mg = rgb1[1] * (1 - p2) + rgb2[1] * p2;
          mb = rgb1[2] * (1 - p2) + rgb2[2] * p2;
        }
        const [mL, mA, mB] = rgbToLab(mr, mg, mb);
        pairMixes.push({
          s1: p2 > 0.5 ? s2 : s1,
          s2: p2 > 0.5 ? s1 : s2,
          p2,
          L: mL,
          a: mA,
          b: mB,
          r: mr,
          g: mg,
          bRgb: mb,
          sVal: sMix,
          tint: t1 * (1 - p2) + t2 * p2,
          errR: er,
          errG: eg,
          errB: eb,
          k8,
        });
      }
    }
  }
  pairMixes.sort((u, v) => u.L - v.L);

  if (regionPairMixCache.size >= REGION_PAIR_MIX_CACHE_MAX) {
    const oldest = regionPairMixCache.keys().next().value;
    if (oldest !== undefined) regionPairMixCache.delete(oldest);
  }
  regionPairMixCache.set(key, pairMixes);
  return pairMixes;
}

/**
 * Compute macro-diffused contour + curl-noise streamline flow field for `curved-ribbons`.
 * Reuses Stage 3's structure tensor (`sxx/sxy/syy`) and evaluates the low-frequency curl
 * potential on a 1/4-res grid with bilinear sampling (~16× fewer noise hashes).
 */
function computeCurvedRibbonFlow(
  tensor: StructureTensorStageResult,
  safeW: number,
  safeH: number,
  strokeAngleDeg: number,
  contourFollow: number,
  ribbonCurvature: number,
  seed: number
): { tx: Float32Array; ty: Float32Array } {
  const n = safeW * safeH;
  const minDim = Math.max(16, Math.min(safeW, safeH));
  const macroR = clamp(Math.round(minDim * 0.03), 4, 20);
  // Reuse Stage 3's smoothed tensor (r=4) and diffuse once more to reach macro scale
  const sxx = boxBlurFloat(tensor.sxx, safeW, safeH, macroR);
  const sxy = boxBlurFloat(tensor.sxy, safeW, safeH, macroR);
  const syy = boxBlurFloat(tensor.syy, safeW, safeH, macroR);

  let traceSum = 0;
  for (let p = 0; p < n; p++) traceSum += sxx[p] + syy[p];
  const meanTrace = Math.max(1e-6, traceSum / Math.max(1, n));
  const invNormTrace = 1 / (meanTrace * 1.4);

  const baseRad = ((strokeAngleDeg % 180) * Math.PI) / 180;
  const baseCos = Math.cos(baseRad);
  const baseSin = Math.sin(baseRad);
  const follow = clamp(0.35 + contourFollow * 0.65, 0, 1);

  // Precompute divergence-free 2D curl field on a 1/4-res grid (curlPeriod >= 28px -> smooth at 1/4 res)
  const curlPeriod = Math.max(28, minDim * (0.34 - ribbonCurvature * 0.14));
  const curlFreq = 1 / curlPeriod;
  const eps = 1.5;
  const psiAt = (x: number, y: number): number =>
    valueNoise2D(x * curlFreq, y * curlFreq, seed + 911) +
    0.45 * valueNoise2D(x * curlFreq * 2.15, y * curlFreq * 2.15, seed + 953);

  const sub = 4;
  const cw = Math.ceil(safeW / sub) + 2;
  const ch = Math.ceil(safeH / sub) + 2;
  const curlGridX = new Float32Array(cw * ch);
  const curlGridY = new Float32Array(cw * ch);
  const curlBlend = clamp(ribbonCurvature * 0.92, 0, 0.95);
  const invCurlBlend = 1 - curlBlend;
  const inv2Eps = 1 / (2 * eps);

  for (let gy = 0; gy < ch; gy++) {
    const sy = gy * sub;
    const gRow = gy * cw;
    for (let gx = 0; gx < cw; gx++) {
      const sx = gx * sub;
      const dPsiDx = (psiAt(sx + eps, sy) - psiAt(sx - eps, sy)) * inv2Eps;
      const dPsiDy = (psiAt(sx, sy + eps) - psiAt(sx, sy - eps)) * inv2Eps;
      const cLen = Math.hypot(dPsiDy, -dPsiDx);
      const curlX = cLen > 1e-6 ? dPsiDy / cLen : baseCos;
      const curlY = cLen > 1e-6 ? -dPsiDx / cLen : baseSin;
      let bgX = baseCos * invCurlBlend + curlX * curlBlend;
      let bgY = baseSin * invCurlBlend + curlY * curlBlend;
      const bgLen = Math.hypot(bgX, bgY) || 1;
      curlGridX[gRow + gx] = bgX / bgLen;
      curlGridY[gRow + gx] = bgY / bgLen;
    }
  }

  const flowTx = new Float32Array(n);
  const flowTy = new Float32Array(n);
  const invSub = 1 / sub;

  for (let y = 0; y < safeH; y++) {
    const fy = y * invSub;
    const gy0 = fy | 0;
    const wy = fy - gy0;
    const r0 = gy0 * cw;
    const r1 = (gy0 + 1) * cw;
    const row = y * safeW;

    for (let x = 0; x < safeW; x++) {
      const fx = x * invSub;
      const gx0 = fx | 0;
      const wx = fx - gx0;
      const i00 = r0 + gx0;
      const i10 = i00 + 1;
      const i01 = r1 + gx0;
      const i11 = i01 + 1;
      const bgX0 = curlGridX[i00] + (curlGridX[i10] - curlGridX[i00]) * wx;
      const bgX1 = curlGridX[i01] + (curlGridX[i11] - curlGridX[i01]) * wx;
      const bgY0 = curlGridY[i00] + (curlGridY[i10] - curlGridY[i00]) * wx;
      const bgY1 = curlGridY[i01] + (curlGridY[i11] - curlGridY[i01]) * wx;
      const bgX = bgX0 + (bgX1 - bgX0) * wy;
      const bgY = bgY0 + (bgY1 - bgY0) * wy;

      const p = row + x;
      const a = sxx[p];
      const b = sxy[p];
      const c = syy[p];
      const trace = a + c;
      const diff = a - c;
      const disc = Math.sqrt(diff * diff + 4 * b * b);
      const coh = trace > 1e-7 ? clamp(disc / trace, 0, 1) : 0;
      const tanAngle = 0.5 * Math.atan2(2 * b, diff) + Math.PI * 0.5;
      let cxv = Math.cos(tanAngle);
      let cyv = Math.sin(tanAngle);
      if (cxv * bgX + cyv * bgY < 0) {
        cxv = -cxv;
        cyv = -cyv;
      }
      const w = follow * smoothstep(0.08, 0.55, coh * Math.min(1, trace * invNormTrace));
      const fvx = bgX * (1 - w) + cxv * w;
      const fvy = bgY * (1 - w) + cyv * w;
      const len = Math.hypot(fvx, fvy) || 1;
      flowTx[p] = fvx / len;
      flowTy[p] = fvy / len;
    }
  }

  return { tx: flowTx, ty: flowTy };
}

/**
 * Isolated dry-stroke synthesis, K-M burnish, tooth-load tracking, and chamois smudge stage.
 * Scoping `dryK` (~32 B/px), `dryPigmentR/G/B`, `toothCap`, and K-M residuals inside
 * this function ensures V8 can reclaim ~500–700 MB at 4068px BEFORE wet wash runs.
 */
function runDryStrokeAndSmudgeStage(input: DryStageRunInput): PastelDryStageSnapshot {
  const {
    safeW,
    safeH,
    params,
    physMetrics,
    paperHeight,
    stickMatch,
    tx,
    ty,
    gradMag,
    flowAngle,
    useSubtractive,
    mixBlendStrength,
    layerCount,
    toothCapacity,
    skipSmudge,
    resolveDryRgb,
    onPassComplete,
    onProgress,
    emitWetPreview,
  } = input;
  const startPassIdx = clamp(Math.floor(input.startPassIdx ?? 0), 0, layerCount);
  const endPassIdx = clamp(Math.floor(input.endPassIdx ?? layerCount), startPassIdx, layerCount);
  const wetOverlay = input.wetPreviewOverlay;
  const { sticks, stickMap, secondStickMap, secondStickProb, isKmMixMap, tunedRgb } = stickMatch;
  const n = safeW * safeH;
  const paperRgb = hexToRgb(params.paperHex);
  const dryPigmentR = new Float32Array(n);
  const dryPigmentG = new Float32Array(n);
  const dryPigmentB = new Float32Array(n);
  const dryDeposit = new Float32Array(n);
  const toothLoad = new Float32Array(n);
  const impastoHeight = new Float32Array(n);
  const toothCap = new Float32Array(n);

  const isOil = params.medium === 'oil-pastel';
  const isNeocolor = params.medium === 'neocolor-ii';
  const baseWidth = physMetrics.effectiveStrokeWidthPx;
  const baseLength = physMetrics.effectiveStrokeLengthPx;
  const pressure = clamp(params.pressure, 0.2, 1.0);
  const toothStrength = clamp(params.toothStrength, 0, 1);

  const valleyCut = isOil
    ? toothStrength * (0.54 - 0.34 * pressure)
    : isNeocolor
      ? toothStrength * (0.64 - 0.38 * pressure)
      : toothStrength * (0.76 - 0.42 * pressure);

  const initialDry = input.initialDry;
  if (initialDry) {
    dryDeposit.set(initialDry.dryDeposit);
    toothLoad.set(initialDry.toothLoad);
    impastoHeight.set(initialDry.impastoHeight);
  }

  for (let p = 0; p < n; p++) {
    const ph = paperHeight[p];
    if (initialDry && dryDeposit[p] > 0.02) {
      const j = p * 3;
      dryPigmentR[p] = initialDry.dryPigmentRgb[j];
      dryPigmentG[p] = initialDry.dryPigmentRgb[j + 1];
      dryPigmentB[p] = initialDry.dryPigmentRgb[j + 2];
    } else {
      const shade = 1 + (ph - 0.5) * (0.08 + toothStrength * 0.24);
      dryPigmentR[p] = clamp(paperRgb.r * shade, 0, 255);
      dryPigmentG[p] = clamp(paperRgb.g * shade, 0, 255);
      dryPigmentB[p] = clamp(paperRgb.b * shade, 0, 255);
    }

    if (toothStrength <= 0.001) {
      toothCap[p] = 1.0;
    } else {
      const accept = smoothstep(valleyCut - 0.14, valleyCut + 0.24, ph);
      const packFactor = isOil ? 0.35 : isNeocolor ? 0.27 : 0.18;
      const valleyResistance = toothStrength * (1 - packFactor * pressure * pressure);
      toothCap[p] = clamp(1 - valleyResistance * (1 - accept), 0, 1);
    }
  }

  const stickRenderRgb: Array<[number, number, number]> = params.trueStickColor
    ? sticks.map((st) => [st.r, st.g, st.b])
    : sticks.map((st) =>
        tunePigmentRgb(st.r, st.g, st.b, params.medium, params.vibrancy, params.chalkiness)
      );

  const stickK8 = new Float32Array(Math.max(1, sticks.length) * FAST_BANDS);
  const stickS8 = new Float32Array(Math.max(1, sticks.length));
  const stickTint = new Float32Array(Math.max(1, sticks.length));
  const stickErrR = new Float32Array(Math.max(1, sticks.length));
  const stickErrG = new Float32Array(Math.max(1, sticks.length));
  const stickErrB = new Float32Array(Math.max(1, sticks.length));

  for (let c = 0; c < sticks.length; c++) {
    const st = sticks[c];
    const rgb = stickRenderRgb[c];
    const sVal = computePastelScatteringScale(st.opacityFactor, params.medium, false);
    stickS8[c] = sVal;
    stickTint[c] = st.tintStrength;
    rgbBytesToK8(rgb[0], rgb[1], rgb[2], sVal, stickK8, c * FAST_BANDS);
    const [rtR, rtG, rtB] = ks8ToSrgbBytes(stickK8, c * FAST_BANDS, sVal);
    stickErrR[c] = rgb[0] - rtR;
    stickErrG[c] = rgb[1] - rtG;
    stickErrB[c] = rgb[2] - rtB;
  }

  const dryK = useSubtractive ? new Float32Array(n * FAST_BANDS) : null;
  const dryS = useSubtractive ? new Float32Array(n) : null;
  const dryTint = useSubtractive ? new Float32Array(n) : null;
  const dryErrR = useSubtractive ? new Float32Array(n) : null;
  const dryErrG = useSubtractive ? new Float32Array(n) : null;
  const dryErrB = useSubtractive ? new Float32Array(n) : null;
  const dryStickState = useSubtractive ? new Int16Array(n).fill(-1) : null;
  const seedDryS = computePastelScatteringScale(0.76, params.medium, false);
  if (dryStickState && initialDry) {
    for (let p = 0; p < n; p++) {
      if (dryDeposit[p] > 0.02) dryStickState[p] = -3;
    }
  }

  const strokeK8 = new Float32Array(FAST_BANDS);
  // Reusable mutable scratch struct so 100k–500k strokes allocate zero JS objects
  const pickedScratch = {
    stickIdx: 0,
    isMixed: false,
    r: 0,
    g: 0,
    b: 0,
    sVal: 1,
    tint: 1,
    errR: 0,
    errG: 0,
    errB: 0,
  };
  const pickStickAt = (
    p: number,
    passIdx: number,
    jitterSeed: number
  ): typeof pickedScratch => {
    const s1 = stickMap[p];
    const s2 = secondStickMap[p];
    const prob2 = secondStickProb[p] / 255;
    const isKm = isKmMixMap[p] === 1;
    let useSecond = false;
    if (prob2 > 0.01) {
      const roll = hash01(p, jitterSeed, 211);
      if (isKm) {
        const threshold =
          passIdx === 0
            ? clamp(prob2 * 0.6, 0, 0.32)
            : passIdx <= 3
              ? clamp(prob2 * (0.95 + 0.85 * mixBlendStrength), 0.14, 0.82)
              : clamp(prob2 * 0.5, 0, 0.38);
        useSecond = roll < threshold;
      } else {
        const threshold =
          passIdx === 0
            ? Math.min(0.62, prob2 * 1.35)
            : passIdx <= 3
              ? prob2 * 0.85
              : prob2 * 0.25;
        useSecond = roll < threshold;
      }
    }
    const stickIdx = useSecond ? s2 : s1;
    const rgb = stickRenderRgb[stickIdx] ?? stickRenderRgb[0];
    if (!rgb) {
      pickedScratch.stickIdx = 0;
      pickedScratch.isMixed = false;
      pickedScratch.r = paperRgb.r;
      pickedScratch.g = paperRgb.g;
      pickedScratch.b = paperRgb.b;
      pickedScratch.sVal = 1;
      pickedScratch.tint = 1;
      pickedScratch.errR = 0;
      pickedScratch.errG = 0;
      pickedScratch.errB = 0;
      return pickedScratch;
    }

    // Per-stroke Kubelka-Munk burnishing: fuse a stroke in a 2-stick K-M mix region partway toward
    // the stroke center's 2-stick mix so burnishing stays strictly inside real pastel stroke shapes
    // instead of stenciling pixel-exact source edges onto the canvas.
    if (isKm && s1 !== s2 && prob2 > 0.01 && mixBlendStrength > 0.05) {
      const mediumScale = isOil ? 0.92 : isNeocolor ? 0.85 : 0.75;
      const passScale = passIdx >= 1 && passIdx <= 3 ? 1.0 : 0.82;
      const bAmt = clamp(mixBlendStrength * mediumScale * passScale, 0, 1);
      const invB = 1 - bAmt;

      if (useSubtractive) {
        const t1 = Math.max(0.15, stickTint[s1]);
        const t2 = Math.max(0.15, stickTint[s2]);
        const w1 = (1 - prob2) * t1;
        const w2 = prob2 * t2;
        const invW = 1 / Math.max(1e-6, w1 + w2);
        const a1 = w1 * invW;
        const a2 = w2 * invW;

        const oChosen = stickIdx * FAST_BANDS;
        const o1 = s1 * FAST_BANDS;
        const o2 = s2 * FAST_BANDS;
        for (let b = 0; b < FAST_BANDS; b++) {
          const targetK = stickK8[o1 + b] * a1 + stickK8[o2 + b] * a2;
          strokeK8[b] = stickK8[oChosen + b] * invB + targetK * bAmt;
        }
        const targetS = stickS8[s1] * a1 + stickS8[s2] * a2;
        const sVal = stickS8[stickIdx] * invB + targetS * bAmt;
        const targetTint = t1 * (1 - prob2) + t2 * prob2;
        const tint = stickTint[stickIdx] * invB + targetTint * bAmt;
        const errR = stickErrR[stickIdx] * invB + (stickErrR[s1] * a1 + stickErrR[s2] * a2) * bAmt;
        const errG = stickErrG[stickIdx] * invB + (stickErrG[s1] * a1 + stickErrG[s2] * a2) * bAmt;
        const errB = stickErrB[stickIdx] * invB + (stickErrB[s1] * a1 + stickErrB[s2] * a2) * bAmt;
        const [mr, mg, mb] = ks8ToSrgbBytes(strokeK8, 0, sVal);
        pickedScratch.stickIdx = stickIdx;
        pickedScratch.isMixed = true;
        pickedScratch.r = clamp(mr + errR, 0, 255);
        pickedScratch.g = clamp(mg + errG, 0, 255);
        pickedScratch.b = clamp(mb + errB, 0, 255);
        pickedScratch.sVal = sVal;
        pickedScratch.tint = tint;
        pickedScratch.errR = errR;
        pickedScratch.errG = errG;
        pickedScratch.errB = errB;
        return pickedScratch;
      }

      const rgb1 = stickRenderRgb[s1] ?? rgb;
      const rgb2 = stickRenderRgb[s2] ?? rgb;
      const targetR = rgb1[0] * (1 - prob2) + rgb2[0] * prob2;
      const targetG = rgb1[1] * (1 - prob2) + rgb2[1] * prob2;
      const targetB = rgb1[2] * (1 - prob2) + rgb2[2] * prob2;
      pickedScratch.stickIdx = stickIdx;
      pickedScratch.isMixed = true;
      pickedScratch.r = rgb[0] * invB + targetR * bAmt;
      pickedScratch.g = rgb[1] * invB + targetG * bAmt;
      pickedScratch.b = rgb[2] * invB + targetB * bAmt;
      pickedScratch.sVal = stickS8[stickIdx];
      pickedScratch.tint = stickTint[stickIdx];
      pickedScratch.errR = stickErrR[stickIdx];
      pickedScratch.errG = stickErrG[stickIdx];
      pickedScratch.errB = stickErrB[stickIdx];
      return pickedScratch;
    }

    pickedScratch.stickIdx = stickIdx;
    pickedScratch.isMixed = false;
    pickedScratch.r = rgb[0];
    pickedScratch.g = rgb[1];
    pickedScratch.b = rgb[2];
    pickedScratch.sVal = stickS8[stickIdx];
    pickedScratch.tint = stickTint[stickIdx];
    pickedScratch.errR = stickErrR[stickIdx];
    pickedScratch.errG = stickErrG[stickIdx];
    pickedScratch.errB = stickErrB[stickIdx];
    return pickedScratch;
  };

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

  let strokeCount = input.initialStrokeCount ?? 0;
  let passGripSum = 0;
  let passGripCount = 0;
  const baseToothCapLayers = Math.max(1.5, toothCapacity.effectiveLayers);

  const expandSeededDryK = (p: number): void => {
    if (!dryK || !dryS || !dryTint || !dryErrR || !dryErrG || !dryErrB || !dryStickState) return;
    if (dryStickState[p] !== -3) return;
    const kOff = p * FAST_BANDS;
    rgbBytesToK8(dryPigmentR[p], dryPigmentG[p], dryPigmentB[p], seedDryS, dryK, kOff);
    const [rtR, rtG, rtB] = ks8ToSrgbBytes(dryK, kOff, seedDryS);
    dryS[p] = seedDryS;
    dryTint[p] = 1.0;
    dryErrR[p] = dryPigmentR[p] - rtR;
    dryErrG[p] = dryPigmentG[p] - rtG;
    dryErrB[p] = dryPigmentB[p] - rtB;
    dryStickState[p] = -2;
  };

  const depositPigmentAtPixel = (
    p: number,
    stickIdx: number,
    isMixed: boolean,
    pr: number,
    pg: number,
    pb: number,
    strokeS: number,
    strokeTintVal: number,
    strokeErrRVal: number,
    strokeErrGVal: number,
    strokeErrBVal: number,
    prevDep: number,
    coverage: number,
    overwork: number
  ): void => {
    if (!dryK || !dryS || !dryTint || !dryErrR || !dryErrG || !dryErrB || !dryStickState) {
      const colorBlend = prevDep < 0.02 ? 1.0 : coverage;
      const invC = 1 - colorBlend;
      let nr = dryPigmentR[p] * invC + pr * colorBlend;
      let ng = dryPigmentG[p] * invC + pg * colorBlend;
      let nb = dryPigmentB[p] * invC + pb * colorBlend;
      if (overwork > 0.05 && !params.trueStickColor && prevDep >= 0.02) {
        const diff =
          Math.abs(dryPigmentR[p] - pr) +
          Math.abs(dryPigmentG[p] - pg) +
          Math.abs(dryPigmentB[p] - pb);
        if (diff > 18) {
          const lum = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
          const dull = overwork * 0.1;
          nr = nr * (1 - dull) + lum * 0.9 * dull;
          ng = ng * (1 - dull) + lum * 0.89 * dull;
          nb = nb * (1 - dull) + lum * 0.87 * dull;
        }
      }
      dryPigmentR[p] = nr;
      dryPigmentG[p] = ng;
      dryPigmentB[p] = nb;
      return;
    }

    const state = dryStickState[p];
    if (prevDep < 0.02 || state === -1) {
      const kOff = p * FAST_BANDS;
      if (isMixed) {
        for (let b = 0; b < FAST_BANDS; b++) dryK[kOff + b] = strokeK8[b];
        dryS[p] = strokeS;
        dryTint[p] = strokeTintVal;
        dryErrR[p] = strokeErrRVal;
        dryErrG[p] = strokeErrGVal;
        dryErrB[p] = strokeErrBVal;
        dryStickState[p] = -2;
      } else {
        const sOff = stickIdx * FAST_BANDS;
        for (let b = 0; b < FAST_BANDS; b++) dryK[kOff + b] = stickK8[sOff + b];
        dryS[p] = stickS8[stickIdx];
        dryTint[p] = stickTint[stickIdx];
        dryErrR[p] = stickErrR[stickIdx];
        dryErrG[p] = stickErrG[stickIdx];
        dryErrB[p] = stickErrB[stickIdx];
        dryStickState[p] = stickIdx;
      }
      dryPigmentR[p] = pr;
      dryPigmentG[p] = pg;
      dryPigmentB[p] = pb;
      return;
    }

    if (state === -3) {
      expandSeededDryK(p);
    } else if (!isMixed && state === stickIdx) {
      return;
    }

    const prevT = Math.max(0.15, dryTint[p]);
    const newT = Math.max(0.15, isMixed ? strokeTintVal : stickTint[stickIdx]);
    const wPrev = (1 - coverage) * prevT;
    const wNew = coverage * newT;
    const invW = 1 / Math.max(1e-6, wPrev + wNew);
    const aPrev = wPrev * invW;
    const aNew = wNew * invW;

    const kOff = p * FAST_BANDS;
    if (isMixed) {
      for (let b = 0; b < FAST_BANDS; b++) {
        dryK[kOff + b] = dryK[kOff + b] * aPrev + strokeK8[b] * aNew;
      }
      dryS[p] = dryS[p] * aPrev + strokeS * aNew;
      dryErrR[p] = dryErrR[p] * aPrev + strokeErrRVal * aNew;
      dryErrG[p] = dryErrG[p] * aPrev + strokeErrGVal * aNew;
      dryErrB[p] = dryErrB[p] * aPrev + strokeErrBVal * aNew;
    } else {
      const sOff = stickIdx * FAST_BANDS;
      for (let b = 0; b < FAST_BANDS; b++) {
        dryK[kOff + b] = dryK[kOff + b] * aPrev + stickK8[sOff + b] * aNew;
      }
      dryS[p] = dryS[p] * aPrev + stickS8[stickIdx] * aNew;
      dryErrR[p] = dryErrR[p] * aPrev + stickErrR[stickIdx] * aNew;
      dryErrG[p] = dryErrG[p] * aPrev + stickErrG[stickIdx] * aNew;
      dryErrB[p] = dryErrB[p] * aPrev + stickErrB[stickIdx] * aNew;
    }

    // Forcing contrasting pigment onto clogged tooth churns & muddies the K/S absorption bands slightly
    if (overwork > 0.05 && !params.trueStickColor) {
      let meanK = 0;
      for (let b = 0; b < FAST_BANDS; b++) meanK += dryK[kOff + b];
      meanK /= FAST_BANDS;
      const mudPull = overwork * 0.1;
      const mudTarget = meanK * 1.12 + dryS[p] * 0.08;
      for (let b = 0; b < FAST_BANDS; b++) {
        dryK[kOff + b] = dryK[kOff + b] * (1 - mudPull) + mudTarget * mudPull;
      }
    }

    dryTint[p] = prevT * (1 - coverage) + newT * coverage;
    dryStickState[p] = -2;
  };

  const formMode: PastelFormMode = params.formMode ?? 'classic-scatter';
  const edgeLockStrength = clamp(
    params.edgeLockStrength ?? DEFAULT_PASTEL_PARAMS.edgeLockStrength ?? 0.72,
    0,
    1
  );
  const ribbonCurvature = clamp(
    params.ribbonCurvature ?? DEFAULT_PASTEL_PARAMS.ribbonCurvature ?? 0.72,
    0,
    1
  );
  const regionScale = clamp(
    params.regionScale ?? DEFAULT_PASTEL_PARAMS.regionScale ?? 1.0,
    0.25,
    2.5
  );
  const facetAngleSpreadDeg = clamp(
    params.facetAngleSpreadDeg ?? DEFAULT_PASTEL_PARAMS.facetAngleSpreadDeg ?? 45,
    0,
    90
  );
  const errorFocus = clamp(
    params.errorFocus ?? DEFAULT_PASTEL_PARAMS.errorFocus ?? 0.68,
    0,
    1
  );
  const contourLineStrength = clamp(
    params.contourLineStrength ?? DEFAULT_PASTEL_PARAMS.contourLineStrength ?? 0.72,
    0,
    1
  );
  const contourLineWidth = clamp(
    params.contourLineWidth ?? DEFAULT_PASTEL_PARAMS.contourLineWidth ?? 0.75,
    0.4,
    1.6
  );
  const planarOutlineStrength = clamp(
    params.planarOutlineStrength ?? DEFAULT_PASTEL_PARAMS.planarOutlineStrength ?? 0,
    0,
    1
  );
  const formSimplification = clamp(
    params.formSimplification ?? DEFAULT_PASTEL_PARAMS.formSimplification ?? 0.55,
    0,
    1
  );
  const markVariation = clamp(
    params.markVariation ?? DEFAULT_PASTEL_PARAMS.markVariation ?? 0.35,
    0,
    1
  );

  // Stick-scale smoothed guide RGB prevents bilateral clipping & ribbon stopping from stenciling 1px twigs/leaves/skyline wires
  const guideBlurR =
    formMode !== 'classic-scatter' && formSimplification > 0.02
      ? clamp(Math.round(baseWidth * (0.14 + formSimplification * 0.65)), 1, 18)
      : 0;
  const guideRgb =
    guideBlurR > 0 ? buildSmoothedGuideRgb(tunedRgb, safeW, safeH, guideBlurR) : tunedRgb;

  // Build or reuse region/facet segmentation when needed
  let regionSeg: FormRegionSegmentation | undefined = input.regionSeg;
  if (!regionSeg && (formMode === 'planar-regions' || formMode === 'sculpted-facets')) {
    regionSeg = buildFormRegionSegmentation(
      tunedRgb,
      stickMap,
      sticks.length,
      gradMag,
      tx,
      ty,
      safeW,
      safeH,
      formMode,
      regionScale,
      edgeLockStrength,
      facetAngleSpreadDeg,
      params.seed,
      baseWidth,
      formSimplification
    );
  }

  // Per-region accurate 1-stick or 2-stick K-M color resolver (used by planar-regions & sculpted-facets)
  interface RegionColorMatch {
    stickIdx: number;
    isMixed: boolean;
    r: number;
    g: number;
    b: number;
    sVal: number;
    tint: number;
    errR: number;
    errG: number;
    errB: number;
    k8: Float32Array;
  }
  const regionColors: RegionColorMatch[] | null =
    regionSeg && (formMode === 'planar-regions' || formMode === 'sculpted-facets')
      ? (() => {
          const out: RegionColorMatch[] = new Array(regionSeg.numRegions);
          const kSticks = sticks.length;
          const stickLabs: Array<readonly [number, number, number]> = sticks.map((_, c) => {
            const rgb = stickRenderRgb[c];
            return rgbToLab(rgb[0], rgb[1], rgb[2]);
          });
          const allowMix = params.allowStickMixes !== false && kSticks > 1;
          const isFacetMode = formMode === 'sculpted-facets';

          // Reuse cached pairwise 2-stick K-M mixes across active sticks (sorted by L* for O(log M) branch-and-bound)
          const pairMixes = allowMix
            ? getOrBuildRegionPairMixes(
                sticks,
                stickRenderRgb,
                stickK8,
                stickS8,
                stickTint,
                stickErrR,
                stickErrG,
                stickErrB,
                params.medium,
                useSubtractive
              )
            : [];

          for (let r = 0; r < regionSeg.numRegions; r++) {
            // Subtle directional raking-light tone tilt per angular facet so adjacent planes separate crisply
            const tilt = isFacetMode ? regionSeg.regionToneTilt[r] * 14 : 0;
            const tr = clamp(regionSeg.regionMeanR[r] + tilt, 0, 255);
            const tg = clamp(regionSeg.regionMeanG[r] + tilt, 0, 255);
            const tb = clamp(regionSeg.regionMeanB[r] + tilt * 0.9, 0, 255);
            const [tL, tA, tB] = rgbToLab(tr, tg, tb);

            let bestSingle = 0;
            let bestErr = Infinity;
            for (let c = 0; c < kSticks; c++) {
              const [cL, cA, cB] = stickLabs[c];
              const d = (tL - cL) * (tL - cL) + (tA - cA) * (tA - cA) + (tB - cB) * (tB - cB);
              if (d < bestErr) {
                bestErr = d;
                bestSingle = c;
              }
            }

            let bestMix: LocalRegionPairMix | null = null;
            let bestMixErr = bestErr - 10;
            const pmLen = pairMixes.length;
            if (pmLen > 0 && bestErr > 12 && bestMixErr > 0) {
              let lo = 0;
              let hi = pmLen - 1;
              while (lo < hi) {
                const mid = (lo + hi) >>> 1;
                if (pairMixes[mid].L < tL) lo = mid + 1;
                else hi = mid;
              }
              for (let m = lo; m < pmLen; m++) {
                const pm = pairMixes[m];
                const dL = pm.L - tL;
                const dL2 = dL * dL;
                if (dL2 >= bestMixErr) break;
                const da = tA - pm.a;
                const db = tB - pm.b;
                const dm = dL2 + da * da + db * db;
                if (dm < bestMixErr) {
                  bestMixErr = dm;
                  bestMix = pm;
                }
              }
              for (let m = lo - 1; m >= 0; m--) {
                const pm = pairMixes[m];
                const dL = tL - pm.L;
                const dL2 = dL * dL;
                if (dL2 >= bestMixErr) break;
                const da = tA - pm.a;
                const db = tB - pm.b;
                const dm = dL2 + da * da + db * db;
                if (dm < bestMixErr) {
                  bestMixErr = dm;
                  bestMix = pm;
                }
              }
            }

            if (bestMix) {
              out[r] = {
                stickIdx: bestMix.s1,
                isMixed: true,
                r: bestMix.r,
                g: bestMix.g,
                b: bestMix.bRgb,
                sVal: bestMix.sVal,
                tint: bestMix.tint,
                errR: bestMix.errR,
                errG: bestMix.errG,
                errB: bestMix.errB,
                k8: bestMix.k8,
              };
            } else {
              const k8 = new Float32Array(FAST_BANDS);
              const sOff0 = bestSingle * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) k8[b] = stickK8[sOff0 + b];
              out[r] = {
                stickIdx: bestSingle,
                isMixed: false,
                r: stickRenderRgb[bestSingle]?.[0] ?? tr,
                g: stickRenderRgb[bestSingle]?.[1] ?? tg,
                b: stickRenderRgb[bestSingle]?.[2] ?? tb,
                sVal: stickS8[bestSingle] ?? 1,
                tint: stickTint[bestSingle] ?? 1,
                errR: stickErrR[bestSingle] ?? 0,
                errG: stickErrG[bestSingle] ?? 0,
                errB: stickErrB[bestSingle] ?? 0,
                k8,
              };
            }
          }
          return out;
        })()
      : null;

  // Macro-diffused contour + curl-noise flow field for Curved Ribbons (reuses cached flow & Stage 3 tensor)
  let flowTx = tx;
  let flowTy = ty;
  if (formMode === 'curved-ribbons') {
    if (input.precomputedRibbonFlow) {
      flowTx = input.precomputedRibbonFlow.tx;
      flowTy = input.precomputedRibbonFlow.ty;
    } else {
      const baseTensor = input.tensor ?? computeStructureTensor(tunedRgb, safeW, safeH);
      const rf = computeCurvedRibbonFlow(
        baseTensor,
        safeW,
        safeH,
        params.strokeAngleDeg,
        params.contourFollow,
        ribbonCurvature,
        params.seed
      );
      flowTx = rf.tx;
      flowTy = rf.ty;
    }
  }

  // Reusable per-pixel ribbon token & polyline scratch buffers (zero per-stroke heap allocations)
  const needsRibbons =
    formMode === 'curved-ribbons' ||
    (formMode === 'line-and-mass' && contourLineStrength > 0.02) ||
    (formMode === 'planar-regions' && planarOutlineStrength > 0.02);
  const ribbonToken = needsRibbons ? new Int32Array(n) : null;
  let ribbonTokenId = 1;
  const MAX_POLY_PTS = 72;
  const backX = new Float32Array(36);
  const backY = new Float32Array(36);
  const fwdX = new Float32Array(36);
  const fwdY = new Float32Array(36);
  const polyX = new Float32Array(MAX_POLY_PTS);
  const polyY = new Float32Array(MAX_POLY_PTS);
  const polyArc = new Float32Array(MAX_POLY_PTS);
  const segUx = new Float32Array(MAX_POLY_PTS);
  const segUy = new Float32Array(MAX_POLY_PTS);
  const segLenArr = new Float32Array(MAX_POLY_PTS);

  const sampleOrientedFlow = (
    p: number,
    stickIdx: number
  ): [number, number] => {
    let fx = flowTx[p];
    let fy = flowTy[p];
    if (hasPerStickAngles && stickIdx < sticks.length) {
      if (stickHasAngleOverride[stickIdx]) {
        fx = stickOverrideCos[stickIdx];
        fy = stickOverrideSin[stickIdx];
      } else {
        const oc = stickOffsetCos[stickIdx];
        const os = stickOffsetSin[stickIdx];
        fx = flowTx[p] * oc - flowTy[p] * os;
        fy = flowTx[p] * os + flowTy[p] * oc;
      }
    }
    return [fx, fy];
  };

  // Shared per-pixel pastel laydown core (identical physics across all 7 form modes)
  const applyStrokePixel = (
    p: number,
    u: number,
    v: number,
    absU: number,
    absV: number,
    edgeFade: number,
    tipFade: number,
    shapeMask: number,
    phaseA: number,
    phaseB: number,
    dryCutoff: number,
    stickIdx: number,
    isMixed: boolean,
    pr: number,
    pg: number,
    pb: number,
    strokeS: number,
    strokeTintVal: number,
    strokeErrRVal: number,
    strokeErrGVal: number,
    strokeErrBVal: number,
    strokePressure: number,
    loadPerHitScale: number,
    minGrip = 0,
    ridgeBoost = 1.0
  ): void => {
    if (shapeMask <= 0.015) return;
    const cap = toothCap[p];
    if (cap <= 0.015) return;
    const ph = paperHeight[p];

    const striation =
      0.5 +
      0.32 * fastSin(v * 9.5 + phaseA + u * 0.8) +
      0.18 * fastCos(v * 19.0 + phaseB);

    const localCap = baseToothCapLayers * (0.88 + 0.24 * (1 - ph));
    const fillRatio = toothLoad[p] / localCap;
    const rawGrip =
      fillRatio <= 0
        ? 1
        : fillRatio >= 1.18
          ? 0.05
          : GRIP_CURVE_LUT[((fillRatio / 1.18) * GRIP_LUT_SIZE + 0.5) | 0];
    const grip = minGrip > rawGrip ? minGrip : rawGrip;
    const overwork =
      minGrip > 0
        ? 0
        : fillRatio > 0.88
          ? clamp((fillRatio - 0.88) / 0.35, 0, 1)
          : 0;

    if (isOil) {
      const toothMask = smoothstep(dryCutoff - 0.14, dryCutoff + 0.22, ph + (1 - absU) * 0.08);
      const rawCoverage = clamp(
        edgeFade *
          tipFade *
          shapeMask *
          (1 - toothStrength * (1 - toothMask)) *
          (0.68 + 0.32 * striation) *
          (0.55 + 0.45 * strokePressure),
        0,
        0.96
      );
      if (rawCoverage <= 0.02) return;
      const waxCoverage = rawCoverage * grip;
      passGripSum += grip;
      passGripCount++;

      const prevDep = dryDeposit[p];
      depositPigmentAtPixel(
        p,
        stickIdx,
        isMixed,
        pr,
        pg,
        pb,
        strokeS,
        strokeTintVal,
        strokeErrRVal,
        strokeErrGVal,
        strokeErrBVal,
        prevDep,
        waxCoverage,
        overwork
      );

      dryDeposit[p] = Math.min(cap, prevDep + (cap - prevDep) * waxCoverage * 0.78);
      toothLoad[p] = Math.min(
        localCap * 1.55,
        toothLoad[p] + rawCoverage * (0.55 + 0.45 * strokePressure) * loadPerHitScale
      );

      const edgeBead =
        0.55 + 0.45 * smoothstep(0.45, 0.9, absV) * (1 - smoothstep(0.9, 1.02, absV));
      const ridge = waxCoverage * (0.55 + 0.45 * striation) * edgeBead * cap * ridgeBoost;
      const burnishFlat = overwork > 0 ? 1 - overwork * 0.12 : 1;
      impastoHeight[p] = Math.min(1.6, (impastoHeight[p] * 0.72 + ridge * 0.85) * burnishFlat);
    } else if (isNeocolor) {
      const tailDepletion = 1 - (u > 0 ? u * 0.16 : 0);
      const waxGrain = ph * 0.84 + striation * 0.16;
      const toothCatch = smoothstep(dryCutoff - 0.13, dryCutoff + 0.22, waxGrain * tailDepletion);
      const rawCoverage = clamp(
        edgeFade *
          tipFade *
          shapeMask *
          (1 - toothStrength * (1 - toothCatch)) *
          (0.76 + 0.24 * striation) *
          (0.52 + 0.48 * strokePressure),
        0,
        0.94
      );
      if (rawCoverage <= 0.02) return;
      const coverage = rawCoverage * grip;
      passGripSum += grip;
      passGripCount++;

      const prevDep = dryDeposit[p];
      depositPigmentAtPixel(
        p,
        stickIdx,
        isMixed,
        pr,
        pg,
        pb,
        strokeS,
        strokeTintVal,
        strokeErrRVal,
        strokeErrGVal,
        strokeErrBVal,
        prevDep,
        coverage,
        overwork
      );

      dryDeposit[p] = Math.min(cap, prevDep + (cap - prevDep) * coverage * 0.76);
      toothLoad[p] = Math.min(
        localCap * 1.55,
        toothLoad[p] + rawCoverage * (0.55 + 0.45 * strokePressure) * loadPerHitScale
      );
      const ridge = coverage * (0.65 + 0.35 * striation) * cap * ridgeBoost;
      const burnishFlat = overwork > 0 ? 1 - overwork * 0.1 : 1;
      impastoHeight[p] = Math.min(1.25, (impastoHeight[p] * 0.78 + ridge * 0.45) * burnishFlat);
    } else {
      const tailDepletion = 1 - (u > 0 ? u * 0.28 : 0);
      const chalkGrain = ph * 0.8 + striation * 0.2;
      const toothCatch = smoothstep(
        dryCutoff - 0.12,
        dryCutoff + 0.22,
        chalkGrain * tailDepletion
      );
      const rawOpacity = clamp(
        edgeFade *
          tipFade *
          shapeMask *
          (1 - toothStrength * (1 - toothCatch)) *
          (0.45 + 0.55 * strokePressure),
        0,
        0.9
      );
      if (rawOpacity <= 0.02) return;
      const dryOpacity = rawOpacity * grip;
      passGripSum += grip;
      passGripCount++;

      const prevDep = dryDeposit[p];
      depositPigmentAtPixel(
        p,
        stickIdx,
        isMixed,
        pr,
        pg,
        pb,
        strokeS,
        strokeTintVal,
        strokeErrRVal,
        strokeErrGVal,
        strokeErrBVal,
        prevDep,
        dryOpacity,
        overwork
      );

      dryDeposit[p] = Math.min(cap, prevDep + (cap - prevDep) * dryOpacity * 0.72);
      toothLoad[p] = Math.min(
        localCap * 1.55,
        toothLoad[p] + rawOpacity * (0.55 + 0.45 * strokePressure) * loadPerHitScale
      );
      const burnishFlat = overwork > 0 ? 1 - overwork * 0.1 : 1;
      impastoHeight[p] = Math.min(1, (impastoHeight[p] + dryOpacity * 0.35 * cap * ridgeBoost) * burnishFlat);
    }
  };

  // Deposit one oriented straight pastel stick stroke centered at (cx, cy) with optional bilateral or region clipping
  const stampPastelStroke = (
    cx: number,
    cy: number,
    dirX: number,
    dirY: number,
    halfLen: number,
    halfW: number,
    stickIdx: number,
    isMixed: boolean,
    pr: number,
    pg: number,
    pb: number,
    strokeS: number,
    strokeTintVal: number,
    strokeErrRVal: number,
    strokeErrGVal: number,
    strokeErrBVal: number,
    strokePressure: number,
    loadPerHitScale: number,
    strokeId: number,
    bilateralLock = 0,
    clipRegionId = -1,
    taper = 0,
    breakAmp = 0,
    minGrip = 0
  ): void => {
    const perpX = -dirY;
    const perpY = dirX;
    const padX = Math.ceil((Math.abs(dirX) * halfLen + Math.abs(dirY) * halfW) * 1.03) + 1;
    const padY = Math.ceil((Math.abs(dirY) * halfLen + Math.abs(dirX) * halfW) * 1.03) + 1;
    const x0 = Math.max(0, Math.floor(cx - padX));
    const x1 = Math.min(safeW - 1, Math.ceil(cx + padX));
    const y0 = Math.max(0, Math.floor(cy - padY));
    const y1 = Math.min(safeH - 1, Math.ceil(cy + padY));

    const safeHalfLen = Math.max(1, halfLen);
    const safeHalfW = Math.max(0.75, halfW);
    const invHalfLen = 1 / safeHalfLen;
    const invHalfW = 1 / safeHalfW;
    const maxU = 1.02 * safeHalfLen;
    const maxV = 1.02 * safeHalfW;
    const absDirX = Math.abs(dirX);
    const absPerpX = Math.abs(perpX);
    const invDirX = absDirX > 1e-6 ? 1 / dirX : 0;
    const invPerpX = absPerpX > 1e-6 ? 1 / perpX : 0;

    const phaseA = hash01(strokeId, params.seed, 307) * TWO_PI;
    const phaseB = hash01(strokeId, params.seed, 313) * TWO_PI;

    const dryCutoff = isOil
      ? (1 - strokePressure * 0.78) * toothStrength * 0.56
      : isNeocolor
        ? (1 - strokePressure * 0.75) * toothStrength * 0.70
        : (1 - strokePressure * 0.72) * toothStrength * 0.86;

    const useBilateral = bilateralLock > 0.01;
    const useRegionClip = clipRegionId >= 0 && regionSeg != null;
    const regIds = useRegionClip ? regionSeg!.regionId : null;
    // Steep non-linear falloff so high edgeLockStrength keeps shape/facet boundaries razor-crisp across all layers
    const outRegionBleed = useRegionClip ? Math.pow(1 - edgeLockStrength, 2.5) * 0.35 : 1;

    const pCenter = clamp(cy | 0, 0, safeH - 1) * safeW + clamp(cx | 0, 0, safeW - 1);
    const cR = guideRgb[pCenter * 3];
    const cG = guideRgb[pCenter * 3 + 1];
    const cB = guideRgb[pCenter * 3 + 2];
    const biTol = 10 + (1 - bilateralLock) * 62 + formSimplification * 12;
    const biHi = biTol * 1.4;
    const biLo = biTol * 0.45;
    const biFloor = Math.pow(1 - bilateralLock, 2.6);

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      let dxMin = x0 - cx;
      let dxMax = x1 - cx;

      // Intersect |dx * dirX + dy * dirY| <= maxU
      const uOff = dy * dirY;
      if (absDirX > 1e-6) {
        const a = (-maxU - uOff) * invDirX;
        const b = (maxU - uOff) * invDirX;
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        if (lo > dxMin) dxMin = lo;
        if (hi < dxMax) dxMax = hi;
      } else if (Math.abs(uOff) > maxU) {
        continue;
      }

      // Intersect |dx * perpX + dy * perpY| <= maxV
      const vOff = dy * perpY;
      if (absPerpX > 1e-6) {
        const a = (-maxV - vOff) * invPerpX;
        const b = (maxV - vOff) * invPerpX;
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        if (lo > dxMin) dxMin = lo;
        if (hi < dxMax) dxMax = hi;
      } else if (Math.abs(vOff) > maxV) {
        continue;
      }

      if (dxMin > dxMax) continue;
      const rowX0 = Math.max(x0, Math.ceil(cx + dxMin));
      const rowX1 = Math.min(x1, Math.floor(cx + dxMax));
      if (rowX0 > rowX1) continue;

      const row = y * safeW;
      for (let x = rowX0; x <= rowX1; x++) {
        const dx = x - cx;
        const u = (dx * dirX + uOff) * invHalfLen;
        let v = (dx * perpX + vOff) * invHalfW;
        const absU = u < 0 ? -u : u;
        if (absU > 1.02) continue;
        if (taper !== 0) {
          const wScale = clamp(1 + u * taper, 0.34, 1.48);
          v /= wScale;
        }
        const absV = v < 0 ? -v : v;
        if (absV > 1.02) continue;

        const corner = absU > 0.62 ? (absU - 0.62) / 0.38 : 0;
        const tipFade = 1 - corner * corner;
        if (tipFade <= 0.01) continue;

        const p = row + x;
        let shapeMask = 1;
        if (breakAmp > 0.01) {
          const wave =
            1 +
            (fastSin(u * 4.2 + phaseA) * 0.32 + fastCos(u * 8.6 + phaseB) * 0.16) * breakAmp;
          shapeMask *= clamp(wave, 0.42, 1.15);
        }
        if (useRegionClip && regIds![p] !== clipRegionId) {
          if (outRegionBleed <= 0.015) continue;
          shapeMask *= outRegionBleed;
        }
        if (useBilateral) {
          const j = p * 3;
          const dPix =
            (Math.abs(guideRgb[j] - cR) +
              Math.abs(guideRgb[j + 1] - cG) +
              Math.abs(guideRgb[j + 2] - cB)) *
            0.333333;
          // 2 ray checkpoints (1/3 and 2/3) prevent strokes from jumping over major forms while ignoring sub-stick twigs
          const m1x = (cx + dx * 0.333333) | 0;
          const m1y = (cy + dy * 0.333333) | 0;
          const m1j = (m1y * safeW + m1x) * 3;
          const d1 =
            (Math.abs(guideRgb[m1j] - cR) +
              Math.abs(guideRgb[m1j + 1] - cG) +
              Math.abs(guideRgb[m1j + 2] - cB)) *
            0.333333;
          const m2x = (cx + dx * 0.666667) | 0;
          const m2y = (cy + dy * 0.666667) | 0;
          const m2j = (m2y * safeW + m2x) * 3;
          const d2 =
            (Math.abs(guideRgb[m2j] - cR) +
              Math.abs(guideRgb[m2j + 1] - cG) +
              Math.abs(guideRgb[m2j + 2] - cB)) *
            0.333333;
          const dEff = dPix > d1 ? (dPix > d2 ? dPix : d2) : d1 > d2 ? d1 : d2;
          const m = smoothstep(biHi, biLo, dEff);
          shapeMask *= biFloor + (1 - biFloor) * m;
          if (shapeMask <= 0.02) continue;
        }

        const edgeFade = smoothstep(1.02, isOil ? 0.72 : isNeocolor ? 0.64 : 0.55, absV);
        applyStrokePixel(
          p,
          u,
          v,
          absU,
          absV,
          edgeFade,
          tipFade,
          shapeMask,
          phaseA,
          phaseB,
          dryCutoff,
          stickIdx,
          isMixed,
          pr,
          pg,
          pb,
          strokeS,
          strokeTintVal,
          strokeErrRVal,
          strokeErrGVal,
          strokeErrBVal,
          strokePressure,
          loadPerHitScale,
          minGrip
        );
      }
    }
  };

  // Trace and rasterize a curved flow-field ribbon (RK2 streamline) with continuous (u, v) striations and zero segment seams
  const stampCurvedRibbon = (
    cx: number,
    cy: number,
    initDirX: number,
    initDirY: number,
    halfLen: number,
    halfW: number,
    stickIdx: number,
    isMixed: boolean,
    pr: number,
    pg: number,
    pb: number,
    strokeS: number,
    strokeTintVal: number,
    strokeErrRVal: number,
    strokeErrGVal: number,
    strokeErrBVal: number,
    strokePressure: number,
    loadPerHitScale: number,
    strokeId: number,
    curvature: number,
    edgeStopStrength: number,
    ridgeField?: Float32Array,
    ridgeMinGrad = 0,
    minGrip = 0,
    ribbonSculpt = 1.0,
    taper = 0,
    breakAmp = 0
  ): void => {
    if (!ribbonToken) {
      stampPastelStroke(
        cx,
        cy,
        initDirX,
        initDirY,
        halfLen,
        halfW,
        stickIdx,
        isMixed,
        pr,
        pg,
        pb,
        strokeS,
        strokeTintVal,
        strokeErrRVal,
        strokeErrGVal,
        strokeErrBVal,
        strokePressure,
        loadPerHitScale,
        strokeId,
        edgeStopStrength
      );
      return;
    }

    const safeHalfW = Math.max(0.75, halfW);
    const targetHalfLen = Math.max(4, halfLen * (1.65 + curvature * 2.5));
    const ds = Math.max(1.5, Math.min(safeHalfW * 0.85, targetHalfLen * 0.14));
    const maxSteps = Math.min(34, Math.max(4, Math.ceil(targetHalfLen / ds)));

    const pSeed = clamp(cy | 0, 0, safeH - 1) * safeW + clamp(cx | 0, 0, safeW - 1);
    const cR = guideRgb[pSeed * 3];
    const cG = guideRgb[pSeed * 3 + 1];
    const cB = guideRgb[pSeed * 3 + 2];
    const stopTol = 20 + (1 - edgeStopStrength) * 95 + formSimplification * 14;
    const turnBlend = 0.52 + curvature * 0.48;

    let backCount = 0;
    let fwdCount = 0;

    for (let dirSign = -1; dirSign <= 1; dirSign += 2) {
      let px = cx;
      let py = cy;
      let vx = initDirX * dirSign;
      let vy = initDirY * dirSign;

      for (let step = 0; step < maxSteps; step++) {
        const ip = clamp(py | 0, 0, safeH - 1) * safeW + clamp(px | 0, 0, safeW - 1);
        let [fx, fy] = sampleOrientedFlow(ip, stickIdx);
        if (fx * vx + fy * vy < 0) {
          fx = -fx;
          fy = -fy;
        }
        const dot1 = fx * vx + fy * vy;
        if (dot1 < 0.15) break;
        let nx = vx * (1 - turnBlend) + fx * turnBlend;
        let ny = vy * (1 - turnBlend) + fy * turnBlend;
        const nLen = Math.hypot(nx, ny) || 1;
        nx /= nLen;
        ny /= nLen;

        // RK2 midpoint sample
        const midX = px + nx * ds * 0.5;
        const midY = py + ny * ds * 0.5;
        if (midX < 0 || midX >= safeW || midY < 0 || midY >= safeH) break;
        const mp = (midY | 0) * safeW + (midX | 0);
        let [mx, my] = sampleOrientedFlow(mp, stickIdx);
        if (mx * nx + my * ny < 0) {
          mx = -mx;
          my = -my;
        }
        if (mx * nx + my * ny < 0.15) break;
        let tx2 = nx * (1 - turnBlend) + mx * turnBlend;
        let ty2 = ny * (1 - turnBlend) + my * turnBlend;
        const t2Len = Math.hypot(tx2, ty2) || 1;
        tx2 /= t2Len;
        ty2 /= t2Len;

        const nextX = px + tx2 * ds;
        const nextY = py + ty2 * ds;
        if (nextX < 0 || nextX >= safeW || nextY < 0 || nextY >= safeH) break;
        const np = (nextY | 0) * safeW + (nextX | 0);

        if (ridgeField && ridgeMinGrad > 0) {
          if (ridgeField[np] < ridgeMinGrad) break;
        } else if (edgeStopStrength > 0.02) {
          const nj = np * 3;
          const dRgb =
            (Math.abs(guideRgb[nj] - cR) +
              Math.abs(guideRgb[nj + 1] - cG) +
              Math.abs(guideRgb[nj + 2] - cB)) *
            0.333333;
          if (dRgb > stopTol) break;
        }

        px = nextX;
        py = nextY;
        vx = tx2;
        vy = ty2;
        if (dirSign < 0) {
          backX[backCount] = px;
          backY[backCount] = py;
          backCount++;
        } else {
          fwdX[fwdCount] = px;
          fwdY[fwdCount] = py;
          fwdCount++;
        }
      }
    }

    let ptCount = 0;
    for (let i = backCount - 1; i >= 0; i--) {
      polyX[ptCount] = backX[i];
      polyY[ptCount] = backY[i];
      ptCount++;
    }
    polyX[ptCount] = cx;
    polyY[ptCount] = cy;
    ptCount++;
    for (let i = 0; i < fwdCount; i++) {
      polyX[ptCount] = fwdX[i];
      polyY[ptCount] = fwdY[i];
      ptCount++;
    }

    if (ptCount < 2) {
      stampPastelStroke(
        cx,
        cy,
        initDirX,
        initDirY,
        Math.min(halfLen, safeHalfW * 1.4),
        safeHalfW,
        stickIdx,
        isMixed,
        pr,
        pg,
        pb,
        strokeS,
        strokeTintVal,
        strokeErrRVal,
        strokeErrGVal,
        strokeErrBVal,
        strokePressure,
        loadPerHitScale,
        strokeId,
        edgeStopStrength
      );
      return;
    }

    const segCount = ptCount - 1;
    polyArc[0] = 0;
    for (let s = 0; s < segCount; s++) {
      const sdx = polyX[s + 1] - polyX[s];
      const sdy = polyY[s + 1] - polyY[s];
      const sl = Math.hypot(sdx, sdy);
      segLenArr[s] = sl;
      const invSl = sl > 1e-5 ? 1 / sl : 0;
      segUx[s] = sdx * invSl;
      segUy[s] = sdy * invSl;
      polyArc[s + 1] = polyArc[s] + sl;
    }
    const totalLen = polyArc[segCount];
    if (totalLen < 1.2) return;

    const invTotalLen = 1 / totalLen;
    const invHalfW = 1 / safeHalfW;
    const maxV = safeHalfW * 1.03;
    const maxV2 = maxV * maxV;
    const pad = Math.ceil(maxV) + 1;

    const phaseA = hash01(strokeId, params.seed, 307) * TWO_PI;
    const phaseB = hash01(strokeId, params.seed, 313) * TWO_PI;
    const dryCutoff = isOil
      ? (1 - strokePressure * 0.78) * toothStrength * 0.56
      : isNeocolor
        ? (1 - strokePressure * 0.75) * toothStrength * 0.70
        : (1 - strokePressure * 0.72) * toothStrength * 0.86;

    const sideLock = ridgeMinGrad > 0 ? 0 : edgeStopStrength * 0.82;
    const sideTol = 12 + (1 - sideLock) * 68;
    const sideHi = sideTol * 1.4;
    const sideLo = sideTol * 0.45;
    const sideFloor = Math.pow(1 - sideLock, 2.4);

    ribbonTokenId++;
    if (ribbonTokenId >= 2147483000) {
      ribbonToken.fill(0);
      ribbonTokenId = 1;
    }
    const tok = ribbonTokenId;

    for (let s = 0; s < segCount; s++) {
      const ax = polyX[s];
      const ay = polyY[s];
      const bx = polyX[s + 1];
      const by = polyY[s + 1];
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
      const x1 = Math.min(safeW - 1, Math.ceil(Math.max(ax, bx) + pad));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - pad));
      const y1 = Math.min(safeH - 1, Math.ceil(Math.max(ay, by) + pad));

      const kStart = Math.max(0, s - 2);
      const kEnd = Math.min(segCount - 1, s + 2);

      for (let y = y0; y <= y1; y++) {
        const row = y * safeW;
        for (let x = x0; x <= x1; x++) {
          const p = row + x;
          if (ribbonToken[p] === tok) continue;

          // Quick reject against current segment s
          const rx = x - ax;
          const ry = y - ay;
          const projS = clamp(rx * segUx[s] + ry * segUy[s], 0, segLenArr[s]);
          const qx = rx - segUx[s] * projS;
          const qy = ry - segUy[s] * projS;
          let bestD2 = qx * qx + qy * qy;
          if (bestD2 > maxV2) continue;

          let bestArc = polyArc[s] + projS;
          let bestSignedV = -rx * segUy[s] + ry * segUx[s];

          // Refine across neighboring segments so bends & joins have smooth continuous (u, v)
          for (let k = kStart; k <= kEnd; k++) {
            if (k === s) continue;
            const krx = x - polyX[k];
            const kry = y - polyY[k];
            const kp = clamp(krx * segUx[k] + kry * segUy[k], 0, segLenArr[k]);
            const kqx = krx - segUx[k] * kp;
            const kqy = kry - segUy[k] * kp;
            const kd2 = kqx * kqx + kqy * kqy;
            if (kd2 < bestD2) {
              bestD2 = kd2;
              bestArc = polyArc[k] + kp;
              bestSignedV = -krx * segUy[k] + kry * segUx[k];
            }
          }

          const dist = Math.sqrt(bestD2);
          const u = bestArc * invTotalLen * 2 - 1;
          const absU = u < 0 ? -u : u;
          let absV = dist * invHalfW;
          if (taper !== 0) {
            const wScale = clamp(1 + u * taper, 0.38, 1.45);
            absV /= wScale;
          }
          if (absV > 1.02) continue;
          ribbonToken[p] = tok;

          const v = bestSignedV < 0 ? -absV : absV;

          const corner = absU > 0.78 ? (absU - 0.78) / 0.22 : 0;
          const tipFade = 1 - corner * corner;
          if (tipFade <= 0.01) continue;

          let shapeMask = 1;
          if (breakAmp > 0.01) {
            const wave =
              1 +
              (fastSin(u * 4.5 + phaseA) * 0.3 + fastCos(u * 9.0 + phaseB) * 0.15) * breakAmp;
            shapeMask *= clamp(wave, 0.45, 1.15);
          }
          if (sideLock > 0.02) {
            const j = p * 3;
            const dPix =
              (Math.abs(guideRgb[j] - cR) +
                Math.abs(guideRgb[j + 1] - cG) +
                Math.abs(guideRgb[j + 2] - cB)) *
              0.333333;
            const m = smoothstep(sideHi, sideLo, dPix);
            shapeMask *= sideFloor + (1 - sideFloor) * m;
            if (shapeMask <= 0.02) continue;
          }

          // Expressive sculptural ribbon edge profile: crisp outer band & gentle ridge highlight so sweeping curves read unmistakably
          const edgeFade = smoothstep(1.02, isOil ? 0.78 : isNeocolor ? 0.72 : 0.65, absV);
          const sculptShade =
            ribbonSculpt > 1.01 ? 1 + (0.38 - absV * 0.68) * 0.22 * (ribbonSculpt - 1) : 1;
          applyStrokePixel(
            p,
            u,
            v,
            absU,
            absV,
            edgeFade,
            tipFade,
            shapeMask,
            phaseA,
            phaseB,
            dryCutoff,
            stickIdx,
            isMixed,
            clamp(pr * sculptShade, 0, 255),
            clamp(pg * sculptShade, 0, 255),
            clamp(pb * sculptShade, 0, 255),
            strokeS,
            strokeTintVal,
            strokeErrRVal,
            strokeErrGVal,
            strokeErrBVal,
            strokePressure,
            loadPerHitScale,
            minGrip,
            ribbonSculpt
          );
        }
      }
    }
  };

  // Precomputed Lab table for contour stick matching (picks natural dark sepia/umber/charcoal/prussian sticks matching local hue)
  const contourStickLabs: Array<readonly [number, number, number]> | null =
    (formMode === 'line-and-mass' && contourLineStrength > 0.02) ||
    (formMode === 'planar-regions' && planarOutlineStrength > 0.02)
      ? sticks.map((_, c) => {
          const rgb = stickRenderRgb[c];
          return rgbToLab(rgb[0], rgb[1], rgb[2]);
        })
      : null;

  // Pick a dark constructive drawing stick matching the darkened hue of the darker side of the edge
  const pickContourStick = (cx: number, cy: number, strength: number): number => {
    const ix = clamp(cx | 0, 0, safeW - 1);
    const iy = clamp(cy | 0, 0, safeH - 1);
    const p0 = iy * safeW + ix;
    if (!contourStickLabs || sticks.length === 0) return stickMap[p0];

    // Sample across edge normal to find the darker side of the contour
    const nx = -ty[p0] * 3;
    const ny = tx[p0] * 3;
    const pA = clamp(Math.round(iy + ny), 0, safeH - 1) * safeW + clamp(Math.round(ix + nx), 0, safeW - 1);
    const pB = clamp(Math.round(iy - ny), 0, safeH - 1) * safeW + clamp(Math.round(ix - nx), 0, safeW - 1);
    const l0 = tunedRgb[p0 * 3] + tunedRgb[p0 * 3 + 1] + tunedRgb[p0 * 3 + 2];
    const lA = tunedRgb[pA * 3] + tunedRgb[pA * 3 + 1] + tunedRgb[pA * 3 + 2];
    const lB = tunedRgb[pB * 3] + tunedRgb[pB * 3 + 1] + tunedRgb[pB * 3 + 2];
    const darkP = lA < l0 && lA <= lB ? pA : lB < l0 ? pB : p0;

    // Darken & slightly neutralize toward charcoal/umber/sepia drawing tone
    const darken = 0.52 - strength * 0.24; // 0.52 -> 0.28
    const dr = tunedRgb[darkP * 3] * darken;
    const dg = tunedRgb[darkP * 3 + 1] * darken;
    const db = tunedRgb[darkP * 3 + 2] * darken;
    const [tL, tA, tB] = rgbToLab(dr, dg, db);
    // Target neutral-warm/cool harmony by softening target chroma so lines never pick garish bright primaries
    const softA = tA * 0.55;
    const softB = tB * 0.55;

    let bestIdx = 0;
    let bestScore = Infinity;
    for (let c = 0; c < sticks.length; c++) {
      const [cL, cA, cB] = contourStickLabs[c];
      // Penalize sticks that are too bright or overly saturated for contour drawing
      const brightPen = cL > tL + 12 ? (cL - (tL + 12)) * 2.4 : 0;
      const chroma = Math.hypot(cA, cB);
      const chromaPen = chroma > 42 ? (chroma - 42) * 0.85 : 0;
      const d =
        (cL - tL) * (cL - tL) +
        (cA - softA) * (cA - softA) +
        (cB - softB) * (cB - softB) +
        brightPen * brightPen +
        chromaPen * chromaPen;
      if (d < bestScore) {
        bestScore = d;
        bestIdx = c;
      }
    }
    return bestIdx;
  };

  const passes = buildLayerPassSchedule(endPassIdx, params.medium);
  const passCountToRun = Math.max(0, endPassIdx - startPassIdx);
  const progressStartPct = input.progressStartPct ?? 12;
  const progressEndPct = input.progressEndPct ?? 84;
  const progressSpan = Math.max(1, progressEndPct - progressStartPct);

  if (startPassIdx === 0) {
    emitWetPreview(`Prepared ${sticks.length} sticks & paper tooth…`, progressStartPct, dryDeposit, impastoHeight, {
      dryPigmentR,
      dryPigmentG,
      dryPigmentB,
      dryK,
      dryS,
      dryErrR,
      dryErrG,
      dryErrB,
      dryStickState,
      wet: wetOverlay,
    });
  }

  for (let passIdx = startPassIdx; passIdx < endPassIdx; passIdx++) {
    const pass = passes[passIdx];
    const relIdx = passIdx - startPassIdx;
    const startPct = progressStartPct + (relIdx / Math.max(1, passCountToRun)) * progressSpan;
    const endPct = progressStartPct + ((relIdx + 1) / Math.max(1, passCountToRun)) * progressSpan;

    // Mode-specific pass cadence adjustments (classic-scatter stays 1.0x identical)
    const modeStepScale =
      formMode === 'line-and-mass'
        ? 1.38
        : formMode === 'error-guided' && passIdx === 0
          ? 1.52
          : formMode === 'curved-ribbons'
            ? 1.26
            : 1.0;
    const modeWidthScale =
      formMode === 'line-and-mass'
        ? 1.55
        : formMode === 'error-guided' && passIdx === 0
          ? 1.25
          : formMode === 'curved-ribbons'
            ? 0.68
            : 1.0;
    const modeLenScale =
      formMode === 'line-and-mass'
        ? 1.45
        : formMode === 'curved-ribbons'
          ? 1.65 + ribbonCurvature * 2.1
          : 1.0;

    const stepX = Math.max(2.2, baseWidth * pass.stepMult * modeStepScale);
    const stepY = Math.max(2.2, baseWidth * pass.stepMult * modeStepScale);
    const cols = Math.ceil(safeW / stepX);
    const rows = Math.ceil(safeH / stepY);
    const totalCells = cols * rows;

    // Normalize per-stroke tooth load by average pass geometric overlap so stroke length doesn't distort layer counts
    const expectedOverlap = Math.max(
      1,
      (baseLength * pass.lenMult * modeLenScale * baseWidth * pass.widthMult * modeWidthScale * 0.6) /
        (stepX * stepY)
    );
    const loadPerHitScale = pass.loadCost / expectedOverlap;
    passGripSum = 0;
    passGripCount = 0;

    const primeStep = 7919;
    let perm = (params.seed * 31 + passIdx * 997) % Math.max(1, totalCells);

    for (let idx = 0; idx < totalCells; idx++) {
      if (onProgress && idx > 0 && (idx & 63) === 0) {
        const frac = idx / Math.max(1, totalCells);
        emitWetPreview(
          pass.progressLabel,
          startPct + frac * (endPct - startPct),
          dryDeposit,
          impastoHeight,
          {
            dryPigmentR,
            dryPigmentG,
            dryPigmentB,
            dryK,
            dryS,
            dryErrR,
            dryErrG,
            dryErrB,
            dryStickState,
            wet: wetOverlay,
          }
        );
      }
      perm = (perm + primeStep) % totalCells;
      const gx = perm % cols;
      const gy = (perm / cols) | 0;

      const jx = (hash01(gx, gy, params.seed + passIdx * 41 + 3) - 0.5) * stepX * 0.85;
      const jy = (hash01(gx, gy, params.seed + passIdx * 41 + 9) - 0.5) * stepY * 0.85;
      const cx = clamp((gx + 0.5) * stepX + jx, 0, safeW - 1);
      const cy = clamp((gy + 0.5) * stepY + jy, 0, safeH - 1);
      const p = (cy | 0) * safeW + (cx | 0);

      if (formMode === 'error-guided' && passIdx > 0) {
        // Compute live residual color error between current canvas and target image
        const dep = clamp(dryDeposit[p], 0, 1);
        let curR = dryPigmentR[p];
        let curG = dryPigmentG[p];
        let curB = dryPigmentB[p];
        if (
          dep > 0.02 &&
          dryStickState &&
          dryStickState[p] === -2 &&
          dryK &&
          dryS &&
          dryErrR &&
          dryErrG &&
          dryErrB
        ) {
          const [mr, mg, mb] = ks8ToSrgbBytes(dryK, p * FAST_BANDS, dryS[p]);
          curR = clamp(mr + dryErrR[p], 0, 255);
          curG = clamp(mg + dryErrG[p], 0, 255);
          curB = clamp(mb + dryErrB[p], 0, 255);
        }
        const ph = paperHeight[p];
        const pShade = 1 + (ph - 0.5) * (0.08 + toothStrength * 0.24);
        const surfR = clamp(paperRgb.r * pShade, 0, 255);
        const surfG = clamp(paperRgb.g * pShade, 0, 255);
        const surfB = clamp(paperRgb.b * pShade, 0, 255);
        const compR = surfR * (1 - dep) + curR * dep;
        const compG = surfG * (1 - dep) + curG * dep;
        const compB = surfB * (1 - dep) + curB * dep;

        const j = p * 3;
        const err =
          (Math.abs(compR - tunedRgb[j]) +
            Math.abs(compG - tunedRgb[j + 1]) +
            Math.abs(compB - tunedRgb[j + 2])) /
          765;
        const edgeBoost = Math.min(1, gradMag[p] * 1.9);
        const salience = err * 0.65 + edgeBoost * 0.45;
        const skipThresh = errorFocus * (0.16 + Math.min(5, passIdx) * 0.068);
        if (salience < skipThresh) {
          continue;
        }
      } else if (pass.detailMode !== 'all') {
        const lum =
          (0.2126 * tunedRgb[p * 3] + 0.7152 * tunedRgb[p * 3 + 1] + 0.0722 * tunedRgb[p * 3 + 2]) /
          255;
        const gradThresh = pass.detailMode === 'medium-detail' ? 0.14 : 0.2;
        const lumThresh = pass.detailMode === 'medium-detail' ? 0.66 : 0.74;
        const depThresh = pass.detailMode === 'medium-detail' ? 0.72 : 0.62;
        if (
          gradMag[p] < gradThresh &&
          lum < lumThresh &&
          isKmMixMap[p] === 0 &&
          dryDeposit[p] >= depThresh
        ) {
          continue;
        }
      }

      let picked = pickStickAt(p, passIdx, passIdx * 101 + idx);

      // Planar Regions & Sculpted Facets: unify every shape/facet to its true K-M planar Neocolor II match
      const seedReg = regionSeg ? regionSeg.regionId[p] : -1;
      if (regionColors && seedReg >= 0) {
        const rc = regionColors[seedReg];
        if (rc) {
          if (rc.isMixed && useSubtractive) {
            for (let b = 0; b < FAST_BANDS; b++) strokeK8[b] = rc.k8[b];
          }
          picked = {
            stickIdx: rc.stickIdx,
            isMixed: rc.isMixed,
            r: rc.r,
            g: rc.g,
            b: rc.b,
            sVal: rc.sVal,
            tint: rc.tint,
            errR: rc.errR,
            errG: rc.errG,
            errB: rc.errB,
          };
        }
      }

      const {
        stickIdx,
        isMixed,
        r: pr,
        g: pg,
        b: pb,
        sVal: strokeS,
        tint: strokeTintVal,
        errR: strokeErrRVal,
        errG: strokeErrGVal,
        errB: strokeErrBVal,
      } = picked;

      let baseDirX = flowTx[p];
      let baseDirY = flowTy[p];
      if (hasPerStickAngles && stickIdx < sticks.length) {
        if (stickHasAngleOverride[stickIdx]) {
          baseDirX = stickOverrideCos[stickIdx];
          baseDirY = stickOverrideSin[stickIdx];
        } else {
          const oc = stickOffsetCos[stickIdx];
          const os = stickOffsetSin[stickIdx];
          baseDirX = flowTx[p] * oc - flowTy[p] * os;
          baseDirY = flowTx[p] * os + flowTy[p] * oc;
        }
      }

      if ((formMode === 'sculpted-facets' || formMode === 'planar-regions') && regionSeg && seedReg >= 0) {
        // Unified tilted plane orientation per facet / organic shape
        baseDirX = regionSeg.regionCos[seedReg];
        baseDirY = regionSeg.regionSin[seedReg];
      }

      let jitterScale =
        formMode === 'sculpted-facets' ? 0.03 : formMode === 'planar-regions' ? 0.06 : 0.16;

      let lenVar = 0.75 + hash01(gx, gy, params.seed + passIdx * 61 + 23) * 0.5;
      let wVar = 0.82 + hash01(gx, gy, params.seed + passIdx * 67 + 29) * 0.36;
      let markPressMult = 1.0;
      let markTaper = 0;
      let markBreakAmp = 0;

      if (markVariation > 0.005) {
        const mv = markVariation;
        const archRoll = hash01(gx, gy, params.seed + passIdx * 89 + 43);
        const taperSign = hash01(gx, gy, params.seed + passIdx * 97 + 59) < 0.5 ? -1 : 1;
        const detailAffinity = clamp(gradMag[p] * 2.2, 0, 1);

        if (archRoll < 0.28) {
          // Broad, sweeping side-rub fill
          lenVar *= 1 + mv * 0.52;
          wVar *= 1 + mv * 0.36;
          markPressMult = 1 - mv * 0.16;
          markTaper = taperSign * mv * 0.24;
          markBreakAmp = mv * 0.42;
        } else if (archRoll > 0.68 - detailAffinity * 0.22) {
          // Short, punchy corner-tip dab / accent flick tucked into details & tonal breaks
          lenVar *= 1 - mv * 0.58;
          wVar *= 1 - mv * 0.38;
          markPressMult = 1 + mv * 0.22;
          markTaper = taperSign * mv * 0.58;
          markBreakAmp = mv * 0.32;
          jitterScale += mv * (formMode === 'sculpted-facets' ? 0.14 : 0.42);
        } else {
          // Organic asymmetric gestural stroke
          const rL = hash01(gx, gy, params.seed + passIdx * 103 + 71) * 2 - 1;
          const rW = hash01(gx, gy, params.seed + passIdx * 107 + 73) * 2 - 1;
          lenVar *= 1 + rL * mv * 0.42;
          wVar *= 1 + rW * mv * 0.32;
          markTaper = taperSign * mv * 0.42;
          markBreakAmp = mv * 0.52;
          jitterScale += mv * (formMode === 'sculpted-facets' ? 0.08 : 0.22);
        }
      }

      const jitterAng = (hash01(gx, gy, params.seed + passIdx * 53 + 19) - 0.5) * jitterScale;
      const ca = Math.cos(jitterAng);
      const sa = Math.sin(jitterAng);
      const dirX = baseDirX * ca - baseDirY * sa;
      const dirY = baseDirX * sa + baseDirY * ca;

      let detailSizeScale = 1.0;
      if (formMode === 'error-guided' && passIdx >= 1) {
        const maxShrink = 0.28 * (1 - formSimplification * 0.5);
        detailSizeScale = 1 - Math.min(maxShrink, gradMag[p] * 0.7) * (0.45 + 0.55 * errorFocus);
      } else if (formMode === 'edge-locked' && passIdx >= 1) {
        const maxShrink = 0.28 * (1 - formSimplification * 0.5);
        detailSizeScale = 1 - Math.min(maxShrink, gradMag[p] * 0.75) * edgeLockStrength;
      }

      const halfLen = Math.max(
        1.8,
        baseLength *
          pass.lenMult *
          (formMode === 'curved-ribbons' ? 1.0 : modeLenScale) *
          lenVar *
          detailSizeScale *
          0.5
      );
      const minPhysHalfW = formMode === 'classic-scatter' ? 1.0 : Math.max(1.2, baseWidth * 0.28);
      const halfW = Math.max(
        minPhysHalfW,
        baseWidth * pass.widthMult * modeWidthScale * wVar * detailSizeScale * 0.5
      );
      const effPressure = clamp(
        pressure *
          pass.pressureMult *
          markPressMult *
          (formMode === 'error-guided'
            ? passIdx === 0
              ? 0.54
              : 1.14
            : formMode === 'line-and-mass'
              ? 0.74
              : 1.0),
        0.15,
        1.0
      );

      if (formMode === 'curved-ribbons') {
        stampCurvedRibbon(
          cx,
          cy,
          dirX,
          dirY,
          halfLen,
          halfW,
          stickIdx,
          isMixed,
          pr,
          pg,
          pb,
          strokeS,
          strokeTintVal,
          strokeErrRVal,
          strokeErrGVal,
          strokeErrBVal,
          effPressure,
          loadPerHitScale,
          strokeCount,
          ribbonCurvature,
          edgeLockStrength,
          undefined,
          0,
          0,
          1.45 + ribbonCurvature * 0.55,
          markTaper,
          markBreakAmp
        );
      } else if (formMode === 'edge-locked') {
        stampPastelStroke(
          cx,
          cy,
          dirX,
          dirY,
          halfLen,
          halfW,
          stickIdx,
          isMixed,
          pr,
          pg,
          pb,
          strokeS,
          strokeTintVal,
          strokeErrRVal,
          strokeErrGVal,
          strokeErrBVal,
          effPressure,
          loadPerHitScale,
          strokeCount,
          edgeLockStrength,
          -1,
          markTaper,
          markBreakAmp
        );
      } else if (formMode === 'planar-regions' || formMode === 'sculpted-facets') {
        stampPastelStroke(
          cx,
          cy,
          dirX,
          dirY,
          halfLen,
          halfW,
          stickIdx,
          isMixed,
          pr,
          pg,
          pb,
          strokeS,
          strokeTintVal,
          strokeErrRVal,
          strokeErrGVal,
          strokeErrBVal,
          effPressure,
          loadPerHitScale,
          strokeCount,
          0,
          seedReg,
          markTaper,
          markBreakAmp
        );
      } else if (formMode === 'error-guided') {
        const progLock =
          passIdx === 0
            ? edgeLockStrength * 0.25
            : edgeLockStrength * (0.55 + 0.45 * (passIdx / Math.max(1, layerCount - 1)));
        stampPastelStroke(
          cx,
          cy,
          dirX,
          dirY,
          halfLen,
          halfW,
          stickIdx,
          isMixed,
          pr,
          pg,
          pb,
          strokeS,
          strokeTintVal,
          strokeErrRVal,
          strokeErrGVal,
          strokeErrBVal,
          effPressure,
          loadPerHitScale,
          strokeCount,
          progLock,
          -1,
          markTaper,
          markBreakAmp
        );
      } else if (formMode === 'line-and-mass') {
        stampPastelStroke(
          cx,
          cy,
          dirX,
          dirY,
          halfLen,
          halfW,
          stickIdx,
          isMixed,
          pr,
          pg,
          pb,
          strokeS,
          strokeTintVal,
          strokeErrRVal,
          strokeErrGVal,
          strokeErrBVal,
          effPressure,
          loadPerHitScale,
          strokeCount,
          edgeLockStrength * 0.82,
          -1,
          markTaper,
          markBreakAmp
        );
      } else {
        stampPastelStroke(
          cx,
          cy,
          dirX,
          dirY,
          halfLen,
          halfW,
          stickIdx,
          isMixed,
          pr,
          pg,
          pb,
          strokeS,
          strokeTintVal,
          strokeErrRVal,
          strokeErrGVal,
          strokeErrBVal,
          effPressure,
          loadPerHitScale,
          strokeCount,
          0,
          -1,
          markTaper,
          markBreakAmp
        );
      }
      strokeCount++;
    }

    // Non-Uniform Detail-Fill Accent Pass: tucks varied corner-tip dabs, tapered flicks & chisel hashes into unresolved detail pockets
    if (passIdx === endPassIdx - 1 && endPassIdx === layerCount && markVariation > 0.04) {
      const mv = markVariation;
      const dStep = Math.max(3, Math.round(baseWidth * (1.42 - mv * 0.68)));
      const dCols = Math.ceil(safeW / dStep);
      const dRows = Math.ceil(safeH / dStep);
      const dTotal = dCols * dRows;
      const dPrime = 4999;
      let dPerm = (params.seed * 73 + 613) % Math.max(1, dTotal);
      const salienceThresh = 0.24 - mv * 0.145;
      const detailMinGrip = 0.34 + mv * 0.38;
      const detailLoadScale = 0.22;

      for (let di = 0; di < dTotal; di++) {
        dPerm = (dPerm + dPrime) % dTotal;
        const dgx = dPerm % dCols;
        const dgy = (dPerm / dCols) | 0;
        const x0 = dgx * dStep;
        const y0 = dgy * dStep;
        const x1 = Math.min(safeW - 1, x0 + dStep - 1);
        const y1 = Math.min(safeH - 1, y0 + dStep - 1);

        // Pick highest-salience detail pixel in this cell (residual error + edge/tonal accent)
        const stride = dStep > 8 ? 2 : 1;
        let bestP = -1;
        let bestSal = salienceThresh;
        let bestX = x0;
        let bestY = y0;

        for (let y = y0; y <= y1; y += stride) {
          const row = y * safeW;
          for (let x = x0; x <= x1; x += stride) {
            const p = row + x;
            const dep = clamp(dryDeposit[p], 0, 1);
            let curR = dryPigmentR[p];
            let curG = dryPigmentG[p];
            let curB = dryPigmentB[p];
            if (
              dep > 0.02 &&
              dryStickState &&
              dryStickState[p] === -2 &&
              dryK &&
              dryS &&
              dryErrR &&
              dryErrG &&
              dryErrB
            ) {
              const [mr, mg, mb] = ks8ToSrgbBytes(dryK, p * FAST_BANDS, dryS[p]);
              curR = clamp(mr + dryErrR[p], 0, 255);
              curG = clamp(mg + dryErrG[p], 0, 255);
              curB = clamp(mb + dryErrB[p], 0, 255);
            }
            const ph = paperHeight[p];
            const pShade = 1 + (ph - 0.5) * (0.08 + toothStrength * 0.24);
            const compR = clamp(paperRgb.r * pShade, 0, 255) * (1 - dep) + curR * dep;
            const compG = clamp(paperRgb.g * pShade, 0, 255) * (1 - dep) + curG * dep;
            const compB = clamp(paperRgb.b * pShade, 0, 255) * (1 - dep) + curB * dep;
            const j = p * 3;
            const err =
              (Math.abs(compR - guideRgb[j]) +
                Math.abs(compG - guideRgb[j + 1]) +
                Math.abs(compB - guideRgb[j + 2])) /
              765;
            const lum = (0.2126 * guideRgb[j] + 0.7152 * guideRgb[j + 1] + 0.0722 * guideRgb[j + 2]) / 255;
            const accentBoost = lum > 0.78 || lum < 0.2 ? 0.14 : 0;
            const sal = err * 0.68 + Math.min(1, gradMag[p] * 1.45) * 0.32 + accentBoost;
            if (sal > bestSal) {
              bestSal = sal;
              bestP = p;
              bestX = x;
              bestY = y;
            }
          }
        }

        if (bestP < 0) continue;

        let dPicked = pickStickAt(bestP, passIdx, 777 + di);
        const dReg = regionSeg ? regionSeg.regionId[bestP] : -1;
        // In planar/facet modes, keep detail marks harmonized with region color on half the marks so shapes stay cohesive
        if (regionColors && dReg >= 0 && hash01(dgx, dgy, params.seed + 853) < 0.55) {
          const rc = regionColors[dReg];
          if (rc) {
            if (rc.isMixed && useSubtractive) {
              for (let b = 0; b < FAST_BANDS; b++) strokeK8[b] = rc.k8[b];
            }
            dPicked = {
              stickIdx: rc.stickIdx,
              isMixed: rc.isMixed,
              r: rc.r,
              g: rc.g,
              b: rc.b,
              sVal: rc.sVal,
              tint: rc.tint,
              errR: rc.errR,
              errG: rc.errG,
              errB: rc.errB,
            };
          }
        }

        // Choose one of 3 distinct non-uniform accent mark shapes
        const kindRoll = hash01(dgx, dgy, params.seed + 863);
        const sizeRoll = hash01(dgx, dgy, params.seed + 877);
        const signRoll = hash01(dgx, dgy, params.seed + 881) < 0.5 ? -1 : 1;

        let dDirX = flowTx[bestP];
        let dDirY = flowTy[bestP];
        if ((formMode === 'sculpted-facets' || formMode === 'planar-regions') && regionSeg && dReg >= 0) {
          dDirX = regionSeg.regionCos[dReg];
          dDirY = regionSeg.regionSin[dReg];
        }

        let dHalfW: number;
        let dHalfLen: number;
        let dTaper: number;
        let dAngleOffset: number;

        if (kindRoll < 0.38) {
          // 1. Compact Corner-Tip Dab / Stipple
          dHalfW = Math.max(1.2, baseWidth * (0.24 + sizeRoll * 0.22));
          dHalfLen = Math.max(1.6, dHalfW * (1.15 + sizeRoll * 0.85));
          dTaper = signRoll * 0.35;
          dAngleOffset = (hash01(dgx, dgy, params.seed + 887) - 0.5) * 1.1;
        } else if (kindRoll < 0.74) {
          // 2. Tapered Accent Flick / Wedge
          dHalfW = Math.max(1.1, baseWidth * (0.2 + sizeRoll * 0.2));
          dHalfLen = Math.max(2.4, baseLength * (0.22 + sizeRoll * 0.34));
          dTaper = signRoll * 0.65;
          dAngleOffset = (hash01(dgx, dgy, params.seed + 907) - 0.5) * 0.38;
        } else {
          // 3. Short Cross-Chisel Hash (breaks up parallel uniformity)
          dHalfW = Math.max(1.2, baseWidth * (0.22 + sizeRoll * 0.2));
          dHalfLen = Math.max(2.2, baseLength * (0.18 + sizeRoll * 0.28));
          dTaper = signRoll * 0.45;
          dAngleOffset = signRoll * (0.38 + sizeRoll * 0.45);
        }

        const dCa = Math.cos(dAngleOffset);
        const dSa = Math.sin(dAngleOffset);
        const fDirX = dDirX * dCa - dDirY * dSa;
        const fDirY = dDirX * dSa + dDirY * dCa;
        const dPress = clamp(pressure * (0.86 + mv * 0.28), 0.35, 1.0);
        const dBiLock =
          formMode === 'classic-scatter'
            ? mv * 0.32
            : formMode === 'planar-regions' || formMode === 'sculpted-facets'
              ? 0
              : edgeLockStrength * 0.85;

        stampPastelStroke(
          bestX,
          bestY,
          fDirX,
          fDirY,
          dHalfLen,
          dHalfW,
          dPicked.stickIdx,
          dPicked.isMixed,
          dPicked.r,
          dPicked.g,
          dPicked.b,
          dPicked.sVal,
          dPicked.tint,
          dPicked.errR,
          dPicked.errG,
          dPicked.errB,
          dPress,
          detailLoadScale,
          strokeCount,
          dBiLock,
          dReg,
          dTaper,
          mv * 0.45,
          detailMinGrip
        );
        strokeCount++;
      }
    }

    // Constructive Contour / Perimeter Line Accent Pass on final layer
    const runLineAndMassContours =
      formMode === 'line-and-mass' &&
      passIdx === endPassIdx - 1 &&
      endPassIdx === layerCount &&
      contourLineStrength > 0.02;
    const runPlanarPerimeters =
      formMode === 'planar-regions' &&
      regionSeg != null &&
      passIdx === endPassIdx - 1 &&
      endPassIdx === layerCount &&
      planarOutlineStrength > 0.02;

    if (runLineAndMassContours || runPlanarPerimeters) {
      const activeLineStrength = runLineAndMassContours
        ? contourLineStrength
        : planarOutlineStrength;
      // Ground contour line width in real pastel stick-tip geometry (~3.4–4.5 mm) so skylines & horizons never collapse to 1px hairlines
      const lineHalfW = Math.max(
        1.4,
        baseWidth * (runLineAndMassContours ? 0.28 * contourLineWidth : 0.24)
      );
      const lineHalfLen = Math.max(
        4.5,
        baseLength * (0.68 + 0.72 * activeLineStrength) * 0.5
      );

      // Stick-scale smoothed luminance gradient filters out lacy foliage/twig clutter & keeps bold skyline/mass contours
      let edgeField = gradMag;
      let edgeThresh = 0.12;
      if (runLineAndMassContours) {
        const cleanR = clamp(
          Math.round(Math.max(Math.min(safeW, safeH) * 0.008, baseWidth * (0.24 + formSimplification * 0.68))),
          2,
          18
        );
        const luma = new Float32Array(n);
        for (let p = 0, j = 0; p < n; p++, j += 3) {
          luma[p] = (0.2126 * tunedRgb[j] + 0.7152 * tunedRgb[j + 1] + 0.0722 * tunedRgb[j + 2]) / 255;
        }
        const sm = boxBlurFloat(boxBlurFloat(luma, safeW, safeH, cleanR), safeW, safeH, cleanR);
        edgeField = new Float32Array(n);
        const hist = new Uint32Array(256);
        let maxG = 0.001;
        for (let y = 1; y < safeH - 1; y++) {
          const row = y * safeW;
          for (let x = 1; x < safeW - 1; x++) {
            const idx = row + x;
            const gx =
              -sm[idx - safeW - 1] + sm[idx - safeW + 1] - 2 * sm[idx - 1] + 2 * sm[idx + 1] - sm[idx + safeW - 1] + sm[idx + safeW + 1];
            const gy =
              -sm[idx - safeW - 1] - 2 * sm[idx - safeW] - sm[idx - safeW + 1] + sm[idx + safeW - 1] + 2 * sm[idx + safeW] + sm[idx + safeW + 1];
            const g = Math.hypot(gx, gy);
            edgeField[idx] = g;
            if (g > maxG) maxG = g;
          }
        }
        const invMax = 255 / maxG;
        for (let p = 0; p < n; p++) {
          hist[Math.min(255, (edgeField[p] * invMax) | 0)]++;
        }
        // Select percentile cutoff: higher contourLineStrength -> denser lines; higher formSimplification -> only boldest silhouettes
        const targetPct = clamp(0.955 - activeLineStrength * 0.12 + formSimplification * 0.025, 0.8, 0.985);
        const targetCount = Math.floor(n * targetPct);
        let acc = 0;
        let bin = 200;
        for (let b = 0; b < 256; b++) {
          acc += hist[b];
          if (acc >= targetCount) {
            bin = b;
            break;
          }
        }
        edgeThresh = Math.max(0.02, (bin / 255) * maxG);
      }

      const cellSize = Math.max(4, Math.round(lineHalfW * (3.8 - activeLineStrength * 1.4)));
      const lCols = Math.ceil(safeW / cellSize);
      const lRows = Math.ceil(safeH / cellSize);
      const linePressure = clamp(0.62 + 0.32 * activeLineStrength, 0.45, 0.96);
      const lineMinGrip = 0.42 + 0.38 * activeLineStrength;
      const lineLoadScale = 0.18;

      for (let gy = 0; gy < lRows; gy++) {
        const y0 = gy * cellSize;
        const y1 = Math.min(safeH - 2, y0 + cellSize);
        for (let gx = 0; gx < lCols; gx++) {
          const x0 = gx * cellSize;
          const x1 = Math.min(safeW - 2, x0 + cellSize);
          let bestP = -1;
          let bestScore = -1;
          let bestX = 0;
          let bestY = 0;

          for (let y = Math.max(1, y0); y < y1; y++) {
            const row = y * safeW;
            for (let x = Math.max(1, x0); x < x1; x++) {
              const p = row + x;
              if (runPlanarPerimeters) {
                if (!regionSeg!.isBorder[p]) continue;
                const sc = gradMag[p] + 0.05;
                if (sc > bestScore) {
                  bestScore = sc;
                  bestP = p;
                  bestX = x;
                  bestY = y;
                }
              } else {
                const g = edgeField[p];
                if (g < edgeThresh) continue;
                const nx = -ty[p];
                const ny = tx[p];
                const pA = clamp(Math.round(y + ny), 0, safeH - 1) * safeW + clamp(Math.round(x + nx), 0, safeW - 1);
                const pB = clamp(Math.round(y - ny), 0, safeH - 1) * safeW + clamp(Math.round(x - nx), 0, safeW - 1);
                if (g >= edgeField[pA] && g >= edgeField[pB] && g > bestScore) {
                  bestScore = g;
                  bestP = p;
                  bestX = x;
                  bestY = y;
                }
              }
            }
          }

          if (bestP < 0) continue;
          const dStick = pickContourStick(bestX, bestY, activeLineStrength);
          const dRgb = stickRenderRgb[dStick] ?? stickRenderRgb[0];
          if (!dRgb) continue;

          stampCurvedRibbon(
            bestX,
            bestY,
            tx[bestP],
            ty[bestP],
            lineHalfLen,
            lineHalfW,
            dStick,
            false,
            dRgb[0],
            dRgb[1],
            dRgb[2],
            stickS8[dStick],
            stickTint[dStick],
            stickErrR[dStick],
            stickErrG[dStick],
            stickErrB[dStick],
            linePressure,
            lineLoadScale,
            strokeCount,
            0.88,
            0.12,
            runLineAndMassContours ? edgeField : undefined,
            runLineAndMassContours ? edgeThresh * 0.45 : 0,
            lineMinGrip,
            1.25
          );
          strokeCount++;
        }
      }
    }

    if (onPassComplete) {
      onPassComplete({
        passIdx,
        layer: pass.layer,
        label: pass.label,
        avgGrip: passGripCount > 0 ? passGripSum / passGripCount : 1,
        dryPigmentR,
        dryPigmentG,
        dryPigmentB,
        dryDeposit,
        toothLoad,
        dryK,
        dryS,
        dryErrR,
        dryErrG,
        dryErrB,
        dryStickState,
      });
    }
  }

  if (skipSmudge && !resolveDryRgb) {
    return {
      dryPigmentRgb: new Uint8ClampedArray(0),
      dryDeposit,
      toothLoad,
      impastoHeight,
      flowAngle: effectiveFlowAngle,
      strokeCount,
    };
  }

  // Reflect mode-specific stroke flow in both smudge direction and the Flow diagnostic view
  if (
    (formMode === 'planar-regions' || formMode === 'sculpted-facets') &&
    regionSeg != null
  ) {
    const modFlow = new Float32Array(n);
    const modTx = new Float32Array(n);
    const modTy = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const rid = regionSeg.regionId[p];
      const dx = regionSeg.regionCos[rid];
      const dy = regionSeg.regionSin[rid];
      modTx[p] = dx;
      modTy[p] = dy;
      let ang = Math.atan2(dy, dx);
      if (ang < 0) ang += Math.PI;
      modFlow[p] = ang;
    }
    smudgeTx = modTx;
    smudgeTy = modTy;
    effectiveFlowAngle = modFlow;
  } else if (formMode === 'curved-ribbons' && flowTx !== tx) {
    const modFlow = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      let ang = Math.atan2(flowTy[p], flowTx[p]);
      if (ang < 0) ang += Math.PI;
      modFlow[p] = ang;
    }
    smudgeTx = flowTx;
    smudgeTy = flowTy;
    effectiveFlowAngle = modFlow;
  }

  if (dryK && dryS && dryErrR && dryErrG && dryErrB && dryStickState) {
    for (let p = 0; p < n; p++) {
      if (dryStickState[p] !== -2) continue;
      const [mr, mg, mb] = ks8ToSrgbBytes(dryK, p * FAST_BANDS, dryS[p]);
      dryPigmentR[p] = clamp(mr + dryErrR[p], 0, 255);
      dryPigmentG[p] = clamp(mg + dryErrG[p], 0, 255);
      dryPigmentB[p] = clamp(mb + dryErrB[p], 0, 255);
    }
  }

  const dryPigmentRgb = new Uint8ClampedArray(n * 3);

  if (!skipSmudge && !isOil && params.smudgeAmount > 0.01) {
    if (dryStickState && initialDry) {
      for (let p = 0; p < n; p++) {
        if (dryStickState[p] === -3) expandSeededDryK(p);
      }
    }
    const smudge = clamp(params.smudgeAmount, 0, 1) * (isNeocolor ? 0.65 : 1.0);
    const smudgeDist = 1.5 + smudge * 4.5;
    const taps: Array<[number, number]> = [
      [-1.0, 0.12],
      [-0.5, 0.2],
      [0.5, 0.2],
      [1.0, 0.12],
    ];
    const tmpSmudgeK = dryK ? new Float32Array(FAST_BANDS) : null;
    const smudgeEdgeDiffLimit = formMode === 'edge-locked' ? 52 : 140;
    const smudgeRegIds =
      regionSeg && (formMode === 'planar-regions' || formMode === 'sculpted-facets') && edgeLockStrength > 0.3
        ? regionSeg.regionId
        : null;

    for (let y = 0; y < safeH; y++) {
      const row = y * safeW;
      for (let x = 0; x < safeW; x++) {
        const p = row + x;
        const j = p * 3;
        const dx = smudgeTx[p] * smudgeDist;
        const dy = smudgeTy[p] * smudgeDist;
        const pReg = smudgeRegIds ? smudgeRegIds[p] : -1;

        if (dryK && dryS && dryErrR && dryErrG && dryErrB && dryStickState && tmpSmudgeK && dryStickState[p] !== -1) {
          const baseState = dryStickState[p];
          let allSameStick = baseState >= 0;
          const kOff = p * FAST_BANDS;
          for (let b = 0; b < FAST_BANDS; b++) tmpSmudgeK[b] = dryK[kOff + b] * 0.36;
          let accS = dryS[p] * 0.36;
          let accER = dryErrR[p] * 0.36;
          let accEG = dryErrG[p] * 0.36;
          let accEB = dryErrB[p] * 0.36;
          let wSum = 0.36;

          for (let t = 0; t < taps.length; t++) {
            const sx = clamp(Math.round(x + dx * taps[t][0]), 0, safeW - 1);
            const sy = clamp(Math.round(y + dy * taps[t][0]), 0, safeH - 1);
            const sp = sy * safeW + sx;
            if (dryDeposit[sp] < 0.03 || dryStickState[sp] === -1) continue;
            if (smudgeRegIds && smudgeRegIds[sp] !== pReg) continue;
            if (dryStickState[sp] !== baseState) allSameStick = false;
            const colorDiff =
              Math.abs(dryPigmentR[sp] - dryPigmentR[p]) +
              Math.abs(dryPigmentG[sp] - dryPigmentG[p]) +
              Math.abs(dryPigmentB[sp] - dryPigmentB[p]);
            const edgeKeep = colorDiff < smudgeEdgeDiffLimit ? 1 : 0.08;
            const wt = taps[t][1] * edgeKeep;
            const spOff = sp * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) tmpSmudgeK[b] += dryK[spOff + b] * wt;
            accS += dryS[sp] * wt;
            accER += dryErrR[sp] * wt;
            accEG += dryErrG[sp] * wt;
            accEB += dryErrB[sp] * wt;
            wSum += wt;
          }

          if (allSameStick) {
            dryPigmentRgb[j] = clamp(Math.round(dryPigmentR[p]), 0, 255);
            dryPigmentRgb[j + 1] = clamp(Math.round(dryPigmentG[p]), 0, 255);
            dryPigmentRgb[j + 2] = clamp(Math.round(dryPigmentB[p]), 0, 255);
          } else {
            const blend = smudge * 0.78 * (0.35 + 0.65 * dryDeposit[p]);
            const invB = 1 - blend;
            const invSum = 1 / wSum;
            for (let b = 0; b < FAST_BANDS; b++) {
              tmpSmudgeK[b] = dryK[kOff + b] * invB + tmpSmudgeK[b] * invSum * blend;
            }
            const sMix = dryS[p] * invB + accS * invSum * blend;
            const erMix = dryErrR[p] * invB + accER * invSum * blend;
            const egMix = dryErrG[p] * invB + accEG * invSum * blend;
            const ebMix = dryErrB[p] * invB + accEB * invSum * blend;
            const [mr, mg, mb] = ks8ToSrgbBytes(tmpSmudgeK, 0, sMix);
            dryPigmentRgb[j] = clamp(Math.round(mr + erMix), 0, 255);
            dryPigmentRgb[j + 1] = clamp(Math.round(mg + egMix), 0, 255);
            dryPigmentRgb[j + 2] = clamp(Math.round(mb + ebMix), 0, 255);
          }
          continue;
        }

        let accR = dryPigmentR[p] * 0.36;
        let accG = dryPigmentG[p] * 0.36;
        let accB = dryPigmentB[p] * 0.36;
        let wSum = 0.36;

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

  if (!skipSmudge) {
    emitWetPreview(
      !isOil && params.smudgeAmount > 0.01 ? 'Blended & smudged dry strokes…' : 'Burnishing pigment mixes…',
      Math.min(96, progressEndPct + 8),
      dryDeposit,
      impastoHeight,
      { dryResolved: dryPigmentRgb, wet: wetOverlay }
    );
  }

  return {
    dryPigmentRgb,
    dryDeposit,
    toothLoad,
    impastoHeight,
    flowAngle: effectiveFlowAngle,
    strokeCount,
  };
}

interface UnderpaintingWashRunInput {
  safeW: number;
  safeH: number;
  params: PastelChalkParams;
  physMetrics: PhysicalStrokeMetrics;
  paperHeight: Float32Array;
  sticks: ReadonlyArray<PastelStickSwatch>;
  hasCalibration: boolean;
  effectiveWaterWash: number;
  useSubtractive: boolean;
  dryPigmentRgb: Uint8ClampedArray;
  dryDeposit: Float32Array;
  toothLoad: Float32Array;
  impastoHeight: Float32Array;
  onDissolved?: (wet: {
    wetPigmentRgb: Uint8ClampedArray;
    wetDeposit: Float32Array;
    wetEdgeRing: Float32Array;
  }) => void;
  onFlowed?: (wet: {
    wetPigmentRgb: Uint8ClampedArray;
    wetDeposit: Float32Array;
    wetEdgeRing: Float32Array;
  }) => void;
}

/**
 * Dissolve early base/midtone pastel strokes into a wet underpainting wash that pools
 * in paper valleys and frees upper mineral tooth before subsequent dry pastel layers are added.
 */
function runUnderpaintingWetWash(input: UnderpaintingWashRunInput): {
  wetPigmentRgb: Uint8ClampedArray;
  wetDeposit: Float32Array;
  waterMap: Float32Array;
  wetEdgeRing: Float32Array;
} {
  const {
    safeW,
    safeH,
    params,
    physMetrics,
    paperHeight,
    sticks,
    hasCalibration,
    effectiveWaterWash,
    useSubtractive,
    dryPigmentRgb,
    dryDeposit,
    toothLoad,
    impastoHeight,
    onDissolved,
    onFlowed,
  } = input;
  const n = safeW * safeH;
  const wetPigmentRgb = new Uint8ClampedArray(n * 3);
  const wetDeposit = new Float32Array(n);
  const waterMap = new Float32Array(n);
  const wetEdgeRing = new Float32Array(n);

  if (effectiveWaterWash <= 0.01) {
    return { wetPigmentRgb, wetDeposit, waterMap, wetEdgeRing };
  }

  let wetColorHintRgb: Uint8ClampedArray | undefined;
  if (hasCalibration && sticks.some((st) => st.isCalibrated)) {
    const stickDryRenderRgb: Array<[number, number, number]> = params.trueStickColor
      ? sticks.map((st) => [st.r, st.g, st.b])
      : sticks.map((st) =>
          tunePigmentRgb(st.r, st.g, st.b, params.medium, params.vibrancy, params.chalkiness)
        );
    const stickWetRenderRgb: Array<[number, number, number]> = params.trueStickColor
      ? sticks.map((st) => [st.wetR, st.wetG, st.wetB])
      : sticks.map((st) =>
          tunePigmentRgb(st.wetR, st.wetG, st.wetB, params.medium, params.vibrancy, params.chalkiness * 0.4)
        );
    const sCount = sticks.length;
    wetColorHintRgb = new Uint8ClampedArray(n * 3);
    // 5-bit (32×32×32) lazy RGB lookup table avoids O(N × 30) per-pixel stick distance scans
    const lutWetR = new Uint8Array(32768);
    const lutWetG = new Uint8Array(32768);
    const lutWetB = new Uint8Array(32768);
    const lutWetDone = new Uint8Array(32768);

    for (let p = 0, j = 0; p < n; p++, j += 3) {
      if (dryDeposit[p] <= 0.004) continue;
      const dr = dryPigmentRgb[j];
      const dg = dryPigmentRgb[j + 1];
      const db = dryPigmentRgb[j + 2];
      const r5 = (dr >> 3) & 31;
      const g5 = (dg >> 3) & 31;
      const b5 = (db >> 3) & 31;
      const bin = (r5 << 10) | (g5 << 5) | b5;

      if (lutWetDone[bin] === 0) {
        const cr = (r5 << 3) + 4;
        const cg = (g5 << 3) + 4;
        const cb = (b5 << 3) + 4;
        let b1 = 0;
        let d1 = Infinity;
        let b2 = 0;
        let d2 = Infinity;
        for (let c = 0; c < sCount; c++) {
          const sr = stickDryRenderRgb[c];
          const er = cr - sr[0];
          const eg = cg - sr[1];
          const eb = cb - sr[2];
          const dist = er * er + eg * eg + eb * eb;
          if (dist < d1) {
            d2 = d1;
            b2 = b1;
            d1 = dist;
            b1 = c;
          } else if (dist < d2) {
            d2 = dist;
            b2 = c;
          }
        }

        if (d1 <= 25) {
          const w1 = stickWetRenderRgb[b1];
          lutWetR[bin] = clamp(Math.round(w1[0]), 0, 255);
          lutWetG[bin] = clamp(Math.round(w1[1]), 0, 255);
          lutWetB[bin] = clamp(Math.round(w1[2]), 0, 255);
        } else if (sCount > 1 && d2 < Infinity) {
          const inv1 = 1 / Math.max(1, d1);
          const inv2 = 1 / Math.max(1, d2);
          const wSum = inv1 + inv2;
          const t1 = inv1 / wSum;
          const t2 = inv2 / wSum;
          const d1Rgb = stickDryRenderRgb[b1];
          const w1Rgb = stickWetRenderRgb[b1];
          const d2Rgb = stickDryRenderRgb[b2];
          const w2Rgb = stickWetRenderRgb[b2];
          const shiftR = (w1Rgb[0] - d1Rgb[0]) * t1 + (w2Rgb[0] - d2Rgb[0]) * t2;
          const shiftG = (w1Rgb[1] - d1Rgb[1]) * t1 + (w2Rgb[1] - d2Rgb[1]) * t2;
          const shiftB = (w1Rgb[2] - d1Rgb[2]) * t1 + (w2Rgb[2] - d2Rgb[2]) * t2;
          lutWetR[bin] = clamp(Math.round(cr + shiftR), 0, 255);
          lutWetG[bin] = clamp(Math.round(cg + shiftG), 0, 255);
          lutWetB[bin] = clamp(Math.round(cb + shiftB), 0, 255);
        } else {
          const d1Rgb = stickDryRenderRgb[b1];
          const w1Rgb = stickWetRenderRgb[b1];
          lutWetR[bin] = clamp(Math.round(cr + (w1Rgb[0] - d1Rgb[0])), 0, 255);
          lutWetG[bin] = clamp(Math.round(cg + (w1Rgb[1] - d1Rgb[1])), 0, 255);
          lutWetB[bin] = clamp(Math.round(cb + (w1Rgb[2] - d1Rgb[2])), 0, 255);
        }
        lutWetDone[bin] = 1;
      }

      wetColorHintRgb[j] = lutWetR[bin];
      wetColorHintRgb[j + 1] = lutWetG[bin];
      wetColorHintRgb[j + 2] = lutWetB[bin];
    }
  }

  // Organic brush-wash field modulated by low-frequency noise so global wash has authentic hand-brushed puddles & edges
  const noiseScale = 0.022 / Math.max(0.5, physMetrics.effectivePaperScale * 0.65);
  for (let y = 0; y < safeH; y++) {
    const row = y * safeW;
    for (let x = 0; x < safeW; x++) {
      const p = row + x;
      const brushVar =
        valueNoise2D(x * noiseScale, y * noiseScale, params.seed + 503) * 0.65 +
        valueNoise2D(x * noiseScale * 2.3, y * noiseScale * 2.3, params.seed + 521) * 0.35;
      const thresh = (1 - effectiveWaterWash) * 0.68;
      const localW =
        smoothstep(thresh - 0.14, thresh + 0.22, brushVar) * clamp(effectiveWaterWash * 1.15, 0, 1);
      waterMap[p] = localW;
    }
  }

  const preWashDry = new Float32Array(dryDeposit);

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
    subtractiveMixing: useSubtractive,
    onDissolved: onDissolved
      ? () => onDissolved({ wetPigmentRgb, wetDeposit, wetEdgeRing })
      : undefined,
  });

  // Dissolving base wax/chalk down into paper valleys re-opens surface tooth for crisp upper dry layers
  for (let p = 0; p < n; p++) {
    const before = preWashDry[p];
    if (before > 0.01) {
      const dissolvedFrac = clamp((before - dryDeposit[p]) / before, 0, 1);
      if (dissolvedFrac > 0.01) {
        toothLoad[p] = Math.max(0, toothLoad[p] * (1 - dissolvedFrac * 0.55));
      }
    }
  }

  onFlowed?.({ wetPigmentRgb, wetDeposit, wetEdgeRing });

  return { wetPigmentRgb, wetDeposit, waterMap, wetEdgeRing };
}

const LAYER_ANALYSIS_MAX_DIM = 144;

function downsampleRgbaForAnalysis(
  src: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  maxDim: number
): { width: number; height: number; pixels: Uint8ClampedArray } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxDim) {
    return {
      width: srcW,
      height: srcH,
      pixels: src instanceof Uint8ClampedArray ? src : new Uint8ClampedArray(src),
    };
  }
  const scale = maxDim / longest;
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor((dy * srcH) / dstH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * srcH) / dstH));
    const dstRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor((dx * srcW) / dstW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * srcW) / dstW));
      let r = 0;
      let g = 0;
      let b = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const sRow = sy * srcW * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          const si = sRow + sx * 4;
          r += src[si];
          g += src[si + 1];
          b += src[si + 2];
          cnt++;
        }
      }
      const di = (dstRow + dx) * 4;
      const inv = 1 / Math.max(1, cnt);
      out[di] = Math.round(r * inv);
      out[di + 1] = Math.round(g * inv);
      out[di + 2] = Math.round(b * inv);
      out[di + 3] = 255;
    }
  }
  return { width: dstW, height: dstH, pixels: out };
}

/**
 * Evaluate per-layer perceptual diminishing returns (CIELAB ΔE gain vs. paper tooth saturation)
 * on a fast consistent <=144px analysis pass so the curve stays rock-steady as the user drags
 * the Layers slider from 1..10.
 */
export function computeLayerDiminishingReturns(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: PastelChalkParams,
  maxEvaluatedLayers = 8
): LayerDiminishingReturnsAnalysis {
  const isOil = params.medium === 'oil-pastel';
  const effectiveWaterWash = isOil ? 0 : clamp(params.waterWash ?? 0, 0, 1);
  const washAfterPref = (params.washAfterLayer === 2 ? 2 : 1) as 1 | 2;
  const capacity = getPaperToothCapacity(params.paperType, params.medium, effectiveWaterWash);
  const evalLayers = clamp(Math.round(maxEvaluatedLayers), 4, PASTEL_LAYERS_MAX);
  const washLayer = effectiveWaterWash > 0.01 ? Math.min(washAfterPref, evalLayers) : 0;

  if (width <= 0 || height <= 0) {
    return {
      capacity,
      points: [],
      recommendedLayers: clamp(Math.round(capacity.effectiveLayers), 1, evalLayers),
      recommendationReason: `${capacity.substrateLabel} holds ${capacity.sweetSpotRange[0]}–${capacity.sweetSpotRange[1]} layers cleanly.`,
      barePaperDeltaE: 0,
      washAppliedAfterLayer: washLayer > 0 ? washLayer : null,
    };
  }

  const down = downsampleRgbaForAnalysis(rgba, width, height, LAYER_ANALYSIS_MAX_DIM);
  const aw = down.width;
  const ah = down.height;
  const an = aw * ah;

  // Match pixel-space stroke sizes proportionally if physicalScaleLock is off
  const analysisParams: PastelChalkParams =
    !params.physicalScaleLock && width > aw
      ? {
          ...params,
          strokeWidth: Math.max(2, params.strokeWidth * (aw / width)),
          strokeLength: Math.max(4, params.strokeLength * (aw / width)),
        }
      : params;

  const physMetrics = resolvePhysicalStrokeMetrics(aw, analysisParams);
  const paperHeight = buildPaperHeightmap(
    aw,
    ah,
    analysisParams.paperType,
    physMetrics.effectivePaperScale,
    analysisParams.seed
  );
  const stickMatch = matchNeocolorStickBox(
    down.pixels,
    aw,
    ah,
    analysisParams.stickCount,
    analysisParams.disabledStickCodes ?? [],
    analysisParams.medium,
    analysisParams.vibrancy,
    analysisParams.chalkiness,
    effectiveWaterWash,
    analysisParams.calibratedPalette,
    analysisParams.allowStickMixes !== false
  );
  const tensor = computeStructureTensor(stickMatch.tunedRgb, aw, ah);
  const { tx, ty, gradMag, flowAngle } = resolveStrokeFlowField(
    tensor,
    an,
    analysisParams.contourFollow,
    analysisParams.strokeAngleDeg
  );
  const analysisFormMode: PastelFormMode = analysisParams.formMode ?? 'classic-scatter';
  const analysisRegionSeg =
    analysisFormMode === 'planar-regions' || analysisFormMode === 'sculpted-facets'
      ? buildFormRegionSegmentation(
          stickMatch.tunedRgb,
          stickMatch.stickMap,
          stickMatch.sticks.length,
          gradMag,
          tx,
          ty,
          aw,
          ah,
          analysisFormMode,
          analysisParams.regionScale ?? DEFAULT_PASTEL_PARAMS.regionScale ?? 1.0,
          analysisParams.edgeLockStrength ?? DEFAULT_PASTEL_PARAMS.edgeLockStrength ?? 0.72,
          analysisParams.facetAngleSpreadDeg ?? DEFAULT_PASTEL_PARAMS.facetAngleSpreadDeg ?? 45,
          analysisParams.seed,
          physMetrics.effectiveStrokeWidthPx,
          analysisParams.formSimplification ?? DEFAULT_PASTEL_PARAMS.formSimplification ?? 0.55
        )
      : undefined;

  const analysisRibbonFlow =
    analysisFormMode === 'curved-ribbons'
      ? computeCurvedRibbonFlow(
          tensor,
          aw,
          ah,
          analysisParams.strokeAngleDeg,
          analysisParams.contourFollow,
          clamp(
            analysisParams.ribbonCurvature ?? DEFAULT_PASTEL_PARAMS.ribbonCurvature ?? 0.72,
            0,
            1
          ),
          analysisParams.seed
        )
      : undefined;

  // Precompute target source CIELAB & bare paper baseline ΔE (Layer 0)
  const paperRgb = hexToRgb(analysisParams.paperHex);
  const toothStrength = clamp(analysisParams.toothStrength, 0, 1);
  const srcL = new Float32Array(an);
  const srcA = new Float32Array(an);
  const srcB = new Float32Array(an);
  const paperR = new Float32Array(an);
  const paperG = new Float32Array(an);
  const paperB = new Float32Array(an);

  let bareDeltaESum = 0;
  for (let p = 0, j = 0; p < an; p++, j += 3) {
    const [L, a, b] = rgbToLab(
      stickMatch.tunedRgb[j],
      stickMatch.tunedRgb[j + 1],
      stickMatch.tunedRgb[j + 2]
    );
    srcL[p] = L;
    srcA[p] = a;
    srcB[p] = b;

    const shade = 1 + (paperHeight[p] - 0.5) * (0.08 + toothStrength * 0.24);
    const pr = clamp(paperRgb.r * shade, 0, 255);
    const pg = clamp(paperRgb.g * shade, 0, 255);
    const pb = clamp(paperRgb.b * shade, 0, 255);
    paperR[p] = pr;
    paperG[p] = pg;
    paperB[p] = pb;

    const [pL, pA, pB] = rgbToLab(pr, pg, pb);
    bareDeltaESum += Math.hypot(L - pL, a - pA, b - pB);
  }
  const barePaperDeltaE = Math.round((bareDeltaESum / an) * 100) / 100;

  const points: LayerCurvePoint[] = [];
  let prevDeltaE = barePaperDeltaE;
  let prevFidelity = 0;
  const noopPreview = () => {};
  const useSubtractive = analysisParams.subtractiveMixing !== false;
  const mixBlendStrength = clamp(analysisParams.mixBlendStrength ?? 0.6, 0, 1);
  const hasCalibration = Boolean(
    analysisParams.calibratedPalette && Object.keys(analysisParams.calibratedPalette).length > 0
  );

  // Active wet underpainting buffers (populated right after `washLayer` when waterWash > 0)
  let wetOverlay: {
    wetPigmentRgb: Uint8ClampedArray;
    wetDeposit: Float32Array;
    wetEdgeRing: Float32Array;
  } | null = null;

  const recordLayerPoint = (
    layerNum: number,
    label: string,
    avgGrip: number,
    dryDepositBuf: Float32Array,
    toothLoadBuf: Float32Array,
    resolveDryAt: (p: number) => [number, number, number]
  ): void => {
    let deltaESum = 0;
    let fillRatioSum = 0;
    let cloggedCount = 0;
    const capVal = Math.max(1.5, capacity.effectiveLayers);

    for (let p = 0; p < an; p++) {
      const ph = paperHeight[p];
      let surfR = paperR[p];
      let surfG = paperG[p];
      let surfB = paperB[p];

      if (wetOverlay) {
        const wDepRaw = wetOverlay.wetDeposit[p];
        if (wDepRaw > 0.002) {
          const j = p * 3;
          const wDep = clamp(wDepRaw, 0, 0.96);
          const edgeDark = 1 - wetOverlay.wetEdgeRing[p] * 0.34;
          const valleyGran = 1 - (1 - ph) * 0.14 * clamp(wDepRaw, 0, 1.2);
          const wr = wetOverlay.wetPigmentRgb[j] * edgeDark * valleyGran;
          const wg = wetOverlay.wetPigmentRgb[j + 1] * edgeDark * valleyGran;
          const wb = wetOverlay.wetPigmentRgb[j + 2] * edgeDark * valleyGran;
          const stainR = surfR * (wr / 255) * 0.44 + wr * 0.56;
          const stainG = surfG * (wg / 255) * 0.44 + wg * 0.56;
          const stainB = surfB * (wb / 255) * 0.44 + wb * 0.56;
          const invW = 1 - wDep;
          surfR = surfR * invW + stainR * wDep;
          surfG = surfG * invW + stainG * wDep;
          surfB = surfB * invW + stainB * wDep;
        }
      }

      const dep = clamp(dryDepositBuf[p], 0, 1);
      const [dr, dg, db] = resolveDryAt(p);
      const invD = 1 - dep;
      const cr = surfR * invD + dr * dep;
      const cg = surfG * invD + dg * dep;
      const cb = surfB * invD + db * dep;
      const [cL, cA, cB] = rgbToLab(cr, cg, cb);
      deltaESum += Math.hypot(srcL[p] - cL, srcA[p] - cA, srcB[p] - cB);

      const localCap = capVal * (0.88 + 0.24 * (1 - ph));
      const fr = toothLoadBuf[p] / localCap;
      fillRatioSum += fr;
      if (fr >= 0.9) cloggedCount++;
    }

    const meanDeltaE = Math.round((deltaESum / an) * 100) / 100;
    const marginalDeltaEGain = Math.round((prevDeltaE - meanDeltaE) * 100) / 100;
    const fidelityPct =
      barePaperDeltaE > 0.5
        ? Math.round(clamp((1 - meanDeltaE / barePaperDeltaE) * 100, 0, 100) * 10) / 10
        : 100;
    const marginalGainPct = Math.round((fidelityPct - prevFidelity) * 10) / 10;
    const meanToothFillPct = Math.round((fillRatioSum / an) * 1000) / 10;
    const cloggedAreaPct = Math.round((cloggedCount / an) * 1000) / 10;
    const avgGripPct = Math.round(clamp(avgGrip, 0, 1) * 1000) / 10;

    points.push({
      layer: layerNum,
      label,
      meanDeltaE,
      marginalDeltaEGain,
      fidelityPct,
      marginalGainPct,
      meanToothFillPct,
      cloggedAreaPct,
      avgGripPct,
    });

    prevDeltaE = meanDeltaE;
    prevFidelity = fidelityPct;
  };

  const makeSnapResolver = (snap: PassCompleteSnapshot) => (p: number): [number, number, number] => {
    const dep = snap.dryDeposit[p];
    if (
      dep > 0.002 &&
      snap.dryStickState &&
      snap.dryStickState[p] === -2 &&
      snap.dryK &&
      snap.dryS &&
      snap.dryErrR &&
      snap.dryErrG &&
      snap.dryErrB
    ) {
      const [mr, mg, mb] = ks8ToSrgbBytes(snap.dryK, p * FAST_BANDS, snap.dryS[p]);
      return [
        clamp(mr + snap.dryErrR[p], 0, 255),
        clamp(mg + snap.dryErrG[p], 0, 255),
        clamp(mb + snap.dryErrB[p], 0, 255),
      ];
    }
    return [snap.dryPigmentR[p], snap.dryPigmentG[p], snap.dryPigmentB[p]];
  };

  if (washLayer === 0) {
    // Pure dry build-up across all layers 1..evalLayers
    runDryStrokeAndSmudgeStage({
      safeW: aw,
      safeH: ah,
      params: analysisParams,
      physMetrics,
      paperHeight,
      stickMatch,
      tensor,
      precomputedRibbonFlow: analysisRibbonFlow,
      tx,
      ty,
      gradMag,
      flowAngle,
      regionSeg: analysisRegionSeg,
      effectiveWaterWash: 0,
      useSubtractive,
      mixBlendStrength,
      layerCount: evalLayers,
      toothCapacity: capacity,
      skipSmudge: true,
      onPassComplete: (snap) => {
        recordLayerPoint(
          snap.layer,
          snap.label,
          snap.avgGrip,
          snap.dryDeposit,
          snap.toothLoad,
          makeSnapResolver(snap)
        );
      },
      minInitialDelayMs: 999999,
      minIntervalMs: 999999,
      maxPreviewDim: 64,
      startTimeMs: 0,
      progressState: { lastEmitMs: 0, hasEmittedProgress: false },
      emitWetPreview: noopPreview,
    });
  } else {
    // Phase A: Lay down base / early-midtone layers 1..washLayer dry
    let washLayerAvgGrip = 1;
    const baseDry = runDryStrokeAndSmudgeStage({
      safeW: aw,
      safeH: ah,
      params: analysisParams,
      physMetrics,
      paperHeight,
      stickMatch,
      tensor,
      precomputedRibbonFlow: analysisRibbonFlow,
      tx,
      ty,
      gradMag,
      flowAngle,
      regionSeg: analysisRegionSeg,
      effectiveWaterWash,
      useSubtractive,
      mixBlendStrength,
      layerCount: evalLayers,
      startPassIdx: 0,
      endPassIdx: washLayer,
      toothCapacity: capacity,
      skipSmudge: true,
      resolveDryRgb: true,
      onPassComplete: (snap) => {
        if (snap.layer < washLayer) {
          recordLayerPoint(
            snap.layer,
            snap.label,
            snap.avgGrip,
            snap.dryDeposit,
            snap.toothLoad,
            makeSnapResolver(snap)
          );
        } else {
          washLayerAvgGrip = snap.avgGrip;
        }
      },
      minInitialDelayMs: 999999,
      minIntervalMs: 999999,
      maxPreviewDim: 64,
      startTimeMs: 0,
      progressState: { lastEmitMs: 0, hasEmittedProgress: false },
      emitWetPreview: noopPreview,
    });

    // Phase B: Dissolve base/early-midtone layers into wet underpainting wash, freeing tooth for upper layers
    const washRes = runUnderpaintingWetWash({
      safeW: aw,
      safeH: ah,
      params: analysisParams,
      physMetrics,
      paperHeight,
      sticks: stickMatch.sticks,
      hasCalibration,
      effectiveWaterWash,
      useSubtractive,
      dryPigmentRgb: baseDry.dryPigmentRgb,
      dryDeposit: baseDry.dryDeposit,
      toothLoad: baseDry.toothLoad,
      impastoHeight: baseDry.impastoHeight,
    });
    wetOverlay = {
      wetPigmentRgb: washRes.wetPigmentRgb,
      wetDeposit: washRes.wetDeposit,
      wetEdgeRing: washRes.wetEdgeRing,
    };

    recordLayerPoint(
      washLayer,
      washLayer === 1 ? 'Base + Wash' : 'Forms + Wash',
      washLayerAvgGrip,
      baseDry.dryDeposit,
      baseDry.toothLoad,
      (p) => {
        const j = p * 3;
        return [baseDry.dryPigmentRgb[j], baseDry.dryPigmentRgb[j + 1], baseDry.dryPigmentRgb[j + 2]];
      }
    );

    // Phase C: Layer crisp dry pastel strokes on top of the dried underpainting wash
    if (washLayer < evalLayers) {
      runDryStrokeAndSmudgeStage({
        safeW: aw,
        safeH: ah,
        params: analysisParams,
        physMetrics,
        paperHeight,
        stickMatch,
        tensor,
        precomputedRibbonFlow: analysisRibbonFlow,
        tx,
        ty,
        gradMag,
        flowAngle,
        regionSeg: analysisRegionSeg,
        effectiveWaterWash,
        useSubtractive,
        mixBlendStrength,
        layerCount: evalLayers,
        startPassIdx: washLayer,
        endPassIdx: evalLayers,
        initialStrokeCount: baseDry.strokeCount,
        initialDry: {
          dryPigmentRgb: baseDry.dryPigmentRgb,
          dryDeposit: baseDry.dryDeposit,
          toothLoad: baseDry.toothLoad,
          impastoHeight: baseDry.impastoHeight,
        },
        toothCapacity: capacity,
        skipSmudge: true,
        onPassComplete: (snap) => {
          recordLayerPoint(
            snap.layer,
            snap.label,
            snap.avgGrip,
            snap.dryDeposit,
            snap.toothLoad,
            makeSnapResolver(snap)
          );
        },
        minInitialDelayMs: 999999,
        minIntervalMs: 999999,
        maxPreviewDim: 64,
        startTimeMs: 0,
        progressState: { lastEmitMs: 0, hasEmittedProgress: false },
        emitWetPreview: noopPreview,
      });
    }
  }

  // Identify the diminishing-returns elbow (where marginal ΔE gain flattens or tooth saturates)
  let bestDeltaE = barePaperDeltaE;
  for (const pt of points) {
    if (pt.meanDeltaE < bestDeltaE) bestDeltaE = pt.meanDeltaE;
  }
  const totalGain = Math.max(0.5, barePaperDeltaE - bestDeltaE);
  const minWorthwhileGain = Math.max(0.45, totalGain * 0.038);
  const maxPhysicalLayer = Math.min(evalLayers, Math.max(2, Math.ceil(capacity.effectiveLayers + 0.5)));

  let recommendedLayers = 1;
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (pt.layer === 1) {
      recommendedLayers = 1;
      continue;
    }
    const worthwhile =
      pt.marginalDeltaEGain >= minWorthwhileGain &&
      pt.cloggedAreaPct <= 42 &&
      pt.layer <= maxPhysicalLayer;
    if (worthwhile) {
      recommendedLayers = pt.layer;
    } else if (pt.layer >= 2) {
      break;
    }
  }

  const recPt = points[recommendedLayers - 1];
  const nextPt = points[recommendedLayers];
  let recommendationReason: string;
  if (recPt && nextPt) {
    if (nextPt.cloggedAreaPct > 42 || nextPt.layer > maxPhysicalLayer) {
      recommendationReason = `Layer ${recommendedLayers} reaches ${recPt.fidelityPct.toFixed(0)}% fidelity on ${capacity.substrateLabel}; Layer ${nextPt.layer} clogs ${nextPt.cloggedAreaPct.toFixed(0)}% of tooth and starts burnishing.`;
    } else if (nextPt.marginalDeltaEGain <= 0.05) {
      recommendationReason = `Layer ${recommendedLayers} peaks at ${recPt.fidelityPct.toFixed(0)}% fidelity; Layer ${nextPt.layer} yields no further gain (${nextPt.marginalDeltaEGain.toFixed(1)} ΔE).`;
    } else {
      recommendationReason = `Layer ${recommendedLayers} captures ${recPt.fidelityPct.toFixed(0)}% fidelity on ${capacity.substrateLabel}; Layer ${nextPt.layer} adds only +${nextPt.marginalDeltaEGain.toFixed(1)} ΔE (${nextPt.meanToothFillPct.toFixed(0)}% tooth fill).`;
    }
  } else if (recPt) {
    recommendationReason = `Layer ${recommendedLayers} reaches ${recPt.fidelityPct.toFixed(0)}% fidelity (${recPt.meanToothFillPct.toFixed(0)}% tooth fill) on ${capacity.substrateLabel}.`;
  } else {
    recommendationReason = `${capacity.substrateLabel} holds ${capacity.sweetSpotRange[0]}–${capacity.sweetSpotRange[1]} layers cleanly.`;
  }

  return {
    capacity,
    points,
    recommendedLayers,
    recommendationReason,
    barePaperDeltaE,
    washAppliedAfterLayer: washLayer > 0 ? washLayer : null,
  };
}

/** Main DSP entry point: synthesize Neocolor II, Soft/Chalk Pastel, or Oil Pastel artwork. */
export function generatePastelChalk(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: PastelChalkParams,
  options?: PastelGenerateOptions
): PastelChalkResult {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const n = safeW * safeH;
  const nowMs = (): number =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  const onProgress = options?.onProgress;
  const minInitialDelayMs = options?.minInitialDelayMs ?? 100;
  const minIntervalMs = options?.minIntervalMs ?? 120;
  const maxPreviewDim = Math.max(64, Math.round(options?.maxPreviewDimension ?? 640));
  const startTimeMs = nowMs();
  const progressState = { lastEmitMs: -Infinity, hasEmittedProgress: false };
  const cache = options?.cache;
  const imageKey = options?.imageKey ?? '';

  const requestedLayers = clamp(
    Math.round(params.layers ?? DEFAULT_PASTEL_PARAMS.layers),
    PASTEL_LAYERS_MIN,
    PASTEL_LAYERS_MAX
  );
  const formMode: PastelFormMode = params.formMode ?? 'classic-scatter';
  const isOil = params.medium === 'oil-pastel';
  const isNeocolor = params.medium === 'neocolor-ii';
  const effectiveWaterWash = isOil ? 0 : clamp(params.waterWash ?? 0, 0, 1);
  const toothCapacity = getPaperToothCapacity(params.paperType, params.medium, effectiveWaterWash);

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
      toothLoad: new Float32Array(0),
      toothCapacity: toothCapacity.effectiveLayers,
      depositMap: new Float32Array(0),
      impastoHeight: new Float32Array(0),
      flowAngle: new Float32Array(0),
      stickMap: new Uint8Array(0),
      sticks: [],
      mixRecipes: [],
      layerAnalysis: {
        capacity: toothCapacity,
        points: [],
        recommendedLayers: clamp(Math.round(toothCapacity.effectiveLayers), 1, PASTEL_LAYERS_MAX),
        recommendationReason: `${toothCapacity.substrateLabel} holds ${toothCapacity.sweetSpotRange[0]}–${toothCapacity.sweetSpotRange[1]} layers cleanly.`,
        barePaperDeltaE: 0,
        washAppliedAfterLayer:
          effectiveWaterWash > 0.01 ? (params.washAfterLayer === 2 ? 2 : 1) : null,
      },
      preflight: {
        medium: params.medium,
        formMode,
        paperType: params.paperType,
        substrateLabel: toothCapacity.substrateLabel,
        physicalWidthMm: Math.round(params.drawingWidthIn * 254) / 10,
        physicalHeightMm: Math.round(params.drawingWidthIn * 254) / 10,
        effectiveStrokeWidthPx: params.strokeWidth,
        effectiveStrokeLengthPx: params.strokeLength,
        stickWidthMm: params.stickTipWidthMm,
        strokeLengthMm: params.strokeLengthMm,
        layers: requestedLayers,
        recommendedLayers: clamp(Math.round(toothCapacity.effectiveLayers), 1, PASTEL_LAYERS_MAX),
        toothCapacityLayers: toothCapacity.effectiveLayers,
        meanToothFillPct: 0,
        cloggedAreaPct: 0,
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
  const pressure = clamp(params.pressure, 0.2, 1.0);
  const toothStrength = clamp(params.toothStrength, 0, 1);
  const useSubtractive = params.subtractiveMixing !== false;
  const allowStickMixes = params.allowStickMixes !== false;
  const mixBlendStrength = clamp(params.mixBlendStrength ?? 0.6, 0, 1);

  // Stage 1: Paper heightmap (cached by substrate geometry & seed)
  const paperKey = `${safeW}x${safeH}|${params.paperType}|${physMetrics.effectivePaperScale.toFixed(4)}|${params.seed}`;
  let paperHeight: Float32Array;
  if (cache && cache.paperKey === paperKey && cache.paperHeight && cache.paperHeight.length === n) {
    paperHeight = cache.paperHeight;
  } else {
    paperHeight = buildPaperHeightmap(
      safeW,
      safeH,
      params.paperType,
      physMetrics.effectivePaperScale,
      params.seed
    );
    if (cache) {
      cache.paperKey = paperKey;
      cache.paperHeight = paperHeight;
    }
  }

  // Stage 2: Stick matching + tunedRgb (waterWash only affects Lab matching when a calibratedPalette is active)
  const hasCalibration = Boolean(params.calibratedPalette && Object.keys(params.calibratedPalette).length > 0);
  const calKey = hasCalibration
    ? Object.keys(params.calibratedPalette!)
        .sort()
        .map((code) => {
          const e = params.calibratedPalette![code];
          return `${code}:${e.dryHex}:${e.wetHex ?? ''}`;
        })
        .join(',')
    : '';
  const disabledKey = (params.disabledStickCodes ?? []).slice().sort().join(',');
  const stickMatchKey = `${imageKey}|${safeW}x${safeH}|${params.stickCount}|${disabledKey}|${params.medium}|${params.vibrancy}|${params.chalkiness}|${hasCalibration ? effectiveWaterWash.toFixed(3) : '0'}|${allowStickMixes ? 1 : 0}|${calKey}`;

  let stickMatch: StickMatchStageResult;
  if (
    cache &&
    imageKey !== '' &&
    cache.stickMatchKey === stickMatchKey &&
    cache.stickMatch &&
    cache.stickMatch.stickMap.length === n
  ) {
    stickMatch = cache.stickMatch;
  } else {
    stickMatch = matchNeocolorStickBox(
      rgba,
      safeW,
      safeH,
      params.stickCount,
      params.disabledStickCodes ?? [],
      params.medium,
      params.vibrancy,
      params.chalkiness,
      effectiveWaterWash,
      params.calibratedPalette,
      allowStickMixes
    );
    if (cache && imageKey !== '') {
      cache.stickMatchKey = stickMatchKey;
      cache.stickMatch = stickMatch;
    }
  }

  const { sticks, stickMap, tunedRgb, mixRecipes } = stickMatch;

  // Stage 3: Structure tensor (depends only on tunedRgb / image + medium + vibrancy + chalkiness)
  const tensorKey = `${imageKey}|${safeW}x${safeH}|${params.medium}|${params.vibrancy}|${params.chalkiness}`;
  let tensor: StructureTensorStageResult;
  if (
    cache &&
    imageKey !== '' &&
    cache.tensorKey === tensorKey &&
    cache.tensor &&
    cache.tensor.gradMag.length === n
  ) {
    tensor = cache.tensor;
  } else {
    tensor = computeStructureTensor(tunedRgb, safeW, safeH);
    if (cache && imageKey !== '') {
      cache.tensorKey = tensorKey;
      cache.tensor = tensor;
    }
  }

  const paperRgb = hexToRgb(params.paperHex);
  const previewStride = Math.max(1, Math.ceil(Math.max(safeW, safeH) / maxPreviewDim));
  const previewW = Math.max(1, Math.ceil(safeW / previewStride));
  const previewH = Math.max(1, Math.ceil(safeH / previewStride));
  const previewRelief = isOil
    ? clamp(params.impastoRelief, 0, 1)
    : isNeocolor
      ? clamp(params.impastoRelief, 0, 1) * 0.55
      : 0;
  const previewUseDirectional = isOil || (isNeocolor && previewRelief > 0.01);
  const previewPaperReliefW = (isOil ? 0.55 : 0.35) * toothStrength;

  const emitProgressPreview = (
    stage: string,
    percent: number,
    dryDeposit: Float32Array,
    impastoHeight: Float32Array,
    opts?: {
      dryPigmentR?: Float32Array;
      dryPigmentG?: Float32Array;
      dryPigmentB?: Float32Array;
      dryK?: Float32Array | null;
      dryS?: Float32Array | null;
      dryErrR?: Float32Array | null;
      dryErrG?: Float32Array | null;
      dryErrB?: Float32Array | null;
      dryStickState?: Int16Array | null;
      dryResolved?: Uint8ClampedArray;
      wet?: {
        wetPigmentRgb: Uint8ClampedArray;
        wetDeposit: Float32Array;
        wetEdgeRing: Float32Array;
      };
    },
    force = false
  ): void => {
    if (!onProgress) return;
    const now = nowMs();
    if (!progressState.hasEmittedProgress) {
      if (!force && now - startTimeMs < minInitialDelayMs) return;
    } else if (!force && now - progressState.lastEmitMs < minIntervalMs) {
      return;
    }

    const out = new Uint8ClampedArray(previewW * previewH * 4);
    const dryResolved = opts?.dryResolved;
    const wetBuf = opts?.wet;
    const dryPigmentR = opts?.dryPigmentR;
    const dryPigmentG = opts?.dryPigmentG;
    const dryPigmentB = opts?.dryPigmentB;
    const dryK = opts?.dryK;
    const dryS = opts?.dryS;
    const dryErrR = opts?.dryErrR;
    const dryErrG = opts?.dryErrG;
    const dryErrB = opts?.dryErrB;
    const dryStickState = opts?.dryStickState;

    for (let py = 0; py < previewH; py++) {
      const sy = Math.min(safeH - 1, py * previewStride);
      const row = sy * safeW;
      const yPrev = Math.max(0, sy - 1) * safeW;
      const yNext = Math.min(safeH - 1, sy + 1) * safeW;
      const outRow = py * previewW;

      for (let px = 0; px < previewW; px++) {
        const sx = Math.min(safeW - 1, px * previewStride);
        const p = row + sx;
        const i = (outRow + px) * 4;
        const ph = paperHeight[p];
        const paperShade = 1 + (ph - 0.5) * (0.08 + toothStrength * 0.24);
        const pr = clamp(paperRgb.r * paperShade, 0, 255);
        const pg = clamp(paperRgb.g * paperShade, 0, 255);
        const pb = clamp(paperRgb.b * paperShade, 0, 255);

        let surfaceR = pr;
        let surfaceG = pg;
        let surfaceB = pb;
        if (wetBuf) {
          const wDepRaw = wetBuf.wetDeposit[p];
          if (wDepRaw > 0.002) {
            const j = p * 3;
            const wDep = clamp(wDepRaw, 0, 0.96);
            const edgeDark = 1 - wetBuf.wetEdgeRing[p] * 0.34;
            const valleyGran = 1 - (1 - ph) * 0.14 * clamp(wDepRaw, 0, 1.2);
            const wr = wetBuf.wetPigmentRgb[j] * edgeDark * valleyGran;
            const wg = wetBuf.wetPigmentRgb[j + 1] * edgeDark * valleyGran;
            const wb = wetBuf.wetPigmentRgb[j + 2] * edgeDark * valleyGran;
            const stainR = pr * (wr / 255) * 0.44 + wr * 0.56;
            const stainG = pg * (wg / 255) * 0.44 + wg * 0.56;
            const stainB = pb * (wb / 255) * 0.44 + wb * 0.56;
            const invW = 1 - wDep;
            surfaceR = pr * invW + stainR * wDep;
            surfaceG = pg * invW + stainG * wDep;
            surfaceB = pb * invW + stainB * wDep;
          }
        }

        const dDep = clamp(dryDeposit[p], 0, 1);
        let dr: number;
        let dg: number;
        let db: number;
        if (dryResolved) {
          const j = p * 3;
          dr = dryResolved[j];
          dg = dryResolved[j + 1];
          db = dryResolved[j + 2];
        } else if (
          dDep > 0.002 &&
          dryStickState &&
          dryStickState[p] === -2 &&
          dryK &&
          dryS &&
          dryErrR &&
          dryErrG &&
          dryErrB
        ) {
          const [mr, mg, mb] = ks8ToSrgbBytes(dryK, p * FAST_BANDS, dryS[p]);
          dr = clamp(mr + dryErrR[p], 0, 255);
          dg = clamp(mg + dryErrG[p], 0, 255);
          db = clamp(mb + dryErrB[p], 0, 255);
        } else if (dryPigmentR && dryPigmentG && dryPigmentB) {
          dr = dryPigmentR[p];
          dg = dryPigmentG[p];
          db = dryPigmentB[p];
        } else {
          dr = pr;
          dg = pg;
          db = pb;
        }

        const invD = 1 - dDep;
        const baseR = surfaceR * invD + dr * dDep;
        const baseG = surfaceG * invD + dg * dDep;
        const baseB = surfaceB * invD + db * dDep;

        if (previewUseDirectional) {
          let shade = (ph - 0.5) * (isOil ? 20 : 14) * toothStrength;
          if (previewRelief > 0.01 || toothStrength > 0.01) {
            const xPrev = Math.max(0, sx - 1);
            const xNext = Math.min(safeW - 1, sx + 1);
            const hL = impastoHeight[row + xPrev] * previewRelief + paperHeight[row + xPrev] * previewPaperReliefW;
            const hR = impastoHeight[row + xNext] * previewRelief + paperHeight[row + xNext] * previewPaperReliefW;
            const hU = impastoHeight[yPrev + sx] * previewRelief + paperHeight[yPrev + sx] * previewPaperReliefW;
            const hD = impastoHeight[yNext + sx] * previewRelief + paperHeight[yNext + sx] * previewPaperReliefW;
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

    progressState.lastEmitMs = nowMs();
    progressState.hasEmittedProgress = true;
    onProgress({
      width: previewW,
      height: previewH,
      rgba: out,
      stage,
      percent: clamp(Math.round(percent), 0, 99),
    });
  };

  const washAfterPref = (params.washAfterLayer === 2 ? 2 : 1) as 1 | 2;
  const washLayer = effectiveWaterWash > 0.01 ? Math.min(washAfterPref, requestedLayers) : 0;

  // Stage 4 & 5: Physical layering order:
  //   - Dry only (`washLayer === 0`): Layers 1..requestedLayers dry + smudge
  //   - With wet underpainting (`washLayer > 0`):
  //       Phase A: Base / early-midtone dry laydown (Layers 1..washLayer)
  //       Phase B: Wet underpainting wash dissolves Phase A into valleys & frees surface tooth
  //       Phase C: Crisp upper dry pastel layers (Layers washLayer+1..requestedLayers) + dry smudge on top
  const stickAnglesKey = params.stickAngles
    ? Object.keys(params.stickAngles)
        .sort()
        .map((c) => `${c}:${params.stickAngles![c]}`)
        .join(',')
    : '';
  const effEdgeLock = clamp(params.edgeLockStrength ?? DEFAULT_PASTEL_PARAMS.edgeLockStrength ?? 0.72, 0, 1);
  const effRibbonCurv = clamp(params.ribbonCurvature ?? DEFAULT_PASTEL_PARAMS.ribbonCurvature ?? 0.72, 0, 1);
  const effRegionScale = clamp(params.regionScale ?? DEFAULT_PASTEL_PARAMS.regionScale ?? 1.0, 0.25, 2.5);
  const effFacetSpread = clamp(params.facetAngleSpreadDeg ?? DEFAULT_PASTEL_PARAMS.facetAngleSpreadDeg ?? 45, 0, 90);
  const effErrorFocus = clamp(params.errorFocus ?? DEFAULT_PASTEL_PARAMS.errorFocus ?? 0.68, 0, 1);
  const effContourStrength = clamp(params.contourLineStrength ?? DEFAULT_PASTEL_PARAMS.contourLineStrength ?? 0.72, 0, 1);
  const effContourWidth = clamp(params.contourLineWidth ?? DEFAULT_PASTEL_PARAMS.contourLineWidth ?? 0.75, 0.4, 1.6);
  const effPlanarOutline = clamp(params.planarOutlineStrength ?? DEFAULT_PASTEL_PARAMS.planarOutlineStrength ?? 0, 0, 1);
  const effFormSimp = clamp(params.formSimplification ?? DEFAULT_PASTEL_PARAMS.formSimplification ?? 0.55, 0, 1);
  const effMarkVar = clamp(params.markVariation ?? DEFAULT_PASTEL_PARAMS.markVariation ?? 0.35, 0, 1);

  const formKey =
    formMode === 'classic-scatter'
      ? 'classic'
      : formMode === 'curved-ribbons'
        ? `ribbons:${effRibbonCurv.toFixed(3)}:${effEdgeLock.toFixed(3)}:${effFormSimp.toFixed(3)}`
        : formMode === 'planar-regions'
          ? `planar:${effRegionScale.toFixed(3)}:${effEdgeLock.toFixed(3)}:${effFacetSpread.toFixed(1)}:${effPlanarOutline.toFixed(3)}:${effFormSimp.toFixed(3)}`
          : formMode === 'edge-locked'
            ? `edgelock:${effEdgeLock.toFixed(3)}:${effFormSimp.toFixed(3)}`
            : formMode === 'sculpted-facets'
              ? `facets:${effRegionScale.toFixed(3)}:${effEdgeLock.toFixed(3)}:${effFacetSpread.toFixed(1)}:${effFormSimp.toFixed(3)}`
              : formMode === 'error-guided'
                ? `error:${effErrorFocus.toFixed(3)}:${effEdgeLock.toFixed(3)}:${effFormSimp.toFixed(3)}`
                : `linemass:${effContourStrength.toFixed(3)}:${effContourWidth.toFixed(3)}:${effEdgeLock.toFixed(3)}:${effFormSimp.toFixed(3)}`;

  const commonDryKey = [
    paperKey,
    stickMatchKey,
    physMetrics.effectiveStrokeWidthPx.toFixed(3),
    physMetrics.effectiveStrokeLengthPx.toFixed(3),
    pressure.toFixed(3),
    toothCapacity.effectiveLayers.toFixed(2),
    toothStrength.toFixed(3),
    params.contourFollow.toFixed(3),
    params.strokeAngleDeg,
    params.colorAngleSpreadDeg ?? 0,
    stickAnglesKey,
    params.trueStickColor ? 1 : 0,
    useSubtractive ? 1 : 0,
    mixBlendStrength.toFixed(3),
    formKey,
    effMarkVar.toFixed(3),
  ].join('|');

  const ensureRegionSeg = (
    txBuf: Float32Array,
    tyBuf: Float32Array,
    gradBuf: Float32Array
  ): FormRegionSegmentation | undefined => {
    if (formMode !== 'planar-regions' && formMode !== 'sculpted-facets') {
      if (cache) {
        cache.regionKey = undefined;
        cache.regionSeg = undefined;
      }
      return undefined;
    }
    const regionKey = [
      stickMatchKey,
      tensorKey,
      formMode,
      effRegionScale.toFixed(3),
      effEdgeLock.toFixed(3),
      effFacetSpread.toFixed(1),
      effFormSimp.toFixed(3),
      physMetrics.effectiveStrokeWidthPx.toFixed(2),
      params.contourFollow.toFixed(3),
      params.strokeAngleDeg,
      params.seed,
    ].join('|');
    if (
      cache &&
      imageKey !== '' &&
      cache.regionKey === regionKey &&
      cache.regionSeg &&
      cache.regionSeg.regionId.length === n
    ) {
      return cache.regionSeg;
    }
    const seg = buildFormRegionSegmentation(
      tunedRgb,
      stickMap,
      sticks.length,
      gradBuf,
      txBuf,
      tyBuf,
      safeW,
      safeH,
      formMode,
      effRegionScale,
      effEdgeLock,
      effFacetSpread,
      params.seed,
      physMetrics.effectiveStrokeWidthPx,
      effFormSimp
    );
    if (cache && imageKey !== '') {
      cache.regionKey = regionKey;
      cache.regionSeg = seg;
    }
    return seg;
  };

  const ensureRibbonFlow = (): { tx: Float32Array; ty: Float32Array } | undefined => {
    if (formMode !== 'curved-ribbons') {
      if (cache) {
        cache.ribbonFlowKey = undefined;
        cache.ribbonFlowTx = undefined;
        cache.ribbonFlowTy = undefined;
      }
      return undefined;
    }
    const ribbonFlowKey = [
      tensorKey,
      params.strokeAngleDeg,
      params.contourFollow.toFixed(3),
      effRibbonCurv.toFixed(3),
      params.seed,
    ].join('|');
    if (
      cache &&
      imageKey !== '' &&
      cache.ribbonFlowKey === ribbonFlowKey &&
      cache.ribbonFlowTx &&
      cache.ribbonFlowTy &&
      cache.ribbonFlowTx.length === n
    ) {
      return { tx: cache.ribbonFlowTx, ty: cache.ribbonFlowTy };
    }
    const rf = computeCurvedRibbonFlow(
      tensor,
      safeW,
      safeH,
      params.strokeAngleDeg,
      params.contourFollow,
      effRibbonCurv,
      params.seed
    );
    if (cache && imageKey !== '') {
      cache.ribbonFlowKey = ribbonFlowKey;
      cache.ribbonFlowTx = rf.tx;
      cache.ribbonFlowTy = rf.ty;
    }
    return rf;
  };

  const previewOnly = Boolean(options?.previewOnly);
  const skipLayerAnalysis = Boolean(options?.skipLayerAnalysis || previewOnly);

  // Cached per-image diminishing-returns curve across layers 1..max(8, requestedLayers).
  // Keyed without `requestedLayers` (up to 8) so dragging the Layers slider reuses the exact curve.
  const evalCurveLayers = Math.max(8, requestedLayers);
  const layerAnalysisKey = [
    commonDryKey,
    params.paperHex.toLowerCase(),
    effectiveWaterWash.toFixed(3),
    (params.waterLoad ?? 0.55).toFixed(3),
    washAfterPref,
    evalCurveLayers,
  ].join('|');

  let layerAnalysis: LayerDiminishingReturnsAnalysis;
  if (skipLayerAnalysis) {
    layerAnalysis =
      cache && imageKey !== '' && cache.layerAnalysisKey === layerAnalysisKey && cache.layerAnalysis
        ? cache.layerAnalysis
        : {
            capacity: toothCapacity,
            points: [],
            recommendedLayers: clamp(Math.round(toothCapacity.effectiveLayers), 1, evalCurveLayers),
            recommendationReason: `${toothCapacity.substrateLabel} holds ${toothCapacity.sweetSpotRange[0]}–${toothCapacity.sweetSpotRange[1]} layers cleanly.`,
            barePaperDeltaE: 0,
            washAppliedAfterLayer: washLayer > 0 ? washLayer : null,
          };
  } else if (
    cache &&
    imageKey !== '' &&
    cache.layerAnalysisKey === layerAnalysisKey &&
    cache.layerAnalysis
  ) {
    layerAnalysis = cache.layerAnalysis;
  } else {
    layerAnalysis = computeLayerDiminishingReturns(
      rgba,
      safeW,
      safeH,
      params,
      evalCurveLayers
    );
    if (cache && imageKey !== '') {
      cache.layerAnalysisKey = layerAnalysisKey;
      cache.layerAnalysis = layerAnalysis;
    }
  }

  let dryPigmentRgb: Uint8ClampedArray;
  let dryDeposit: Float32Array;
  let toothLoad: Float32Array;
  let impastoHeight: Float32Array;
  let effectiveFlowAngle: Float32Array;
  let strokeCount: number;
  let wetPigmentRgb: Uint8ClampedArray;
  let wetDeposit: Float32Array;
  let waterMap: Float32Array;
  let wetEdgeRing: Float32Array;

  if (washLayer === 0) {
    // Evict inactive wet-underpainting cache branch so worker heap never hoards stale 4K buffers
    if (cache) {
      cache.baseDryKey = undefined;
      cache.baseDryStage = undefined;
      cache.underpaintingWashKey = undefined;
      cache.underpaintingWashStage = undefined;
    }
    // Pure dry layering path (cached across finish-only tweaks)
    const dryStageKey = `${commonDryKey}|${requestedLayers}|${params.smudgeAmount.toFixed(3)}`;
    if (
      cache &&
      imageKey !== '' &&
      cache.dryStageKey === dryStageKey &&
      cache.dryStage &&
      cache.dryStage.dryDeposit.length === n
    ) {
      dryPigmentRgb = new Uint8ClampedArray(cache.dryStage.dryPigmentRgb);
      dryDeposit = new Float32Array(cache.dryStage.dryDeposit);
      toothLoad = new Float32Array(cache.dryStage.toothLoad);
      impastoHeight = new Float32Array(cache.dryStage.impastoHeight);
      effectiveFlowAngle = new Float32Array(cache.dryStage.flowAngle);
      strokeCount = cache.dryStage.strokeCount;
    } else {
      const { tx, ty, gradMag, flowAngle } = resolveStrokeFlowField(
        tensor,
        n,
        params.contourFollow,
        params.strokeAngleDeg
      );
      const regionSeg = ensureRegionSeg(tx, ty, gradMag);
      const precomputedRibbonFlow = ensureRibbonFlow();
      const dryRes = runDryStrokeAndSmudgeStage({
        safeW,
        safeH,
        params,
        physMetrics,
        paperHeight,
        stickMatch,
        tensor,
        precomputedRibbonFlow,
        tx,
        ty,
        gradMag,
        flowAngle,
        regionSeg,
        effectiveWaterWash: 0,
        useSubtractive,
        mixBlendStrength,
        layerCount: requestedLayers,
        progressStartPct: 12,
        progressEndPct: 86,
        toothCapacity,
        onProgress,
        minInitialDelayMs,
        minIntervalMs,
        maxPreviewDim,
        startTimeMs,
        progressState,
        emitWetPreview: emitProgressPreview,
      });
      dryPigmentRgb = dryRes.dryPigmentRgb;
      dryDeposit = dryRes.dryDeposit;
      toothLoad = dryRes.toothLoad;
      impastoHeight = dryRes.impastoHeight;
      effectiveFlowAngle = dryRes.flowAngle;
      strokeCount = dryRes.strokeCount;

      if (cache && imageKey !== '') {
        cache.dryStageKey = dryStageKey;
        cache.dryStage = {
          dryPigmentRgb: new Uint8ClampedArray(dryPigmentRgb),
          dryDeposit: new Float32Array(dryDeposit),
          toothLoad: new Float32Array(toothLoad),
          impastoHeight: new Float32Array(impastoHeight),
          flowAngle: new Float32Array(effectiveFlowAngle),
          strokeCount,
        };
      }
    }

    wetPigmentRgb = new Uint8ClampedArray(previewOnly ? 0 : n * 3);
    wetDeposit = new Float32Array(previewOnly ? 0 : n);
    waterMap = new Float32Array(previewOnly ? 0 : n);
    wetEdgeRing = new Float32Array(previewOnly ? 0 : n);
  } else {
    // Evict inactive pure-dry cache branch
    if (cache) {
      cache.dryStageKey = undefined;
      cache.dryStage = undefined;
    }
    // Underpainting Wash path: Phase A (Base/Early-Midtone Dry) -> Phase B (Wet Wash) -> Phase C (Upper Dry Layers + Smudge)
    let flowField: {
      tx: Float32Array;
      ty: Float32Array;
      gradMag: Float32Array;
      flowAngle: Float32Array;
    } | null = null;
    const ensureFlowField = () => {
      if (!flowField) {
        flowField = resolveStrokeFlowField(
          tensor,
          n,
          params.contourFollow,
          params.strokeAngleDeg
        );
      }
      return flowField;
    };

    const baseDryKey = `${commonDryKey}|base:${washLayer}`;
    const underpaintingWashKey = `${baseDryKey}|wash:${effectiveWaterWash.toFixed(3)}|load:${(params.waterLoad ?? 0.55).toFixed(3)}`;

    if (
      cache &&
      imageKey !== '' &&
      cache.underpaintingWashKey === underpaintingWashKey &&
      cache.underpaintingWashStage &&
      cache.underpaintingWashStage.dryDeposit.length === n
    ) {
      const snap = cache.underpaintingWashStage;
      dryPigmentRgb = new Uint8ClampedArray(snap.dryPigmentRgb);
      dryDeposit = new Float32Array(snap.dryDeposit);
      toothLoad = new Float32Array(snap.toothLoad);
      impastoHeight = new Float32Array(snap.impastoHeight);
      effectiveFlowAngle = new Float32Array(snap.flowAngle);
      strokeCount = snap.strokeCount;
      wetPigmentRgb = new Uint8ClampedArray(snap.wetPigmentRgb);
      wetDeposit = new Float32Array(snap.wetDeposit);
      waterMap = new Float32Array(snap.waterMap);
      wetEdgeRing = new Float32Array(snap.wetEdgeRing);
    } else {
      // Phase A: Base / Early-Midtone dry strokes (Layers 1..washLayer), no smudge yet
      if (
        cache &&
        imageKey !== '' &&
        cache.baseDryKey === baseDryKey &&
        cache.baseDryStage &&
        cache.baseDryStage.dryDeposit.length === n
      ) {
        dryPigmentRgb = new Uint8ClampedArray(cache.baseDryStage.dryPigmentRgb);
        dryDeposit = new Float32Array(cache.baseDryStage.dryDeposit);
        toothLoad = new Float32Array(cache.baseDryStage.toothLoad);
        impastoHeight = new Float32Array(cache.baseDryStage.impastoHeight);
        effectiveFlowAngle = new Float32Array(cache.baseDryStage.flowAngle);
        strokeCount = cache.baseDryStage.strokeCount;
      } else {
        const ff = ensureFlowField();
        const regionSeg = ensureRegionSeg(ff.tx, ff.ty, ff.gradMag);
        const precomputedRibbonFlow = ensureRibbonFlow();
        const phaseAEndPct = washLayer < requestedLayers ? 34 : 74;
        const baseRes = runDryStrokeAndSmudgeStage({
          safeW,
          safeH,
          params,
          physMetrics,
          paperHeight,
          stickMatch,
          tensor,
          precomputedRibbonFlow,
          tx: ff.tx,
          ty: ff.ty,
          gradMag: ff.gradMag,
          flowAngle: ff.flowAngle,
          regionSeg,
          effectiveWaterWash,
          useSubtractive,
          mixBlendStrength,
          layerCount: requestedLayers,
          startPassIdx: 0,
          endPassIdx: washLayer,
          progressStartPct: 12,
          progressEndPct: phaseAEndPct,
          toothCapacity,
          skipSmudge: true,
          resolveDryRgb: true,
          onProgress,
          minInitialDelayMs,
          minIntervalMs,
          maxPreviewDim,
          startTimeMs,
          progressState,
          emitWetPreview: emitProgressPreview,
        });
        dryPigmentRgb = baseRes.dryPigmentRgb;
        dryDeposit = baseRes.dryDeposit;
        toothLoad = baseRes.toothLoad;
        impastoHeight = baseRes.impastoHeight;
        effectiveFlowAngle = baseRes.flowAngle;
        strokeCount = baseRes.strokeCount;

        if (cache && imageKey !== '') {
          cache.baseDryKey = baseDryKey;
          cache.baseDryStage = {
            dryPigmentRgb: new Uint8ClampedArray(dryPigmentRgb),
            dryDeposit: new Float32Array(dryDeposit),
            toothLoad: new Float32Array(toothLoad),
            impastoHeight: new Float32Array(impastoHeight),
            flowAngle: new Float32Array(effectiveFlowAngle),
            strokeCount,
          };
        }
      }

      // Phase B: Wet underpainting wash dissolves Phase A into valleys & frees surface tooth
      const washDissolvePct = washLayer < requestedLayers ? 40 : 84;
      const washFlowPct = washLayer < requestedLayers ? 46 : 94;
      const washRes = runUnderpaintingWetWash({
        safeW,
        safeH,
        params,
        physMetrics,
        paperHeight,
        sticks,
        hasCalibration,
        effectiveWaterWash,
        useSubtractive,
        dryPigmentRgb,
        dryDeposit,
        toothLoad,
        impastoHeight,
        onDissolved: (wet) => {
          emitProgressPreview(
            washLayer === 1 ? 'Dissolving base wash…' : 'Dissolving early-midtone wash…',
            washDissolvePct,
            dryDeposit,
            impastoHeight,
            { dryResolved: dryPigmentRgb, wet }
          );
        },
        onFlowed: (wet) => {
          emitProgressPreview('Flowing underpainting wash…', washFlowPct, dryDeposit, impastoHeight, {
            dryResolved: dryPigmentRgb,
            wet,
          });
        },
      });
      wetPigmentRgb = washRes.wetPigmentRgb;
      wetDeposit = washRes.wetDeposit;
      waterMap = washRes.waterMap;
      wetEdgeRing = washRes.wetEdgeRing;

      if (cache && imageKey !== '') {
        cache.underpaintingWashKey = underpaintingWashKey;
        cache.underpaintingWashStage = {
          dryPigmentRgb: new Uint8ClampedArray(dryPigmentRgb),
          dryDeposit: new Float32Array(dryDeposit),
          toothLoad: new Float32Array(toothLoad),
          impastoHeight: new Float32Array(impastoHeight),
          flowAngle: new Float32Array(effectiveFlowAngle),
          strokeCount,
          wetPigmentRgb: new Uint8ClampedArray(wetPigmentRgb),
          wetDeposit: new Float32Array(wetDeposit),
          waterMap: new Float32Array(waterMap),
          wetEdgeRing: new Float32Array(wetEdgeRing),
        };
      }
    }

    // Phase C: Lay crisp upper dry pastel strokes (Layers washLayer+1..requestedLayers) + smudge ON TOP of dried wash
    if (washLayer < requestedLayers) {
      const ff = ensureFlowField();
      const regionSeg = ensureRegionSeg(ff.tx, ff.ty, ff.gradMag);
      const precomputedRibbonFlow = ensureRibbonFlow();
      const upperRes = runDryStrokeAndSmudgeStage({
        safeW,
        safeH,
        params,
        physMetrics,
        paperHeight,
        stickMatch,
        tensor,
        precomputedRibbonFlow,
        tx: ff.tx,
        ty: ff.ty,
        gradMag: ff.gradMag,
        flowAngle: ff.flowAngle,
        regionSeg,
        effectiveWaterWash,
        useSubtractive,
        mixBlendStrength,
        layerCount: requestedLayers,
        startPassIdx: washLayer,
        endPassIdx: requestedLayers,
        initialStrokeCount: strokeCount,
        initialDry: {
          dryPigmentRgb,
          dryDeposit,
          toothLoad,
          impastoHeight,
        },
        wetPreviewOverlay: {
          wetPigmentRgb,
          wetDeposit,
          wetEdgeRing,
        },
        progressStartPct: 48,
        progressEndPct: 88,
        toothCapacity,
        onProgress,
        minInitialDelayMs,
        minIntervalMs,
        maxPreviewDim,
        startTimeMs,
        progressState,
        emitWetPreview: emitProgressPreview,
      });
      dryPigmentRgb = upperRes.dryPigmentRgb;
      dryDeposit = upperRes.dryDeposit;
      toothLoad = upperRes.toothLoad;
      impastoHeight = upperRes.impastoHeight;
      effectiveFlowAngle = upperRes.flowAngle;
      strokeCount = upperRes.strokeCount;
    }
  }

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
    wetDeposit.length === n
      ? {
          wetPigmentRgb,
          wetDeposit,
          wetEdgeRing,
        }
      : undefined
  );

  const effToothCap = Math.max(1.5, toothCapacity.effectiveLayers);
  const physicalWidthMm = Math.round(Math.max(20, params.drawingWidthIn * 25.4) * 10) / 10;
  const physicalHeightMm = Math.round(physicalWidthMm * (safeH / safeW) * 10) / 10;

  // Fast interactive proxy path: skip combined buffer sync, preflight scan, and cache copies
  if (previewOnly) {
    return {
      width: safeW,
      height: safeH,
      medium: params.medium,
      compositeRgba: outRgba,
      pigmentRgb: new Uint8ClampedArray(0),
      dryPigmentRgb: new Uint8ClampedArray(0),
      dryDeposit: new Float32Array(0),
      wetPigmentRgb: new Uint8ClampedArray(0),
      wetDeposit: new Float32Array(0),
      waterMap: new Float32Array(0),
      wetEdgeRing: new Float32Array(0),
      paperHeight: new Float32Array(0),
      toothLoad: new Float32Array(0),
      toothCapacity: effToothCap,
      depositMap: new Float32Array(0),
      impastoHeight: new Float32Array(0),
      flowAngle: new Float32Array(0),
      stickMap: new Uint8Array(0),
      sticks,
      mixRecipes,
      layerAnalysis,
      compositedWith: {
        paperHex: params.paperHex,
        toothStrength,
        impastoRelief: params.impastoRelief,
      },
      preflight: {
        medium: params.medium,
        formMode,
        paperType: params.paperType,
        substrateLabel: toothCapacity.substrateLabel,
        physicalWidthMm,
        physicalHeightMm,
        effectiveStrokeWidthPx: Math.round(physMetrics.effectiveStrokeWidthPx * 10) / 10,
        effectiveStrokeLengthPx: Math.round(physMetrics.effectiveStrokeLengthPx * 10) / 10,
        stickWidthMm: physMetrics.stickWidthMm,
        strokeLengthMm: physMetrics.strokeLengthMm,
        layers: requestedLayers,
        recommendedLayers: layerAnalysis.recommendedLayers,
        toothCapacityLayers: toothCapacity.effectiveLayers,
        meanToothFillPct: 0,
        cloggedAreaPct: 0,
        pigmentCoveragePct: 0,
        wetWashCoveragePct: 0,
        paperShowThroughPct: 0,
        strokeCount,
        stickCount: sticks.length,
        fugitiveStickCount: 0,
        status: 'safe',
        warnings: [],
      },
    };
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

  // Compute pigment coverage, wet wash coverage, paper show-through & tooth saturation metrics
  let sumDeposit = 0;
  let barePaperPixels = 0;
  let wetPixels = 0;
  let sumToothFillRatio = 0;
  let cloggedPixels = 0;
  for (let p = 0; p < n; p++) {
    sumDeposit += depositMap[p];
    if (depositMap[p] < 0.35) barePaperPixels++;
    if (wetDeposit[p] > 0.08) wetPixels++;
    const localCap = effToothCap * (0.88 + 0.24 * (1 - paperHeight[p]));
    const fr = toothLoad[p] / localCap;
    sumToothFillRatio += fr;
    if (fr >= 0.9) cloggedPixels++;
  }
  const pigmentCoveragePct = Math.round((sumDeposit / n) * 1000) / 10;
  const wetWashCoveragePct = Math.round((wetPixels / n) * 1000) / 10;
  const paperShowThroughPct = Math.round((barePaperPixels / n) * 1000) / 10;
  const meanToothFillPct = Math.round((sumToothFillRatio / n) * 1000) / 10;
  const cloggedAreaPct = Math.round((cloggedPixels / n) * 1000) / 10;

  const fugitiveSticks = sticks.filter((s) => s.lightfastness === 1);
  const warnings: string[] = [];
  let status: PastelPreflight['status'] = 'safe';
  if (
    requestedLayers > Math.ceil(toothCapacity.effectiveLayers) ||
    cloggedAreaPct >= 30
  ) {
    warnings.push(
      `${requestedLayers} layers saturates ${cloggedAreaPct.toFixed(0)}% of ${toothCapacity.substrateLabel} tooth (capacity ~${toothCapacity.sweetSpotRange[0]}–${toothCapacity.sweetSpotRange[1]} layers) — stop around Layer ${layerAnalysis.recommendedLayers}, lighten early pressure, or wash layer 1 wet to preserve bite.`
    );
    status = 'caution';
  }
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
      'Thin laid Ingres paper buckles under wet Neocolor II washes — switch to 300gsm Cold-Press Rag or UArt 400 Sanded board for wet brushing.'
    );
    status = 'caution';
  }
  if (fugitiveSticks.length > 0) {
    warnings.push(
      `${fugitiveSticks.length} ★ (Good / lower lightfastness) stick${fugitiveSticks.length === 1 ? '' : 's'} used (${fugitiveSticks.slice(0, 3).map((s) => `${s.code} ${s.name}`).join(', ')}${fugitiveSticks.length > 3 ? '…' : ''}) — use the Archival filter if framing in bright light.`
    );
    status = 'caution';
  }

  // When a persistent worker cache is active, return owned copies of cached buffers so Transferable postMessage never detaches cache entries
  const outPaperHeight = cache ? new Float32Array(paperHeight) : paperHeight;
  const outStickMap = cache ? new Uint8Array(stickMap) : stickMap;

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
    paperHeight: outPaperHeight,
    toothLoad,
    toothCapacity: effToothCap,
    depositMap,
    impastoHeight,
    flowAngle: effectiveFlowAngle,
    stickMap: outStickMap,
    sticks,
    mixRecipes,
    layerAnalysis,
    compositedWith: {
      paperHex: params.paperHex,
      toothStrength,
      impastoRelief: params.impastoRelief,
    },
    preflight: {
      medium: params.medium,
      formMode,
      paperType: params.paperType,
      substrateLabel: toothCapacity.substrateLabel,
      physicalWidthMm,
      physicalHeightMm,
      effectiveStrokeWidthPx: Math.round(physMetrics.effectiveStrokeWidthPx * 10) / 10,
      effectiveStrokeLengthPx: Math.round(physMetrics.effectiveStrokeLengthPx * 10) / 10,
      stickWidthMm: physMetrics.stickWidthMm,
      strokeLengthMm: physMetrics.strokeLengthMm,
      layers: requestedLayers,
      recommendedLayers: layerAnalysis.recommendedLayers,
      toothCapacityLayers: toothCapacity.effectiveLayers,
      meanToothFillPct,
      cloggedAreaPct,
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
