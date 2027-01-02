/**
 * Interactive Watercolor Touch-Up Simulator & Sparse 64×64 Tile Undo Engine
 *
 * Pure TypeScript module (zero DOM dependencies) supporting authentic manual
 * watercolor tools directly from `docs/Watercolor Crash Course.md`:
 *   - 'wash'   : Transparent K-M glaze brush (Round 12, Flat Mop, Rigger, Dry Brush)
 *                with selectable Consistency (Tea..Butter) and optional 2-pigment mix
 *   - 'water'  : Clean damp/wet brush that softens hard edges or triggers damp blooms
 *   - 'lift'   : Thirsty/scrubbing brush that lifts pigment back toward bare paper,
 *                physically attenuated by each pixel's `stainMap` & Cotton vs Cellulose fiber
 *   - 'mask'   : Masking Fluid pen to reserve or unmask bare cotton highlights
 *   - 'scrape' : Dry-paper blade scrape for razor-thin sparkle highlights
 */
import { hexToRgb } from './colorMath';
import {
  FAST_BANDS,
  ks8ToSrgbBytes,
  mixRgbSubtractiveFast,
  rgbBytesToK8,
} from './pastelMixing';
import { ALL_WATERCOLOR_PIGMENTS_BY_ID, type WatercolorPigmentDef } from './watercolorCatalog';
import { glazeRgbOverSurfaceFast, resolvePigmentConsistencyRgb } from './watercolorMixing';
import {
  compositeWatercolorRect,
  getAllPigmentsForParams,
  getConsistencySpec,
  type PaintConsistency,
  type WatercolorBrushProfile,
  type WatercolorParams,
  type WatercolorResult,
} from './watercolorTypesAndComposite';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export type WatercolorTouchUpTool = 'wash' | 'water' | 'lift' | 'mask' | 'scrape';

export interface WatercolorTouchPoint {
  x: number;
  y: number;
  pressure?: number;
}

export interface WatercolorTouchUpOp {
  id: string;
  tool: WatercolorTouchUpTool;
  pigmentId?: string;
  secondaryPigmentId?: string;
  secondaryRatio?: number;
  tertiaryPigmentId?: string;
  tertiaryRatio?: number;
  consistency: PaintConsistency;
  brushProfile: WatercolorBrushProfile;
  brushRadiusPx: number;
  strength: number; // 0.1..1.0
  /** When tool === 'mask', true paints masking fluid, false erases/unmasks it. */
  maskAdd?: boolean;
  points: WatercolorTouchPoint[];
}

export interface WatercolorWorkingSurface {
  width: number;
  height: number;
  pigmentRgb: Uint8ClampedArray;
  washDensity: Float32Array;
  paperHeight: Float32Array;
  maskingMap: Float32Array;
  stainMap: Float32Array;
  granulationMap: Float32Array;
  waterMap: Float32Array;
  backrunMap: Float32Array;
  glazeCountMap: Uint8Array;
  compositeRgba: Uint8ClampedArray;
  wetPreviewRgba: Uint8ClampedArray;
}

export interface WatercolorDirtyRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const TILE_DIM = 64;

export interface WatercolorTileSlice {
  x0: number;
  y0: number;
  w: number;
  h: number;
  pigmentRgb: Uint8ClampedArray;
  washDensity: Float32Array;
  maskingMap: Float32Array;
  stainMap: Float32Array;
  granulationMap: Float32Array;
  waterMap: Float32Array;
  backrunMap: Float32Array;
  glazeCountMap: Uint8Array;
}

export interface WatercolorTiledPatch {
  width: number;
  height: number;
  dirtyRect: WatercolorDirtyRect;
  tiles: Map<number, WatercolorTileSlice>;
  byteLength: number;
}

export interface WatercolorTouchUpHistoryEntry {
  op: WatercolorTouchUpOp;
  before: WatercolorTiledPatch;
  after: WatercolorTiledPatch;
  byteLength: number;
}

export interface WatercolorCowSnapshot {
  width: number;
  height: number;
  tilesX: number;
  tiles: Map<number, WatercolorTileSlice>;
}

export const WATERCOLOR_HISTORY_MAX_BYTES = 48 * 1024 * 1024;

export function cloneWatercolorWorkingSurface(result: WatercolorResult): WatercolorWorkingSurface {
  return {
    width: result.width,
    height: result.height,
    pigmentRgb: new Uint8ClampedArray(result.pigmentRgb),
    washDensity: new Float32Array(result.washDensity),
    paperHeight: result.paperHeight, // read-only shared reference
    maskingMap: new Float32Array(result.maskingMap),
    stainMap: new Float32Array(result.stainMap),
    granulationMap: new Float32Array(result.granulationMap),
    waterMap: new Float32Array(result.waterMap),
    backrunMap: new Float32Array(result.backrunMap),
    glazeCountMap: new Uint8Array(result.glazeCountMap),
    compositeRgba: new Uint8ClampedArray(result.compositeRgba),
    wetPreviewRgba: new Uint8ClampedArray(result.wetPreviewRgba),
  };
}

export function surfaceToWatercolorResultView(
  base: WatercolorResult,
  surface: WatercolorWorkingSurface
): WatercolorResult {
  return {
    ...base,
    pigmentRgb: surface.pigmentRgb,
    washDensity: surface.washDensity,
    maskingMap: surface.maskingMap,
    stainMap: surface.stainMap,
    granulationMap: surface.granulationMap,
    waterMap: surface.waterMap,
    backrunMap: surface.backrunMap,
    glazeCountMap: surface.glazeCountMap,
    compositeRgba: surface.compositeRgba,
    wetPreviewRgba: surface.wetPreviewRgba,
  };
}

function captureTileSlice(
  surface: WatercolorWorkingSurface,
  x0: number,
  y0: number,
  w: number,
  h: number
): WatercolorTileSlice {
  const count = w * h;
  const pigmentRgb = new Uint8ClampedArray(count * 3);
  const washDensity = new Float32Array(count);
  const maskingMap = new Float32Array(count);
  const stainMap = new Float32Array(count);
  const granulationMap = new Float32Array(count);
  const waterMap = new Float32Array(count);
  const backrunMap = new Float32Array(count);
  const glazeCountMap = new Uint8Array(count);

  for (let ly = 0; ly < h; ly++) {
    const srcOff = (y0 + ly) * surface.width + x0;
    const dstOff = ly * w;
    pigmentRgb.set(surface.pigmentRgb.subarray(srcOff * 3, (srcOff + w) * 3), dstOff * 3);
    washDensity.set(surface.washDensity.subarray(srcOff, srcOff + w), dstOff);
    maskingMap.set(surface.maskingMap.subarray(srcOff, srcOff + w), dstOff);
    stainMap.set(surface.stainMap.subarray(srcOff, srcOff + w), dstOff);
    granulationMap.set(surface.granulationMap.subarray(srcOff, srcOff + w), dstOff);
    waterMap.set(surface.waterMap.subarray(srcOff, srcOff + w), dstOff);
    backrunMap.set(surface.backrunMap.subarray(srcOff, srcOff + w), dstOff);
    glazeCountMap.set(surface.glazeCountMap.subarray(srcOff, srcOff + w), dstOff);
  }

  return {
    x0,
    y0,
    w,
    h,
    pigmentRgb,
    washDensity,
    maskingMap,
    stainMap,
    granulationMap,
    waterMap,
    backrunMap,
    glazeCountMap,
  };
}

function estimateSliceBytes(s: WatercolorTileSlice): number {
  return s.w * s.h * 28;
}

export function createWatercolorCowSnapshot(width: number, height: number): WatercolorCowSnapshot {
  return {
    width,
    height,
    tilesX: Math.ceil(width / TILE_DIM),
    tiles: new Map(),
  };
}

export function captureWatercolorCowTilesForRect(
  surface: WatercolorWorkingSurface,
  cow: WatercolorCowSnapshot,
  rect: WatercolorDirtyRect
): void {
  const tx0 = Math.max(0, Math.floor(rect.x0 / TILE_DIM));
  const ty0 = Math.max(0, Math.floor(rect.y0 / TILE_DIM));
  const tx1 = Math.min(cow.tilesX - 1, Math.floor(rect.x1 / TILE_DIM));
  const ty1 = Math.min(Math.ceil(cow.height / TILE_DIM) - 1, Math.floor(rect.y1 / TILE_DIM));

  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const id = ty * cow.tilesX + tx;
      if (cow.tiles.has(id)) continue;
      const x0 = tx * TILE_DIM;
      const y0 = ty * TILE_DIM;
      const w = Math.min(TILE_DIM, surface.width - x0);
      const h = Math.min(TILE_DIM, surface.height - y0);
      cow.tiles.set(id, captureTileSlice(surface, x0, y0, w, h));
    }
  }
}

export function buildWatercolorPatchFromCow(
  cow: WatercolorCowSnapshot,
  dirtyRect: WatercolorDirtyRect
): WatercolorTiledPatch {
  let byteLength = 0;
  for (const slice of cow.tiles.values()) byteLength += estimateSliceBytes(slice);
  return {
    width: cow.width,
    height: cow.height,
    dirtyRect,
    tiles: new Map(cow.tiles),
    byteLength,
  };
}

export function captureWatercolorAfterPatch(
  surface: WatercolorWorkingSurface,
  before: WatercolorTiledPatch
): WatercolorTiledPatch {
  const tiles = new Map<number, WatercolorTileSlice>();
  let byteLength = 0;
  for (const [id, bSlice] of before.tiles.entries()) {
    const afterSlice = captureTileSlice(surface, bSlice.x0, bSlice.y0, bSlice.w, bSlice.h);
    tiles.set(id, afterSlice);
    byteLength += estimateSliceBytes(afterSlice);
  }
  return {
    width: surface.width,
    height: surface.height,
    dirtyRect: before.dirtyRect,
    tiles,
    byteLength,
  };
}

export function restoreWatercolorPatch(
  surface: WatercolorWorkingSurface,
  patch: WatercolorTiledPatch,
  paperHex: string,
  dryingShift: number
): void {
  for (const s of patch.tiles.values()) {
    for (let ly = 0; ly < s.h; ly++) {
      const dstOff = (s.y0 + ly) * surface.width + s.x0;
      const srcOff = ly * s.w;
      surface.pigmentRgb.set(s.pigmentRgb.subarray(srcOff * 3, (srcOff + s.w) * 3), dstOff * 3);
      surface.washDensity.set(s.washDensity.subarray(srcOff, srcOff + s.w), dstOff);
      surface.maskingMap.set(s.maskingMap.subarray(srcOff, srcOff + s.w), dstOff);
      surface.stainMap.set(s.stainMap.subarray(srcOff, srcOff + s.w), dstOff);
      surface.granulationMap.set(s.granulationMap.subarray(srcOff, srcOff + s.w), dstOff);
      surface.waterMap.set(s.waterMap.subarray(srcOff, srcOff + s.w), dstOff);
      surface.backrunMap.set(s.backrunMap.subarray(srcOff, srcOff + s.w), dstOff);
      surface.glazeCountMap.set(s.glazeCountMap.subarray(srcOff, srcOff + s.w), dstOff);
    }
  }
  compositeWatercolorRect(surface, paperHex, dryingShift, patch.dirtyRect);
}

export function unionWatercolorDirtyRects(
  a: WatercolorDirtyRect | null,
  b: WatercolorDirtyRect | null
): WatercolorDirtyRect | null {
  if (!a) return b;
  if (!b) return a;
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

export function trimWatercolorHistoryStack(
  stack: WatercolorTouchUpHistoryEntry[],
  maxBytes = WATERCOLOR_HISTORY_MAX_BYTES
): WatercolorTouchUpHistoryEntry[] {
  let total = stack.reduce((acc, e) => acc + e.byteLength, 0);
  if (total <= maxBytes) return stack;
  const copy = [...stack];
  while (copy.length > 1 && total > maxBytes) {
    const removed = copy.shift()!;
    total -= removed.byteLength;
  }
  return copy;
}

interface ResolvedBrushPigment {
  r: number;
  g: number;
  b: number;
  staining: number;
  granulation: number;
  opacityFactor: number;
}

function findBrushPigmentDef(
  id: string | undefined,
  paletteMap: Map<string, WatercolorPigmentDef>
): WatercolorPigmentDef | undefined {
  if (!id) return undefined;
  return paletteMap.get(id) ?? ALL_WATERCOLOR_PIGMENTS_BY_ID.get(id);
}

function resolveBrushPigment(
  op: WatercolorTouchUpOp,
  paletteMap: Map<string, WatercolorPigmentDef>
): ResolvedBrushPigment {
  const p1 = findBrushPigmentDef(op.pigmentId, paletteMap);
  if (!p1) {
    return { r: 28, g: 58, b: 145, staining: 0.35, granulation: 0.7, opacityFactor: 0.26 };
  }
  const [r1, g1, b1] = resolvePigmentConsistencyRgb(p1, op.consistency);
  const p2 = findBrushPigmentDef(op.secondaryPigmentId, paletteMap);
  const secRatio = clamp(op.secondaryRatio ?? 0, 0, 1);

  let r = r1;
  let g = g1;
  let b = b1;
  let staining = p1.staining;
  let granulation = p1.granulation;
  let opacityFactor = p1.opacityFactor;

  if (p2 && secRatio > 0.02 && p2.id !== p1.id) {
    const [r2, g2, b2] = resolvePigmentConsistencyRgb(p2, op.consistency);
    const [mr, mg, mb] = mixRgbSubtractiveFast(r1, g1, b1, r2, g2, b2, secRatio, p1.tintStrength, p2.tintStrength);
    r = mr; g = mg; b = mb;
    staining = p1.staining * (1 - secRatio) + p2.staining * secRatio;
    granulation = p1.granulation * (1 - secRatio) + p2.granulation * secRatio;
    opacityFactor = p1.opacityFactor * (1 - secRatio) + p2.opacityFactor * secRatio;
  }

  const p3 = findBrushPigmentDef(op.tertiaryPigmentId, paletteMap);
  const tertRatio = clamp(op.tertiaryRatio ?? 0, 0, 0.75);
  if (p3 && tertRatio > 0.02 && p3.id !== p1.id && p3.id !== p2?.id) {
    const [r3, g3, b3] = resolvePigmentConsistencyRgb(p3, op.consistency);
    const [mr, mg, mb] = mixRgbSubtractiveFast(r, g, b, r3, g3, b3, tertRatio, 1.0, p3.tintStrength);
    r = mr; g = mg; b = mb;
    staining = staining * (1 - tertRatio) + p3.staining * tertRatio;
    granulation = granulation * (1 - tertRatio) + p3.granulation * tertRatio;
    opacityFactor = opacityFactor * (1 - tertRatio) + p3.opacityFactor * tertRatio;
  }

  return { r, g, b, staining, granulation, opacityFactor };
}

/**
 * Local valley-seeking capillary advection inside `rect` for realistic wet-in-wet
 * brush bleeding, board-tilt gravity drift, mineral granulation settling, and
 * drying cauliflower backrun rings along wet-to-dry boundaries.
 */
function applyLocalWatercolorCapillaryFlow(
  surface: WatercolorWorkingSurface,
  rect: WatercolorDirtyRect,
  waterLoad: number,
  boardTiltDeg: number,
  granulationBoost: number,
  iters: number
): void {
  const { width, height } = surface;
  const x0 = clamp(rect.x0, 0, width - 1);
  const y0 = clamp(rect.y0, 0, height - 1);
  const x1 = clamp(rect.x1, x0, width - 1);
  const y1 = clamp(rect.y1, y0, height - 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const bn = bw * bh;
  if (bn <= 1 || iters <= 0) return;

  let curD = new Float32Array(bn);
  let nxtD = new Float32Array(bn);
  let curW = new Float32Array(bn);
  let nxtW = new Float32Array(bn);
  let curK = new Float32Array(bn * FAST_BANDS);
  let nxtK = new Float32Array(bn * FAST_BANDS);
  const scratchK = new Float32Array(FAST_BANDS);
  const wetS = 0.36;

  for (let ly = 0; ly < bh; ly++) {
    const gRow = (y0 + ly) * width;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      const gp = gRow + x0 + lx;
      const lp = lRow + lx;
      const d = surface.washDensity[gp];
      curD[lp] = d;
      curW[lp] = surface.waterMap[gp];
      if (d > 1e-4) {
        const gj = gp * 3;
        rgbBytesToK8(
          surface.pigmentRgb[gj],
          surface.pigmentRgb[gj + 1],
          surface.pigmentRgb[gj + 2],
          wetS,
          scratchK,
          0
        );
        const kOff = lp * FAST_BANDS;
        for (let b = 0; b < FAST_BANDS; b++) curK[kOff + b] = scratchK[b] * d;
      }
    }
  }

  const gravityBias = Math.sin((clamp(boardTiltDeg, 0, 35) * Math.PI) / 180) * 0.45;
  const flowRate = 0.16 + clamp(waterLoad, 0.1, 1) * 0.24;
  const valleyGain = 1.8 + clamp(granulationBoost, 0.2, 1.8) * 1.1;

  for (let iter = 0; iter < iters; iter++) {
    nxtD.fill(0);
    nxtW.fill(0);
    nxtK.fill(0);

    for (let ly = 0; ly < bh; ly++) {
      const gRow = (y0 + ly) * width;
      const lRow = ly * bw;
      for (let lx = 0; lx < bw; lx++) {
        const lp = lRow + lx;
        const gp = gRow + x0 + lx;
        const w = curW[lp];
        const d = curD[lp];
        const kOff = lp * FAST_BANDS;
        const hasMass = d > 1e-6;
        if (w <= 0.015 || surface.maskingMap[gp] > 0.85) {
          nxtD[lp] += d;
          nxtW[lp] += w;
          if (hasMass) {
            for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b];
          }
          continue;
        }

        const ph = surface.paperHeight[gp];
        // Staining pigments lock into fibers and advect less freely than granulating/non-staining ones
        const mobility = 1 - clamp(surface.stainMap[gp], 0, 0.92) * 0.55;
        let wL = 0, wR = 0, wU = 0, wD = 0;

        if (lx > 0 && surface.maskingMap[gp - 1] < 0.85) {
          const dh = ph - surface.paperHeight[gp - 1];
          wL = (curW[lp - 1] > 0.015 ? 1 : 0.34) * Math.max(0.05, 0.25 + dh * valleyGain);
        }
        if (lx + 1 < bw && surface.maskingMap[gp + 1] < 0.85) {
          const dh = ph - surface.paperHeight[gp + 1];
          wR = (curW[lp + 1] > 0.015 ? 1 : 0.34) * Math.max(0.05, 0.25 + dh * valleyGain);
        }
        if (ly > 0 && surface.maskingMap[gp - width] < 0.85) {
          const dh = ph - surface.paperHeight[gp - width];
          wU = (curW[lp - bw] > 0.015 ? 1 : 0.34) * Math.max(0.03, 0.25 + dh * valleyGain - gravityBias);
        }
        if (ly + 1 < bh && surface.maskingMap[gp + width] < 0.85) {
          const dh = ph - surface.paperHeight[gp + width];
          wD = (curW[lp + bw] > 0.015 ? 1 : 0.34) * Math.max(0.05, 0.25 + dh * valleyGain + gravityBias);
        }

        const sumW = wL + wR + wU + wD;
        if (sumW <= 1e-6) {
          nxtD[lp] += d;
          nxtW[lp] += w;
          if (hasMass) {
            for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b];
          }
          continue;
        }

        const outFrac = clamp(flowRate * (0.45 + 0.55 * w) * mobility * (0.65 + 0.35 * ph), 0, 0.52);
        const keep = 1 - outFrac;
        nxtD[lp] += d * keep;
        nxtW[lp] += w * (1 - outFrac * 0.55);
        if (hasMass) {
          for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b] * keep;
        }

        const invSum = 1 / sumW;
        const mScale = outFrac * invSum;
        const wScale = w * outFrac * 0.55 * invSum;

        if (wL > 0) {
          const nb = lp - 1;
          const f = wL * mScale;
          nxtD[nb] += d * f;
          nxtW[nb] += wL * wScale;
          if (hasMass) {
            const nbOff = nb * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
          }
        }
        if (wR > 0) {
          const nb = lp + 1;
          const f = wR * mScale;
          nxtD[nb] += d * f;
          nxtW[nb] += wR * wScale;
          if (hasMass) {
            const nbOff = nb * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
          }
        }
        if (wU > 0) {
          const nb = lp - bw;
          const f = wU * mScale;
          nxtD[nb] += d * f;
          nxtW[nb] += wU * wScale;
          if (hasMass) {
            const nbOff = nb * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
          }
        }
        if (wD > 0) {
          const nb = lp + bw;
          const f = wD * mScale;
          nxtD[nb] += d * f;
          nxtW[nb] += wD * wScale;
          if (hasMass) {
            const nbOff = nb * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
          }
        }
      }
    }

    const tD = curD; curD = nxtD; nxtD = tD;
    const tW = curW; curW = nxtW; nxtW = tW;
    const tK = curK; curK = nxtK; nxtK = tK;
  }

  // Write 8-band K-M advected pigment & moisture back, plus subtle capillary edge backrun ring
  for (let ly = 0; ly < bh; ly++) {
    const gRow = (y0 + ly) * width;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      const gp = gRow + x0 + lx;
      const lp = lRow + lx;
      const rawD = curD[lp];
      const d = clamp(rawD, 0, 1.8);
      const w = clamp(curW[lp], 0, 1);
      surface.washDensity[gp] = d;
      surface.waterMap[gp] = w;
      if (rawD > 1e-4) {
        const gj = gp * 3;
        const [rr, gg, bb] = ks8ToSrgbBytes(curK, lp * FAST_BANDS, wetS * rawD);
        surface.pigmentRgb[gj] = rr;
        surface.pigmentRgb[gj + 1] = gg;
        surface.pigmentRgb[gj + 2] = bb;
      }
      if (w > 0.08 && d > 0.04 && lx > 0 && lx + 1 < bw && ly > 0 && ly + 1 < bh) {
        const minNb = Math.min(curW[lp - 1], curW[lp + 1], curW[lp - bw], curW[lp + bw]);
        const drop = Math.max(0, w - minNb);
        if (drop > 0.08) {
          surface.backrunMap[gp] = Math.max(surface.backrunMap[gp], clamp(drop * 1.45 * waterLoad, 0, 0.85));
        }
      }
    }
  }
}

/**
 * Apply one interactive stroke segment (`p0 -> p1`) onto the working watercolor surface
 * and re-composite only the affected dirty rectangle.
 */
export function applyWatercolorTouchSegment(
  surface: WatercolorWorkingSurface,
  p0: WatercolorTouchPoint,
  p1: WatercolorTouchPoint,
  op: WatercolorTouchUpOp,
  params: Pick<
    WatercolorParams,
    | 'paperHex'
    | 'paperFiber'
    | 'paperFinish'
    | 'dryingShift'
    | 'granulationBoost'
    | 'boardTiltDeg'
    | 'waterLoad'
    | 'paletteMode'
    | 'customPigments'
    | 'calibratedPalette'
    | 'vibrancy'
  >,
  cow?: WatercolorCowSnapshot
): WatercolorDirtyRect {
  const { width, height } = surface;
  const rawRad = clamp(op.brushRadiusPx, 2, 160);
  const rad =
    op.brushProfile === 'rigger'
      ? Math.max(1.5, rawRad * 0.28)
      : op.brushProfile === 'flat-mop'
        ? rawRad * 1.35
        : rawRad;

  const isCapillaryTool =
    (op.tool === 'wash' && op.brushProfile !== 'dry-brush') || op.tool === 'water';
  const flowPad = isCapillaryTool ? 5 : 2;
  const pad = Math.ceil(rad) + flowPad;
  const dirty: WatercolorDirtyRect = {
    x0: clamp(Math.floor(Math.min(p0.x, p1.x) - pad), 0, width - 1),
    y0: clamp(Math.floor(Math.min(p0.y, p1.y) - pad), 0, height - 1),
    x1: clamp(Math.ceil(Math.max(p0.x, p1.x) + pad), 0, width - 1),
    y1: clamp(Math.ceil(Math.max(p0.y, p1.y) + pad), 0, height - 1),
  };

  if (cow) {
    captureWatercolorCowTilesForRect(surface, cow, dirty);
  }

  const dxSeg = p1.x - p0.x;
  const dySeg = p1.y - p0.y;
  const dist = Math.hypot(dxSeg, dySeg);
  const steps = Math.max(1, Math.ceil(dist / Math.max(1.5, rad * 0.3)));
  const { r: pr, g: pg, b: pb } = hexToRgb(params.paperHex);
  const strength = clamp(op.strength, 0.08, 1.0);
  const consSpec = getConsistencySpec(op.consistency);
  const cottonLiftMult = params.paperFiber === 'cotton-100' ? 1.0 : 0.48;
  const paletteMap = new Map(getAllPigmentsForParams(params).map((p) => [p.id, p]));
  const pigment = op.tool === 'wash' ? resolveBrushPigment(op, paletteMap) : null;

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 1 : s / steps;
    const cx = p0.x + dxSeg * t;
    const cy = p0.y + dySeg * t;
    const bx0 = clamp(Math.floor(cx - rad - 1), 0, width - 1);
    const by0 = clamp(Math.floor(cy - rad - 1), 0, height - 1);
    const bx1 = clamp(Math.ceil(cx + rad + 1), 0, width - 1);
    const by1 = clamp(Math.ceil(cy + rad + 1), 0, height - 1);
    const invRad = 1 / Math.max(1, rad);

    for (let y = by0; y <= by1; y++) {
      const row = y * width;
      const dy = y - cy;
      for (let x = bx0; x <= bx1; x++) {
        const dx = x - cx;
        const rNorm = Math.hypot(dx, dy) * invRad;
        if (rNorm >= 1) continue;

        const falloff = (1 - rNorm * rNorm) * (1 - rNorm * rNorm);
        const p = row + x;
        const ph = surface.paperHeight[p];
        const j = p * 3;

        if (op.tool === 'mask') {
          const target = op.maskAdd !== false ? 1 : 0;
          const alpha = clamp(falloff * strength * 1.4, 0, 1);
          surface.maskingMap[p] = surface.maskingMap[p] * (1 - alpha) + target * alpha;
          continue;
        }

        if (op.tool === 'scrape') {
          // Blade scrape lifts sharp highlight line right back to bare cotton paper
          const cut = clamp(falloff * strength * 1.15, 0, 1);
          surface.washDensity[p] *= 1 - cut;
          surface.backrunMap[p] *= 1 - cut;
          surface.pigmentRgb[j] = Math.round(surface.pigmentRgb[j] * (1 - cut) + pr * cut);
          surface.pigmentRgb[j + 1] = Math.round(surface.pigmentRgb[j + 1] * (1 - cut) + pg * cut);
          surface.pigmentRgb[j + 2] = Math.round(surface.pigmentRgb[j + 2] * (1 - cut) + pb * cut);
          continue;
        }

        if (surface.maskingMap[p] > 0.85) continue;

        if (op.tool === 'wash' && pigment) {
          // Dry-brush profile catches only raised paper peaks
          let toothGate = 1.0;
          if (op.brushProfile === 'dry-brush') {
            toothGate = ph > 0.46 ? clamp((ph - 0.46) * 2.5, 0, 1) : 0;
            if (toothGate <= 0.02) continue;
          }

          const valleyMod = 1 + (0.5 - ph) * pigment.granulation * clamp(params.granulationBoost, 0.2, 1.8) * 0.7;
          const alpha = clamp(
            falloff * strength * consSpec.opticalDensity * 0.36 * valleyMod * toothGate * (1 - surface.maskingMap[p]),
            0,
            0.78
          );
          if (alpha <= 0.004) continue;

          const [nr, ng, nb] = glazeRgbOverSurfaceFast(
            surface.pigmentRgb[j],
            surface.pigmentRgb[j + 1],
            surface.pigmentRgb[j + 2],
            pigment.r,
            pigment.g,
            pigment.b,
            alpha,
            pigment.opacityFactor
          );
          surface.pigmentRgb[j] = nr;
          surface.pigmentRgb[j + 1] = ng;
          surface.pigmentRgb[j + 2] = nb;
          surface.washDensity[p] = clamp(surface.washDensity[p] + alpha * 0.72, 0, 1.8);
          surface.stainMap[p] = clamp(Math.max(surface.stainMap[p], pigment.staining * alpha * 1.4), 0, 1);
          surface.granulationMap[p] = clamp(
            Math.max(surface.granulationMap[p], pigment.granulation * Math.max(0, 0.65 - ph) * alpha * 1.8),
            0,
            1
          );
          surface.waterMap[p] = clamp(Math.max(surface.waterMap[p], falloff * (consSpec.waterPct / 100)), 0, 1);
          if (rNorm > 0.72 && op.brushProfile !== 'dry-brush') {
            surface.backrunMap[p] = Math.max(surface.backrunMap[p], clamp((1 - rNorm) * 1.6 * alpha, 0, 0.65));
          }
          if (s === 0 && falloff > 0.45) {
            surface.glazeCountMap[p] = Math.min(8, surface.glazeCountMap[p] + 1);
          }
        } else if (op.tool === 'water') {
          // Clean damp/wet brush: softens edges inside center and pushes pigment into subtle outer bloom ring
          const wAmt = clamp(falloff * strength * 0.42, 0, 0.55);
          if (x > 0 && x + 1 < width && y > 0 && y + 1 < height) {
            const pL = (p - 1) * 3;
            const pR = (p + 1) * 3;
            const pU = (p - width) * 3;
            const pD = (p + width) * 3;
            const avgR = (surface.pigmentRgb[pL] + surface.pigmentRgb[pR] + surface.pigmentRgb[pU] + surface.pigmentRgb[pD]) * 0.25;
            const avgG = (surface.pigmentRgb[pL + 1] + surface.pigmentRgb[pR + 1] + surface.pigmentRgb[pU + 1] + surface.pigmentRgb[pD + 1]) * 0.25;
            const avgB = (surface.pigmentRgb[pL + 2] + surface.pigmentRgb[pR + 2] + surface.pigmentRgb[pU + 2] + surface.pigmentRgb[pD + 2]) * 0.25;
            surface.pigmentRgb[j] = Math.round(surface.pigmentRgb[j] * (1 - wAmt) + avgR * wAmt);
            surface.pigmentRgb[j + 1] = Math.round(surface.pigmentRgb[j + 1] * (1 - wAmt) + avgG * wAmt);
            surface.pigmentRgb[j + 2] = Math.round(surface.pigmentRgb[j + 2] * (1 - wAmt) + avgB * wAmt);
          }
          // Push pigment outward slightly in center and form soft cauliflower bloom edge near perimeter
          if (rNorm < 0.65) {
            surface.washDensity[p] *= 1 - wAmt * 0.25 * (1 - surface.stainMap[p] * 0.65);
          } else {
            surface.backrunMap[p] = clamp(surface.backrunMap[p] + (1 - rNorm) * strength * 0.55, 0, 0.92);
          }
          surface.waterMap[p] = clamp(Math.max(surface.waterMap[p], falloff * strength), 0, 1);
        } else if (op.tool === 'lift') {
          // Thirsty / scrubbing brush lifts pigment back toward paper white,
          // physically resisted by pigment staining (PB15:3 stays locked; PB29 lifts cleanly) and cellulose fiber!
          const stainResistance = clamp(surface.stainMap[p], 0, 0.96);
          const liftAbility = (1 - stainResistance * 0.85) * cottonLiftMult;
          const liftFrac = clamp(falloff * strength * 0.45 * liftAbility, 0, 0.72);
          if (liftFrac > 0.002) {
            surface.washDensity[p] = Math.max(0, surface.washDensity[p] * (1 - liftFrac));
            surface.backrunMap[p] *= 1 - liftFrac * 0.8;
            surface.pigmentRgb[j] = Math.round(surface.pigmentRgb[j] * (1 - liftFrac * 0.6) + pr * (liftFrac * 0.6));
            surface.pigmentRgb[j + 1] = Math.round(surface.pigmentRgb[j + 1] * (1 - liftFrac * 0.6) + pg * (liftFrac * 0.6));
            surface.pigmentRgb[j + 2] = Math.round(surface.pigmentRgb[j + 2] * (1 - liftFrac * 0.6) + pb * (liftFrac * 0.6));
          }
        }
      }
    }
  }

  // Physical capillary advection on wet Wash / Water strokes so pigment bleeds into valleys & blooms
  if (isCapillaryTool) {
    const wetIters = op.tool === 'water' ? 5 : op.consistency === 'tea' || op.consistency === 'coffee' ? 4 : 2;
    applyLocalWatercolorCapillaryFlow(
      surface,
      dirty,
      clamp(params.waterLoad * (consSpec.waterPct / 100) + (op.tool === 'water' ? 0.35 : 0.15), 0.15, 1),
      params.boardTiltDeg,
      params.granulationBoost,
      wetIters
    );
  }

  compositeWatercolorRect(surface, params.paperHex, params.dryingShift, dirty, params.vibrancy ?? 1.18);
  return dirty;
}

/** Deterministically replay a list of manual touch-up ops over a fresh base result (used on param re-synthesis). */
export function replayWatercolorTouchUpOps(
  baseResult: WatercolorResult,
  ops: ReadonlyArray<WatercolorTouchUpOp>,
  params: WatercolorParams
): { surface: WatercolorWorkingSurface; history: WatercolorTouchUpHistoryEntry[] } {
  const surface = cloneWatercolorWorkingSurface(baseResult);
  const history: WatercolorTouchUpHistoryEntry[] = [];

  for (const op of ops) {
    if (op.points.length === 0) continue;
    const cow = createWatercolorCowSnapshot(surface.width, surface.height);
    let opDirty: WatercolorDirtyRect | null = null;
    if (op.points.length === 1) {
      opDirty = applyWatercolorTouchSegment(surface, op.points[0], op.points[0], op, params, cow);
    } else {
      for (let i = 1; i < op.points.length; i++) {
        const d = applyWatercolorTouchSegment(surface, op.points[i - 1], op.points[i], op, params, cow);
        opDirty = unionWatercolorDirtyRects(opDirty, d);
      }
    }
    if (opDirty) {
      const before = buildWatercolorPatchFromCow(cow, opDirty);
      const after = captureWatercolorAfterPatch(surface, before);
      history.push({
        op,
        before,
        after,
        byteLength: before.byteLength + after.byteLength,
      });
    }
  }

  return { surface, history: trimWatercolorHistoryStack(history) };
}
