/**
 * Watercolor Studio — Lightweight Types, Presets, View Compositor & Crash-Course Notes
 *
 * Main-thread-safe module (zero DOM dependencies, zero heavy DSP engine).
 * Encodes all foundational concepts from `docs/Watercolor Crash Course.md`:
 *   - Paper finish (Cold Press / Hot Press / Rough) & Fiber (100% Cotton vs Cellulose)
 *   - Kitchen Consistency scale (Tea -> Coffee -> Milk -> Cream -> Butter)
 *   - Paper Wetness states (Glossy / Satin / Damp danger zone / Dry)
 *   - All 5 Underpainting types (Value, Temperature, Toned Ground, Complementary, Shadows First)
 *   - Wet-to-Dry drying shift preview & 3-Value Thumbnail view
 *   - Common Problems preflight & 7-step studio workflow notes
 */
import { hexToRgb, rgbToLab } from './colorMath';
import {
  getPaletteForMode,
  type PigmentStainingClass,
  type PigmentTransparency,
  type WatercolorLightfastness,
  type WatercolorPaletteMode,
  type WatercolorPigmentDef,
} from './watercolorCatalog';

/** Scanned/measured calibration override for a single watercolor pigment on user's paper. */
export interface CalibratedWatercolorSwatch {
  id: string;
  masstoneHex: string;
  masstoneRgb: readonly [number, number, number];
  undertoneHex: string;
  undertoneRgb: readonly [number, number, number];
  /** Measured fiber staining (0 = lifts completely clean, 1 = stains heavily) from the Lifted test stripe. */
  measuredStaining?: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export type WatercolorPaperFinish = 'cold-press' | 'hot-press' | 'rough';
export type WatercolorPaperFiber = 'cotton-100' | 'cellulose';

export type PaintConsistency = 'tea' | 'coffee' | 'milk' | 'cream' | 'butter';
export type PaperWetnessState = 'glossy' | 'satin' | 'damp' | 'dry';

export type WatercolorUnderpaintingType =
  | 'none'
  | 'value-monochrome'
  | 'temperature'
  | 'toned-ground'
  | 'complementary'
  | 'shadows-first';

export type WatercolorBrushProfile = 'round-12' | 'flat-mop' | 'rigger' | 'dry-brush';

export type WatercolorStyleMode =
  | 'layered-glaze'
  | 'loose-alla-prima'
  | 'line-and-wash'
  | 'botanical-crisp';

export type WatercolorWashGeometry = 'organic' | 'faceted' | 'hexagonal';

export type WatercolorWashColorSampling = 'dominant' | 'average';

export interface WatercolorWashGeometryOption {
  id: WatercolorWashGeometry;
  label: string;
  description: string;
}

export const WATERCOLOR_WASH_GEOMETRY_OPTIONS: ReadonlyArray<WatercolorWashGeometryOption> = [
  {
    id: 'organic',
    label: 'Organic',
    description: 'Merged freeform tonal wash shapes with natural mop edges.',
  },
  {
    id: 'faceted',
    label: 'Faceted',
    description: 'Crystalline Voronoi wash polygons with watercolor drying rims.',
  },
  {
    id: 'hexagonal',
    label: 'Hexagonal',
    description: 'Honeycomb hexagonal wash cells with pigment pooling along each hex rim.',
  },
];

export interface WatercolorWashColorSamplingOption {
  id: WatercolorWashColorSampling;
  label: string;
  description: string;
}

export const WATERCOLOR_WASH_COLOR_SAMPLING_OPTIONS: ReadonlyArray<WatercolorWashColorSamplingOption> = [
  {
    id: 'dominant',
    label: 'Dominant Hue',
    description: 'Each cell snaps to its majority pigment so edges stay crisp without muddy cross-edge hues.',
  },
  {
    id: 'average',
    label: 'Cross-Edge Avg',
    description: 'Averages RGB across each cell boundary for softer, optical mosaic blending.',
  },
];

export interface WatercolorStyleOption {
  id: WatercolorStyleMode;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
}

export const WATERCOLOR_STYLE_OPTIONS: ReadonlyArray<WatercolorStyleOption> = [
  {
    id: 'layered-glaze',
    label: 'Layered Glaze Shapes',
    shortLabel: 'Glaze Shapes',
    badge: 'Classic',
    description:
      'Organic segmented wash shapes painted light-to-dark with clean overlapping transparent glazes and coffee-ring edges.',
  },
  {
    id: 'loose-alla-prima',
    label: 'Loose Alla Prima',
    shortLabel: 'Alla Prima',
    badge: 'Expressive',
    description:
      'Bold wet-on-wet mop sweeps, generous shape overlap, active color charging, and soft atmospheric edges.',
  },
  {
    id: 'line-and-wash',
    label: 'Line & Wash (Ink + Watercolor)',
    shortLabel: 'Line & Wash',
    badge: 'Urban Sketch',
    description:
      'Waterproof fountain-pen contour and crease ink lines paired with loose, slightly offset transparent watercolor washes.',
  },
  {
    id: 'botanical-crisp',
    label: 'Botanical Crisp',
    shortLabel: 'Botanical',
    badge: 'Precision',
    description:
      'Tight wet-on-dry shape locking, smooth wet transitions, delicate highlights, and crisp focal contrast.',
  },
];

export type WatercolorViewMode =
  | 'composite'
  | 'wet-preview'
  | 'three-value'
  | 'masking-whites'
  | 'underpainting'
  | 'wash-shapes'
  | 'paper-wetness'
  | 'granulation-stain'
  | 'glaze-count'
  | 'pigment-map';

export interface PaintConsistencySpec {
  id: PaintConsistency;
  label: string;
  waterPct: number;
  opticalDensity: number;
  masstoneBias: number;
  useCase: string;
}

export const PAINT_CONSISTENCY_SPECS: ReadonlyArray<PaintConsistencySpec> = [
  {
    id: 'tea',
    label: 'Tea',
    waterPct: 90,
    opticalDensity: 0.24,
    masstoneBias: 0.08,
    useCase: 'Very pale washes, skies, and first toned grounds.',
  },
  {
    id: 'coffee',
    label: 'Coffee',
    waterPct: 75,
    opticalDensity: 0.42,
    masstoneBias: 0.24,
    useCase: 'Light-medium washes and glowing luminous glazes.',
  },
  {
    id: 'milk',
    label: 'Milk',
    waterPct: 55,
    opticalDensity: 0.64,
    masstoneBias: 0.48,
    useCase: 'Medium-strength color for shaping major forms and midtones.',
  },
  {
    id: 'cream',
    label: 'Cream',
    waterPct: 35,
    opticalDensity: 0.86,
    masstoneBias: 0.76,
    useCase: 'Strong, saturated mixes for core shadows and focal color.',
  },
  {
    id: 'butter',
    label: 'Butter',
    waterPct: 15,
    opticalDensity: 1.15,
    masstoneBias: 0.96,
    useCase: 'Nearly straight from the tube for darkest accents and dry-brush texture.',
  },
];

export function getConsistencySpec(c: PaintConsistency): PaintConsistencySpec {
  return PAINT_CONSISTENCY_SPECS.find((s) => s.id === c) ?? PAINT_CONSISTENCY_SPECS[2];
}

export interface PaperWetnessSpec {
  id: PaperWetnessState;
  label: string;
  badge: string;
  spreadFactor: number;
  bloomRisk: number;
  edgeCrispness: number;
  description: string;
}

export const PAPER_WETNESS_SPECS: ReadonlyArray<PaperWetnessSpec> = [
  {
    id: 'glossy',
    label: 'Glossy',
    badge: 'Wet',
    spreadFactor: 1.0,
    bloomRisk: 0.22,
    edgeCrispness: 0.14,
    description: 'Visible wet sheen. Paint spreads far and soft for skies and atmosphere.',
  },
  {
    id: 'satin',
    label: 'Satin',
    badge: 'Ideal Soft',
    spreadFactor: 0.56,
    bloomRisk: 0.34,
    edgeCrispness: 0.42,
    description: 'Shine fading. Paint spreads gently and holds loose shapes—ideal for clouds and soft shadows.',
  },
  {
    id: 'damp',
    label: 'Damp',
    badge: 'Danger Zone',
    spreadFactor: 0.35,
    bloomRisk: 0.92,
    edgeCrispness: 0.58,
    description: 'Matte but cool to the touch. Adding wetter paint pushes pigment into cauliflower blooms.',
  },
  {
    id: 'dry',
    label: 'Dry',
    badge: 'Crisp',
    spreadFactor: 0.08,
    bloomRisk: 0.05,
    edgeCrispness: 0.95,
    description: 'Bone dry. Produces crisp hard edges and clean transparent glazes.',
  },
];

export function getPaperWetnessSpec(w: PaperWetnessState): PaperWetnessSpec {
  return PAPER_WETNESS_SPECS.find((s) => s.id === w) ?? PAPER_WETNESS_SPECS[1];
}

export interface UnderpaintingOption {
  id: WatercolorUnderpaintingType;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  crashCourseTip: string;
}

export const UNDERPAINTING_OPTIONS: ReadonlyArray<UnderpaintingOption> = [
  {
    id: 'none',
    label: 'None (Direct Wash)',
    shortLabel: 'Direct',
    badge: 'Alla Prima',
    description: 'Start directly with local light-to-dark transparent washes on bare cotton paper.',
    crashCourseTip: 'Keep first washes at Tea consistency so white paper glows through.',
  },
  {
    id: 'value-monochrome',
    label: 'Type 1: Value (Monochrome)',
    shortLabel: 'Value',
    badge: 'Type 1',
    description: 'Solve light and shadow first in one transparent blue-gray or violet before glazing local color.',
    crashCourseTip: 'Keep it lighter than you think—later glazes add darkness.',
  },
  {
    id: 'temperature',
    label: 'Type 2: Temperature (Warm/Cool)',
    shortLabel: 'Temp',
    badge: 'Type 2',
    description: 'Loose wet-on-wet warm yellows/pinks in light passages and cool blues/violets in shadows.',
    crashCourseTip: 'Later washes pick up natural sunlight glow even where they barely cover.',
  },
  {
    id: 'toned-ground',
    label: 'Type 3: Toned Ground',
    shortLabel: 'Toned',
    badge: 'Type 3',
    description: 'Pale unifying wash across the sheet (warm gold or cool mist) while preserving pure whites.',
    crashCourseTip: 'A thin gold ties a sunset together; a cool gray-blue unifies fog or snow.',
  },
  {
    id: 'complementary',
    label: 'Type 4: Complementary',
    shortLabel: 'Complement',
    badge: 'Type 4',
    description: 'Pale opposite hue beneath key areas (rose/ochre under greens, whisper of green in warm shadows).',
    crashCourseTip: 'Keep it pale—tiny flecks showing through make top glazes vibrate without turning muddy.',
  },
  {
    id: 'shadows-first',
    label: 'Type 5: Shadows First',
    shortLabel: 'Shadows',
    badge: 'Type 5',
    description: 'Connect all shadow shapes in one transparent violet or blue-gray pass, dry, then glaze local color.',
    crashCourseTip: 'Gives convincing unified sunlight across buildings, fruit, and street scenes.',
  },
];

export interface WatercolorPaperPreset {
  id: string;
  label: string;
  finish: WatercolorPaperFinish;
  fiber: WatercolorPaperFiber;
  weightGsm: number;
  paperHex: string;
  notes: string;
}

export const WATERCOLOR_PAPER_PRESETS: ReadonlyArray<WatercolorPaperPreset> = [
  {
    id: 'arches-cold-press',
    label: 'Arches 300gsm Cold Press (Cotton)',
    finish: 'cold-press',
    fiber: 'cotton-100',
    weightGsm: 300,
    paperHex: '#FAF7F0',
    notes: '100% cotton standard (140 lb): stays wet longer, layers cleanly, and lifts gently.',
  },
  {
    id: 'hot-press-cotton',
    label: '300gsm Hot Press Smooth (Cotton)',
    finish: 'hot-press',
    fiber: 'cotton-100',
    weightGsm: 300,
    paperHex: '#FCFBF7',
    notes: 'Smooth surface for botanical detail & ink work; washes puddle and streak more easily.',
  },
  {
    id: 'rough-cotton',
    label: '300gsm Rough Grain (Cotton)',
    finish: 'rough',
    fiber: 'cotton-100',
    weightGsm: 300,
    paperHex: '#F7F3E9',
    notes: 'Heavy tooth ideal for dramatic Ultramarine/Cerulean granulation and sparkling dry brush.',
  },
  {
    id: 'cellulose-cold-press',
    label: 'Student Cellulose Cold Press',
    finish: 'cold-press',
    fiber: 'cellulose',
    weightGsm: 250,
    paperHex: '#F9F8F4',
    notes: 'Dries fast, lifts poorly, and streaks sooner—useful for swatching or seeing why cotton matters.',
  },
];

export interface WatercolorTextureTricks {
  salt: number;          // 0..1 starry crystals on satin wash
  alcohol: number;       // 0..1 pale displacement rings
  plasticWrap: number;   // 0..1 angular rock-like wet creases
  spatter: number;       // 0..1 tapped-brush droplet flecks
  deliberateBlooms: number; // 0..1 intentional water-into-damp blooms
}

export interface WatercolorParams {
  /** Painterly watercolor synthesis style (Layered Glaze, Loose Alla Prima, Line & Wash, Botanical Crisp). */
  styleMode: WatercolorStyleMode;
  /** Shape geometry for painted wash basins (Organic merged shapes, Faceted Voronoi, or Hexagonal cells). */
  washGeometry?: WatercolorWashGeometry;
  /** How each wash shape/cell chooses its pigment: Dominant Hue (crisp edges) or Cross-Edge Average (blended). */
  washColorSampling?: WatercolorWashColorSampling;
  /** Physical brush & wash-shape scale multiplier (0.4..2.0; higher = bolder mop washes). */
  brushScale: number;
  /** Organic watercolor overlap / bleed across shape borders (0..1). */
  washOverlap: number;
  /** Line & Wash waterproof fountain-pen contour & shadow-hatch strength (0..1). */
  inkLineStrength: number;
  /** Line & Wash waterproof ink hex color (e.g. archival charcoal/sepia/indigo). */
  inkLineColor: string;
  paletteMode: WatercolorPaletteMode;
  /** Optional automatic cap on active tubes used (0 = all enabled tubes; 2..14 = auto-pick best limited palette). */
  maxPigments?: number;
  disabledPigmentIds: string[];
  paperFinish: WatercolorPaperFinish;
  paperFiber: WatercolorPaperFiber;
  paperHex: string;
  paperScale: number;        // 0.6..2.2
  /** Easel tilt angle in degrees (0..35; 15° is the Crash Course flat-wash sweet spot). */
  boardTiltDeg: number;
  /** Primary mix consistency (Tea -> Butter). */
  consistency: PaintConsistency;
  /** Paper wetness state (Glossy / Satin / Damp / Dry). */
  paperWetness: PaperWetnessState;
  /** Global water load multiplier (0.15..1.0). */
  waterLoad: number;
  /** Number of ordered light-to-dark transparent glaze passes (2..5). */
  glazePasses: number;
  /** Wait for full drying between glaze passes (false increases underlayer disturbance/mud). */
  dryBetweenPasses: boolean;
  /** Underpainting strategy (Section 6). */
  underpaintingType: WatercolorUnderpaintingType;
  /** Strength of the underpainting pass (0.15..0.85; lighter keeps glazes luminous). */
  underpaintingStrength: number;
  /** Optional pigment ID for Value/Toned/Shadows underpainting (empty = auto classic Ultramarine+Burnt Sienna / Violet). */
  underpaintingPigmentId: string;
  /** Luminance threshold (0.72..0.98) for automatic Reserved Whites / Masking Fluid protection. */
  reserveWhiteThreshold: number;
  /** Enable crisp masking fluid protection of highlights. */
  maskingFluidEnabled: boolean;
  /** Optional wax resist broken-tooth highlight texture (0..1). */
  waxResistAmount: number;
  /** Optional artist's tape crisp white border width in % (0..5). */
  tapeBorderPct: number;
  /** Edge softness balance (0 = hard wet-on-dry everywhere, 1 = soft atmospheric edges with focal sharpness). */
  edgeSoftness: number;
  /** Detail & wash simplification level (0 = loose impressionistic washes, 0.55 = balanced painterly, 1 = fine botanical detail). */
  detailLevel: number;
  /** Pigment chroma & transparent luminosity boost (0.5..1.6; 1.18 = vibrant sunlit watercolor). */
  vibrancy?: number;
  /** Wet-in-wet second-color charging strength inside shapes (0..1). */
  chargingAmount: number;
  /** Dry-brush peak-skimming texture on dark/accent passages (0..1). */
  dryBrushAmount: number;
  /** Granulation emphasis multiplier (0.2..1.6). */
  granulationBoost: number;
  /** Paper fiber absorbency (0.1..1.0; auto-tuned by cotton/cellulose & finish). */
  paperAbsorbency?: number;
  /** Evaporation / drying speed multiplier (0..2.5) driving coffee-ring rim darkening. */
  dryingSpeed?: number;
  /** Brush agitation (0..1) controlling underlayer re-lifting & Neocolor II dissolution. */
  brushAgitation?: number;
  /** Wet-to-dry drying lightening shift (0.05..0.28; watercolor dries lighter than it looks wet). */
  dryingShift: number;
  /** Optional sparing white gouache pinpoint highlights (0..1, Section 8). */
  whiteGouacheHighlights: number;
  /** Texture tricks (Section 9 — preflight nudges when >2 are active). */
  textures: WatercolorTextureTricks;
  /** Optional user-defined custom tubes/pans appended to the active palette. */
  customPigments?: WatercolorPigmentDef[];
  /** Optional active scanned swatch calibration profile keyed by pigment id. */
  calibratedPalette?: Record<string, CalibratedWatercolorSwatch>;
  /** Physical painting width in inches (4..24; postcard ~6 in for Crash Course studies). */
  paintingWidthIn: number;
  /** Deterministic seed for paper grain, granulation, blooms, and texture tricks. */
  seed: number;
}

export const DEFAULT_WATERCOLOR_PARAMS: WatercolorParams = {
  styleMode: 'layered-glaze',
  washGeometry: 'organic',
  washColorSampling: 'dominant',
  brushScale: 1.0,
  washOverlap: 0.38,
  inkLineStrength: 0.72,
  inkLineColor: '#242126',
  paletteMode: 'starter-8',
  maxPigments: 0,
  disabledPigmentIds: [],
  paperFinish: 'cold-press',
  paperFiber: 'cotton-100',
  paperHex: '#FAF7F0',
  paperScale: 1.0,
  boardTiltDeg: 15,
  consistency: 'milk',
  paperWetness: 'satin',
  waterLoad: 0.62,
  glazePasses: 3,
  dryBetweenPasses: true,
  underpaintingType: 'shadows-first',
  underpaintingStrength: 0.24,
  underpaintingPigmentId: '',
  reserveWhiteThreshold: 0.9,
  maskingFluidEnabled: true,
  waxResistAmount: 0,
  tapeBorderPct: 2,
  edgeSoftness: 0.52,
  detailLevel: 0.55,
  vibrancy: 1.18,
  chargingAmount: 0.42,
  dryBrushAmount: 0.25,
  granulationBoost: 1.0,
  paperAbsorbency: 0.6,
  dryingSpeed: 1.0,
  brushAgitation: 0.35,
  dryingShift: 0.14,
  whiteGouacheHighlights: 0,
  textures: {
    salt: 0,
    alcohol: 0,
    plasticWrap: 0,
    spatter: 0,
    deliberateBlooms: 0,
  },
  customPigments: [],
  paintingWidthIn: 9,
  seed: 108,
};

export interface WatercolorPigmentUsage {
  index: number;
  id: string;
  pigmentCode: string;
  name: string;
  role: string;
  masstoneHex: string;
  undertoneHex: string;
  transparency: PigmentTransparency;
  staining: number;
  stainingClass: PigmentStainingClass;
  granulation: number;
  lightfastness: WatercolorLightfastness;
  coveragePct: number;
}

export interface WatercolorMixSummary {
  primaryId: string;
  primaryCode: string;
  primaryName: string;
  primaryHex: string;
  secondaryId: string;
  secondaryCode: string;
  secondaryName: string;
  secondaryHex: string;
  primaryRatio: number;
  secondaryRatio: number;
  mixedHex: string;
  consistency: PaintConsistency;
  coveragePct: number;
  callout?: string;
}

export interface WatercolorPassSummary {
  passNumber: number;
  title: string;
  consistency: PaintConsistency;
  wetness: PaperWetnessState;
  pigmentNames: string[];
  coveragePct: number;
  guidance: string;
}

export interface WatercolorPreflight {
  paperLabel: string;
  physicalWidthMm: number;
  physicalHeightMm: number;
  reservedWhitePct: number;
  meanGlazeLayers: number;
  overworkedAreaPct: number;
  bloomAreaPct: number;
  granulationAreaPct: number;
  valueSpreadScore: number; // 0..100 (checks flat/lifeless value problem)
  activeTextureTricks: number;
  pigmentCount: number;
  status: 'safe' | 'caution';
  warnings: string[];
}

export interface WatercolorResult {
  width: number;
  height: number;
  /** Final dried watercolor composite RGBA (with drying shift applied). */
  compositeRgba: Uint8ClampedArray;
  /** Wet-on-paper appearance RGBA (deeper, richer value before drying shift). */
  wetPreviewRgba: Uint8ClampedArray;
  /** 3-Value Thumbnail (Light / Mid / Dark) RGBA for value-readability check. */
  threeValueRgba: Uint8ClampedArray;
  /** Isolated Layer 1 underpainting RGBA over bare paper. */
  underpaintingRgba: Uint8ClampedArray;
  /** Segmented organic wash-shape diagnostic RGBA preview. */
  washShapesRgba: Uint8ClampedArray;
  /** Working pigment RGB buffer (dried optical reflectance over paper, length = w*h*3). */
  pigmentRgb: Uint8ClampedArray;
  /** Accumulated optical wash density (0..1.8). */
  washDensity: Float32Array;
  /** Procedural watercolor paper heightmap (0..1). */
  paperHeight: Float32Array;
  /** Reserved whites / masking fluid mask (0..1, 1 = protected bare paper). */
  maskingMap: Float32Array;
  /** Accumulated fiber staining factor (0..1) controlling how strongly pigment resists lifting. */
  stainMap: Float32Array;
  /** Granulation valley deposition intensity (0..1). */
  granulationMap: Float32Array;
  /** Active water / moisture field (0..1). */
  waterMap: Float32Array;
  /** Drying backrun / cauliflower bloom edge intensity (0..1). */
  backrunMap: Float32Array;
  /** Number of stacked glaze layers per pixel (0..8). */
  glazeCountMap: Uint8Array;
  /** Dominant pigment index per pixel (0..pigments.length-1, 255 = bare paper). */
  pigmentMap: Uint8Array;
  pigments: WatercolorPigmentUsage[];
  mixRecipes: WatercolorMixSummary[];
  passes: WatercolorPassSummary[];
  preflight: WatercolorPreflight;
}

export interface WatercolorProgressFrame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  stage: string;
  percent: number;
}

/**
 * Re-composite dried & wet RGBA views from pigment buffers and paper substrate
 * (used for instant main-thread touch-up rendering and view-mode switching).
 */
export function renderWatercolorViewRgba(
  result: WatercolorResult,
  viewMode: WatercolorViewMode,
  paperHex: string,
  dryingShift: number,
  maskPeelPreview = true
): Uint8ClampedArray {
  const { width, height } = result;
  const n = width * height;
  if (viewMode === 'composite' && maskPeelPreview) return result.compositeRgba;
  if (viewMode === 'wet-preview') return result.wetPreviewRgba;
  if (viewMode === 'three-value') return result.threeValueRgba;
  if (viewMode === 'underpainting') return result.underpaintingRgba;
  if (viewMode === 'wash-shapes') return result.washShapesRgba;

  const out = new Uint8ClampedArray(n * 4);
  const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);

  if (viewMode === 'composite' && !maskPeelPreview) {
    // Show translucent yellow-amber frisket overlay over masked whites
    const src = result.compositeRgba;
    const mask = result.maskingMap;
    for (let i = 0; i < n; i++) {
      const m = mask[i];
      const o = i * 4;
      if (m > 0.15) {
        const a = clamp(m * 0.55, 0, 0.55);
        out[o] = Math.round(src[o] * (1 - a) + 234 * a);
        out[o + 1] = Math.round(src[o + 1] * (1 - a) + 196 * a);
        out[o + 2] = Math.round(src[o + 2] * (1 - a) + 84 * a);
      } else {
        out[o] = src[o];
        out[o + 1] = src[o + 1];
        out[o + 2] = src[o + 2];
      }
      out[o + 3] = 255;
    }
    return out;
  }

  if (viewMode === 'masking-whites') {
    const src = result.compositeRgba;
    const mask = result.maskingMap;
    for (let i = 0; i < n; i++) {
      const m = mask[i];
      const o = i * 4;
      const lum = Math.round((0.2126 * src[o] + 0.7152 * src[o + 1] + 0.0722 * src[o + 2]) * 0.45 + 32);
      if (m > 0.25) {
        out[o] = Math.round(252 * m + lum * (1 - m));
        out[o + 1] = Math.round(224 * m + lum * (1 - m));
        out[o + 2] = Math.round(108 * m + lum * (1 - m));
      } else {
        out[o] = lum;
        out[o + 1] = lum;
        out[o + 2] = lum + 6;
      }
      out[o + 3] = 255;
    }
    return out;
  }

  if (viewMode === 'paper-wetness') {
    const wMap = result.waterMap;
    const bMap = result.backrunMap;
    for (let i = 0; i < n; i++) {
      const w = clamp(wMap[i], 0, 1);
      const b = clamp(bMap[i], 0, 1);
      const o = i * 4;
      // Cool cyan for wet wash, bright amber/rose for backrun/bloom danger rings
      const r = pr * (1 - w * 0.65) + 32 * (w * 0.65) + b * 205;
      const g = pg * (1 - w * 0.35) + 148 * (w * 0.35) - b * 55;
      const bl = pb * (1 - w * 0.15) + 235 * (w * 0.15) - b * 75;
      out[o] = clamp(Math.round(r), 0, 255);
      out[o + 1] = clamp(Math.round(g), 0, 255);
      out[o + 2] = clamp(Math.round(bl), 0, 255);
      out[o + 3] = 255;
    }
    return out;
  }

  if (viewMode === 'granulation-stain') {
    const gran = result.granulationMap;
    const stain = result.stainMap;
    for (let i = 0; i < n; i++) {
      const gVal = clamp(gran[i], 0, 1);
      const sVal = clamp(stain[i], 0, 1);
      const o = i * 4;
      // Deep indigo/terracotta for granulating valleys, magenta-teal for high-staining lock
      const base = 242 - result.paperHeight[i] * 18;
      out[o] = clamp(Math.round(base - gVal * 150 + sVal * 28), 0, 255);
      out[o + 1] = clamp(Math.round(base - gVal * 110 - sVal * 125), 0, 255);
      out[o + 2] = clamp(Math.round(base - gVal * 20 - sVal * 35), 0, 255);
      out[o + 3] = 255;
    }
    return out;
  }

  if (viewMode === 'glaze-count') {
    const gc = result.glazeCountMap;
    for (let i = 0; i < n; i++) {
      const layers = gc[i];
      const o = i * 4;
      if (layers === 0) {
        out[o] = pr;
        out[o + 1] = pg;
        out[o + 2] = pb;
      } else if (layers === 1) {
        out[o] = 178; out[o + 1] = 224; out[o + 2] = 212;
      } else if (layers === 2) {
        out[o] = 92; out[o + 1] = 190; out[o + 2] = 175;
      } else if (layers === 3) {
        out[o] = 244; out[o + 1] = 196; out[o + 2] = 88;
      } else if (layers === 4) {
        out[o] = 232; out[o + 1] = 122; out[o + 2] = 68;
      } else {
        out[o] = 196; out[o + 1] = 46; out[o + 2] = 68; // overworked / mud risk
      }
      out[o + 3] = 255;
    }
    return out;
  }

  // 'pigment-map'
  const pMap = result.pigmentMap;
  const rgbCache = result.pigments.map((p) => hexToRgb(p.masstoneHex));
  for (let i = 0; i < n; i++) {
    const idx = pMap[i];
    const o = i * 4;
    if (idx === 255 || idx >= rgbCache.length) {
      out[o] = pr;
      out[o + 1] = pg;
      out[o + 2] = pb;
    } else {
      const c = rgbCache[idx];
      out[o] = c.r;
      out[o + 1] = c.g;
      out[o + 2] = c.b;
    }
    out[o + 3] = 255;
  }
  void dryingShift;
  return out;
}

/**
 * Re-composite a dirty rectangle of `compositeRgba` and `wetPreviewRgba` in-place
 * after an interactive Wash / Water / Lift / Mask / Scrape brush dab.
 */
export function compositeWatercolorRect(
  surface: {
    width: number;
    height: number;
    pigmentRgb: Uint8ClampedArray;
    washDensity: Float32Array;
    paperHeight: Float32Array;
    maskingMap: Float32Array;
    backrunMap: Float32Array;
    compositeRgba: Uint8ClampedArray;
    wetPreviewRgba: Uint8ClampedArray;
  },
  paperHex: string,
  dryingShift: number,
  rect?: { x0: number; y0: number; x1: number; y1: number },
  vibrancy = 1.18
): void {
  const {
    width,
    height,
    pigmentRgb,
    washDensity,
    paperHeight,
    maskingMap,
    backrunMap,
    compositeRgba,
    wetPreviewRgba,
  } = surface;
  const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);
  const shift = clamp(dryingShift, 0.02, 0.32);
  const vib = clamp(vibrancy, 0.5, 1.65);

  const x0 = clamp(Math.floor(rect?.x0 ?? 0), 0, width - 1);
  const y0 = clamp(Math.floor(rect?.y0 ?? 0), 0, height - 1);
  const x1 = clamp(Math.ceil(rect?.x1 ?? width - 1), x0, width - 1);
  const y1 = clamp(Math.ceil(rect?.y1 ?? height - 1), y0, height - 1);

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const p = row + x;
      const ph = paperHeight[p];
      const grainShade = 0.972 + ph * 0.045;
      const baseR = pr * grainShade;
      const baseG = pg * grainShade;
      const baseB = pb * grainShade;

      const mask = maskingMap[p];
      const dens = clamp(washDensity[p] * (1 - mask), 0, 1.8);
      const o = p * 4;
      if (dens <= 0.003) {
        const rr = clamp(Math.round(baseR), 0, 255);
        const gg = clamp(Math.round(baseG), 0, 255);
        const bb = clamp(Math.round(baseB), 0, 255);
        compositeRgba[o] = rr;
        compositeRgba[o + 1] = gg;
        compositeRgba[o + 2] = bb;
        compositeRgba[o + 3] = 255;
        wetPreviewRgba[o] = rr;
        wetPreviewRgba[o + 1] = gg;
        wetPreviewRgba[o + 2] = bb;
        wetPreviewRgba[o + 3] = 255;
        continue;
      }

      const j = p * 3;
      const backrun = backrunMap[p];
      // Subtle coffee-ring edge pigment concentration along puddle boundaries
      const edgeDarken = 1 - backrun * 0.12;

      // pigmentRgb already carries optical glazes over paper; blend smoothly with bare paper for ultra-thin washes
      const coverage = clamp(1 - Math.exp(-dens * 3.1), 0, 1);
      let wr = (baseR * (1 - coverage) + pigmentRgb[j] * grainShade * coverage) * edgeDarken;
      let wg = (baseG * (1 - coverage) + pigmentRgb[j + 1] * grainShade * coverage) * edgeDarken;
      let wb = (baseB * (1 - coverage) + pigmentRgb[j + 2] * grainShade * coverage) * edgeDarken;

      // Luminance-preserving vibrancy boost so transparent pigments glow over cotton paper
      if (Math.abs(vib - 1) > 0.01) {
        const wLum = 0.2126 * wr + 0.7152 * wg + 0.0722 * wb;
        wr = wLum + (wr - wLum) * vib;
        wg = wLum + (wg - wLum) * vib;
        wb = wLum + (wb - wLum) * vib;
      }

      // Wet sheen appears slightly deeper before water evaporates into the cotton fibers
      const wetDip = 1 - shift * 0.42 * coverage;
      const wetR = clamp(wr * wetDip, 0, 255);
      const wetG = clamp(wg * wetDip, 0, 255);
      const wetB = clamp(wb * wetDip, 0, 255);

      wetPreviewRgba[o] = Math.round(wetR);
      wetPreviewRgba[o + 1] = Math.round(wetG);
      wetPreviewRgba[o + 2] = Math.round(wetB);
      wetPreviewRgba[o + 3] = 255;

      // Chroma-preserving dry shift: lifts value smoothly toward paper glow without chalky desaturation
      const dryLift = shift * (0.28 + 0.42 * coverage);
      let dryR = wr * (1 - dryLift) + baseR * dryLift;
      let dryG = wg * (1 - dryLift) + baseG * dryLift;
      let dryB = wb * (1 - dryLift) + baseB * dryLift;

      // Preserve transparent chroma during dry lift (counteracts linear-to-white washout)
      const dryLum = 0.2126 * dryR + 0.7152 * dryG + 0.0722 * dryB;
      const chromaKeep = 1 + dryLift * 0.55;
      dryR = dryLum + (dryR - dryLum) * chromaKeep;
      dryG = dryLum + (dryG - dryLum) * chromaKeep;
      dryB = dryLum + (dryB - dryLum) * chromaKeep;

      compositeRgba[o] = clamp(Math.round(dryR), 0, 255);
      compositeRgba[o + 1] = clamp(Math.round(dryG), 0, 255);
      compositeRgba[o + 2] = clamp(Math.round(dryB), 0, 255);
      compositeRgba[o + 3] = 255;
    }
  }
}

export function getAllPigmentsForParams(
  params: Pick<WatercolorParams, 'paletteMode' | 'customPigments' | 'calibratedPalette'>
): WatercolorPigmentDef[] {
  const base = getPaletteForMode(params.paletteMode);
  const combined = [...base, ...(params.customPigments ?? [])];
  const cal = params.calibratedPalette;
  if (!cal) return combined;

  return combined.map((p) => {
    const entry = cal[p.id];
    if (!entry) return p;
    const [mr, mg, mb] = entry.masstoneRgb;
    const [ur, ug, ub] = entry.undertoneRgb;
    const nextStaining =
      typeof entry.measuredStaining === 'number' && Number.isFinite(entry.measuredStaining)
        ? clamp(entry.measuredStaining, 0.05, 0.98)
        : p.staining;
    const stainingClass: PigmentStainingClass =
      nextStaining >= 0.8
        ? 'heavy-staining'
        : nextStaining >= 0.55
          ? 'staining'
          : nextStaining >= 0.25
            ? 'low-staining'
            : 'non-staining';
    return {
      ...p,
      masstoneHex: entry.masstoneHex,
      undertoneHex: entry.undertoneHex,
      r: mr,
      g: mg,
      b: mb,
      undertoneRgb: [ur, ug, ub] as const,
      lab: rgbToLab(mr, mg, mb),
      staining: nextStaining,
      stainingClass,
    };
  });
}

export function getActivePigmentsForParams(
  params: Pick<WatercolorParams, 'paletteMode' | 'disabledPigmentIds' | 'customPigments' | 'calibratedPalette'>
): WatercolorPigmentDef[] {
  const all = getAllPigmentsForParams(params);
  const disabled = new Set(params.disabledPigmentIds);
  const active = all.filter((p) => !disabled.has(p.id));
  return active.length >= 2 ? active : [...all.slice(0, Math.min(4, all.length))];
}

/**
 * Generates a tailored 7-Step Watercolor Painting Workflow sheet directly following
 * Section 10 of `docs/Watercolor Crash Course.md`.
 */
export function buildWatercolorRecipeNotes(
  params: WatercolorParams,
  result: WatercolorResult | null,
  imageName: string
): string {
  const lines: string[] = [];
  const underOpt =
    UNDERPAINTING_OPTIONS.find((u) => u.id === params.underpaintingType) ?? UNDERPAINTING_OPTIONS[0];
  const consSpec = getConsistencySpec(params.consistency);
  const wetSpec = getPaperWetnessSpec(params.paperWetness);

  lines.push(`WATERCOLOR STUDIO — 7-STEP PAINTING PLAN`);
  lines.push(`Subject: ${imageName || 'Untitled Study'}`);
  lines.push(
    `Paper: ${params.paperFiber === 'cotton-100' ? '100% Cotton' : 'Cellulose'} · ${params.paperFinish.replace('-', ' ').toUpperCase()} · ${params.paintingWidthIn.toFixed(1)}" wide · Board Tilt ${params.boardTiltDeg}°`
  );
  lines.push(
    `Palette: ${params.paletteMode === 'starter-8' ? 'Crash Course Starter 8' : params.paletteMode === 'studio-14' ? 'Studio 14' : 'Neocolor II Liquid Palette'} · Primary Mix: ${consSpec.label} (${consSpec.waterPct}% water) · Paper State: ${wetSpec.label}`
  );
  lines.push('');
  lines.push('1. THUMBNAIL (3 VALUES)');
  lines.push(
    `   Check the 3-Value Thumbnail view first. Target bold Light / Mid / Dark silhouettes${result ? ` (Value spread score: ${result.preflight.valueSpreadScore}/100)` : ''}.`
  );
  lines.push('2. DRAW LIGHTLY');
  lines.push(
    '   Transfer light pencil contours (HB/2H) using the 1:1 Transfer PDF. Avoid heavy graphite or hard erasing that scuffs sizing.'
  );
  lines.push('3. DECIDE & RESERVE YOUR WHITES');
  lines.push(
    params.maskingFluidEnabled
      ? `   Protect ~${result ? result.preflight.reservedWhitePct.toFixed(1) : '8.0'}% bare paper highlights with masking fluid (soapy cheap brush) or paint cleanly around them.`
      : '   Masking fluid is off — plan to paint around paper highlights and recover tiny sparkles with lifting or sparing white gouache.'
  );
  lines.push(`4. UNDERPAINTING — ${underOpt.label.toUpperCase()}`);
  lines.push(`   ${underOpt.description}`);
  lines.push(`   Tip: ${underOpt.crashCourseTip} Let dry bone-dry before glazing.`);
  lines.push('5. BUILD MIDDLE VALUES & CONNECTED SHADOWS');
  if (result && result.passes.length > 0) {
    for (const pass of result.passes) {
      lines.push(
        `   - Pass ${pass.passNumber} (${pass.title}): ${pass.consistency.toUpperCase()} on ${pass.wetness.toUpperCase()} paper · ${pass.pigmentNames.join(', ') || 'Auto mix'} (${pass.coveragePct.toFixed(1)}% area). ${pass.guidance}`
      );
    }
  } else {
    lines.push('   Work light-to-dark in Coffee and Milk washes. Remember: wetter paper needs a thicker, drier brush mix.');
  }
  lines.push('6. DARKS, FOCAL EDGES & TEXTURE');
  lines.push(
    '   Place your sharpest Wet-on-Dry hard edges and richest Cream/Butter darks at the focal point; soften receding edges with a clean damp brush.'
  );
  lines.push('7. STOP EARLY & ACCOUNT FOR DRYING SHIFT');
  lines.push(
    `   Watercolor dries ~${Math.round(params.dryingShift * 100)}% lighter than it looks wet. Step back for 10 minutes before adding "just one more glaze."`
  );

  if (result && result.mixRecipes.length > 0) {
    lines.push('');
    lines.push('KEY 2-PIGMENT MIXES (KEEP TO 2–3 PIGMENTS TO AVOID MUD)');
    for (const mix of result.mixRecipes.slice(0, 6)) {
      const pctA = Math.round(mix.primaryRatio * 100);
      const pctB = Math.round(mix.secondaryRatio * 100);
      lines.push(
        `   • ${mix.primaryName} (${mix.primaryCode}) ${pctA}% + ${mix.secondaryName} (${mix.secondaryCode}) ${pctB}% → ${mix.mixedHex} (${mix.consistency.toUpperCase()}${mix.callout ? ` · ${mix.callout}` : ''})`
      );
    }
  }

  return lines.join('\n');
}
