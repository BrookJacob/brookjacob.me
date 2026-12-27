import { describe, it, expect } from 'vitest';
import {
  angleToUnitVector,
  buildCssGradientPreview,
  buildCssGradientPreviewFromStops,
  buildRainbowRollLut,
  compileRainbowRolls,
  estimateRainbowRollAngle,
  formatPassRangeLabel,
  interpolateRgb,
  measureBandProjectionShares,
  oklabToRgb,
  rainbowRollsEqual,
  remapRainbowRolls,
  rgbToOklab,
  type RainbowRoll,
} from '../rainbowRoll';

describe('OKLab round-trip and interpolation', () => {
  it('round-trips representative sRGB colors accurately', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
      [200, 90, 50],
      [40, 120, 220],
      [245, 210, 120],
      [128, 128, 128],
    ];
    for (const [r, g, b] of samples) {
      const [L, a, bVal] = rgbToOklab(r, g, b);
      const [rr, rg, rb] = oklabToRgb(L, a, bVal);
      expect(Math.abs(rr - r)).toBeLessThanOrEqual(1);
      expect(Math.abs(rg - g)).toBeLessThanOrEqual(1);
      expect(Math.abs(rb - b)).toBeLessThanOrEqual(1);
    }
  });

  it('interpolates endpoints exactly at t=0 and t=1 across all color spaces', () => {
    const c0 = { r: 240, g: 180, b: 90 };
    const c1 = { r: 30, g: 60, b: 140 };

    for (const space of ['oklab', 'lab', 'srgb'] as const) {
      expect(interpolateRgb(c0, c1, 0, space)).toEqual([240, 180, 90]);
      expect(interpolateRgb(c0, c1, 1, space)).toEqual([30, 60, 140]);
      const mid = interpolateRgb(c0, c1, 0.5, space);
      expect(mid[0]).toBeGreaterThan(30);
      expect(mid[0]).toBeLessThan(240);
    }
  });

  it('keeps neutral gray gradients neutral in OKLab (no hue tint shift)', () => {
    const mid = interpolateRgb({ r: 240, g: 240, b: 240 }, { r: 20, g: 20, b: 20 }, 0.5, 'oklab');
    expect(Math.abs(mid[0] - mid[1])).toBeLessThanOrEqual(1);
    expect(Math.abs(mid[1] - mid[2])).toBeLessThanOrEqual(1);
  });
});

describe('angleToUnitVector and estimateRainbowRollAngle', () => {
  it('matches CSS linear-gradient angle conventions', () => {
    const [u0x, u0y] = angleToUnitVector(0);
    expect(u0x).toBeCloseTo(0, 5);
    expect(u0y).toBeCloseTo(-1, 5); // bottom to top

    const [u90x, u90y] = angleToUnitVector(90);
    expect(u90x).toBeCloseTo(1, 5); // left to right
    expect(u90y).toBeCloseTo(0, 5);

    const [u180x, u180y] = angleToUnitVector(180);
    expect(u180x).toBeCloseTo(0, 5);
    expect(u180y).toBeCloseTo(1, 5); // top to bottom
  });

  it('detects top-to-bottom (180°) for vertically stacked passes', () => {
    const w = 20;
    const h = 30;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const idx = y < 10 ? 0 : y < 20 ? 1 : 2;
      labels.fill(idx, y * w, (y + 1) * w);
    }
    expect(estimateRainbowRollAngle(labels, w, h, [0, 1, 2])).toBe(180);
  });

  it('detects left-to-right (90°) for horizontally stacked passes', () => {
    const w = 30;
    const h = 20;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        labels[y * w + x] = x < 10 ? 0 : x < 20 ? 1 : 2;
      }
    }
    expect(estimateRainbowRollAngle(labels, w, h, [0, 1, 2])).toBe(90);
  });

  it('detects bottom-to-top (0°) when pass 0 is at bottom and pass 2 at top', () => {
    const w = 20;
    const h = 30;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const idx = y < 10 ? 2 : y < 20 ? 1 : 0;
      labels.fill(idx, y * w, (y + 1) * w);
    }
    expect(estimateRainbowRollAngle(labels, w, h, [0, 1, 2])).toBe(0);
  });
});

describe('buildRainbowRollLut and compileRainbowRolls', () => {
  it('builds a smooth 256-entry LUT honoring stop order', () => {
    const { lutR, lutG, lutB } = buildRainbowRollLut(
      [
        { t: 0, r: 255, g: 240, b: 200 },
        { t: 0.5, r: 220, g: 120, b: 80 },
        { t: 1, r: 40, g: 30, b: 90 },
      ],
      'oklab'
    );
    expect([lutR[0], lutG[0], lutB[0]]).toEqual([255, 240, 200]);
    expect([lutR[255], lutG[255], lutB[255]]).toEqual([40, 30, 90]);
    expect(lutR[128]).toBeGreaterThan(150);
  });

  it('compiles region-bounded and canvas-bounded rolls with accurate affine projection', () => {
    const w = 10;
    const h = 20;
    // Top half (y=0..9) is passes 0 & 1, bottom half (y=10..19) is solid pass 2
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const idx = y < 5 ? 0 : y < 10 ? 1 : 2;
      labels.fill(idx, y * w, (y + 1) * w);
    }

    const roll: RainbowRoll = {
      id: 'roll-1',
      inkIds: ['ink-0', 'ink-1'],
      angle: 180,
      colorSpace: 'oklab',
      boundsMode: 'region',
      stopSpacing: 'even',
      reversed: false,
    };

    const compiled = compileRainbowRolls({
      rolls: [roll],
      inkIds: ['ink-0', 'ink-1', 'ink-2'],
      stackColors: [
        { r: 255, g: 255, b: 0 },
        { r: 255, g: 0, b: 0 },
        { r: 0, g: 0, b: 0 },
      ],
      labels,
      baseWidth: w,
      baseHeight: h,
      outputWidth: w * 2,
      outputHeight: h * 2,
    });

    expect(compiled).toBeDefined();
    expect(Array.from(compiled!.passToRoll)).toEqual([0, 0, -1]);

    const r0 = compiled!.rolls[0];
    // At y = 0 (top of region in 2x preview): rawT ≈ 0 (yellow)
    const tTop = Math.round(0 * r0.dx + 0 * r0.dy + r0.offset);
    expect(tTop).toBe(0);
    expect(r0.lutG[tTop]).toBe(255);

    // At y = 18 (base y = 9, bottom of region in 2x preview): rawT ≈ 255 (red)
    const tBot = Math.round(0 * r0.dx + 18 * r0.dy + r0.offset);
    expect(tBot).toBe(255);
    expect(r0.lutG[tBot]).toBe(0);
  });

  it('reverses stop colors when reversed is true', () => {
    const w = 8;
    const h = 8;
    const labels = new Uint8Array(w * h);
    labels.fill(0, 0, 32);
    labels.fill(1, 32, 64);

    const roll: RainbowRoll = {
      id: 'roll-rev',
      inkIds: ['a', 'b'],
      angle: 180,
      colorSpace: 'srgb',
      boundsMode: 'canvas',
      stopSpacing: 'even',
      reversed: true,
    };

    const compiled = compileRainbowRolls({
      rolls: [roll],
      inkIds: ['a', 'b'],
      stackColors: [
        { r: 255, g: 0, b: 0 },
        { r: 0, g: 0, b: 255 },
      ],
      labels,
      baseWidth: w,
      baseHeight: h,
      outputWidth: w,
      outputHeight: h,
    });

    expect(compiled).toBeDefined();
    // Reversed: index 0 should be blue, index 255 should be red
    expect(compiled!.rolls[0].lutB[0]).toBe(255);
    expect(compiled!.rolls[0].lutR[0]).toBe(0);
    expect(compiled!.rolls[0].lutR[255]).toBe(255);
    expect(compiled!.rolls[0].lutB[255]).toBe(0);
  });
});

describe('remapRainbowRolls, formatting, and equality', () => {
  it('remaps surviving ink IDs and drops rolls with fewer than 2 matched inks', () => {
    const rolls: RainbowRoll[] = [
      {
        id: 'r1',
        inkIds: ['old-a', 'old-b', 'old-c'],
        angle: 180,
        colorSpace: 'oklab',
        boundsMode: 'region',
        stopSpacing: 'auto',
        reversed: false,
      },
      {
        id: 'r2',
        inkIds: ['old-d', 'old-e'],
        angle: 90,
        colorSpace: 'lab',
        boundsMode: 'canvas',
        stopSpacing: 'even',
        reversed: true,
      },
    ];

    const idMap = new Map<string, string>([
      ['old-a', 'new-a'],
      ['old-b', 'new-b'],
      ['old-d', 'new-d'],
    ]);

    const { nextRolls, droppedCount } = remapRainbowRolls(rolls, idMap);
    expect(nextRolls).toHaveLength(1);
    expect(nextRolls[0].inkIds).toEqual(['new-a', 'new-b']);
    expect(droppedCount).toBe(1);
  });

  it('formats contiguous and non-contiguous pass ranges cleanly', () => {
    expect(formatPassRangeLabel([0, 1, 2, 3])).toBe('Passes 1–4');
    expect(formatPassRangeLabel([4, 2, 3])).toBe('Passes 3–5');
    expect(formatPassRangeLabel([0, 2, 4])).toBe('Passes 1, 3, 5');
  });

  it('builds progressive CSS linear-gradient previews', () => {
    const css = buildCssGradientPreview([{ hex: '#ffeeaa' }, { hex: '#cc4422' }], 180, false, 'oklab');
    expect(css).toBe('linear-gradient(180deg var(--in-oklab), #ffeeaa, #cc4422)');
  });

  it('compares rainbow roll arrays accurately for snapshot history', () => {
    const r: RainbowRoll = {
      id: 'r1',
      inkIds: ['a', 'b'],
      angle: 180,
      colorSpace: 'oklab',
      boundsMode: 'region',
      stopSpacing: 'auto',
      reversed: false,
    };
    expect(rainbowRollsEqual([r], [{ ...r, inkIds: ['a', 'b'] }])).toBe(true);
    expect(rainbowRollsEqual([r], [{ ...r, angle: 90 }])).toBe(false);
    expect(rainbowRollsEqual([r], [{ ...r, blendSoftness: 20 }])).toBe(false);
    expect(rainbowRollsEqual([r], [{ ...r, bandWeights: { a: 0.7, b: 0.3 } }])).toBe(false);
    expect(rainbowRollsEqual([r], [])).toBe(false);
  });
});

describe('band-length proportional rainbow rolls (sky bands)', () => {
  it('measures 70% / 20% / 10% vertical sky bands accurately', () => {
    const w = 10;
    const h = 100;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const idx = y < 70 ? 0 : y < 90 ? 1 : 2;
      labels.fill(idx, y * w, (y + 1) * w);
    }

    const [ux, uy] = angleToUnitVector(180);
    const { shares } = measureBandProjectionShares({
      labels,
      width: w,
      height: h,
      memberIndices: [0, 1, 2],
      ux,
      uy,
      minProj: 0,
      maxProj: h - 1,
    });

    expect(shares[0]).toBeCloseTo(0.7, 1);
    expect(shares[1]).toBeCloseTo(0.2, 1);
    expect(shares[2]).toBeCloseTo(0.1, 1);
  });

  it('measures true band length even when foreground silhouettes occlude one band', () => {
    // 50% top blue (0), 50% bottom yellow (1), with a mountain (2, not in roll) covering 70% of bottom half width
    const w = 20;
    const h = 100;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (y < 50) {
          labels[y * w + x] = 0;
        } else {
          labels[y * w + x] = x < 6 ? 1 : 2; // only 30% of horizontal width is yellow sky
        }
      }
    }

    const [ux, uy] = angleToUnitVector(180);
    const { shares } = measureBandProjectionShares({
      labels,
      width: w,
      height: h,
      memberIndices: [0, 1],
      ux,
      uy,
      minProj: 0,
      maxProj: h - 1,
    });

    // Slice-normalized length stays 50/50 instead of shrinking yellow to ~23%
    expect(shares[0]).toBeCloseTo(0.5, 1);
    expect(shares[1]).toBeCloseTo(0.5, 1);
  });

  it('preserves 80/20 band widths in LUT across blend softness 0%, 50%, and 100%', () => {
    const w = 10;
    const h = 100;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      labels.fill(y < 80 ? 0 : 1, y * w, (y + 1) * w);
    }

    const baseRoll: RainbowRoll = {
      id: 'sky',
      inkIds: ['blue', 'orange'],
      angle: 180,
      colorSpace: 'srgb',
      boundsMode: 'region',
      stopSpacing: 'bands',
      reversed: false,
    };

    const colors = [
      { r: 0, g: 0, b: 255 },
      { r: 255, g: 128, b: 0 },
    ];

    // 0% blend: hard step right around 80%
    const hard = compileRainbowRolls({
      rolls: [{ ...baseRoll, blendSoftness: 0 }],
      inkIds: ['blue', 'orange'],
      stackColors: colors,
      labels,
      baseWidth: w,
      baseHeight: h,
      outputWidth: w,
      outputHeight: h,
    })!.rolls[0];
    expect(hard.bands[0].widthShare).toBeCloseTo(0.8, 1);
    expect(hard.bands[1].widthShare).toBeCloseTo(0.2, 1);
    // At t = 75% (LUT idx 191): still pure blue
    expect(hard.lutB[191]).toBe(255);
    expect(hard.lutR[191]).toBe(0);
    // At t = 85% (LUT idx 217): pure orange
    expect(hard.lutR[217]).toBe(255);
    expect(hard.lutB[217]).toBe(0);

    // 100% blend: pure blue holds up to band center (~40% = LUT idx 102), then smoothly blends
    const smooth = compileRainbowRolls({
      rolls: [{ ...baseRoll, blendSoftness: 100 }],
      inkIds: ['blue', 'orange'],
      stackColors: colors,
      labels,
      baseWidth: w,
      baseHeight: h,
      outputWidth: w,
      outputHeight: h,
    })!.rolls[0];
    // At t = 35% (LUT idx 89): still pure blue (unlike Even/Auto which would already be 35% orange!)
    expect(smooth.lutB[89]).toBe(255);
    expect(smooth.lutR[89]).toBe(0);
    // At t = 65% (LUT idx 166): smoothly blending
    expect(smooth.lutR[166]).toBeGreaterThan(50);
    expect(smooth.lutB[166]).toBeGreaterThan(50);
  });

  it('honors manual bandWeights overrides, preserves them on reverse/remap, and renders positioned CSS stops', () => {
    const w = 10;
    const h = 20;
    const labels = new Uint8Array(w * h);
    labels.fill(0, 0, 100);
    labels.fill(1, 100, 200);

    const roll: RainbowRoll = {
      id: 'custom',
      inkIds: ['ink-a', 'ink-b'],
      angle: 180,
      colorSpace: 'srgb',
      boundsMode: 'region',
      stopSpacing: 'bands',
      reversed: true,
      blendSoftness: 0,
      bandWeights: { 'ink-a': 0.75, 'ink-b': 0.25 },
    };

    const compiled = compileRainbowRolls({
      rolls: [roll],
      inkIds: ['ink-a', 'ink-b'],
      stackColors: [
        { r: 20, g: 40, b: 200 },
        { r: 240, g: 200, b: 40 },
      ],
      labels,
      baseWidth: w,
      baseHeight: h,
      outputWidth: w,
      outputHeight: h,
    })!.rolls[0];

    // Reversed keeps each color's custom width attached to that ink: ink-b (25%) first, ink-a (75%) second
    expect(compiled.bands[0].inkId).toBe('ink-b');
    expect(compiled.bands[0].widthShare).toBeCloseTo(0.25, 3);
    expect(compiled.bands[1].inkId).toBe('ink-a');
    expect(compiled.bands[1].widthShare).toBeCloseTo(0.75, 3);

    const css = buildCssGradientPreviewFromStops(compiled.stops, 90, 'oklab');
    expect(css).toContain('25.0%');
    expect(css).toContain('linear-gradient(90deg var(--in-oklab),');

    const remapped = remapRainbowRolls([roll], new Map([['ink-a', 'n-a'], ['ink-b', 'n-b']]));
    expect(remapped.nextRolls[0].bandWeights).toEqual({ 'n-a': 0.75, 'n-b': 0.25 });
  });
});
