/**
 * Live Time-Stepped Watercolor & Neocolor II Physics Simulator
 *
 * Pure TypeScript worker-safe module (zero DOM dependencies) implementing
 * Section 14 & Section 15 of `docs/Watercolor Crash Course.md`:
 *
 *   Per-pixel state (half-resolution simulation grid, 8-band Kubelka-Munk spectral space):
 *     - `dry`    : Undissolved wax pastel pigment (`dryMass`, `dryK8[8]`, `dryPressure`,
 *                  `dryOpacity`, `drySolubility`, `dryStaining`, `dryGranulation`)
 *     - `susp`   : Pigment suspended in surface water (`suspMass`, `suspK8[8]`,
 *                  `suspOpacity`, `suspStaining`, `suspGranulation`)
 *     - `dep`    : Pigment settled into paper fibers (`depMass`, `depK8[8]`,
 *                  `depOpacity`, `depStaining`, `depGranulation`)
 *     - `water`  : Free water on the paper surface
 *     - `sat`    : Water absorbed into paper fibers
 *     - `height` : Fixed paper grain heightmap from seeded noise
 *     - `resist` : Water repellency [0..1] (Neocolor I / candle wax resist / masking)
 *
 *   Exact 6-stage time step order (run strictly on active wet tiles + 1-tile border):
 *     1. Dissolve  : dry -> susp (water * agitation * solubility, damped by heavy pressure)
 *     2. Flow      : hydraulic head (water + height + tilt + edge evap pull + bloom push)
 *                    carrying susp conservatively; dry paper & resist block cross-gap bleed
 *     3. Diffuse   : symmetric conservative susp spreading between mutually wet neighbors
 *     4. Settle & Lift : susp <-> dep (granulating pigments trap in paper valleys;
 *                        staining pigments resist re-lifting during glazes)
 *     5. Absorb    : surface water -> paper sat + lateral capillary damp creep
 *     6. Evaporate : faster drying at wet boundaries (coffee-ring rim darkening);
 *                    skipped when dryingSpeed === 0 for exact closed-system conservation.
 */
import { hexToRgb } from './colorMath';
import {
  DEFAULT_LIVE_PHYSICS_CONFIG,
  LIVE_PAPER_WETNESS_VALUES,
  resolveTiltVector,
  type LivePaperWetnessPreset,
  type LiveWatercolorControlsState,
  type LiveWatercolorPhysicsConfig,
} from './liveWatercolorConfig';
import { FAST_BANDS, rgbBytesToK8, rgbBytesToSpectrum8 } from './pastelMixing';
import { OBS_X, OBS_Y, OBS_Z } from './inkBlending';
import { linearToSrgb } from './colorMath';
import type { WatercolorPaperFinish } from './watercolorTypesAndComposite';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

// Fast 8-band CIE D65 observer & linear->sRGB LUT for allocation-free compositing
const OBS8_X = new Float32Array(FAST_BANDS);
const OBS8_Y = new Float32Array(FAST_BANDS);
const OBS8_Z = new Float32Array(FAST_BANDS);
for (let i = 0; i < FAST_BANDS; i++) {
  OBS8_X[i] = OBS_X[i * 2] + OBS_X[i * 2 + 1];
  OBS8_Y[i] = OBS_Y[i * 2] + OBS_Y[i * 2 + 1];
  OBS8_Z[i] = OBS_Z[i * 2] + OBS_Z[i * 2 + 1];
}

const LIN_LUT_SIZE = 1024;
const LIN_TO_SRGB = new Uint8ClampedArray(LIN_LUT_SIZE + 1);
for (let i = 0; i <= LIN_LUT_SIZE; i++) {
  LIN_TO_SRGB[i] = Math.min(255, Math.max(0, Math.round(linearToSrgb(i / LIN_LUT_SIZE) * 255)));
}

function fastLinToByte(lin: number): number {
  if (lin <= 0) return 0;
  if (lin >= 1) return 255;
  return LIN_TO_SRGB[Math.round(lin * LIN_LUT_SIZE)];
}

/** Deterministic integer hash -> [0, 1). */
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
  return (n00 + (n10 - n00) * u) * (1 - v) + (n01 + (n11 - n01) * u) * v;
}

/** Generate deterministic seeded paper heightmap in [0, 1]. */
export function buildLivePaperHeightmap(
  width: number,
  height: number,
  finish: WatercolorPaperFinish,
  textureStrength: number,
  seed: number
): Float32Array {
  const out = new Float32Array(width * height);
  const strength = clamp(textureStrength, 0.15, 1.6);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let raw: number;
      if (finish === 'hot-press') {
        const f1 = valueNoise2D(x * 0.25, y * 0.25, seed + 11);
        const f2 = valueNoise2D(x * 0.6, y * 0.6, seed + 29);
        raw = 0.5 + (f1 * 0.55 + f2 * 0.45 - 0.5) * 0.36;
      } else if (finish === 'rough') {
        const c1 = valueNoise2D(x * 0.09, y * 0.09, seed + 7);
        const c2 = valueNoise2D(x * 0.22, y * 0.22, seed + 19);
        const c3 = valueNoise2D(x * 0.55, y * 0.55, seed + 41);
        raw = Math.pow(c1 * 0.5 + c2 * 0.34 + c3 * 0.16, 1.12);
      } else {
        const m1 = valueNoise2D(x * 0.12, y * 0.12, seed + 3);
        const m2 = valueNoise2D(x * 0.28, y * 0.28, seed + 17);
        const m3 = valueNoise2D(x * 0.6, y * 0.6, seed + 37);
        raw = m1 * 0.4 + m2 * 0.4 + m3 * 0.2;
      }
      out[row + x] = clamp(0.5 + (raw - 0.5) * strength, 0, 1);
    }
  }
  return out;
}

export interface LivePigmentSpec {
  r: number;
  g: number;
  b: number;
  /** Optical hiding/scattering [0.1..0.96] (low = transparent watercolor, high = opaque Neocolor II). */
  opacity: number;
  /** Water solubility [0.05..1.0] (Neocolor II ~0.78–0.92, oil/wax resist ~0). */
  solubility: number;
  /** Fiber staining [0..1] (0 = lifts clean, 1 = Phthalo locks into paper). */
  staining: number;
  /** Mineral granulation tendency [0..1] (0 = smooth, 0.9 = Ultramarine valley settling). */
  granulation: number;
}

export type LiveToolKind =
  | 'dry-stick'
  | 'wet-brush'
  | 'wash-brush'
  | 'water-drop'
  | 'resist'
  | 'lift';

export interface LiveStrokeOptions {
  tool: LiveToolKind;
  /** Brush radius in FULL-resolution canvas pixels. */
  radiusFullPx: number;
  /** Stroke pressure / strength [0.05..1.0]. For dry-stick, sets color strength & wax survival. */
  pressure: number;
  /** Water load [0.05..1.0] for wet-brush, wash-brush, water-drop. */
  waterLoad: number;
  /** Mechanical agitation [0..1] (0.15 = damp, 0.4 = loaded, 0.9 = scrubbing). */
  agitation: number;
  /** Pigment spec for dry-stick and wash-brush. */
  pigment?: LivePigmentSpec;
  /** When tool === 'resist', true applies wax resist, false erases resist. */
  resistAdd?: boolean;
}

export interface LiveDirtyRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LiveSimTelemetry {
  activeWetTiles: number;
  totalTiles: number;
  maxWater: number;
  maxSat: number;
  wetnessLabel: LivePaperWetnessPreset;
  isDry: boolean;
  stepCount: number;
}

export interface LiveWatercolorState {
  fullWidth: number;
  fullHeight: number;
  simWidth: number;
  simHeight: number;
  simScale: number; // fullWidth / simWidth (typically 2 or 1)
  tileSize: number;
  tilesX: number;
  tilesY: number;
  stepCount: number;
  seed: number;

  // Fixed paper substrate & resist
  height: Float32Array;
  fullPaperHeight: Float32Array;
  resist: Float32Array;

  // Fluid & agitation fields
  water: Float32Array;
  sat: Float32Array;
  agitation: Float32Array;

  // Layer 1: Dry undissolved wax pastel (8-band K-M mass-weighted)
  dryMass: Float32Array;
  dryK8: Float32Array;
  dryPressure: Float32Array;
  dryOpacity: Float32Array;
  drySolubility: Float32Array;
  dryStaining: Float32Array;
  dryGranulation: Float32Array;

  // Layer 2: Suspended pigment floating in surface water
  suspMass: Float32Array;
  suspK8: Float32Array;
  suspOpacity: Float32Array;
  suspStaining: Float32Array;
  suspGranulation: Float32Array;

  // Layer 3: Deposited pigment settled into paper fibers
  depMass: Float32Array;
  depK8: Float32Array;
  depOpacity: Float32Array;
  depStaining: Float32Array;
  depGranulation: Float32Array;

  // Active tile masks & reusable zero-GC scratch buffers
  activeTiles: Uint8Array;
  dilatedTiles: Uint8Array;
  boundaryProx: Float32Array;
  nxtWater: Float32Array;
  nxtSat: Float32Array;
  nxtSuspMass: Float32Array;
  nxtSuspK8: Float32Array;
  nxtSuspOpacity: Float32Array;
  nxtSuspStaining: Float32Array;
  nxtSuspGranulation: Float32Array;
}

export interface CreateLiveStateOptions {
  fullWidth: number;
  fullHeight: number;
  /** Downscale factor for simulation grid (default 2 = half-res; tests can pass 1). */
  simScale?: number;
  paperFinish?: WatercolorPaperFinish;
  paperTextureStrength?: number;
  seed?: number;
  config?: LiveWatercolorPhysicsConfig;
}

export function createLiveWatercolorState(opts: CreateLiveStateOptions): LiveWatercolorState {
  const fullWidth = Math.max(8, Math.round(opts.fullWidth));
  const fullHeight = Math.max(8, Math.round(opts.fullHeight));
  const simScale = opts.simScale ?? (Math.max(fullWidth, fullHeight) >= 256 ? 2 : 1);
  const simWidth = Math.max(4, Math.ceil(fullWidth / simScale));
  const simHeight = Math.max(4, Math.ceil(fullHeight / simScale));
  const tileSize = opts.config?.tileSize ?? DEFAULT_LIVE_PHYSICS_CONFIG.tileSize;
  const tilesX = Math.max(1, Math.ceil(simWidth / tileSize));
  const tilesY = Math.max(1, Math.ceil(simHeight / tileSize));
  const sn = simWidth * simHeight;
  const seed = opts.seed ?? 1337;
  const finish = opts.paperFinish ?? 'cold-press';
  const texStrength = opts.paperTextureStrength ?? 0.85;

  const fullPaperHeight = buildLivePaperHeightmap(fullWidth, fullHeight, finish, texStrength, seed);
  let height: Float32Array;
  if (simScale === 1) {
    height = new Float32Array(fullPaperHeight);
  } else {
    height = new Float32Array(sn);
    for (let sy = 0; sy < simHeight; sy++) {
      const fy0 = Math.min(fullHeight - 1, Math.floor(sy * simScale));
      const fy1 = Math.min(fullHeight - 1, Math.floor((sy + 1) * simScale) - 1);
      const sRow = sy * simWidth;
      for (let sx = 0; sx < simWidth; sx++) {
        const fx0 = Math.min(fullWidth - 1, Math.floor(sx * simScale));
        const fx1 = Math.min(fullWidth - 1, Math.floor((sx + 1) * simScale) - 1);
        let sum = 0;
        let cnt = 0;
        for (let y = fy0; y <= Math.max(fy0, fy1); y++) {
          const r = y * fullWidth;
          for (let x = fx0; x <= Math.max(fx0, fx1); x++) {
            sum += fullPaperHeight[r + x];
            cnt++;
          }
        }
        height[sRow + sx] = sum / Math.max(1, cnt);
      }
    }
  }

  return {
    fullWidth,
    fullHeight,
    simWidth,
    simHeight,
    simScale,
    tileSize,
    tilesX,
    tilesY,
    stepCount: 0,
    seed,
    height,
    fullPaperHeight,
    resist: new Float32Array(sn),
    water: new Float32Array(sn),
    sat: new Float32Array(sn),
    agitation: new Float32Array(sn),

    dryMass: new Float32Array(sn),
    dryK8: new Float32Array(sn * FAST_BANDS),
    dryPressure: new Float32Array(sn),
    dryOpacity: new Float32Array(sn),
    drySolubility: new Float32Array(sn),
    dryStaining: new Float32Array(sn),
    dryGranulation: new Float32Array(sn),

    suspMass: new Float32Array(sn),
    suspK8: new Float32Array(sn * FAST_BANDS),
    suspOpacity: new Float32Array(sn),
    suspStaining: new Float32Array(sn),
    suspGranulation: new Float32Array(sn),

    depMass: new Float32Array(sn),
    depK8: new Float32Array(sn * FAST_BANDS),
    depOpacity: new Float32Array(sn),
    depStaining: new Float32Array(sn),
    depGranulation: new Float32Array(sn),

    activeTiles: new Uint8Array(tilesX * tilesY),
    dilatedTiles: new Uint8Array(tilesX * tilesY),
    boundaryProx: new Float32Array(sn),
    nxtWater: new Float32Array(sn),
    nxtSat: new Float32Array(sn),
    nxtSuspMass: new Float32Array(sn),
    nxtSuspK8: new Float32Array(sn * FAST_BANDS),
    nxtSuspOpacity: new Float32Array(sn),
    nxtSuspStaining: new Float32Array(sn),
    nxtSuspGranulation: new Float32Array(sn),
  };
}

/** Rebuild paper grain in-place when user changes finish/strength/seed without wiping paint. */
export function rebuildLivePaperGrain(
  state: LiveWatercolorState,
  finish: WatercolorPaperFinish,
  textureStrength: number,
  seed: number
): void {
  state.seed = seed;
  const full = buildLivePaperHeightmap(
    state.fullWidth,
    state.fullHeight,
    finish,
    textureStrength,
    seed
  );
  state.fullPaperHeight.set(full);
  if (state.simScale === 1) {
    state.height.set(full);
  } else {
    const { simWidth, simHeight, simScale, fullWidth, fullHeight } = state;
    for (let sy = 0; sy < simHeight; sy++) {
      const fy0 = Math.min(fullHeight - 1, Math.floor(sy * simScale));
      const fy1 = Math.min(fullHeight - 1, Math.floor((sy + 1) * simScale) - 1);
      const sRow = sy * simWidth;
      for (let sx = 0; sx < simWidth; sx++) {
        const fx0 = Math.min(fullWidth - 1, Math.floor(sx * simScale));
        const fx1 = Math.min(fullWidth - 1, Math.floor((sx + 1) * simScale) - 1);
        let sum = 0;
        let cnt = 0;
        for (let y = fy0; y <= Math.max(fy0, fy1); y++) {
          const r = y * fullWidth;
          for (let x = fx0; x <= Math.max(fx0, fx1); x++) {
            sum += full[r + x];
            cnt++;
          }
        }
        state.height[sRow + sx] = sum / Math.max(1, cnt);
      }
    }
  }
}

/** Clear all pigment, water, saturation, and resist back to fresh blank paper. */
export function clearLiveWatercolorState(state: LiveWatercolorState): void {
  state.resist.fill(0);
  state.water.fill(0);
  state.sat.fill(0);
  state.agitation.fill(0);
  state.dryMass.fill(0);
  state.dryK8.fill(0);
  state.dryPressure.fill(0);
  state.dryOpacity.fill(0);
  state.drySolubility.fill(0);
  state.dryStaining.fill(0);
  state.dryGranulation.fill(0);
  state.suspMass.fill(0);
  state.suspK8.fill(0);
  state.suspOpacity.fill(0);
  state.suspStaining.fill(0);
  state.suspGranulation.fill(0);
  state.depMass.fill(0);
  state.depK8.fill(0);
  state.depOpacity.fill(0);
  state.depStaining.fill(0);
  state.depGranulation.fill(0);
  state.activeTiles.fill(0);
  state.dilatedTiles.fill(0);
  state.stepCount = 0;
}

/** Uniformly pre-wet (or dry) the entire sheet to one of the 4 wetness presets. */
export function prewetLivePaper(
  state: LiveWatercolorState,
  preset: LivePaperWetnessPreset
): void {
  const spec = LIVE_PAPER_WETNESS_VALUES[preset];
  const n = state.simWidth * state.simHeight;
  for (let p = 0; p < n; p++) {
    const keep = 1 - state.resist[p];
    state.water[p] = spec.water * keep;
    state.sat[p] = spec.sat * keep;
  }
  state.activeTiles.fill(preset === 'dry' ? 0 : 1);
}

/**
 * Seed the settled `dep` layer from an existing studio RGBA painting (e.g. from Photo Studio)
 * so the user can paint live wet washes or Neocolor II layers on top of it.
 */
export function seedLiveStateFromRgba(
  state: LiveWatercolorState,
  rgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  paperHex: string,
  staining = 0.55
): void {
  clearLiveWatercolorState(state);
  const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);
  const paperLum = Math.max(1, 0.2126 * pr + 0.7152 * pg + 0.0722 * pb);
  const scratchK = new Float32Array(FAST_BANDS);
  const { simWidth, simHeight } = state;

  for (let sy = 0; sy < simHeight; sy++) {
    const y = clamp(Math.floor(((sy + 0.5) * srcHeight) / simHeight), 0, srcHeight - 1);
    const sRow = sy * simWidth;
    for (let sx = 0; sx < simWidth; sx++) {
      const x = clamp(Math.floor(((sx + 0.5) * srcWidth) / simWidth), 0, srcWidth - 1);
      const o = (y * srcWidth + x) * 4;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      const dr = Math.abs(pr - r);
      const dg = Math.abs(pg - g);
      const db = Math.abs(pb - b);
      const diff = (dr + dg + db) / (3 * 255);
      if (diff < 0.015) continue;

      const pixLum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const darkness = clamp(1 - pixLum / paperLum, 0, 1);
      const mass = clamp(diff * 1.45 + darkness * 0.65, 0.02, 1.35);
      const p = sRow + sx;
      rgbBytesToK8(r, g, b, 1.0, scratchK, 0);
      state.depMass[p] = mass;
      const kOff = p * FAST_BANDS;
      for (let band = 0; band < FAST_BANDS; band++) {
        state.depK8[kOff + band] = scratchK[band] * mass;
      }
      state.depOpacity[p] = 0.28;
      state.depStaining[p] = staining;
      state.depGranulation[p] = 0.22;
    }
  }
}

// ── Helper: Mass-Weighted Layer Blending ──────────────────────────────────────

function addPigmentToDry(
  state: LiveWatercolorState,
  p: number,
  addMass: number,
  pigmentK8: Float32Array,
  pressure: number,
  spec: LivePigmentSpec
): void {
  if (addMass <= 1e-6) return;
  const prev = state.dryMass[p];
  const next = prev + addMass;
  const inv = 1 / next;
  const kOff = p * FAST_BANDS;
  for (let b = 0; b < FAST_BANDS; b++) {
    state.dryK8[kOff + b] += pigmentK8[b] * addMass;
  }
  state.dryMass[p] = next;
  state.dryPressure[p] = (state.dryPressure[p] * prev + pressure * addMass) * inv;
  state.dryOpacity[p] = (state.dryOpacity[p] * prev + spec.opacity * addMass) * inv;
  state.drySolubility[p] = (state.drySolubility[p] * prev + spec.solubility * addMass) * inv;
  state.dryStaining[p] = (state.dryStaining[p] * prev + spec.staining * addMass) * inv;
  state.dryGranulation[p] = (state.dryGranulation[p] * prev + spec.granulation * addMass) * inv;
}

function addPigmentToSusp(
  state: LiveWatercolorState,
  p: number,
  addMass: number,
  pigmentK8: Float32Array,
  opacity: number,
  staining: number,
  granulation: number
): void {
  if (addMass <= 1e-6) return;
  const prev = state.suspMass[p];
  const next = prev + addMass;
  const inv = 1 / next;
  const kOff = p * FAST_BANDS;
  for (let b = 0; b < FAST_BANDS; b++) {
    state.suspK8[kOff + b] += pigmentK8[b] * addMass;
  }
  state.suspMass[p] = next;
  state.suspOpacity[p] = (state.suspOpacity[p] * prev + opacity * addMass) * inv;
  state.suspStaining[p] = (state.suspStaining[p] * prev + staining * addMass) * inv;
  state.suspGranulation[p] = (state.suspGranulation[p] * prev + granulation * addMass) * inv;
}

function addPigmentToDep(
  state: LiveWatercolorState,
  p: number,
  addMass: number,
  k8Src: Float32Array,
  k8Offset: number,
  srcMassScale: number,
  opacity: number,
  staining: number,
  granulation: number
): void {
  if (addMass <= 1e-6) return;
  const prev = state.depMass[p];
  const next = prev + addMass;
  const inv = 1 / next;
  const kOff = p * FAST_BANDS;
  for (let b = 0; b < FAST_BANDS; b++) {
    state.depK8[kOff + b] += k8Src[k8Offset + b] * srcMassScale;
  }
  state.depMass[p] = next;
  state.depOpacity[p] = (state.depOpacity[p] * prev + opacity * addMass) * inv;
  state.depStaining[p] = (state.depStaining[p] * prev + staining * addMass) * inv;
  state.depGranulation[p] = (state.depGranulation[p] * prev + granulation * addMass) * inv;
}

// ── Sparse 32×32 Sim-Tile Undo Engine ─────────────────────────────────────────

export interface LiveTileSlice {
  tx: number;
  ty: number;
  x0: number;
  y0: number;
  w: number;
  h: number;
  resist: Float32Array;
  water: Float32Array;
  sat: Float32Array;
  agitation: Float32Array;
  dryMass: Float32Array;
  dryK8: Float32Array;
  dryPressure: Float32Array;
  dryOpacity: Float32Array;
  drySolubility: Float32Array;
  dryStaining: Float32Array;
  dryGranulation: Float32Array;
  suspMass: Float32Array;
  suspK8: Float32Array;
  suspOpacity: Float32Array;
  suspStaining: Float32Array;
  suspGranulation: Float32Array;
  depMass: Float32Array;
  depK8: Float32Array;
  depOpacity: Float32Array;
  depStaining: Float32Array;
  depGranulation: Float32Array;
}

export interface LiveTileCowSnapshot {
  tilesX: number;
  tilesY: number;
  tileSize: number;
  tiles: Map<number, LiveTileSlice>;
}

export interface LiveTiledPatch {
  tiles: Map<number, LiveTileSlice>;
  byteLength: number;
}

export interface LiveUndoEntry {
  before: LiveTiledPatch;
  after: LiveTiledPatch;
  byteLength: number;
}

export const LIVE_UNDO_MAX_BYTES = 64 * 1024 * 1024;

function captureLiveTile(state: LiveWatercolorState, tx: number, ty: number): LiveTileSlice {
  const { tileSize, simWidth, simHeight } = state;
  const x0 = tx * tileSize;
  const y0 = ty * tileSize;
  const w = Math.min(tileSize, simWidth - x0);
  const h = Math.min(tileSize, simHeight - y0);
  const n = w * h;

  const slice: LiveTileSlice = {
    tx,
    ty,
    x0,
    y0,
    w,
    h,
    resist: new Float32Array(n),
    water: new Float32Array(n),
    sat: new Float32Array(n),
    agitation: new Float32Array(n),
    dryMass: new Float32Array(n),
    dryK8: new Float32Array(n * FAST_BANDS),
    dryPressure: new Float32Array(n),
    dryOpacity: new Float32Array(n),
    drySolubility: new Float32Array(n),
    dryStaining: new Float32Array(n),
    dryGranulation: new Float32Array(n),
    suspMass: new Float32Array(n),
    suspK8: new Float32Array(n * FAST_BANDS),
    suspOpacity: new Float32Array(n),
    suspStaining: new Float32Array(n),
    suspGranulation: new Float32Array(n),
    depMass: new Float32Array(n),
    depK8: new Float32Array(n * FAST_BANDS),
    depOpacity: new Float32Array(n),
    depStaining: new Float32Array(n),
    depGranulation: new Float32Array(n),
  };

  for (let ly = 0; ly < h; ly++) {
    const srcOff = (y0 + ly) * simWidth + x0;
    const dstOff = ly * w;
    slice.resist.set(state.resist.subarray(srcOff, srcOff + w), dstOff);
    slice.water.set(state.water.subarray(srcOff, srcOff + w), dstOff);
    slice.sat.set(state.sat.subarray(srcOff, srcOff + w), dstOff);
    slice.agitation.set(state.agitation.subarray(srcOff, srcOff + w), dstOff);
    slice.dryMass.set(state.dryMass.subarray(srcOff, srcOff + w), dstOff);
    slice.dryK8.set(
      state.dryK8.subarray(srcOff * FAST_BANDS, (srcOff + w) * FAST_BANDS),
      dstOff * FAST_BANDS
    );
    slice.dryPressure.set(state.dryPressure.subarray(srcOff, srcOff + w), dstOff);
    slice.dryOpacity.set(state.dryOpacity.subarray(srcOff, srcOff + w), dstOff);
    slice.drySolubility.set(state.drySolubility.subarray(srcOff, srcOff + w), dstOff);
    slice.dryStaining.set(state.dryStaining.subarray(srcOff, srcOff + w), dstOff);
    slice.dryGranulation.set(state.dryGranulation.subarray(srcOff, srcOff + w), dstOff);
    slice.suspMass.set(state.suspMass.subarray(srcOff, srcOff + w), dstOff);
    slice.suspK8.set(
      state.suspK8.subarray(srcOff * FAST_BANDS, (srcOff + w) * FAST_BANDS),
      dstOff * FAST_BANDS
    );
    slice.suspOpacity.set(state.suspOpacity.subarray(srcOff, srcOff + w), dstOff);
    slice.suspStaining.set(state.suspStaining.subarray(srcOff, srcOff + w), dstOff);
    slice.suspGranulation.set(state.suspGranulation.subarray(srcOff, srcOff + w), dstOff);
    slice.depMass.set(state.depMass.subarray(srcOff, srcOff + w), dstOff);
    slice.depK8.set(
      state.depK8.subarray(srcOff * FAST_BANDS, (srcOff + w) * FAST_BANDS),
      dstOff * FAST_BANDS
    );
    slice.depOpacity.set(state.depOpacity.subarray(srcOff, srcOff + w), dstOff);
    slice.depStaining.set(state.depStaining.subarray(srcOff, srcOff + w), dstOff);
    slice.depGranulation.set(state.depGranulation.subarray(srcOff, srcOff + w), dstOff);
  }
  return slice;
}

function estimateLiveTileBytes(s: LiveTileSlice): number {
  // 18 single float buffers + 3 * 8 K8 buffers = 42 floats * 4 bytes = 168 bytes/sim-px
  return s.w * s.h * 168;
}

export function createLiveCowSnapshot(state: LiveWatercolorState): LiveTileCowSnapshot {
  return {
    tilesX: state.tilesX,
    tilesY: state.tilesY,
    tileSize: state.tileSize,
    tiles: new Map(),
  };
}

export function captureLiveCowTilesForSimRect(
  state: LiveWatercolorState,
  cow: LiveTileCowSnapshot,
  simRect: LiveDirtyRect
): void {
  const tx0 = clamp(Math.floor(simRect.x0 / state.tileSize), 0, state.tilesX - 1);
  const ty0 = clamp(Math.floor(simRect.y0 / state.tileSize), 0, state.tilesY - 1);
  const tx1 = clamp(Math.floor(simRect.x1 / state.tileSize), 0, state.tilesX - 1);
  const ty1 = clamp(Math.floor(simRect.y1 / state.tileSize), 0, state.tilesY - 1);

  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const id = ty * state.tilesX + tx;
      if (cow.tiles.has(id)) continue;
      cow.tiles.set(id, captureLiveTile(state, tx, ty));
    }
  }
}

export function captureAllActiveOrNonEmptyTiles(state: LiveWatercolorState): LiveTiledPatch {
  const tiles = new Map<number, LiveTileSlice>();
  let byteLength = 0;
  for (let ty = 0; ty < state.tilesY; ty++) {
    for (let tx = 0; tx < state.tilesX; tx++) {
      const id = ty * state.tilesX + tx;
      const slice = captureLiveTile(state, tx, ty);
      tiles.set(id, slice);
      byteLength += estimateLiveTileBytes(slice);
    }
  }
  return { tiles, byteLength };
}

export function finalizeLivePatchFromCow(cow: LiveTileCowSnapshot): LiveTiledPatch {
  let byteLength = 0;
  for (const s of cow.tiles.values()) byteLength += estimateLiveTileBytes(s);
  return { tiles: new Map(cow.tiles), byteLength };
}

export function captureLiveAfterPatch(
  state: LiveWatercolorState,
  before: LiveTiledPatch
): LiveTiledPatch {
  const tiles = new Map<number, LiveTileSlice>();
  let byteLength = 0;
  for (const [id, bSlice] of before.tiles.entries()) {
    const aSlice = captureLiveTile(state, bSlice.tx, bSlice.ty);
    tiles.set(id, aSlice);
    byteLength += estimateLiveTileBytes(aSlice);
  }
  return { tiles, byteLength };
}

export function restoreLiveTiledPatch(state: LiveWatercolorState, patch: LiveTiledPatch): void {
  const { simWidth } = state;
  for (const s of patch.tiles.values()) {
    for (let ly = 0; ly < s.h; ly++) {
      const dstOff = (s.y0 + ly) * simWidth + s.x0;
      const srcOff = ly * s.w;
      state.resist.set(s.resist.subarray(srcOff, srcOff + s.w), dstOff);
      state.water.set(s.water.subarray(srcOff, srcOff + s.w), dstOff);
      state.sat.set(s.sat.subarray(srcOff, srcOff + s.w), dstOff);
      state.agitation.set(s.agitation.subarray(srcOff, srcOff + s.w), dstOff);
      state.dryMass.set(s.dryMass.subarray(srcOff, srcOff + s.w), dstOff);
      state.dryK8.set(
        s.dryK8.subarray(srcOff * FAST_BANDS, (srcOff + s.w) * FAST_BANDS),
        dstOff * FAST_BANDS
      );
      state.dryPressure.set(s.dryPressure.subarray(srcOff, srcOff + s.w), dstOff);
      state.dryOpacity.set(s.dryOpacity.subarray(srcOff, srcOff + s.w), dstOff);
      state.drySolubility.set(s.drySolubility.subarray(srcOff, srcOff + s.w), dstOff);
      state.dryStaining.set(s.dryStaining.subarray(srcOff, srcOff + s.w), dstOff);
      state.dryGranulation.set(s.dryGranulation.subarray(srcOff, srcOff + s.w), dstOff);
      state.suspMass.set(s.suspMass.subarray(srcOff, srcOff + s.w), dstOff);
      state.suspK8.set(
        s.suspK8.subarray(srcOff * FAST_BANDS, (srcOff + s.w) * FAST_BANDS),
        dstOff * FAST_BANDS
      );
      state.suspOpacity.set(s.suspOpacity.subarray(srcOff, srcOff + s.w), dstOff);
      state.suspStaining.set(s.suspStaining.subarray(srcOff, srcOff + s.w), dstOff);
      state.suspGranulation.set(s.suspGranulation.subarray(srcOff, srcOff + s.w), dstOff);
      state.depMass.set(s.depMass.subarray(srcOff, srcOff + s.w), dstOff);
      state.depK8.set(
        s.depK8.subarray(srcOff * FAST_BANDS, (srcOff + s.w) * FAST_BANDS),
        dstOff * FAST_BANDS
      );
      state.depOpacity.set(s.depOpacity.subarray(srcOff, srcOff + s.w), dstOff);
      state.depStaining.set(s.depStaining.subarray(srcOff, srcOff + s.w), dstOff);
      state.depGranulation.set(s.depGranulation.subarray(srcOff, srcOff + s.w), dstOff);
    }
  }
}

export function trimLiveUndoStack(
  stack: LiveUndoEntry[],
  maxBytes = LIVE_UNDO_MAX_BYTES
): LiveUndoEntry[] {
  let total = stack.reduce((acc, e) => acc + e.byteLength, 0);
  if (total <= maxBytes) return stack;
  const copy = [...stack];
  while (copy.length > 1 && total > maxBytes) {
    const dropped = copy.shift()!;
    total -= dropped.byteLength;
  }
  return copy;
}

// ── Brush & Neocolor II Stroke Application ────────────────────────────────────

const STROKE_K8_SCRATCH = new Float32Array(FAST_BANDS);

/**
 * Apply one interactive stroke segment in FULL-resolution canvas coordinates
 * onto the simulation grid, optionally recording sparse COW tiles for undo.
 * Returns the modified simulation dirty rect.
 */
export function applyLiveStrokeSegment(
  state: LiveWatercolorState,
  x0Full: number,
  y0Full: number,
  x1Full: number,
  y1Full: number,
  opts: LiveStrokeOptions,
  cow?: LiveTileCowSnapshot
): LiveDirtyRect {
  const { simWidth, simHeight, simScale } = state;
  const sx0 = x0Full / simScale;
  const sy0 = y0Full / simScale;
  const sx1 = x1Full / simScale;
  const sy1 = y1Full / simScale;
  const rad = Math.max(1.0, opts.radiusFullPx / simScale);

  const pad = Math.ceil(rad) + 2;
  const dirty: LiveDirtyRect = {
    x0: clamp(Math.floor(Math.min(sx0, sx1) - pad), 0, simWidth - 1),
    y0: clamp(Math.floor(Math.min(sy0, sy1) - pad), 0, simHeight - 1),
    x1: clamp(Math.ceil(Math.max(sx0, sx1) + pad), 0, simWidth - 1),
    y1: clamp(Math.ceil(Math.max(sy0, sy1) + pad), 0, simHeight - 1),
  };

  if (cow) {
    captureLiveCowTilesForSimRect(state, cow, dirty);
  }

  const pigment = opts.pigment;
  if (pigment) {
    rgbBytesToK8(pigment.r, pigment.g, pigment.b, 1.0, STROKE_K8_SCRATCH, 0);
  }

  const dx = sx1 - sx0;
  const dy = sy1 - sy0;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(dist / Math.max(0.85, rad * 0.35)));
  const pressure = clamp(opts.pressure, 0.05, 1.0);
  const waterLoad = clamp(opts.waterLoad, 0.05, 1.0);
  const agitation = clamp(opts.agitation, 0, 1.0);
  const invRad = 1 / Math.max(1e-4, rad);

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 1 : s / steps;
    const cx = sx0 + dx * t;
    const cy = sy0 + dy * t;
    const bx0 = clamp(Math.floor(cx - rad - 1), 0, simWidth - 1);
    const by0 = clamp(Math.floor(cy - rad - 1), 0, simHeight - 1);
    const bx1 = clamp(Math.ceil(cx + rad + 1), 0, simWidth - 1);
    const by1 = clamp(Math.ceil(cy + rad + 1), 0, simHeight - 1);

    for (let y = by0; y <= by1; y++) {
      const row = y * simWidth;
      const wy = y - cy;
      for (let x = bx0; x <= bx1; x++) {
        const wx = x - cx;
        const rNorm = Math.hypot(wx, wy) * invRad;
        if (rNorm >= 1) continue;

        const falloff = (1 - rNorm * rNorm) * (1 - rNorm * rNorm);
        const p = row + x;
        const ph = state.height[p];
        const resist = state.resist[p];

        if (opts.tool === 'resist') {
          const target = opts.resistAdd !== false ? 1 : 0;
          const toothCatch = opts.resistAdd !== false ? clamp((ph - 0.18 + pressure * 0.45) * 1.4, 0.15, 1) : 1;
          const a = clamp(falloff * pressure * toothCatch * 1.25, 0, 1);
          state.resist[p] = state.resist[p] * (1 - a) + target * a;
          if (state.resist[p] > 0.75) {
            state.water[p] *= 1 - state.resist[p] * 0.5;
          }
          continue;
        }

        if (opts.tool === 'dry-stick' && pigment) {
          // Neocolor II dry wax catches paper peaks at light pressure, fills valleys at heavy pressure
          const toothThreshold = Math.max(0.02, 0.62 - pressure * 0.58);
          const toothCatch = clamp((ph - toothThreshold) / Math.max(0.15, 1 - toothThreshold), 0, 1);
          const grainJitter = 0.8 + hash01(x, y, state.seed + 71) * 0.4;
          const deposit = falloff * (0.14 + pressure * pressure * 0.86) * toothCatch * grainJitter * 0.55;
          if (deposit <= 1e-4) continue;

          // Section 14 #2: Drawing into wet paper turns lines immediately soft, rich & dense!
          const curWet = state.water[p] + state.sat[p] * 0.65;
          if (curWet > 0.08 && resist < 0.85) {
            const wetTransfer = clamp(curWet * pigment.solubility * 0.85, 0.15, 0.88);
            const toSusp = deposit * 1.35 * wetTransfer;
            const toDry = deposit * (1 - wetTransfer * 0.7);
            addPigmentToSusp(
              state,
              p,
              toSusp,
              STROKE_K8_SCRATCH,
              pigment.opacity * 0.65,
              Math.min(1, pigment.staining + 0.18), // wet-paper lines are harder to move afterwards
              pigment.granulation
            );
            addPigmentToDry(state, p, toDry, STROKE_K8_SCRATCH, pressure, pigment);
          } else {
            addPigmentToDry(state, p, deposit, STROKE_K8_SCRATCH, pressure, pigment);
          }
          continue;
        }

        const waterAccept = 1 - resist;
        if (waterAccept <= 0.05) continue;

        if (opts.tool === 'wet-brush') {
          const wAdd = falloff * waterLoad * (0.28 + 0.55 * pressure) * waterAccept;
          state.water[p] = clamp(state.water[p] + wAdd, 0, 1.35);
          state.agitation[p] = clamp(Math.max(state.agitation[p], falloff * agitation * pressure), 0, 1.0);
        } else if (opts.tool === 'wash-brush' && pigment) {
          const wAdd = falloff * waterLoad * 0.42 * waterAccept;
          state.water[p] = clamp(state.water[p] + wAdd, 0, 1.35);
          state.agitation[p] = clamp(Math.max(state.agitation[p], falloff * agitation * 0.45), 0, 1.0);
          const massAdd = falloff * pressure * (0.14 + (1 - waterLoad * 0.5) * 0.34) * waterAccept;
          addPigmentToSusp(
            state,
            p,
            massAdd,
            STROKE_K8_SCRATCH,
            pigment.opacity,
            pigment.staining,
            pigment.granulation
          );
        } else if (opts.tool === 'water-drop') {
          // Concentrated water bead with subtle organic perimeter noise for irregular blooms
          const jitter = 0.82 + hash01(x, y, state.seed + 193) * 0.36;
          const wAdd = falloff * waterLoad * 0.92 * jitter * waterAccept;
          state.water[p] = clamp(state.water[p] + wAdd, 0, 1.45);
          state.agitation[p] = clamp(Math.max(state.agitation[p], falloff * 0.32), 0, 1.0);
        } else if (opts.tool === 'lift') {
          // Thirsty brush absorbs surface water, removes suspended pigment, and gently lifts low-staining dep
          const absorbFrac = clamp(falloff * pressure * 0.65, 0, 0.88);
          state.water[p] *= 1 - absorbFrac;
          if (state.suspMass[p] > 1e-6) {
            const keepS = 1 - absorbFrac * 0.82;
            state.suspMass[p] *= keepS;
            const kOff = p * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) state.suspK8[kOff + b] *= keepS;
          }
          if (state.depMass[p] > 1e-6) {
            const liftResist = clamp(state.depStaining[p], 0, 0.95);
            const liftFrac = clamp(falloff * pressure * 0.42 * (1 - liftResist * 0.88), 0, 0.62);
            const keepD = 1 - liftFrac;
            state.depMass[p] *= keepD;
            const kOff = p * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) state.depK8[kOff + b] *= keepD;
          }
        }
      }
    }
  }

  return dirty;
}

// ── 6-Stage Physical Time Stepper ─────────────────────────────────────────────

/**
 * Advance the watercolor & Neocolor II physical simulation by `steps` discrete time steps.
 * Strictly updates only active wet tiles + a 1-tile border, and returns live telemetry.
 */
export function stepLiveWatercolorSim(
  state: LiveWatercolorState,
  controls: LiveWatercolorControlsState,
  config: LiveWatercolorPhysicsConfig = DEFAULT_LIVE_PHYSICS_CONFIG,
  steps = 1
): LiveSimTelemetry {
  const {
    simWidth: w,
    simHeight: h,
    tileSize,
    tilesX,
    tilesY,
    activeTiles,
    dilatedTiles,
    height: paperH,
    resist,
    water,
    sat,
    agitation,
    dryMass,
    dryK8,
    dryPressure,
    dryOpacity,
    drySolubility,
    dryStaining,
    dryGranulation,
    suspMass,
    suspK8,
    suspOpacity,
    suspStaining,
    suspGranulation,
    depMass,
    depK8,
    depOpacity,
    depStaining,
    depGranulation,
    boundaryProx,
    nxtWater,
    nxtSat,
    nxtSuspMass,
    nxtSuspK8,
    nxtSuspOpacity,
    nxtSuspStaining,
    nxtSuspGranulation,
  } = state;

  const { gx, gy } = resolveTiltVector(controls.tiltDeg, controls.tiltDirection);
  const absorbency = clamp(controls.absorbency, 0.05, 1.0);
  const dryingSpeed = Math.max(0, controls.dryingSpeed);
  const wetTh = config.wetThreshold;
  const satTh = config.satThreshold;

  let lastActiveTileCount = 0;
  let lastMaxWater = 0;
  let lastMaxSat = 0;

  for (let iter = 0; iter < steps; iter++) {
    // ── Mark active wet tiles + 1-tile border ────────────────────────────────
    activeTiles.fill(0);
    lastActiveTileCount = 0;
    lastMaxWater = 0;
    lastMaxSat = 0;

    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        let tileHot = false;
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const wv = water[p];
            const sv = sat[p];
            if (wv > lastMaxWater) lastMaxWater = wv;
            if (sv > lastMaxSat) lastMaxSat = sv;
            if (wv > wetTh || sv > satTh || suspMass[p] > 1e-5 || agitation[p] > 1e-4) {
              tileHot = true;
            }
          }
        }
        if (tileHot) {
          activeTiles[ty * tilesX + tx] = 1;
          lastActiveTileCount++;
        }
      }
    }

    if (lastActiveTileCount === 0) break;

    // Dilate active tile mask by a 1-tile border so boundary cells and fluxes stay exact
    dilatedTiles.fill(0);
    for (let ty = 0; ty < tilesY; ty++) {
      for (let tx = 0; tx < tilesX; tx++) {
        if (!activeTiles[ty * tilesX + tx]) continue;
        const ny0 = Math.max(0, ty - 1);
        const ny1 = Math.min(tilesY - 1, ty + 1);
        const nx0 = Math.max(0, tx - 1);
        const nx1 = Math.min(tilesX - 1, tx + 1);
        for (let ny = ny0; ny <= ny1; ny++) {
          const tRow = ny * tilesX;
          for (let nx = nx0; nx <= nx1; nx++) {
            dilatedTiles[tRow + nx] = 1;
          }
        }
      }
    }

    // ── STAGE 1: DISSOLVE (dry -> susp) ──────────────────────────────────────
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!activeTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const wv = water[p];
            const dMass = dryMass[p];
            if (wv <= wetTh || dMass <= 1e-6) continue;

            const sol = drySolubility[p];
            if (sol <= 1e-4) continue;

            const waterFactor = clamp(wv / 0.25, 0, 1);
            const agFactor = 1 + agitation[p] * config.agitationDissolveGain;
            // Heavy pressure wax resists dissolving unless heavily agitated/scrubbed
            const pressResist = Math.pow(clamp(dryPressure[p], 0, 1), 1.35) * config.heavyPressureResist;
            const agRelief = clamp(agitation[p] * 0.55, 0, 0.55);
            const pressureFactor = clamp(1 - pressResist * (1 - agRelief), 0.08, 1);

            const dissolveFrac = clamp(
              config.baseDissolveRate * waterFactor * sol * agFactor * pressureFactor,
              0,
              0.75
            );
            const moved = dMass * dissolveFrac;
            if (moved <= 1e-7) continue;

            const ratio = moved / dMass;
            const keep = 1 - ratio;
            const kOff = p * FAST_BANDS;

            const prevS = suspMass[p];
            const nextS = prevS + moved;
            const invS = 1 / nextS;
            for (let b = 0; b < FAST_BANDS; b++) {
              const dk = dryK8[kOff + b] * ratio;
              dryK8[kOff + b] *= keep;
              suspK8[kOff + b] += dk;
            }
            dryMass[p] = dMass - moved;
            suspMass[p] = nextS;
            suspOpacity[p] = (suspOpacity[p] * prevS + dryOpacity[p] * 0.65 * moved) * invS;
            suspStaining[p] = (suspStaining[p] * prevS + dryStaining[p] * moved) * invS;
            suspGranulation[p] = (suspGranulation[p] * prevS + dryGranulation[p] * moved) * invS;
          }
        }
      }
    }

    // ── Precompute wet boundary proximity & zero next buffers on dilated tiles ─
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            nxtWater[p] = 0;
            nxtSuspMass[p] = 0;
            nxtSuspOpacity[p] = 0;
            nxtSuspStaining[p] = 0;
            nxtSuspGranulation[p] = 0;
            const kOff = p * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[kOff + b] = 0;

            const wv = water[p];
            if (wv <= wetTh) {
              boundaryProx[p] = 0;
            } else {
              const wL = x > 0 ? water[p - 1] : 0;
              const wR = x + 1 < w ? water[p + 1] : 0;
              const wU = y > 0 ? water[p - w] : 0;
              const wD = y + 1 < h ? water[p + w] : 0;
              const minNb = Math.min(wL, wR, wU, wD);
              boundaryProx[p] = clamp((wv - minNb) * 1.8, 0, 1);
            }
          }
        }
      }
    }

    // ── STAGE 2: FLOW (water downhill + tilt + coffee-ring + bloom push carrying susp) ─
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const wv = water[p];
            const sm = suspMass[p];
            const kOff = p * FAST_BANDS;

            if (wv <= wetTh || resist[p] > 0.92) {
              nxtWater[p] += wv;
              if (sm > 1e-7) {
                nxtSuspMass[p] += sm;
                nxtSuspOpacity[p] += suspOpacity[p] * sm;
                nxtSuspStaining[p] += suspStaining[p] * sm;
                nxtSuspGranulation[p] += suspGranulation[p] * sm;
                for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[kOff + b] += suspK8[kOff + b];
              }
              continue;
            }

            const ph = paperH[p];
            const headP = wv * config.depthHeadGain + ph * config.heightSlopeGain;

            let fL = 0;
            let fR = 0;
            let fU = 0;
            let fD = 0;

            // Only flow into neighbors that are already wet OR damp (dry paper pins the contact line!)
            if (x > 0) {
              const nb = p - 1;
              const nbAccept = 1 - resist[nb];
              if (nbAccept > 0.05 && (water[nb] > wetTh || sat[nb] > satTh)) {
                const headNb = water[nb] * config.depthHeadGain + paperH[nb] * config.heightSlopeGain;
                const dh = headP - headNb - gx * config.tiltGravityGain;
                const evapPull = dryingSpeed > 0 ? boundaryProx[nb] * config.edgeEvapPullGain * Math.min(1.5, dryingSpeed) : 0;
                const bloomPush = sat[nb] > satTh && wv > water[nb] + 0.12 ? (wv - water[nb]) * config.bloomPushGain : 0;
                fL = nbAccept * Math.max(0, dh + evapPull + bloomPush);
              }
            }
            if (x + 1 < w) {
              const nb = p + 1;
              const nbAccept = 1 - resist[nb];
              if (nbAccept > 0.05 && (water[nb] > wetTh || sat[nb] > satTh)) {
                const headNb = water[nb] * config.depthHeadGain + paperH[nb] * config.heightSlopeGain;
                const dh = headP - headNb + gx * config.tiltGravityGain;
                const evapPull = dryingSpeed > 0 ? boundaryProx[nb] * config.edgeEvapPullGain * Math.min(1.5, dryingSpeed) : 0;
                const bloomPush = sat[nb] > satTh && wv > water[nb] + 0.12 ? (wv - water[nb]) * config.bloomPushGain : 0;
                fR = nbAccept * Math.max(0, dh + evapPull + bloomPush);
              }
            }
            if (y > 0) {
              const nb = p - w;
              const nbAccept = 1 - resist[nb];
              if (nbAccept > 0.05 && (water[nb] > wetTh || sat[nb] > satTh)) {
                const headNb = water[nb] * config.depthHeadGain + paperH[nb] * config.heightSlopeGain;
                const dh = headP - headNb - gy * config.tiltGravityGain;
                const evapPull = dryingSpeed > 0 ? boundaryProx[nb] * config.edgeEvapPullGain * Math.min(1.5, dryingSpeed) : 0;
                const bloomPush = sat[nb] > satTh && wv > water[nb] + 0.12 ? (wv - water[nb]) * config.bloomPushGain : 0;
                fU = nbAccept * Math.max(0, dh + evapPull + bloomPush);
              }
            }
            if (y + 1 < h) {
              const nb = p + w;
              const nbAccept = 1 - resist[nb];
              if (nbAccept > 0.05 && (water[nb] > wetTh || sat[nb] > satTh)) {
                const headNb = water[nb] * config.depthHeadGain + paperH[nb] * config.heightSlopeGain;
                const dh = headP - headNb + gy * config.tiltGravityGain;
                const evapPull = dryingSpeed > 0 ? boundaryProx[nb] * config.edgeEvapPullGain * Math.min(1.5, dryingSpeed) : 0;
                const bloomPush = sat[nb] > satTh && wv > water[nb] + 0.12 ? (wv - water[nb]) * config.bloomPushGain : 0;
                fD = nbAccept * Math.max(0, dh + evapPull + bloomPush);
              }
            }

            const sumF = fL + fR + fU + fD;
            if (sumF <= 1e-7) {
              nxtWater[p] += wv;
              if (sm > 1e-7) {
                nxtSuspMass[p] += sm;
                nxtSuspOpacity[p] += suspOpacity[p] * sm;
                nxtSuspStaining[p] += suspStaining[p] * sm;
                nxtSuspGranulation[p] += suspGranulation[p] * sm;
                for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[kOff + b] += suspK8[kOff + b];
              }
              continue;
            }

            // Clamp total outflow so neither water nor pigment can ever go negative
            const rawOutW = Math.min(wv * config.maxWaterOutflowFrac, sumF * config.flowRate * Math.min(1, wv + 0.25));
            const outWFrac = rawOutW / Math.max(1e-7, wv);
            const rimPin = dryingSpeed > 0 ? 1 - boundaryProx[p] * config.rimPinStrength : 1;
            const granTrap = 1 - clamp((1 - ph) * suspGranulation[p] * 0.6, 0, 0.65);
            const outPFrac = clamp(outWFrac * rimPin * granTrap, 0, config.maxPigmentOutflowFrac);

            const keepW = 1 - outWFrac;
            const keepP = 1 - outPFrac;
            nxtWater[p] += wv * keepW;

            const hasM = sm > 1e-7;
            if (hasM) {
              const smKeep = sm * keepP;
              nxtSuspMass[p] += smKeep;
              nxtSuspOpacity[p] += suspOpacity[p] * smKeep;
              nxtSuspStaining[p] += suspStaining[p] * smKeep;
              nxtSuspGranulation[p] += suspGranulation[p] * smKeep;
              for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[kOff + b] += suspK8[kOff + b] * keepP;
            }

            const invSum = 1 / sumF;
            const wScale = wv * outWFrac * invSum;
            const pScale = outPFrac * invSum;

            if (fL > 0) {
              const nb = p - 1;
              nxtWater[nb] += fL * wScale;
              if (hasM) {
                const frac = fL * pScale;
                const dm = sm * frac;
                nxtSuspMass[nb] += dm;
                nxtSuspOpacity[nb] += suspOpacity[p] * dm;
                nxtSuspStaining[nb] += suspStaining[p] * dm;
                nxtSuspGranulation[nb] += suspGranulation[p] * dm;
                const nbOff = nb * FAST_BANDS;
                for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[nbOff + b] += suspK8[kOff + b] * frac;
              }
            }
            if (fR > 0) {
              const nb = p + 1;
              nxtWater[nb] += fR * wScale;
              if (hasM) {
                const frac = fR * pScale;
                const dm = sm * frac;
                nxtSuspMass[nb] += dm;
                nxtSuspOpacity[nb] += suspOpacity[p] * dm;
                nxtSuspStaining[nb] += suspStaining[p] * dm;
                nxtSuspGranulation[nb] += suspGranulation[p] * dm;
                const nbOff = nb * FAST_BANDS;
                for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[nbOff + b] += suspK8[kOff + b] * frac;
              }
            }
            if (fU > 0) {
              const nb = p - w;
              nxtWater[nb] += fU * wScale;
              if (hasM) {
                const frac = fU * pScale;
                const dm = sm * frac;
                nxtSuspMass[nb] += dm;
                nxtSuspOpacity[nb] += suspOpacity[p] * dm;
                nxtSuspStaining[nb] += suspStaining[p] * dm;
                nxtSuspGranulation[nb] += suspGranulation[p] * dm;
                const nbOff = nb * FAST_BANDS;
                for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[nbOff + b] += suspK8[kOff + b] * frac;
              }
            }
            if (fD > 0) {
              const nb = p + w;
              nxtWater[nb] += fD * wScale;
              if (hasM) {
                const frac = fD * pScale;
                const dm = sm * frac;
                nxtSuspMass[nb] += dm;
                nxtSuspOpacity[nb] += suspOpacity[p] * dm;
                nxtSuspStaining[nb] += suspStaining[p] * dm;
                nxtSuspGranulation[nb] += suspGranulation[p] * dm;
                const nbOff = nb * FAST_BANDS;
                for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[nbOff + b] += suspK8[kOff + b] * frac;
              }
            }
          }
        }
      }
    }

    // Commit Stage 2 buffers back to state (normalizing mass-weighted properties)
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            water[p] = nxtWater[p];
            const sm = nxtSuspMass[p];
            suspMass[p] = sm;
            const kOff = p * FAST_BANDS;
            if (sm > 1e-7) {
              const inv = 1 / sm;
              suspOpacity[p] = nxtSuspOpacity[p] * inv;
              suspStaining[p] = nxtSuspStaining[p] * inv;
              suspGranulation[p] = nxtSuspGranulation[p] * inv;
              for (let b = 0; b < FAST_BANDS; b++) suspK8[kOff + b] = nxtSuspK8[kOff + b];
            } else {
              suspMass[p] = 0;
              suspOpacity[p] = 0;
              suspStaining[p] = 0;
              suspGranulation[p] = 0;
              for (let b = 0; b < FAST_BANDS; b++) suspK8[kOff + b] = 0;
            }
          }
        }
      }
    }

    // ── STAGE 3: DIFFUSE (conservative wet-neighbor exchange of susp) ────────
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const sm = suspMass[p];
            nxtSuspMass[p] = sm;
            nxtSuspOpacity[p] = suspOpacity[p] * sm;
            nxtSuspStaining[p] = suspStaining[p] * sm;
            nxtSuspGranulation[p] = suspGranulation[p] * sm;
            const kOff = p * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtSuspK8[kOff + b] = suspK8[kOff + b];
          }
        }
      }
    }

    const diffRate = clamp(config.diffusionRate, 0, 0.22);
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!activeTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const wP = water[p];
            if (wP <= wetTh || resist[p] > 0.92) continue;
            const mP = suspMass[p];
            const kP = p * FAST_BANDS;

            // Exchange with right neighbor (p, p+1) and bottom neighbor (p, p+w) symmetrically
            if (x + 1 < w) {
              const q = p + 1;
              const wQ = water[q];
              if (wQ > wetTh && resist[q] <= 0.92) {
                const mQ = suspMass[q];
                if (mP > 1e-7 || mQ > 1e-7) {
                  const link = diffRate * Math.min(1, Math.min(wP, wQ) * 2.5) * (1 - Math.max(resist[p], resist[q]));
                  const outP = mP * link;
                  const outQ = mQ * link;
                  const kQ = q * FAST_BANDS;
                  nxtSuspMass[p] += outQ - outP;
                  nxtSuspMass[q] += outP - outQ;
                  nxtSuspOpacity[p] += suspOpacity[q] * outQ - suspOpacity[p] * outP;
                  nxtSuspOpacity[q] += suspOpacity[p] * outP - suspOpacity[q] * outQ;
                  nxtSuspStaining[p] += suspStaining[q] * outQ - suspStaining[p] * outP;
                  nxtSuspStaining[q] += suspStaining[p] * outP - suspStaining[q] * outQ;
                  nxtSuspGranulation[p] += suspGranulation[q] * outQ - suspGranulation[p] * outP;
                  nxtSuspGranulation[q] += suspGranulation[p] * outP - suspGranulation[q] * outQ;
                  for (let b = 0; b < FAST_BANDS; b++) {
                    const dk = suspK8[kQ + b] * link - suspK8[kP + b] * link;
                    nxtSuspK8[kP + b] += dk;
                    nxtSuspK8[kQ + b] -= dk;
                  }
                }
              }
            }
            if (y + 1 < h) {
              const q = p + w;
              const wQ = water[q];
              if (wQ > wetTh && resist[q] <= 0.92) {
                const mQ = suspMass[q];
                if (mP > 1e-7 || mQ > 1e-7) {
                  const link = diffRate * Math.min(1, Math.min(wP, wQ) * 2.5) * (1 - Math.max(resist[p], resist[q]));
                  const outP = mP * link;
                  const outQ = mQ * link;
                  const kQ = q * FAST_BANDS;
                  nxtSuspMass[p] += outQ - outP;
                  nxtSuspMass[q] += outP - outQ;
                  nxtSuspOpacity[p] += suspOpacity[q] * outQ - suspOpacity[p] * outP;
                  nxtSuspOpacity[q] += suspOpacity[p] * outP - suspOpacity[q] * outQ;
                  nxtSuspStaining[p] += suspStaining[q] * outQ - suspStaining[p] * outP;
                  nxtSuspStaining[q] += suspStaining[p] * outP - suspStaining[q] * outQ;
                  nxtSuspGranulation[p] += suspGranulation[q] * outQ - suspGranulation[p] * outP;
                  nxtSuspGranulation[q] += suspGranulation[p] * outP - suspGranulation[q] * outQ;
                  for (let b = 0; b < FAST_BANDS; b++) {
                    const dk = suspK8[kQ + b] * link - suspK8[kP + b] * link;
                    nxtSuspK8[kP + b] += dk;
                    nxtSuspK8[kQ + b] -= dk;
                  }
                }
              }
            }
          }
        }
      }
    }

    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const sm = Math.max(0, nxtSuspMass[p]);
            suspMass[p] = sm;
            const kOff = p * FAST_BANDS;
            if (sm > 1e-7) {
              const inv = 1 / sm;
              suspOpacity[p] = clamp(nxtSuspOpacity[p] * inv, 0, 1);
              suspStaining[p] = clamp(nxtSuspStaining[p] * inv, 0, 1);
              suspGranulation[p] = clamp(nxtSuspGranulation[p] * inv, 0, 1);
              for (let b = 0; b < FAST_BANDS; b++) suspK8[kOff + b] = Math.max(0, nxtSuspK8[kOff + b]);
            } else {
              suspMass[p] = 0;
              for (let b = 0; b < FAST_BANDS; b++) suspK8[kOff + b] = 0;
            }
          }
        }
      }
    }

    // ── STAGE 4: SETTLE & LIFT (susp <-> dep) ────────────────────────────────
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const wv = water[p];
            const sm = suspMass[p];
            const dm = depMass[p];
            const kOff = p * FAST_BANDS;

            // Lift: dep -> susp when surface water + agitation present, resisted by depStaining
            if (wv > wetTh && dm > 1e-6) {
              const stainResist = 1 - clamp(depStaining[p], 0, 0.96) * 0.9;
              const liftRate = clamp(
                (config.baseLiftRate + agitation[p] * config.agitationLiftGain) *
                  clamp(wv / 0.3, 0, 1) *
                  stainResist,
                0,
                0.45
              );
              const lifted = dm * liftRate;
              if (lifted > 1e-7) {
                const ratio = lifted / dm;
                const keep = 1 - ratio;
                const prevS = suspMass[p];
                const nextS = prevS + lifted;
                const invS = 1 / nextS;
                for (let b = 0; b < FAST_BANDS; b++) {
                  const dk = depK8[kOff + b] * ratio;
                  depK8[kOff + b] *= keep;
                  suspK8[kOff + b] += dk;
                }
                depMass[p] = dm - lifted;
                suspMass[p] = nextS;
                suspOpacity[p] = (suspOpacity[p] * prevS + depOpacity[p] * lifted) * invS;
                suspStaining[p] = (suspStaining[p] * prevS + depStaining[p] * lifted) * invS;
                suspGranulation[p] = (suspGranulation[p] * prevS + depGranulation[p] * lifted) * invS;
              }
            }

            // Settle: susp -> dep (granulating pigments settle strongly in paper valleys; dry cells deposit all susp)
            const curS = suspMass[p];
            if (curS > 1e-7) {
              let settleFrac: number;
              if (wv <= wetTh) {
                settleFrac = 1.0;
              } else {
                const valleyFactor = 1 + (1 - paperH[p]) * suspGranulation[p] * config.granulationValleyGain;
                const shallowBoost = 1 + clamp((0.18 - wv) * 4.5, 0, 2.5);
                settleFrac = clamp(config.baseSettleRate * valleyFactor * shallowBoost, 0, 0.72);
              }
              const settled = curS * settleFrac;
              if (settled > 1e-7) {
                const ratio = settled / curS;
                const keep = 1 - ratio;
                addPigmentToDep(
                  state,
                  p,
                  settled,
                  suspK8,
                  kOff,
                  ratio,
                  suspOpacity[p],
                  suspStaining[p],
                  suspGranulation[p]
                );
                suspMass[p] = curS - settled;
                for (let b = 0; b < FAST_BANDS; b++) suspK8[kOff + b] *= keep;
              }
            }
          }
        }
      }
    }

    // ── STAGE 5: ABSORB (water -> sat + conservative capillary creep) ────────
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const wv = water[p];
            const sv = sat[p];
            if (wv > wetTh && resist[p] < 0.92) {
              const capacity = Math.max(0, config.maxSaturation * (1 - resist[p]) - sv);
              const absorbed = Math.min(wv, capacity, config.absorbRate * absorbency * (1 - resist[p]));
              water[p] = wv - absorbed;
              sat[p] = sv + absorbed;
            }
            nxtSat[p] = sat[p];
          }
        }
      }
    }

    // Capillary dampness creep inside paper fibers (strictly conservative, blocked by resist)
    const creep = clamp(config.capillaryCreepRate * absorbency, 0, 0.16);
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!activeTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            const sP = sat[p];
            if (sP <= satTh && (x + 1 >= w || sat[p + 1] <= satTh) && (y + 1 >= h || sat[p + w] <= satTh)) {
              continue;
            }
            if (x + 1 < w) {
              const q = p + 1;
              const sQ = sat[q];
              // Only creep into already-damp neighbors or from strongly saturated paper (>0.45), preventing wide dry-gap bridging
              if ((sP > satTh && sQ > satTh) || (sP > 0.48 && sQ <= satTh) || (sQ > 0.48 && sP <= satTh)) {
                const gate = 1 - Math.max(resist[p], resist[q]);
                const delta = (sP - sQ) * creep * gate;
                nxtSat[p] -= delta;
                nxtSat[q] += delta;
              }
            }
            if (y + 1 < h) {
              const q = p + w;
              const sQ = sat[q];
              if ((sP > satTh && sQ > satTh) || (sP > 0.48 && sQ <= satTh) || (sQ > 0.48 && sP <= satTh)) {
                const gate = 1 - Math.max(resist[p], resist[q]);
                const delta = (sP - sQ) * creep * gate;
                nxtSat[p] -= delta;
                nxtSat[q] += delta;
              }
            }
          }
        }
      }
    }

    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            sat[p] = Math.max(0, nxtSat[p]);
          }
        }
      }
    }

    // ── STAGE 6: EVAPORATE (edge-accelerated drying + agitation decay) ───────
    for (let ty = 0; ty < tilesY; ty++) {
      const y0 = ty * tileSize;
      const y1 = Math.min(h, y0 + tileSize);
      for (let tx = 0; tx < tilesX; tx++) {
        if (!dilatedTiles[ty * tilesX + tx]) continue;
        const x0 = tx * tileSize;
        const x1 = Math.min(w, x0 + tileSize);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const p = row + x;
            agitation[p] *= config.agitationDecay;
            if (agitation[p] < 1e-4) agitation[p] = 0;

            if (dryingSpeed > 0) {
              const wv = water[p];
              if (wv > 0) {
                const edgeBoost = 1 + boundaryProx[p] * config.edgeEvapMultiplier;
                const evap = config.baseEvapRate * dryingSpeed * edgeBoost;
                const nextW = wv - evap;
                water[p] = nextW > 0 ? nextW : 0;
              }
              const sv = sat[p];
              if (sv > 0) {
                // Absorbed saturation dries primarily once surface water thins
                const coverDamp = water[p] > 0.15 ? 0.25 : 1.0;
                const nextS = sv - config.baseEvapRate * dryingSpeed * config.satEvapRatio * coverDamp;
                sat[p] = nextS > 0 ? nextS : 0;
              }
            }
          }
        }
      }
    }

    state.stepCount++;
  }

  return computeLiveTelemetry(state, config);
}

/** Fast-forward drying so remaining wet pigment settles with natural coffee-ring edges. */
export function dryLiveWatercolorNow(
  state: LiveWatercolorState,
  controls: LiveWatercolorControlsState,
  config: LiveWatercolorPhysicsConfig = DEFAULT_LIVE_PHYSICS_CONFIG,
  maxSteps = 48
): LiveSimTelemetry {
  const fastControls: LiveWatercolorControlsState = {
    ...controls,
    dryingSpeed: Math.max(3.5, controls.dryingSpeed * 3.5),
  };
  let tel = stepLiveWatercolorSim(state, fastControls, config, 1);
  let ran = 1;
  while (!tel.isDry && ran < maxSteps) {
    tel = stepLiveWatercolorSim(state, fastControls, config, 4);
    ran += 4;
  }

  // Deposit any trace residual water/susp cleanly into dep so canvas is 100% bone dry
  const n = state.simWidth * state.simHeight;
  for (let p = 0; p < n; p++) {
    state.water[p] = 0;
    state.sat[p] = 0;
    state.agitation[p] = 0;
    const sm = state.suspMass[p];
    if (sm > 1e-7) {
      const kOff = p * FAST_BANDS;
      addPigmentToDep(
        state,
        p,
        sm,
        state.suspK8,
        kOff,
        1.0,
        state.suspOpacity[p],
        state.suspStaining[p],
        state.suspGranulation[p]
      );
      state.suspMass[p] = 0;
      for (let b = 0; b < FAST_BANDS; b++) state.suspK8[kOff + b] = 0;
    }
  }
  state.activeTiles.fill(0);
  return computeLiveTelemetry(state, config);
}

export function computeLiveTelemetry(
  state: LiveWatercolorState,
  config: LiveWatercolorPhysicsConfig = DEFAULT_LIVE_PHYSICS_CONFIG
): LiveSimTelemetry {
  const { simWidth: w, simHeight: h, tileSize, tilesX, tilesY, water, sat, suspMass } = state;
  let activeWetTiles = 0;
  let maxWater = 0;
  let maxSat = 0;

  for (let ty = 0; ty < tilesY; ty++) {
    const y0 = ty * tileSize;
    const y1 = Math.min(h, y0 + tileSize);
    for (let tx = 0; tx < tilesX; tx++) {
      const x0 = tx * tileSize;
      const x1 = Math.min(w, x0 + tileSize);
      let hot = false;
      for (let y = y0; y < y1; y++) {
        const row = y * w;
        for (let x = x0; x < x1; x++) {
          const p = row + x;
          const wv = water[p];
          const sv = sat[p];
          if (wv > maxWater) maxWater = wv;
          if (sv > maxSat) maxSat = sv;
          if (wv > config.wetThreshold || sv > config.satThreshold || suspMass[p] > 1e-5) {
            hot = true;
          }
        }
      }
      if (hot) activeWetTiles++;
    }
  }

  let wetnessLabel: LivePaperWetnessPreset = 'dry';
  if (maxWater >= 0.45) wetnessLabel = 'glossy';
  else if (maxWater >= 0.14) wetnessLabel = 'satin';
  else if (maxWater > config.wetThreshold || maxSat > config.satThreshold) wetnessLabel = 'damp';

  return {
    activeWetTiles,
    totalTiles: tilesX * tilesY,
    maxWater,
    maxSat,
    wetnessLabel,
    isDry: activeWetTiles === 0,
    stepCount: state.stepCount,
  };
}

// ── Kubelka-Munk Layered Glaze + Dry Wax Full-Resolution Compositor ──────────

/**
 * Apply exact two-flux Kubelka-Munk glazing of a layer with mass-weighted absorption `k8`
 * and scalar scattering `scatterS` over an existing 8-band substrate reflectance `refl`.
 */
function glazeLayerKm8InPlace(
  refl: Float32Array,
  k8Weighted: Float32Array,
  mass: number,
  scatterS: number,
  thicknessScale: number
): void {
  if (mass <= 1e-5) return;
  const invM = 1 / mass;
  const s = Math.max(0.06, scatterS);
  const sd = Math.min(5.0, mass * thicknessScale * s);

  for (let b = 0; b < FAST_BANDS; b++) {
    const rg = refl[b];
    const ks = Math.max(0, k8Weighted[b] * invM);
    const a = 1 + ks;
    const bVal = Math.sqrt(ks * ks + 2 * ks);

    if (bVal < 1e-4) {
      // Pure scattering (white) limit: K -> 0
      const num = rg + (1 - rg) * sd;
      const den = 1 + (1 - rg) * sd;
      refl[b] = clamp(num / Math.max(1e-6, den), 0.004, 0.996);
    } else {
      const x = Math.min(18, bVal * sd);
      const ex = Math.exp(x);
      const emx = 1 / ex;
      const sh = 0.5 * (ex - emx);
      const ch = 0.5 * (ex + emx);
      const num = sh - rg * (a * sh - bVal * ch);
      const den = (a - rg) * sh + bVal * ch;
      refl[b] = clamp(num / Math.max(1e-6, den), 0.004, 0.996);
    }
  }
}

const PAPER_SPEC8_SCRATCH = new Float32Array(FAST_BANDS);
const PIXEL_REFL8_SCRATCH = new Float32Array(FAST_BANDS);
const LAYER_K8_SCRATCH = new Float32Array(FAST_BANDS);

/**
 * Composite the half-resolution simulation grid onto a full-resolution RGBA buffer
 * using two-flux 8-band Kubelka-Munk layered glazing (`dep` -> `susp`) + dry wax
 * overpaint modulated by the full-resolution paper heightmap.
 */
export function compositeLiveWatercolor(
  state: LiveWatercolorState,
  paperHex: string,
  outRgba: Uint8ClampedArray,
  options?: { showWetSheen?: boolean; showResistTint?: boolean }
): void {
  const {
    fullWidth: fw,
    fullHeight: fh,
    simWidth: sw,
    simHeight: sh,
    simScale,
    fullPaperHeight,
    dryMass,
    dryK8,
    dryOpacity,
    dryPressure,
    suspMass,
    suspK8,
    suspOpacity,
    depMass,
    depK8,
    depOpacity,
    water,
    sat,
    resist,
  } = state;

  const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);
  rgbBytesToSpectrum8(pr, pg, pb, PAPER_SPEC8_SCRATCH, 0);

  const showWetSheen = options?.showWetSheen !== false;
  const showResistTint = options?.showResistTint ?? false;
  const invScale = 1 / simScale;
  const maxSx = sw - 1;
  const maxSy = sh - 1;

  for (let y = 0; y < fh; y++) {
    const fy = (y + 0.5) * invScale - 0.5;
    const sy0 = clamp(Math.floor(fy), 0, maxSy);
    const sy1 = Math.min(maxSy, sy0 + 1);
    const ty = simScale === 1 ? 0 : clamp(fy - sy0, 0, 1);
    const r0 = sy0 * sw;
    const r1 = sy1 * sw;
    const fRow = y * fw;

    for (let x = 0; x < fw; x++) {
      const fx = (x + 0.5) * invScale - 0.5;
      const sx0 = clamp(Math.floor(fx), 0, maxSx);
      const sx1 = Math.min(maxSx, sx0 + 1);
      const tx = simScale === 1 ? 0 : clamp(fx - sx0, 0, 1);

      const i00 = r0 + sx0;
      const i10 = r0 + sx1;
      const i01 = r1 + sx0;
      const i11 = r1 + sx1;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const fp = fRow + x;
      const ph = fullPaperHeight[fp];

      const dm = depMass[i00] * w00 + depMass[i10] * w10 + depMass[i01] * w01 + depMass[i11] * w11;
      const sm = suspMass[i00] * w00 + suspMass[i10] * w10 + suspMass[i01] * w01 + suspMass[i11] * w11;
      const dryM = dryMass[i00] * w00 + dryMass[i10] * w10 + dryMass[i01] * w01 + dryMass[i11] * w11;
      const wv = water[i00] * w00 + water[i10] * w10 + water[i01] * w01 + water[i11] * w11;
      const sv = sat[i00] * w00 + sat[i10] * w10 + sat[i01] * w01 + sat[i11] * w11;
      const resV = resist[i00] * w00 + resist[i10] * w10 + resist[i01] * w01 + resist[i11] * w11;

      const outOff = fp * 4;
      // Subtle paper tooth micro-shading so blank paper looks tactile
      const paperGrainShade = 0.965 + ph * 0.05;
      // Damp paper looks very slightly darker/cooler
      const dampShade = 1 - clamp(sv * 0.045 + wv * 0.025, 0, 0.07);

      if (dm <= 1e-4 && sm <= 1e-4 && dryM <= 1e-4) {
        let rr = pr * paperGrainShade * dampShade;
        let gg = pg * paperGrainShade * dampShade;
        let bb = pb * paperGrainShade * dampShade;
        if (showWetSheen && wv > 0.22) {
          const sheen = clamp((wv - 0.22) * 0.14 * (0.6 + ph * 0.6), 0, 0.12);
          rr = rr + (255 - rr) * sheen;
          gg = gg + (255 - gg) * sheen;
          bb = bb + (255 - bb) * sheen;
        }
        if (showResistTint && resV > 0.15) {
          rr = rr * (1 - resV * 0.18) + 235 * (resV * 0.18);
          gg = gg * (1 - resV * 0.18) + 215 * (resV * 0.18);
          bb = bb * (1 - resV * 0.18) + 120 * (resV * 0.18);
        }
        outRgba[outOff] = clamp(Math.round(rr), 0, 255);
        outRgba[outOff + 1] = clamp(Math.round(gg), 0, 255);
        outRgba[outOff + 2] = clamp(Math.round(bb), 0, 255);
        outRgba[outOff + 3] = 255;
        continue;
      }

      for (let b = 0; b < FAST_BANDS; b++) {
        PIXEL_REFL8_SCRATCH[b] = clamp(PAPER_SPEC8_SCRATCH[b] * paperGrainShade * dampShade, 0.004, 0.996);
      }

      const k00 = i00 * FAST_BANDS;
      const k10 = i10 * FAST_BANDS;
      const k01 = i01 * FAST_BANDS;
      const k11 = i11 * FAST_BANDS;

      // Layer 1: Settled pigment `dep` glazed over paper (with subtle valley-pooling modulation)
      if (dm > 1e-4) {
        const depOp =
          (depOpacity[i00] * depMass[i00] * w00 +
            depOpacity[i10] * depMass[i10] * w10 +
            depOpacity[i01] * depMass[i01] * w01 +
            depOpacity[i11] * depMass[i11] * w11) /
          dm;
        for (let b = 0; b < FAST_BANDS; b++) {
          LAYER_K8_SCRATCH[b] =
            depK8[k00 + b] * w00 + depK8[k10 + b] * w10 + depK8[k01 + b] * w01 + depK8[k11 + b] * w11;
        }
        const sDep = 0.12 + clamp(depOp, 0.1, 0.92) * 0.65;
        const valleyMod = 1 + (0.5 - ph) * 0.22;
        glazeLayerKm8InPlace(PIXEL_REFL8_SCRATCH, LAYER_K8_SCRATCH, dm, sDep, 1.35 * valleyMod);
      }

      // Layer 2: Suspended pigment `susp` floating in surface water (slightly deeper wet value)
      if (sm > 1e-4) {
        const suspOp =
          (suspOpacity[i00] * suspMass[i00] * w00 +
            suspOpacity[i10] * suspMass[i10] * w10 +
            suspOpacity[i01] * suspMass[i01] * w01 +
            suspOpacity[i11] * suspMass[i11] * w11) /
          sm;
        for (let b = 0; b < FAST_BANDS; b++) {
          LAYER_K8_SCRATCH[b] =
            suspK8[k00 + b] * w00 +
            suspK8[k10 + b] * w10 +
            suspK8[k01 + b] * w01 +
            suspK8[k11 + b] * w11;
        }
        const sSusp = 0.1 + clamp(suspOp, 0.1, 0.85) * 0.45;
        const wetDeepen = 1 + clamp(wv * 0.28, 0, 0.28);
        glazeLayerKm8InPlace(PIXEL_REFL8_SCRATCH, LAYER_K8_SCRATCH, sm, sSusp, 1.42 * wetDeepen);
      }

      // Layer 3: Undissolved dry Neocolor II wax on top (catches full-res paper peaks; opaque lighter colors veil darks!)
      if (dryM > 1e-4) {
        const dryOp =
          (dryOpacity[i00] * dryMass[i00] * w00 +
            dryOpacity[i10] * dryMass[i10] * w10 +
            dryOpacity[i01] * dryMass[i01] * w01 +
            dryOpacity[i11] * dryMass[i11] * w11) /
          dryM;
        const dryPr =
          (dryPressure[i00] * dryMass[i00] * w00 +
            dryPressure[i10] * dryMass[i10] * w10 +
            dryPressure[i01] * dryMass[i01] * w01 +
            dryPressure[i11] * dryMass[i11] * w11) /
          dryM;

        // Crisp full-res paper tooth break-up for dry wax strokes
        const toothFloor = Math.max(0.04, 0.56 - dryPr * 0.5);
        const toothMask = clamp((ph - toothFloor) / Math.max(0.18, 1 - toothFloor), 0.08, 1.0);
        const effDryMass = dryM * (0.28 + 0.72 * toothMask);

        if (effDryMass > 1e-4) {
          const massRatio = effDryMass / dryM;
          for (let b = 0; b < FAST_BANDS; b++) {
            LAYER_K8_SCRATCH[b] =
              (dryK8[k00 + b] * w00 +
                dryK8[k10 + b] * w10 +
                dryK8[k01 + b] * w01 +
                dryK8[k11 + b] * w11) *
              massRatio;
          }
          // High scattering S for dry opaque wax so light crayons visibly cover dark washes
          const sDry = 0.75 + clamp(dryOp, 0.35, 0.98) * 2.4;
          glazeLayerKm8InPlace(PIXEL_REFL8_SCRATCH, LAYER_K8_SCRATCH, effDryMass, sDry, 1.65);
        }
      }

      // Convert final 8-band reflectance spectrum -> sRGB
      let X = 0;
      let Y = 0;
      let Z = 0;
      for (let b = 0; b < FAST_BANDS; b++) {
        const rf = PIXEL_REFL8_SCRATCH[b];
        X += rf * OBS8_X[b];
        Y += rf * OBS8_Y[b];
        Z += rf * OBS8_Z[b];
      }
      let rOut = fastLinToByte(3.2406 * X - 1.5372 * Y - 0.4986 * Z);
      let gOut = fastLinToByte(-0.9689 * X + 1.8758 * Y + 0.0415 * Z);
      let bOut = fastLinToByte(0.0557 * X - 0.204 * Y + 1.057 * Z);

      if (showWetSheen && wv > 0.28) {
        const sheen = clamp((wv - 0.28) * 0.12 * (0.55 + ph * 0.65), 0, 0.1);
        rOut = Math.round(rOut + (255 - rOut) * sheen);
        gOut = Math.round(gOut + (255 - gOut) * sheen);
        bOut = Math.round(bOut + (255 - bOut) * sheen);
      }

      outRgba[outOff] = rOut;
      outRgba[outOff + 1] = gOut;
      outRgba[outOff + 2] = bOut;
      outRgba[outOff + 3] = 255;
    }
  }
}

/** Diagnostic totals helper (used in closed-system conservation tests & debug tooling). */
export function computeLiveConservationTotals(state: LiveWatercolorState): {
  totalWater: number;
  totalPigment: number;
  dryPigment: number;
  suspPigment: number;
  depPigment: number;
  minWater: number;
  minPigment: number;
} {
  const n = state.simWidth * state.simHeight;
  let totalWater = 0;
  let dryPigment = 0;
  let suspPigment = 0;
  let depPigment = 0;
  let minWater = Infinity;
  let minPigment = Infinity;

  for (let p = 0; p < n; p++) {
    const wv = state.water[p];
    const sv = state.sat[p];
    const dm = state.dryMass[p];
    const sm = state.suspMass[p];
    const pm = state.depMass[p];
    totalWater += wv + sv;
    dryPigment += dm;
    suspPigment += sm;
    depPigment += pm;
    if (wv < minWater) minWater = wv;
    if (sv < minWater) minWater = sv;
    if (dm < minPigment) minPigment = dm;
    if (sm < minPigment) minPigment = sm;
    if (pm < minPigment) minPigment = pm;
  }

  return {
    totalWater,
    totalPigment: dryPigment + suspPigment + depPigment,
    dryPigment,
    suspPigment,
    depPigment,
    minWater,
    minPigment,
  };
}
