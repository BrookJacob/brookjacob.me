import { describe, expect, it } from 'vitest';
import { DEFAULT_PASTEL_PARAMS, generatePastelChalk } from '../pastelChalk';
import {
  applyTouchUpOpWithDelta,
  applyTouchUpOpWithTiledDelta,
  applyTouchUpSegment,
  applyWetBrushPointsBatch,
  buildBeforePatchFromCow,
  buildTiledPatchFromCow,
  captureCowTilesForRect,
  captureSurfacePatch,
  captureTiledAfterPatch,
  cloneWorkingSurface,
  computeOpDirtyRect,
  createTiledCowSnapshot,
  replayTouchUpOps,
  replayTouchUpOpsTiled,
  restoreSurfacePatch,
  restoreTiledSurfacePatch,
  trimTiledHistoryStack,
  unionDirtyRects,
  type DirtyRect,
  type PastelTouchUpOp,
  type TiledTouchUpHistoryEntry,
} from '../pastelTouchUp';
import {
  mixRgbSubtractiveFast,
  mixRgbSubtractiveFastInto,
  mixRgbWithPrecomputedStickK8,
  mixRgbWithPrecomputedStickK8Into,
  precomputeStickK8,
} from '../pastelMixing';

function makeSolidImage(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  return rgba;
}

describe('pastelTouchUp (Manual Paint, Smudge, Wet Brush + Dirty-Rect Undo)', () => {
  const w = 64;
  const h = 64;
  const params = {
    ...DEFAULT_PASTEL_PARAMS,
    medium: 'neocolor-ii' as const,
    physicalScaleLock: false,
    strokeWidth: 6,
    toothStrength: 0.4,
    pressure: 0.9,
    waterWash: 0,
    trueStickColor: true,
  };

  it('paints with a Neocolor II stick locally and restores bit-identical buffers on Undo/Redo', () => {
    const rgba = makeSolidImage(w, h, 255, 224, 0); // Yellow base
    const base = generatePastelChalk(rgba, w, h, params);
    const surface = cloneWorkingSurface(base);

    const beforeDryCopy = new Uint8ClampedArray(surface.dryPigmentRgb);
    const op: PastelTouchUpOp = {
      id: 'op-paint-1',
      tool: 'paint',
      stickCode: '140', // Ultramarine blue
      brushRadiusPx: 6,
      strength: 0.95,
      waterLoad: 0.5,
      points: [
        { x: 16, y: 16 },
        { x: 24, y: 16 },
      ],
    };

    const delta = applyTouchUpOpWithDelta(surface, op, params);
    expect(delta).not.toBeNull();

    // Center of stroke shifted sharply toward blue
    const centerIdx = (16 * w + 20) * 3;
    expect(surface.dryPigmentRgb[centerIdx + 2]).toBeGreaterThan(beforeDryCopy[centerIdx + 2] + 40);
    // Distant corner pixel untouched
    const cornerIdx = (60 * w + 60) * 3;
    expect(surface.dryPigmentRgb[cornerIdx]).toBe(beforeDryCopy[cornerIdx]);
    expect(surface.dryPigmentRgb[cornerIdx + 2]).toBe(beforeDryCopy[cornerIdx + 2]);

    // Dirty-rect Undo restores exact bit-identical dry buffer
    restoreSurfacePatch(surface, delta!.before);
    expect(surface.dryPigmentRgb).toEqual(beforeDryCopy);

    // Redo re-applies the stroke identically
    restoreSurfacePatch(surface, delta!.after);
    expect(surface.dryPigmentRgb[centerIdx + 2]).toBeGreaterThan(beforeDryCopy[centerIdx + 2] + 40);
  });

  it('dissolves dry pigment selectively with Wet Brush, blends with Smudge, and replays ops deterministically', () => {
    const rgba = makeSolidImage(w, h, 36, 73, 154); // Ultramarine base
    const base = generatePastelChalk(rgba, w, h, params);
    const surface = cloneWorkingSurface(base);

    const wetOp: PastelTouchUpOp = {
      id: 'op-wet-1',
      tool: 'wet',
      brushRadiusPx: 8,
      strength: 0.9,
      waterLoad: 0.75,
      points: [
        { x: 32, y: 32 },
        { x: 38, y: 32 },
      ],
    };
    const smudgeOp: PastelTouchUpOp = {
      id: 'op-smudge-1',
      tool: 'smudge',
      brushRadiusPx: 6,
      strength: 0.8,
      waterLoad: 0.5,
      points: [
        { x: 10, y: 50 },
        { x: 18, y: 50 },
      ],
    };

    const wetDelta = applyTouchUpOpWithDelta(surface, wetOp, params);
    expect(wetDelta).not.toBeNull();
    // Wet brush dissolved dry pigment into wetDeposit locally while keeping far corner dry
    expect(surface.wetDeposit[32 * w + 34]).toBeGreaterThan(0.15);
    expect(surface.wetDeposit[2 * w + 2]).toBe(0);

    const smudgeDelta = applyTouchUpOpWithDelta(surface, smudgeOp, params);
    expect(smudgeDelta).not.toBeNull();

    // Deterministic replay onto a fresh base matches live surface exactly
    const replayed = replayTouchUpOps(base, [wetOp, smudgeOp], params);
    expect(replayed.history.length).toBe(2);
    expect(replayed.surface.wetDeposit[32 * w + 34]).toBeCloseTo(
      surface.wetDeposit[32 * w + 34],
      5
    );
  });

  it('captures bit-identical pre-stroke patches with TiledCowSurfaceSnapshot across 64px tile boundaries', () => {
    const bigW = 140;
    const bigH = 140;
    const rgba = makeSolidImage(bigW, bigH, 240, 200, 60);
    const base = generatePastelChalk(rgba, bigW, bigH, params);
    const surface = cloneWorkingSurface(base);
    const referenceClone = cloneWorkingSurface(base);

    const cow = createTiledCowSnapshot(bigW, bigH);
    const pts = [
      { x: 52, y: 58 },
      { x: 66, y: 65 },
      { x: 78, y: 72 },
    ];

    let totalDirty: DirtyRect | null = null;
    for (let i = 1; i < pts.length; i++) {
      const preRect = computeOpDirtyRect(
        { tool: 'paint', brushRadiusPx: 10, waterLoad: 0.5, points: [pts[i - 1], pts[i]] },
        bigW,
        bigH
      )!;
      captureCowTilesForRect(cow, surface, preRect);
      const dirty = applyTouchUpSegment(
        surface,
        pts[i - 1],
        pts[i],
        'paint',
        { stickCode: '140', brushRadiusPx: 10, strength: 0.9, waterLoad: 0.5 },
        params
      );
      totalDirty = unionDirtyRects(totalDirty, dirty);
    }

    expect(totalDirty).not.toBeNull();
    const cowBefore = buildBeforePatchFromCow(cow, surface, totalDirty!);
    const fullBefore = captureSurfacePatch(referenceClone, totalDirty!);

    expect(cowBefore.dryPigmentRgb).toEqual(fullBefore.dryPigmentRgb);
    expect(cowBefore.dryDeposit).toEqual(fullBefore.dryDeposit);
    expect(cowBefore.impastoHeight).toEqual(fullBefore.impastoHeight);

    // Restoring the COW before-patch returns the surface to exact original bytes
    const restoredRect = restoreSurfacePatch(surface, cowBefore);
    expect(restoredRect).toEqual(totalDirty);
    expect(surface.dryPigmentRgb).toEqual(referenceClone.dryPigmentRgb);
    expect(surface.pigmentRgb).toEqual(referenceClone.pigmentRgb);

    // Precomputed stick K8 matches mixRgbSubtractiveFast bit-for-bit
    const pre = precomputeStickK8(36, 73, 154);
    expect(mixRgbWithPrecomputedStickK8(255, 224, 0, pre, 0.45, 1.0, 1.3)).toEqual(
      mixRgbSubtractiveFast(255, 224, 0, 36, 73, 154, 0.45, 1.0, 1.3)
    );
  });

  it('supports sparse 64px TiledSurfacePatch undo/redo, byte-budget eviction, batched wet brush, and zero-alloc Into mixing', () => {
    const bigW = 192;
    const bigH = 192;
    const rgba = makeSolidImage(bigW, bigH, 240, 200, 60);
    const base = generatePastelChalk(rgba, bigW, bigH, params);
    const surface = cloneWorkingSurface(base);
    const refSurface = cloneWorkingSurface(base);

    const diagOp: PastelTouchUpOp = {
      id: 'diag-sparse-1',
      tool: 'paint',
      stickCode: '140',
      brushRadiusPx: 8,
      strength: 0.9,
      waterLoad: 0.5,
      points: [
        { x: 12, y: 12 },
        { x: 96, y: 96 },
        { x: 176, y: 176 },
      ],
    };

    const entry = applyTouchUpOpWithTiledDelta(surface, diagOp, params)!;
    expect(entry).not.toBeNull();
    // Diagonal stroke touches strictly fewer tiles than the full 9-tile 192x192 bounding box
    expect(entry.before.tiles.size).toBeLessThan(9);
    expect(entry.byteLength).toBe(entry.before.byteLength + entry.after.byteLength);

    // Sparse tiled undo restores bit-identical original surface, and redo re-applies cleanly
    const afterCopy = new Uint8ClampedArray(surface.dryPigmentRgb);
    restoreTiledSurfacePatch(surface, entry.before);
    expect(surface.dryPigmentRgb).toEqual(refSurface.dryPigmentRgb);
    expect(surface.pigmentRgb).toEqual(refSurface.pigmentRgb);

    restoreTiledSurfacePatch(surface, entry.after);
    expect(surface.dryPigmentRgb).toEqual(afterCopy);

    // Byte-budget trimming evicts oldest entries when over maxBytes while keeping at least 1
    const stack: TiledTouchUpHistoryEntry[] = [entry, entry, entry];
    const dropped = trimTiledHistoryStack(stack, 40, entry.byteLength + 10);
    expect(dropped).toBe(2);
    expect(stack.length).toBe(1);

    // Batched wet brush & tiled replay run cleanly and deterministically
    const wetOp: PastelTouchUpOp = {
      id: 'wet-batch-1',
      tool: 'wet',
      brushRadiusPx: 8,
      strength: 0.85,
      waterLoad: 0.7,
      points: [
        { x: 32, y: 32 },
        { x: 48, y: 36 },
        { x: 64, y: 40 },
      ],
    };
    const replayed = replayTouchUpOpsTiled(base, [diagOp, wetOp], params);
    expect(replayed.history.length).toBe(2);
    expect(replayed.surface.wetDeposit[36 * bigW + 48]).toBeGreaterThan(0.1);

    // Zero-alloc Into variants match tuple-returning functions bit-for-bit
    const out1 = new Uint8ClampedArray(3);
    const out2 = new Uint8ClampedArray(3);
    const pre = precomputeStickK8(36, 73, 154);
    mixRgbSubtractiveFastInto(255, 224, 0, 36, 73, 154, 0.45, out1, 0, 1.0, 1.3);
    mixRgbWithPrecomputedStickK8Into(255, 224, 0, pre, 0.45, out2, 0, 1.0, 1.3);
    expect(Array.from(out1)).toEqual(mixRgbSubtractiveFast(255, 224, 0, 36, 73, 154, 0.45, 1.0, 1.3));
    expect(Array.from(out2)).toEqual(mixRgbWithPrecomputedStickK8(255, 224, 0, pre, 0.45, 1.0, 1.3));

    // Direct COW helpers round-trip cleanly
    const cow = createTiledCowSnapshot(bigW, bigH);
    const rect = applyWetBrushPointsBatch(surface, wetOp.points, wetOp, params);
    expect(rect).not.toBeNull();
    captureCowTilesForRect(cow, surface, rect!);
    const tiledBefore = buildTiledPatchFromCow(cow, rect!);
    const tiledAfter = captureTiledAfterPatch(surface, tiledBefore);
    expect(tiledAfter.tiles.size).toBe(tiledBefore.tiles.size);
  });
});
