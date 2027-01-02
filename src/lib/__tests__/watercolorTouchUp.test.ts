import { describe, expect, it } from 'vitest';
import { generateWatercolor } from '../watercolorEngine';
import {
  applyWatercolorTouchSegment,
  buildWatercolorPatchFromCow,
  captureWatercolorAfterPatch,
  cloneWatercolorWorkingSurface,
  createWatercolorCowSnapshot,
  restoreWatercolorPatch,
  type WatercolorTouchUpOp,
} from '../watercolorTouchUp';
import { DEFAULT_WATERCOLOR_PARAMS } from '../watercolorTypesAndComposite';

function makeFlatMidImage(w = 64, h = 64): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    rgba[o] = 160;
    rgba[o + 1] = 160;
    rgba[o + 2] = 160;
    rgba[o + 3] = 255;
  }
  return rgba;
}

describe('watercolorTouchUp', () => {
  it('lifts significantly more pigment on low-staining PB29 Ultramarine than heavy-staining PB15:3 Phthalo', () => {
    const base = generateWatercolor(makeFlatMidImage(), 64, 64, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
      underpaintingType: 'none',
    });

    const surfUltra = cloneWatercolorWorkingSurface(base);
    const surfPhthalo = cloneWatercolorWorkingSurface(base);

    // Clear center and deposit equal wash of Ultramarine vs Phthalo Blue
    const center = 32 * 64 + 32;
    surfUltra.washDensity[center] = 0.9;
    surfUltra.stainMap[center] = 0.25; // PB29 low staining
    surfPhthalo.washDensity[center] = 0.9;
    surfPhthalo.stainMap[center] = 0.96; // PB15:3 heavy staining

    const liftOp: WatercolorTouchUpOp = {
      id: 'lift-test',
      tool: 'lift',
      consistency: 'milk',
      brushProfile: 'round-12',
      brushRadiusPx: 10,
      strength: 0.9,
      points: [{ x: 32, y: 32 }],
    };

    applyWatercolorTouchSegment(surfUltra, { x: 32, y: 32 }, { x: 32, y: 32 }, liftOp, DEFAULT_WATERCOLOR_PARAMS);
    applyWatercolorTouchSegment(surfPhthalo, { x: 32, y: 32 }, { x: 32, y: 32 }, liftOp, DEFAULT_WATERCOLOR_PARAMS);

    // Ultramarine density drops much more than Phthalo Blue
    expect(surfUltra.washDensity[center]).toBeLessThan(surfPhthalo.washDensity[center] - 0.15);
  });

  it('restores exact pixel buffers on sparse-tile Undo and Redo', () => {
    const base = generateWatercolor(makeFlatMidImage(), 64, 64, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
    });
    const surface = cloneWatercolorWorkingSurface(base);
    const snapshotBefore = new Uint8ClampedArray(surface.compositeRgba);

    const cow = createWatercolorCowSnapshot(64, 64);
    const op: WatercolorTouchUpOp = {
      id: 'wash-undo',
      tool: 'wash',
      pigmentId: 'quinacridone-rose',
      consistency: 'cream',
      brushProfile: 'round-12',
      brushRadiusPx: 12,
      strength: 0.85,
      points: [
        { x: 20, y: 20 },
        { x: 40, y: 40 },
      ],
    };
    const dirty = applyWatercolorTouchSegment(
      surface,
      op.points[0],
      op.points[1],
      op,
      DEFAULT_WATERCOLOR_PARAMS,
      cow
    );
    const beforePatch = buildWatercolorPatchFromCow(cow, dirty);
    const afterPatch = captureWatercolorAfterPatch(surface, beforePatch);
    const snapshotAfter = new Uint8ClampedArray(surface.compositeRgba);

    expect(snapshotAfter).not.toEqual(snapshotBefore);

    // Undo -> matches original bit-for-bit
    restoreWatercolorPatch(surface, beforePatch, DEFAULT_WATERCOLOR_PARAMS.paperHex, DEFAULT_WATERCOLOR_PARAMS.dryingShift);
    expect(surface.compositeRgba).toEqual(snapshotBefore);

    // Redo -> matches painted stroke bit-for-bit
    restoreWatercolorPatch(surface, afterPatch, DEFAULT_WATERCOLOR_PARAMS.paperHex, DEFAULT_WATERCOLOR_PARAMS.dryingShift);
    expect(surface.compositeRgba).toEqual(snapshotAfter);
  });

  it('capillary fluid advection bleeds wet wash beyond the rigid brush radius and creates soft edge backruns', () => {
    const base = generateWatercolor(makeFlatMidImage(), 64, 64, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
      underpaintingType: 'none',
    });
    const surface = cloneWatercolorWorkingSurface(base);
    surface.washDensity.fill(0);
    surface.waterMap.fill(0);
    surface.backrunMap.fill(0);

    const op: WatercolorTouchUpOp = {
      id: 'capillary-bleed',
      tool: 'wash',
      pigmentId: 'ultramarine',
      secondaryPigmentId: 'new-gamboge',
      secondaryRatio: 0.4,
      tertiaryPigmentId: 'burnt-sienna',
      tertiaryRatio: 0.15,
      consistency: 'tea',
      brushProfile: 'round-12',
      brushRadiusPx: 6,
      strength: 0.9,
      points: [{ x: 32, y: 32 }],
    };

    applyWatercolorTouchSegment(
      surface,
      { x: 32, y: 32 },
      { x: 32, y: 32 },
      op,
      { ...DEFAULT_WATERCOLOR_PARAMS, boardTiltDeg: 25, waterLoad: 0.95 }
    );

    // Capillary flow + gravity should advect wash density strictly outside the r=6px brush footprint
    // (brush loop skips rNorm >= 1, so y=38 and y=26 receive 0 direct brush deposit)
    const bottomBleed = surface.washDensity[38 * 64 + 32];
    const topBleed = surface.washDensity[26 * 64 + 32];
    expect(bottomBleed).toBeGreaterThan(0.0005);
    // Board tilt (25°) should bias capillary bleed downward more than upward
    expect(bottomBleed).toBeGreaterThan(topBleed);
  });

  it('mixes adjacent interactive wet yellow and blue wash strokes into green via 8-band K-M advection', () => {
    const base = generateWatercolor(makeFlatMidImage(), 64, 64, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
      underpaintingType: 'none',
    });
    const surface = cloneWatercolorWorkingSurface(base);
    surface.washDensity.fill(0);
    surface.waterMap.fill(0);
    surface.backrunMap.fill(0);
    surface.stainMap.fill(0);
    for (let i = 0; i < 64 * 64 * 3; i += 3) {
      surface.pigmentRgb[i] = 250;
      surface.pigmentRgb[i + 1] = 247;
      surface.pigmentRgb[i + 2] = 240;
    }

    // Seed wet Hansa Yellow on left (x = 20..31) and Phthalo Blue on right (x = 32..43)
    for (let y = 24; y <= 40; y++) {
      for (let x = 20; x < 32; x++) {
        const p = y * 64 + x;
        surface.pigmentRgb[p * 3] = 245;
        surface.pigmentRgb[p * 3 + 1] = 215;
        surface.pigmentRgb[p * 3 + 2] = 25;
        surface.washDensity[p] = 0.7;
        surface.waterMap[p] = 0.9;
      }
      for (let x = 32; x < 44; x++) {
        const p = y * 64 + x;
        surface.pigmentRgb[p * 3] = 20;
        surface.pigmentRgb[p * 3 + 1] = 75;
        surface.pigmentRgb[p * 3 + 2] = 195;
        surface.washDensity[p] = 0.7;
        surface.waterMap[p] = 0.9;
      }
    }

    // Touch clean water right along the wet seam to drive local K-M capillary mixing
    const waterOp: WatercolorTouchUpOp = {
      id: 'km-seam-water',
      tool: 'water',
      consistency: 'tea',
      brushProfile: 'round-12',
      brushRadiusPx: 6,
      strength: 0.75,
      points: [{ x: 32, y: 32 }],
    };

    applyWatercolorTouchSegment(
      surface,
      { x: 32, y: 32 },
      { x: 32, y: 32 },
      waterOp,
      { ...DEFAULT_WATERCOLOR_PARAMS, boardTiltDeg: 0, waterLoad: 0.9 }
    );

    // At the seam (x = 31, y = 32), K-M subtractive mixing yields green (G > R and G > B)
    const seamIdx = (32 * 64 + 31) * 3;
    const r = surface.pigmentRgb[seamIdx];
    const g = surface.pigmentRgb[seamIdx + 1];
    const b = surface.pigmentRgb[seamIdx + 2];
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });
});
