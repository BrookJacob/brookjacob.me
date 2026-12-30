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
  syncCombinedPigmentBuffers,
  tunePigmentRgb,
  type PastelChalkParams,
  type PastelChalkResult,
} from './pastelChalk';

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
    dryPigmentRgb: surface.dryPigmentRgb,
    dryDeposit: surface.dryDeposit,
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
  const wetPigmentRgb = new Uint8ClampedArray(n * 3);
  const wetDeposit = new Float32Array(n);
  const waterMap = new Float32Array(n);
  const wetEdgeRing = new Float32Array(n);
  const impastoHeight = new Float32Array(n);

  for (let ly = 0; ly < h; ly++) {
    const gStart = (y0 + ly) * surface.width + x0;
    const lStart = ly * w;
    dryDeposit.set(surface.dryDeposit.subarray(gStart, gStart + w), lStart);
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
): void {
  const { x0, y0, w, h } = slice;
  for (let ly = 0; ly < h; ly++) {
    const gStart = (y0 + ly) * surface.width + x0;
    const lStart = ly * w;
    surface.dryDeposit.set(slice.dryDeposit.subarray(lStart, lStart + w), gStart);
    surface.wetDeposit.set(slice.wetDeposit.subarray(lStart, lStart + w), gStart);
    surface.waterMap.set(slice.waterMap.subarray(lStart, lStart + w), gStart);
    surface.wetEdgeRing.set(slice.wetEdgeRing.subarray(lStart, lStart + w), gStart);
    surface.impastoHeight.set(slice.impastoHeight.subarray(lStart, lStart + w), gStart);
    surface.dryPigmentRgb.set(slice.dryPigmentRgb.subarray(lStart * 3, (lStart + w) * 3), gStart * 3);
    surface.wetPigmentRgb.set(slice.wetPigmentRgb.subarray(lStart * 3, (lStart + w) * 3), gStart * 3);
  }
  syncCombinedPigmentBuffers(
    surface.dryPigmentRgb,
    surface.dryDeposit,
    surface.wetPigmentRgb,
    surface.wetDeposit,
    surface.pigmentRgb,
    surface.depositMap
  );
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

/** Resolve dry RGB color for a manual paint stick (honoring `trueStickColor` & active calibration). */
function resolvePaintStickRgb(
  stickCode: string | undefined,
  params: PastelChalkParams
): [number, number, number] {
  const def = (stickCode ? NEOCOLOR_II_BY_CODE.get(stickCode) : undefined) ?? NEOCOLOR_II_BY_CODE.get('140')!;
  const resolved = resolveStickCatalogEntry(def, params.calibratedPalette, 0);
  if (params.trueStickColor) {
    return [resolved.r, resolved.g, resolved.b];
  }
  return tunePigmentRgb(
    resolved.r,
    resolved.g,
    resolved.b,
    params.medium,
    params.vibrancy,
    params.chalkiness
  );
}

function applyPaintDab(
  surface: PastelWorkingSurface,
  cx: number,
  cy: number,
  dirX: number,
  dirY: number,
  radius: number,
  pr: number,
  pg: number,
  pb: number,
  strength: number,
  params: PastelChalkParams
): void {
  const { width, height, paperHeight, dryPigmentRgb, dryDeposit, impastoHeight } = surface;
  const r = Math.max(1.2, radius);
  const x0 = clamp(Math.floor(cx - r - 1), 0, width - 1);
  const x1 = clamp(Math.ceil(cx + r + 1), 0, width - 1);
  const y0 = clamp(Math.floor(cy - r - 1), 0, height - 1);
  const y1 = clamp(Math.ceil(cy + r + 1), 0, height - 1);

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
      const blend = prevDep < 0.02 ? 1.0 : cov;
      const invB = 1 - blend;
      const j = p * 3;
      dryPigmentRgb[j] = clamp(Math.round(dryPigmentRgb[j] * invB + pr * blend), 0, 255);
      dryPigmentRgb[j + 1] = clamp(Math.round(dryPigmentRgb[j + 1] * invB + pg * blend), 0, 255);
      dryPigmentRgb[j + 2] = clamp(Math.round(dryPigmentRgb[j + 2] * invB + pb * blend), 0, 255);

      dryDeposit[p] = Math.min(Math.max(prevDep, cap), prevDep + Math.max(0, cap - prevDep) * cov * 0.78);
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
  strength: number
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
      const invB = 1 - blend;
      dryPigmentRgb[gj] = clamp(Math.round(dryPigmentRgb[gj] * invB + sr * blend), 0, 255);
      dryPigmentRgb[gj + 1] = clamp(Math.round(dryPigmentRgb[gj + 1] * invB + sg * blend), 0, 255);
      dryPigmentRgb[gj + 2] = clamp(Math.round(dryPigmentRgb[gj + 2] * invB + sb * blend), 0, 255);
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
    const [pr, pg, pb] = resolvePaintStickRgb(opts.stickCode, params);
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
        pr,
        pg,
        pb,
        clamp(opts.strength * pWeight, 0.15, 1),
        params
      );
    }
  } else if (tool === 'smudge') {
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 1 : s / steps;
      applySmudgeDab(surface, from.x + dx * t, from.y + dy * t, dirX, dirY, radius, opts.strength);
    }
  } else {
    // Wet Brush: deposit water into `waterMap` along the brush stroke, then run local dissolution/pooling physics
    const impulseWater = new Float32Array(width * height);
    const load = clamp(opts.waterLoad, 0.1, 1.0);
    const strength = clamp(opts.strength, 0.15, 1.0);
    const invR = 1 / radius;

    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 1 : s / steps;
      const cx = from.x + dx * t;
      const cy = from.y + dy * t;
      const x0 = clamp(Math.floor(cx - radius), 0, width - 1);
      const x1 = clamp(Math.ceil(cx + radius), 0, width - 1);
      const y0 = clamp(Math.floor(cy - radius), 0, height - 1);
      const y1 = clamp(Math.ceil(cy + radius), 0, height - 1);
      for (let y = y0; y <= y1; y++) {
        const wy = y - cy;
        const row = y * width;
        for (let x = x0; x <= x1; x++) {
          const wx = x - cx;
          const d = Math.hypot(wx, wy) * invR;
          if (d >= 1.0) continue;
          const fall = smoothstep(1.0, 0.2, d) * strength * (0.45 + 0.55 * load);
          const p = row + x;
          if (fall > impulseWater[p]) impulseWater[p] = fall;
          if (fall > surface.waterMap[p]) surface.waterMap[p] = clamp(Math.max(surface.waterMap[p], fall), 0, 1);
        }
      }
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
      impulseWater,
    });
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
