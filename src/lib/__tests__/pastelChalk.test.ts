import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PASTEL_PARAMS,
  NEOCOLOR_II_30_SET,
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
    expect(res.sticks.length).toBeGreaterThan(0);
    expect(res.sticks.length).toBeLessThanOrEqual(12);
    expect(res.preflight.strokeCount).toBeGreaterThan(40);
    expect(res.preflight.pigmentCoveragePct).toBeGreaterThan(25);

    // Every stick must come strictly from the Caran d'Ache Neocolor II Box of 30
    const neocolorByCode = new Map(NEOCOLOR_II_30_SET.map((s) => [s.code, s]));
    for (const st of res.sticks) {
      const def = neocolorByCode.get(st.code);
      expect(def).toBeDefined();
      expect(st.name).toBe(def!.name);
      expect(st.hex).toBe(def!.hex);
    }

    // Coverage sums to ~100%
    const totalPct = res.sticks.reduce((acc, s) => acc + s.coveragePct, 0);
    expect(totalPct).toBeGreaterThan(98);
    expect(totalPct).toBeLessThan(102);

    for (const vm of viewModes) {
      const buf = renderPastelViewRgba(res, vm, DEFAULT_PASTEL_PARAMS.paperHex);
      expect(buf.length).toBe(w * h * 4);
    }

    const notes = buildPastelRecipeNotes('landscape', { ...DEFAULT_PASTEL_PARAMS, medium }, res);
    expect(notes).toContain('PASTEL & CHALK STUDIO SHEET');
    expect(notes).toContain("CARAN D'ACHE NEOCOLOR II · BOX OF 30 (7500.330)");
  });

  it('contains all 30 unique Caran dAche Neocolor II sticks and respects disabledStickCodes', () => {
    expect(NEOCOLOR_II_30_SET.length).toBe(30);
    const uniqueCodes = new Set(NEOCOLOR_II_30_SET.map((s) => s.code));
    expect(uniqueCodes.size).toBe(30);

    const w = 64;
    const h = 48;
    const rgba = makeColorTestImage(w, h);
    const excluded = ['009', '140', '035', '160'];
    const res = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      stickCount: 16,
      disabledStickCodes: excluded,
    });

    for (const st of res.sticks) {
      expect(excluded).not.toContain(st.code);
    }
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

  it('visibly responds to paper tooth, grain scale, paper tone, chalkiness, and vibrancy sliders', () => {
    const w = 72;
    const h = 54;
    const rgba = makeColorTestImage(w, h);
    const meanRgbDiff = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => {
      let sum = 0;
      const pixels = a.length / 4;
      for (let i = 0; i < a.length; i += 4) {
        sum += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
      }
      return sum / pixels;
    };

    const smoothTooth = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      toothStrength: 0,
    });
    const heavyTooth = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      toothStrength: 1.0,
    });
    expect(meanRgbDiff(smoothTooth.compositeRgba, heavyTooth.compositeRgba)).toBeGreaterThan(8);
    expect(heavyTooth.preflight.paperShowThroughPct).toBeGreaterThan(
      smoothTooth.preflight.paperShowThroughPct
    );

    const fineScale = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      toothStrength: 0.85,
      paperScale: 0.6,
    });
    const coarseScale = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      toothStrength: 0.85,
      paperScale: 2.2,
    });
    expect(meanRgbDiff(fineScale.compositeRgba, coarseScale.compositeRgba)).toBeGreaterThan(6);

    const lightPaper = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      toothStrength: 0.8,
      paperHex: '#f5efe3',
    });
    const darkPaper = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      toothStrength: 0.8,
      paperHex: '#2c3138',
    });
    expect(meanRgbDiff(lightPaper.compositeRgba, darkPaper.compositeRgba)).toBeGreaterThan(15);

    const crispChalk = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      chalkiness: 0,
    });
    const dustyChalk = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      chalkiness: 1.0,
    });
    expect(meanRgbDiff(crispChalk.compositeRgba, dustyChalk.compositeRgba)).toBeGreaterThan(5);

    const mutedVib = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      vibrancy: 0.6,
    });
    const vividVib = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      vibrancy: 1.6,
    });
    expect(meanRgbDiff(mutedVib.compositeRgba, vividVib.compositeRgba)).toBeGreaterThan(8);

    // Fast-tier compositing re-renders toned paper & oil impasto relief without re-running stroke synthesis
    const oilRes = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'oil-pastel',
      toothStrength: 0.7,
      impastoRelief: 0,
      paperHex: '#f1ece1',
    });
    const fastDarkPaper = renderPastelViewRgba(oilRes, 'composite', '#2a2e34', {
      toothStrength: 0.7,
      impastoRelief: 0,
    });
    const fastHighRelief = renderPastelViewRgba(oilRes, 'composite', '#f1ece1', {
      toothStrength: 0.7,
      impastoRelief: 1.0,
    });
    expect(meanRgbDiff(oilRes.compositeRgba, fastDarkPaper)).toBeGreaterThan(8);
    expect(meanRgbDiff(oilRes.compositeRgba, fastHighRelief)).toBeGreaterThan(4);
  });
});
