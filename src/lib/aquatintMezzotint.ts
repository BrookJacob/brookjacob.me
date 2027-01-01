/**
 * Aquatint & Mezzotint Intaglio Engine
 *
 * Pure TypeScript DSP module (zero DOM dependencies) simulating tonal intaglio
 * printmaking processes:
 *   1. Rosin Aquatint: procedural multi-scale Worley cellular rosin resist beads,
 *      discrete acid-bath stop-out stages, lateral acid undercut & foul-bite coalescence.
 *   2. Mezzotint: multi-angle serrated rocker burr field (4/6/8-pass copper grounding)
 *      with dark-to-light scraping and steel burnishing transitions.
 *   3. Hybrid Mixed-Method: staged aquatint tonal architecture reinforced with
 *      directional mezzotint shadow burr.
 *   4. Pressroom Proofing: 256-entry 16-band Kubelka-Munk spectral ink-on-paper ramp,
 *      tarlatan plate-tone wiping streaks, cotton-rag fiber tooth, and bevelled platemark.
 *   5. Printmaker Deliverables: mordant etching bath schedule (Ferric/Edinburgh/Nitric/Saline),
 *      per-stage stop-out stencil masks, and 1-bit photogravure stochastic film mask.
 */
import { hexToRgb } from './colorMath';
import { boxBlurFloat } from './dspUtils';
import {
  blendKubelkaMunkKS,
  hexToSpectrum,
  inferKSFromSpectrum,
  spectrumToSrgbBytes,
} from './inkBlending';

export type IntaglioProcess = 'aquatint' | 'mezzotint' | 'hybrid';

export type MordantPresetId =
  | 'ferric-copper'
  | 'edinburgh-copper'
  | 'nitric-zinc'
  | 'saline-zinc';

export type IntaglioViewMode =
  | 'composite'
  | 'bite-stages'
  | 'stopout-mask'
  | 'depth-map'
  | 'film-1bit';

export interface MordantPreset {
  id: MordantPresetId;
  label: string;
  metal: 'Copper' | 'Zinc';
  /** Base first-bite time in minutes for a light tint. */
  baseMinutes: number;
  /** Geometric progression multiplier per subsequent acid bath. */
  growthFactor: number;
  notes: string;
}

export const MORDANT_PRESETS: Record<MordantPresetId, MordantPreset> = {
  'ferric-copper': {
    id: 'ferric-copper',
    label: 'Ferric Chloride (Copper · 40° Baumé)',
    metal: 'Copper',
    baseMinutes: 2.0,
    growthFactor: 2.0,
    notes: 'Crisp, predictable vertical bite with minimal lateral undercut; classic fine aquatint.',
  },
  'edinburgh-copper': {
    id: 'edinburgh-copper',
    label: 'Edinburgh Etch (Copper · Citric Ferric)',
    metal: 'Copper',
    baseMinutes: 1.5,
    growthFactor: 1.9,
    notes: 'Citric-acid-modified ferric chloride — faster, cleaner bite with reduced sediment.',
  },
  'nitric-zinc': {
    id: 'nitric-zinc',
    label: 'Nitric Acid (Zinc · 1:10 Dutch)',
    metal: 'Zinc',
    baseMinutes: 0.75,
    growthFactor: 1.85,
    notes: 'Fast, lively bite that produces expressive lateral undercut and rich foul-bite edges.',
  },
  'saline-zinc': {
    id: 'saline-zinc',
    label: 'Saline Sulfate (Zinc · Copper Sulfate)',
    metal: 'Zinc',
    baseMinutes: 1.25,
    growthFactor: 1.9,
    notes: 'Safer acid-free electro-chemical etch with slightly toothier, velvety grain.',
  },
};

export const MORDANT_OPTIONS: MordantPreset[] = [
  MORDANT_PRESETS['ferric-copper'],
  MORDANT_PRESETS['edinburgh-copper'],
  MORDANT_PRESETS['nitric-zinc'],
  MORDANT_PRESETS['saline-zinc'],
];

export interface IntaglioInkPaperPreset {
  id: string;
  label: string;
  inkHex: string;
  paperHex: string;
}

export const INTAGLIO_INK_PRESETS: ReadonlyArray<IntaglioInkPaperPreset> = [
  { id: 'carbon-rives', label: 'Carbon Black / BFK Rives', inkHex: '#151413', paperHex: '#f6f1e7' },
  { id: 'sepia-rag', label: 'Raw Umber / Cream Rag', inkHex: '#3c2618', paperHex: '#f4ead8' },
  { id: 'sanguine-ivory', label: 'Sanguine / Warm Ivory', inkHex: '#7d2d22', paperHex: '#f7efe2' },
  { id: 'prussian-cotton', label: 'Prussian Blue / Cotton', inkHex: '#122b4a', paperHex: '#f4f6f4' },
  { id: 'bistre-buff', label: 'Bistre / Aged Buff', inkHex: '#2c231c', paperHex: '#ede0c8' },
];

export interface AquatintMezzotintParams {
  process: IntaglioProcess;
  /** Number of discrete acid-bath bite stages (2..8) for aquatint/hybrid. */
  biteSteps: number;
  /** Stop-out edge crispness: 1.0 = crisp stepped acid baths, 0.0 = continuous spit-bite / photogravure. */
  stepSharpness: number;
  /** Average rosin particle cell size in working pixels (1.4..8.0). */
  grainSize: number;
  /** Rosin dust coverage fraction on plate (0.30..0.78). Lower = darker/faster bite & foul-bite risk. */
  rosinCoverage: number;
  /** Lateral acid undercut & foul-bite coalescence in deep bites (0..1). */
  foulBite: number;
  /** Number of mezzotint rocker grounding directions (4, 6, or 8). */
  rockerPasses: 4 | 6 | 8;
  /** Mezzotint rocker tooth pitch in working pixels (2.0..7.5). */
  rockerPitch: number;
  /** Burnishing transition softness in mezzotint mode (0.05..0.65). */
  burnishSoftness: number;
  /** Tone pre-smoothing radius in pixels (0..3) for cleaner stop-out shapes. */
  toneSmoothing: number;
  /** Midtone contrast multiplier (0.5..2.4). */
  contrast: number;
  /** Tone gamma (>1 deepens midtones, <1 opens highlights). */
  gamma: number;
  /** Invert source tone before etching. */
  invertTone: boolean;
  /** Deterministic grain / rocker seed. */
  seed: number;
  /** Physical plate width in inches (2..24). */
  plateWidthIn: number;
  /** Mordant chemistry preset for etching bath timing. */
  mordant: MordantPresetId;
  /** Tarlatan plate-tone tint left on wiped highlights (0..0.35). */
  plateTone: number;
  /** Directional hand/tarlatan wipe streak intensity (0..1). */
  wipeStreakStrength: number;
  /** Wipe stroke angle in degrees (0..180). */
  wipeAngleDeg: number;
  /** Cotton rag paper tooth modulation (0..1). */
  paperTooth: number;
  /** Render recessed bevelled intaglio platemark border in composite preview. */
  showPlatemark: boolean;
  /** Ink hex color. */
  inkHex: string;
  /** Paper / rag hex color. */
  paperHex: string;
}

export const DEFAULT_AQUATINT_PARAMS: AquatintMezzotintParams = {
  process: 'aquatint',
  biteSteps: 5,
  stepSharpness: 0.82,
  grainSize: 2.8,
  rosinCoverage: 0.54,
  foulBite: 0.35,
  rockerPasses: 6,
  rockerPitch: 3.4,
  burnishSoftness: 0.28,
  toneSmoothing: 1,
  contrast: 1.18,
  gamma: 1.05,
  invertTone: false,
  seed: 42,
  plateWidthIn: 8,
  mordant: 'ferric-copper',
  plateTone: 0.06,
  wipeStreakStrength: 0.35,
  wipeAngleDeg: 18,
  paperTooth: 0.28,
  showPlatemark: true,
  inkHex: '#151413',
  paperHex: '#f6f1e7',
};

export interface EtchingStageSummary {
  /** 0 = stopped-out before first bath (highlights), 1..N = progressively deeper bites. */
  stage: number;
  label: string;
  /** Incremental minutes in the acid bath for this stage. */
  bathMinutes: number;
  /** Cumulative acid-bath exposure in minutes. */
  cumulativeMinutes: number;
  /** Share of total plate area belonging to this final tone stage (%). */
  areaPct: number;
  /** Share of plate exposed to acid during this bath (stages >= stage) (%). */
  exposedPct: number;
}

export interface IntaglioPreflight {
  process: IntaglioProcess;
  mordant: MordantPresetId;
  physicalWidthMm: number;
  physicalHeightMm: number;
  inkCoveragePct: number;
  deepBitePct: number;
  totalEtchMinutes: number;
  rosinCoveragePct: number;
  status: 'safe' | 'caution' | 'risk';
  warnings: string[];
}

export interface AquatintMezzotintResult {
  width: number;
  height: number;
  process: IntaglioProcess;
  biteSteps: number;
  /** Per-pixel ink retention in [0, 1] produced by rosin pits / rocked burr. */
  inkRetention: Float32Array;
  /** Discrete stop-out stage index per pixel in [0..biteSteps]. */
  stageMap: Uint8Array;
  /** Continuous tone / plate depth in [0, 1] per pixel. */
  depthMap: Float32Array;
  /** 1-bit thresholded stochastic film mask (0 or 255) for photopolymer / solarplate UV exposure. */
  binaryFilmMask: Uint8Array;
  /** Per-stage pixel counts (length = biteSteps + 1) so UI updates mordant schedules in O(1). */
  stageCounts?: Uint32Array;
  schedule: EtchingStageSummary[];
  preflight: IntaglioPreflight;
}

export interface IntaglioRenderOptions {
  viewMode: IntaglioViewMode;
  /** Active stop-out stage (1..biteSteps) when viewMode === 'stopout-mask'. */
  activeStage: number;
  inkHex: string;
  paperHex: string;
  plateTone: number;
  wipeStreakStrength: number;
  wipeAngleDeg: number;
  paperTooth: number;
  showPlatemark: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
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

/** Smooth 2D value noise in [0, 1] for organic paper tooth and wiping streaks. */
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

/** Build normalized darkness depth map in [0, 1] with contrast, gamma (1024-entry LUT), and optional smoothing. */
export function buildIntaglioDepthField(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  contrast: number,
  gamma: number,
  invertTone: boolean,
  toneSmoothing: number
): Float32Array {
  const n = width * height;
  const raw = new Float32Array(n);
  const c = clamp(contrast, 0.25, 3.0);
  const g = clamp(gamma, 0.25, 3.5);

  const LUT_MAX = 1023;
  const toneLut = new Float32Array(LUT_MAX + 1);
  for (let i = 0; i <= LUT_MAX; i++) {
    const luma = i / LUT_MAX;
    let d = invertTone ? luma : 1 - luma;
    d = clamp((d - 0.5) * c + 0.5, 0, 1);
    toneLut[i] = g === 1 ? d : Math.pow(d, g);
  }

  const lumaScale = LUT_MAX / 255;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const lumaIdx = ((0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) * lumaScale + 0.5) | 0;
    raw[p] = toneLut[lumaIdx > LUT_MAX ? LUT_MAX : lumaIdx];
  }

  const smoothR = Math.floor(clamp(toneSmoothing, 0, 4));
  return smoothR > 0 ? boxBlurFloat(raw, width, height, smoothR) : raw;
}

const INTAGLIO_TILE_SIZE = 512;
const INTAGLIO_TILE_MASK = INTAGLIO_TILE_SIZE - 1;

// Precomputed 1024-entry LUTs for aquatint/mezzotint per-pixel transcendental curves
const ETCH_LUT_MAX = 1023;
const ETCH_POW_135_LUT = new Float32Array(ETCH_LUT_MAX + 1);
const ETCH_PIT_INK_LUT = new Float32Array(ETCH_LUT_MAX + 1);
const ETCH_POW_150_LUT = new Float32Array(ETCH_LUT_MAX + 1);
const MEZZ_POW_065_LUT = new Float32Array(ETCH_LUT_MAX + 1);
const MEZZ_POW_220_LUT = new Float32Array(ETCH_LUT_MAX + 1);
for (let i = 0; i <= ETCH_LUT_MAX; i++) {
  const t = i / ETCH_LUT_MAX;
  ETCH_POW_135_LUT[i] = Math.pow(t, 1.35);
  ETCH_PIT_INK_LUT[i] = 1 - Math.exp(-3.1 * t);
  ETCH_POW_150_LUT[i] = Math.pow(t, 1.5);
  MEZZ_POW_065_LUT[i] = Math.pow(t, 0.65);
  MEZZ_POW_220_LUT[i] = Math.pow(t, 2.2);
}

/**
 * Evaluate seamless periodic Worley rosin droplet tile (512×512) with integer cell period
 * matching `grainSize` so it tiles without seams at ~16–64× less RAM & 20–50× faster than full-res 4K Worley.
 */
interface PeriodicRosinTile {
  dist: Float32Array;
  radiusVar: Float32Array;
  fragility: Float32Array;
  fineNoise: Float32Array;
}

const ROSIN_TILE_CACHE_MAX = 6;
const periodicRosinTileCache = new Map<string, PeriodicRosinTile>();

function getPeriodicRosinTile(grainSize: number, seed: number): PeriodicRosinTile {
  const cells = Math.max(8, Math.round(INTAGLIO_TILE_SIZE / grainSize));
  const fineCells = Math.max(16, Math.round(INTAGLIO_TILE_SIZE / Math.max(1.1, grainSize * 0.52)));
  const key = `${cells}|${fineCells}|${seed}`;
  const cached = periodicRosinTileCache.get(key);
  if (cached) {
    periodicRosinTileCache.delete(key);
    periodicRosinTileCache.set(key, cached);
    return cached;
  }

  const tileN = INTAGLIO_TILE_SIZE * INTAGLIO_TILE_SIZE;
  const dist = new Float32Array(tileN);
  const radiusVar = new Float32Array(tileN);
  const fragility = new Float32Array(tileN);
  const fineNoise = new Float32Array(tileN);

  // Precompute periodic cell feature points once
  const cellOx = new Float32Array(cells * cells);
  const cellOy = new Float32Array(cells * cells);
  const cellRVar = new Float32Array(cells * cells);
  const cellFrag = new Float32Array(cells * cells);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const idx = cy * cells + cx;
      cellOx[idx] = 0.14 + hash01(cx, cy, seed + 11) * 0.72;
      cellOy[idx] = 0.14 + hash01(cx, cy, seed + 29) * 0.72;
      cellRVar[idx] = 0.7 + hash01(cx, cy, seed + 53) * 0.6;
      cellFrag[idx] = hash01(cx, cy, seed + 79);
    }
  }

  const invTileToCell = cells / INTAGLIO_TILE_SIZE;
  const invTileToFine = fineCells / INTAGLIO_TILE_SIZE;

  for (let y = 0; y < INTAGLIO_TILE_SIZE; y++) {
    const gy = y * invTileToCell;
    const cy = Math.floor(gy);
    const fineY = Math.floor(y * invTileToFine);
    const row = y * INTAGLIO_TILE_SIZE;
    for (let x = 0; x < INTAGLIO_TILE_SIZE; x++) {
      const gx = x * invTileToCell;
      const cx = Math.floor(gx);
      let bestDistSq = 1e9;
      let bestRVar = 1.0;
      let bestFrag = 0.5;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        const wy = ((ny % cells) + cells) % cells;
        const wRow = wy * cells;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const wx = ((nx % cells) + cells) % cells;
          const cIdx = wRow + wx;
          const ddx = gx - (nx + cellOx[cIdx]);
          const ddy = gy - (ny + cellOy[cIdx]);
          const dSq = ddx * ddx + ddy * ddy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestRVar = cellRVar[cIdx];
            bestFrag = cellFrag[cIdx];
          }
        }
      }
      const p = row + x;
      dist[p] = Math.sqrt(bestDistSq);
      radiusVar[p] = bestRVar;
      fragility[p] = bestFrag;
      fineNoise[p] = hash01(Math.floor(x * invTileToFine), fineY, seed + 193);
    }
  }

  const tile: PeriodicRosinTile = { dist, radiusVar, fragility, fineNoise };
  if (periodicRosinTileCache.size >= ROSIN_TILE_CACHE_MAX) {
    const oldest = periodicRosinTileCache.keys().next().value;
    if (oldest !== undefined) periodicRosinTileCache.delete(oldest);
  }
  periodicRosinTileCache.set(key, tile);
  return tile;
}

/** Seamless periodic 512×512 cotton-rag paper tooth tile (computed once on first composite render). */
let cachedPaperToothTile: Float32Array | null = null;
function getPeriodicPaperToothTile(): Float32Array {
  if (cachedPaperToothTile) return cachedPaperToothTile;
  const tile = new Float32Array(INTAGLIO_TILE_SIZE * INTAGLIO_TILE_SIZE);
  // Periodic lattice helper wrapping at integer period `P`
  const samplePeriodicNoise = (x: number, y: number, period: number, seed: number): number => {
    const gx = (x / INTAGLIO_TILE_SIZE) * period;
    const gy = (y / INTAGLIO_TILE_SIZE) * period;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const x0 = ((ix % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y0 = ((iy % period) + period) % period;
    const y1 = (y0 + 1) % period;
    const n00 = hash01(x0, y0, seed);
    const n10 = hash01(x1, y0, seed);
    const n01 = hash01(x0, y1, seed);
    const n11 = hash01(x1, y1, seed);
    return (n00 + (n10 - n00) * u) * (1 - v) + (n01 + (n11 - n01) * u) * v;
  };
  const pHi = Math.round(INTAGLIO_TILE_SIZE * 0.42);
  const pLo = Math.round(INTAGLIO_TILE_SIZE * 0.15);
  for (let y = 0; y < INTAGLIO_TILE_SIZE; y++) {
    const row = y * INTAGLIO_TILE_SIZE;
    for (let x = 0; x < INTAGLIO_TILE_SIZE; x++) {
      tile[row + x] =
        samplePeriodicNoise(x, y, pHi, 307) * 0.62 +
        samplePeriodicNoise(x, y, pLo, 409) * 0.38 -
        0.5;
    }
  }
  cachedPaperToothTile = tile;
  return tile;
}

/**
 * Evaluate procedural rosin droplet Worley distance field at (x, y).
 * Returns { dist, radiusNorm, fragility } for the nearest melted rosin bead.
 */
function sampleRosinDroplet(
  x: number,
  y: number,
  invCell: number,
  baseRadiusNorm: number,
  seed: number
): { dist: number; radiusNorm: number; fragility: number } {
  const gx = x * invCell;
  const gy = y * invCell;
  const cx = Math.floor(gx);
  const cy = Math.floor(gy);

  let bestDistSq = 1e9;
  let bestRadius = baseRadiusNorm;
  let bestFragility = 0.5;

  for (let dy = -1; dy <= 1; dy++) {
    const ny = cy + dy;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx;
      const ox = nx + 0.14 + hash01(nx, ny, seed + 11) * 0.72;
      const oy = ny + 0.14 + hash01(nx, ny, seed + 29) * 0.72;
      const ddx = gx - ox;
      const ddy = gy - oy;
      const dSq = ddx * ddx + ddy * ddy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        const rVar = 0.7 + hash01(nx, ny, seed + 53) * 0.6;
        bestRadius = baseRadiusNorm * rVar;
        bestFragility = hash01(nx, ny, seed + 79);
      }
    }
  }

  return { dist: Math.sqrt(bestDistSq), radiusNorm: bestRadius, fragility: bestFragility };
}

/** Build directional unit vectors for multi-pass mezzotint copper rocking. */
function buildRockerAngles(passes: 4 | 6 | 8, seed: number): Array<{ cos: number; sin: number; phase: number }> {
  const count = passes === 4 ? 4 : passes === 8 ? 8 : 6;
  const baseOffset = hash01(seed, count, 101) * (Math.PI / count);
  const out: Array<{ cos: number; sin: number; phase: number }> = [];
  for (let k = 0; k < count; k++) {
    // Slightly jitter each pass angle like a hand-rocked plate to avoid digital moiré
    const angle = baseOffset + (k * Math.PI) / count + (hash01(k, seed, 131) - 0.5) * 0.055;
    out.push({
      cos: Math.cos(angle),
      sin: Math.sin(angle),
      phase: hash01(k, seed, 157) * Math.PI * 2,
    });
  }
  return out;
}

/**
 * Sample multi-angle mezzotint rocked burr height in [0, 1] at pixel (x, y).
 * Simulates V-shaped serrated copper burrs rocked across 4, 6, or 8 overlapping axes.
 */
function sampleMezzotintBurr(
  x: number,
  y: number,
  rockers: ReadonlyArray<{ cos: number; sin: number; phase: number }>,
  freq: number,
  seed: number
): number {
  let maxBurr = 0;
  let sumBurr = 0;

  for (let k = 0; k < rockers.length; k++) {
    const r = rockers[k];
    const along = x * r.cos + y * r.sin;
    const perp = -x * r.sin + y * r.cos;
    // Gentle organic hand-rocking wander along the curved rocker blade
    const wander = Math.sin(perp * freq * 0.14 + r.phase) * 0.55;
    const toothPhase = along * freq + wander + r.phase;
    // Serrated triangular burr ridge + cross-cut notch along the rocker teeth
    const wave = 0.5 + 0.5 * Math.sin(toothPhase);
    const crossNotch = 0.78 + 0.22 * Math.sin(perp * freq * 0.65 - r.phase * 1.3);
    const burr = Math.pow(wave, 1.45) * crossNotch;
    if (burr > maxBurr) maxBurr = burr;
    sumBurr += burr;
  }

  const avgBurr = sumBurr / rockers.length;
  // Blend peak burr ridges with average cross-cut body + micro copper grain
  const micro = hash01(x | 0, y | 0, seed + 211) * 0.14;
  return clamp(maxBurr * 0.62 + avgBurr * 0.34 + micro, 0, 1);
}

/** Compute realistic cumulative and incremental etching bath schedule for aquatint stages. */
export function buildEtchingSchedule(
  stageCounts: Uint32Array,
  totalPixels: number,
  biteSteps: number,
  mordantId: MordantPresetId
): EtchingStageSummary[] {
  const mordant = MORDANT_PRESETS[mordantId] ?? MORDANT_PRESETS['ferric-copper'];
  const schedule: EtchingStageSummary[] = [];

  let cumulative = 0;
  for (let s = 0; s <= biteSteps; s++) {
    const count = stageCounts[s] ?? 0;
    const areaPct = totalPixels > 0 ? Math.round((count / totalPixels) * 1000) / 10 : 0;

    let exposedPixels = 0;
    for (let k = s; k <= biteSteps; k++) {
      exposedPixels += stageCounts[k] ?? 0;
    }
    const exposedPct = totalPixels > 0 ? Math.round((exposedPixels / totalPixels) * 1000) / 10 : 0;

    if (s === 0) {
      schedule.push({
        stage: 0,
        label: 'Stage 0 · Stopped-Out Highlights',
        bathMinutes: 0,
        cumulativeMinutes: 0,
        areaPct,
        exposedPct: 100,
      });
    } else {
      const bathMinutes =
        Math.round(mordant.baseMinutes * Math.pow(mordant.growthFactor, s - 1) * 10) / 10;
      cumulative = Math.round((cumulative + bathMinutes) * 10) / 10;
      schedule.push({
        stage: s,
        label: s === biteSteps ? `Stage ${s} · Deepest Velvet Bite` : `Stage ${s} · Acid Bath`,
        bathMinutes,
        cumulativeMinutes: cumulative,
        areaPct,
        exposedPct,
      });
    }
  }

  return schedule;
}

export interface RosinFieldCache {
  dist: Float32Array;
  radiusVar: Float32Array;
  fragility: Float32Array;
  fineNoise: Float32Array;
}

/** Optional persistent stage cache reused across worker calls for fast interactive plate tuning. */
export interface AquatintEngineCache {
  depthKey?: string;
  depthMap?: Float32Array;
  rosinKey?: string;
  rosin?: RosinFieldCache;
  mezzKey?: string;
  mezzBurr?: Float32Array;
}

export interface AquatintGenerateOptions {
  cache?: AquatintEngineCache;
  imageKey?: string;
  /** Keep `depthMap` aliased to `cache.depthMap` without allocating a 66 MB clone (safe when worker retains result). */
  skipDepthClone?: boolean;
}

function buildRosinFieldCache(
  width: number,
  height: number,
  grainSize: number,
  seed: number
): RosinFieldCache {
  const n = width * height;
  const dist = new Float32Array(n);
  const radiusVar = new Float32Array(n);
  const fragility = new Float32Array(n);
  const fineNoise = new Float32Array(n);
  const invCell = 1 / grainSize;
  const invFineCell = 1 / Math.max(1.1, grainSize * 0.52);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const fineY = Math.floor(y * invFineCell);
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const drop = sampleRosinDroplet(x, y, invCell, 1.0, seed);
      dist[p] = drop.dist;
      radiusVar[p] = drop.radiusNorm;
      fragility[p] = drop.fragility;
      fineNoise[p] = hash01(Math.floor(x * invFineCell), fineY, seed + 193);
    }
  }
  return { dist, radiusVar, fragility, fineNoise };
}

function buildMezzotintBurrCache(
  width: number,
  height: number,
  rockerPasses: 4 | 6 | 8,
  rockerPitch: number,
  seed: number
): Float32Array {
  const n = width * height;
  const out = new Float32Array(n);
  const rockers = buildRockerAngles(rockerPasses, seed);
  const rockerFreq = (Math.PI * 2) / rockerPitch;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      out[row + x] = sampleMezzotintBurr(x, y, rockers, rockerFreq, seed);
    }
  }
  return out;
}

/** Main DSP entry point: generate intaglio plate ink retention, stop-out stages, 1-bit film, and preflight. */
export function generateAquatintMezzotint(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: AquatintMezzotintParams,
  options?: AquatintGenerateOptions
): AquatintMezzotintResult {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const n = safeW * safeH;
  const biteSteps = clamp(Math.round(params.biteSteps), 2, 8);
  const cache = options?.cache;
  const imageKey = options?.imageKey ?? '';

  if (n === 0) {
    const emptyF = new Float32Array(0);
    const emptyU = new Uint8Array(0);
    const schedule = buildEtchingSchedule(new Uint32Array(biteSteps + 1), 0, biteSteps, params.mordant);
    return {
      width: 0,
      height: 0,
      process: params.process,
      biteSteps,
      inkRetention: emptyF,
      stageMap: emptyU,
      depthMap: emptyF,
      binaryFilmMask: emptyU,
      schedule,
      preflight: {
        process: params.process,
        mordant: params.mordant,
        physicalWidthMm: Math.round(params.plateWidthIn * 254) / 10,
        physicalHeightMm: Math.round(params.plateWidthIn * 254) / 10,
        inkCoveragePct: 0,
        deepBitePct: 0,
        totalEtchMinutes: schedule[schedule.length - 1]?.cumulativeMinutes ?? 0,
        rosinCoveragePct: Math.round(params.rosinCoverage * 100),
        status: 'safe',
        warnings: [],
      },
    };
  }

  // Stage 1: Depth map (cached by tone params & imageKey)
  const depthKey = `${imageKey}|${safeW}x${safeH}|${params.contrast}|${params.gamma}|${params.invertTone ? 1 : 0}|${params.toneSmoothing}`;
  let depthMap: Float32Array;
  if (
    cache &&
    imageKey !== '' &&
    cache.depthKey === depthKey &&
    cache.depthMap &&
    cache.depthMap.length === n
  ) {
    depthMap = cache.depthMap;
  } else {
    depthMap = buildIntaglioDepthField(
      rgba,
      safeW,
      safeH,
      params.contrast,
      params.gamma,
      params.invertTone,
      params.toneSmoothing
    );
    if (cache && imageKey !== '') {
      cache.depthKey = depthKey;
      cache.depthMap = depthMap;
    }
  }

  const inkRetention = new Float32Array(n);
  const stageMap = new Uint8Array(n);
  const binaryFilmMask = new Uint8Array(n);
  const stageCounts = new Uint32Array(biteSteps + 1);

  const grainSize = clamp(params.grainSize, 1.4, 8.0);
  const invCell = 1 / grainSize;
  const invFineCell = 1 / Math.max(1.1, grainSize * 0.52);
  const rosinCov = clamp(params.rosinCoverage, 0.3, 0.78);
  const baseRadiusNorm = Math.sqrt(rosinCov / Math.PI) * 1.12;
  const foulBite = clamp(params.foulBite, 0, 1);
  const stepSharpness = clamp(params.stepSharpness, 0, 1);
  const burnishSoftness = clamp(params.burnishSoftness, 0.05, 0.65);
  const rockerPitch = clamp(params.rockerPitch, 2.0, 7.5);
  const rockerFreq = (Math.PI * 2) / rockerPitch;
  const needsAquatint = params.process === 'aquatint' || params.process === 'hybrid';
  const needsMezzotint = params.process === 'mezzotint' || params.process === 'hybrid';

  // Stage 2: Procedural grain fields — periodic 512×512 Worley rosin tile (~16-64× less RAM & 20-50× faster)
  const rosinTile = needsAquatint ? getPeriodicRosinTile(grainSize, params.seed) : null;

  let mezzBurrField: Float32Array | null = null;
  const rockers =
    needsMezzotint && !cache
      ? buildRockerAngles(params.rockerPasses, params.seed)
      : [];
  if (needsMezzotint && cache) {
    const mezzKey = `${safeW}x${safeH}|${params.rockerPasses}|${rockerPitch.toFixed(3)}|${params.seed}`;
    if (cache.mezzKey === mezzKey && cache.mezzBurr && cache.mezzBurr.length === n) {
      mezzBurrField = cache.mezzBurr;
    } else {
      mezzBurrField = buildMezzotintBurrCache(safeW, safeH, params.rockerPasses, rockerPitch, params.seed);
      cache.mezzKey = mezzKey;
      cache.mezzBurr = mezzBurrField;
    }
  }

  let sumRetention = 0;
  let deepBiteCount = 0;
  const invBiteSteps = 1 / biteSteps;
  const undercutCoeff = 0.18 + foulBite * 0.56;

  for (let y = 0; y < safeH; y++) {
    const row = y * safeW;
    const tileRow = (y & INTAGLIO_TILE_MASK) * INTAGLIO_TILE_SIZE;
    for (let x = 0; x < safeW; x++) {
      const p = row + x;
      const d = depthMap[p];
      const stage = clamp(Math.round(d * biteSteps), 0, biteSteps);
      stageMap[p] = stage;
      stageCounts[stage]++;
      if (stage >= biteSteps) deepBiteCount++;

      // Effective tonal bite blends discrete stop-out plateaus with continuous spit-bite / photogravure
      const quantizedBite = stage * invBiteSteps;
      const effectiveBite = d * (1 - stepSharpness) + quantizedBite * stepSharpness;

      let retention = 0;

      if (needsAquatint && rosinTile) {
        if (effectiveBite > 0.008) {
          const tp = tileRow + (x & INTAGLIO_TILE_MASK);
          const dropDist = rosinTile.dist[tp];
          const dropRadius = rosinTile.radiusVar[tp] * baseRadiusNorm;
          const dropFragility = rosinTile.fragility[tp];
          const fineNoise = rosinTile.fineNoise[tp];

          const bIdx = clamp((effectiveBite * ETCH_LUT_MAX + 0.5) | 0, 0, ETCH_LUT_MAX);
          // Acid laterally undercuts rosin islands as cumulative bite deepens
          const undercutScale = 1 - undercutCoeff * ETCH_POW_135_LUT[bIdx];
          const effRadius = dropRadius * (undercutScale > 0.18 ? undercutScale : 0.18);

          // Pit depth saturates exponentially with cumulative acid bath time (Beer-Lambert pit ink fill)
          const pitInk = ETCH_PIT_INK_LUT[bIdx];

          // Soft bevel across the etched pit wall
          const wallEdge = smoothstep(effRadius - 0.14, effRadius + 0.12, dropDist);

          // Foul-bite: weakest rosin specks break loose in deep acid baths, coalescing into velvet blacks
          const foulBreakthrough =
            effectiveBite > 0.58 && dropFragility < foulBite * ETCH_POW_150_LUT[bIdx]
              ? pitInk * 0.92
              : 0;

          // Fine dust micro-pitting softens bright rosin speck centers in dark passages
          const microPit =
            fineNoise > rosinCov * (1 - 0.32 * effectiveBite) ? pitInk * 0.55 : pitInk * 0.08;

          const aquatintRet = Math.max(
            wallEdge * pitInk,
            foulBreakthrough,
            (1 - wallEdge) * microPit * effectiveBite
          );
          retention = clamp(aquatintRet, 0, 1);
        }
      }

      if (needsMezzotint) {
        const burrH = mezzBurrField
          ? mezzBurrField[p]
          : sampleMezzotintBurr(x, y, rockers, rockerFreq, params.seed);
        // Working dark-to-light: burnishing scrapes burr tops away proportional to (1 - d)
        const burnish = 1 - d;
        const microHold = smoothstep(
          burnish - burnishSoftness,
          burnish + burnishSoftness,
          burrH * (1 - 0.14 * burnish) + d * 0.22
        );
        const dIdx = clamp((d * ETCH_LUT_MAX + 0.5) | 0, 0, ETCH_LUT_MAX);
        // Deep unburnished copper holds dense velvet black; burnished highlights retain whisper burr tracks
        const mezzRet = clamp(
          microHold * (0.28 + 0.72 * MEZZ_POW_065_LUT[dIdx]) + MEZZ_POW_220_LUT[dIdx] * 0.25,
          0,
          1
        );

        if (params.process === 'mezzotint') {
          retention = mezzRet;
        } else {
          // Hybrid: aquatint architecture in lights/mids + mezzotint velvet burr in deep shadows
          const shadowMix = smoothstep(0.35, 0.85, d);
          retention = clamp(retention * (1 - shadowMix * 0.55) + mezzRet * (0.22 + shadowMix * 0.58), 0, 1);
        }
      }

      inkRetention[p] = retention;
      sumRetention += retention;
      // 1-bit photogravure / solarplate film screen: stochastic binary ink pit mask
      binaryFilmMask[p] = retention >= 0.44 ? 255 : 0;
    }
  }

  const schedule = buildEtchingSchedule(stageCounts, n, biteSteps, params.mordant);
  const physicalWidthMm = Math.round(Math.max(10, params.plateWidthIn * 25.4) * 10) / 10;
  const physicalHeightMm = Math.round(physicalWidthMm * (safeH / safeW) * 10) / 10;
  const inkCoveragePct = Math.round((sumRetention / n) * 1000) / 10;
  const deepBitePct = Math.round((deepBiteCount / n) * 1000) / 10;
  const rosinCoveragePct = Math.round(rosinCov * 100);
  const totalEtchMinutes =
    params.process === 'mezzotint' ? 0 : schedule[schedule.length - 1]?.cumulativeMinutes ?? 0;

  const warnings: string[] = [];
  let status: IntaglioPreflight['status'] = 'safe';

  if (params.process !== 'mezzotint') {
    if (rosinCov < 0.42) {
      warnings.push(
        `Rosin coverage (${rosinCoveragePct}%) is sparse — open-bite & foul-bite pitting likely in deep baths. Aim for 45–65%.`
      );
      status = 'risk';
    } else if (rosinCov > 0.70) {
      warnings.push(
        `Heavy rosin dust (${rosinCoveragePct}%) restricts acid channels; deep shadows may look chalky without longer baths.`
      );
      status = 'caution';
    }
    if (deepBitePct > 42 && foulBite > 0.6) {
      warnings.push(
        `${deepBitePct.toFixed(1)}% of plate sits in deepest bath with high undercut — watch for rosin lift & false-bite.`
      );
      if (status === 'safe') status = 'caution';
    }
  } else {
    if (inkCoveragePct > 78) {
      warnings.push(
        `Very dense unburnished burr (${inkCoveragePct.toFixed(1)}% coverage) — requires stiff ink and careful hand-wiping to keep shadows luminous.`
      );
      status = 'caution';
    }
  }

  const outDepthMap = options?.skipDepthClone ? depthMap : cache ? new Float32Array(depthMap) : depthMap;

  return {
    width: safeW,
    height: safeH,
    process: params.process,
    biteSteps,
    inkRetention,
    stageMap,
    depthMap: outDepthMap,
    binaryFilmMask,
    stageCounts,
    schedule,
    preflight: {
      process: params.process,
      mordant: params.mordant,
      physicalWidthMm,
      physicalHeightMm,
      inkCoveragePct,
      deepBitePct,
      totalEtchMinutes,
      rosinCoveragePct,
      status,
      warnings,
    },
  };
}

const KM_INK_RAMP_CACHE_MAX = 8;
const kmInkRampCache = new Map<string, Uint8Array>();

/**
 * Build (or reuse memoized) 256-entry 16-band Kubelka-Munk spectral ink-on-paper RGB lookup table.
 * Gives physically-based velvety intaglio transitions at O(1) per-pixel lookup speed.
 */
function buildKmInkRampLut(inkHex: string, paperHex: string): Uint8Array {
  const key = `${inkHex.toLowerCase()}|${paperHex.toLowerCase()}`;
  const cached = kmInkRampCache.get(key);
  if (cached) {
    // Refresh LRU order
    kmInkRampCache.delete(key);
    kmInkRampCache.set(key, cached);
    return cached;
  }

  const lut = new Uint8Array(256 * 3);
  const paperSpec = hexToSpectrum(paperHex);
  const inkSpec = hexToSpectrum(inkHex);
  // Intaglio oil inks are richly pigmented semi-transparent films over rag paper
  const inkKS = inferKSFromSpectrum(inkSpec, 0.55);

  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    // Physical intaglio film thickness buildup: thin wiped film glows over rag paper, deep pits reach rich masstone
    const thickness = t <= 0 ? 0 : Math.pow(t, 1.05) * 1.65;
    const coverage = t <= 0 ? 0 : clamp(Math.pow(t, 0.72), 0, 1);
    const mixed = blendKubelkaMunkKS(paperSpec, inkKS.k, inkKS.s, thickness, coverage);
    const [r, g, b] = spectrumToSrgbBytes(mixed);
    const off = i * 3;
    lut[off] = r;
    lut[off + 1] = g;
    lut[off + 2] = b;
  }

  if (kmInkRampCache.size >= KM_INK_RAMP_CACHE_MAX) {
    const oldest = kmInkRampCache.keys().next().value;
    if (oldest !== undefined) kmInkRampCache.delete(oldest);
  }
  kmInkRampCache.set(key, lut);
  return lut;
}

const STAGE_PALETTE: ReadonlyArray<[number, number, number]> = [
  [248, 245, 238], // Stage 0: paper white
  [219, 234, 254], // Stage 1: sky tint
  [147, 197, 253], // Stage 2: light blue
  [96, 165, 250],  // Stage 3: medium blue
  [59, 130, 246],  // Stage 4: cobalt
  [99, 102, 241],  // Stage 5: indigo
  [124, 58, 237],  // Stage 6: violet
  [162, 28, 175],  // Stage 7: plum
  [136, 19, 55],   // Stage 8: deep crimson
];

/** Render preview RGBA buffer for composite proof, bite-stage map, stop-out mask, depth map, or 1-bit film. */
export function renderIntaglioPreviewRgba(
  result: AquatintMezzotintResult,
  options: IntaglioRenderOptions
): Uint8ClampedArray {
  const { width, height, inkRetention, stageMap, depthMap, binaryFilmMask, biteSteps } = result;
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  if (n === 0) return out;

  if (options.viewMode === 'bite-stages') {
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const s = stageMap[p];
      const idx =
        s === 0
          ? 0
          : clamp(Math.round((s / Math.max(1, biteSteps)) * (STAGE_PALETTE.length - 1)), 1, STAGE_PALETTE.length - 1);
      const [r, g, b] = STAGE_PALETTE[idx];
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = 255;
    }
    return out;
  }

  if (options.viewMode === 'stopout-mask') {
    // Shows open metal exposed during `activeStage` bath in dark ink (stages >= activeStage)
    // and stopped-out varnish areas in warm varnish cream (stages < activeStage).
    const targetStage = clamp(Math.round(options.activeStage), 1, Math.max(1, biteSteps));
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const exposed = stageMap[p] >= targetStage;
      if (exposed) {
        out[i] = 24;
        out[i + 1] = 24;
        out[i + 2] = 27;
      } else {
        out[i] = 250;
        out[i + 1] = 246;
        out[i + 2] = 236;
      }
      out[i + 3] = 255;
    }
    return out;
  }

  if (options.viewMode === 'depth-map') {
    // Copper-plate etching / burnish topography heatmap (bright copper = polished highlight -> deep indigo = deep pit)
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const d = depthMap[p];
      out[i] = Math.round(238 * (1 - d) + 28 * d);
      out[i + 1] = Math.round(176 * (1 - d * 0.85) + 20 * d);
      out[i + 2] = Math.round(118 * (1 - d) + 92 * d);
      out[i + 3] = 255;
    }
    return out;
  }

  if (options.viewMode === 'film-1bit') {
    const ink = hexToRgb(options.inkHex);
    const paper = hexToRgb(options.paperHex);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const isInk = binaryFilmMask[p] > 127;
      out[i] = isInk ? ink.r : paper.r;
      out[i + 1] = isInk ? ink.g : paper.g;
      out[i + 2] = isInk ? ink.b : paper.b;
      out[i + 3] = 255;
    }
    return out;
  }

  // Composite intaglio proof with 16-band Kubelka-Munk optics, tarlatan wipe, paper tooth & platemark
  const kmLut = buildKmInkRampLut(options.inkHex, options.paperHex);
  const paperRgb = hexToRgb(options.paperHex);
  const plateTone = clamp(options.plateTone, 0, 0.35);
  const wipeStrength = clamp(options.wipeStreakStrength, 0, 1);
  const wipeRad = ((options.wipeAngleDeg % 180) * Math.PI) / 180;
  const wCos = Math.cos(wipeRad);
  const wSin = Math.sin(wipeRad);
  const paperTooth = clamp(options.paperTooth, 0, 1);
  const toothTile = paperTooth > 0.001 ? getPeriodicPaperToothTile() : null;

  const margin = options.showPlatemark ? Math.max(8, Math.round(Math.min(width, height) * 0.042)) : 0;
  const bevelW = options.showPlatemark ? Math.max(2, Math.round(margin * 0.28)) : 0;
  const innerX0 = margin;
  const innerY0 = margin;
  const innerX1 = width - margin - 1;
  const innerY1 = height - margin - 1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const toothRow = (y & INTAGLIO_TILE_MASK) * INTAGLIO_TILE_SIZE;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const i = p * 4;

      // Cotton-rag fiber tooth sampled from seamless periodic 512×512 tile
      const tooth = toothTile ? toothTile[toothRow + (x & INTAGLIO_TILE_MASK)] * paperTooth : 0;

      if (options.showPlatemark) {
        const outsidePlate = x < innerX0 || x > innerX1 || y < innerY0 || y > innerY1;
        if (outsidePlate) {
          // Unprinted cotton-rag margin outside the copper plate bevel
          const dLeft = innerX0 - x;
          const dRight = x - innerX1;
          const dTop = innerY0 - y;
          const dBottom = y - innerY1;
          const distOutside = Math.max(dLeft, dRight, dTop, dBottom);

          let shade = 1 + tooth * 0.28;
          if (distOutside <= bevelW) {
            const bevelT = 1 - distOutside / Math.max(1, bevelW);
            // Embossed top-left shadow / bottom-right catch-light around sunken plate edge
            const isTopOrLeft = (dTop > 0 && dTop >= dBottom) || (dLeft > 0 && dLeft >= dRight);
            shade += isTopOrLeft ? -0.095 * bevelT : 0.055 * bevelT;
          }
          out[i] = clamp(Math.round(paperRgb.r * shade), 0, 255);
          out[i + 1] = clamp(Math.round(paperRgb.g * shade), 0, 255);
          out[i + 2] = clamp(Math.round(paperRgb.b * shade), 0, 255);
          out[i + 3] = 255;
          continue;
        }
      }

      let ret = inkRetention[p];

      // Plate tone & directional tarlatan wiping streaks
      if (plateTone > 0.001 || wipeStrength > 0.001) {
        const along = x * wCos + y * wSin;
        const across = -x * wSin + y * wCos;
        // Elongated streaks along wipe direction, organic hand-pressure variation across
        const streak =
          valueNoise2D(along * 0.018, across * 0.22, 521) * 0.62 +
          valueNoise2D(along * 0.048, across * 0.44, 613) * 0.38;
        const centeredStreak = (streak - 0.5) * 2;
        const streakVeil = (0.085 + plateTone * 1.15) * wipeStrength * streak;
        const wipeFilm = plateTone * (1 - 0.35 * wipeStrength) + streakVeil;
        // Subtle dark ink catch along the inner bevel edge of the copper plate
        let edgeCatch = 0;
        if (options.showPlatemark) {
          const distToEdge = Math.min(x - innerX0, innerX1 - x, y - innerY0, innerY1 - y);
          if (distToEdge < 2.5) {
            edgeCatch = (1 - distToEdge / 2.5) * 0.24 * (0.5 + plateTone * 2);
          }
        }
        ret = clamp(
          ret + (1 - ret) * Math.max(0, wipeFilm + edgeCatch) + centeredStreak * wipeStrength * 0.14 * ret,
          0,
          1
        );
      }

      // Cotton rag tooth modulates ink transfer into dampened paper valleys
      if (tooth !== 0) {
        ret = clamp(ret + tooth * 0.36 * (0.28 + ret * (1 - ret) * 2.5), 0, 1);
      }

      const lutIdx = clamp(Math.round(ret * 255), 0, 255) * 3;
      let r = kmLut[lutIdx];
      let g = kmLut[lutIdx + 1];
      let b = kmLut[lutIdx + 2];

      // Subtle dampened rag paper embossing relief visible across highlights and midtones
      if (tooth !== 0) {
        const paperRelief = 1 + tooth * 0.22 * (1 - ret * 0.65);
        r = clamp(Math.round(r * paperRelief), 0, 255);
        g = clamp(Math.round(g * paperRelief), 0, 255);
        b = clamp(Math.round(b * paperRelief), 0, 255);
      }

      // Inner recessed bevel shading right inside the platemark
      if (options.showPlatemark) {
        const dL = x - innerX0;
        const dR = innerX1 - x;
        const dT = y - innerY0;
        const dB = innerY1 - y;
        const minIn = Math.min(dL, dR, dT, dB);
        if (minIn < bevelW) {
          const t = 1 - minIn / Math.max(1, bevelW);
          const isLitSide = dB < bevelW || dR < bevelW;
          const mult = isLitSide ? 1 + 0.04 * t : 1 - 0.075 * t;
          r = clamp(Math.round(r * mult), 0, 255);
          g = clamp(Math.round(g * mult), 0, 255);
          b = clamp(Math.round(b * mult), 0, 255);
        }
      }

      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = 255;
    }
  }

  return out;
}

/**
 * Extract a clean 1-bit grayscale array (0 = exposed metal/ink, 255 = stopped-out varnish/paper)
 * for an individual aquatint stop-out stage (1..biteSteps), ready for `encode1BitGrayscalePng`.
 */
export function buildStopOutStageGray(
  result: AquatintMezzotintResult,
  stage: number,
  mirrored: boolean
): Uint8Array {
  const { width, height, stageMap, biteSteps } = result;
  const targetStage = clamp(Math.round(stage), 1, Math.max(1, biteSteps));
  const gray = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const sx = mirrored ? width - 1 - x : x;
      // Pixels with stage >= targetStage stay open to the acid bath (black = 0); stopped-out = white (255)
      gray[row + x] = stageMap[row + sx] >= targetStage ? 0 : 255;
    }
  }
  return gray;
}

/** Build a printable etching schedule & pressroom recipe text summary. */
export function buildEtchingScheduleNotes(
  title: string,
  params: AquatintMezzotintParams,
  result: AquatintMezzotintResult,
  isMirrored: boolean
): string {
  const mordant = MORDANT_PRESETS[params.mordant] ?? MORDANT_PRESETS['ferric-copper'];
  const lines: string[] = [
    `--- ${title.toUpperCase()} — AQUATINT & MEZZOTINT PRESSROOM SHEET ---`,
    `Process: ${params.process.toUpperCase()} | Plate: ${params.plateWidthIn.toFixed(1)} in (${result.preflight.physicalWidthMm} × ${result.preflight.physicalHeightMm} mm) | ${isMirrored ? 'Mirrored' : 'Normal'}`,
    `Ink: ${params.inkHex} on Paper: ${params.paperHex} | Plate Tone: ${Math.round(params.plateTone * 100)}% | Wipe Angle: ${params.wipeAngleDeg}°`,
  ];

  if (params.process !== 'mezzotint') {
    lines.push(
      `Mordant: ${mordant.label}`,
      `Rosin: ${Math.round(params.rosinCoverage * 100)}% coverage · ${params.grainSize.toFixed(1)} px grain · Foul-Bite ${Math.round(params.foulBite * 100)}% · Step Crispness ${Math.round(params.stepSharpness * 100)}%`,
      '',
      'ACID-BATH STOP-OUT SCHEDULE:'
    );
    for (const s of result.schedule) {
      if (s.stage === 0) {
        lines.push(`  • ${s.label}: stop out before dipping (${s.areaPct.toFixed(1)}% of plate)`);
      } else {
        lines.push(
          `  • ${s.label}: +${s.bathMinutes.toFixed(1)} min (cum. ${s.cumulativeMinutes.toFixed(1)} min) — ${s.exposedPct.toFixed(1)}% open metal (${s.areaPct.toFixed(1)}% stops here)`
        );
      }
    }
  } else {
    lines.push(
      `Mezzotint Ground: ${params.rockerPasses}-pass rocker · ${params.rockerPitch.toFixed(1)} px pitch · Burnish Softness ${Math.round(params.burnishSoftness * 100)}%`,
      `Estimated Unburnished Ink Coverage: ${result.preflight.inkCoveragePct.toFixed(1)}%`
    );
  }

  return lines.join('\n');
}
