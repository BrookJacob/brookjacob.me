import { describe, it, expect } from 'vitest';
import {
  buildLabBuffer,
  labToRgb,
  labToRgbInto,
  rgbToLab,
  rgbToLabInto,
} from '../colorMath';
import {
  applyGlobalAdjustments,
  ciede2000,
  DEFAULT_GLOBAL_ADJUSTMENTS,
  getInkDisplayColor,
  hexToRgbColor,
  remapByNearestColor,
  type Ink,
} from '../color';

describe('ciede2000 (Sharma, Wu, Dalal 2005 reference pairs)', () => {
  // Published reference pairs from Sharma et al. (2005) Table 1
  const referencePairs: Array<{
    name: string;
    lab1: [number, number, number];
    lab2: [number, number, number];
    expected: number;
  }> = [
    { name: 'Pair 1', lab1: [50.0, 2.6772, -79.7751], lab2: [50.0, 0.0, -82.7485], expected: 2.0425 },
    { name: 'Pair 2', lab1: [50.0, 3.1571, -77.2803], lab2: [50.0, 0.0, -82.7485], expected: 2.8615 },
    { name: 'Pair 3', lab1: [50.0, 2.8361, -74.0200], lab2: [50.0, 0.0, -82.7485], expected: 3.4412 },
    { name: 'Pair 4', lab1: [50.0, -1.3802, -84.2814], lab2: [50.0, 0.0, -82.7485], expected: 1.0 },
    { name: 'Pair 17 (hue wrap)', lab1: [50.0, 2.5, 0.0], lab2: [50.0, 0.0, -2.5], expected: 4.3065 },
    { name: 'Pair 21 (achromatic)', lab1: [50.0, 0.0, 0.0], lab2: [50.0, 0.0, 0.0], expected: 0.0 },
    { name: 'Pair 24 (large dL)', lab1: [2.0776, 0.0795, -1.1350], lab2: [0.9033, -0.0636, -0.5514], expected: 0.9082 },
  ];

  for (const { name, lab1, lab2, expected } of referencePairs) {
    it(`matches ${name} within 0.001`, () => {
      expect(ciede2000(lab1, lab2)).toBeCloseTo(expected, 3);
    });
  }

  it('is symmetric', () => {
    const a: [number, number, number] = [62, 24, -18];
    const b: [number, number, number] = [48, -12, 30];
    expect(ciede2000(a, b)).toBeCloseTo(ciede2000(b, a), 10);
  });
});

describe('applyGlobalAdjustments & getInkDisplayColor', () => {
  it('returns exact reference object when adjustments are neutral', () => {
    const base = hexToRgbColor('#46b084');
    const out = applyGlobalAdjustments(base, DEFAULT_GLOBAL_ADJUSTMENTS);
    expect(out).toBe(base);
  });

  it('increases lightness when lightness > 0', () => {
    const base = hexToRgbColor('#405060');
    const lighter = applyGlobalAdjustments(base, {
      ...DEFAULT_GLOBAL_ADJUSTMENTS,
      lightness: 20,
    });
    expect(lighter.r + lighter.g + lighter.b).toBeGreaterThan(base.r + base.g + base.b);
  });

  it('desaturates to gray when saturation = 0', () => {
    const base = hexToRgbColor('#d93026');
    const gray = applyGlobalAdjustments(base, {
      ...DEFAULT_GLOBAL_ADJUSTMENTS,
      saturation: 0,
    });
    expect(Math.abs(gray.r - gray.g)).toBeLessThanOrEqual(2);
    expect(Math.abs(gray.g - gray.b)).toBeLessThanOrEqual(2);
  });

  it('shifts warmth along Lab b* (warmer increases yellow/reduces blue)', () => {
    const base = hexToRgbColor('#808080');
    const warmer = applyGlobalAdjustments(base, {
      ...DEFAULT_GLOBAL_ADJUSTMENTS,
      warmth: 25,
    });
    expect(warmer.r).toBeGreaterThan(warmer.b);
  });

  it('leaves overridden inks untouched by global adjustments', () => {
    const override = hexToRgbColor('#ff00aa');
    const ink: Ink = {
      id: 'ink-1',
      targetColor: hexToRgbColor('#46b084'),
      overrideColor: override,
      passIndex: 0,
      lightness: 65,
    };
    const display = getInkDisplayColor(ink, {
      hueShift: 90,
      saturation: 50,
      lightness: -20,
      warmth: 20,
    });
    expect(display).toBe(override);
  });
});

describe('remapByNearestColor', () => {
  const mkInk = (id: string, hex: string, idx: number): Ink => ({
    id,
    targetColor: hexToRgbColor(hex),
    passIndex: idx,
    lightness: 50,
  });

  it('maps close colors and drops colors beyond maxDeltaE', () => {
    const oldInks = [
      mkInk('old-red', '#cc2222', 0),
      mkInk('old-blue', '#1133cc', 1),
      mkInk('old-green', '#22aa44', 2),
    ];
    const newInks = [
      mkInk('new-blue', '#1538c8', 0),
      mkInk('new-red', '#c82825', 1),
    ];

    const res = remapByNearestColor(oldInks, newInks, 15);
    expect(res.indexMap[0]).toBe(1); // old-red -> new-red
    expect(res.indexMap[1]).toBe(0); // old-blue -> new-blue
    expect(res.indexMap[2]).toBe(-1); // old-green dropped
    expect(res.droppedOldIndices).toEqual([2]);
    expect(res.droppedCount).toBe(1);
    expect(res.idMap.get('old-red')).toBe('new-red');
  });
});

describe('colorMath LUT-backed & allocation-free Lab conversions', () => {
  it('rgbToLabInto and buildLabBuffer match rgbToLab across sample sRGB triplets', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
      [12, 18, 24],
      [70, 176, 132],
      [217, 112, 38],
      [172, 41, 37],
      [28, 55, 65],
      [66, 39, 86],
    ];
    const rgba = new Uint8ClampedArray(samples.length * 4);
    const out = new Float64Array(samples.length * 3);
    samples.forEach(([r, g, b], idx) => {
      rgba[idx * 4] = r;
      rgba[idx * 4 + 1] = g;
      rgba[idx * 4 + 2] = b;
      rgba[idx * 4 + 3] = 255;
      rgbToLabInto(r, g, b, out, idx * 3);
      const [L, a, bl] = rgbToLab(r, g, b);
      expect(out[idx * 3]).toBe(L);
      expect(out[idx * 3 + 1]).toBe(a);
      expect(out[idx * 3 + 2]).toBe(bl);
    });

    const buf = buildLabBuffer(rgba, samples.length);
    for (let i = 0; i < samples.length * 3; i++) {
      expect(buf[i]).toBeCloseTo(out[i], 4);
    }
  });

  it('labToRgbInto matches labToRgb and round-trips sRGB cleanly', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [1, 2, 3],
      [10, 20, 30],
      [128, 64, 192],
      [240, 215, 180],
      [255, 255, 255],
    ];
    const rgbOut = new Uint8ClampedArray(samples.length * 3);
    samples.forEach(([r, g, b], idx) => {
      const [L, a, bl] = rgbToLab(r, g, b);
      const tuple = labToRgb(L, a, bl);
      labToRgbInto(L, a, bl, rgbOut, idx * 3);
      expect([rgbOut[idx * 3], rgbOut[idx * 3 + 1], rgbOut[idx * 3 + 2]]).toEqual(tuple);
      expect(Math.abs(tuple[0] - r)).toBeLessThanOrEqual(1);
      expect(Math.abs(tuple[1] - g)).toBeLessThanOrEqual(1);
      expect(Math.abs(tuple[2] - b)).toBeLessThanOrEqual(1);
    });
  });
});
