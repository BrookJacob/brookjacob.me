import { describe, expect, it } from 'vitest';
import { rgbToLab } from '../colorMath';
import {
  DEFAULT_PASTEL_PARAMS,
  NEOCOLOR_II_30_SET,
  PASTEL_FORM_MODE_OPTIONS,
  applyWetBrushSimulation,
  buildPaperHeightmap,
  buildPastelRecipeNotes,
  compositePastelSurface,
  compositePastelSurfaceRect,
  computeLayerDiminishingReturns,
  generatePastelChalk,
  getPaperToothCapacity,
  getPastelFormModeLabel,
  isValidPastelFormMode,
  renderPastelViewRectRgba,
  renderPastelViewRgba,
  resolveEffectiveStickAngleDeg,
  resolvePhysicalStrokeMetrics,
  sampleToothFillHeatmapRgb,
  type PastelEngineCache,
  type PastelFormMode,
  type PastelMedium,
  type PastelPaperType,
  type PastelProgressFrame,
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
  const media: PastelMedium[] = ['soft-pastel', 'neocolor-ii', 'oil-pastel'];
  const paperTypes: PastelPaperType[] = ['laid', 'sanded', 'cold-press', 'canvas'];
  const viewModes: PastelViewMode[] = [
    'composite',
    'wet-wash',
    'paper-tooth',
    'tooth-fill',
    'stroke-flow',
    'stick-map',
  ];

  it.each(media)('synthesizes strokes, sticks, and all views for "%s"', (medium) => {
    const w = 96;
    const h = 72;
    const rgba = makeColorTestImage(w, h);
    const res = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium,
      physicalScaleLock: false,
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
      medium: 'soft-pastel',
      waterWash: 0,
      chalkiness: 0,
    });
    const dustyChalk = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'soft-pastel',
      waterWash: 0,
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

  it('renders exact listed stick hex values when trueStickColor is enabled across soft and oil modes', () => {
    const w = 48;
    const h = 48;
    // Solid Ultramarine (#24499A -> 36, 73, 154) image
    const ultramarine = NEOCOLOR_II_30_SET.find((s) => s.code === '140')!;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = ultramarine.r;
      rgba[i + 1] = ultramarine.g;
      rgba[i + 2] = ultramarine.b;
      rgba[i + 3] = 255;
    }

    for (const medium of media) {
      const baseParams = {
        ...DEFAULT_PASTEL_PARAMS,
        medium,
        stickCount: 1,
        disabledStickCodes: NEOCOLOR_II_30_SET.filter((s) => s.code !== '140').map((s) => s.code),
        physicalScaleLock: false,
        toothStrength: 0,
        pressure: 1.0,
        smudgeAmount: 0,
        impastoRelief: 0,
        waterWash: 0,
        chalkiness: 1.0,
        vibrancy: 1.6,
      };

      const tuned = generatePastelChalk(rgba, w, h, { ...baseParams, trueStickColor: false });
      const trueHex = generatePastelChalk(rgba, w, h, { ...baseParams, trueStickColor: true });

      // Check covered pixels (depositMap > 0.9)
      let tunedMaxErr = 0;
      let trueMaxErr = 0;
      let checked = 0;
      for (let p = 0; p < w * h; p++) {
        if (trueHex.depositMap[p] < 0.95) continue;
        checked++;
        const j = p * 3;
        tunedMaxErr = Math.max(
          tunedMaxErr,
          Math.abs(tuned.pigmentRgb[j] - ultramarine.r),
          Math.abs(tuned.pigmentRgb[j + 1] - ultramarine.g),
          Math.abs(tuned.pigmentRgb[j + 2] - ultramarine.b)
        );
        trueMaxErr = Math.max(
          trueMaxErr,
          Math.abs(trueHex.pigmentRgb[j] - ultramarine.r),
          Math.abs(trueHex.pigmentRgb[j + 1] - ultramarine.g),
          Math.abs(trueHex.pigmentRgb[j + 2] - ultramarine.b)
        );
      }

      expect(checked).toBeGreaterThan(w * h * 0.5);
      expect(tunedMaxErr).toBeGreaterThan(15);
      expect(trueMaxErr).toBe(0);
    }
  });

  it('preserves second-choice mixing sticks during compaction and drops unused darkest sticks', () => {
    const w = 64;
    const h = 64;
    // Midpoint between 010 Yellow (#FFE000) and 030 Orange (#F68127): RGB(251, 177, 20)
    // Every pixel maps to one primary stick and a distinct 2nd-choice stick (with 0 primary pixels).
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 251;
      rgba[i + 1] = 177;
      rgba[i + 2] = 20;
      rgba[i + 3] = 255;
    }

    const res = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'soft-pastel',
      physicalScaleLock: false,
      stickCount: 30,
      vibrancy: 1.0,
      chalkiness: 0,
      smudgeAmount: 0,
      waterWash: 0,
      toothStrength: 0,
      pressure: 1.0,
      trueStickColor: true,
    });

    // Should retain both the 1st-choice and 2nd-choice mixing stick (2 sticks total),
    // and NOT falsely keep unused darkest stick 009 Black.
    expect(res.sticks.length).toBe(2);
    expect(res.sticks.some((s) => s.code === '009')).toBe(false);
    for (const st of res.sticks) {
      expect(st.coveragePct).toBeGreaterThan(0);
    }
    const totalPct = res.sticks.reduce((acc, s) => acc + s.coveragePct, 0);
    expect(totalPct).toBeGreaterThan(98);
    expect(totalPct).toBeLessThan(102);

    // Verify broken-color layering actually deposited pigment from the second stick (not all identical to stickMap[0])
    const primaryStick = res.sticks[res.stickMap[0]];
    let shiftedPixels = 0;
    for (let p = 0; p < w * h; p++) {
      if (res.depositMap[p] < 0.5) continue;
      const j = p * 3;
      const diff =
        Math.abs(res.pigmentRgb[j] - primaryStick.r) +
        Math.abs(res.pigmentRgb[j + 1] - primaryStick.g) +
        Math.abs(res.pigmentRgb[j + 2] - primaryStick.b);
      if (diff > 5) shiftedPixels++;
    }
    expect(shiftedPixels).toBeGreaterThan(20);
  });

  it('dissolves dry pigment into wet wash, pools into paper valleys, and darkens drying edges', () => {
    const w = 64;
    const h = 64;
    const n = w * h;
    // Alternating vertical valley/peak ridges so pooling into valleys is directly measurable
    const paperHeight = new Float32Array(n);
    const dryPigmentRgb = new Uint8ClampedArray(n * 3);
    const dryDeposit = new Float32Array(n).fill(0.9);
    const wetPigmentRgb = new Uint8ClampedArray(n * 3);
    const wetDeposit = new Float32Array(n);
    const waterMap = new Float32Array(n);
    const wetEdgeRing = new Float32Array(n);
    const impastoHeight = new Float32Array(n).fill(0.6);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        paperHeight[p] = x % 4 < 2 ? 0.15 : 0.85; // valleys vs peaks
        dryPigmentRgb[p * 3] = 36;
        dryPigmentRgb[p * 3 + 1] = 73;
        dryPigmentRgb[p * 3 + 2] = 154;
        // Circular wet puddle in center of canvas
        const dist = Math.hypot(x - 32, y - 32);
        if (dist < 18) {
          waterMap[p] = 0.85;
        }
      }
    }

    applyWetBrushSimulation({
      width: w,
      height: h,
      paperHeight,
      dryPigmentRgb,
      dryDeposit,
      wetPigmentRgb,
      wetDeposit,
      waterMap,
      wetEdgeRing,
      impastoHeight,
      medium: 'neocolor-ii',
      waterLoad: 0.85,
    });

    // Interior valley vs peak wet pigment density
    let valleySum = 0;
    let valleyCount = 0;
    let peakSum = 0;
    let peakCount = 0;
    let edgeRingMax = 0;
    let centerDryMean = 0;
    let centerCount = 0;

    for (let y = 18; y <= 46; y++) {
      for (let x = 18; x <= 46; x++) {
        const p = y * w + x;
        const dist = Math.hypot(x - 32, y - 32);
        if (dist < 12) {
          centerDryMean += dryDeposit[p];
          centerCount++;
          if (paperHeight[p] < 0.3) {
            valleySum += wetDeposit[p];
            valleyCount++;
          } else {
            peakSum += wetDeposit[p];
            peakCount++;
          }
        }
        if (dist >= 14 && dist <= 20) {
          if (wetEdgeRing[p] > edgeRingMax) edgeRingMax = wetEdgeRing[p];
        }
      }
    }

    // Dry pigment dissolved into wet buffer
    expect(centerDryMean / centerCount).toBeLessThan(0.4);
    // Dissolved pigment pooled significantly deeper in valleys than on peaks
    expect(valleySum / valleyCount).toBeGreaterThan((peakSum / peakCount) * 1.15);
    // Drying boundary produces measurable backrun edge darkening
    expect(edgeRingMax).toBeGreaterThan(0.2);
  });

  it('scales stroke width, stroke length, and paper grain physically from drawingWidthIn when physicalScaleLock is on', () => {
    const smallMetrics = resolvePhysicalStrokeMetrics(640, {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: true,
      stickTipWidthMm: 8.65,
      strokeLengthMm: 27,
      drawingWidthIn: 8,
    });
    const largeMetrics = resolvePhysicalStrokeMetrics(640, {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: true,
      stickTipWidthMm: 8.65,
      strokeLengthMm: 27,
      drawingWidthIn: 16,
    });
    const shortStrokeMetrics = resolvePhysicalStrokeMetrics(640, {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: true,
      stickTipWidthMm: 8.65,
      strokeLengthMm: 10,
      drawingWidthIn: 11,
    });
    const longStrokeMetrics = resolvePhysicalStrokeMetrics(640, {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: true,
      stickTipWidthMm: 8.65,
      strokeLengthMm: 50,
      drawingWidthIn: 11,
    });

    // At 8" wide, an 8.65mm stick and 27mm stroke span ~2x as many working pixels as at 16" wide
    expect(smallMetrics.effectiveStrokeWidthPx).toBeCloseTo(largeMetrics.effectiveStrokeWidthPx * 2, 1);
    expect(smallMetrics.effectiveStrokeLengthPx).toBeCloseTo(largeMetrics.effectiveStrokeLengthPx * 2, 1);
    expect(smallMetrics.effectivePaperScale).toBeGreaterThan(largeMetrics.effectivePaperScale * 1.5);

    // Changing strokeLengthMm adjusts stroke length independently of stick contact width
    expect(longStrokeMetrics.effectiveStrokeWidthPx).toBeCloseTo(shortStrokeMetrics.effectiveStrokeWidthPx, 3);
    expect(longStrokeMetrics.effectiveStrokeLengthPx).toBeCloseTo(
      shortStrokeMetrics.effectiveStrokeLengthPx * 5,
      1
    );
    expect(shortStrokeMetrics.strokeLengthMm).toBe(10);
    expect(longStrokeMetrics.strokeLengthMm).toBe(50);

    // Changing strokeLengthMm visibly changes synthesized strokes in physical scale mode
    const w = 72;
    const h = 54;
    const rgba = makeColorTestImage(w, h);
    const shortRes = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: true,
      strokeLengthMm: 6,
      waterWash: 0,
    });
    const longRes = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: true,
      strokeLengthMm: 60,
      waterWash: 0,
    });
    let diffSum = 0;
    for (let i = 0; i < shortRes.compositeRgba.length; i += 4) {
      diffSum +=
        (Math.abs(shortRes.compositeRgba[i] - longRes.compositeRgba[i]) +
          Math.abs(shortRes.compositeRgba[i + 1] - longRes.compositeRgba[i + 1]) +
          Math.abs(shortRes.compositeRgba[i + 2] - longRes.compositeRgba[i + 2])) /
        3;
    }
    expect(diffSum / (w * h)).toBeGreaterThan(2);
    expect(shortRes.preflight.strokeLengthMm).toBe(6);
    expect(longRes.preflight.strokeLengthMm).toBe(60);
    expect(longRes.preflight.effectiveStrokeLengthPx).toBeGreaterThan(
      shortRes.preflight.effectiveStrokeLengthPx * 3
    );
  });

  it('uses calibrated dry and wet swatch profiles for CIELAB matching and rendering', () => {
    const w = 48;
    const h = 48;
    const customDry: [number, number, number] = [44, 132, 118];
    const customWet: [number, number, number] = [20, 96, 84];
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = customDry[0];
      rgba[i + 1] = customDry[1];
      rgba[i + 2] = customDry[2];
      rgba[i + 3] = 255;
    }

    const res = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii',
      physicalScaleLock: false,
      stickCount: 1,
      disabledStickCodes: NEOCOLOR_II_30_SET.filter((s) => s.code !== '171').map((s) => s.code),
      toothStrength: 0,
      pressure: 1.0,
      smudgeAmount: 0,
      waterWash: 0,
      trueStickColor: true,
      calibratedPalette: {
        '171': {
          code: '171',
          dryHex: '#2c8476',
          dryRgb: customDry,
          dryLab: rgbToLab(customDry[0], customDry[1], customDry[2]),
          wetHex: '#146054',
          wetRgb: customWet,
          wetLab: rgbToLab(customWet[0], customWet[1], customWet[2]),
        },
      },
    });

    expect(res.sticks.length).toBe(1);
    expect(res.sticks[0].isCalibrated).toBe(true);
    expect(res.sticks[0].r).toBe(customDry[0]);
    expect(res.sticks[0].wetR).toBe(customWet[0]);
  });

  it('supports overall stroke angle, per-color angle spread, and explicit per-stick angle overrides', () => {
    const w = 64;
    const h = 48;
    // Two-band image: left half Ultramarine (140), right half Yellow (010)
    const ultramarine = NEOCOLOR_II_30_SET.find((s) => s.code === '140')!;
    const yellow = NEOCOLOR_II_30_SET.find((s) => s.code === '010')!;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const st = x < w / 2 ? ultramarine : yellow;
        const i = (y * w + x) * 4;
        rgba[i] = st.r;
        rgba[i + 1] = st.g;
        rgba[i + 2] = st.b;
        rgba[i + 3] = 255;
      }
    }

    const base = {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: false,
      strokeWidth: 6,
      strokeLength: 18,
      contourFollow: 0,
      waterWash: 0,
      stickCount: 2,
      disabledStickCodes: NEOCOLOR_II_30_SET.filter(
        (s) => s.code !== '140' && s.code !== '010'
      ).map((s) => s.code),
    };

    const uniform = generatePastelChalk(rgba, w, h, {
      ...base,
      strokeAngleDeg: 110,
      colorAngleSpreadDeg: 0,
      stickAngles: {},
    });
    const leftPx = Math.floor(h / 2) * w + 8;
    const rightPx = Math.floor(h / 2) * w + (w - 8);
    expect((uniform.flowAngle[leftPx] * 180) / Math.PI).toBeCloseTo(110, 1);
    expect((uniform.flowAngle[rightPx] * 180) / Math.PI).toBeCloseTo(110, 1);

    // Per-color spread separates the two colors by 60° around overall angle 90° -> 60° and 120°
    const spread = generatePastelChalk(rgba, w, h, {
      ...base,
      strokeAngleDeg: 90,
      colorAngleSpreadDeg: 60,
      stickAngles: {},
    });
    const leftDegSpread = (spread.flowAngle[leftPx] * 180) / Math.PI;
    const rightDegSpread = (spread.flowAngle[rightPx] * 180) / Math.PI;
    expect(Math.abs(leftDegSpread - rightDegSpread)).toBeCloseTo(60, 1);

    // Explicit per-stick override locks Ultramarine to 15° even when contourFollow is 1.0
    const overridden = generatePastelChalk(rgba, w, h, {
      ...base,
      contourFollow: 1.0,
      strokeAngleDeg: 90,
      colorAngleSpreadDeg: 0,
      stickAngles: { '140': 15 },
    });
    expect((overridden.flowAngle[leftPx] * 180) / Math.PI).toBeCloseTo(15, 1);
    expect((overridden.flowAngle[rightPx] * 180) / Math.PI).toBeCloseTo(90, 1);

    // Helper matches expected effective angles
    expect(resolveEffectiveStickAngleDeg(0, 2, 90, 60)).toBeCloseTo(60, 1);
    expect(resolveEffectiveStickAngleDeg(1, 2, 90, 60)).toBeCloseTo(120, 1);
    expect(resolveEffectiveStickAngleDeg(0, 2, 90, 60, 15)).toBeCloseTo(15, 1);
  });

  it('streams progressive preview frames across passes and water wash without altering final pixels', () => {
    const w = 96;
    const h = 72;
    const rgba = makeColorTestImage(w, h);
    const params = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      waterWash: 0.45,
      strokeWidth: 4,
      strokeLength: 14,
      seed: 19,
    };

    const frames: PastelProgressFrame[] = [];
    const withProgress = generatePastelChalk(rgba, w, h, params, {
      onProgress: (frame) => frames.push(frame),
      minInitialDelayMs: 0,
      minIntervalMs: 0,
      maxPreviewDimension: 64,
    });
    const baseline = generatePastelChalk(rgba, w, h, params);

    // Must emit multiple distinct progressive frames including stroke passes and wet wash
    expect(frames.length).toBeGreaterThanOrEqual(4);

    // Dimensions respect maxPreviewDimension while maintaining valid opaque RGBA buffers
    for (const f of frames) {
      expect(f.width).toBeGreaterThan(0);
      expect(f.height).toBeGreaterThan(0);
      expect(Math.max(f.width, f.height)).toBeLessThanOrEqual(64);
      expect(f.rgba.length).toBe(f.width * f.height * 4);
      expect(f.rgba[3]).toBe(255);
      expect(f.stage.length).toBeGreaterThan(0);
      expect(f.percent).toBeGreaterThanOrEqual(0);
      expect(f.percent).toBeLessThanOrEqual(99);
    }

    // Progress percentages are non-decreasing and visual output evolves from bare paper to layered strokes
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].percent).toBeGreaterThanOrEqual(frames[i - 1].percent);
    }
    const firstFrame = frames[0].rgba;
    const lastFrame = frames[frames.length - 1].rgba;
    let deltaSum = 0;
    for (let i = 0; i < firstFrame.length; i += 4) {
      deltaSum +=
        Math.abs(firstFrame[i] - lastFrame[i]) +
        Math.abs(firstFrame[i + 1] - lastFrame[i + 1]) +
        Math.abs(firstFrame[i + 2] - lastFrame[i + 2]);
    }
    expect(deltaSum / (frames[0].width * frames[0].height)).toBeGreaterThan(5);

    // Streaming progress previews must not alter the final synthesized result at all
    expect(withProgress.compositeRgba).toEqual(baseline.compositeRgba);
  });

  it('reuses PastelEngineCache identically across parameter tweaks and supports O(1) compositeRgba fast path & dirty-rect compositing', () => {
    const w = 72;
    const h = 56;
    const rgba = makeColorTestImage(w, h);
    const cache: PastelEngineCache = {};

    const p1 = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      physicalScaleLock: false,
      strokeWidth: 6,
      strokeLength: 18,
      waterWash: 0.35,
      waterLoad: 0.55,
      impastoRelief: 0.5,
    };
    const p2 = { ...p1, waterWash: 0.7, waterLoad: 0.8 };
    const p3 = { ...p1, strokeAngleDeg: 115, contourFollow: 0.3 };

    const cached1 = generatePastelChalk(rgba, w, h, p1, { cache, imageKey: 'img1' });
    const fresh1 = generatePastelChalk(rgba, w, h, p1);
    expect(cached1.compositeRgba).toEqual(fresh1.compositeRgba);

    // Stage 4 dry-cache hit (only waterWash/waterLoad changed) matches fresh run bit-for-bit
    const cached2 = generatePastelChalk(rgba, w, h, p2, { cache, imageKey: 'img1' });
    const fresh2 = generatePastelChalk(rgba, w, h, p2);
    expect(cached2.compositeRgba).toEqual(fresh2.compositeRgba);
    expect(cached2.wetDeposit).toEqual(fresh2.wetDeposit);

    // Stage 1-3 cache hit (strokeAngleDeg & contourFollow changed) matches fresh run bit-for-bit
    const cached3 = generatePastelChalk(rgba, w, h, p3, { cache, imageKey: 'img1' });
    const fresh3 = generatePastelChalk(rgba, w, h, p3);
    expect(cached3.compositeRgba).toEqual(fresh3.compositeRgba);

    // Zero-cost fast path returns the exact compositeRgba reference when finish params match
    const sameRef = renderPastelViewRgba(cached1, 'composite', p1.paperHex, {
      toothStrength: p1.toothStrength,
      impastoRelief: p1.impastoRelief,
    });
    expect(sameRef).toBe(cached1.compositeRgba);

    // Changing paperHex triggers fresh recompositing
    const darkRecomp = renderPastelViewRgba(cached1, 'composite', '#282c34', {
      toothStrength: p1.toothStrength,
      impastoRelief: p1.impastoRelief,
    });
    expect(darkRecomp).not.toBe(cached1.compositeRgba);

    // Dirty-rect compositing matches full-canvas compositePastelSurface bit-for-bit inside the rect
    const fullSurf = compositePastelSurface(
      cached1.dryPigmentRgb,
      cached1.paperHeight,
      cached1.dryDeposit,
      cached1.impastoHeight,
      w,
      h,
      cached1.medium,
      '#d8c5a3',
      p1.toothStrength,
      0.85,
      {
        wetPigmentRgb: cached1.wetPigmentRgb,
        wetDeposit: cached1.wetDeposit,
        wetEdgeRing: cached1.wetEdgeRing,
      }
    );
    const partialTarget = new Uint8ClampedArray(w * h * 4);
    const rect = { x0: 14, y0: 10, x1: 42, y1: 38 };
    compositePastelSurfaceRect(
      cached1.dryPigmentRgb,
      cached1.paperHeight,
      cached1.dryDeposit,
      cached1.impastoHeight,
      w,
      h,
      cached1.medium,
      '#d8c5a3',
      p1.toothStrength,
      0.85,
      partialTarget,
      rect,
      {
        wetPigmentRgb: cached1.wetPigmentRgb,
        wetDeposit: cached1.wetDeposit,
        wetEdgeRing: cached1.wetEdgeRing,
      }
    );
    for (let y = rect.y0; y <= rect.y1; y++) {
      for (let x = rect.x0; x <= rect.x1; x++) {
        const idx = (y * w + x) * 4;
        expect(partialTarget[idx]).toBe(fullSurf[idx]);
        expect(partialTarget[idx + 1]).toBe(fullSurf[idx + 1]);
        expect(partialTarget[idx + 2]).toBe(fullSurf[idx + 2]);
        expect(partialTarget[idx + 3]).toBe(255);
      }
    }
  });

  it('does not stencil sub-stroke pixel-sharp source patterns behind pastel strokes during K-M burnishing or wet wash', () => {
    const w = 96;
    const h = 96;
    // Fine 2x2 high-contrast checkerboard of two 2-stick K-M mix colors (teal vs terracotta).
    // Broad 22px strokes should never reproduce a sharp 2px checkerboard underneath or inside strokes.
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const isA = (((x >> 1) + (y >> 1)) & 1) === 0;
        const i = (y * w + x) * 4;
        rgba[i] = isA ? 175 : 45;
        rgba[i + 1] = isA ? 72 : 128;
        rgba[i + 2] = isA ? 58 : 115;
        rgba[i + 3] = 255;
      }
    }

    const measureCheckerLeak = (out: Uint8ClampedArray): number => {
      let sumA = 0;
      let cntA = 0;
      let sumB = 0;
      let cntB = 0;
      for (let y = 12; y < h - 12; y++) {
        for (let x = 12; x < w - 12; x++) {
          const i = (y * w + x) * 4;
          const rgDiff = out[i] - out[i + 1];
          if ((((x >> 1) + (y >> 1)) & 1) === 0) {
            sumA += rgDiff;
            cntA++;
          } else {
            sumB += rgDiff;
            cntB++;
          }
        }
      }
      return Math.abs(sumA / cntA - sumB / cntB);
    };

    const baseParams = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      physicalScaleLock: false,
      strokeWidth: 22,
      strokeLength: 48,
      contourFollow: 0,
      smudgeAmount: 0,
      pressure: 0.85,
      toothStrength: 0.4,
      allowStickMixes: true,
      subtractiveMixing: true,
    };

    // 1. Dry strokes with maximum burnishing
    const dryBurnished = generatePastelChalk(rgba, w, h, {
      ...baseParams,
      waterWash: 0,
      mixBlendStrength: 1.0,
    });
    expect(measureCheckerLeak(dryBurnished.compositeRgba)).toBeLessThan(8);

    // 2. Heavy global water wash with scumble (mixBlendStrength = 0)
    const wetScumble = generatePastelChalk(rgba, w, h, {
      ...baseParams,
      waterWash: 0.9,
      waterLoad: 0.65,
      mixBlendStrength: 0,
    });
    expect(measureCheckerLeak(wetScumble.compositeRgba)).toBeLessThan(8);

    // 3. Combined default-style burnishing + global water wash
    const combined = generatePastelChalk(rgba, w, h, {
      ...baseParams,
      waterWash: 0.6,
      waterLoad: 0.6,
      mixBlendStrength: 0.8,
    });
    expect(measureCheckerLeak(combined.compositeRgba)).toBeLessThan(8);
  });

  it('models UArt 400 sanded paper tooth capacity, progressive layer saturation, and diminishing returns', () => {
    const uartDry = getPaperToothCapacity('sanded', 'neocolor-ii', 0);
    const uartWet = getPaperToothCapacity('sanded', 'neocolor-ii', 0.5);
    const laidDry = getPaperToothCapacity('laid', 'soft-pastel', 0);
    expect(uartDry.substrateLabel).toBe('UArt 400 Sanded');
    expect(uartDry.sweetSpotRange).toEqual([4, 6]);
    expect(uartDry.effectiveLayers).toBeGreaterThanOrEqual(4.5);
    expect(uartDry.effectiveLayers).toBeLessThanOrEqual(6.2);
    expect(uartWet.effectiveLayers).toBeGreaterThan(uartDry.effectiveLayers);
    expect(uartDry.effectiveLayers).toBeGreaterThan(laidDry.effectiveLayers);

    const w = 80;
    const h = 60;
    const rgba = makeColorTestImage(w, h);
    const baseUart = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      paperType: 'sanded' as const,
      paperHex: '#d8c5a3',
      physicalScaleLock: false,
      strokeWidth: 6,
      strokeLength: 18,
      pressure: 0.8,
      waterWash: 0,
    };

    const cache: PastelEngineCache = {};
    const l1 = generatePastelChalk(rgba, w, h, { ...baseUart, layers: 1 }, { cache, imageKey: 'uart-img' });
    const l4 = generatePastelChalk(rgba, w, h, { ...baseUart, layers: 4 }, { cache, imageKey: 'uart-img' });
    const l8 = generatePastelChalk(rgba, w, h, { ...baseUart, layers: 8 }, { cache, imageKey: 'uart-img' });

    // Cumulative tooth fill grows monotonically with progressive layers
    expect(l4.preflight.meanToothFillPct).toBeGreaterThan(l1.preflight.meanToothFillPct);
    expect(l8.preflight.meanToothFillPct).toBeGreaterThan(l4.preflight.meanToothFillPct);
    expect(l8.preflight.cloggedAreaPct).toBeGreaterThan(l4.preflight.cloggedAreaPct);

    // Over-layering past UArt 400's 4-6 layer capacity triggers a preflight caution warning
    expect(l8.preflight.status).toBe('caution');
    expect(l8.preflight.warnings.some((msg) => msg.includes('UArt 400 Sanded'))).toBe(true);

    // Diminishing-returns curve is cached & invariant when changing layers within 1..8
    expect(l1.layerAnalysis).toBe(l4.layerAnalysis);
    expect(l4.layerAnalysis).toBe(l8.layerAnalysis);
    expect(l4.layerAnalysis.points.length).toBe(8);
    expect(l4.layerAnalysis.recommendedLayers).toBeGreaterThanOrEqual(1);
    expect(l4.layerAnalysis.recommendedLayers).toBeLessThanOrEqual(6);
    expect(l4.layerAnalysis.recommendationReason.length).toBeGreaterThan(10);

    // Early layering delivers far larger marginal ΔE gains than late over-layering
    const earlyGain =
      l4.layerAnalysis.points[0].marginalDeltaEGain + l4.layerAnalysis.points[1].marginalDeltaEGain;
    const lateGain =
      l4.layerAnalysis.points[6].marginalDeltaEGain + l4.layerAnalysis.points[7].marginalDeltaEGain;
    expect(earlyGain).toBeGreaterThan(lateGain * 2);

    // Direct analysis helper matches generated result
    const directAnalysis = computeLayerDiminishingReturns(rgba, w, h, { ...baseUart, layers: 5 }, 8);
    expect(directAnalysis.points).toEqual(l4.layerAnalysis.points);
    expect(directAnalysis.recommendedLayers).toBe(l4.layerAnalysis.recommendedLayers);
  });

  it('renders Tooth Fill heatmap consistently across full-canvas and dirty-rect passes', () => {
    // Open tooth is cool/blue-dominant, clogged tooth is warm/red-dominant
    const openRgb = sampleToothFillHeatmapRgb(0.0, 0.5);
    const healthyRgb = sampleToothFillHeatmapRgb(0.65, 0.5);
    const cloggedRgb = sampleToothFillHeatmapRgb(1.05, 0.5);
    expect(openRgb[2]).toBeGreaterThan(openRgb[0]);
    expect(healthyRgb[1]).toBeGreaterThan(healthyRgb[2]);
    expect(cloggedRgb[0]).toBeGreaterThan(cloggedRgb[2] + 80);

    const w = 64;
    const h = 48;
    const rgba = makeColorTestImage(w, h);
    const res = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      paperType: 'sanded',
      layers: 6,
      waterWash: 0,
      physicalScaleLock: false,
      strokeWidth: 6,
      strokeLength: 16,
    });

    const fullHeatmap = renderPastelViewRgba(res, 'tooth-fill', res.compositedWith!.paperHex);
    const partialHeatmap = new Uint8ClampedArray(w * h * 4);
    const rect = { x0: 10, y0: 8, x1: 40, y1: 32 };
    renderPastelViewRectRgba(res, 'tooth-fill', res.compositedWith!.paperHex, partialHeatmap, rect);

    for (let y = rect.y0; y <= rect.y1; y++) {
      for (let x = rect.x0; x <= rect.x1; x++) {
        const idx = (y * w + x) * 4;
        expect(partialHeatmap[idx]).toBe(fullHeatmap[idx]);
        expect(partialHeatmap[idx + 1]).toBe(fullHeatmap[idx + 1]);
        expect(partialHeatmap[idx + 2]).toBe(fullHeatmap[idx + 2]);
        expect(partialHeatmap[idx + 3]).toBe(255);
      }
    }
  });

  it('applies global wet wash at base (L1) or early-midtone (L2) stage before upper dry layers', () => {
    const w = 80;
    const h = 60;
    const rgba = makeColorTestImage(w, h);
    const meanVal = (buf: Float32Array): number => {
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i];
      return s / Math.max(1, buf.length);
    };

    const baseCfg = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      paperType: 'sanded' as const,
      paperHex: '#d8c5a3',
      physicalScaleLock: false,
      strokeWidth: 6,
      strokeLength: 18,
      pressure: 0.78,
      waterLoad: 0.75,
    };

    // Pure dry 5-layer reference vs. L1 base-wash 5-layer vs. L2 early-midtone wash 5-layer vs. L1 wash-only
    const dry5 = generatePastelChalk(rgba, w, h, { ...baseCfg, layers: 5, waterWash: 0 });
    const washOnlyL1 = generatePastelChalk(rgba, w, h, {
      ...baseCfg,
      layers: 1,
      waterWash: 0.9,
      washAfterLayer: 1,
    });
    const baseWash5 = generatePastelChalk(rgba, w, h, {
      ...baseCfg,
      layers: 5,
      waterWash: 0.9,
      washAfterLayer: 1,
    });
    const midtoneWash5 = generatePastelChalk(rgba, w, h, {
      ...baseCfg,
      layers: 5,
      waterWash: 0.9,
      washAfterLayer: 2,
    });

    // Wash-only L1 dissolves most of Layer 1 into the wet wash buffer, leaving low dryDeposit
    expect(meanVal(washOnlyL1.wetDeposit)).toBeGreaterThan(0.2);
    // Upper dry layers (L2-L5) rebuild substantial crisp dry pastel on top of the dried L1 wash
    expect(meanVal(baseWash5.dryDeposit)).toBeGreaterThan(meanVal(washOnlyL1.dryDeposit) + 0.25);
    expect(meanVal(baseWash5.wetDeposit)).toBeGreaterThan(0.2);

    // Washing L1+L2 dissolves more base pigment into the wet underpainting than washing L1 alone
    expect(meanVal(midtoneWash5.wetDeposit)).toBeGreaterThan(meanVal(baseWash5.wetDeposit));

    // Early wash frees surface tooth, keeping 5-layer mean tooth fill lower than pure-dry 5 layers
    expect(baseWash5.preflight.meanToothFillPct).toBeLessThan(dry5.preflight.meanToothFillPct);

    // Diminishing-returns analysis records exact wash stage & labels
    expect(dry5.layerAnalysis.washAppliedAfterLayer).toBeNull();
    expect(baseWash5.layerAnalysis.washAppliedAfterLayer).toBe(1);
    expect(baseWash5.layerAnalysis.points[0].label).toBe('Base + Wash');
    expect(midtoneWash5.layerAnalysis.washAppliedAfterLayer).toBe(2);
    expect(midtoneWash5.layerAnalysis.points[1].label).toBe('Forms + Wash');

    // Stage cache stays bit-for-bit identical when changing layers or washAfterLayer with wet wash active
    const cache: PastelEngineCache = {};
    const c1 = generatePastelChalk(rgba, w, h, { ...baseCfg, layers: 4, waterWash: 0.6, washAfterLayer: 1 }, { cache, imageKey: 'wash-order' });
    const c2 = generatePastelChalk(rgba, w, h, { ...baseCfg, layers: 5, waterWash: 0.6, washAfterLayer: 1 }, { cache, imageKey: 'wash-order' });
    const freshC2 = generatePastelChalk(rgba, w, h, { ...baseCfg, layers: 5, waterWash: 0.6, washAfterLayer: 1 });
    expect(c2.compositeRgba).toEqual(freshC2.compositeRgba);
    expect(c2.wetDeposit).toEqual(c1.wetDeposit);
  });

  it('supports all 7 form-shaping modes with distinct outputs, active sliders, caching, and recipe notes', () => {
    const w = 96;
    const h = 72;
    // Structured multi-object scene: deep ultramarine sky, warm ochre ground, crisp scarlet orb + ivory block
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const horizon = h * 0.56 + Math.sin(x * 0.08) * 6;
        let r = y < horizon ? 42 : 212;
        let g = y < horizon ? 74 : 162;
        let b = y < horizon ? 158 : 74;
        const distOrb = Math.hypot(x - w * 0.34, y - h * 0.42);
        if (distOrb < 18) {
          r = 216;
          g = 54;
          b = 42;
        } else if (x > w * 0.62 && x < w * 0.86 && y > h * 0.28 && y < h * 0.72) {
          r = 242;
          g = 236;
          b = 214;
        }
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        rgba[i + 3] = 255;
      }
    }

    const meanDiff = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => {
      let sum = 0;
      const pixels = a.length / 4;
      for (let i = 0; i < a.length; i += 4) {
        sum +=
          (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) /
          3;
      }
      return sum / Math.max(1, pixels);
    };

    const base = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      physicalScaleLock: false,
      strokeWidth: 7,
      strokeLength: 22,
      layers: 4,
      waterWash: 0.25,
      stickCount: 14,
    };

    expect(PASTEL_FORM_MODE_OPTIONS.length).toBe(7);
    expect(isValidPastelFormMode('curved-ribbons')).toBe(true);
    expect(isValidPastelFormMode('unknown-mode')).toBe(false);

    const classic = generatePastelChalk(rgba, w, h, { ...base, formMode: 'classic-scatter' });
    const modes: PastelFormMode[] = PASTEL_FORM_MODE_OPTIONS.map((o) => o.id);
    const cache: PastelEngineCache = {};

    for (const mode of modes) {
      const res = generatePastelChalk(
        rgba,
        w,
        h,
        { ...base, formMode: mode },
        { cache, imageKey: 'form-scene' }
      );
      expect(res.preflight.formMode).toBe(mode);
      expect(res.preflight.strokeCount).toBeGreaterThan(20);
      expect(res.preflight.pigmentCoveragePct).toBeGreaterThan(20);

      // Cached run matches a fresh uncached run bit-for-bit
      const fresh = generatePastelChalk(rgba, w, h, { ...base, formMode: mode });
      expect(res.compositeRgba).toEqual(fresh.compositeRgba);

      // Every non-classic mode produces measurably distinct shaping vs. classic-scatter
      if (mode !== 'classic-scatter') {
        expect(meanDiff(res.compositeRgba, classic.compositeRgba)).toBeGreaterThan(1.0);
      }

      const notes = buildPastelRecipeNotes('still-life', { ...base, formMode: mode }, res);
      expect(notes).toContain(`Form: ${getPastelFormModeLabel(mode)}`);
    }

    // Error-guided mode skips quiet flat zones on upper passes -> fewer strokes & lower tooth fill
    const guidedLow = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'error-guided',
      errorFocus: 0.15,
    });
    const guidedHigh = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'error-guided',
      errorFocus: 0.95,
    });
    expect(guidedHigh.preflight.strokeCount).toBeLessThan(guidedLow.preflight.strokeCount);
    expect(meanDiff(guidedLow.compositeRgba, guidedHigh.compositeRgba)).toBeGreaterThan(0.5);

    // Every shaping slider visibly affects its corresponding mode
    const ribLow = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'curved-ribbons',
      ribbonCurvature: 0.1,
      edgeLockStrength: 0.2,
    });
    const ribHigh = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'curved-ribbons',
      ribbonCurvature: 0.95,
      edgeLockStrength: 0.95,
    });
    expect(meanDiff(ribLow.compositeRgba, ribHigh.compositeRgba)).toBeGreaterThan(1.0);

    const planarNoLine = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'planar-regions',
      regionScale: 0.7,
      planarOutlineStrength: 0,
    });
    const planarWithLine = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'planar-regions',
      regionScale: 0.7,
      planarOutlineStrength: 0.9,
    });
    expect(planarWithLine.preflight.strokeCount).toBeGreaterThan(planarNoLine.preflight.strokeCount);
    expect(meanDiff(planarNoLine.compositeRgba, planarWithLine.compositeRgba)).toBeGreaterThan(0.8);

    const facetSmall = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'sculpted-facets',
      regionScale: 0.6,
      facetAngleSpreadDeg: 10,
    });
    const facetLarge = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'sculpted-facets',
      regionScale: 1.8,
      facetAngleSpreadDeg: 80,
    });
    expect(meanDiff(facetSmall.compositeRgba, facetLarge.compositeRgba)).toBeGreaterThan(1.0);

    const lmLight = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'line-and-mass',
      contourLineStrength: 0.15,
      contourLineWidth: 0.75,
    });
    const lmDense = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'line-and-mass',
      contourLineStrength: 0.95,
      contourLineWidth: 0.75,
    });
    const lmWide = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'line-and-mass',
      contourLineStrength: 0.75,
      contourLineWidth: 1.45,
    });
    expect(lmDense.preflight.strokeCount).toBeGreaterThan(lmLight.preflight.strokeCount);
    expect(meanDiff(lmLight.compositeRgba, lmDense.compositeRgba)).toBeGreaterThan(0.8);
    expect(meanDiff(lmDense.compositeRgba, lmWide.compositeRgba)).toBeGreaterThan(0.8);

    // Detail Simplification slider visibly simplifies planar shapes without altering classic-scatter
    const planarRaw = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'planar-regions',
      formSimplification: 0,
    });
    const planarSimplified = generatePastelChalk(rgba, w, h, {
      ...base,
      waterWash: 0,
      formMode: 'planar-regions',
      formSimplification: 0.9,
    });
    expect(meanDiff(planarRaw.compositeRgba, planarSimplified.compositeRgba)).toBeGreaterThan(1.0);
  });

  it('creates non-uniform marks and detail-fill accents via markVariation slider', () => {
    const w = 80;
    const h = 60;
    const rgba = makeColorTestImage(w, h);
    const meanDiff = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => {
      let sum = 0;
      const pixels = a.length / 4;
      for (let i = 0; i < a.length; i += 4) {
        sum +=
          (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) /
          3;
      }
      return sum / Math.max(1, pixels);
    };

    const base = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      physicalScaleLock: false,
      strokeWidth: 7,
      strokeLength: 20,
      layers: 4,
      waterWash: 0,
      stickCount: 14,
      formMode: 'classic-scatter' as const,
    };

    const markCache: PastelEngineCache = {};
    const uniformRes = generatePastelChalk(
      rgba,
      w,
      h,
      { ...base, markVariation: 0 },
      { cache: markCache, imageKey: 'mark-var' }
    );
    const variedRes = generatePastelChalk(
      rgba,
      w,
      h,
      { ...base, markVariation: 0.9 },
      { cache: markCache, imageKey: 'mark-var' }
    );
    const freshVaried = generatePastelChalk(rgba, w, h, {
      ...base,
      markVariation: 0.9,
    });

    expect(variedRes.preflight.strokeCount).toBeGreaterThan(uniformRes.preflight.strokeCount);
    expect(meanDiff(uniformRes.compositeRgba, variedRes.compositeRgba)).toBeGreaterThan(0.8);
    expect(variedRes.compositeRgba).toEqual(freshVaried.compositeRgba);

    const notesWithVar = buildPastelRecipeNotes(
      'still-life',
      { ...base, markVariation: 0.9 },
      variedRes
    );
    expect(notesWithVar).toContain('Non-Uniform Marks: 90%');
  });

  it('supports previewOnly proxy fast-path, cache branch eviction, and direct-write renderPastelViewRgba', () => {
    const w = 64;
    const h = 48;
    const rgba = makeColorTestImage(w, h);
    const params = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      physicalScaleLock: false,
      strokeWidth: 6,
      strokeLength: 18,
      layers: 3,
      waterWash: 0.3,
      stickCount: 10,
      formMode: 'curved-ribbons' as const,
    };

    const full = generatePastelChalk(rgba, w, h, params);
    const proxy = generatePastelChalk(rgba, w, h, params, {
      previewOnly: true,
      skipLayerAnalysis: true,
    });

    // Proxy fast-path matches full composite bit-for-bit while omitting layer analysis & unused buffers
    expect(proxy.compositeRgba).toEqual(full.compositeRgba);
    expect(proxy.layerAnalysis.points.length).toBe(0);
    expect(proxy.pigmentRgb.length).toBe(0);
    expect(proxy.paperHeight.length).toBe(0);
    expect(proxy.stickMap.length).toBe(0);

    // Cache evicts inactive dry/wet & form-mode branches cleanly
    const cache: PastelEngineCache = {};
    generatePastelChalk(rgba, w, h, params, { cache, imageKey: 'evict-test' });
    expect(cache.underpaintingWashStage).toBeDefined();
    expect(cache.ribbonFlowTx).toBeDefined();
    expect(cache.dryStage).toBeUndefined();

    generatePastelChalk(
      rgba,
      w,
      h,
      { ...params, waterWash: 0, formMode: 'planar-regions' },
      { cache, imageKey: 'evict-test' }
    );
    expect(cache.dryStage).toBeDefined();
    expect(cache.regionSeg).toBeDefined();
    expect(cache.underpaintingWashStage).toBeUndefined();
    expect(cache.baseDryStage).toBeUndefined();
    expect(cache.ribbonFlowTx).toBeUndefined();

    // Direct-write targetRgba matches allocating renderPastelViewRgba bit-for-bit across all views
    const reusable = new Uint8ClampedArray(w * h * 4);
    const finishOpts = { toothStrength: params.toothStrength, impastoRelief: 0.85 };
    for (const vm of viewModes) {
      const allocBuf = renderPastelViewRgba(full, vm, '#d8c5a3', finishOpts);
      const written = renderPastelViewRgba(full, vm, '#d8c5a3', finishOpts, reusable);
      expect(written).toBe(reusable);
      expect(written).toEqual(allocBuf);
    }
  });
});
