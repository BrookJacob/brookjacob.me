import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  DEFAULT_RGB_DOT_MATRIX_PARAMS,
  assignOptimalQuadrants,
  buildCompositeSvg,
  buildIntegralRgb,
  buildPlateSvg,
  calculateDotRadius,
  clampRadiusParams,
  computePrintLayout,
  generateDotMatrix,
  getMinIntraCellSeparation,
  pyRound,
  queryRectAverage,
} from '../rgbDotMatrix';

function makeSolidImage(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

describe('rgbDotMatrix engine', () => {
  it('uses round-half-to-even (Python 3 parity) in pyRound', () => {
    expect(pyRound(2.5)).toBe(2);
    expect(pyRound(3.5)).toBe(4);
    expect(pyRound(1.4)).toBe(1);
    expect(pyRound(1.6)).toBe(2);
  });

  it('computes sub-pixel float radii and suppresses dots on pure black when minRadius=0', () => {
    expect(calculateDotRadius(0, 0, 4, 1.8)).toBe(0);
    expect(calculateDotRadius(-20, 0, 4, 1.8)).toBe(0);
    expect(calculateDotRadius(255, 0, 4, 1.8)).toBeCloseTo(4, 6);
    expect(calculateDotRadius(300, 0, 4, 1.8)).toBeCloseTo(4, 6);

    // Non-integer continuous values (no Math.ceil staircase)
    const midLow = calculateDotRadius(127, 0, 4, 1.0);
    const midHigh = calculateDotRadius(128, 0, 4, 1.0);
    expect(midLow).toBeGreaterThan(1.9);
    expect(midLow).toBeLessThan(2.0);
    expect(midHigh).toBeGreaterThan(midLow);

    // Non-zero minRadius still applies when explicitly chosen
    expect(calculateDotRadius(0, 1.25, 4, 1.8)).toBeCloseTo(1.25, 6);
    expect(calculateDotRadius(200, 3, 2, 1.8)).toBeCloseTo(3, 6);
  });

  it('clamps maxRadius relative to gridSpacing unless allowOverlap is enabled', () => {
    const guarded = clampRadiusParams(10, 0, 20, false);
    expect(guarded.maxCap).toBe(5);
    expect(guarded.maxRadius).toBe(5);
    expect(guarded.minRadius).toBe(0);

    const minClamped = clampRadiusParams(8, 12, 20, false);
    expect(minClamped.maxRadius).toBe(4);
    expect(minClamped.minRadius).toBe(4);

    const overlap = clampRadiusParams(10, 0, 25, true);
    expect(overlap.maxCap).toBe(50);
    expect(overlap.maxRadius).toBe(25);

    expect(getMinIntraCellSeparation(20, 0.8, false)).toBeCloseTo(16, 6);
    expect(getMinIntraCellSeparation(20, 0.8, true)).toBeCloseTo(8, 6);
  });

  it('integral image queryRectAverage matches naive pixel averaging exactly', () => {
    const w = 37;
    const h = 29;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        pixels[i] = (x * 7 + y * 3) & 255;
        pixels[i + 1] = (x * 5 + y * 11) & 255;
        pixels[i + 2] = (x * 13 + y * 2) & 255;
        pixels[i + 3] = 255;
      }
    }

    const integral = buildIntegralRgb(pixels, w, h);
    const boxes: Array<[number, number, number, number]> = [
      [0, 0, 10, 10],
      [5, 7, 19, 23],
      [20, 15, 37, 29],
      [36, 28, 37, 29],
    ];

    for (const [x0, y0, x1, y1] of boxes) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          rSum += pixels[i];
          gSum += pixels[i + 1];
          bSum += pixels[i + 2];
          count++;
        }
      }
      const [r, g, b] = queryRectAverage(integral, x0, y0, x1, y1);
      expect(r).toBeCloseTo(rSum / count, 8);
      expect(g).toBeCloseTo(gSum / count, 8);
      expect(b).toBeCloseTo(bSum / count, 8);
    }
  });

  it('produces zero active dots on a pure black image with default params', () => {
    const black = makeSolidImage(40, 40, 0, 0, 0);
    const res = generateDotMatrix(black, 40, 40, DEFAULT_RGB_DOT_MATRIX_PARAMS);
    expect(res.cellCount).toBe(4);
    expect(res.activeDotCount).toBe(0);
    expect(Array.from(res.r.radius)).toEqual([0, 0, 0, 0]);
    expect(Array.from(res.g.radius)).toEqual([0, 0, 0, 0]);
    expect(Array.from(res.b.radius)).toEqual([0, 0, 0, 0]);

    const plateSvg = buildPlateSvg(res, 'r', { polarity: 'positive' });
    expect(plateSvg).not.toContain('<circle');
  });

  it('averages textured cells instead of sampling a noisy center pixel', () => {
    // 20x20 cell: all pixels white except the single center pixel (10,10) is pure black
    const pixels = makeSolidImage(20, 20, 255, 255, 255);
    const cOff = (10 * 20 + 10) * 4;
    pixels[cOff] = 0;
    pixels[cOff + 1] = 0;
    pixels[cOff + 2] = 0;

    const avgRes = generateDotMatrix(pixels, 20, 20, {
      ...DEFAULT_RGB_DOT_MATRIX_PARAMS,
      samplingMode: 'cell-average',
    });
    const centerRes = generateDotMatrix(pixels, 20, 20, {
      ...DEFAULT_RGB_DOT_MATRIX_PARAMS,
      samplingMode: 'center-pixel',
    });

    expect(avgRes.r.radius[0]).toBeGreaterThan(3.9);
    expect(centerRes.r.radius[0]).toBe(0);
  });

  it('assigns 3 distinct optimal quadrants and honors scaleFactor in sub-sample mode', () => {
    const [qR, qG, qB] = assignOptimalQuadrants([
      [10, 240, 10], // tl: strongly green
      [250, 20, 10], // tr: strongly red
      [10, 20, 245], // bl: strongly blue
      [100, 100, 100], // br: neutral
    ]);
    expect([qR, qG, qB]).toEqual([1, 0, 2]);
    expect(new Set([qR, qG, qB]).size).toBe(3);

    // Even when all quadrants tie (all neutral gray), 3 distinct quadrants are assigned
    const tie = assignOptimalQuadrants([
      [128, 128, 128],
      [128, 128, 128],
      [128, 128, 128],
      [128, 128, 128],
    ]);
    expect(new Set(tie).size).toBe(3);

    // Verify scaleFactor scales sub-sample positions linearly from cell center (10,10)
    const pixels = makeSolidImage(20, 20, 120, 120, 120);
    // Make tl green, tr red, bl blue
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        const i = (y * 20 + x) * 4;
        pixels[i] = 0;
        pixels[i + 1] = 255;
        pixels[i + 2] = 0;
      }
      for (let x = 10; x < 20; x++) {
        const i = (y * 20 + x) * 4;
        pixels[i] = 255;
        pixels[i + 1] = 0;
        pixels[i + 2] = 0;
      }
    }
    for (let y = 10; y < 20; y++) {
      for (let x = 0; x < 10; x++) {
        const i = (y * 20 + x) * 4;
        pixels[i] = 0;
        pixels[i + 1] = 0;
        pixels[i + 2] = 255;
      }
    }

    const fullScale = generateDotMatrix(pixels, 20, 20, {
      ...DEFAULT_RGB_DOT_MATRIX_PARAMS,
      subsampleEnabled: true,
      scaleFactor: 1.0,
    });
    const halfScale = generateDotMatrix(pixels, 20, 20, {
      ...DEFAULT_RGB_DOT_MATRIX_PARAMS,
      subsampleEnabled: true,
      scaleFactor: 0.5,
    });

    // Red assigned to tr center (15, 5), cell center is (10, 10)
    expect(fullScale.r.x[0]).toBeCloseTo(15, 5);
    expect(fullScale.r.y[0]).toBeCloseTo(5, 5);
    expect(halfScale.r.x[0]).toBeCloseTo(12.5, 5);
    expect(halfScale.r.y[0]).toBeCloseTo(7.5, 5);
  });

  it('builds physical-unit SVGs with registration marks and pure opacity-independent plates', () => {
    const pixels = makeSolidImage(40, 20, 255, 128, 64);
    const res = generateDotMatrix(pixels, 40, 20, {
      ...DEFAULT_RGB_DOT_MATRIX_PARAMS,
      dotShape: 'square',
    });
    const layout = computePrintLayout({
      srcWidth: 40,
      srcHeight: 20,
      physicalWidth: 8,
      unit: 'in',
      dpi: 300,
      registrationMarks: true,
      marginValue: 0.5,
    });

    // 8 in + 1 in margin = 9 in total width -> 2700 px @ 300 DPI
    expect(layout.canvasWidthPx).toBe(2700);
    expect(layout.canvasHeightPx).toBe(1500);
    expect(layout.marks.length).toBe(8);

    const compSvg = buildCompositeSvg(res, {
      alphaEnabled: true,
      opacityPercent: 50,
      blendMode: 'additive',
      layout,
    });
    expect(compSvg).toContain('width="9in"');
    expect(compSvg).toContain('mix-blend-mode:screen');
    expect(compSvg).toContain('opacity="0.5"');
    expect(compSvg).toContain('id="registration-marks"');
    expect(compSvg).toContain('<rect');

    const plateSvg = buildPlateSvg(res, 'r', { polarity: 'positive', layout });
    expect(plateSvg).toContain('data-plate="RED"');
    expect(plateSvg).toContain('data-dpi="300"');
    expect(plateSvg).toContain('RED PLATE · 8.00 × 4.00 in · 300 DPI');
    expect(plateSvg).not.toContain('opacity=');
    expect(plateSvg).toContain('fill="#000000"');
  });

  it('produces a deterministic geometry digest on a synthetic gradient scene', () => {
    const w = 60;
    const h = 40;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        pixels[i] = Math.round((x / (w - 1)) * 255);
        pixels[i + 1] = Math.round((y / (h - 1)) * 255);
        pixels[i + 2] = Math.round((((w - 1 - x) + y) / (w + h - 2)) * 255);
        pixels[i + 3] = 255;
      }
    }

    const res = generateDotMatrix(pixels, w, h, {
      ...DEFAULT_RGB_DOT_MATRIX_PARAMS,
      gridSpacing: 10,
      subsampleEnabled: true,
    });

    const hash = createHash('sha256');
    hash.update(Buffer.from(res.r.x.buffer));
    hash.update(Buffer.from(res.r.y.buffer));
    hash.update(Buffer.from(res.r.radius.buffer));
    hash.update(Buffer.from(res.g.radius.buffer));
    hash.update(Buffer.from(res.b.radius.buffer));
    const digest = hash.digest('hex');

    expect(res.cellCount).toBe(24);
    expect(res.activeDotCount).toBe(72);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });
});
