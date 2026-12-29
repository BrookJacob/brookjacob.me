/**
 * Pastel & Chalk Studio DSP Engine
 *
 * Pure TypeScript module (zero DOM dependencies) emulating physical pastel
 * drawing & chalk-manner print/study media:
 *   1. Soft / Chalk Pastel: dry pigment catching raised paper tooth (scumbling),
 *      toned substrate peek-through in valleys, matte chalk lift, and directional
 *      finger/chamois smudging along contour tangents.
 *   2. Oil Pastel: opaque buttery directional impasto strokes with internal wax
 *      striations, chroma richness, subtle sgraffito drag, and raking-light
 *      impasto ridge shading.
 *   3. Procedural Paper Substrates: Ingres Laid (ribs + chain lines), Sanded
 *      Pastel Board (mineral grit), Cold-Press Cotton Rag, and Woven Canvas.
 *   4. Pastel Box Stick Palette: deterministic CIELAB K-Means++ extraction of
 *      real-world stick swatches with coverage % for studio reference cards.
 */
import { hexToRgb, labToRgb, rgbToHex, rgbToLab } from './colorMath';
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

export interface PastelStickSwatch {
  index: number;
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
  /** Constrain pigments to an extracted finite pastel stick box. */
  useStickPalette: boolean;
  /** Number of pastel sticks in the extracted box (6..32). */
  stickCount: number;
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
  useStickPalette: true,
  stickCount: 18,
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
  /** Procedural paper substrate heightmap in [0, 1]. */
  paperHeight: Float32Array;
  /** Combined impasto / pigment deposit thickness map in [0, 1]. */
  depositMap: Float32Array;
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
        h = clamp(o1 * 0.45 + o2 * 0.35 + o3 * 0.2, 0, 1);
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
 * Deterministic CIELAB K-Means++ extraction of a finite pastel stick palette.
 * Returns sorted sticks (darkest -> lightest) and per-pixel nearest stick index map.
 */
function extractPastelStickBox(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  stickCount: number,
  medium: PastelMedium,
  vibrancy: number,
  chalkiness: number,
  seed: number
): {
  sticks: PastelStickSwatch[];
  stickMap: Uint8Array;
  tunedRgb: Float32Array;
} {
  const n = width * height;
  const k = clamp(Math.round(stickCount), 4, 32);

  // Pre-tune source pixels to pastel pigment colors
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

  // Build strided sample set (up to ~3000 pixels) in CIELAB for fast deterministic K-Means++
  const stride = Math.max(1, Math.floor(n / 2800));
  const sampleCount = Math.ceil(n / stride);
  const sampleLab = new Float32Array(sampleCount * 3);
  for (let s = 0, p = 0; s < sampleCount && p < n; s++, p += stride) {
    const j = p * 3;
    const [L, a, b] = rgbToLab(tunedRgb[j], tunedRgb[j + 1], tunedRgb[j + 2]);
    sampleLab[s * 3] = L;
    sampleLab[s * 3 + 1] = a;
    sampleLab[s * 3 + 2] = b;
  }

  // Seeded K-Means++ initialization
  const centroids = new Float32Array(k * 3);
  const firstIdx = Math.floor(hash01(seed, k, 13) * sampleCount) % sampleCount;
  centroids[0] = sampleLab[firstIdx * 3];
  centroids[1] = sampleLab[firstIdx * 3 + 1];
  centroids[2] = sampleLab[firstIdx * 3 + 2];

  const minDist = new Float32Array(sampleCount).fill(Infinity);
  for (let c = 1; c < k; c++) {
    const prevL = centroids[(c - 1) * 3];
    const prevA = centroids[(c - 1) * 3 + 1];
    const prevB = centroids[(c - 1) * 3 + 2];
    let totalD = 0;
    for (let s = 0; s < sampleCount; s++) {
      const off = s * 3;
      const dL = sampleLab[off] - prevL;
      const da = sampleLab[off + 1] - prevA;
      const db = sampleLab[off + 2] - prevB;
      const d = dL * dL + da * da + db * db;
      if (d < minDist[s]) minDist[s] = d;
      totalD += minDist[s];
    }
    let pick = 0;
    if (totalD > 1e-6) {
      const target = hash01(c, seed, 37) * totalD;
      let acc = 0;
      for (let s = 0; s < sampleCount; s++) {
        acc += minDist[s];
        if (acc >= target) {
          pick = s;
          break;
        }
      }
    } else {
      pick = (c * 7) % sampleCount;
    }
    centroids[c * 3] = sampleLab[pick * 3];
    centroids[c * 3 + 1] = sampleLab[pick * 3 + 1];
    centroids[c * 3 + 2] = sampleLab[pick * 3 + 2];
  }

  // 8 Lloyd iterations on the Lab sample set
  const sumL = new Float64Array(k);
  const sumA = new Float64Array(k);
  const sumB = new Float64Array(k);
  const counts = new Uint32Array(k);

  for (let iter = 0; iter < 8; iter++) {
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    counts.fill(0);

    for (let s = 0; s < sampleCount; s++) {
      const off = s * 3;
      const L = sampleLab[off];
      const a = sampleLab[off + 1];
      const b = sampleLab[off + 2];
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const co = c * 3;
        const dL = L - centroids[co];
        const da = a - centroids[co + 1];
        const db = b - centroids[co + 2];
        const d = dL * dL + da * da + db * db;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      sumL[bestC] += L;
      sumA[bestC] += a;
      sumB[bestC] += b;
      counts[bestC]++;
    }

    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) {
        centroids[c * 3] = sumL[c] / counts[c];
        centroids[c * 3 + 1] = sumA[c] / counts[c];
        centroids[c * 3 + 2] = sumB[c] / counts[c];
      }
    }
  }

  // Sort centroids darkest -> lightest by Lab L*
  const order = Array.from({ length: k }, (_, i) => i).sort(
    (a, b) => centroids[a * 3] - centroids[b * 3]
  );
  const sortedRgb = new Uint8Array(k * 3);
  const sortedLab = new Float32Array(k * 3);
  for (let idx = 0; idx < k; idx++) {
    const src = order[idx];
    const L = centroids[src * 3];
    const a = centroids[src * 3 + 1];
    const b = centroids[src * 3 + 2];
    sortedLab[idx * 3] = L;
    sortedLab[idx * 3 + 1] = a;
    sortedLab[idx * 3 + 2] = b;
    const [r, g, bl] = labToRgb(L, a, b);
    sortedRgb[idx * 3] = r;
    sortedRgb[idx * 3 + 1] = g;
    sortedRgb[idx * 3 + 2] = bl;
  }

  // Assign every pixel to its nearest stick (using fast RGB distance for speed; centroids are Lab-optimal)
  const stickMap = new Uint8Array(n);
  const fullCounts = new Uint32Array(k);
  for (let p = 0, j = 0; p < n; p++, j += 3) {
    const r = tunedRgb[j];
    const g = tunedRgb[j + 1];
    const b = tunedRgb[j + 2];
    let bestC = 0;
    let bestD = Infinity;
    for (let c = 0; c < k; c++) {
      const co = c * 3;
      const dr = r - sortedRgb[co];
      const dg = g - sortedRgb[co + 1];
      const db = b - sortedRgb[co + 2];
      // Perceptual redmean-weighted squared RGB distance
      const d = 2.0 * dr * dr + 4.0 * dg * dg + 3.0 * db * db;
      if (d < bestD) {
        bestD = d;
        bestC = c;
      }
    }
    stickMap[p] = bestC;
    fullCounts[bestC]++;
  }

  const sticks: PastelStickSwatch[] = [];
  for (let c = 0; c < k; c++) {
    const co = c * 3;
    const r = sortedRgb[co];
    const g = sortedRgb[co + 1];
    const b = sortedRgb[co + 2];
    sticks.push({
      index: c,
      hex: rgbToHex(r, g, b),
      r,
      g,
      b,
      coveragePct: n > 0 ? Math.round((fullCounts[c] / n) * 1000) / 10 : 0,
    });
  }

  return { sticks, stickMap, tunedRgb };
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
      paperHeight: new Float32Array(0),
      depositMap: new Float32Array(0),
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

  const { sticks, stickMap, tunedRgb } = extractPastelStickBox(
    rgba,
    safeW,
    safeH,
    params.stickCount,
    params.medium,
    params.vibrancy,
    params.chalkiness,
    params.seed
  );

  const { tx, ty, gradMag, flowAngle } = computeStrokeFlowField(
    tunedRgb,
    safeW,
    safeH,
    params.contourFollow,
    params.strokeAngleDeg
  );

  // Initialize drawing canvas with subtly shaded toned pastel paper
  const paperRgb = hexToRgb(params.paperHex);
  const canvasR = new Float32Array(n);
  const canvasG = new Float32Array(n);
  const canvasB = new Float32Array(n);
  const depositMap = new Float32Array(n);
  const impastoHeight = new Float32Array(n);

  const toothStrength = clamp(params.toothStrength, 0, 1);
  for (let p = 0; p < n; p++) {
    const shade = 1 + (paperHeight[p] - 0.5) * 0.12 * (0.4 + toothStrength * 0.6);
    canvasR[p] = clamp(paperRgb.r * shade, 0, 255);
    canvasG[p] = clamp(paperRgb.g * shade, 0, 255);
    canvasB[p] = clamp(paperRgb.b * shade, 0, 255);
  }

  const isOil = params.medium === 'oil-pastel';
  const baseWidth = clamp(params.strokeWidth, 3, 18);
  const baseLength = clamp(params.strokeLength, 8, 44);
  const pressure = clamp(params.pressure, 0.2, 1.0);

  // Helper to resolve pigment RGB at a seed pixel (either finite stick box or continuous pigment)
  const getPigmentAt = (
    p: number,
    jitterSeed: number
  ): [number, number, number] => {
    let pr: number;
    let pg: number;
    let pb: number;
    if (params.useStickPalette && sticks.length > 0) {
      const st = sticks[stickMap[p]];
      // Blend 82% stick swatch + 18% local source so optical broken-color layering feels alive
      pr = st.r * 0.82 + tunedRgb[p * 3] * 0.18;
      pg = st.g * 0.82 + tunedRgb[p * 3 + 1] * 0.18;
      pb = st.b * 0.82 + tunedRgb[p * 3 + 2] * 0.18;
    } else {
      pr = tunedRgb[p * 3];
      pg = tunedRgb[p * 3 + 1];
      pb = tunedRgb[p * 3 + 2];
    }
    // Subtle hand-picked stick variation for broken-color vibrancy
    const jAmt = isOil ? 10 : 12;
    pr = clamp(pr + (hash01(p, jitterSeed, 211) - 0.5) * jAmt, 0, 255);
    pg = clamp(pg + (hash01(p, jitterSeed, 223) - 0.5) * jAmt, 0, 255);
    pb = clamp(pb + (hash01(p, jitterSeed, 227) - 0.5) * jAmt, 0, 255);
    return [pr, pg, pb];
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
      ? (1 - strokePressure) * toothStrength * 0.42
      : (1 - strokePressure) * toothStrength * 0.88;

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
        const ph = paperHeight[p];

        // Internal bristle / wax striation grooves running along stroke length
        const striation =
          0.5 +
          0.32 * Math.sin(v * 9.5 + phaseA + u * 0.8) +
          0.18 * Math.cos(v * 19.0 + phaseB);

        if (isOil) {
          // Oil pastel: thick opaque buttery deposit with waxy ridge build-up and slight sgraffito skip on valleys
          const toothMask = smoothstep(dryCutoff - 0.16, dryCutoff + 0.24, ph + (1 - absU) * 0.12);
          const waxCoverage = clamp(
            edgeFade * tipFade * toothMask * (0.68 + 0.32 * striation) * (0.55 + 0.45 * strokePressure),
            0,
            0.96
          );
          if (waxCoverage <= 0.02) continue;

          // Rich opaque buttery blend (oil pastel covers underlying strokes thickly)
          const inv = 1 - waxCoverage;
          canvasR[p] = canvasR[p] * inv + pr * waxCoverage;
          canvasG[p] = canvasG[p] * inv + pg * waxCoverage;
          canvasB[p] = canvasB[p] * inv + pb * waxCoverage;
          depositMap[p] = Math.min(1, depositMap[p] + waxCoverage * (1 - depositMap[p] * 0.45));

          // Build 3D impasto height: thicker along stick edges (wax bead) and internal striations
          const edgeBead = 0.55 + 0.45 * smoothstep(0.45, 0.9, absV) * (1 - smoothstep(0.9, 1.02, absV));
          const ridge = waxCoverage * (0.55 + 0.45 * striation) * edgeBead;
          impastoHeight[p] = Math.min(1.6, impastoHeight[p] * 0.72 + ridge * 0.85);
        } else {
          // Soft / chalk pastel: dry pigment catches raised paper peaks, skipping deep valleys
          // Slight pigment depletion toward stroke tail (u > 0)
          const tailDepletion = 1 - Math.max(0, u) * 0.28;
          const chalkGrain = ph * 0.78 + striation * 0.22;
          const toothCatch = smoothstep(
            dryCutoff - 0.14,
            dryCutoff + 0.22,
            chalkGrain * tailDepletion + strokePressure * 0.14
          );
          const dryOpacity = clamp(
            edgeFade * tipFade * toothCatch * (0.48 + 0.52 * strokePressure),
            0,
            0.92
          );
          if (dryOpacity <= 0.02) continue;

          const inv = 1 - dryOpacity;
          canvasR[p] = canvasR[p] * inv + pr * dryOpacity;
          canvasG[p] = canvasG[p] * inv + pg * dryOpacity;
          canvasB[p] = canvasB[p] * inv + pb * dryOpacity;
          depositMap[p] = Math.min(1, depositMap[p] + dryOpacity * (1 - depositMap[p] * 0.55));
          impastoHeight[p] = Math.min(1, impastoHeight[p] + dryOpacity * 0.35);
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

      const [pr, pg, pb] = getPigmentAt(p, passIdx * 101 + idx);

      // Skip laying down pigment identical to bare toned paper during soft-pastel under-pass so real paper breathes
      if (!isOil && passIdx === 0) {
        const paperDiff =
          Math.abs(pr - paperRgb.r) + Math.abs(pg - paperRgb.g) + Math.abs(pb - paperRgb.b);
        if (paperDiff < 38 && pressure < 0.88) continue;
      }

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

  // Medium-specific finishing pass:
  //   - Soft pastel: directional finger / chamois smudging along contour tangent + dry surface chalk dust
  //   - Oil pastel: raking studio light shading over 3D waxy impasto ridges
  const outRgba = new Uint8ClampedArray(n * 4);

  if (!isOil && params.smudgeAmount > 0.01) {
    const smudge = clamp(params.smudgeAmount, 0, 1);
    const smudgeDist = 1.5 + smudge * 4.5;
    const smR = new Float32Array(n);
    const smG = new Float32Array(n);
    const smB = new Float32Array(n);

    for (let y = 0; y < safeH; y++) {
      const row = y * safeW;
      for (let x = 0; x < safeW; x++) {
        const p = row + x;
        const dx = tx[p] * smudgeDist;
        const dy = ty[p] * smudgeDist;

        // 5-tap directional kernel along local stroke tangent
        let accR = canvasR[p] * 0.36;
        let accG = canvasG[p] * 0.36;
        let accB = canvasB[p] * 0.36;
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
          // Edge-preserving smudge: avoid smearing across strong contrast boundaries
          const colorDiff =
            Math.abs(canvasR[sp] - canvasR[p]) +
            Math.abs(canvasG[sp] - canvasG[p]) +
            Math.abs(canvasB[sp] - canvasB[p]);
          const edgeKeep = colorDiff < 140 ? 1 : 0.22;
          const wt = taps[t][1] * edgeKeep;
          accR += canvasR[sp] * wt;
          accG += canvasG[sp] * wt;
          accB += canvasB[sp] * wt;
          wSum += wt;
        }

        const blend = smudge * 0.78 * (0.55 + 0.45 * depositMap[p]);
        const invB = 1 - blend;
        smR[p] = canvasR[p] * invB + (accR / wSum) * blend;
        smG[p] = canvasG[p] * invB + (accG / wSum) * blend;
        smB[p] = canvasB[p] * invB + (accB / wSum) * blend;
      }
    }

    for (let p = 0, i = 0; p < n; p++, i += 4) {
      // Subtle powdery tooth modulation keeps smudged soft pastel velvety and tactile
      const dust = (paperHeight[p] - 0.5) * 14 * toothStrength * (0.4 + 0.6 * depositMap[p]);
      outRgba[i] = clamp(Math.round(smR[p] + dust), 0, 255);
      outRgba[i + 1] = clamp(Math.round(smG[p] + dust), 0, 255);
      outRgba[i + 2] = clamp(Math.round(smB[p] + dust), 0, 255);
      outRgba[i + 3] = 255;
    }
  } else if (isOil) {
    const relief = clamp(params.impastoRelief, 0, 1);
    for (let y = 0; y < safeH; y++) {
      const row = y * safeW;
      const yPrev = Math.max(0, y - 1) * safeW;
      const yNext = Math.min(safeH - 1, y + 1) * safeW;
      for (let x = 0; x < safeW; x++) {
        const p = row + x;
        const i = p * 4;
        const xPrev = Math.max(0, x - 1);
        const xNext = Math.min(safeW - 1, x + 1);

        let shade = 0;
        if (relief > 0.01) {
          // Combined impasto wax height + underlying paper/canvas tooth
          const hL = impastoHeight[row + xPrev] + paperHeight[row + xPrev] * 0.22 * toothStrength;
          const hR = impastoHeight[row + xNext] + paperHeight[row + xNext] * 0.22 * toothStrength;
          const hU = impastoHeight[yPrev + x] + paperHeight[yPrev + x] * 0.22 * toothStrength;
          const hD = impastoHeight[yNext + x] + paperHeight[yNext + x] * 0.22 * toothStrength;
          const dhx = hR - hL;
          const dhy = hD - hU;
          // Raking studio light from upper-left (-0.7, -0.7)
          const directional = -(dhx * 0.72 + dhy * 0.72);
          // Warm waxy specular gleam on steep ridge crests + soft opposite micro-shadow
          shade = directional * relief * 34;
        }

        outRgba[i] = clamp(Math.round(canvasR[p] + shade * 1.02), 0, 255);
        outRgba[i + 1] = clamp(Math.round(canvasG[p] + shade), 0, 255);
        outRgba[i + 2] = clamp(Math.round(canvasB[p] + shade * 0.94), 0, 255);
        outRgba[i + 3] = 255;
      }
    }
  } else {
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const dust = (paperHeight[p] - 0.5) * 14 * toothStrength * (0.4 + 0.6 * depositMap[p]);
      outRgba[i] = clamp(Math.round(canvasR[p] + dust), 0, 255);
      outRgba[i + 1] = clamp(Math.round(canvasG[p] + dust), 0, 255);
      outRgba[i + 2] = clamp(Math.round(canvasB[p] + dust), 0, 255);
      outRgba[i + 3] = 255;
    }
  }

  // Compute pigment coverage & paper show-through metrics
  let sumDeposit = 0;
  let barePaperPixels = 0;
  for (let p = 0; p < n; p++) {
    sumDeposit += depositMap[p];
    if (depositMap[p] < 0.22) barePaperPixels++;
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
    paperHeight,
    depositMap,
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
      stickCount: params.useStickPalette ? sticks.length : 0,
      status,
      warnings,
    },
  };
}

/** Render the active diagnostic or proof view to an RGBA pixel buffer. */
export function renderPastelViewRgba(
  result: PastelChalkResult,
  viewMode: PastelViewMode,
  paperHex: string
): Uint8ClampedArray {
  const { width, height, compositeRgba, paperHeight, depositMap, flowAngle, stickMap, sticks } =
    result;
  const n = width * height;
  if (n === 0) return new Uint8ClampedArray(0);

  if (viewMode === 'composite') {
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
      ? `Oil Impasto Relief: ${Math.round(params.impastoRelief * 100)}% | Vibrancy: ${Math.round(params.vibrancy * 100)}%`
      : `Soft Smudge: ${Math.round(params.smudgeAmount * 100)}% | Matte Chalkiness: ${Math.round(params.chalkiness * 100)}%`,
    `Pigment Coverage: ${result.preflight.pigmentCoveragePct.toFixed(1)}% | Toned Paper Peek-Through: ${result.preflight.paperShowThroughPct.toFixed(1)}%`,
  ];

  if (result.sticks.length > 0) {
    lines.push('', `PASTEL STICK BOX (${result.sticks.length} STICKS · DARK -> LIGHT):`);
    for (const st of result.sticks) {
      lines.push(
        `  • Stick ${String(st.index + 1).padStart(2, '0')}: ${st.hex.toUpperCase()} (${st.coveragePct.toFixed(1)}%)`
      );
    }
  }

  return lines.join('\n');
}
