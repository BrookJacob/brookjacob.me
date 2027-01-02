/**
 * Watercolor Studio DSP Synthesis Engine
 *
 * Pure TypeScript worker-safe module (zero DOM dependencies) simulating
 * transparent watercolor painting grounded in `docs/Watercolor Crash Course.md`:
 *   - Procedural 300gsm Cold Press, Hot Press & Rough paper heightmaps (100% Cotton vs Cellulose)
 *   - 3-Value Thumbnail analysis & automatic Reserved Whites / Masking Fluid + Wax Resist + Tape
 *   - All 5 Underpainting types (Value, Temperature, Toned Ground, Complementary, Shadows First)
 *   - Ordered Light-to-Dark transparent Kubelka-Munk glazes (Tea -> Coffee -> Milk -> Cream -> Butter)
 *   - Board-tilt gravity pooling, Glossy/Satin/Damp/Dry paper states, granulation settling,
 *     staining underlayer resistance, wet-in-wet charging, dry-brush peaks & texture tricks
 *   - Wet-to-Dry drying shift comparison & Section 12 Common Problems preflight
 */
import { hexToRgb, rgbToHex } from './colorMath';
import { boxBlurFloat } from './dspUtils';
import {
  classifyPigmentPair,
  type WatercolorPigmentDef,
} from './watercolorCatalog';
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
        // Deep valleys and bold peaks for heavy granulation and dry-brush catching
        const combined = coarse * 0.48 + dimple * 0.36 + grit * 0.16;
        h = clamp(Math.pow(combined, 1.15) * 1.08 - 0.04, 0, 1);
      } else {
        // Cold press: classic 300gsm medium organic dimples
        const broad = periodicNoise2D(x * 0.0625, y * 0.0625, 31, seed + 3);
        const mid = periodicNoise2D(x * 0.1875, y * 0.1875, 63, seed + 17);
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
  paperKey?: string;
  paperHeight?: Float32Array;
}

export interface GenerateWatercolorOptions {
  cache?: WatercolorEngineCache;
  imageKey?: string;
  previewOnly?: boolean;
  onProgress?: (frame: WatercolorProgressFrame) => void;
}

/** Build a fast 16×16×16 RGB lookup table -> index into `candidates` for O(1) pixel matching. */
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

function computeLuminanceAndEdges(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): { lum: Float32Array; edgeStrength: Float32Array } {
  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    lum[i] = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
  }

  const edgeStrength = new Float32Array(n);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      const gx =
        -lum[p - width - 1] +
        lum[p - width + 1] -
        2 * lum[p - 1] +
        2 * lum[p + 1] -
        lum[p + width - 1] +
        lum[p + width + 1];
      const gy =
        -lum[p - width - 1] -
        2 * lum[p - width] -
        lum[p - width + 1] +
        lum[p + width - 1] +
        2 * lum[p + width] +
        lum[p + width + 1];
      edgeStrength[p] = clamp(Math.sqrt(gx * gx + gy * gy) * 1.15, 0, 1);
    }
  }
  return { lum, edgeStrength };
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
  for (let i = 0; i < n; i++) {
    hist[clamp(Math.round(smoothed[i] * 255), 0, 255)]++;
  }

  // Find 10th and 90th percentile luminance to evaluate value spread (Section 12: flat lifeless check)
  let acc = 0;
  let p10 = 0;
  let p90 = 255;
  let p33 = 85;
  let p68 = 175;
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
      rgba[o] = pr;
      rgba[o + 1] = pg;
      rgba[o + 2] = pb;
    } else if (v >= darkCut) {
      rgba[o] = 140;
      rgba[o + 1] = 146;
      rgba[o + 2] = 158;
    } else {
      rgba[o] = 36;
      rgba[o + 1] = 43;
      rgba[o + 2] = 56;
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
 * Main watercolor synthesis entry point.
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
  const activePigments = getActivePigmentsForParams(params);
  const { r: pr, g: pg, b: pb } = hexToRgb(params.paperHex);
  const detailLevel = clamp(params.detailLevel ?? 0.55, 0, 1);
  const simplification = 1 - detailLevel;

  // 1. Detail-aware source pre-filtering (low detail dissolves micro-clutter into broad painterly washes)
  let workSourceRgba = sourceRgba;
  const simplifyRad =
    simplification > 0.08
      ? Math.max(1, Math.round(Math.min(width, height) * (simplification * simplification) * 0.022))
      : 0;

  if (simplifyRad > 0) {
    const chR = new Float32Array(n);
    const chG = new Float32Array(n);
    const chB = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      chR[i] = sourceRgba[o];
      chG[i] = sourceRgba[o + 1];
      chB[i] = sourceRgba[o + 2];
    }
    // Two-pass separable box blur approximates smooth Gaussian wash massing
    const bR = boxBlurFloat(boxBlurFloat(chR, width, height, simplifyRad), width, height, Math.max(1, Math.round(simplifyRad * 0.6)));
    const bG = boxBlurFloat(boxBlurFloat(chG, width, height, simplifyRad), width, height, Math.max(1, Math.round(simplifyRad * 0.6)));
    const bB = boxBlurFloat(boxBlurFloat(chB, width, height, simplifyRad), width, height, Math.max(1, Math.round(simplifyRad * 0.6)));

    // Preserve strong structural silhouettes while simplifying flat interior noise
    const filtered = new Uint8ClampedArray(n * 4);
    const edgePreserve = 0.25 + detailLevel * 0.55;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const diff =
        (Math.abs(chR[i] - bR[i]) + Math.abs(chG[i] - bG[i]) + Math.abs(chB[i] - bB[i])) / 765;
      const keepOrig = clamp(diff * edgePreserve * 2.4, 0, detailLevel * 0.75);
      filtered[o] = clamp(Math.round(bR[i] * (1 - keepOrig) + chR[i] * keepOrig), 0, 255);
      filtered[o + 1] = clamp(Math.round(bG[i] * (1 - keepOrig) + chG[i] * keepOrig), 0, 255);
      filtered[o + 2] = clamp(Math.round(bB[i] * (1 - keepOrig) + chB[i] * keepOrig), 0, 255);
      filtered[o + 3] = 255;
    }
    workSourceRgba = filtered;
  }

  // Luminance, edges & paper heightmap (cached across parameter tweaks)
  const detailImageKey = options.imageKey ? `${options.imageKey}|d:${Math.round(detailLevel * 100)}` : undefined;
  let lum: Float32Array;
  let edgeStrength: Float32Array;
  if (cache && detailImageKey && cache.imageKey === detailImageKey && cache.lum && cache.edgeStrength) {
    lum = cache.lum;
    edgeStrength = cache.edgeStrength;
  } else {
    const computed = computeLuminanceAndEdges(workSourceRgba, width, height);
    lum = computed.lum;
    edgeStrength = computed.edgeStrength;
    if (cache && detailImageKey) {
      cache.imageKey = detailImageKey;
      cache.lum = lum;
      cache.edgeStrength = edgeStrength;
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

  // 2. 3-Value Thumbnail & Reserved Whites / Masking Fluid + Wax Resist + Tape Border
  const { rgba: threeValueRgba, valueSpreadScore } = buildThreeValueThumbnail(
    lum,
    width,
    height,
    params.paperHex
  );

  const maskingMap = new Float32Array(n);
  const rawMask = new Float32Array(n);
  if (params.maskingFluidEnabled) {
    const thr = clamp(params.reserveWhiteThreshold, 0.72, 0.99);
    for (let i = 0; i < n; i++) {
      if (lum[i] >= thr) {
        rawMask[i] = clamp((lum[i] - thr) / Math.max(0.03, 1 - thr) * 1.4, 0, 1);
      }
    }
    const maskBlurRad = Math.max(1, Math.round(1 + simplification * 3));
    const cleanMask = boxBlurFloat(rawMask, width, height, maskBlurRad);
    for (let i = 0; i < n; i++) {
      maskingMap[i] = cleanMask[i] > 0.35 ? clamp((cleanMask[i] - 0.35) * 2.2, 0, 1) : 0;
    }
  }

  // Optional wax resist: resists paint on raised paper peaks in brighter areas
  if (params.waxResistAmount > 0.02) {
    const waxAmt = clamp(params.waxResistAmount, 0, 1);
    for (let i = 0; i < n; i++) {
      if (lum[i] > 0.58 && paperHeight[i] > 0.62) {
        const resist = clamp((paperHeight[i] - 0.62) * 3.1 * waxAmt, 0, 0.92);
        maskingMap[i] = Math.max(maskingMap[i], resist);
      }
    }
  }

  // Optional artist's tape crisp white border (Section 2 & 8)
  const borderPxX = Math.round((width * clamp(params.tapeBorderPct, 0, 6)) / 100);
  const borderPxY = Math.round((height * clamp(params.tapeBorderPct, 0, 6)) / 100);
  if (borderPxX > 0 || borderPxY > 0) {
    for (let y = 0; y < height; y++) {
      const inY = y < borderPxY || y >= height - borderPxY;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        if (inY || x < borderPxX || x >= width - borderPxX) {
          maskingMap[row + x] = 1;
        }
      }
    }
  }

  // Working surface buffers
  const pigmentRgb = new Uint8ClampedArray(n * 3);
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    pigmentRgb[j] = pr;
    pigmentRgb[j + 1] = pg;
    pigmentRgb[j + 2] = pb;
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

  const wetSpec = getPaperWetnessSpec(params.paperWetness);
  const consSpec = getConsistencySpec(params.consistency);
  const cottonFactor = params.paperFiber === 'cotton-100' ? 1.0 : 0.68;
  const finishGranMult =
    params.paperFinish === 'rough' ? 1.38 : params.paperFinish === 'cold-press' ? 1.0 : 0.45;
  const granScale = clamp(params.granulationBoost, 0.2, 1.8) * finishGranMult;
  const tiltShiftPx = Math.round(
    Math.sin((clamp(params.boardTiltDeg, 0, 35) * Math.PI) / 180) *
      Math.max(1, Math.min(width, height) * 0.012) *
      params.waterLoad
  );

  // 3. Stage 1 — Underpainting Pass (All 5 Crash Course Types)
  const passes: WatercolorPassSummary[] = [];
  const underStrength = clamp(params.underpaintingStrength, 0.12, 0.85);
  const chosenUnderPigment = params.underpaintingPigmentId
    ? activePigments.find((p) => p.id === params.underpaintingPigmentId)
    : undefined;

  if (params.underpaintingType !== 'none') {
    const warmP = findPigmentByIdOrFallback(activePigments, ['new-gamboge', 'yellow-ochre', 'quinacridone-gold', 'hansa-yellow-light', 'nc-035', 'nc-010']);
    const coolP = findPigmentByIdOrFallback(activePigments, ['ultramarine', 'phthalo-blue-gs', 'dioxazine-violet', 'nc-140', 'nc-159']);
    const earthP = findPigmentByIdOrFallback(activePigments, ['burnt-sienna', 'raw-umber', 'nc-059', 'nc-049']);
    const roseP = findPigmentByIdOrFallback(activePigments, ['quinacridone-rose', 'pyrrole-scarlet', 'nc-080', 'nc-070']);

    const [warmR, warmG, warmB] = resolvePigmentConsistencyRgb(warmP, 'tea');
    const [coolR, coolG, coolB] = resolvePigmentConsistencyRgb(coolP, 'coffee');
    const [earthR, earthG, earthB] = resolvePigmentConsistencyRgb(earthP, 'coffee');
    const [roseR, roseG, roseB] = resolvePigmentConsistencyRgb(roseP, 'tea');

    // Classic blue-gray underpainting from Ultramarine + Burnt Sienna (Section 6)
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

    const softLum = boxBlurFloat(
      lum,
      width,
      height,
      Math.max(1, Math.round(Math.min(width, height) * (0.008 + params.edgeSoftness * 0.012)))
    );

    let coveredPx = 0;
    for (let i = 0; i < n; i++) {
      const m = maskingMap[i];
      if (m >= 0.96) continue;
      const o = i * 4;
      const l = softLum[i];
      const ph = paperHeight[i];
      const valleyBoost = 1 + (1 - ph) * underGran * granScale * 0.35;

      let ur = bgR;
      let ug = bgG;
      let ub = bgB;
      let dens = 0;

      if (params.underpaintingType === 'value-monochrome') {
        // Keep lighter than final darks so glazes don't go dull (Section 6 Type 1)
        dens = clamp((1 - l) * underStrength * 0.85 * valleyBoost, 0, 0.72);
      } else if (params.underpaintingType === 'temperature') {
        // Warm yellows/pinks in light, cool blues/violets in shadow (Section 6 Type 2)
        const isWarm = clamp((l - 0.38) / 0.34, 0, 1);
        ur = Math.round(coolR * (1 - isWarm) + (warmR * 0.75 + roseR * 0.25) * isWarm);
        ug = Math.round(coolG * (1 - isWarm) + (warmG * 0.75 + roseG * 0.25) * isWarm);
        ub = Math.round(coolB * (1 - isWarm) + (warmB * 0.75 + roseB * 0.25) * isWarm);
        dens = clamp((0.22 + (1 - l) * 0.48) * underStrength * valleyBoost, 0, 0.65);
      } else if (params.underpaintingType === 'toned-ground') {
        // Pale unifying wash across the whole sheet reserving whites (Section 6 Type 3)
        if (chosenUnderPigment) {
          const [tr, tg, tb] = resolvePigmentConsistencyRgb(chosenUnderPigment, 'tea');
          ur = tr; ug = tg; ub = tb;
        } else {
          ur = warmR; ug = warmG; ub = warmB;
        }
        dens = clamp(underStrength * 0.48 * (0.9 + (1 - ph) * 0.2), 0.08, 0.42);
      } else if (params.underpaintingType === 'complementary') {
        // Subtle opposite hue beneath key areas so flecks make top color vibrate (Section 6 Type 4)
        const sr = workSourceRgba[o];
        const sg = workSourceRgba[o + 1];
        const sb = workSourceRgba[o + 2];
        const greenness = sg - Math.max(sr, sb);
        const redness = sr - Math.max(sg, sb);
        if (greenness > 8) {
          // Under greenery: pale pink / warm terracotta
          ur = Math.round(roseR * 0.6 + earthR * 0.4);
          ug = Math.round(roseG * 0.6 + earthG * 0.4);
          ub = Math.round(roseB * 0.6 + earthB * 0.4);
        } else if (redness > 10) {
          // Under warm reds/skin shadows: whisper of cool blue-green
          ur = Math.round(coolR * 0.5 + warmR * 0.35 + 35);
          ug = Math.round(coolG * 0.55 + warmG * 0.45);
          ub = Math.round(coolB * 0.65 + 25);
        } else {
          // Opposite temperature complement
          ur = clamp(255 - sr * 0.55, 60, 235);
          ug = clamp(255 - sg * 0.55, 60, 235);
          ub = clamp(255 - sb * 0.55, 60, 235);
        }
        dens = clamp((0.18 + (1 - l) * 0.32) * underStrength * 0.8, 0, 0.42);
      } else if (params.underpaintingType === 'shadows-first') {
        // Connected shadow shapes in transparent violet / blue-gray (Section 6 Type 5)
        if (l < 0.56) {
          const sh = clamp((0.56 - l) / 0.42, 0, 1);
          ur = Math.round(bgR * 0.72 + roseR * 0.28);
          ug = Math.round(bgG * 0.78 + roseG * 0.22);
          ub = Math.round(bgB * 0.75 + coolB * 0.25);
          dens = clamp(sh * underStrength * 0.92 * valleyBoost, 0, 0.72);
        }
      }

      if (dens > 0.015) {
        const effDens = dens * (1 - m);
        const j = i * 3;
        const [nr, ng, nb] = glazeRgbOverSurfaceFast(
          pigmentRgb[j],
          pigmentRgb[j + 1],
          pigmentRgb[j + 2],
          ur,
          ug,
          ub,
          clamp(effDens * 0.95, 0, 0.88),
          0.22
        );
        pigmentRgb[j] = nr;
        pigmentRgb[j + 1] = ng;
        pigmentRgb[j + 2] = nb;
        washDensity[i] += effDens;
        stainMap[i] = Math.max(stainMap[i], underStain * effDens);
        granulationMap[i] = Math.max(granulationMap[i], underGran * (1 - ph) * effDens * granScale);
        waterMap[i] = Math.max(waterMap[i], effDens * 0.7);
        glazeCountMap[i] = 1;
        coveredPx++;
      }
    }

    // Snapshot isolated underpainting preview
    compositeWatercolorRect(
      {
        width,
        height,
        pigmentRgb,
        washDensity,
        paperHeight,
        maskingMap,
        backrunMap,
        compositeRgba: underpaintingRgba,
        wetPreviewRgba,
      },
      params.paperHex,
      params.dryingShift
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
      guidance: 'Lay with your largest round or mop brush, keep it light, and let dry bone-dry before glazing.',
    });
  } else {
    // Bare paper snapshot for underpainting view when set to None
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
    const progFrame = new Uint8ClampedArray(underpaintingRgba);
    options.onProgress({
      width,
      height,
      rgba: progFrame,
      stage: 'Underpainting dry · glazing washes…',
      percent: 28,
    });
  }

  // 4. Stage 2 — Ordered Light-to-Dark Transparent Glaze Passes
  const passCount = clamp(Math.round(params.glazePasses), 2, 5);
  const candidates = buildCandidateWatercolorMixTable(activePigments, params.consistency);
  const rgbLut = buildRgbMixLut(candidates);

  // Pre-match every pixel once via O(1) 4096-entry LUT
  const pixelMixIdx = new Uint16Array(n);
  const mixCounts = new Uint32Array(candidates.length);
  const pigmentPixelCounts = new Uint32Array(activePigments.length);

  for (let i = 0; i < n; i++) {
    if (maskingMap[i] > 0.85) continue;
    const o = i * 4;
    const key = ((workSourceRgba[o] >> 4) << 8) | ((workSourceRgba[o + 1] >> 4) << 4) | (workSourceRgba[o + 2] >> 4);
    const cIdx = rgbLut[key];
    pixelMixIdx[i] = cIdx;
    mixCounts[cIdx]++;
    const cand = candidates[cIdx];
    pigmentMap[i] = cand.primaryIdx;
    pigmentPixelCounts[cand.primaryIdx]++;
  }

  // Pre-compute optional wet-in-wet blurred color field for soft edge bleeding & charging
  const spreadRadius = Math.max(
    1,
    Math.round(
      Math.min(width, height) *
        (0.003 + wetSpec.spreadFactor * params.waterLoad * 0.015 + simplification * 0.012) *
        (0.45 + params.edgeSoftness * 0.75) *
        (1.25 - detailLevel * 0.55)
    )
  );
  const srcR = new Float32Array(n);
  const srcG = new Float32Array(n);
  const srcB = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = candidates[pixelMixIdx[i]];
    srcR[i] = c.rgb[0];
    srcG[i] = c.rgb[1];
    srcB[i] = c.rgb[2];
  }
  const bleedR = spreadRadius > 1 ? boxBlurFloat(srcR, width, height, spreadRadius) : srcR;
  const bleedG = spreadRadius > 1 ? boxBlurFloat(srcG, width, height, spreadRadius) : srcG;
  const bleedB = spreadRadius > 1 ? boxBlurFloat(srcB, width, height, spreadRadius) : srcB;

  const passMaskScratch = new Float32Array(n);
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

    // Light-to-dark luminance cutoffs: Pass 0 covers almost all non-white areas, final pass covers deepest darks
    const upperLumCut = clamp(0.95 - tPass * 0.46, 0.35, 0.96);
    const lowerLumBoost = clamp(upperLumCut - 0.32, 0.05, 0.65);

    passMaskScratch.fill(0);
    for (let i = 0; i < n; i++) {
      if (maskingMap[i] > 0.9) continue;
      const l = lum[i];
      if (l < upperLumCut) {
        const depth = clamp((upperLumCut - l) / Math.max(0.12, upperLumCut - lowerLumBoost), 0, 1);
        passMaskScratch[i] = depth;
      }
    }

    // Soften wash edges according to paper wetness & edgeSoftness (focal hard edges resist blur!)
    const blurRad =
      passWetness === 'dry'
        ? 0
        : Math.max(1, Math.round(spreadRadius * (0.4 + passWetSpec.spreadFactor * 0.6)));
    const diffusedMask = blurRad > 0 ? boxBlurFloat(passMaskScratch, width, height, blurRad) : passMaskScratch;

    const passPigmentTally = new Uint32Array(activePigments.length);
    let passCovered = 0;
    const isFinalDarkPass = pIdx === passCount - 1;
    const dryBrushStrength = isFinalDarkPass ? clamp(params.dryBrushAmount, 0, 1) : 0;

    for (let y = 0; y < height; y++) {
      const row = y * width;
      // Subtle board-tilt gravity sample offset (beads flow downward along easel tilt)
      const srcY = clamp(y - Math.round(tiltShiftPx * (1 - tPass * 0.5)), 0, height - 1);
      const tiltRow = srcY * width;

      for (let x = 0; x < width; x++) {
        const p = row + x;
        const m = maskingMap[p];
        if (m >= 0.98) continue;

        // Blend sharp wet-on-dry shape at focal edges with soft wet-on-wet shape elsewhere (Section 5)
        const focalCrisp = clamp(
          edgeStrength[p] * (0.95 + detailLevel * 0.65 - params.edgeSoftness * 0.65) +
            (1 - params.edgeSoftness) * (0.2 + detailLevel * 0.35),
          0,
          1
        );
        const maskVal =
          passMaskScratch[p] * focalCrisp + diffusedMask[tiltRow + x] * (1 - focalCrisp);

        if (maskVal <= 0.03) continue;

        const ph = paperHeight[p];
        // Dry-brush on darkest accent pass skips deep paper valleys (Section 4)
        let dryBrushFactor = 1.0;
        if (dryBrushStrength > 0.04 && ph < 0.52) {
          const skip = clamp((0.52 - ph) * 2.4 * dryBrushStrength, 0, 0.88);
          dryBrushFactor = 1 - skip;
        }

        const cand = candidates[pixelMixIdx[p]];
        const gran = cand.granulation * granScale;
        // Granulating pigments settle deeper into valleys; smooth staining pigments spread evenly
        const valleyMod = 1 + (0.5 - ph) * (0.28 + gran * 0.85);

        // Cellulose paper streaks slightly more along horizontal brush passes (Section 2 & 12)
        const celluloseStreak =
          params.paperFiber === 'cellulose'
            ? 0.88 + 0.24 * hash01(x >> 3, y >> 1, params.seed + pIdx * 17)
            : 1.0;

        // Wet-in-wet charging mixes softened neighboring hue into the wash (Section 4)
        const chargeW = clamp(
          params.chargingAmount * (0.2 + passWetSpec.spreadFactor * 0.55) * (1 - focalCrisp * 0.6),
          0,
          0.65
        );
        const washR = cand.rgb[0] * (1 - chargeW) + bleedR[tiltRow + x] * chargeW;
        const washG = cand.rgb[1] * (1 - chargeW) + bleedG[tiltRow + x] * chargeW;
        const washB = cand.rgb[2] * (1 - chargeW) + bleedB[tiltRow + x] * chargeW;

        const layerAlpha = clamp(
          maskVal *
            passConsSpec.opticalDensity *
            (0.45 + consSpec.opticalDensity * 0.55) *
            valleyMod *
            dryBrushFactor *
            celluloseStreak *
            (1 - m) *
            (0.65 + (1 - params.waterLoad * 0.35)),
          0,
          0.92
        );

        if (layerAlpha <= 0.01) continue;

        const j = p * 3;
        // If user didn't wait for full drying between passes, low-staining underlayers slightly muddy/lift
        let baseR = pigmentRgb[j];
        let baseG = pigmentRgb[j + 1];
        let baseB = pigmentRgb[j + 2];
        if (!params.dryBetweenPasses && glazeCountMap[p] > 0) {
          const lift = clamp((1 - stainMap[p]) * 0.22 * (1 / cottonFactor), 0, 0.28);
          baseR = Math.round(baseR * (1 - lift) + pr * lift);
          baseG = Math.round(baseG * (1 - lift) + pg * lift);
          baseB = Math.round(baseB * (1 - lift) + pb * lift);
        }

        const [nr, ng, nb] = glazeRgbOverSurfaceFast(
          baseR,
          baseG,
          baseB,
          washR,
          washG,
          washB,
          layerAlpha,
          cand.opacityFactor
        );
        pigmentRgb[j] = nr;
        pigmentRgb[j + 1] = ng;
        pigmentRgb[j + 2] = nb;

        washDensity[p] = clamp(washDensity[p] + layerAlpha * 0.85, 0, 1.8);
        stainMap[p] = clamp(Math.max(stainMap[p], cand.staining * layerAlpha * 1.15), 0, 1);
        granulationMap[p] = clamp(
          Math.max(granulationMap[p], gran * Math.max(0, 0.65 - ph) * layerAlpha * 1.7),
          0,
          1
        );
        waterMap[p] = clamp(Math.max(waterMap[p], maskVal * params.waterLoad * (0.4 + passWetSpec.spreadFactor * 0.6)), 0, 1);
        glazeCountMap[p] = Math.min(8, glazeCountMap[p] + 1);

        // Edge darkening / bead pooling / damp danger-zone backruns
        const nbLeft = x > 0 ? diffusedMask[p - 1] : maskVal;
        const nbUp = y > 0 ? diffusedMask[p - width] : maskVal;
        const nbDown = y + 1 < height ? diffusedMask[p + width] : maskVal;
        const edgeDrop =
          Math.max(0, maskVal - nbLeft) +
          Math.max(0, maskVal - nbUp) +
          Math.max(0, maskVal - nbDown) * (1 + clamp(params.boardTiltDeg / 20, 0, 1.5));
        if (edgeDrop > 0.04) {
          const bloomGain =
            passWetness === 'damp' ? 1.85 : passWetness === 'hot-press' as unknown ? 1.4 : 0.75 + passWetSpec.bloomRisk * 0.9;
          const ring = clamp(edgeDrop * bloomGain * params.waterLoad * 0.85, 0, 1);
          backrunMap[p] = Math.max(backrunMap[p], ring);
        }

        passPigmentTally[cand.primaryIdx]++;
        passCovered++;
      }
    }

    // Top 3 pigments used in this glaze pass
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
            ? 'Core Shadows & Focal Darks'
            : `Midtone Glaze ${pIdx + 1}`,
      consistency: passConsistency,
      wetness: passWetness,
      pigmentNames: topPigs,
      coveragePct: (passCovered / n) * 100,
      guidance:
        pIdx === 0
          ? 'Float cleanly across light shapes; tilt board ~15° and lift the bottom bead with a thirsty brush.'
          : isFinalDarkPass
            ? 'Switch to dry paper and thicker Cream/Butter paint for crisp focal darks and dry-brush texture.'
            : 'Wait until previous glaze is matte and dry, then glaze in one confident pass without scrubbing.',
    });

    if (options.onProgress && !options.previewOnly && pIdx < passCount - 1) {
      compositeWatercolorRect(
        {
          width,
          height,
          pigmentRgb,
          washDensity,
          paperHeight,
          maskingMap,
          backrunMap,
          compositeRgba,
          wetPreviewRgba,
        },
        params.paperHex,
        params.dryingShift
      );
      options.onProgress({
        width,
        height,
        rgba: new Uint8ClampedArray(compositeRgba),
        stage: `Glaze pass ${pIdx + 1}/${passCount} (${passConsistency})…`,
        percent: Math.round(35 + ((pIdx + 1) / passCount) * 50),
      });
    }
  }

  // 5. Stage 3 — Crash Course Section 9 Texture Tricks (Salt, Alcohol, Plastic Wrap, Spatter, Blooms)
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
          // Ridged angular creases: 1 - |2n - 1|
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
          pigmentRgb[j] = nr;
          pigmentRgb[j + 1] = ng;
          pigmentRgb[j + 2] = nb;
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
        pigmentRgb[j] = 252;
        pigmentRgb[j + 1] = 251;
        pigmentRgb[j + 2] = 247;
        washDensity[i] = Math.min(washDensity[i], 0.04);
      }
    }
  }

  // 6. Final Composite (Dried + Wet Preview)
  compositeWatercolorRect(
    {
      width,
      height,
      pigmentRgb,
      washDensity,
      paperHeight,
      maskingMap,
      backrunMap,
      compositeRgba,
      wetPreviewRgba,
    },
    params.paperHex,
    params.dryingShift
  );

  // 7. Usage Stats, 2-Pigment Mix Recipes & Section 12 Common Problems Preflight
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

  let reservedPx = 0;
  let totalGlazes = 0;
  let overworkedPx = 0;
  let bloomPx = 0;
  let granPx = 0;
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
