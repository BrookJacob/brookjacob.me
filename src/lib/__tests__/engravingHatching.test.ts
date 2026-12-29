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
});
