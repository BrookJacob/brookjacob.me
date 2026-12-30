/**
 * Pastel & Chalk Studio DSP Engine
 *
 * Pure TypeScript module (zero DOM dependencies) emulating physical pastel
 * drawing grounded strictly in the Caran d'Ache Neocolor II Box of 30 (7500.330):
 *   1. Soft / Chalk Pastel: dry pigment catching raised paper tooth (scumbling),
 *      toned substrate peek-through in valleys, matte chalk lift, and directional
 *      finger/chamois smudging along contour tangents.
 *   2. Oil Pastel: opaque buttery directional impasto strokes with internal wax
 *      striations, chroma richness, subtle sgraffito drag, and raking-light
 *      impasto ridge shading.
 *   3. Procedural Paper Substrates: Ingres Laid (ribs + chain lines), Sanded
 *      Pastel Board (mineral grit), Cold-Press Cotton Rag, and Woven Canvas.
 *   4. Caran d'Ache Neocolor II Box of 30 Palette Engine: exact CIELAB matching
 *      and optimal subset selection from the 30 official Neocolor II wax pastels,
 *      with optical two-stick broken-color layering for intermediate hues.
 */
import { hexToRgb, rgbToLab } from './colorMath';
import { boxBlurFloat } from './dspUtils';

export type PastelMedium = 'soft-pastel' | 'oil-pastel';

export type PastelPaperType = 'laid' | 'sanded' | 'cold-press' | 'canvas';

export type PastelViewMode = 'composite' | 'paper-tooth' | 'stroke-flow' | 'stick-map';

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
    notes: 'Fine mineral-grit sanded board holding heavy multi-layer soft pastel pigment.',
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

export interface NeocolorStickDefinition {
  /** Official 3-digit Caran d'Ache Neocolor II color code (Box of 30, Ref. 7500.330). */
  code: string;
  name: string;
  hex: string;
  r: number;
  g: number;
  b: number;
  lab: readonly [number, number, number];
}

const RAW_NEOCOLOR_II_30: ReadonlyArray<readonly [string, string, string]> = [
  ['001', 'White', '#FFFFFF'],
  ['003', 'Light Grey', '#D3D3D3'],
  ['005', 'Grey', '#808080'],
  ['009', 'Black', '#222222'],
  ['010', 'Yellow', '#FFE000'],
  ['030', 'Orange', '#F68127'],
  ['035', 'Ochre', '#DA9544'],
  ['049', 'Raw Umber', '#6F4A2E'],
  ['051', 'Salmon', '#F49983'],
  ['059', 'Brown', '#6E473B'],
  ['060', 'Vermilion', '#EB4027'],
  ['065', 'Russet', '#9E472A'],
  ['070', 'Scarlet', '#E2242A'],
  ['080', 'Carmine', '#CC264D'],
  ['081', 'Pink', '#E87A90'],
  ['090', 'Purple', '#7B3F93'],
  ['110', 'Lilac', '#B388CE'],
  ['120', 'Violet', '#433E9B'],
  ['131', 'Periwinkle Blue', '#7B88C3'],
  ['140', 'Ultramarine', '#24499A'],
  ['159', 'Prussian Blue', '#18355E'],
  ['160', 'Cobalt Blue', '#1E72B9'],
  ['161', 'Light Blue', '#59B9EA'],
  ['171', 'Turquoise Blue', '#0097A9'],
  ['180', 'Malachite Green', '#00855A'],
  ['210', 'Emerald Green', '#00965E'],
  ['230', 'Yellow Green', '#8CC63F'],
  ['240', 'Lemon Yellow', '#FFED00'],
  ['245', 'Light Olive', '#A4B66B'],
  ['249', 'Olive', '#6F743E'],
];

/** Official 30-color Caran d'Ache Neocolor II Assortment Tin (Ref. 7500.330). */
export const NEOCOLOR_II_30_SET: ReadonlyArray<NeocolorStickDefinition> = RAW_NEOCOLOR_II_30.map(
  ([code, name, hex]) => {
    const { r, g, b } = hexToRgb(hex);
    return {
      code,
      name,
      hex,
      r,
      g,
      b,
      lab: rgbToLab(r, g, b),
    };
  }
);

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
  /** Average pastel stick stroke width in working pixels (3..18). */
  strokeWidth: number;
  /** Average pastel stick stroke length in working pixels (8..44). */
  strokeLength: number;
  /** Hand pressure: lower = airy dry scumble showing paper, higher = full packed coverage (0.2..1.0). */
  pressure: number;
  /** Contour-following alignment vs. uniform diagonal hatch angle (0..1). */
  contourFollow: number;
  /** Base diagonal hatching angle in degrees when contourFollow < 1 (0..180). */
  strokeAngleDeg: number;
  /** Soft pastel: directional finger/chamois smudge blending (0..1). */
  smudgeAmount: number;
  /** Soft pastel: matte calcium-carbonate chalk lift (0..1). */
  chalkiness: number;
  /** Oil pastel: raking-light 3D impasto ridge relief (0..1). */
  impastoRelief: number;
  /** Oil pastel / pigment vibrancy boost (0.6..1.6). */
  vibrancy: number;
  /** When true, render strokes using exact listed Neocolor II hex values without vibrancy, chalkiness, or oil-mode pigment tinting. */
  trueStickColor: boolean;
  /** Maximum number of sticks pulled from the Caran d'Ache Neocolor II Box of 30 (4..30). */
  stickCount: number;
  /** Optional list of Neocolor II 3-digit codes excluded from the tin (e.g. ['009']). */
  disabledStickCodes: string[];
  /** Deterministic stroke & grain seed. */
  seed: number;
  /** Physical drawing width in inches (4..30) for transfer/print sizing. */
  drawingWidthIn: number;
}

export const DEFAULT_PASTEL_PARAMS: PastelChalkParams = {
  medium: 'soft-pastel',
  paperType: 'laid',
  paperHex: '#e7dbc6',
  paperScale: 1.0,
  toothStrength: 0.68,
  strokeWidth: 7,
  strokeLength: 22,
  pressure: 0.72,
  contourFollow: 0.78,
  strokeAngleDeg: 38,
  smudgeAmount: 0.35,
  chalkiness: 0.32,
  impastoRelief: 0.58,
  vibrancy: 1.12,
  trueStickColor: false,
  stickCount: 30,
  disabledStickCodes: [],
  seed: 108,
  drawingWidthIn: 11,
};

export interface PastelPreflight {
  medium: PastelMedium;
  paperType: PastelPaperType;
  physicalWidthMm: number;
  physicalHeightMm: number;
  pigmentCoveragePct: number;
  paperShowThroughPct: number;
  strokeCount: number;
  stickCount: number;
  status: 'safe' | 'caution';
  warnings: string[];
}

export interface PastelChalkResult {
  width: number;
  height: number;
  medium: PastelMedium;
  /** Final composite RGBA pixels (length = width * height * 4). */
  compositeRgba: Uint8ClampedArray;
  /** Layered pigment RGB buffer (length = width * height * 3) before paper compositing for instant fast-tier repaints. */
  pigmentRgb: Uint8ClampedArray;
  /** Procedural paper substrate heightmap in [0, 1]. */
  paperHeight: Float32Array;
  /** Combined impasto / pigment deposit thickness map in [0, 1]. */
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
  const s = clamp(scale, 0.5, 2.5);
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

/** Adjust pigment color vibrancy and soft-pastel matte chalkiness (in RGB 0..255). */
function tunePigmentRgb(
  r: number,
  g: number,
  b: number,
  medium: PastelMedium,
  vibrancy: number,
  chalkiness: number
): [number, number, number] {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const vib = clamp(vibrancy, 0.5, 1.7) * (medium === 'oil-pastel' ? 1.1 : 1.0);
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
  } else {
    // Oil pastel wax binder deepens shadows slightly with subtle S-curve richness
    nr = (nr - 128) * 1.05 + 126;
    ng = (ng - 128) * 1.05 + 126;
    nb = (nb - 128) * 1.05 + 126;
  }

  return [clamp(nr, 0, 255), clamp(ng, 0, 255), clamp(nb, 0, 255)];
}

/**
 * Match every pixel strictly to the Caran d'Ache Neocolor II Box of 30 (Ref. 7500.330)
 * in perceptual CIELAB space. When `stickCount < eligible.length`, uses greedy CIELAB
 * perceptual error reduction (k-medoids) to pull the optimal real sticks from the tin.
 *
 * Also computes each pixel's 2nd-nearest stick and optical mix ratio so intermediate
 * hues can be layered optically using two real Neocolor II sticks (broken-color scumbling).
 */
function matchNeocolorStickBox(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  stickCount: number,
  disabledStickCodes: ReadonlyArray<string>,
  medium: PastelMedium,
  vibrancy: number,
  chalkiness: number
): {
  sticks: PastelStickSwatch[];
  stickMap: Uint8Array;
  secondStickMap: Uint8Array;
  secondStickProb: Uint8Array;
  tunedRgb: Float32Array;
} {
  const n = width * height;
  const disabledSet = new Set(disabledStickCodes);
  let eligible = NEOCOLOR_II_30_SET.filter((st) => !disabledSet.has(st.code));
  if (eligible.length === 0) {
    eligible = [...NEOCOLOR_II_30_SET];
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
  let activeDefs: NeocolorStickDefinition[] = eligible;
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

/** Main DSP entry point: synthesize Soft/Chalk Pastel or Oil Pastel artwork and stick palette. */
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
        pigmentCoveragePct: 0,
        paperShowThroughPct: 100,
        strokeCount: 0,
        stickCount: 0,
        status: 'safe',
        warnings: [],
      },
    };
  }

  const paperHeight = buildPaperHeightmap(
    safeW,
    safeH,
    params.paperType,
    params.paperScale,
    params.seed
  );

  const { sticks, stickMap, secondStickMap, secondStickProb, tunedRgb } = matchNeocolorStickBox(
    rgba,
    safeW,
    safeH,
    params.stickCount,
    params.disabledStickCodes ?? [],
    params.medium,
    params.vibrancy,
    params.chalkiness
  );

  const { tx, ty, gradMag, flowAngle } = computeStrokeFlowField(
    tunedRgb,
    safeW,
    safeH,
    params.contourFollow,
    params.strokeAngleDeg
  );

  // Initialize shaded toned pastel paper + separate pigment accumulation layer so
  // paper tooth valleys physically resist pigment fill across overlapping strokes.
  const paperRgb = hexToRgb(params.paperHex);
  const paperR = new Float32Array(n);
  const paperG = new Float32Array(n);
  const paperB = new Float32Array(n);
  const pigmentR = new Float32Array(n);
  const pigmentG = new Float32Array(n);
  const pigmentB = new Float32Array(n);
  const depositMap = new Float32Array(n);
  const impastoHeight = new Float32Array(n);
  const toothCap = new Float32Array(n);

  const isOil = params.medium === 'oil-pastel';
  const baseWidth = clamp(params.strokeWidth, 3, 18);
  const baseLength = clamp(params.strokeLength, 8, 44);
  const pressure = clamp(params.pressure, 0.2, 1.0);
  const toothStrength = clamp(params.toothStrength, 0, 1);

  // Valley threshold: light pressure + high tooth lets toned paper valleys breathe cleanly
  const valleyCut = isOil
    ? toothStrength * (0.54 - 0.34 * pressure)
    : toothStrength * (0.76 - 0.42 * pressure);

  for (let p = 0; p < n; p++) {
    const ph = paperHeight[p];
    const shade = 1 + (ph - 0.5) * (0.08 + toothStrength * 0.24);
    const pr0 = clamp(paperRgb.r * shade, 0, 255);
    const pg0 = clamp(paperRgb.g * shade, 0, 255);
    const pb0 = clamp(paperRgb.b * shade, 0, 255);
    paperR[p] = pr0;
    paperG[p] = pg0;
    paperB[p] = pb0;
    pigmentR[p] = pr0;
    pigmentG[p] = pg0;
    pigmentB[p] = pb0;

    if (toothStrength <= 0.001) {
      toothCap[p] = 1.0;
    } else {
      const accept = smoothstep(valleyCut - 0.14, valleyCut + 0.24, ph);
      // Higher toothStrength enforces deeper paper-valley resistance; higher pressure packs deeper into valleys
      const valleyResistance = toothStrength * (1 - (isOil ? 0.35 : 0.18) * pressure * pressure);
      toothCap[p] = clamp(1 - valleyResistance * (1 - accept), 0, 1);
    }
  }

  // Pre-compute rendered pigment RGB for each active Neocolor II stick.
  // When trueStickColor is enabled, deposit exact listed hex RGB without medium/vibrancy/chalkiness tinting.
  const stickRenderRgb: Array<[number, number, number]> = params.trueStickColor
    ? sticks.map((st) => [st.r, st.g, st.b])
    : sticks.map((st) =>
        tunePigmentRgb(st.r, st.g, st.b, params.medium, params.vibrancy, params.chalkiness)
      );

  // Resolve pigment strictly from the Caran d'Ache Neocolor II Box of 30 sticks.
  // When a source hue sits between two real sticks, underpainting & scumble strokes
  // optically layer the 2nd-nearest Neocolor II stick beneath the 1st-nearest stick.
  const getPigmentAt = (
    p: number,
    passIdx: number,
    jitterSeed: number
  ): [number, number, number] => {
    const prob2 = secondStickProb[p] / 255;
    let useSecond = false;
    if (prob2 > 0.01) {
      const roll = hash01(p, jitterSeed, 211);
      // Favor 2nd stick slightly more on under-painting pass (pass 0) for authentic optical layering
      const threshold = passIdx === 0 ? Math.min(0.65, prob2 * 1.45) : passIdx === 1 ? prob2 * 0.75 : 0;
      useSecond = roll < threshold;
    }
    const idx = useSecond ? secondStickMap[p] : stickMap[p];
    const rgb = stickRenderRgb[idx] ?? stickRenderRgb[0];
    if (!rgb) return [paperRgb.r, paperRgb.g, paperRgb.b];
    return rgb;
  };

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
    const pad = Math.ceil(Math.hypot(halfLen, halfW)) + 1;
    const x0 = Math.max(0, Math.floor(cx - pad));
    const x1 = Math.min(safeW - 1, Math.ceil(cx + pad));
    const y0 = Math.max(0, Math.floor(cy - pad));
    const y1 = Math.min(safeH - 1, Math.ceil(cy + pad));

    const invHalfLen = 1 / Math.max(1, halfLen);
    const invHalfW = 1 / Math.max(0.75, halfW);
    const phaseA = hash01(strokeId, params.seed, 307) * Math.PI * 2;
    const phaseB = hash01(strokeId, params.seed, 313) * Math.PI * 2;

    // Soft pastel threshold: pigment catches raised paper peaks; high pressure packs into valleys
    const dryCutoff = isOil
      ? (1 - strokePressure * 0.78) * toothStrength * 0.56
      : (1 - strokePressure * 0.72) * toothStrength * 0.86;

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const row = y * safeW;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        // Local stroke coordinates: u along stroke [-1..1], v across stick width [-1..1]
        const u = (dx * dirX + dy * dirY) * invHalfLen;
        const v = (dx * perpX + dy * perpY) * invHalfW;
        const absU = Math.abs(u);
        const absV = Math.abs(v);
        if (absU > 1.02 || absV > 1.02) continue;

        // Rounded chisel / pastel stick capsule footprint
        const corner = Math.max(0, absU - 0.62) / 0.38;
        const tipFade = 1 - corner * corner;
        if (tipFade <= 0.01) continue;

        const edgeFade = smoothstep(1.02, isOil ? 0.72 : 0.55, absV);
        const p = row + x;
        const cap = toothCap[p];
        if (cap <= 0.015) continue;
        const ph = paperHeight[p];

        // Internal bristle / wax striation grooves running along stroke length
        const striation =
          0.5 +
          0.32 * Math.sin(v * 9.5 + phaseA + u * 0.8) +
          0.18 * Math.cos(v * 19.0 + phaseB);

        if (isOil) {
          // Oil pastel: thick opaque buttery deposit with waxy ridge build-up and slight sgraffito skip on valleys
          const toothMask = smoothstep(dryCutoff - 0.14, dryCutoff + 0.22, ph + (1 - absU) * 0.08);
          const waxCoverage = clamp(
            edgeFade * tipFade * (1 - toothStrength * (1 - toothMask)) * (0.68 + 0.32 * striation) * (0.55 + 0.45 * strokePressure),
            0,
            0.96
          );
          if (waxCoverage <= 0.02) continue;

          // Blend stroke into pigment layer (fresh strokes cover underlying pigment thickly)
          const prevDep = depositMap[p];
          const colorBlend = prevDep < 0.02 ? 1.0 : waxCoverage;
          const invC = 1 - colorBlend;
          pigmentR[p] = pigmentR[p] * invC + pr * colorBlend;
          pigmentG[p] = pigmentG[p] * invC + pg * colorBlend;
          pigmentB[p] = pigmentB[p] * invC + pb * colorBlend;

          // Deposit approaches per-pixel tooth ceiling without burying deep paper valleys
          depositMap[p] = Math.min(cap, prevDep + (cap - prevDep) * waxCoverage * 0.78);

          // Build 3D impasto height: thicker along stick edges (wax bead) and internal striations
          const edgeBead = 0.55 + 0.45 * smoothstep(0.45, 0.9, absV) * (1 - smoothstep(0.9, 1.02, absV));
          const ridge = waxCoverage * (0.55 + 0.45 * striation) * edgeBead * cap;
          impastoHeight[p] = Math.min(1.6, impastoHeight[p] * 0.72 + ridge * 0.85);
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

          const prevDep = depositMap[p];
          const colorBlend = prevDep < 0.02 ? 1.0 : dryOpacity;
          const invC = 1 - colorBlend;
          pigmentR[p] = pigmentR[p] * invC + pr * colorBlend;
          pigmentG[p] = pigmentG[p] * invC + pg * colorBlend;
          pigmentB[p] = pigmentB[p] * invC + pb * colorBlend;

          depositMap[p] = Math.min(cap, prevDep + (cap - prevDep) * dryOpacity * 0.72);
          impastoHeight[p] = Math.min(1, impastoHeight[p] + dryOpacity * 0.35 * cap);
        }
      }
    }
  };

  // Multi-pass painter's algorithm:
  //   Pass 0: Broad underpainting / side-of-stick block-in (lightly scumbled across paper tooth)
  //   Pass 1: Main directional contour strokes
  //   Pass 2: Crisp detail & luminous highlight accents along strong edges / bright passages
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
      pressureMult: isOil ? 0.78 : 0.62,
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
      pressureMult: isOil ? 1.15 : 1.08,
      detailOnly: true,
    },
  ];

  // Collect stroke descriptors per pass and shuffle deterministically so overlapping strokes look organic (not scanline-ordered!)
  for (let passIdx = 0; passIdx < passes.length; passIdx++) {
    const pass = passes[passIdx];
    const stepX = Math.max(2.5, baseWidth * pass.stepMult);
    const stepY = Math.max(2.5, baseWidth * pass.stepMult);
    const cols = Math.ceil(safeW / stepX);
    const rows = Math.ceil(safeH / stepY);
    const totalCells = cols * rows;

    // Deterministic pseudo-random permutation via prime coprime stepping (O(1) memory shuffle!)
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
        // Only place fine accent strokes near edges or bright chalk highlights
        const lum = (0.2126 * tunedRgb[p * 3] + 0.7152 * tunedRgb[p * 3 + 1] + 0.0722 * tunedRgb[p * 3 + 2]) / 255;
        if (gradMag[p] < 0.22 && lum < 0.74) continue;
      }

      const [pr, pg, pb] = getPigmentAt(p, passIdx, passIdx * 101 + idx);

      // Slight organic hand jitter in stroke angle and length
      const jitterAng = (hash01(gx, gy, params.seed + passIdx * 53 + 19) - 0.5) * 0.16;
      const ca = Math.cos(jitterAng);
      const sa = Math.sin(jitterAng);
      const dirX = tx[p] * ca - ty[p] * sa;
      const dirY = tx[p] * sa + ty[p] * ca;

      const lenVar = 0.75 + hash01(gx, gy, params.seed + passIdx * 61 + 23) * 0.5;
      const wVar = 0.82 + hash01(gx, gy, params.seed + passIdx * 67 + 29) * 0.36;
      const halfLen = Math.max(2, baseLength * pass.lenMult * lenVar * 0.5);
      const halfW = Math.max(1.2, baseWidth * pass.widthMult * wVar * 0.5);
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

  // Soft pastel chamois smudging operates on the pigment layer itself so paper color & relief
  // can be re-composited instantaneously on the main thread without re-stamping strokes.
  const finalPigmentRgb = new Uint8ClampedArray(n * 3);

  if (!isOil && params.smudgeAmount > 0.01) {
    const smudge = clamp(params.smudgeAmount, 0, 1);
    const smudgeDist = 1.5 + smudge * 4.5;

    for (let y = 0; y < safeH; y++) {
      const row = y * safeW;
      for (let x = 0; x < safeW; x++) {
        const p = row + x;
        const dx = tx[p] * smudgeDist;
        const dy = ty[p] * smudgeDist;

        let accR = pigmentR[p] * 0.36;
        let accG = pigmentG[p] * 0.36;
        let accB = pigmentB[p] * 0.36;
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
          if (depositMap[sp] < 0.03) continue;
          const colorDiff =
            Math.abs(pigmentR[sp] - pigmentR[p]) +
            Math.abs(pigmentG[sp] - pigmentG[p]) +
            Math.abs(pigmentB[sp] - pigmentB[p]);
          const edgeKeep = colorDiff < 140 ? 1 : 0.22;
          const wt = taps[t][1] * edgeKeep;
          accR += pigmentR[sp] * wt;
          accG += pigmentG[sp] * wt;
          accB += pigmentB[sp] * wt;
          wSum += wt;
        }

        const blend = smudge * 0.78 * (0.35 + 0.65 * depositMap[p]);
        const invB = 1 - blend;
        const j = p * 3;
        finalPigmentRgb[j] = clamp(Math.round(pigmentR[p] * invB + (accR / wSum) * blend), 0, 255);
        finalPigmentRgb[j + 1] = clamp(Math.round(pigmentG[p] * invB + (accG / wSum) * blend), 0, 255);
        finalPigmentRgb[j + 2] = clamp(Math.round(pigmentB[p] * invB + (accB / wSum) * blend), 0, 255);
      }
    }
  } else {
    for (let p = 0, j = 0; p < n; p++, j += 3) {
      finalPigmentRgb[j] = clamp(Math.round(pigmentR[p]), 0, 255);
      finalPigmentRgb[j + 1] = clamp(Math.round(pigmentG[p]), 0, 255);
      finalPigmentRgb[j + 2] = clamp(Math.round(pigmentB[p]), 0, 255);
    }
  }

  const outRgba = compositePastelSurface(
    finalPigmentRgb,
    paperHeight,
    depositMap,
    impastoHeight,
    safeW,
    safeH,
    params.medium,
    params.paperHex,
    toothStrength,
    params.impastoRelief
  );

  // Compute pigment coverage & paper show-through metrics
  let sumDeposit = 0;
  let barePaperPixels = 0;
  for (let p = 0; p < n; p++) {
    sumDeposit += depositMap[p];
    if (depositMap[p] < 0.35) barePaperPixels++;
  }
  const pigmentCoveragePct = Math.round((sumDeposit / n) * 1000) / 10;
  const paperShowThroughPct = Math.round((barePaperPixels / n) * 1000) / 10;
  const physicalWidthMm = Math.round(Math.max(20, params.drawingWidthIn * 25.4) * 10) / 10;
  const physicalHeightMm = Math.round(physicalWidthMm * (safeH / safeW) * 10) / 10;

  const warnings: string[] = [];
  let status: PastelPreflight['status'] = 'safe';
  if (!isOil && pressure > 0.92 && toothStrength > 0.25) {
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

  return {
    width: safeW,
    height: safeH,
    medium: params.medium,
    compositeRgba: outRgba,
    pigmentRgb: finalPigmentRgb,
    paperHeight,
    depositMap,
    impastoHeight,
    flowAngle,
    stickMap,
    sticks,
    preflight: {
      medium: params.medium,
      paperType: params.paperType,
      physicalWidthMm,
      physicalHeightMm,
      pigmentCoveragePct,
      paperShowThroughPct,
      strokeCount,
      stickCount: sticks.length,
      status,
      warnings,
    },
  };
}

/** Fast surface compositing pass: blends accumulated pigment over toned paper + raking-light / tooth relief. */
export function compositePastelSurface(
  pigmentRgb: Uint8ClampedArray,
  paperHeight: Float32Array,
  depositMap: Float32Array,
  impastoHeight: Float32Array,
  width: number,
  height: number,
  medium: PastelMedium,
  paperHex: string,
  toothStrengthRaw: number,
  impastoReliefRaw: number
): Uint8ClampedArray {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  if (n === 0) return out;

  const paperRgb = hexToRgb(paperHex);
  const toothStrength = clamp(toothStrengthRaw, 0, 1);
  const isOil = medium === 'oil-pastel';

  if (isOil) {
    const relief = clamp(impastoReliefRaw, 0, 1);
    const paperReliefW = 0.55 * toothStrength;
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
        const dep = depositMap[p];
        const invD = 1 - dep;
        const baseR = clamp(paperRgb.r * paperShade, 0, 255) * invD + pigmentRgb[j] * dep;
        const baseG = clamp(paperRgb.g * paperShade, 0, 255) * invD + pigmentRgb[j + 1] * dep;
        const baseB = clamp(paperRgb.b * paperShade, 0, 255) * invD + pigmentRgb[j + 2] * dep;

        let shade = (ph - 0.5) * 20 * toothStrength;
        if (relief > 0.01 || toothStrength > 0.01) {
          const xPrev = Math.max(0, x - 1);
          const xNext = Math.min(width - 1, x + 1);
          const hL = impastoHeight[row + xPrev] * relief + paperHeight[row + xPrev] * paperReliefW;
          const hR = impastoHeight[row + xNext] * relief + paperHeight[row + xNext] * paperReliefW;
          const hU = impastoHeight[yPrev + x] * relief + paperHeight[yPrev + x] * paperReliefW;
          const hD = impastoHeight[yNext + x] * relief + paperHeight[yNext + x] * paperReliefW;
          const directional = -((hR - hL) * 0.72 + (hD - hU) * 0.72);
          shade += directional * 36;
        }

        out[i] = clamp(Math.round(baseR + shade * 1.02), 0, 255);
        out[i + 1] = clamp(Math.round(baseG + shade), 0, 255);
        out[i + 2] = clamp(Math.round(baseB + shade * 0.94), 0, 255);
        out[i + 3] = 255;
      }
    }
    return out;
  }

  for (let p = 0, i = 0, j = 0; p < n; p++, i += 4, j += 3) {
    const ph = paperHeight[p];
    const paperShade = 1 + (ph - 0.5) * (0.08 + toothStrength * 0.24);
    const dep = depositMap[p];
    const invD = 1 - dep;
    const baseR = clamp(paperRgb.r * paperShade, 0, 255) * invD + pigmentRgb[j] * dep;
    const baseG = clamp(paperRgb.g * paperShade, 0, 255) * invD + pigmentRgb[j + 1] * dep;
    const baseB = clamp(paperRgb.b * paperShade, 0, 255) * invD + pigmentRgb[j + 2] * dep;
    const dust = (ph - 0.5) * 28 * toothStrength * (0.45 + 0.55 * dep);
    out[i] = clamp(Math.round(baseR + dust), 0, 255);
    out[i + 1] = clamp(Math.round(baseG + dust), 0, 255);
    out[i + 2] = clamp(Math.round(baseB + dust), 0, 255);
    out[i + 3] = 255;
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
  const { width, height, compositeRgba, pigmentRgb, paperHeight, depositMap, impastoHeight, flowAngle, stickMap, sticks } =
    result;
  const n = width * height;
  if (n === 0) return new Uint8ClampedArray(0);

  if (viewMode === 'composite') {
    if (finishOpts && pigmentRgb.length === n * 3 && impastoHeight.length === n) {
      return compositePastelSurface(
        pigmentRgb,
        paperHeight,
        depositMap,
        impastoHeight,
        width,
        height,
        result.medium,
        paperHex,
        finishOpts.toothStrength,
        finishOpts.impastoRelief
      );
    }
    return compositeRgba;
  }

  const out = new Uint8ClampedArray(n * 4);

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
    // Hue encodes local stroke tangent angle [0..PI], brightness encodes pigment deposit density
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const ang = flowAngle[p] * 2; // [0..2PI]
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

/** Build printable pastel box & recipe notes text. */
export function buildPastelRecipeNotes(
  title: string,
  params: PastelChalkParams,
  result: PastelChalkResult
): string {
  const lines: string[] = [
    `--- ${title.toUpperCase()} — PASTEL & CHALK STUDIO SHEET ---`,
    `Medium: ${params.medium === 'oil-pastel' ? 'Oil Pastel (Impasto)' : 'Soft / Chalk Pastel'} | Paper: ${params.paperType} (${params.paperHex})`,
    `Size: ${params.drawingWidthIn.toFixed(1)} in (${result.preflight.physicalWidthMm} × ${result.preflight.physicalHeightMm} mm)`,
    `Strokes: ${params.strokeWidth}×${params.strokeLength} px | Pressure: ${Math.round(params.pressure * 100)}% | Tooth: ${Math.round(params.toothStrength * 100)}% | Contour Follow: ${Math.round(params.contourFollow * 100)}%`,
    params.medium === 'oil-pastel'
      ? `Oil Impasto Relief: ${Math.round(params.impastoRelief * 100)}% | Vibrancy: ${Math.round(params.vibrancy * 100)}%${params.trueStickColor ? ' | True Stick Color: On' : ''}`
      : `Soft Smudge: ${Math.round(params.smudgeAmount * 100)}% | Matte Chalkiness: ${Math.round(params.chalkiness * 100)}%${params.trueStickColor ? ' | True Stick Color: On' : ''}`,
    `Pigment Coverage: ${result.preflight.pigmentCoveragePct.toFixed(1)}% | Toned Paper Peek-Through: ${result.preflight.paperShowThroughPct.toFixed(1)}%`,
  ];

  if (result.sticks.length > 0) {
    lines.push(
      '',
      `CARAN D'ACHE NEOCOLOR II · BOX OF 30 (7500.330) — ${result.sticks.length} STICKS USED (DARK -> LIGHT):`
    );
    for (const st of result.sticks) {
      lines.push(
        `  • ${st.code} ${st.name.padEnd(16, ' ')} ${st.hex.toUpperCase()} (${st.coveragePct.toFixed(1)}%)`
      );
    }
  }

  return lines.join('\n');
}
