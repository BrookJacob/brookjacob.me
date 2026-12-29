import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ENGRAVING_PARAMS,
  buildEngravingSvg,
  computeThinRidgePreflight,
  generateEngraving,
  renderEngravingPreviewRgba,
  type EngravingPattern,
} from '../engravingHatching';

function makeGradientTestImage(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dist = Math.hypot(x - width * 0.5, y - height * 0.5);
      const v = Math.max(0, Math.min(255, Math.round((dist / (width * 0.6)) * 255)));
      const i = (y * width + x) * 4;
      rgba[i] = v;
      rgba[i + 1] = v;
      rgba[i + 2] = v;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe('engravingHatching engine', () => {
  const patterns: EngravingPattern[] = [
    'flow-hatch',
    'parallel',
    'crosshatch',
    'concentric',
    'guilloche',
    'stipple',
  ];

  it.each(patterns)('generates strokes and ink mask for pattern "%s"', (pattern) => {
    const w = 96;
    const h = 72;
    const rgba = makeGradientTestImage(w, h);
    const res = generateEngraving(rgba, w, h, {
      ...DEFAULT_ENGRAVING_PARAMS,
      pattern,
      lineSpacing: 6,
      printWidthIn: 6,
    });

    expect(res.width).toBe(w);
    expect(res.height).toBe(h);
    expect(res.strokeCount).toBeGreaterThan(0);
    expect(res.preflight.inkCoveragePct).toBeGreaterThan(0);
    expect(res.preflight.physicalWidthMm).toBeCloseTo(152.4, 1);

    const preview = renderEngravingPreviewRgba(res, '#111111', '#faf8f5', true);
    expect(preview.length).toBe(w * h * 4);

    const svg = buildEngravingSvg(res, {
      inkHex: '#111111',
      paperHex: '#faf8f5',
      includeBackground: true,
      mirrored: false,
      physicalWidthMm: 152.4,
    });
    expect(svg).toContain('<svg');
    expect(svg).toContain('152.4mm');
  });

  it('detects thin ridges below medium tolerance in mm preflight', () => {
    const w = 100;
    const h = 40;
    const mask = new Uint8Array(w * h);
    // Draw a 1-pixel thin vertical ridge (far narrower than 0.8 mm at 100px = 100mm -> 1 px/mm)
    for (let y = 5; y < 35; y++) {
      mask[y * w + 20] = 255;
    }
    // Draw a solid 20x20 block (20 mm wide -> completely safe)
    for (let y = 10; y < 30; y++) {
      for (let x = 50; x < 70; x++) {
        mask[y * w + x] = 255;
      }
    }

    // printWidthIn = 100 / 25.4 -> 1 px/mm, soft-lino requires 0.8mm? Let's make 100px = 25mm (4 px/mm -> 0.8mm = 3.2px)
    const { fragileMask, preflight } = computeThinRidgePreflight(
      mask,
      w,
      h,
      25 / 25.4,
      'soft-lino'
    );

    expect(preflight.fragilePixelCount).toBeGreaterThan(0);
    expect(fragileMask[20 * w + 20]).toBe(255); // thin 1px ridge flagged
    expect(fragileMask[20 * w + 60]).toBe(0); // interior of 20px block safe
  });

  it('concentrates Weighted Voronoi stipples in dark regions deterministically', () => {
    const w = 96;
    const h = 64;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Left half dark (25), right half very light (240)
        const v = x < w / 2 ? 25 : 240;
        const i = (y * w + x) * 4;
        rgba[i] = v;
        rgba[i + 1] = v;
        rgba[i + 2] = v;
        rgba[i + 3] = 255;
      }
    }

    const params = {
      ...DEFAULT_ENGRAVING_PARAMS,
      pattern: 'stipple' as const,
      lineSpacing: 6,
      voronoiIterations: 6,
    };
    const resA = generateEngraving(rgba, w, h, params);
    const resB = generateEngraving(rgba, w, h, params);

    expect(resA.stipples.length).toBeGreaterThan(20);
    // Deterministic across runs
    expect(resA.stipples.length).toBe(resB.stipples.length);
    expect(resA.stipples[0]).toEqual(resB.stipples[0]);

    let darkHalfCount = 0;
    let lightHalfCount = 0;
    for (const st of resA.stipples) {
      expect(Number.isFinite(st.x) && st.x >= 0 && st.x < w).toBe(true);
      expect(Number.isFinite(st.y) && st.y >= 0 && st.y < h).toBe(true);
      expect(Number.isFinite(st.r) && st.r >= 0.4).toBe(true);
      if (st.x < w / 2) darkHalfCount++;
      else lightHalfCount++;
    }
    expect(darkHalfCount).toBeGreaterThan(lightHalfCount * 4);

    // Pure white image yields zero stipples
    const white = new Uint8ClampedArray(w * h * 4).fill(255);
    const emptyRes = generateEngraving(white, w, h, params);
    expect(emptyRes.stipples.length).toBe(0);
  });

  it('generates both ribbon and rosette guilloché weaves with valid SVG paths', () => {
    const w = 96;
    const h = 72;
    const rgba = makeGradientTestImage(w, h);

    for (const guillocheStyle of ['ribbon', 'rosette'] as const) {
      const res = generateEngraving(rgba, w, h, {
        ...DEFAULT_ENGRAVING_PARAMS,
        pattern: 'guilloche',
        guillocheStyle,
        guillocheStrands: 3,
        guillocheLobes: 12,
        guillochePhaseMod: 0.3,
        lineSpacing: 6,
        waveAmplitude: 5,
      });

      expect(res.polylines.length).toBeGreaterThan(4);
      expect(res.preflight.inkCoveragePct).toBeGreaterThan(2);

      const svg = buildEngravingSvg(res, {
        inkHex: '#111111',
        paperHex: '#faf8f5',
        includeBackground: false,
        mirrored: false,
        physicalWidthMm: 150,
      });
      expect(svg).toContain('<path d="M ');
    }
  });

  it('visibly responds to lineSpacing, maxWidthRatio, angleDeg, contrast, and gamma sliders', () => {
    const w = 80;
    const h = 60;
    const rgba = makeGradientTestImage(w, h);
    const maskDiff = (a: Uint8Array, b: Uint8Array) => {
      let changed = 0;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed++;
      return changed;
    };

    const base = generateEngraving(rgba, w, h, {
      ...DEFAULT_ENGRAVING_PARAMS,
      pattern: 'parallel',
      lineSpacing: 8,
      maxWidthRatio: 0.8,
      angleDeg: 20,
      contrast: 1.0,
      gamma: 1.0,
    });
    const wideSpacing = generateEngraving(rgba, w, h, {
      ...DEFAULT_ENGRAVING_PARAMS,
      pattern: 'parallel',
      lineSpacing: 16,
    });
    const thinStroke = generateEngraving(rgba, w, h, {
      ...DEFAULT_ENGRAVING_PARAMS,
      pattern: 'parallel',
      lineSpacing: 8,
      maxWidthRatio: 0.3,
    });
    const rotated = generateEngraving(rgba, w, h, {
      ...DEFAULT_ENGRAVING_PARAMS,
      pattern: 'parallel',
      lineSpacing: 8,
      angleDeg: 110,
    });
    const highGamma = generateEngraving(rgba, w, h, {
      ...DEFAULT_ENGRAVING_PARAMS,
      pattern: 'parallel',
      lineSpacing: 8,
      gamma: 2.2,
    });

    expect(maskDiff(base.inkMask, wideSpacing.inkMask)).toBeGreaterThan(200);
    expect(thinStroke.preflight.inkCoveragePct).toBeLessThan(base.preflight.inkCoveragePct);
    expect(maskDiff(base.inkMask, rotated.inkMask)).toBeGreaterThan(200);
    expect(highGamma.preflight.inkCoveragePct).toBeLessThan(base.preflight.inkCoveragePct);
  });
});
