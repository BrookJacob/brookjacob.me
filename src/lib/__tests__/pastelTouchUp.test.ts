import { describe, expect, it } from 'vitest';
import { DEFAULT_PASTEL_PARAMS, generatePastelChalk } from '../pastelChalk';
import {
  applyTouchUpOpWithDelta,
  cloneWorkingSurface,
  replayTouchUpOps,
  restoreSurfacePatch,
  type PastelTouchUpOp,
} from '../pastelTouchUp';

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
});
