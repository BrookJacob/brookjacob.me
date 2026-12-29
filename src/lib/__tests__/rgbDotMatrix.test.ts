import { describe, it, expect } from 'vitest';
import {
  DEFAULT_HALFTONE_PARAMS,
  applyDotGainCompensation,
  assignOptimalQuadrants,
  buildCompositeSvg,
  buildIntegralRgb,
  buildPlateSvg,
  calculateDotRadius,
  calculateDotRadiusFromTone,
  clampRadiusParams,
  computePrintLayout,
  generateDotMatrix,
  getMinIntraCellSeparation,
  pyRound,
  queryRectAverage,
  rgbToCmyk,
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

describe('upgraded halftone screen-printing engine', () => {
  it('uses round-half-to-even in pyRound', () => {
    expect(pyRound(2.5)).toBe(2);
    expect(pyRound(3.5)).toBe(4);
  });

  it('implements area-linear sqrt sizing and dot-gain pullback compensation', () => {
    expect(calculateDotRadius(0, 0, 10, 1.0, 'area-linear', 0)).toBe(0);
    expect(calculateDotRadius(255, 0, 10, 1.0, 'area-linear', 0)).toBeCloseTo(10, 6);

    // At 25% tone, radius-linear -> 2.5, area-linear -> sqrt(0.25)*10 = 5.0 (area = 25%!)
    const areaR = calculateDotRadiusFromTone(0.25, 0, 10, 1.0, 'area-linear', 0);
    const linearR = calculateDotRadiusFromTone(0.25, 0, 10, 1.0, 'radius-linear', 0);
    expect(areaR).toBeCloseTo(5.0, 5);
    expect(linearR).toBeCloseTo(2.5, 5);

    // Dot gain compensation preserves 0 and 1, pulls midtone 0.5 down by gain%
    expect(applyDotGainCompensation(0, 15)).toBe(0);
    expect(applyDotGainCompensation(1, 15)).toBe(1);
    expect(applyDotGainCompensation(0.5, 15)).toBeCloseTo(0.35, 6);
  });

  it('converts RGB to CMYK with configurable GCR black generation', () => {
    // Pure white -> 0 ink
    expect(rgbToCmyk(255, 255, 255, 0.7)).toEqual([0, 0, 0, 0]);
    // Pure black -> full K
    expect(rgbToCmyk(0, 0, 0, 1.0)).toEqual([0, 0, 0, 1]);
    // Neutral mid-gray with GCR=0 vs GCR=1
    const noGcr = rgbToCmyk(128, 128, 128, 0);
    const fullGcr = rgbToCmyk(128, 128, 128, 1);
    expect(noGcr[3]).toBe(0);
    expect(noGcr[0]).toBeGreaterThan(0.45);
    expect(fullGcr[3]).toBeCloseTo(1 - 128 / 255, 4);
    expect(fullGcr[0]).toBeCloseTo(0, 4);
  });

  it('clamps maxRadius relative to gridSpacing unless allowOverlap is enabled', () => {
    const guarded = clampRadiusParams(10, 0, 20, false);
    expect(guarded.maxCap).toBe(5);
    expect(guarded.maxRadius).toBe(5);

    const overlap = clampRadiusParams(10, 0, 25, true);
    expect(overlap.maxCap).toBe(50);
    expect(overlap.maxRadius).toBe(25);

    expect(getMinIntraCellSeparation(20, 0.8, 'triangle')).toBeCloseTo(16, 6);
    expect(getMinIntraCellSeparation(20, 0.8, 'subsample')).toBeCloseTo(8, 6);
    expect(getMinIntraCellSeparation(20, 0.8, 'angled-grid')).toBeCloseTo(20, 6);
  });

  it('integral image queryRectAverage matches naive pixel averaging exactly', () => {
    const w = 31;
    const h = 23;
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
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let y = 5; y < 19; y++) {
      for (let x = 3; x < 24; x++) {
        const i = (y * w + x) * 4;
        rSum += pixels[i];
        gSum += pixels[i + 1];
        bSum += pixels[i + 2];
        count++;
      }
    }
    const [r, g, b] = queryRectAverage(integral, 3, 5, 24, 19);
    expect(r).toBeCloseTo(rSum / count, 8);
    expect(g).toBeCloseTo(gSum / count, 8);
    expect(b).toBeCloseTo(bSum / count, 8);
  });

  it('assigns 3 distinct optimal quadrants and honors scaleFactor in sub-sample mode', () => {
    const [qR, qG, qB] = assignOptimalQuadrants([
      [10, 240, 10],
      [250, 20, 10],
      [10, 20, 245],
      [100, 100, 100],
    ]);
    expect([qR, qG, qB]).toEqual([1, 0, 2]);
    expect(new Set([qR, qG, qB]).size).toBe(3);

    const tie = assignOptimalQuadrants([
      [128, 128, 128],
      [128, 128, 128],
      [128, 128, 128],
      [128, 128, 128],
    ]);
    expect(new Set(tie).size).toBe(3);
  });

  it('generates choked White Underbase plate in RGB mode', () => {
    const red = makeSolidImage(80, 80, 255, 0, 0);
    const resNoChoke = generateDotMatrix(red, 80, 80, {
      ...DEFAULT_HALFTONE_PARAMS,
      colorModel: 'rgb',
      placementMode: 'triangle',
      whiteUnderbase: true,
      underbaseChokeMm: 0,
      printWidthIn: 4, // 20 px/in -> 0.787 px/mm
    });
    const resChoked = generateDotMatrix(red, 80, 80, {
      ...DEFAULT_HALFTONE_PARAMS,
      colorModel: 'rgb',
      placementMode: 'triangle',
      whiteUnderbase: true,
      underbaseChokeMm: 0.6,
      printWidthIn: 4,
    });

    expect(resNoChoke.channelOrder).toEqual(['w', 'r', 'g', 'b']);
    expect(resChoked.channels.w!.radius[0]).toBeLessThan(resNoChoke.channels.w!.radius[0]);
  });

  it('enforces mesh count preflight drop and clamp policies accurately', () => {
    // 600px at 8in wide -> ~2.95 px/mm, so 110-mesh 0.55mm min dot diameter is ~1.62px (0.81px radius)
    const faint = makeSolidImage(600, 100, 253, 253, 253);
    const base = {
      ...DEFAULT_HALFTONE_PARAMS,
      colorModel: 'cmyk' as const,
      placementMode: 'angled-grid' as const,
      meshCount: 110 as const, // 0.55 mm min dot diameter
      printWidthIn: 8,
      dotGainPercent: 0,
    };

    const kept = generateDotMatrix(faint, 600, 100, { ...base, minDotPolicy: 'keep' });
    const dropped = generateDotMatrix(faint, 600, 100, { ...base, minDotPolicy: 'drop' });
    const clamped = generateDotMatrix(faint, 600, 100, { ...base, minDotPolicy: 'clamp' });

    expect(kept.preflight.subPrintableCount).toBeGreaterThan(0);
    expect(dropped.preflight.droppedCount).toBe(kept.preflight.subPrintableCount);
    expect(dropped.activeDotCount).toBeLessThan(kept.activeDotCount);
    expect(clamped.preflight.clampedCount).toBe(kept.preflight.subPrintableCount);
    expect(clamped.preflight.minDotDiameterMm).toBeGreaterThanOrEqual(0.54);
  });

  it('produces deterministic stochastic jitter and rotated ellipse SVG primitives', () => {
    const gray = makeSolidImage(60, 60, 128, 128, 128);
    const params = {
      ...DEFAULT_HALFTONE_PARAMS,
      dotShape: 'ellipse' as const,
      jitterPercent: 50,
    };
    const run1 = generateDotMatrix(gray, 60, 60, params);
    const run2 = generateDotMatrix(gray, 60, 60, params);
    const noJitter = generateDotMatrix(gray, 60, 60, { ...params, jitterPercent: 0 });

    expect(Array.from(run1.channels.c!.x)).toEqual(Array.from(run2.channels.c!.x));
    expect(Array.from(run1.channels.c!.x)).not.toEqual(Array.from(noJitter.channels.c!.x));

    const plateSvg = buildPlateSvg(run1, 'c', { polarity: 'positive' });
    expect(plateSvg).toContain('<ellipse');
    expect(plateSvg).toContain('transform="rotate(15');
  });

  it('supports transparency sheet presets, mirror exposure, staggered labels, and step wedge', () => {
    const img = makeSolidImage(80, 60, 180, 60, 200);
    const res = generateDotMatrix(img, 80, 60, DEFAULT_HALFTONE_PARAMS);

    const layout = computePrintLayout({
      srcWidth: 80,
      srcHeight: 60,
      physicalWidth: 8,
      unit: 'in',
      dpi: 300,
      registrationMarks: true,
      marginValue: 0.5,
      sheetPreset: 'letter',
      mirrorForExposure: true,
      staggeredLabels: true,
      exposureStepWedge: true,
    });

    // Landscape 8x6 artwork auto-orients Letter sheet to 11x8.5 in (3300 x 2550 px @ 300 DPI)
    expect(layout.fitsOnSheet).toBe(true);
    expect(layout.canvasWidthPx).toBe(3300);
    expect(layout.canvasHeightPx).toBe(2550);
    expect(layout.wedgeRect).not.toBeNull();

    const plate0 = buildPlateSvg(res, 'y', { polarity: 'positive', layout, plateIndex: 0, plateCount: 4 });
    const plate2 = buildPlateSvg(res, 'c', { polarity: 'positive', layout, plateIndex: 2, plateCount: 4 });
    expect(plate0).toContain('data-mirrored="true"');
    expect(plate0).toContain('scale(-1 1)');
    expect(plate0).toContain('id="exposure-step-wedge"');
    expect(plate0).toContain('MIRRORED');

    // Staggered labels must sit at distinct X positions
    const x0 = plate0.match(/<g id="plate-label"><text x="([\d.]+)"/)?.[1];
    const x2 = plate2.match(/<g id="plate-label"><text x="([\d.]+)"/)?.[1];
    expect(x0).toBeDefined();
    expect(x2).toBeDefined();
    expect(Number(x2)).toBeGreaterThan(Number(x0));

    const compSvg = buildCompositeSvg(res, {
      blendMode: 'spectral-km',
      substrateHex: '#faf8f5',
      inkColors: DEFAULT_HALFTONE_PARAMS.inkColors,
      inkThickness: 1.0,
      alphaEnabled: false,
      opacityPercent: 85,
      layout,
    });
    expect(compSvg).toContain('mix-blend-mode:multiply');
  });

  it('enforces TAC limit in CMYK triangle/subsample and wires gamma, jitter, angles, and radius in FM stochastic', () => {
    const richDark = makeSolidImage(64, 64, 20, 20, 20);
    const highTac = generateDotMatrix(richDark, 64, 64, {
      ...DEFAULT_HALFTONE_PARAMS,
      colorModel: 'cmyk',
      placementMode: 'triangle',
      gcrAmount: 0,
      tacLimitPercent: 400,
    });
    const lowTac = generateDotMatrix(richDark, 64, 64, {
      ...DEFAULT_HALFTONE_PARAMS,
      colorModel: 'cmyk',
      placementMode: 'triangle',
      gcrAmount: 0,
      tacLimitPercent: 180,
    });
    expect(lowTac.preflight.peakInkCoveragePct).toBeLessThanOrEqual(185);
    expect(lowTac.preflight.peakInkCoveragePct).toBeLessThan(highTac.preflight.peakInkCoveragePct);
    expect(lowTac.channels.c!.radius[0]).toBeLessThan(highTac.channels.c!.radius[0]);

    const midGray = makeSolidImage(80, 80, 128, 128, 128);
    const fmBase = {
      ...DEFAULT_HALFTONE_PARAMS,
      colorModel: 'cmyk' as const,
      placementMode: 'fm-stochastic' as const,
      angles: { ...DEFAULT_HALFTONE_PARAMS.angles, c: 25 },
    };
    const fmLowGamma = generateDotMatrix(midGray, 80, 80, { ...fmBase, gamma: 0.5 });
    const fmHighGamma = generateDotMatrix(midGray, 80, 80, { ...fmBase, gamma: 2.2 });
    expect(fmLowGamma.activeDotCount).toBeGreaterThan(fmHighGamma.activeDotCount);
    expect(fmLowGamma.channels.c!.angleDeg).toBe(25);

    const fmNoJitter = generateDotMatrix(midGray, 80, 80, { ...fmBase, jitterPercent: 0 });
    const fmMaxJitter = generateDotMatrix(midGray, 80, 80, { ...fmBase, jitterPercent: 100 });
    expect(Array.from(fmNoJitter.channels.c!.x)).not.toEqual(Array.from(fmMaxJitter.channels.c!.x));
  });
});
