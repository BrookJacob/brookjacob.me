/**
 * Live Watercolor & Neocolor II Simulator — Centralized Physics Constants & Presets
 *
 * All tunable physical constants live here so fluid behavior, wax dissolution,
 * coffee-ring edge darkening, granulation, absorption, and drying speed can be
 * tuned without editing solver code.
 */
import type { WatercolorPaperFinish } from './watercolorTypesAndComposite';

export interface LiveWatercolorPhysicsConfig {
  /** Tile side length (in simulation cells) for active wet-tile culling and sparse undo. */
  tileSize: number;
  /** Hard clamp on total water fraction leaving a cell in one substep (prevents negatives). */
  maxWaterOutflowFrac: number;
  /** Hard clamp on total suspended pigment fraction leaving a cell in one substep. */
  maxPigmentOutflowFrac: number;
  /** Minimum surface water considered wet for flow/dissolve/diffusion. */
  wetThreshold: number;
  /** Minimum absorbed paper saturation considered damp. */
  satThreshold: number;

  // Step 1: Dissolve (dry wax -> suspended pigment)
  baseDissolveRate: number;
  agitationDissolveGain: number;
  /** Higher values preserve more crayon texture on heavy-pressure Neocolor II strokes. */
  heavyPressureResist: number;

  // Step 2: Flow (shallow-water advection)
  flowRate: number;
  /** Influence of paper grain heightmap valleys on hydraulic head. */
  heightSlopeGain: number;
  /** Influence of surface water depth on hydraulic head (drives blooms & puddle leveling). */
  depthHeadGain: number;
  /** Gravity acceleration scale for sin(boardTiltDeg). */
  tiltGravityGain: number;
  /** Outward coffee-ring capillary pull toward evaporating wet boundaries. */
  edgeEvapPullGain: number;
  /** Outward pressure surge when fresh water hits a damp (sat > 0, low water) wash. */
  bloomPushGain: number;
  /** Rim pigment pinning factor reducing inward flow off wet boundaries. */
  rimPinStrength: number;

  // Step 3: Diffuse (suspended pigment between wet neighbors)
  diffusionRate: number;

  // Step 4: Settle & Lift (susp <-> dep)
  baseSettleRate: number;
  /** Extra settling multiplier in deep paper valleys for granulating pigments. */
  granulationValleyGain: number;
  /** Base rewettability lift from dep -> susp when wet (attenuated by pigment staining). */
  baseLiftRate: number;
  agitationLiftGain: number;

  // Step 5: Absorb (surface water -> paper saturation + fiber creep)
  absorbRate: number;
  maxSaturation: number;
  capillaryCreepRate: number;

  // Step 6: Evaporate (water & sat drying)
  baseEvapRate: number;
  /** Perimeter cells dry faster, creating coffee-ring rim darkening. */
  edgeEvapMultiplier: number;
  /** Absorbed paper saturation evaporates slower than free surface water. */
  satEvapRatio: number;
  /** Per-step exponential decay of transient brush agitation field. */
  agitationDecay: number;
}

export const DEFAULT_LIVE_PHYSICS_CONFIG: Readonly<LiveWatercolorPhysicsConfig> = {
  tileSize: 32,
  maxWaterOutflowFrac: 0.44,
  maxPigmentOutflowFrac: 0.48,
  wetThreshold: 0.004,
  satThreshold: 0.006,

  baseDissolveRate: 0.16,
  agitationDissolveGain: 2.8,
  heavyPressureResist: 0.72,

  flowRate: 0.34,
  heightSlopeGain: 0.42,
  depthHeadGain: 1.45,
  tiltGravityGain: 0.65,
  edgeEvapPullGain: 0.58,
  bloomPushGain: 1.35,
  rimPinStrength: 0.55,

  diffusionRate: 0.18,

  baseSettleRate: 0.045,
  granulationValleyGain: 2.8,
  baseLiftRate: 0.04,
  agitationLiftGain: 2.1,

  absorbRate: 0.032,
  maxSaturation: 0.85,
  capillaryCreepRate: 0.055,

  baseEvapRate: 0.009,
  edgeEvapMultiplier: 2.6,
  satEvapRatio: 0.52,
  agitationDecay: 0.72,
};

export type LiveTiltDirection = 'bottom' | 'left' | 'right' | 'top';

export type LivePaperWetnessPreset = 'dry' | 'damp' | 'satin' | 'glossy';

export type LiveAgitationPreset = 'damp' | 'loaded' | 'scrub';

export interface LiveWatercolorControlsState {
  /** Water load applied by wet/wash brushes [0.05..1.0]. */
  waterLoad: number;
  /** Brush mechanical agitation [0.0..1.0] (0.15 = damp, 0.4 = loaded, 0.9 = scrubbing). */
  brushAgitation: number;
  /** Paper surface grain finish. */
  paperFinish: WatercolorPaperFinish;
  /** Paper grain tooth prominence [0.2..1.5]. */
  paperTextureStrength: number;
  /** Paper fiber absorbency [0.1..1.0] (cotton ~0.65, hot-press ~0.4, cellulose ~0.85). */
  absorbency: number;
  /** Board easel tilt angle in degrees [0..35]. */
  tiltDeg: number;
  /** Direction gravity pulls when tilted. */
  tiltDirection: LiveTiltDirection;
  /** Evaporation speed multiplier [0..3.0] (0 = closed system, 1 = natural drying). */
  dryingSpeed: number;
  /** Paper sheet background hex. */
  paperHex: string;
  /** Deterministic RNG seed for paper grain and organic bloom jitter. */
  seed: number;
}

export const DEFAULT_LIVE_CONTROLS_WATERCOLOR: LiveWatercolorControlsState = {
  waterLoad: 0.72,
  brushAgitation: 0.35,
  paperFinish: 'cold-press',
  paperTextureStrength: 0.85,
  absorbency: 0.58,
  tiltDeg: 10,
  tiltDirection: 'bottom',
  dryingSpeed: 1.0,
  paperHex: '#FAF7F0',
  seed: 1337,
};

export const DEFAULT_LIVE_CONTROLS_NEOCOLOR: LiveWatercolorControlsState = {
  waterLoad: 0.65,
  brushAgitation: 0.42,
  paperFinish: 'cold-press',
  paperTextureStrength: 1.0,
  absorbency: 0.55,
  tiltDeg: 6,
  tiltDirection: 'bottom',
  dryingSpeed: 1.0,
  paperHex: '#F5F1E8',
  seed: 2027,
};

export const LIVE_AGITATION_PRESETS: Record<
  LiveAgitationPreset,
  { label: string; waterLoad: number; brushAgitation: number; description: string }
> = {
  damp: {
    label: 'Damp Brush',
    waterLoad: 0.28,
    brushAgitation: 0.14,
    description: 'Softens edges while keeping most dry crayon texture intact.',
  },
  loaded: {
    label: 'Loaded Brush',
    waterLoad: 0.78,
    brushAgitation: 0.38,
    description: 'Dissolves smoothly into a flowing watercolor wash with gentle line retention.',
  },
  scrub: {
    label: 'Scrubbing',
    waterLoad: 0.85,
    brushAgitation: 0.92,
    description: 'Agitates wax heavily to dissolve most stroke texture and lift underlayers.',
  },
};

export const LIVE_PAPER_WETNESS_VALUES: Record<
  LivePaperWetnessPreset,
  { label: string; water: number; sat: number; description: string }
> = {
  dry: {
    label: 'Dry',
    water: 0,
    sat: 0,
    description: 'Bone dry paper for crisp edges and dry Neocolor II texture.',
  },
  damp: {
    label: 'Damp',
    water: 0.04,
    sat: 0.38,
    description: 'Cool, matte damp paper (the bloom danger zone).',
  },
  satin: {
    label: 'Satin',
    water: 0.28,
    sat: 0.52,
    description: 'Fading sheen—paint spreads softly and holds loose shapes.',
  },
  glossy: {
    label: 'Glossy',
    water: 0.72,
    sat: 0.65,
    description: 'Visible wet sheen—wet-on-wet washes spread freely.',
  },
};

export function resolveTiltVector(
  tiltDeg: number,
  direction: LiveTiltDirection
): { gx: number; gy: number } {
  const rad = (Math.max(0, Math.min(35, tiltDeg)) * Math.PI) / 180;
  const mag = Math.sin(rad);
  switch (direction) {
    case 'left':
      return { gx: -mag, gy: 0 };
    case 'right':
      return { gx: mag, gy: 0 };
    case 'top':
      return { gx: 0, gy: -mag };
    case 'bottom':
    default:
      return { gx: 0, gy: mag };
  }
}
