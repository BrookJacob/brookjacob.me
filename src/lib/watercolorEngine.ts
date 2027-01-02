/**
 * Watercolor Studio — Painterly Brush-and-Wash & Shallow-Water Fluid DSP Engine
 *
 * Pure TypeScript worker-safe module (zero DOM dependencies) emulating true
 * transparent watercolor painting grounded in `docs/Watercolor Crash Course.md`:
 *   1. Structure-tensor contour flow field + edge-preserving simplification (`detailLevel`).
 *   2. Organic superpixel wash-shape segmentation (`buildWatercolorWashRegions`) turning
 *      photographs into painted wash silhouettes instead of pixel-level tonal filters.
 *   3. Four Watercolor Styles:
 *        - 'layered-glaze'    : Classic overlapping transparent glaze shapes + coffee-ring rims
 *        - 'loose-alla-prima' : Expressive wet-on-wet mop sweeps, color charging & soft blooms
 *        - 'line-and-wash'    : Waterproof fountain-pen contours/hatching + offset loose washes
 *        - 'botanical-crisp'  : Precision wet-on-dry shape locking & smooth glazing gradients
 *   4. Iterative 8-band Kubelka–Munk Curtis shallow-water fluid advection per pass
 *      (`watercolorFluidSim.ts`): outward coffee-ring pigment migration, board-tilt gravity
 *      pooling, mineral granulation valley settling, and subtractive wet-on-wet mixing.
 *   5. Directional split-bristle dry-brush accents, Section 9 texture tricks, Wet-to-Dry
 *      drying shift, 3-Value Thumbnail, and Section 12 Common Problems preflight.
 */
import { hexToRgb, rgbToHex, rgbToLab } from './colorMath';
import { boxBlurFloat } from './dspUtils';
import { classifyPigmentPair, type WatercolorPigmentDef } from './watercolorCatalog';
import { simulateWatercolorFluidPass } from './watercolorFluidSim';
import {
  buildCandidateWatercolorMixTable,
  glazeRgbOverSurfaceFast,
  matchNearestWatercolorMix,
  resolvePigmentConsistencyRgb,
  type SolvedPaletteMix,
} from './watercolorMixing';
import {
  compositeWatercolorRect,
  getActivePigmentsForParams,
  getConsistencySpec,
  getPaperWetnessSpec,
  type PaintConsistency,
  type PaperWetnessState,
  type WatercolorMixSummary,
  type WatercolorPaperFiber,
  type WatercolorPaperFinish,
  type WatercolorParams,
  type WatercolorPassSummary,
  type WatercolorPigmentUsage,
  type WatercolorPreflight,
  type WatercolorProgressFrame,
  type WatercolorResult,
  type WatercolorStyleMode,
  type WatercolorWashColorSampling,
  type WatercolorWashGeometry,
} from './watercolorTypesAndComposite';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hash01(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise2D(x: number, y: number, periodMask: number, seed: number): number {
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
  return (n00 + (n10 - n00) * u) * (1 - v) + (n01 + (n11 - n01) * u) * v;
}

const TILE_SIZE = 512;
const TILE_MASK = TILE_SIZE - 1;
const paperTileCache = new Map<string, Float32Array>();

function buildPaperHeightTile(
  finish: WatercolorPaperFinish,
  fiber: WatercolorPaperFiber,
  seed: number
): Float32Array {
  const key = `${finish}|${fiber}|${seed}`;
  const cached = paperTileCache.get(key);
  if (cached) return cached;

  const tile = new Float32Array(TILE_SIZE * TILE_SIZE);
  const cottonSoftness = fiber === 'cotton-100' ? 1.0 : 0.72;

  for (let y = 0; y < TILE_SIZE; y++) {
    const row = y * TILE_SIZE;
    for (let x = 0; x < TILE_SIZE; x++) {
      let h: number;
      if (finish === 'hot-press') {
        const fine = periodicNoise2D(x * 0.25, y * 0.25, 127, seed + 11);
        const micro = periodicNoise2D(x * 0.5, y * 0.5, 255, seed + 29);
        const calender = periodicNoise2D(x * 0.0625, y * 0.0625, 31, seed + 53);
        h = 0.48 + (fine * 0.45 + micro * 0.35 + calender * 0.2 - 0.5) * 0.34 * cottonSoftness;
      } else if (finish === 'rough') {
        const coarse = periodicNoise2D(x * 0.0625, y * 0.0625, 31, seed + 7);
        const dimple = periodicNoise2D(x * 0.125, y * 0.125, 63, seed + 19);
        const grit = periodicNoise2D(x * 0.5, y * 0.5, 255, seed + 41);
        const combined = coarse * 0.48 + dimple * 0.36 + grit * 0.16;
        h = clamp(Math.pow(combined, 1.15) * 1.08 - 0.04, 0, 1);
      } else {
        const broad = periodicNoise2D(x * 0.0625, y * 0.0625, 31, seed + 3);
        const mid = periodicNoise2D(x * 0.125, y * 0.125, 63, seed + 17);
        const fine = periodicNoise2D(x * 0.5, y * 0.5, 255, seed + 37);
        const raw = broad * 0.38 + mid * 0.42 + fine * 0.2;
        h = clamp(0.5 + (raw - 0.5) * 0.85 * cottonSoftness, 0, 1);
      }
      tile[row + x] = clamp(h, 0, 1);
    }
  }

  if (paperTileCache.size >= 8) {
    const oldest = paperTileCache.keys().next().value;
    if (oldest) paperTileCache.delete(oldest);
  }
  paperTileCache.set(key, tile);
  return tile;
}

export function generateWatercolorPaperHeight(
  width: number,
  height: number,
  finish: WatercolorPaperFinish,
  fiber: WatercolorPaperFiber,
  paperScale: number,
  seed: number
): Float32Array {
  const tile = buildPaperHeightTile(finish, fiber, seed);
  const out = new Float32Array(width * height);
  const invScale = 1 / clamp(paperScale, 0.45, 2.8);
  for (let y = 0; y < height; y++) {
    const ty = (Math.floor(y * invScale) & TILE_MASK) * TILE_SIZE;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const tx = Math.floor(x * invScale) & TILE_MASK;
      out[row + x] = tile[ty + tx];
    }
  }
  return out;
}

export interface WatercolorEngineCache {
  imageKey?: string;
  lum?: Float32Array;
  edgeStrength?: Float32Array;
  flowAngle?: Float32Array;
  coherence?: Float32Array;
  paperKey?: string;
  paperHeight?: Float32Array;
}

export interface GenerateWatercolorOptions {
  cache?: WatercolorEngineCache;
  imageKey?: string;
  previewOnly?: boolean;
  onProgress?: (frame: WatercolorProgressFrame) => void;
}

/** Build a fast 16×16×16 RGB lookup table -> index into `candidates` for O(1) pixel/region matching. */
function buildRgbMixLut(candidates: ReadonlyArray<SolvedPaletteMix>): Uint16Array {
  const lut = new Uint16Array(16 * 16 * 16);
  for (let ri = 0; ri < 16; ri++) {
    const r = Math.round((ri / 15) * 255);
    for (let gi = 0; gi < 16; gi++) {
      const g = Math.round((gi / 15) * 255);
      for (let bi = 0; bi < 16; bi++) {
        const b = Math.round((bi / 15) * 255);
        const match = matchNearestWatercolorMix(r, g, b, candidates);
        const idx = candidates.indexOf(match);
        lut[(ri << 8) | (gi << 4) | bi] = idx >= 0 ? idx : 0;
      }
    }
  }
  return lut;
}

/**
 * Automatically selects the highest-fidelity limited subset of `maxPigments` tubes
 * (e.g. a 3-pigment triad or 4-pigment quartet) from `activePigments` by minimizing
 * perceptual CIELAB reconstruction error across sampled artwork pixels using 1- and
 * 2-pigment Kubelka-Munk mixes.
 */
function selectBestPigmentSubset(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maskingMap: Float32Array,
  activePigments: ReadonlyArray<WatercolorPigmentDef>,
  maxPigments: number,
  consistency: PaintConsistency
): WatercolorPigmentDef[] {
  const pCount = activePigments.length;
  const targetK = clamp(Math.round(maxPigments), 2, pCount);
  if (targetK >= pCount) return [...activePigments];

  // Subsample up to ~750 painted pixels evenly across the image
  const n = width * height;
  const stride = Math.max(1, Math.round(Math.sqrt(n / 750)));
  const sL: number[] = [];
  const sA: number[] = [];
  const sB: number[] = [];
  const sChroma: number[] = [];
  const sLWeight: number[] = [];

  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    for (let x = 0; x < width; x += stride) {
      const p = row + x;
      if (maskingMap[p] > 0.75) continue;
      const o = p * 4;
      const [L, A, B] = rgbToLab(rgba[o], rgba[o + 1], rgba[o + 2]);
      sL.push(L);
      sA.push(A);
      sB.push(B);
      sChroma.push(Math.hypot(A, B));
      sLWeight.push(L > 68 ? 0.16 : 0.32);
    }
  }

  const sCount = sL.length;
  if (sCount === 0) return activePigments.slice(0, targetK);

  const allCandidates = buildCandidateWatercolorMixTable(activePigments, consistency);
  const cCount = allCandidates.length;

  // Group candidate indices by unordered pigment pair (lo, hi) for fast subset scoring
  const pairCands: number[][] = Array.from({ length: pCount * pCount }, () => []);
  const singleCands: number[] = new Array(pCount).fill(0);
  for (let c = 0; c < cCount; c++) {
    const cand = allCandidates[c];
    if (cand.secondaryRatio === 0 || cand.primaryIdx === cand.secondaryIdx) {
      singleCands[cand.primaryIdx] = c;
    } else {
      const lo = Math.min(cand.primaryIdx, cand.secondaryIdx);
      const hi = Math.max(cand.primaryIdx, cand.secondaryIdx);
      pairCands[lo * pCount + hi].push(c);
    }
  }

  // Precompute sample-to-candidate perceptual distance matrix across all 3 dilution stops
  const distMat = new Float32Array(sCount * cCount);

  for (let s = 0; s < sCount; s++) {
    const tL = sL[s];
    const tA = sA[s];
    const tB = sB[s];
    const tc = sChroma[s];
    const hasHue = tc > 3.5;
    const invTc = hasHue ? 1 / tc : 0;
    const lw = sLWeight[s];
    const rowOff = s * cCount;
    for (let c = 0; c < cCount; c++) {
      const cand = allCandidates[c];
      const dL1 = tL - cand.lab[0];
      const dA1 = tA - cand.lab[1];
      const dB1 = tB - cand.lab[2];
      const d1 = dL1 * dL1 * lw + dA1 * dA1 + dB1 * dB1;
      const dL2 = tL - cand.tintLab[0];
      const dA2 = tA - cand.tintLab[1];
      const dB2 = tB - cand.tintLab[2];
      const d2 = dL2 * dL2 * lw + dA2 * dA2 + dB2 * dB2;
      const dL3 = tL - cand.masstoneLab[0];
      const dA3 = tA - cand.masstoneLab[1];
      const dB3 = tB - cand.masstoneLab[2];
      const d3 = dL3 * dL3 * lw + dA3 * dA3 + dB3 * dB3;

      let d = d1;
      let refA = cand.lab[1];
      let refB = cand.lab[2];
      if (d2 < d) {
        d = d2;
        refA = cand.tintLab[1];
        refB = cand.tintLab[2];
      }
      if (d3 < d) {
        d = d3;
        refA = cand.masstoneLab[1];
        refB = cand.masstoneLab[2];
      }

      if (hasHue) {
        const cChroma = Math.hypot(refA, refB);
        if (cChroma < tc * 0.45) {
          const def = tc * 0.45 - cChroma;
          d += def * def * 0.85;
        }
        if (cChroma > 3) {
          const cosHue = (tA * refA + tB * refB) * invTc / cChroma;
          if (cosHue < 0.85) {
            const hueErr = (0.85 - cosHue) * Math.min(35, tc);
            d += hueErr * hueErr * 0.6;
          }
        } else {
          d += tc * tc * 0.55;
        }
      }
      distMat[rowOff + c] = d;
    }
  }

  // Step 1: Exact best 2-pigment pair across all pairs (a, b)
  let bestPairErr = Infinity;
  let bestA = 0;
  let bestB = 1;
  for (let a = 0; a < pCount; a++) {
    const ca = singleCands[a];
    for (let b = a + 1; b < pCount; b++) {
      const cb = singleCands[b];
      const pList = pairCands[a * pCount + b];
      let totalErr = 0;
      for (let s = 0; s < sCount; s++) {
        const off = s * cCount;
        let e = distMat[off + ca];
        const eb = distMat[off + cb];
        if (eb < e) e = eb;
        for (let k = 0; k < pList.length; k++) {
          const ep = distMat[off + pList[k]];
          if (ep < e) e = ep;
        }
        totalErr += e;
        if (totalErr >= bestPairErr) break;
      }
      if (totalErr < bestPairErr) {
        bestPairErr = totalErr;
        bestA = a;
        bestB = b;
      }
    }
  }

  const chosen = [bestA, bestB];
  const chosenSet = new Set<number>(chosen);
  const curBestErr = new Float32Array(sCount);
  {
    const ca = singleCands[bestA];
    const cb = singleCands[bestB];
    const pList = pairCands[bestA * pCount + bestB];
    for (let s = 0; s < sCount; s++) {
      const off = s * cCount;
      let e = Math.min(distMat[off + ca], distMat[off + cb]);
      for (let k = 0; k < pList.length; k++) {
        const ep = distMat[off + pList[k]];
        if (ep < e) e = ep;
      }
      curBestErr[s] = e;
    }
  }

  // Step 2: Greedily add the next pigment that maximally reduces remaining reconstruction error
  while (chosen.length < targetK) {
    let bestAdd = -1;
    let bestGain = -1;

    for (let p = 0; p < pCount; p++) {
      if (chosenSet.has(p)) continue;
      const newCands: number[] = [singleCands[p]];
      for (let i = 0; i < chosen.length; i++) {
        const lo = Math.min(p, chosen[i]);
        const hi = Math.max(p, chosen[i]);
        const pList = pairCands[lo * pCount + hi];
        for (let k = 0; k < pList.length; k++) newCands.push(pList[k]);
      }

      let gain = 0;
      for (let s = 0; s < sCount; s++) {
        const off = s * cCount;
        let bestE = curBestErr[s];
        for (let k = 0; k < newCands.length; k++) {
          const ec = distMat[off + newCands[k]];
          if (ec < bestE) bestE = ec;
        }
        gain += curBestErr[s] - bestE;
      }

      if (gain > bestGain) {
        bestGain = gain;
        bestAdd = p;
      }
    }

    if (bestAdd < 0) break;

    const addCands: number[] = [singleCands[bestAdd]];
    for (let i = 0; i < chosen.length; i++) {
      const lo = Math.min(bestAdd, chosen[i]);
      const hi = Math.max(bestAdd, chosen[i]);
      const pList = pairCands[lo * pCount + hi];
      for (let k = 0; k < pList.length; k++) addCands.push(pList[k]);
    }
    for (let s = 0; s < sCount; s++) {
      const off = s * cCount;
      let bestE = curBestErr[s];
      for (let k = 0; k < addCands.length; k++) {
        const ec = distMat[off + addCands[k]];
        if (ec < bestE) bestE = ec;
      }
      curBestErr[s] = bestE;
    }

    chosen.push(bestAdd);
    chosenSet.add(bestAdd);
  }

  chosen.sort((a, b) => a - b);
  return chosen.map((idx) => activePigments[idx]);
}

/** Compute luminance, Sobel edges, and smoothed structure-tensor contour tangent & coherence. */
function computeStructureTensorAndEdges(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): {
  lum: Float32Array;
  edgeStrength: Float32Array;
  flowAngle: Float32Array;
  coherence: Float32Array;
} {
  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    lum[i] = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
  }

  const edgeStrength = new Float32Array(n);
  const jxx = new Float32Array(n);
  const jyy = new Float32Array(n);
  const jxy = new Float32Array(n);

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      const gx =
        -lum[p - width - 1] + lum[p - width + 1] -
        2 * lum[p - 1] + 2 * lum[p + 1] -
        lum[p + width - 1] + lum[p + width + 1];
      const gy =
        -lum[p - width - 1] - 2 * lum[p - width] - lum[p - width + 1] +
        lum[p + width - 1] + 2 * lum[p + width] + lum[p + width + 1];
      edgeStrength[p] = clamp(Math.sqrt(gx * gx + gy * gy) * 1.15, 0, 1);
      jxx[p] = gx * gx;
      jyy[p] = gy * gy;
      jxy[p] = gx * gy;
    }
  }

  const blurR = Math.max(2, Math.round(Math.min(width, height) * 0.008));
  const sxx = boxBlurFloat(jxx, width, height, blurR);
  const syy = boxBlurFloat(jyy, width, height, blurR);
  const sxy = boxBlurFloat(jxy, width, height, blurR);

  const flowAngle = new Float32Array(n);
  const coherence = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const xx = sxx[i];
    const yy = syy[i];
    const xy = sxy[i];
    const diff = xx - yy;
    const root = Math.sqrt(diff * diff + 4 * xy * xy);
    const l1 = 0.5 * (xx + yy + root);
    const l2 = 0.5 * (xx + yy - root);
    // Contour tangent is perpendicular to gradient eigenvector
    const gradAng = 0.5 * Math.atan2(2 * xy, diff);
    let tang = gradAng + Math.PI * 0.5;
    if (tang < 0) tang += Math.PI;
    if (tang >= Math.PI) tang -= Math.PI;
    flowAngle[i] = tang;
    coherence[i] = l1 + l2 > 1e-6 ? clamp((l1 - l2) / (l1 + l2), 0, 1) : 0;
  }

  return { lum, edgeStrength, flowAngle, coherence };
}

interface WashRegion {
  id: number;
  cx: number;
  cy: number;
  pixelCount: number;
  meanR: number;
  meanG: number;
  meanB: number;
  meanLum: number;
  mixIdx: number;
  /** Subtle deterministic variation in consistency/offset per hand-painted wash shape. */
  jitterX: number;
  jitterY: number;
  densityJitter: number;
}

function finalizeWashRegions(
  regionMap: Uint16Array,
  regionCount: number,
  rgba: Uint8ClampedArray,
  lum: Float32Array,
  maskingMap: Float32Array,
  width: number,
  height: number,
  rgbLut: Uint16Array,
  washColorSampling: WatercolorWashColorSampling,
  wideJitter: boolean,
  seed: number
): WashRegion[] {
  const mSumX = new Float64Array(regionCount);
  const mSumY = new Float64Array(regionCount);
  const sumR = new Float64Array(regionCount);
  const sumG = new Float64Array(regionCount);
  const sumBl = new Float64Array(regionCount);
  const sumLum = new Float64Array(regionCount);
  const mCounts = new Uint32Array(regionCount);

  type MixBucket = { count: number; sumR: number; sumG: number; sumB: number; sumLum: number };
  const dominantVotes: Array<Map<number, MixBucket>> | null =
    washColorSampling === 'dominant'
      ? Array.from({ length: regionCount }, () => new Map<number, MixBucket>())
      : null;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const rId = regionMap[i];
      const o = i * 4;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      const lv = lum[i];
      mCounts[rId]++;
      mSumX[rId] += x;
      mSumY[rId] += y;
      sumR[rId] += r;
      sumG[rId] += g;
      sumBl[rId] += b;
      sumLum[rId] += lv;

      if (dominantVotes && maskingMap[i] < 0.75) {
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const mix = rgbLut[key];
        const map = dominantVotes[rId];
        const prev = map.get(mix);
        if (prev) {
          prev.count++;
          prev.sumR += r;
          prev.sumG += g;
          prev.sumB += b;
          prev.sumLum += lv;
        } else {
          map.set(mix, { count: 1, sumR: r, sumG: g, sumB: b, sumLum: lv });
        }
      }
    }
  }

  const regions: WashRegion[] = new Array(regionCount);
  for (let rId = 0; rId < regionCount; rId++) {
    const cnt = Math.max(1, mCounts[rId]);
    let mr = clamp(Math.round(sumR[rId] / cnt), 0, 255);
    let mg = clamp(Math.round(sumG[rId] / cnt), 0, 255);
    let mb = clamp(Math.round(sumBl[rId] / cnt), 0, 255);
    let meanLum = sumLum[rId] / cnt;
    let mixIdx = rgbLut[((mr >> 4) << 8) | ((mg >> 4) << 4) | (mb >> 4)];

    if (dominantVotes) {
      const map = dominantVotes[rId];
      let bestMix = -1;
      let bestBucket: MixBucket | null = null;
      for (const [mKey, bucket] of map.entries()) {
        if (!bestBucket || bucket.count > bestBucket.count) {
          bestBucket = bucket;
          bestMix = mKey;
        }
      }
      if (bestBucket && bestMix >= 0) {
        mixIdx = bestMix;
        mr = clamp(Math.round(bestBucket.sumR / bestBucket.count), 0, 255);
        mg = clamp(Math.round(bestBucket.sumG / bestBucket.count), 0, 255);
        mb = clamp(Math.round(bestBucket.sumB / bestBucket.count), 0, 255);
        meanLum = bestBucket.sumLum / bestBucket.count;
      }
    }

    regions[rId] = {
      id: rId,
      cx: mSumX[rId] / cnt,
      cy: mSumY[rId] / cnt,
      pixelCount: mCounts[rId],
      meanR: mr,
      meanG: mg,
      meanB: mb,
      meanLum,
      mixIdx,
      jitterX: (hash01(rId, 11, seed + 101) - 0.5) * 2,
      jitterY: (hash01(rId, 23, seed + 131) - 0.5) * 2,
      densityJitter: wideJitter
        ? 0.88 + hash01(rId, 37, seed + 163) * 0.24
        : 0.94 + hash01(rId, 37, seed + 163) * 0.12,
    };
  }

  return regions;
}

/**
 * Segment the artwork into coherent organic painted wash shapes (fast SLIC-style
 * superpixels in CIELAB + spatial coordinates) so each glaze pass paints authentic
 * shapes rather than pixel-thresholded masks.
 */
function buildWatercolorWashRegions(
  rgba: Uint8ClampedArray,
  lum: Float32Array,
  maskingMap: Float32Array,
  width: number,
  height: number,
  detailLevel: number,
  brushScale: number,
  styleMode: WatercolorStyleMode,
  washGeometry: WatercolorWashGeometry,
  washColorSampling: WatercolorWashColorSampling,
  rgbLut: Uint16Array,
  seed: number
): { regionMap: Uint16Array; regions: WashRegion[]; stepPx: number } {
  const n = width * height;
  const styleFactor =
    styleMode === 'loose-alla-prima'
      ? 1.45
      : styleMode === 'line-and-wash'
        ? 1.28
        : styleMode === 'botanical-crisp'
          ? 0.72
          : 1.0;

  // Target shape size scales smoothly with Wash Detail slider & Brush Scale
  const targetRegions = clamp(
    Math.round((70 + detailLevel * detailLevel * 580) / (clamp(brushScale, 0.4, 2.0) * styleFactor)),
    32,
    780
  );
  const stepPx = Math.max(8, Math.round(Math.sqrt(n / targetRegions)));

  // Fast exact flat-top axial hexagon wash tiling for 'hexagonal' geometry
  if (washGeometry === 'hexagonal') {
    const radius = Math.max(6, stepPx * 0.62);
    const invR = 1 / radius;
    const SQRT3 = 1.7320508075688772;
    const inv3 = 1 / 3;
    const twoThirds = 2 / 3;
    const sqrt3Over3 = SQRT3 / 3;

    const regionMap = new Uint16Array(n);
    const hexIdMap = new Map<number, number>();
    let nextId = 0;

    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const fq = twoThirds * x * invR;
        const fr = (-inv3 * x + sqrt3Over3 * y) * invR;
        const fs = -fq - fr;
        let rq = Math.round(fq);
        let rr = Math.round(fr);
        let rs = Math.round(fs);
        const dq = Math.abs(rq - fq);
        const dr = Math.abs(rr - fr);
        const ds = Math.abs(rs - fs);
        if (dq > dr && dq > ds) rq = -rr - rs;
        else if (dr > ds) rr = -rq - rs;

        const key = ((rq + 2048) << 12) | (rr + 2048);
        let id = hexIdMap.get(key);
        if (id === undefined) {
          id = nextId++;
          hexIdMap.set(key, id);
        }
        regionMap[row + x] = id;
      }
    }

    const regions = finalizeWashRegions(
      regionMap,
      nextId,
      rgba,
      lum,
      maskingMap,
      width,
      height,
      rgbLut,
      washColorSampling,
      true,
      seed
    );

    return { regionMap, regions, stepPx };
  }

  const cols = Math.max(2, Math.ceil(width / stepPx));
  const rows = Math.max(2, Math.ceil(height / stepPx));

  // Precompute approximate perceptual Lab-like coords (fast scaled RGB-opponent space)
  const labL = new Float32Array(n);
  const labA = new Float32Array(n);
  const labB = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const [L, A, B] = rgbToLab(r, g, b);
    labL[i] = L;
    labA[i] = A;
    labB[i] = B;
  }

  interface Center {
    x: number;
    y: number;
    L: number;
    A: number;
    B: number;
  }

  // Irregular jittered seeds (no hexagonal lattice!)
  const centers: Center[] = [];
  for (let ry = 0; ry < rows; ry++) {
    for (let rx = 0; rx < cols; rx++) {
      const jx = (hash01(rx, ry, seed + 17) - 0.5) * stepPx * 0.82;
      const jy = (hash01(rx, ry, seed + 53) - 0.5) * stepPx * 0.82;
      const cx = clamp(Math.round((rx + 0.5) * stepPx + jx), 0, width - 1);
      const cy = clamp(Math.round((ry + 0.5) * stepPx + jy), 0, height - 1);
      const p = cy * width + cx;
      centers.push({ x: cx, y: cy, L: labL[p], A: labA[p], B: labB[p] });
    }
  }

  const kCount = centers.length;
  const regionMap = new Uint16Array(n);
  const distBuf = new Float32Array(n);
  // Faceted mode uses higher spatial compactness & straight polygonal basins;
  // Organic mode uses low compactness + domain-warped boundaries + CIELAB merging.
  const isFaceted = washGeometry === 'faceted';
  const compactness = isFaceted
    ? 17
    : styleMode === 'botanical-crisp'
      ? 6.5
      : styleMode === 'loose-alla-prima'
        ? 10
        : 8;
  const spatialWeight = (compactness * compactness) / (stepPx * stepPx);
  const searchR = Math.ceil(stepPx * 1.45);
  const warpFreq = 0.045 / Math.max(0.5, brushScale);
  const warpAmp = isFaceted ? 0 : stepPx * 0.28;

  // Precompute gentle organic spatial warp so initial basins never form straight polygon edges
  const warpX = new Float32Array(n);
  const warpY = new Float32Array(n);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      warpX[p] = (periodicNoise2D(x * warpFreq, y * warpFreq, 63, seed + 211) - 0.5) * 2 * warpAmp;
      warpY[p] = (periodicNoise2D(x * warpFreq, y * warpFreq, 63, seed + 307) - 0.5) * 2 * warpAmp;
    }
  }

  const sumX = new Float64Array(kCount);
  const sumY = new Float64Array(kCount);
  const sumL = new Float64Array(kCount);
  const sumA = new Float64Array(kCount);
  const sumB = new Float64Array(kCount);
  const counts = new Uint32Array(kCount);

  for (let iter = 0; iter < 2; iter++) {
    distBuf.fill(Infinity);
    for (let cIdx = 0; cIdx < kCount; cIdx++) {
      const c = centers[cIdx];
      const x0 = Math.max(0, Math.floor(c.x - searchR));
      const x1 = Math.min(width - 1, Math.ceil(c.x + searchR));
      const y0 = Math.max(0, Math.floor(c.y - searchR));
      const y1 = Math.min(height - 1, Math.ceil(c.y + searchR));
      for (let y = y0; y <= y1; y++) {
        const row = y * width;
        for (let x = x0; x <= x1; x++) {
          const p = row + x;
          const dx = x + warpX[p] - c.x;
          const dy = y + warpY[p] - c.y;
          const dL = labL[p] - c.L;
          const dA = labA[p] - c.A;
          const dB = labB[p] - c.B;
          const d = dL * dL + dA * dA + dB * dB + (dx * dx + dy * dy) * spatialWeight;
          if (d < distBuf[p]) {
            distBuf[p] = d;
            regionMap[p] = cIdx;
          }
        }
      }
    }

    sumX.fill(0); sumY.fill(0); sumL.fill(0); sumA.fill(0); sumB.fill(0); counts.fill(0);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        const rId = regionMap[p];
        counts[rId]++;
        sumX[rId] += x;
        sumY[rId] += y;
        sumL[rId] += labL[p];
        sumA[rId] += labA[p];
        sumB[rId] += labB[p];
      }
    }
    for (let cIdx = 0; cIdx < kCount; cIdx++) {
      const cnt = counts[cIdx];
      if (cnt > 0) {
        centers[cIdx].x = sumX[cIdx] / cnt;
        centers[cIdx].y = sumY[cIdx] / cnt;
        centers[cIdx].L = sumL[cIdx] / cnt;
        centers[cIdx].A = sumA[cIdx] / cnt;
        centers[cIdx].B = sumB[cIdx] / cnt;
      }
    }
  }

  // Agglomeratively merge adjacent superpixels with similar CIELAB color/value in Organic mode
  // so uniform skies & flat areas fuse cleanly without swallowing distinct foliage, ridges, or clouds.
  const baseMergeDeltaE = isFaceted
    ? 0
    : styleMode === 'loose-alla-prima'
      ? 11.5
      : styleMode === 'line-and-wash'
        ? 9.5
        : styleMode === 'botanical-crisp'
          ? 5.5
          : 8.0;
  const mergeThreshold = baseMergeDeltaE * (1.22 - detailLevel * 0.58);
  const mergeThresholdSq = mergeThreshold * mergeThreshold;
  const maxDriftSq = (mergeThreshold * 1.25) * (mergeThreshold * 1.25);

  const edgeSet = new Set<number>();
  const edges: Array<{ a: number; b: number; distSq: number }> = [];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const a = regionMap[p];
      if (x + 1 < width) {
        const b = regionMap[p + 1];
        if (a !== b) {
          const lo = a < b ? a : b;
          const hi = a < b ? b : a;
          const key = lo * kCount + hi;
          if (!edgeSet.has(key)) {
            edgeSet.add(key);
            const ca = centers[lo];
            const cb = centers[hi];
            const dL = ca.L - cb.L;
            const dA = ca.A - cb.A;
            const dB = ca.B - cb.B;
            const distSq = dL * dL + dA * dA + dB * dB;
            if (distSq <= mergeThresholdSq) {
              edges.push({ a: lo, b: hi, distSq });
            }
          }
        }
      }
      if (y + 1 < height) {
        const b = regionMap[p + width];
        if (a !== b) {
          const lo = a < b ? a : b;
          const hi = a < b ? b : a;
          const key = lo * kCount + hi;
          if (!edgeSet.has(key)) {
            edgeSet.add(key);
            const ca = centers[lo];
            const cb = centers[hi];
            const dL = ca.L - cb.L;
            const dA = ca.A - cb.A;
            const dB = ca.B - cb.B;
            const distSq = dL * dL + dA * dA + dB * dB;
            if (distSq <= mergeThresholdSq) {
              edges.push({ a: lo, b: hi, distSq });
            }
          }
        }
      }
    }
  }

  edges.sort((u, v) => u.distSq - v.distSq);

  const parent = new Int32Array(kCount);
  const compCount = new Float64Array(kCount);
  const compL = new Float64Array(kCount);
  const compA = new Float64Array(kCount);
  const compB = new Float64Array(kCount);
  const origL = new Float64Array(kCount);
  const origA = new Float64Array(kCount);
  const origB = new Float64Array(kCount);
  for (let i = 0; i < kCount; i++) {
    parent[i] = i;
    compCount[i] = Math.max(1, counts[i]);
    compL[i] = origL[i] = centers[i].L;
    compA[i] = origA[i] = centers[i].A;
    compB[i] = origB[i] = centers[i].B;
  }

  const findRoot = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let cur = x;
    while (cur !== r) {
      const nxt = parent[cur];
      parent[cur] = r;
      cur = nxt;
    }
    return r;
  };

  for (let eIdx = 0; eIdx < edges.length; eIdx++) {
    const ra = findRoot(edges[eIdx].a);
    const rb = findRoot(edges[eIdx].b);
    if (ra === rb) continue;
    const dL = compL[ra] - compL[rb];
    const dA = compA[ra] - compA[rb];
    const dB = compB[ra] - compB[rb];
    if (dL * dL + dA * dA + dB * dB > mergeThresholdSq) continue;

    // Prevent runaway gradient chaining across large smooth ramps
    const na = compCount[ra];
    const nb = compCount[rb];
    const nt = na + nb;
    const mL = (compL[ra] * na + compL[rb] * nb) / nt;
    const mA = (compA[ra] * na + compA[rb] * nb) / nt;
    const mB = (compB[ra] * na + compB[rb] * nb) / nt;
    const drA = (mL - origL[ra]) ** 2 + (mA - origA[ra]) ** 2 + (mB - origB[ra]) ** 2;
    const drB = (mL - origL[rb]) ** 2 + (mA - origA[rb]) ** 2 + (mB - origB[rb]) ** 2;
    if (drA > maxDriftSq || drB > maxDriftSq) continue;

    parent[rb] = ra;
    compCount[ra] = nt;
    compL[ra] = mL;
    compA[ra] = mA;
    compB[ra] = mB;
  }

  // Remap merged roots to compact contiguous IDs [0..mergedCount-1]
  const rootToNewId = new Int32Array(kCount).fill(-1);
  let mergedCount = 0;
  for (let i = 0; i < n; i++) {
    const r = findRoot(regionMap[i]);
    let nid = rootToNewId[r];
    if (nid < 0) {
      nid = mergedCount++;
      rootToNewId[r] = nid;
    }
    regionMap[i] = nid;
  }

  const regions = finalizeWashRegions(
    regionMap,
    mergedCount,
    rgba,
    lum,
    maskingMap,
    width,
    height,
    rgbLut,
    washColorSampling,
    isFaceted,
    seed
  );

  return { regionMap, regions, stepPx };
}

function buildThreeValueThumbnail(
  lum: Float32Array,
  width: number,
  height: number,
  paperHex: string
): { rgba: Uint8ClampedArray; valueSpreadScore: number } {
  const n = width * height;
  const smoothed = boxBlurFloat(lum, width, height, Math.max(1, Math.round(Math.min(width, height) * 0.008)));
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[clamp(Math.round(smoothed[i] * 255), 0, 255)]++;

  let acc = 0, p10 = 0, p90 = 255, p33 = 85, p68 = 175;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    const frac = acc / n;
    if (frac <= 0.1) p10 = i;
    if (frac <= 0.34) p33 = i;
    if (frac <= 0.68) p68 = i;
    if (frac <= 0.9) p90 = i;
  }

  const darkCut = clamp(p33 / 255, 0.22, 0.45);
  const lightCut = clamp(p68 / 255, 0.62, 0.85);
  const valueSpreadScore = clamp(Math.round(((p90 - p10) / 215) * 100), 0, 100);

  const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);
  const rgba = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const v = smoothed[i];
    const o = i * 4;
    if (v >= lightCut) {
      rgba[o] = pr; rgba[o + 1] = pg; rgba[o + 2] = pb;
    } else if (v >= darkCut) {
      rgba[o] = 140; rgba[o + 1] = 146; rgba[o + 2] = 158;
    } else {
      rgba[o] = 36; rgba[o + 1] = 43; rgba[o + 2] = 56;
    }
    rgba[o + 3] = 255;
  }
  return { rgba, valueSpreadScore };
}

function findPigmentByIdOrFallback(
  pigments: ReadonlyArray<WatercolorPigmentDef>,
  preferredIds: ReadonlyArray<string>
): WatercolorPigmentDef {
  for (const id of preferredIds) {
    const found = pigments.find((p) => p.id === id);
    if (found) return found;
  }
  return pigments[0];
}

const PASS_CONSISTENCY_LADDER: ReadonlyArray<PaintConsistency> = [
  'tea',
  'coffee',
  'milk',
  'cream',
  'butter',
];

/**
 * Main painterly watercolor synthesis entry point.
 */
export function generateWatercolor(
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
  params: WatercolorParams,
  options: GenerateWatercolorOptions = {}
): WatercolorResult {
  const n = width * height;
  const cache = options.cache;
  const enabledPigments = getActivePigmentsForParams(params);
  const { r: pr, g: pg, b: pb } = hexToRgb(params.paperHex);
  const styleMode: WatercolorStyleMode = params.styleMode ?? 'layered-glaze';
  const washGeometry: WatercolorWashGeometry = params.washGeometry ?? 'organic';
  const washColorSampling: WatercolorWashColorSampling = params.washColorSampling ?? 'dominant';
  const maxPigmentsCap =
    typeof params.maxPigments === 'number' && params.maxPigments >= 2
      ? Math.round(params.maxPigments)
      : 0;
  const vibrancy = clamp(params.vibrancy ?? 1.18, 0.5, 1.65);
  const detailLevel = clamp(params.detailLevel ?? 0.55, 0, 1);
  const brushScale = clamp(params.brushScale ?? 1.0, 0.4, 2.0);
  const washOverlap = clamp(params.washOverlap ?? 0.38, 0, 1);
  const simplification = 1 - detailLevel;

  // 1. Edge-preserving guide simplification (dissolves micro-clutter while keeping foliage & clouds crisp)
  let workSourceRgba = sourceRgba;
  const simplifyRad =
    simplification > 0.1
      ? Math.max(1, Math.round(Math.min(width, height) * (simplification * simplification) * 0.011))
      : 0;

  if (simplifyRad > 0) {
    const chR = new Float32Array(n);
    const chG = new Float32Array(n);
    const chB = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      chR[i] = sourceRgba[o]; chG[i] = sourceRgba[o + 1]; chB[i] = sourceRgba[o + 2];
    }
    const r2 = Math.max(1, Math.round(simplifyRad * 0.55));
    const bR = boxBlurFloat(boxBlurFloat(chR, width, height, simplifyRad), width, height, r2);
    const bG = boxBlurFloat(boxBlurFloat(chG, width, height, simplifyRad), width, height, r2);
    const bB = boxBlurFloat(boxBlurFloat(chB, width, height, simplifyRad), width, height, r2);

    const filtered = new Uint8ClampedArray(n * 4);
    const edgePreserve = 0.45 + detailLevel * 0.55;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const diff = (Math.abs(chR[i] - bR[i]) + Math.abs(chG[i] - bG[i]) + Math.abs(chB[i] - bB[i])) / 765;
      const keepOrig = clamp(diff * edgePreserve * 3.8 + detailLevel * 0.28, 0, 0.88);
      filtered[o] = clamp(Math.round(bR[i] * (1 - keepOrig) + chR[i] * keepOrig), 0, 255);
      filtered[o + 1] = clamp(Math.round(bG[i] * (1 - keepOrig) + chG[i] * keepOrig), 0, 255);
      filtered[o + 2] = clamp(Math.round(bB[i] * (1 - keepOrig) + chB[i] * keepOrig), 0, 255);
      filtered[o + 3] = 255;
    }
    workSourceRgba = filtered;
  }

  // Structure tensor, contour flow, edges & paper heightmap (cached across tweaks)
  const detailImageKey = options.imageKey ? `${options.imageKey}|d:${Math.round(detailLevel * 100)}` : undefined;
  let lum: Float32Array;
  let edgeStrength: Float32Array;
  let flowAngle: Float32Array;
  let coherence: Float32Array;
  if (
    cache &&
    detailImageKey &&
    cache.imageKey === detailImageKey &&
    cache.lum &&
    cache.edgeStrength &&
    cache.flowAngle &&
    cache.coherence
  ) {
    lum = cache.lum;
    edgeStrength = cache.edgeStrength;
    flowAngle = cache.flowAngle;
    coherence = cache.coherence;
  } else {
    const computed = computeStructureTensorAndEdges(workSourceRgba, width, height);
    lum = computed.lum;
    edgeStrength = computed.edgeStrength;
    flowAngle = computed.flowAngle;
    coherence = computed.coherence;
    if (cache && detailImageKey) {
      cache.imageKey = detailImageKey;
      cache.lum = lum;
      cache.edgeStrength = edgeStrength;
      cache.flowAngle = flowAngle;
      cache.coherence = coherence;
    }
  }

  const paperKey = `${width}x${height}|${params.paperFinish}|${params.paperFiber}|${params.paperScale.toFixed(2)}|${params.seed}`;
  let paperHeight: Float32Array;
  if (cache && cache.paperKey === paperKey && cache.paperHeight) {
    paperHeight = cache.paperHeight;
  } else {
    paperHeight = generateWatercolorPaperHeight(
      width,
      height,
      params.paperFinish,
      params.paperFiber,
      params.paperScale,
      params.seed
    );
    if (cache) {
      cache.paperKey = paperKey;
      cache.paperHeight = paperHeight;
    }
  }

  // 2. 3-Value Thumbnail & Reserved Whites / Masking Fluid + Wax Resist + Artist's Tape
  const { rgba: threeValueRgba, valueSpreadScore } = buildThreeValueThumbnail(
    lum,
    width,
    height,
    params.paperHex
  );

  const maskingMap = new Float32Array(n);
  if (params.maskingFluidEnabled) {
    const rawMask = new Float32Array(n);
    const thr = clamp(params.reserveWhiteThreshold, 0.72, 0.99);
    for (let i = 0; i < n; i++) {
      if (lum[i] >= thr) {
        rawMask[i] = clamp(((lum[i] - thr) / Math.max(0.03, 1 - thr)) * 1.45, 0, 1);
      }
    }
    const maskBlurRad = Math.max(1, Math.round(1 + simplification * 3));
    const cleanMask = boxBlurFloat(rawMask, width, height, maskBlurRad);
    for (let i = 0; i < n; i++) {
      maskingMap[i] = cleanMask[i] > 0.34 ? clamp((cleanMask[i] - 0.34) * 2.2, 0, 1) : 0;
    }
  }

  if (params.waxResistAmount > 0.02) {
    const waxAmt = clamp(params.waxResistAmount, 0, 1);
    for (let i = 0; i < n; i++) {
      if (lum[i] > 0.56 && paperHeight[i] > 0.6) {
        maskingMap[i] = Math.max(maskingMap[i], clamp((paperHeight[i] - 0.6) * 3.1 * waxAmt, 0, 0.92));
      }
    }
  }

  const borderPxX = Math.round((width * clamp(params.tapeBorderPct, 0, 6)) / 100);
  const borderPxY = Math.round((height * clamp(params.tapeBorderPct, 0, 6)) / 100);
  if (borderPxX > 0 || borderPxY > 0) {
    for (let y = 0; y < height; y++) {
      const inY = y < borderPxY || y >= height - borderPxY;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        if (inY || x < borderPxX || x >= width - borderPxX) maskingMap[row + x] = 1;
      }
    }
  }

  // 3. Auto-Limit Pigment Subset (if maxPigments >= 2) + Candidate Table & Wash Segmentation
  const activePigments =
    maxPigmentsCap >= 2 && maxPigmentsCap < enabledPigments.length
      ? selectBestPigmentSubset(
          workSourceRgba,
          width,
          height,
          maskingMap,
          enabledPigments,
          maxPigmentsCap,
          params.consistency
        )
      : enabledPigments;

  const candidates = buildCandidateWatercolorMixTable(activePigments, params.consistency);
  const rgbLut = buildRgbMixLut(candidates);
  const { regionMap, regions, stepPx } = buildWatercolorWashRegions(
    workSourceRgba,
    lum,
    maskingMap,
    width,
    height,
    detailLevel,
    brushScale,
    styleMode,
    washGeometry,
    washColorSampling,
    rgbLut,
    params.seed
  );

  // Build Wash Shapes diagnostic preview (shows organic segmented washes + clean contour edges)
  const washShapesRgba = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const o = p * 4;
      if (maskingMap[p] > 0.65) {
        washShapesRgba[o] = pr; washShapesRgba[o + 1] = pg; washShapesRgba[o + 2] = pb; washShapesRgba[o + 3] = 255;
        continue;
      }
      const rId = regionMap[p];
      const reg = regions[rId];
      const cand = candidates[reg.mixIdx];
      const isBorder =
        (x + 1 < width && regionMap[p + 1] !== rId) ||
        (y + 1 < height && regionMap[p + width] !== rId);
      const shade = isBorder ? 0.72 : 1.0;
      washShapesRgba[o] = Math.round(cand.rgb[0] * shade);
      washShapesRgba[o + 1] = Math.round(cand.rgb[1] * shade);
      washShapesRgba[o + 2] = Math.round(cand.rgb[2] * shade);
      washShapesRgba[o + 3] = 255;
    }
  }

  // Persistent dried surface buffers
  const pigmentRgb = new Uint8ClampedArray(n * 3);
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    pigmentRgb[j] = pr; pigmentRgb[j + 1] = pg; pigmentRgb[j + 2] = pb;
  }
  const washDensity = new Float32Array(n);
  const stainMap = new Float32Array(n);
  const granulationMap = new Float32Array(n);
  const waterMap = new Float32Array(n);
  const backrunMap = new Float32Array(n);
  const glazeCountMap = new Uint8Array(n);
  const pigmentMap = new Uint8Array(n);
  pigmentMap.fill(255);

  const compositeRgba = new Uint8ClampedArray(n * 4);
  const wetPreviewRgba = new Uint8ClampedArray(n * 4);
  const underpaintingRgba = new Uint8ClampedArray(n * 4);

  // Reusable per-pass wet buffers fed into Curtis shallow-water fluid sim
  const passWetRgb = new Uint8ClampedArray(n * 3);
  const passWetMass = new Float32Array(n);
  const passWetWater = new Float32Array(n);
  const passWetGran = new Float32Array(n);
  const passWetStain = new Float32Array(n);
  const passEdgeRing = new Float32Array(n);

  const wetSpec = getPaperWetnessSpec(params.paperWetness);
  const consSpec = getConsistencySpec(params.consistency);
  const cottonFactor = params.paperFiber === 'cotton-100' ? 1.0 : 0.68;
  const finishGranMult =
    params.paperFinish === 'rough' ? 1.42 : params.paperFinish === 'cold-press' ? 1.0 : 0.44;
  const granScale = clamp(params.granulationBoost, 0.2, 1.8) * finishGranMult;

  const styleFluidMult =
    styleMode === 'loose-alla-prima'
      ? 1.45
      : styleMode === 'line-and-wash'
        ? 1.2
        : styleMode === 'botanical-crisp'
          ? 0.65
          : 1.0;

  const styleCoffeeRing =
    styleMode === 'layered-glaze'
      ? 0.85
      : styleMode === 'line-and-wash'
        ? 0.78
        : styleMode === 'loose-alla-prima'
          ? 0.52
          : 0.36;

  // Helper to commit a simulated wet wash pass optically onto the dried cotton paper surface
  const lockWetPassOntoSurface = (
    passOpacityFactor: number,
    disturbUnderlayer: boolean
  ): number => {
    let covered = 0;
    for (let i = 0; i < n; i++) {
      const m = passWetMass[i];
      if (m <= 0.008 || maskingMap[i] >= 0.96) continue;
      const effM = m * (1 - maskingMap[i]);
      const j = i * 3;
      let baseR = pigmentRgb[j];
      let baseG = pigmentRgb[j + 1];
      let baseB = pigmentRgb[j + 2];

      if (disturbUnderlayer && glazeCountMap[i] > 0) {
        const lift = clamp((1 - stainMap[i]) * 0.24 * (1 / cottonFactor), 0, 0.3);
        baseR = Math.round(baseR * (1 - lift) + pr * lift);
        baseG = Math.round(baseG * (1 - lift) + pg * lift);
        baseB = Math.round(baseB * (1 - lift) + pb * lift);
      }

      const ph = paperHeight[i];
      // Paper valley texture modulation + granulation micro-flocculation
      const granSpeck = 1 + (0.5 - ph) * (0.22 + passWetGran[i] * granScale * 0.95);
      const alpha = clamp(effM * granSpeck, 0, 0.92);

      const [nr, ng, nb] = glazeRgbOverSurfaceFast(
        baseR,
        baseG,
        baseB,
        passWetRgb[j],
        passWetRgb[j + 1],
        passWetRgb[j + 2],
        alpha,
        passOpacityFactor
      );
      pigmentRgb[j] = nr;
      pigmentRgb[j + 1] = ng;
      pigmentRgb[j + 2] = nb;

      washDensity[i] = clamp(washDensity[i] + alpha * 0.88, 0, 1.8);
      stainMap[i] = clamp(Math.max(stainMap[i], passWetStain[i] * alpha * 1.2), 0, 1);
      granulationMap[i] = clamp(
        Math.max(granulationMap[i], passWetGran[i] * Math.max(0, 0.62 - ph) * alpha * 1.9),
        0,
        1
      );
      waterMap[i] = Math.max(waterMap[i], passWetWater[i]);
      backrunMap[i] = Math.max(backrunMap[i], passEdgeRing[i]);
      glazeCountMap[i] = Math.min(8, glazeCountMap[i] + 1);
      covered++;
    }
    return covered;
  };

  // 4. Stage 1 — Underpainting Pass (Broad Mop Sweeps + Fluid Advection)
  const passes: WatercolorPassSummary[] = [];
  const underStrength = clamp(params.underpaintingStrength, 0.12, 0.85);
  const chosenUnderPigment = params.underpaintingPigmentId
    ? activePigments.find((p) => p.id === params.underpaintingPigmentId)
    : undefined;

  if (params.underpaintingType !== 'none') {
    passWetMass.fill(0);
    passWetWater.fill(0);
    passWetGran.fill(0);
    passWetStain.fill(0);
    passEdgeRing.fill(0);

    const warmP = findPigmentByIdOrFallback(activePigments, ['new-gamboge', 'yellow-ochre', 'quinacridone-gold', 'hansa-yellow-light', 'nc-035', 'nc-010']);
    const coolP = findPigmentByIdOrFallback(activePigments, ['ultramarine', 'phthalo-blue-gs', 'dioxazine-violet', 'nc-140', 'nc-159']);
    const earthP = findPigmentByIdOrFallback(activePigments, ['burnt-sienna', 'raw-umber', 'nc-059', 'nc-049']);
    const roseP = findPigmentByIdOrFallback(activePigments, ['quinacridone-rose', 'pyrrole-scarlet', 'nc-080', 'nc-070']);

    const [warmR, warmG, warmB] = resolvePigmentConsistencyRgb(warmP, 'tea');
    const [coolR, coolG, coolB] = resolvePigmentConsistencyRgb(coolP, 'coffee');
    const [earthR, earthG, earthB] = resolvePigmentConsistencyRgb(earthP, 'coffee');
    const [roseR, roseG, roseB] = resolvePigmentConsistencyRgb(roseP, 'tea');

    const [bgR, bgG, bgB] = chosenUnderPigment
      ? resolvePigmentConsistencyRgb(chosenUnderPigment, 'coffee')
      : [
          Math.round(coolR * 0.62 + earthR * 0.38),
          Math.round(coolG * 0.62 + earthG * 0.38),
          Math.round(coolB * 0.62 + earthB * 0.38),
        ];

    const underStain = chosenUnderPigment
      ? chosenUnderPigment.staining
      : params.underpaintingType === 'temperature'
        ? (warmP.staining + coolP.staining) * 0.5
        : (coolP.staining + earthP.staining) * 0.5;
    const underGran = chosenUnderPigment
      ? chosenUnderPigment.granulation
      : (coolP.granulation + earthP.granulation) * 0.5;

    // Broad horizontal mop-sweep banding simulates loading & pulling a 1.5" flat/mop brush
    const mopBandH = Math.max(12, Math.round(height * 0.08 * brushScale));

    for (let y = 0; y < height; y++) {
      const row = y * width;
      const mopPhase = (y % mopBandH) / mopBandH;
      const mopBead = 0.9 + 0.18 * Math.sin(mopPhase * Math.PI);
      for (let x = 0; x < width; x++) {
        const p = row + x;
        if (maskingMap[p] >= 0.92) continue;
        const reg = regions[regionMap[p]];
        const l = reg.meanLum * 0.65 + lum[p] * 0.35;
        const o = p * 4;

        let ur = bgR, ug = bgG, ub = bgB, dens = 0;
        if (params.underpaintingType === 'value-monochrome') {
          dens = clamp((1 - l) * underStrength * 0.52 * mopBead, 0, 0.42);
        } else if (params.underpaintingType === 'temperature') {
          const isWarm = clamp((l - 0.36) / 0.34, 0, 1);
          ur = Math.round(coolR * (1 - isWarm) + (warmR * 0.78 + roseR * 0.22) * isWarm);
          ug = Math.round(coolG * (1 - isWarm) + (warmG * 0.78 + roseG * 0.22) * isWarm);
          ub = Math.round(coolB * (1 - isWarm) + (warmB * 0.78 + roseB * 0.22) * isWarm);
          dens = clamp((0.14 + (1 - l) * 0.26) * underStrength * mopBead, 0, 0.36);
        } else if (params.underpaintingType === 'toned-ground') {
          if (chosenUnderPigment) {
            const [tr, tg, tb] = resolvePigmentConsistencyRgb(chosenUnderPigment, 'tea');
            ur = tr; ug = tg; ub = tb;
          } else {
            ur = warmR; ug = warmG; ub = warmB;
          }
          dens = clamp(underStrength * 0.34 * mopBead, 0.06, 0.28);
        } else if (params.underpaintingType === 'complementary') {
          const sr = workSourceRgba[o], sg = workSourceRgba[o + 1], sb = workSourceRgba[o + 2];
          if (sg - Math.max(sr, sb) > 8) {
            ur = Math.round(roseR * 0.65 + earthR * 0.35);
            ug = Math.round(roseG * 0.65 + earthG * 0.35);
            ub = Math.round(roseB * 0.65 + earthB * 0.35);
          } else if (sr - Math.max(sg, sb) > 10) {
            ur = Math.round(coolR * 0.5 + warmR * 0.35 + 35);
            ug = Math.round(coolG * 0.55 + warmG * 0.45);
            ub = Math.round(coolB * 0.65 + 25);
          } else {
            ur = clamp(255 - sr * 0.45, 90, 240);
            ug = clamp(255 - sg * 0.45, 90, 240);
            ub = clamp(255 - sb * 0.45, 90, 240);
          }
          dens = clamp((0.1 + (1 - l) * 0.22) * underStrength * 0.72 * mopBead, 0, 0.28);
        } else if (params.underpaintingType === 'shadows-first') {
          if (l < 0.48) {
            const sh = clamp((0.48 - l) / 0.38, 0, 1);
            ur = Math.round(bgR * 0.72 + roseR * 0.28);
            ug = Math.round(bgG * 0.78 + roseG * 0.22);
            ub = Math.round(bgB * 0.75 + coolB * 0.25);
            dens = clamp(sh * underStrength * 0.58 * mopBead, 0, 0.38);
          }
        }

        if (dens > 0.012) {
          const j = p * 3;
          passWetRgb[j] = ur; passWetRgb[j + 1] = ug; passWetRgb[j + 2] = ub;
          passWetMass[p] = dens;
          passWetWater[p] = clamp(0.45 + params.waterLoad * 0.5, 0.25, 1);
          passWetGran[p] = underGran;
          passWetStain[p] = underStain;
        }
      }
    }

    const defaultAbsorbency =
      params.paperFiber === 'cellulose'
        ? 0.8
        : params.paperFinish === 'hot-press'
          ? 0.42
          : params.paperFinish === 'rough'
            ? 0.72
            : 0.6;
    const effectiveAbsorbency = params.paperAbsorbency ?? defaultAbsorbency;
    const effectiveDryingSpeed =
      params.dryingSpeed ?? (params.paperFiber === 'cellulose' ? 1.35 : 1.0);
    const effectiveAgitation = params.brushAgitation ?? 0.35;

    simulateWatercolorFluidPass({
      width,
      height,
      paperHeight,
      maskingMap,
      wetRgb: passWetRgb,
      wetMass: passWetMass,
      wetWater: passWetWater,
      wetGranulation: passWetGran,
      wetStain: passWetStain,
      outEdgeRing: passEdgeRing,
      waterLoad: Math.max(0.45, params.waterLoad),
      boardTiltDeg: params.boardTiltDeg,
      coffeeRingStrength: styleCoffeeRing * 0.65,
      granulationBoost: granScale,
      iterations: options.previewOnly ? 2 : 4,
      paperAbsorbency: effectiveAbsorbency,
      dryingSpeed: effectiveDryingSpeed,
      brushAgitation: effectiveAgitation,
      paperWetness: params.paperWetness,
    });

    const coveredPx = lockWetPassOntoSurface(0.22, false);

    compositeWatercolorRect(
      { width, height, pigmentRgb, washDensity, paperHeight, maskingMap, backrunMap, compositeRgba: underpaintingRgba, wetPreviewRgba },
      params.paperHex,
      params.dryingShift,
      undefined,
      vibrancy
    );

    const underNames = chosenUnderPigment
      ? [`${chosenUnderPigment.name} (${chosenUnderPigment.pigmentCode})`]
      : params.underpaintingType === 'temperature'
        ? [warmP.name, coolP.name]
        : params.underpaintingType === 'toned-ground'
          ? [warmP.name]
          : [coolP.name, earthP.name];

    passes.push({
      passNumber: 1,
      title: `Underpainting (${params.underpaintingType.replace('-', ' ')})`,
      consistency: params.underpaintingType === 'toned-ground' ? 'tea' : 'coffee',
      wetness: params.underpaintingType === 'temperature' ? 'glossy' : 'satin',
      pigmentNames: underNames,
      coveragePct: (coveredPx / n) * 100,
      guidance: 'Pull broad mop strokes tilted ~15°, let settle naturally, and dry bone-dry before glazing.',
    });
  } else {
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const g = 0.965 + paperHeight[i] * 0.055;
      underpaintingRgba[o] = clamp(Math.round(pr * g), 0, 255);
      underpaintingRgba[o + 1] = clamp(Math.round(pg * g), 0, 255);
      underpaintingRgba[o + 2] = clamp(Math.round(pb * g), 0, 255);
      underpaintingRgba[o + 3] = 255;
    }
  }

  if (options.onProgress && !options.previewOnly) {
    options.onProgress({
      width,
      height,
      rgba: new Uint8ClampedArray(underpaintingRgba),
      stage: 'Underpainting dry · blocking wash shapes…',
      percent: 24,
    });
  }

  // 5. Stage 2 — Painterly Multi-Pass Light-to-Dark Washes + Curtis Fluid Advection
  const passCount = clamp(Math.round(params.glazePasses), 2, 5);
  const mixCounts = new Uint32Array(candidates.length);
  const pigmentPixelCounts = new Uint32Array(activePigments.length);

  for (let i = 0; i < n; i++) {
    if (maskingMap[i] > 0.85) continue;
    const reg = regions[regionMap[i]];
    // Use local pixel palette match in Organic mode when detailLevel >= 0.35 so variegated landscapes stay rich
    const o = i * 4;
    const localKey = ((workSourceRgba[o] >> 4) << 8) | ((workSourceRgba[o + 1] >> 4) << 4) | (workSourceRgba[o + 2] >> 4);
    const useLocalMix = washGeometry === 'organic' && detailLevel >= 0.35;
    const cIdx = useLocalMix ? rgbLut[localKey] : reg.mixIdx;
    mixCounts[cIdx]++;
    const cand = candidates[cIdx];
    pigmentMap[i] = cand.primaryIdx;
    pigmentPixelCounts[cand.primaryIdx]++;
  }

  const basePassNum = passes.length + 1;

  for (let pIdx = 0; pIdx < passCount; pIdx++) {
    const tPass = passCount === 1 ? 0.5 : pIdx / (passCount - 1);
    const passConsistency =
      PASS_CONSISTENCY_LADDER[
        clamp(Math.round(tPass * (PASS_CONSISTENCY_LADDER.length - 1)), 0, PASS_CONSISTENCY_LADDER.length - 1)
      ];
    const passWetness: PaperWetnessState =
      pIdx === 0
        ? params.paperWetness
        : pIdx === passCount - 1
          ? 'dry'
          : params.paperWetness === 'glossy'
            ? 'satin'
            : params.paperWetness;

    const passWetSpec = getPaperWetnessSpec(passWetness);
    const passConsSpec = getConsistencySpec(passConsistency);
    const isFinalDarkPass = pIdx === passCount - 1;

    passWetMass.fill(0);
    passWetWater.fill(0);
    passWetGran.fill(0);
    passWetStain.fill(0);
    passEdgeRing.fill(0);

    const upperLumCut = clamp(0.96 - tPass * 0.42, 0.46, 0.96);
    const lowerLumBoost = clamp(upperLumCut - 0.34, 0.05, 0.62);
    const passPigmentTally = new Uint32Array(activePigments.length);

    // Line & Wash intentionally shifts loose color washes slightly off the ink drawing!
    const offsetScale =
      styleMode === 'line-and-wash'
        ? Math.max(1.5, stepPx * 0.16 * (0.5 + washOverlap))
        : styleMode === 'loose-alla-prima'
          ? Math.max(1, stepPx * 0.12 * washOverlap)
          : Math.max(0, stepPx * 0.05 * washOverlap);

    // Step 2a: Deposit luminous target-value-aware wash shapes (prevents 3x multiplicative over-darkening)
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        if (maskingMap[p] >= 0.95) continue;

        // Subtle organic hand-painted wash wobble (breaks digital pixel boundaries!)
        const wobbleFreq = 0.032 / brushScale;
        const wx =
          offsetScale > 0.1
            ? (periodicNoise2D(x * wobbleFreq, y * wobbleFreq, 63, params.seed + pIdx * 43 + 7) - 0.5) * 2 * offsetScale
            : 0;
        const wy =
          offsetScale > 0.1
            ? (periodicNoise2D(x * wobbleFreq, y * wobbleFreq, 63, params.seed + pIdx * 71 + 19) - 0.5) * 2 * offsetScale
            : 0;
        const sx = clamp(Math.round(x + wx), 0, width - 1);
        const sy = clamp(Math.round(y + wy), 0, height - 1);
        const sp = sy * width + sx;

        const reg = regions[regionMap[sp]];
        // Preserve authentic local modeling (clouds, mountain ridges, foliage clusters) inside wash shapes
        const localBlend =
          styleMode === 'botanical-crisp'
            ? 0.85
            : styleMode === 'loose-alla-prima'
              ? 0.55
              : 0.72;
        const effLum = reg.meanLum * (1 - localBlend) + lum[sp] * localBlend;

        // Source saturation/chroma so bright sunny yellows, oranges & sky blues get rich luminous color
        const so = sp * 4;
        const srPx = workSourceRgba[so];
        const sgPx = workSourceRgba[so + 1];
        const sbPx = workSourceRgba[so + 2];
        const sMax = Math.max(srPx, sgPx, sbPx);
        const sMin = Math.min(srPx, sgPx, sbPx);
        const srcChroma = (sMax - sMin) / 255;

        // Allow vivid high-luminance colors (e.g. blue sky, sunlit foliage) through early washes
        const effCut = pIdx === 0 ? clamp(upperLumCut + srcChroma * 0.08, 0.92, 0.995) : clamp(upperLumCut + srcChroma * 0.12, 0.36, 0.96);
        if (effLum >= effCut && !(pIdx === 0 && srcChroma > 0.12)) continue;

        // Line & Wash leaves intentional fresh breathing whites around shape edges (~8% skip)
        if (styleMode === 'line-and-wash' && pIdx === 0 && reg.meanLum > 0.82 && srcChroma < 0.18) {
          const skipN = periodicNoise2D(x * 0.04, y * 0.04, 31, params.seed + 223);
          if (skipN > 0.72) continue;
        }

        // Target-luminance-aware check: pre-compensate for dryingShift (Crash Course Step 7) so dried values land true
        const pj = p * 3;
        const curLum = (0.2126 * pigmentRgb[pj] + 0.7152 * pigmentRgb[pj + 1] + 0.0722 * pigmentRgb[pj + 2]) / 255;
        const dryComp = 1 - clamp(params.dryingShift, 0.02, 0.32) * 0.52;
        const targetLum = clamp(effLum * dryComp, 0.02, 0.97);
        const lumGap = curLum - targetLum;
        // Also measure chroma gap so bright sky blue / golden sunlight / autumn foliage builds true color
        const curChroma = (Math.max(pigmentRgb[pj], pigmentRgb[pj + 1], pigmentRgb[pj + 2]) - Math.min(pigmentRgb[pj], pigmentRgb[pj + 1], pigmentRgb[pj + 2])) / 255;
        const chromaGap = Math.max(0, srcChroma * 0.92 - curChroma);
        if (pIdx > 0 && lumGap <= 0.02 && chromaGap <= 0.07) continue;

        const valueNeed =
          pIdx === 0
            ? clamp(Math.max((effCut - effLum) / Math.max(0.20, effCut - lowerLumBoost), srcChroma * 0.96), 0, 1)
            : clamp(Math.max(lumGap / Math.max(0.14, curLum * 0.56), chromaGap * 1.05), 0, 1);

        // In Organic mode, blend local variegated pigment match with the region's anchor mix so foliage & skies stay alive!
        const localKey = ((srPx >> 4) << 8) | ((sgPx >> 4) << 4) | (sbPx >> 4);
        const localCand = candidates[rgbLut[localKey]];
        const regCand = candidates[reg.mixIdx];
        const useVariegated = washGeometry === 'organic';
        const cand = useVariegated ? localCand : regCand;

        // Continuous organic mop-brush wash pooling (or crystalline cell edge rims in Faceted/Hexagonal modes)
        let poolVariation: number;
        if (washGeometry === 'organic') {
          const washFreq = 0.018 / Math.max(0.5, brushScale);
          const washFlow =
            0.65 * periodicNoise2D(x * washFreq, y * washFreq, 63, params.seed + pIdx * 59 + 11) +
            0.35 * periodicNoise2D(x * washFreq * 2.3, y * washFreq * 2.3, 63, params.seed + pIdx * 83 + 29);
          poolVariation = clamp(0.86 + washFlow * (0.26 + washOverlap * 0.12), 0.74, 1.16);
        } else {
          // Subtle translucent center & slightly richer pigment rim along each polygonal/hexagonal wash cell
          const dxC = x - reg.cx;
          const dyC = y - reg.cy;
          const rNorm = Math.hypot(dxC, dyC) / Math.max(5, stepPx * 0.65);
          const isCellRim =
            (x > 0 && regionMap[sp - 1] !== regionMap[sp]) ||
            (x + 1 < width && regionMap[sp + 1] !== regionMap[sp]) ||
            (y > 0 && regionMap[sp - width] !== regionMap[sp]) ||
            (y + 1 < height && regionMap[sp + width] !== regionMap[sp]);
          poolVariation = clamp(0.88 + rNorm * 0.24 + (isCellRim ? 0.18 : 0), 0.78, 1.28);
        }

        // Cellulose paper streaks along horizontal passes (Crash Course Sec. 2 & 12)
        const celluloseStreak =
          params.paperFiber === 'cellulose'
            ? 0.86 + 0.28 * hash01(x >> 3, y >> 1, params.seed + pIdx * 17)
            : 1.0;

        // Pass-appropriate pigment concentration: luminous undertone for light washes -> masstone for core darks
        const pickCol = (c: SolvedPaletteMix) =>
          pIdx === 0
            ? c.undertoneRgb
            : isFinalDarkPass && targetLum < 0.42
              ? c.masstoneRgb
              : c.rgb;
        const locCol = pickCol(cand);
        const regCol = pickCol(regCand);
        const localHueWeight = useVariegated ? clamp(0.45 + detailLevel * 0.48, 0.45, 0.94) : 0;
        let wr = Math.round(regCol[0] * (1 - localHueWeight) + locCol[0] * localHueWeight);
        let wg = Math.round(regCol[1] * (1 - localHueWeight) + locCol[1] * localHueWeight);
        let wb = Math.round(regCol[2] * (1 - localHueWeight) + locCol[2] * localHueWeight);

        // Wet-in-wet charging: borrow a subtle secondary hue from a neighboring region when wet
        if (params.chargingAmount > 0.05 && passWetness !== 'dry') {
          const chargeN = periodicNoise2D(x * 0.025, y * 0.025, 31, params.seed + pIdx * 97 + 13);
          if (chargeN > 0.56) {
            const nx = clamp(x + Math.round(reg.jitterX * stepPx * 0.9), 0, width - 1);
            const ny = clamp(y + Math.round(reg.jitterY * stepPx * 0.9), 0, height - 1);
            const nbCand = candidates[regions[regionMap[ny * width + nx]].mixIdx];
            const nbCol = pIdx === 0 ? nbCand.undertoneRgb : nbCand.rgb;
            const cw = clamp((chargeN - 0.56) * 1.65 * params.chargingAmount * (0.35 + passWetSpec.spreadFactor * 0.65), 0, 0.42);
            wr = Math.round(wr * (1 - cw) + nbCol[0] * cw);
            wg = Math.round(wg * (1 - cw) + nbCol[1] * cw);
            wb = Math.round(wb * (1 - cw) + nbCol[2] * cw);
          }
        }

        // Balance deposit strength by pass role so skies & clouds stay airy while mid-tones & darks build rich depth
        const passStrength = pIdx === 0 ? 0.6 : isFinalDarkPass ? 0.84 : 0.7;
        const consistencyWeight = 0.62 + consSpec.opticalDensity * 0.38;
        const waterThinning = 0.8 + (1 - params.waterLoad) * 0.28;
        const mass = clamp(
          valueNeed *
            passStrength *
            (0.65 + passConsSpec.opticalDensity * 0.35) *
            consistencyWeight *
            reg.densityJitter *
            poolVariation *
            celluloseStreak *
            waterThinning,
          0,
          0.88
        );

        if (mass <= 0.012) continue;

        passWetRgb[pj] = wr; passWetRgb[pj + 1] = wg; passWetRgb[pj + 2] = wb;
        passWetMass[p] = mass;
        passWetWater[p] = clamp(
          (0.25 + params.waterLoad * 0.65) * (0.35 + passWetSpec.spreadFactor * 0.65) * (0.65 + valueNeed * 0.35),
          0.08,
          1
        );
        passWetGran[p] = cand.granulation;
        passWetStain[p] = cand.staining;
        passPigmentTally[cand.primaryIdx]++;
      }
    }

    // Step 2b: Run true Curtis shallow-water fluid advection + coffee-ring drying on this wet pass
    const baseIters =
      passWetness === 'dry'
        ? 2
        : passWetness === 'glossy'
          ? 7
          : passWetness === 'damp'
            ? 5
            : 4;
    const fluidIters = options.previewOnly
      ? Math.max(2, Math.round(baseIters * 0.5))
      : clamp(Math.round(baseIters * styleFluidMult), 2, 9);

    const passDefaultAbsorbency =
      params.paperFiber === 'cellulose'
        ? 0.8
        : params.paperFinish === 'hot-press'
          ? 0.42
          : params.paperFinish === 'rough'
            ? 0.72
            : 0.6;

    simulateWatercolorFluidPass({
      width,
      height,
      paperHeight,
      maskingMap,
      wetRgb: passWetRgb,
      wetMass: passWetMass,
      wetWater: passWetWater,
      wetGranulation: passWetGran,
      wetStain: passWetStain,
      outEdgeRing: passEdgeRing,
      waterLoad: params.waterLoad * (passWetness === 'dry' ? 0.45 : 1.0),
      boardTiltDeg: params.boardTiltDeg,
      coffeeRingStrength:
        passWetness === 'damp'
          ? clamp(styleCoffeeRing * 1.45, 0.5, 1.0)
          : styleCoffeeRing * (0.55 + params.edgeSoftness * 0.45),
      granulationBoost: granScale,
      iterations: fluidIters,
      paperAbsorbency: params.paperAbsorbency ?? passDefaultAbsorbency,
      dryingSpeed: params.dryingSpeed ?? (params.paperFiber === 'cellulose' ? 1.35 : 1.0),
      brushAgitation: params.brushAgitation ?? 0.35,
      paperWetness: passWetness,
    });

    // Step 2c: Lock dried glaze layer optically onto the paper surface via K-M transmittance
    const passCovered = lockWetPassOntoSurface(0.28, !params.dryBetweenPasses);

    // Step 2d: On final dark pass, add directional split-bristle Dry-Brush strokes over raised paper peaks!
    if (isFinalDarkPass && params.dryBrushAmount > 0.04) {
      const dbStrength = clamp(params.dryBrushAmount, 0, 1);
      const stride = Math.max(5, Math.round(9 * brushScale));
      const strokeLen = Math.max(10, Math.round(22 * brushScale));
      const halfW = Math.max(2, Math.round(4 * brushScale));

      for (let sy = 2; sy < height - 2; sy += stride) {
        for (let sx = 2; sx < width - 2; sx += stride) {
          const p0 = sy * width + sx;
          if (maskingMap[p0] > 0.5 || lum[p0] > 0.46 || coherence[p0] < 0.25) continue;
          if (hash01(sx, sy, params.seed + 881) > 0.35 + dbStrength * 0.55) continue;

          const ang = flowAngle[p0];
          const dx = Math.cos(ang);
          const dy = Math.sin(ang);
          const nx = -dy;
          const ny = dx;
          const cand = candidates[regions[regionMap[p0]].mixIdx];

          for (let t = -strokeLen * 0.5; t <= strokeLen * 0.5; t += 1.2) {
            const taper = 1 - Math.abs(t / (strokeLen * 0.5));
            for (let b = -halfW; b <= halfW; b += 1) {
              // Bristle-split pattern creates authentic dry-brush streaks
              const bristleGap = hash01(Math.round(b + 20), sy, params.seed + 919);
              if (bristleGap < 0.32) continue;
              const px = Math.round(sx + dx * t + nx * b);
              const py = Math.round(sy + dy * t + ny * b);
              if (px < 0 || px >= width || py < 0 || py >= height) continue;
              const pp = py * width + px;
              if (maskingMap[pp] > 0.65) continue;
              // Dry brush ONLY catches raised paper tooth peaks!
              const ph = paperHeight[pp];
              if (ph < 0.48) continue;
              const peakHit = clamp((ph - 0.48) * 2.6 * taper * dbStrength * 0.72, 0, 0.78);
              if (peakHit <= 0.03) continue;
              const j = pp * 3;
              const [nr, ng, nb] = glazeRgbOverSurfaceFast(
                pigmentRgb[j],
                pigmentRgb[j + 1],
                pigmentRgb[j + 2],
                cand.rgb[0],
                cand.rgb[1],
                cand.rgb[2],
                peakHit,
                0.42
              );
              pigmentRgb[j] = nr; pigmentRgb[j + 1] = ng; pigmentRgb[j + 2] = nb;
              washDensity[pp] = clamp(washDensity[pp] + peakHit * 0.55, 0, 1.8);
            }
          }
        }
      }
    }

    const topPigs = activePigments
      .map((pig, idx) => ({ name: `${pig.name} (${pig.pigmentCode})`, cnt: passPigmentTally[idx] }))
      .filter((x) => x.cnt > 0)
      .sort((a, b) => b.cnt - a.cnt)
      .slice(0, 3)
      .map((x) => x.name);

    passes.push({
      passNumber: basePassNum + pIdx,
      title:
        pIdx === 0
          ? 'First Transparent Wash'
          : isFinalDarkPass
            ? 'Core Shadows & Dry-Brush Accents'
            : `Midtone Glaze ${pIdx + 1}`,
      consistency: passConsistency,
      wetness: passWetness,
      pigmentNames: topPigs,
      coveragePct: (passCovered / n) * 100,
      guidance:
        pIdx === 0
          ? 'Block in large light wash shapes with a #12 Round or Mop; let edges flow and dry completely.'
          : isFinalDarkPass
            ? 'Switch to bone-dry paper and Cream/Butter paint for crisp focal darks and split-bristle dry brush.'
            : 'Glaze transparent shapes in one confident pass without scrubbing to let earlier light glow through.',
    });

    if (options.onProgress && !options.previewOnly && pIdx < passCount - 1) {
      compositeWatercolorRect(
        { width, height, pigmentRgb, washDensity, paperHeight, maskingMap, backrunMap, compositeRgba, wetPreviewRgba },
        params.paperHex,
        params.dryingShift,
        undefined,
        vibrancy
      );
      options.onProgress({
        width,
        height,
        rgba: new Uint8ClampedArray(compositeRgba),
        stage: `Pass ${pIdx + 1}/${passCount} (${passConsistency}) · capillary flow & drying…`,
        percent: Math.round(32 + ((pIdx + 1) / passCount) * 54),
      });
    }
  }

  // 6. Stage 3 — Line & Wash Waterproof Pen Contours & Hatching (when styleMode === 'line-and-wash')
  if (styleMode === 'line-and-wash' && clamp(params.inkLineStrength ?? 0.72, 0, 1) > 0.04) {
    const inkStr = clamp(params.inkLineStrength ?? 0.72, 0, 1);
    const { r: ir, g: ig, b: ib } = hexToRgb(params.inkLineColor || '#242126');
    const edgeThr = 0.28 - inkStr * 0.12;

    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const p = row + x;
        const e = edgeStrength[p];
        if (e > edgeThr) {
          // Non-maximum contour crispness + organic hand-drawn pen pressure break
          const ang = flowAngle[p];
          const nx = Math.round(-Math.sin(ang));
          const ny = Math.round(Math.cos(ang));
          const ePos = edgeStrength[clamp(y + ny, 0, height - 1) * width + clamp(x + nx, 0, width - 1)];
          const eNeg = edgeStrength[clamp(y - ny, 0, height - 1) * width + clamp(x - nx, 0, width - 1)];
          const isRidge = e >= ePos * 0.94 && e >= eNeg * 0.94;
          if (isRidge) {
            const penLift = periodicNoise2D(x * 0.08, y * 0.08, 63, params.seed + 1021);
            const inkAlpha = clamp(((e - edgeThr) * 3.8) * inkStr * (0.65 + penLift * 0.45), 0, 0.92);
            if (inkAlpha > 0.08) {
              const j = p * 3;
              pigmentRgb[j] = Math.round(pigmentRgb[j] * (1 - inkAlpha) + ir * inkAlpha);
              pigmentRgb[j + 1] = Math.round(pigmentRgb[j + 1] * (1 - inkAlpha) + ig * inkAlpha);
              pigmentRgb[j + 2] = Math.round(pigmentRgb[j + 2] * (1 - inkAlpha) + ib * inkAlpha);
              washDensity[p] = Math.max(washDensity[p], inkAlpha * 1.2);
            }
          }
        } else if (lum[p] < 0.28 && maskingMap[p] < 0.5) {
          // Subtle diagonal pen hatching inside deepest shadow pockets
          const hatch = ((x + y) % 6) === 0;
          if (hatch) {
            const hAlpha = clamp((0.28 - lum[p]) * 2.2 * inkStr * 0.55, 0, 0.52);
            const j = p * 3;
            pigmentRgb[j] = Math.round(pigmentRgb[j] * (1 - hAlpha) + ir * hAlpha);
            pigmentRgb[j + 1] = Math.round(pigmentRgb[j + 1] * (1 - hAlpha) + ig * hAlpha);
            pigmentRgb[j + 2] = Math.round(pigmentRgb[j + 2] * (1 - hAlpha) + ib * hAlpha);
            washDensity[p] = Math.max(washDensity[p], hAlpha);
          }
        }
      }
    }
  }

  // 7. Stage 4 — Crash Course Section 9 Texture Tricks (Salt, Alcohol, Plastic Wrap, Spatter, Blooms)
  const { salt, alcohol, plasticWrap, spatter, deliberateBlooms } = params.textures;

  if (salt > 0.02 || alcohol > 0.02 || plasticWrap > 0.02 || deliberateBlooms > 0.02) {
    const saltFreq = 0.065;
    const alcFreq = 0.028;
    const wrapFreq = 0.024;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        if (washDensity[p] < 0.08 || maskingMap[p] > 0.7) continue;

        if (salt > 0.02) {
          const n1 = periodicNoise2D(x * saltFreq, y * saltFreq, 63, params.seed + 311);
          const n2 = periodicNoise2D(x * saltFreq * 2.7, y * saltFreq * 2.7, 127, params.seed + 353);
          if (n1 > 0.84 - salt * 0.12 && n2 > 0.56) {
            const lift = clamp((n1 - (0.84 - salt * 0.12)) * 5.2 * salt, 0, 0.72);
            washDensity[p] *= 1 - lift;
            backrunMap[p] = Math.max(backrunMap[p], lift * 0.55);
          }
        }
        if (alcohol > 0.02) {
          const a = periodicNoise2D(x * alcFreq, y * alcFreq, 31, params.seed + 419);
          const centerDist = Math.abs(a - 0.76);
          if (a > 0.78) {
            washDensity[p] *= 1 - clamp((a - 0.78) * 3.8 * alcohol, 0, 0.68);
          } else if (centerDist < 0.045) {
            backrunMap[p] = Math.max(backrunMap[p], clamp((0.045 - centerDist) * 14 * alcohol, 0, 0.85));
          }
        }
        if (plasticWrap > 0.02) {
          const w1 = 1 - Math.abs(periodicNoise2D(x * wrapFreq, y * wrapFreq, 31, params.seed + 521) * 2 - 1);
          const w2 = 1 - Math.abs(periodicNoise2D((x + y * 0.7) * wrapFreq, (y - x * 0.5) * wrapFreq, 31, params.seed + 577) * 2 - 1);
          const ridge = Math.max(w1, w2);
          if (ridge > 0.86) {
            const crease = clamp((ridge - 0.86) * 6.5 * plasticWrap, 0, 0.9);
            washDensity[p] = clamp(washDensity[p] * (1 + crease * 0.45), 0, 1.8);
            backrunMap[p] = Math.max(backrunMap[p], crease * 0.65);
          }
        }
        if (deliberateBlooms > 0.02) {
          const bNoise = periodicNoise2D(x * 0.035, y * 0.035, 31, params.seed + 641);
          if (bNoise > 0.68 && bNoise < 0.76) {
            backrunMap[p] = Math.max(backrunMap[p], clamp(deliberateBlooms * 0.92, 0, 0.95));
          } else if (bNoise >= 0.76) {
            washDensity[p] *= 1 - clamp(deliberateBlooms * 0.32, 0, 0.42);
          }
        }
      }
    }
  }

  if (spatter > 0.02) {
    const spatterCount = Math.round(clamp(spatter, 0, 1) * Math.min(480, Math.round(n / 1200)));
    const darkPigment = findPigmentByIdOrFallback(activePigments, ['burnt-sienna', 'raw-umber', 'ultramarine', 'paynes-gray', 'nc-059']);
    const [sr, sg, sb] = resolvePigmentConsistencyRgb(darkPigment, 'cream');
    for (let s = 0; s < spatterCount; s++) {
      const sx = Math.floor(hash01(s, 11, params.seed + 701) * width);
      const sy = Math.floor(hash01(s, 29, params.seed + 733) * height);
      const rad = 1 + Math.floor(hash01(s, 47, params.seed + 757) * 2.4);
      for (let dy = -rad; dy <= rad; dy++) {
        const py = sy + dy;
        if (py < 0 || py >= height) continue;
        for (let dx = -rad; dx <= rad; dx++) {
          const px = sx + dx;
          if (px < 0 || px >= width || dx * dx + dy * dy > rad * rad) continue;
          const p = py * width + px;
          if (maskingMap[p] > 0.8) continue;
          const j = p * 3;
          const [nr, ng, nb] = glazeRgbOverSurfaceFast(pigmentRgb[j], pigmentRgb[j + 1], pigmentRgb[j + 2], sr, sg, sb, 0.72, 0.38);
          pigmentRgb[j] = nr; pigmentRgb[j + 1] = ng; pigmentRgb[j + 2] = nb;
          washDensity[p] = clamp(washDensity[p] + 0.45, 0, 1.8);
        }
      }
    }
  }

  // Optional sparing white gouache pinpoint sparkles (Section 8)
  if (params.whiteGouacheHighlights > 0.02) {
    const gAmt = clamp(params.whiteGouacheHighlights, 0, 1);
    const sparkleThr = 0.96 - gAmt * 0.06;
    for (let i = 0; i < n; i++) {
      if (lum[i] >= sparkleThr && edgeStrength[i] > 0.14) {
        const j = i * 3;
        pigmentRgb[j] = 252; pigmentRgb[j + 1] = 251; pigmentRgb[j + 2] = 247;
        washDensity[i] = Math.min(washDensity[i], 0.04);
      }
    }
  }

  // 8. Final Composite (Dried + Wet Preview)
  compositeWatercolorRect(
    { width, height, pigmentRgb, washDensity, paperHeight, maskingMap, backrunMap, compositeRgba, wetPreviewRgba },
    params.paperHex,
    params.dryingShift,
    undefined,
    vibrancy
  );

  // 9. Usage Stats, 2-Pigment Mix Recipes & Section 12 Common Problems Preflight
  const pigments: WatercolorPigmentUsage[] = activePigments
    .map((p, idx) => ({
      index: idx,
      id: p.id,
      pigmentCode: p.pigmentCode,
      name: p.name,
      role: p.role,
      masstoneHex: p.masstoneHex,
      undertoneHex: p.undertoneHex,
      transparency: p.transparency,
      staining: p.staining,
      stainingClass: p.stainingClass,
      granulation: p.granulation,
      lightfastness: p.lightfastness,
      coveragePct: (pigmentPixelCounts[idx] / n) * 100,
    }))
    .sort((a, b) => b.coveragePct - a.coveragePct);

  const mixRecipes: WatercolorMixSummary[] = candidates
    .map((cand, idx) => ({ cand, count: mixCounts[idx] }))
    .filter((item) => item.cand.secondaryRatio > 0 && item.count > n * 0.008)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map(({ cand, count }) => {
      const pA = activePigments[cand.primaryIdx];
      const pB = activePigments[cand.secondaryIdx];
      const callout = classifyPigmentPair(pA, pB);
      return {
        primaryId: pA.id,
        primaryCode: pA.pigmentCode,
        primaryName: pA.name,
        primaryHex: pA.masstoneHex,
        secondaryId: pB.id,
        secondaryCode: pB.pigmentCode,
        secondaryName: pB.name,
        secondaryHex: pB.masstoneHex,
        primaryRatio: Math.round((1 - cand.secondaryRatio) * 100) / 100,
        secondaryRatio: Math.round(cand.secondaryRatio * 100) / 100,
        mixedHex: rgbToHex(cand.rgb[0], cand.rgb[1], cand.rgb[2]),
        consistency: params.consistency,
        coveragePct: (count / n) * 100,
        callout: callout?.label,
      };
    });

  let reservedPx = 0, totalGlazes = 0, overworkedPx = 0, bloomPx = 0, granPx = 0;
  for (let i = 0; i < n; i++) {
    if (maskingMap[i] > 0.35 || washDensity[i] < 0.02) reservedPx++;
    const gc = glazeCountMap[i];
    totalGlazes += gc;
    if (gc >= 5) overworkedPx++;
    if (backrunMap[i] > 0.35) bloomPx++;
    if (granulationMap[i] > 0.25) granPx++;
  }

  const activeTextureTricks = [
    salt > 0.02,
    alcohol > 0.02,
    plasticWrap > 0.02,
    spatter > 0.02,
    deliberateBlooms > 0.02,
  ].filter(Boolean).length;

  const warnings: string[] = [];
  if (params.paperWetness === 'damp' && (params.consistency === 'tea' || params.consistency === 'coffee')) {
    warnings.push(
      'Damp paper danger zone: painting a watery Tea/Coffee wash into damp paper causes unwanted cauliflower blooms. Wait until dry or use thicker Milk/Cream paint.'
    );
  }
  if (!params.dryBetweenPasses || overworkedPx / n > 0.14 || params.glazePasses >= 5) {
    warnings.push(
      'Mud & overworking risk: stacking 5+ glazes or painting before layers dry disturbs granulating underlayers.'
    );
  }
  if (params.paperFiber === 'cellulose' || (params.paperFinish === 'hot-press' && params.boardTiltDeg < 8)) {
    warnings.push(
      'Streaky wash risk: Hot Press or Cellulose paper dries fast and streaks easily—mix extra paint, tilt ~15°, or switch to 100% Cotton Cold Press.'
    );
  }
  if (valueSpreadScore < 42) {
    warnings.push(
      'Flat value range detected in 3-Value Thumbnail: push Cream/Butter focal darks and protect bare paper whites for stronger contrast.'
    );
  }
  if (params.edgeSoftness < 0.12 && params.paperWetness === 'dry') {
    warnings.push(
      'Hard-edge monotony: everything is wet-on-dry. Soften receding edges with Satin wetness or a clean damp brush.'
    );
  }
  if (activeTextureTricks > 2) {
    warnings.push(
      `${activeTextureTricks} texture tricks active (Section 9): use 1 or 2 per painting—more starts to look like a demonstration sheet.`
    );
  }

  const physWidthMm = Math.round(params.paintingWidthIn * 25.4);
  const physHeightMm = Math.round((physWidthMm * height) / Math.max(1, width));

  const preflight: WatercolorPreflight = {
    paperLabel: `${params.paperFiber === 'cotton-100' ? '300gsm 100% Cotton' : 'Cellulose'} · ${params.paperFinish.replace('-', ' ')}`,
    physicalWidthMm: physWidthMm,
    physicalHeightMm: physHeightMm,
    reservedWhitePct: (reservedPx / n) * 100,
    meanGlazeLayers: totalGlazes / n,
    overworkedAreaPct: (overworkedPx / n) * 100,
    bloomAreaPct: (bloomPx / n) * 100,
    granulationAreaPct: (granPx / n) * 100,
    valueSpreadScore,
    activeTextureTricks,
    pigmentCount: activePigments.length,
    status: warnings.length > 0 ? 'caution' : 'safe',
    warnings,
  };

  return {
    width,
    height,
    compositeRgba,
    wetPreviewRgba,
    threeValueRgba,
    underpaintingRgba,
    washShapesRgba,
    pigmentRgb,
    washDensity,
    paperHeight,
    maskingMap,
    stainMap,
    granulationMap,
    waterMap,
    backrunMap,
    glazeCountMap,
    pigmentMap,
    pigments,
    mixRecipes,
    passes,
    preflight,
  };
}
