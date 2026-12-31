/**
 * Interactive Manual Touch-Up Simulator & Dirty-Rect Undo Engine
 *
 * Pure TypeScript module (zero DOM dependencies) allowing users to hand-paint
 * with any Caran d'Ache Neocolor II stick, directionally smudge dry pigment,
 * or dissolve & pool pigment selectively with a Wet Brush — backed by compact
 * dirty-rectangle buffer deltas for instant (< 1 ms) undo/redo and deterministic
 * op replay when base parameters re-synthesize.
 */
import { NEOCOLOR_II_BY_CODE } from './neocolorCatalog';
import {
  applyWetBrushSimulation,
  resolveStickCatalogEntry,
  tunePigmentRgb,
  type PastelChalkParams,
  type PastelChalkResult,
} from './pastelChalk';
import {
  computePastelScatteringScale,
  mixRgbSubtractiveFast,
  mixRgbWithPrecomputedStickK8,
  precomputeStickK8,
  type PrecomputedStickK8,
} from './pastelMixing';

export type PastelTouchUpTool = 'paint' | 'smudge' | 'wet';

export interface TouchUpPoint {
  x: number;
  y: number;
  pressure?: number;
}

export interface PastelTouchUpOp {
  id: string;
  tool: PastelTouchUpTool;
  /** Neocolor II 3-digit stick code when `tool === 'paint'`. */
  stickCode?: string;
  /** Optional second stick code for painting with a simulated 2-stick Kubelka-Munk mix. */
  mixStickCode?: string;
  /** Optional proportion of `mixStickCode` in (0..1) when painting a 2-stick mix. */
  mixRatio?: number;
  brushRadiusPx: number;
  /** Pressure / blend strength in [0.1..1.0]. */
  strength: number;
  /** Water load in [0.1..1.0] when `tool === 'wet'`. */
  waterLoad: number;
  points: TouchUpPoint[];
}

export interface PastelWorkingSurface {
  width: number;
  height: number;
  paperHeight: Float32Array;
  dryPigmentRgb: Uint8ClampedArray;
  dryDeposit: Float32Array;
  toothLoad: Float32Array;
  toothCapacity: number;
  wetPigmentRgb: Uint8ClampedArray;
  wetDeposit: Float32Array;
  waterMap: Float32Array;
  wetEdgeRing: Float32Array;
  impastoHeight: Float32Array;
  pigmentRgb: Uint8ClampedArray;
  depositMap: Float32Array;
}

export interface DirtyRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SurfacePatchSlice {
  x0: number;
  y0: number;
  w: number;
  h: number;
  dryPigmentRgb: Uint8ClampedArray;
  dryDeposit: Float32Array;
  toothLoad: Float32Array;
  wetPigmentRgb: Uint8ClampedArray;
  wetDeposit: Float32Array;
  waterMap: Float32Array;
  wetEdgeRing: Float32Array;
  impastoHeight: Float32Array;
}

export interface TouchUpHistoryEntry {
  op: PastelTouchUpOp;
  before: SurfacePatchSlice;
  after: SurfacePatchSlice;
}

export const COW_TILE_SIZE = 64;

/**
 * Tile-based Copy-on-Write surface snapshot used during live manual touch-up drags.
 * Captures untouched 64×64 tiles on demand (~120 KB each) instead of cloning the entire
 * multi-hundred-megabyte working surface on every `pointerDown`.
 */
export interface TiledCowSurfaceSnapshot {
  width: number;
  height: number;
  tilesX: number;
  tiles: Map<number, SurfacePatchSlice>;
}

export function createTiledCowSnapshot(width: number, height: number): TiledCowSurfaceSnapshot {
  return {
    width,
    height,
    tilesX: Math.max(1, Math.ceil(width / COW_TILE_SIZE)),
    tiles: new Map(),
  };
}

/** Snapshot any 64×64 tiles overlapping `rect` that have not yet been captured during this stroke. */
export function captureCowTilesForRect(
  snapshot: TiledCowSurfaceSnapshot,
  surface: PastelWorkingSurface,
  rect: DirtyRect
): void {
  if (surface.width <= 0 || surface.height <= 0) return;
  const x0 = clamp(Math.floor(rect.x0), 0, surface.width - 1);
  const y0 = clamp(Math.floor(rect.y0), 0, surface.height - 1);
  const x1 = clamp(Math.ceil(rect.x1), x0, surface.width - 1);
  const y1 = clamp(Math.ceil(rect.y1), y0, surface.height - 1);

  const tx0 = Math.floor(x0 / COW_TILE_SIZE);
  const ty0 = Math.floor(y0 / COW_TILE_SIZE);
  const tx1 = Math.floor(x1 / COW_TILE_SIZE);
  const ty1 = Math.floor(y1 / COW_TILE_SIZE);

  for (let ty = ty0; ty <= ty1; ty++) {
    const py0 = ty * COW_TILE_SIZE;
    const py1 = Math.min(surface.height - 1, py0 + COW_TILE_SIZE - 1);
    const tileRow = ty * snapshot.tilesX;
    for (let tx = tx0; tx <= tx1; tx++) {
      const key = tileRow + tx;
      if (snapshot.tiles.has(key)) continue;
      const px0 = tx * COW_TILE_SIZE;
      const px1 = Math.min(surface.width - 1, px0 + COW_TILE_SIZE - 1);
      snapshot.tiles.set(
        key,
        captureSurfacePatch(surface, { x0: px0, y0: py0, x1: px1, y1: py1 })
      );
    }
  }
}

/**
 * Assemble an exact pre-stroke `SurfacePatchSlice` over `rect` from captured COW tiles,
 * reading any untouched sub-pixels straight from `currentSurface`.
 */
export function buildBeforePatchFromCow(
  snapshot: TiledCowSurfaceSnapshot,
  currentSurface: PastelWorkingSurface,
  rect: DirtyRect
): SurfacePatchSlice {
  const patch = captureSurfacePatch(currentSurface, rect);
  const rx0 = patch.x0;
  const ry0 = patch.y0;
  const rx1 = rx0 + patch.w - 1;
  const ry1 = ry0 + patch.h - 1;

  const tx0 = Math.floor(rx0 / COW_TILE_SIZE);
  const ty0 = Math.floor(ry0 / COW_TILE_SIZE);
  const tx1 = Math.floor(rx1 / COW_TILE_SIZE);
  const ty1 = Math.floor(ry1 / COW_TILE_SIZE);

  for (let ty = ty0; ty <= ty1; ty++) {
    const tileRow = ty * snapshot.tilesX;
    for (let tx = tx0; tx <= tx1; tx++) {
      const tile = snapshot.tiles.get(tileRow + tx);
      if (!tile) continue;

      const ox0 = Math.max(rx0, tile.x0);
      const oy0 = Math.max(ry0, tile.y0);
      const ox1 = Math.min(rx1, tile.x0 + tile.w - 1);
      const oy1 = Math.min(ry1, tile.y0 + tile.h - 1);
      const copyW = ox1 - ox0 + 1;
      if (copyW <= 0 || oy1 < oy0) continue;

      for (let gy = oy0; gy <= oy1; gy++) {
        const srcStart = (gy - tile.y0) * tile.w + (ox0 - tile.x0);
        const dstStart = (gy - ry0) * patch.w + (ox0 - rx0);
        patch.dryDeposit.set(tile.dryDeposit.subarray(srcStart, srcStart + copyW), dstStart);
        patch.toothLoad.set(tile.toothLoad.subarray(srcStart, srcStart + copyW), dstStart);
        patch.wetDeposit.set(tile.wetDeposit.subarray(srcStart, srcStart + copyW), dstStart);
        patch.waterMap.set(tile.waterMap.subarray(srcStart, srcStart + copyW), dstStart);
        patch.wetEdgeRing.set(tile.wetEdgeRing.subarray(srcStart, srcStart + copyW), dstStart);
        patch.impastoHeight.set(tile.impastoHeight.subarray(srcStart, srcStart + copyW), dstStart);
        patch.dryPigmentRgb.set(
          tile.dryPigmentRgb.subarray(srcStart * 3, (srcStart + copyW) * 3),
          dstStart * 3
        );
        patch.wetPigmentRgb.set(
          tile.wetPigmentRgb.subarray(srcStart * 3, (srcStart + copyW) * 3),
          dstStart * 3
        );
      }
    }
  }

  return patch;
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

/** Clone a mutable working surface from a base procedural `PastelChalkResult`. */
export function cloneWorkingSurface(result: PastelChalkResult): PastelWorkingSurface {
  return {
    width: result.width,
    height: result.height,
    paperHeight: result.paperHeight, // read-only substrate heightmap
    dryPigmentRgb: new Uint8ClampedArray(result.dryPigmentRgb),
    dryDeposit: new Float32Array(result.dryDeposit),
    toothLoad: new Float32Array(result.toothLoad),
    toothCapacity: result.toothCapacity,
    wetPigmentRgb: new Uint8ClampedArray(result.wetPigmentRgb),
    wetDeposit: new Float32Array(result.wetDeposit),
    waterMap: new Float32Array(result.waterMap),
    wetEdgeRing: new Float32Array(result.wetEdgeRing),
    impastoHeight: new Float32Array(result.impastoHeight),
    pigmentRgb: new Uint8ClampedArray(result.pigmentRgb),
    depositMap: new Float32Array(result.depositMap),
  };
}

/** Create a shallow `PastelChalkResult` backed by the live mutable working surface buffers. */
export function surfaceToResultView(
  base: PastelChalkResult,
  surface: PastelWorkingSurface
): PastelChalkResult {
  return {
    ...base,
    compositedWith: undefined,
    dryPigmentRgb: surface.dryPigmentRgb,
    dryDeposit: surface.dryDeposit,
    toothLoad: surface.toothLoad,
    toothCapacity: surface.toothCapacity,
    wetPigmentRgb: surface.wetPigmentRgb,
    wetDeposit: surface.wetDeposit,
    waterMap: surface.waterMap,
    wetEdgeRing: surface.wetEdgeRing,
    impastoHeight: surface.impastoHeight,
    pigmentRgb: surface.pigmentRgb,
    depositMap: surface.depositMap,
  };
}

/** Capture a compact rectangular slice of all mutable pigment buffers for dirty-rect undo/redo. */
export function captureSurfacePatch(
  surface: PastelWorkingSurface,
  rect: DirtyRect
): SurfacePatchSlice {
  const x0 = clamp(Math.floor(rect.x0), 0, surface.width - 1);
  const y0 = clamp(Math.floor(rect.y0), 0, surface.height - 1);
  const x1 = clamp(Math.ceil(rect.x1), x0, surface.width - 1);
  const y1 = clamp(Math.ceil(rect.y1), y0, surface.height - 1);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const n = w * h;

  const dryPigmentRgb = new Uint8ClampedArray(n * 3);
  const dryDeposit = new Float32Array(n);
  const toothLoad = new Float32Array(n);
  const wetPigmentRgb = new Uint8ClampedArray(n * 3);
  const wetDeposit = new Float32Array(n);
  const waterMap = new Float32Array(n);
  const wetEdgeRing = new Float32Array(n);
  const impastoHeight = new Float32Array(n);

  for (let ly = 0; ly < h; ly++) {
    const gStart = (y0 + ly) * surface.width + x0;
    const lStart = ly * w;
    dryDeposit.set(surface.dryDeposit.subarray(gStart, gStart + w), lStart);
    toothLoad.set(surface.toothLoad.subarray(gStart, gStart + w), lStart);
    wetDeposit.set(surface.wetDeposit.subarray(gStart, gStart + w), lStart);
    waterMap.set(surface.waterMap.subarray(gStart, gStart + w), lStart);
    wetEdgeRing.set(surface.wetEdgeRing.subarray(gStart, gStart + w), lStart);
    impastoHeight.set(surface.impastoHeight.subarray(gStart, gStart + w), lStart);
    dryPigmentRgb.set(surface.dryPigmentRgb.subarray(gStart * 3, (gStart + w) * 3), lStart * 3);
    wetPigmentRgb.set(surface.wetPigmentRgb.subarray(gStart * 3, (gStart + w) * 3), lStart * 3);
  }

  return {
    x0,
    y0,
    w,
    h,
    dryPigmentRgb,
    dryDeposit,
    toothLoad,
    wetPigmentRgb,
    wetDeposit,
    waterMap,
    wetEdgeRing,
    impastoHeight,
  };
}

/** Restore a previously captured dirty-rect slice back into the working surface (instant undo/redo). */
export function restoreSurfacePatch(
  surface: PastelWorkingSurface,
  slice: SurfacePatchSlice
): DirtyRect {
  const { x0, y0, w, h } = slice;
  const { width } = surface;
  for (let ly = 0; ly < h; ly++) {
    const gStart = (y0 + ly) * width + x0;
    const lStart = ly * w;
    surface.dryDeposit.set(slice.dryDeposit.subarray(lStart, lStart + w), gStart);
    surface.toothLoad.set(slice.toothLoad.subarray(lStart, lStart + w), gStart);
    surface.wetDeposit.set(slice.wetDeposit.subarray(lStart, lStart + w), gStart);
    surface.waterMap.set(slice.waterMap.subarray(lStart, lStart + w), gStart);
    surface.wetEdgeRing.set(slice.wetEdgeRing.subarray(lStart, lStart + w), gStart);
    surface.impastoHeight.set(slice.impastoHeight.subarray(lStart, lStart + w), gStart);
    surface.dryPigmentRgb.set(slice.dryPigmentRgb.subarray(lStart * 3, (lStart + w) * 3), gStart * 3);
    surface.wetPigmentRgb.set(slice.wetPigmentRgb.subarray(lStart * 3, (lStart + w) * 3), gStart * 3);

    // Sync combined buffers strictly within the restored slice (avoids full-canvas scan on 4068px images)
    for (let lx = 0; lx < w; lx++) {
      const p = gStart + lx;
      const j = p * 3;
      const dDep = clamp(surface.dryDeposit[p], 0, 1);
      const wDep = clamp(surface.wetDeposit[p], 0, 1);
      surface.depositMap[p] = clamp(dDep + wDep * (1 - dDep), 0, 1);
      if (wDep <= 0.001) {
        surface.pigmentRgb[j] = surface.dryPigmentRgb[j];
        surface.pigmentRgb[j + 1] = surface.dryPigmentRgb[j + 1];
        surface.pigmentRgb[j + 2] = surface.dryPigmentRgb[j + 2];
      } else if (dDep <= 0.001) {
        surface.pigmentRgb[j] = surface.wetPigmentRgb[j];
        surface.pigmentRgb[j + 1] = surface.wetPigmentRgb[j + 1];
        surface.pigmentRgb[j + 2] = surface.wetPigmentRgb[j + 2];
      } else {
        const wVis = wDep * (1 - dDep);
        const invSum = 1 / Math.max(1e-5, dDep + wVis);
        surface.pigmentRgb[j] = clamp(
          Math.round((surface.dryPigmentRgb[j] * dDep + surface.wetPigmentRgb[j] * wVis) * invSum),
          0,
          255
        );
        surface.pigmentRgb[j + 1] = clamp(
          Math.round((surface.dryPigmentRgb[j + 1] * dDep + surface.wetPigmentRgb[j + 1] * wVis) * invSum),
          0,
          255
        );
        surface.pigmentRgb[j + 2] = clamp(
          Math.round((surface.dryPigmentRgb[j + 2] * dDep + surface.wetPigmentRgb[j + 2] * wVis) * invSum),
          0,
          255
        );
      }
    }
  }
  return { x0, y0, x1: x0 + w - 1, y1: y0 + h - 1 };
}

/** Compute the padded dirty bounding box for a touch-up stroke. */
export function computeOpDirtyRect(
  op: Pick<PastelTouchUpOp, 'tool' | 'brushRadiusPx' | 'waterLoad' | 'points'>,
  width: number,
  height: number
): DirtyRect | null {
  if (op.points.length === 0 || width <= 0 || height <= 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of op.points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const extraPad =
    op.tool === 'wet'
      ? Math.ceil(6 + op.waterLoad * 12)
      : op.tool === 'smudge'
        ? Math.ceil(op.brushRadiusPx * 0.5 + 4)
        : 3;
  const pad = Math.ceil(op.brushRadiusPx) + extraPad;
  return {
    x0: clamp(Math.floor(minX - pad), 0, width - 1),
    y0: clamp(Math.floor(minY - pad), 0, height - 1),
    x1: clamp(Math.ceil(maxX + pad), 0, width - 1),
    y1: clamp(Math.ceil(maxY + pad), 0, height - 1),
  };
}

export function unionDirtyRects(a: DirtyRect | null, b: DirtyRect | null): DirtyRect | null {
  if (!a) return b;
  if (!b) return a;
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

interface ResolvedPaintBrushSpec {
  r: number;
  g: number;
  b: number;
  tintStrength: number;
  scatterS: number;
  precomputedK8?: PrecomputedStickK8;
}

/** Resolve dry RGB color, tint strength, scattering S, and precomputed K8 for a manual paint stick (or 2-stick K-M mix). */
function resolvePaintStickSpec(
  stickCode: string | undefined,
  mixStickCode: string | undefined,
  mixRatio: number | undefined,
  params: PastelChalkParams
): ResolvedPaintBrushSpec {
  const def = (stickCode ? NEOCOLOR_II_BY_CODE.get(stickCode) : undefined) ?? NEOCOLOR_II_BY_CODE.get('140')!;
  const resolved = resolveStickCatalogEntry(def, params.calibratedPalette, 0);
  const [r1, g1, b1] = params.trueStickColor
    ? [resolved.r, resolved.g, resolved.b]
    : tunePigmentRgb(
        resolved.r,
        resolved.g,
        resolved.b,
        params.medium,
        params.vibrancy,
        params.chalkiness
      );
  const s1 = computePastelScatteringScale(resolved.opacityFactor, params.medium, false);
  const t1 = resolved.tintStrength;
  const useSubtractive = params.subtractiveMixing !== false;

  const rMix = clamp(mixRatio ?? 0, 0, 1);
  if (mixStickCode && mixStickCode !== def.code && rMix > 0.01) {
    const def2 = NEOCOLOR_II_BY_CODE.get(mixStickCode);
    if (def2) {
      const res2 = resolveStickCatalogEntry(def2, params.calibratedPalette, 0);
      const [r2, g2, b2] = params.trueStickColor
        ? [res2.r, res2.g, res2.b]
        : tunePigmentRgb(
            res2.r,
            res2.g,
            res2.b,
            params.medium,
            params.vibrancy,
            params.chalkiness
          );
      const s2 = computePastelScatteringScale(res2.opacityFactor, params.medium, false);
      const t2 = res2.tintStrength;
      const [mr, mg, mb] = useSubtractive
        ? mixRgbSubtractiveFast(r1, g1, b1, r2, g2, b2, rMix, t1, t2, s1, s2)
        : [
            clamp(Math.round(r1 * (1 - rMix) + r2 * rMix), 0, 255),
            clamp(Math.round(g1 * (1 - rMix) + g2 * rMix), 0, 255),
            clamp(Math.round(b1 * (1 - rMix) + b2 * rMix), 0, 255),
          ];
      return {
        r: mr,
        g: mg,
        b: mb,
        tintStrength: t1 * (1 - rMix) + t2 * rMix,
        scatterS: s1 * (1 - rMix) + s2 * rMix,
        precomputedK8: useSubtractive ? precomputeStickK8(mr, mg, mb) : undefined,
      };
    }
  }

  return {
    r: r1,
    g: g1,
    b: b1,
    tintStrength: t1,
    scatterS: s1,
    precomputedK8: useSubtractive ? precomputeStickK8(r1, g1, b1) : undefined,
  };
}

function applyPaintDab(
  surface: PastelWorkingSurface,
  cx: number,
  cy: number,
  dirX: number,
  dirY: number,
  radius: number,
  brush: ResolvedPaintBrushSpec,
  strength: number,
  params: PastelChalkParams
): void {
  const { r: pr, g: pg, b: pb, tintStrength: brushTint, scatterS: brushS } = brush;
  const { width, height, paperHeight, dryPigmentRgb, dryDeposit, impastoHeight } = surface;
  const r = Math.max(1.2, radius);
  const x0 = clamp(Math.floor(cx - r - 1), 0, width - 1);
  const x1 = clamp(Math.ceil(cx + r + 1), 0, width - 1);
  const y0 = clamp(Math.floor(cy - r - 1), 0, height - 1);
  const y1 = clamp(Math.ceil(cy + r + 1), 0, height - 1);

  const useSubtractive = params.subtractiveMixing !== false;
  const baseS = computePastelScatteringScale(0.78, params.medium, false);
  const toothStrength = clamp(params.toothStrength, 0, 1);
  const isOil = params.medium === 'oil-pastel';
  const isNeocolor = params.medium === 'neocolor-ii';
  const dryCutoff = isOil
    ? (1 - strength * 0.78) * toothStrength * 0.54
    : isNeocolor
      ? (1 - strength * 0.75) * toothStrength * 0.68
      : (1 - strength * 0.72) * toothStrength * 0.84;
  const valleyCut = isOil
    ? toothStrength * (0.54 - 0.34 * strength)
    : isNeocolor
      ? toothStrength * (0.64 - 0.38 * strength)
      : toothStrength * (0.76 - 0.42 * strength);
  const packFactor = isOil ? 0.35 : isNeocolor ? 0.27 : 0.18;

  const perpX = -dirY;
  const perpY = dirX;
  const invR = 1 / r;

  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dist = Math.hypot(dx, dy) * invR;
      if (dist >= 1.0) continue;

      const falloff = smoothstep(1.0, isOil ? 0.62 : 0.42, dist);
      const v = (dx * perpX + dy * perpY) * invR;
      const striation = 0.6 + 0.4 * Math.sin(v * 8.5 + (cx + cy) * 0.15);

      const p = row + x;
      const ph = paperHeight[p];
      const toothCatch = smoothstep(dryCutoff - 0.14, dryCutoff + 0.22, ph * 0.84 + striation * 0.16);
      const cov = clamp(
        falloff * (1 - toothStrength * (1 - toothCatch)) * (0.5 + 0.5 * strength) * (0.75 + 0.25 * striation),
        0,
        0.92
      );
      if (cov <= 0.015) continue;

      const accept = toothStrength <= 0.001 ? 1.0 : smoothstep(valleyCut - 0.14, valleyCut + 0.24, ph);
      const cap =
        toothStrength <= 0.001
          ? 1.0
          : clamp(1 - toothStrength * (1 - packFactor * strength * strength) * (1 - accept), 0, 1);

      const prevDep = dryDeposit[p];
      const j = p * 3;
      if (prevDep < 0.02) {
        dryPigmentRgb[j] = clamp(Math.round(pr), 0, 255);
        dryPigmentRgb[j + 1] = clamp(Math.round(pg), 0, 255);
        dryPigmentRgb[j + 2] = clamp(Math.round(pb), 0, 255);
      } else if (useSubtractive) {
        const [mr, mg, mb] = brush.precomputedK8
          ? mixRgbWithPrecomputedStickK8(
              dryPigmentRgb[j],
              dryPigmentRgb[j + 1],
              dryPigmentRgb[j + 2],
              brush.precomputedK8,
              cov,
              1.0,
              brushTint
            )
          : mixRgbSubtractiveFast(
              dryPigmentRgb[j],
              dryPigmentRgb[j + 1],
              dryPigmentRgb[j + 2],
              pr,
              pg,
              pb,
              cov,
              1.0,
              brushTint,
              baseS,
              brushS
            );
        dryPigmentRgb[j] = mr;
        dryPigmentRgb[j + 1] = mg;
        dryPigmentRgb[j + 2] = mb;
      } else {
        const invB = 1 - cov;
        dryPigmentRgb[j] = clamp(Math.round(dryPigmentRgb[j] * invB + pr * cov), 0, 255);
        dryPigmentRgb[j + 1] = clamp(Math.round(dryPigmentRgb[j + 1] * invB + pg * cov), 0, 255);
        dryPigmentRgb[j + 2] = clamp(Math.round(dryPigmentRgb[j + 2] * invB + pb * cov), 0, 255);
      }

      dryDeposit[p] = Math.min(Math.max(prevDep, cap), prevDep + Math.max(0, cap - prevDep) * cov * 0.78);
      const localCap = Math.max(1.5, surface.toothCapacity || 5) * (0.88 + 0.24 * (1 - ph));
      surface.toothLoad[p] = Math.min(
        localCap * 1.55,
        surface.toothLoad[p] + cov * (0.35 + 0.35 * strength) * 0.32
      );
      const ridgeGain = isOil ? 0.55 : isNeocolor ? 0.32 : 0.18;
      impastoHeight[p] = Math.min(isOil ? 1.6 : 1.1, impastoHeight[p] * 0.86 + cov * ridgeGain * cap);
    }
  }
}

function applySmudgeDab(
  surface: PastelWorkingSurface,
  cx: number,
  cy: number,
  dirX: number,
  dirY: number,
  radius: number,
  strength: number,
  params: PastelChalkParams
): void {
  const { width, height, dryPigmentRgb, dryDeposit, impastoHeight } = surface;
  const r = Math.max(2, radius);
  const x0 = clamp(Math.floor(cx - r), 0, width - 1);
  const x1 = clamp(Math.ceil(cx + r), 0, width - 1);
  const y0 = clamp(Math.floor(cy - r), 0, height - 1);
  const y1 = clamp(Math.ceil(cy + r), 0, height - 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;

  // Snapshot local dry RGB & deposit so smudge reads clean source before writing
  const snapRgb = new Uint8ClampedArray(bw * bh * 3);
  const snapDep = new Float32Array(bw * bh);
  for (let ly = 0; ly < bh; ly++) {
    const gStart = (y0 + ly) * width + x0;
    const lStart = ly * bw;
    snapDep.set(dryDeposit.subarray(gStart, gStart + bw), lStart);
    snapRgb.set(dryPigmentRgb.subarray(gStart * 3, (gStart + bw) * 3), lStart * 3);
  }

  const useSubtractive = params.subtractiveMixing !== false;
  const smudgeS = computePastelScatteringScale(0.78, params.medium, false);
  const invR = 1 / r;
  const pullDist = clamp(1.5 + strength * r * 0.42, 1.5, 10);

  for (let ly = 0; ly < bh; ly++) {
    const y = y0 + ly;
    const dy = y - cy;
    for (let lx = 0; lx < bw; lx++) {
      const x = x0 + lx;
      const dx = x - cx;
      const dist = Math.hypot(dx, dy) * invR;
      if (dist >= 1.0) continue;

      const falloff = smoothstep(1.0, 0.15, dist) * clamp(strength, 0.1, 1) * 0.65;
      const sx = clamp(Math.round(x - dirX * pullDist), 0, width - 1);
      const sy = clamp(Math.round(y - dirY * pullDist), 0, height - 1);
      const sp = sy * width + sx;
      const gp = y * width + x;

      // Read source pixel (prefer snapshot when inside local box)
      let sr: number;
      let sg: number;
      let sb: number;
      let sDep: number;
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) {
        const lp = (sy - y0) * bw + (sx - x0);
        sDep = snapDep[lp];
        sr = snapRgb[lp * 3];
        sg = snapRgb[lp * 3 + 1];
        sb = snapRgb[lp * 3 + 2];
      } else {
        sDep = dryDeposit[sp];
        sr = dryPigmentRgb[sp * 3];
        sg = dryPigmentRgb[sp * 3 + 1];
        sb = dryPigmentRgb[sp * 3 + 2];
      }

      if (sDep <= 0.02) continue;

      const curDep = dryDeposit[gp];
      const gj = gp * 3;
      const blend = curDep < 0.02 ? falloff * sDep : falloff;
      if (useSubtractive && curDep >= 0.02) {
        const [mr, mg, mb] = mixRgbSubtractiveFast(
          dryPigmentRgb[gj],
          dryPigmentRgb[gj + 1],
          dryPigmentRgb[gj + 2],
          sr,
          sg,
          sb,
          blend,
          1.0,
          1.0,
          smudgeS,
          smudgeS
        );
        dryPigmentRgb[gj] = mr;
        dryPigmentRgb[gj + 1] = mg;
        dryPigmentRgb[gj + 2] = mb;
      } else {
        const invB = 1 - blend;
        dryPigmentRgb[gj] = clamp(Math.round(dryPigmentRgb[gj] * invB + sr * blend), 0, 255);
        dryPigmentRgb[gj + 1] = clamp(Math.round(dryPigmentRgb[gj + 1] * invB + sg * blend), 0, 255);
        dryPigmentRgb[gj + 2] = clamp(Math.round(dryPigmentRgb[gj + 2] * invB + sb * blend), 0, 255);
      }
      dryDeposit[gp] = clamp(curDep * (1 - falloff * 0.35) + sDep * (falloff * 0.35), 0, 1);
      impastoHeight[gp] *= 1 - falloff * 0.32;
    }
  }
}

/**
 * Apply a single segment (or point) of a manual touch-up tool directly onto `surface`.
 * Returns the dirty bounding box modified by this call.
 */
export function applyTouchUpSegment(
  surface: PastelWorkingSurface,
  from: TouchUpPoint,
  to: TouchUpPoint,
  tool: PastelTouchUpTool,
  opts: {
    stickCode?: string;
    mixStickCode?: string;
    mixRatio?: number;
    brushRadiusPx: number;
    strength: number;
    waterLoad: number;
  },
  params: PastelChalkParams
): DirtyRect {
  const { width, height } = surface;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  const dirX = dist > 1e-4 ? dx / dist : 1;
  const dirY = dist > 1e-4 ? dy / dist : 0;
  const radius = clamp(opts.brushRadiusPx, 2, 80);
  const step = Math.max(1.5, radius * 0.35);
  const steps = Math.max(1, Math.ceil(dist / step));

  const rect = computeOpDirtyRect(
    {
      tool,
      brushRadiusPx: radius,
      waterLoad: opts.waterLoad,
      points: [from, to],
    },
    width,
    height
  )!;

  if (tool === 'paint') {
    const brush = resolvePaintStickSpec(opts.stickCode, opts.mixStickCode, opts.mixRatio, params);
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 1 : s / steps;
      const x = from.x + dx * t;
      const y = from.y + dy * t;
      const pWeight = (from.pressure ?? 1) * (1 - t) + (to.pressure ?? 1) * t;
      applyPaintDab(
        surface,
        x,
        y,
        dirX,
        dirY,
        radius,
        brush,
        clamp(opts.strength * pWeight, 0.15, 1),
        params
      );
    }
  } else if (tool === 'smudge') {
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 1 : s / steps;
      applySmudgeDab(surface, from.x + dx * t, from.y + dy * t, dirX, dirY, radius, opts.strength, params);
    }
  } else {
    // Wet Brush: deposit water into `waterMap` along the brush stroke using a rect-local impulse buffer
    const bw = rect.x1 - rect.x0 + 1;
    const bh = rect.y1 - rect.y0 + 1;
    const impulseLocal = new Float32Array(bw * bh);
    const load = clamp(opts.waterLoad, 0.1, 1.0);
    const strength = clamp(opts.strength, 0.15, 1.0);
    const invR = 1 / radius;

    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 1 : s / steps;
      const cx = from.x + dx * t;
      const cy = from.y + dy * t;
      const x0 = clamp(Math.floor(cx - radius), rect.x0, rect.x1);
      const x1 = clamp(Math.ceil(cx + radius), rect.x0, rect.x1);
      const y0 = clamp(Math.floor(cy - radius), rect.y0, rect.y1);
      const y1 = clamp(Math.ceil(cy + radius), rect.y0, rect.y1);
      for (let y = y0; y <= y1; y++) {
        const wy = y - cy;
        const row = y * width;
        const lRow = (y - rect.y0) * bw;
        for (let x = x0; x <= x1; x++) {
          const wx = x - cx;
          const d = Math.hypot(wx, wy) * invR;
          if (d >= 1.0) continue;
          const fall = smoothstep(1.0, 0.2, d) * strength * (0.45 + 0.55 * load);
          const lp = lRow + (x - rect.x0);
          if (fall > impulseLocal[lp]) impulseLocal[lp] = fall;
          const p = row + x;
          if (fall > surface.waterMap[p]) surface.waterMap[p] = clamp(Math.max(surface.waterMap[p], fall), 0, 1);
        }
      }
    }

    const preWetDry = new Float32Array(bw * bh);
    for (let ly = 0; ly < bh; ly++) {
      const gStart = (rect.y0 + ly) * width + rect.x0;
      preWetDry.set(surface.dryDeposit.subarray(gStart, gStart + bw), ly * bw);
    }

    applyWetBrushSimulation({
      width,
      height,
      paperHeight: surface.paperHeight,
      dryPigmentRgb: surface.dryPigmentRgb,
      dryDeposit: surface.dryDeposit,
      wetPigmentRgb: surface.wetPigmentRgb,
      wetDeposit: surface.wetDeposit,
      waterMap: surface.waterMap,
      wetEdgeRing: surface.wetEdgeRing,
      impastoHeight: surface.impastoHeight,
      medium: params.medium,
      waterLoad: load,
      bounds: rect,
      impulseLocal,
      subtractiveMixing: params.subtractiveMixing !== false,
    });

    for (let ly = 0; ly < bh; ly++) {
      const gRow = (rect.y0 + ly) * width;
      const lRow = ly * bw;
      for (let lx = 0; lx < bw; lx++) {
        const before = preWetDry[lRow + lx];
        if (before <= 0.01) continue;
        const gp = gRow + rect.x0 + lx;
        const dissolvedFrac = clamp((before - surface.dryDeposit[gp]) / before, 0, 1);
        if (dissolvedFrac > 0.01) {
          surface.toothLoad[gp] = Math.max(0, surface.toothLoad[gp] * (1 - dissolvedFrac * 0.42));
        }
      }
    }
  }

  // Sync combined buffers inside dirty rect
  for (let y = rect.y0; y <= rect.y1; y++) {
    const row = y * width;
    for (let x = rect.x0; x <= rect.x1; x++) {
      const p = row + x;
      const j = p * 3;
      const dDep = clamp(surface.dryDeposit[p], 0, 1);
      const wDep = clamp(surface.wetDeposit[p], 0, 1);
      surface.depositMap[p] = clamp(dDep + wDep * (1 - dDep), 0, 1);
      if (wDep <= 0.001) {
        surface.pigmentRgb[j] = surface.dryPigmentRgb[j];
        surface.pigmentRgb[j + 1] = surface.dryPigmentRgb[j + 1];
        surface.pigmentRgb[j + 2] = surface.dryPigmentRgb[j + 2];
      } else if (dDep <= 0.001) {
        surface.pigmentRgb[j] = surface.wetPigmentRgb[j];
        surface.pigmentRgb[j + 1] = surface.wetPigmentRgb[j + 1];
        surface.pigmentRgb[j + 2] = surface.wetPigmentRgb[j + 2];
      } else {
        const wVis = wDep * (1 - dDep);
        const invSum = 1 / Math.max(1e-5, dDep + wVis);
        surface.pigmentRgb[j] = clamp(
          Math.round((surface.dryPigmentRgb[j] * dDep + surface.wetPigmentRgb[j] * wVis) * invSum),
          0,
          255
        );
        surface.pigmentRgb[j + 1] = clamp(
          Math.round((surface.dryPigmentRgb[j + 1] * dDep + surface.wetPigmentRgb[j + 1] * wVis) * invSum),
          0,
          255
        );
        surface.pigmentRgb[j + 2] = clamp(
          Math.round((surface.dryPigmentRgb[j + 2] * dDep + surface.wetPigmentRgb[j + 2] * wVis) * invSum),
          0,
          255
        );
      }
    }
  }

  return rect;
}

/**
 * Deterministically execute a complete `PastelTouchUpOp` onto `surface` and return its
 * compact dirty-rect before/after undo entry.
 */
export function applyTouchUpOpWithDelta(
  surface: PastelWorkingSurface,
  op: PastelTouchUpOp,
  params: PastelChalkParams
): TouchUpHistoryEntry | null {
  const rect = computeOpDirtyRect(op, surface.width, surface.height);
  if (!rect || op.points.length === 0) return null;
  const before = captureSurfacePatch(surface, rect);

  if (op.points.length === 1) {
    applyTouchUpSegment(surface, op.points[0], op.points[0], op.tool, op, params);
  } else {
    for (let i = 1; i < op.points.length; i++) {
      applyTouchUpSegment(surface, op.points[i - 1], op.points[i], op.tool, op, params);
    }
  }

  const after = captureSurfacePatch(surface, rect);
  return { op, before, after };
}

/** Replay an ordered array of touch-up ops cleanly on top of a freshly synthesized base surface. */
export function replayTouchUpOps(
  baseResult: PastelChalkResult,
  ops: ReadonlyArray<PastelTouchUpOp>,
  params: PastelChalkParams
): { surface: PastelWorkingSurface; history: TouchUpHistoryEntry[] } {
  const surface = cloneWorkingSurface(baseResult);
  const history: TouchUpHistoryEntry[] = [];
  for (const op of ops) {
    const entry = applyTouchUpOpWithDelta(surface, op, params);
    if (entry) history.push(entry);
  }
  return { surface, history };
}
