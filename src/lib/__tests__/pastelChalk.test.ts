import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PASTEL_PARAMS,
  buildPaperHeightmap,
  buildPastelRecipeNotes,
  generatePastelChalk,
  renderPastelViewRgba,
  type PastelMedium,
  type PastelPaperType,
  type PastelViewMode,
} from '../pastelChalk';

function makeColorTestImage(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / Math.max(1, width - 1);
      const v = y / Math.max(1, height - 1);
      const i = (y * width + x) * 4;
      // Warm sunlit ochre left, cool cobalt shadow right, soft highlight band near center
      const spot = Math.exp(-((u - 0.5) * (u - 0.5) + (v - 0.5) * (v - 0.5)) * 18);
      rgba[i] = Math.min(255, Math.round(45 + (1 - u) * 185 + spot * 70));
      rgba[i + 1] = Math.min(255, Math.round(50 + v * 145 + spot * 65));
      rgba[i + 2] = Math.min(255, Math.round(65 + u * 165 + spot * 55));
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe('pastelChalk engine', () => {
  const media: PastelMedium[] = ['soft-pastel', 'oil-pastel'];
  const paperTypes: PastelPaperType[] = ['laid', 'sanded', 'cold-press', 'canvas'];
  const viewModes: PastelViewMode[] = ['composite', 'paper-tooth', 'stroke-flow', 'stick-map'];

  it.each(media)('synthesizes strokes, sticks, and all views for "%s"', (medium) => {
    const w = 96;
    const h = 72;
    const rgba = makeColorTestImage(w, h);
    const res = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium,
      stickCount: 12,
      strokeWidth: 6,
      strokeLength: 18,
    });

    expect(res.width).toBe(w);
    expect(res.height).toBe(h);
    expect(res.compositeRgba.length).toBe(w * h * 4);
    expect(res.sticks.length).toBe(12);
    expect(res.preflight.strokeCount).toBeGreaterThan(40);
    expect(res.preflight.pigmentCoveragePct).toBeGreaterThan(25);

    // Sticks are sorted darkest -> lightest (coverage sums to ~100%)
    const totalPct = res.sticks.reduce((acc, s) => acc + s.coveragePct, 0);
    expect(totalPct).toBeGreaterThan(98);
    expect(totalPct).toBeLessThan(102);

    for (const vm of viewModes) {
      const buf = renderPastelViewRgba(res, vm, DEFAULT_PASTEL_PARAMS.paperHex);
      expect(buf.length).toBe(w * h * 4);
    }

    const notes = buildPastelRecipeNotes('landscape', { ...DEFAULT_PASTEL_PARAMS, medium }, res);
    expect(notes).toContain('PASTEL & CHALK STUDIO SHEET');
    expect(notes).toContain('PASTEL STICK BOX (12 STICKS');
  });

  it.each(paperTypes)('generates normalized [0, 1] heightmap with texture variance for "%s"', (paperType) => {
    const hmap = buildPaperHeightmap(64, 64, paperType, 1.0, 42);
    expect(hmap.length).toBe(64 * 64);

    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < hmap.length; i++) {
      if (hmap[i] < min) min = hmap[i];
      if (hmap[i] > max) max = hmap[i];
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(0.25);
  });

  it('produces distinct coverage/relief behavior between light-pressure soft pastel and heavy oil pastel', () => {
    const w = 80;
    const h = 60;
    const rgba = makeColorTestImage(w, h);

    const airySoft = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'soft-pastel',
      pressure: 0.35,
      toothStrength: 0.9,
      paperType: 'laid',
    });
    const heavyOil = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'oil-pastel',
      pressure: 0.92,
      toothStrength: 0.4,
      paperType: 'canvas',
    });

    expect(heavyOil.preflight.pigmentCoveragePct).toBeGreaterThan(
      airySoft.preflight.pigmentCoveragePct
    );
    expect(airySoft.preflight.paperShowThroughPct).toBeGreaterThan(
      heavyOil.preflight.paperShowThroughPct
    );
  });

  it('is deterministic for identical seeds and handles empty dimensions safely', () => {
    const w = 48;
    const h = 48;
    const rgba = makeColorTestImage(w, h);
    const params = { ...DEFAULT_PASTEL_PARAMS, seed: 512, stickCount: 8 };

    const a = generatePastelChalk(rgba, w, h, params);
    const b = generatePastelChalk(rgba, w, h, params);
    expect(a.compositeRgba[400]).toBe(b.compositeRgba[400]);
    expect(a.sticks).toEqual(b.sticks);

    const empty = generatePastelChalk(new Uint8ClampedArray(0), 0, 0, params);
    expect(empty.width).toBe(0);
    expect(empty.sticks.length).toBe(0);
  });
});
