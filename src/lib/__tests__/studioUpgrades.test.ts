import { describe, expect, it } from 'vitest';
import { planStack } from '../overprint';
import { filterLabGaussian } from '../prefilter';
import {
  buildPassOutlineSvg,
  estimateEditionInkUsage,
  evaluatePassCarvingPreflight,
} from '../quantizationPreflight';
import {
  DEFAULT_HALFTONE_PARAMS,
  buildPlateSvg,
  generateDotMatrix,
  rgbToSpotTones,
} from '../rgbDotMatrix';
import {
  PAPER_STOCK_PRESETS,
  computeWetDryShift,
  createStarterInkLibrary,
} from '../inkLibrary';
import {
  computePressureRollupMap,
  refineInkKSFromProof,
} from '../proofComparator';
import {
  consumeStudioHandoff,
  peekStudioHandoff,
  saveStudioHandoff,
} from '../studioHandoff';

describe('Part B studio upgrades', () => {
  it('supports spectral-km overprint mode in Quantization planStack', () => {
    const plan = planStack(
      [
        { r: 240, g: 196, b: 25, hex: '#f0c419', lightness: 80, inkPass: 1 },
        { r: 11, g: 79, b: 138, hex: '#0b4f8a', lightness: 32, inkPass: 2 },
      ],
      { overprintMode: 'spectral-km', inkOpacity: 60, paperHex: '#faf8f5' }
    );
    expect(plan.stack.length).toBe(2);
    // Blue glaze over yellow produces a greenish shifted stack result (G > B or noticeable shift)
    expect(plan.stack[1].hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('computes mm carving preflight, edition ink batch, and pass outline SVG', () => {
    const w = 80;
    const h = 60;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        labels[y * w + x] = x < 40 ? 0 : 1;
      }
    }

    const pf = evaluatePassCarvingPreflight(labels, w, h, 1, 8, 'battleship-lino');
    expect(pf.physicalWidthMm).toBeCloseTo(203.2, 1);
    expect(pf.status).toBe('safe');

    const batch = estimateEditionInkUsage({
      labels,
      width: w,
      height: h,
      passHexes: ['#f0c419', '#1f1e1c'],
      printWidthIn: 8,
      editionSize: 25,
    });
    expect(batch.passes).toHaveLength(2);
    expect(batch.passes[0].cumulativeCoveragePct).toBeCloseTo(100, 1);
    expect(batch.passes[1].cumulativeCoveragePct).toBeCloseTo(50, 1);
    expect(batch.totalGrams).toBeGreaterThan(8);

    const svg = buildPassOutlineSvg({
      labels,
      width: w,
      height: h,
      passIndex: 1,
      physicalWidthMm: 203.2,
    });
    expect(svg).toContain('<svg');
    expect(svg).toContain('203.2mm');
    expect(svg).toContain('<path');
  });

  it('supports custom spot inks, FM stochastic placement, and diamond/line/crosshatch SVG', () => {
    const tones = rgbToSpotTones(12, 82, 138, ['#0b4f8a', '#c83e2b']);
    expect(tones[0]).toBeGreaterThan(tones[1]);

    const w = 64;
    const h = 48;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h * 4; i += 4) {
      pixels[i] = 60;
      pixels[i + 1] = 110;
      pixels[i + 2] = 150;
      pixels[i + 3] = 255;
    }

    const spotRes = generateDotMatrix(pixels, w, h, {
      ...DEFAULT_HALFTONE_PARAMS,
      colorModel: 'spot',
      spotCount: 3,
      dotShape: 'diamond',
      tacLimitPercent: 220,
    });
    expect(spotRes.channelOrder).toEqual(['s3', 's2', 's1']);
    expect(spotRes.activeDotCount).toBeGreaterThan(0);

    const plateSvg = buildPlateSvg(spotRes, 's1', { polarity: 'positive' });
    expect(plateSvg).toContain('<polygon');

    const fmRes = generateDotMatrix(pixels, w, h, {
      ...DEFAULT_HALFTONE_PARAMS,
      colorModel: 'cmyk',
      placementMode: 'fm-stochastic',
      dotShape: 'line',
    });
    expect(fmRes.activeDotCount).toBeGreaterThan(0);
    expect(buildPlateSvg(fmRes, 'c', { polarity: 'positive' })).toContain('<rect');
  });

  it('computes wet-vs-dry shift and exposes physical paper presets', () => {
    expect(PAPER_STOCK_PRESETS.length).toBeGreaterThanOrEqual(5);
    const shift = computeWetDryShift('#c83e2b', '#a83424', 'Slightly darker when cured');
    expect(shift.deltaE).toBeGreaterThan(2);
    expect(shift.deltaL).toBeLessThan(0);
  });

  it('diagnoses low-frequency pressure tilt and refines ink K/S from proof feedback', () => {
    const w = 60;
    const h = 60;
    const sim = new Uint8ClampedArray(w * h * 4);
    const scan = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        sim[i] = 40;
        sim[i + 1] = 60;
        sim[i + 2] = 90;
        sim[i + 3] = 255;
        // Make right half noticeably lighter (starved brayer / light bed pressure)
        const boost = x >= 30 ? 55 : 0;
        scan[i] = 40 + boost;
        scan[i + 1] = 60 + boost;
        scan[i + 2] = 90 + boost;
        scan[i + 3] = 255;
      }
    }

    const diag = computePressureRollupMap(sim, scan, w, h);
    expect(diag.pressureMapRgba.length).toBe(w * h * 4);
    expect(diag.lowFreqRmsL).toBeGreaterThan(3);
    expect(diag.weakestZone.label).toContain('Right');

    const starter = createStarterInkLibrary().find((i) => !i.isExtender)!;
    const refined = refineInkKSFromProof({
      ink: starter,
      measuredHex: '#336699',
      blendFactor: 0.5,
    });
    expect(refined.kSpectrum).toHaveLength(16);
    expect(refined.sSpectrum).toHaveLength(16);
    expect(refined.kSpectrum).not.toEqual(starter.kSpectrum);
  });

  it('stores, peeks, and consumes cross-studio handoff payloads cleanly', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await saveStudioHandoff({
      sourceStudio: 'quantization',
      targetStudio: 'block-transfer',
      kind: 'linocut-project-zip',
      name: 'Test Bundle',
      bytes,
    });
    const peeked = await peekStudioHandoff('block-transfer');
    expect(peeked?.name).toBe('Test Bundle');
    const consumed = await consumeStudioHandoff('block-transfer');
    expect(consumed?.bytes).toEqual(bytes);
    expect(await peekStudioHandoff('block-transfer')).toBeNull();
  });

  it('varies spectral-km opacity smoothly from 0% to 100% and distinguishes consecutive Gaussian pre-blur steps', () => {
    const targets = [
      { r: 240, g: 196, b: 25, hex: '#f0c419', lightness: 80, inkPass: 1 },
      { r: 11, g: 79, b: 138, hex: '#0b4f8a', lightness: 32, inkPass: 2 },
    ];
    const op0 = planStack(targets, { overprintMode: 'spectral-km', inkOpacity: 0, paperHex: '#faf8f5' });
    const op8 = planStack(targets, { overprintMode: 'spectral-km', inkOpacity: 8, paperHex: '#faf8f5' });
    const op50 = planStack(targets, { overprintMode: 'spectral-km', inkOpacity: 50, paperHex: '#faf8f5' });
    const op100 = planStack(targets, { overprintMode: 'spectral-km', inkOpacity: 100, paperHex: '#faf8f5' });

    // 0% opacity leaves bare paper; 8% already differs from 0% (no 0-11% dead zone)
    expect(op0.stack[0].hex).toBe('#faf8f5');
    expect(op8.stack[0].hex).not.toBe(op0.stack[0].hex);
    expect(op50.stack[1].hex).not.toBe(op8.stack[1].hex);
    expect(op100.stack[1].hex).not.toBe(op50.stack[1].hex);

    // Every consecutive integer radius produces a distinct Gaussian blur
    const w = 24;
    const h = 24;
    const lab = new Float32Array(w * h * 3);
    lab[(12 * w + 12) * 3] = 100;
    const b1 = filterLabGaussian(lab, w, h, 1);
    const b2 = filterLabGaussian(lab, w, h, 2);
    const b3 = filterLabGaussian(lab, w, h, 3);
    const b4 = filterLabGaussian(lab, w, h, 4);
    const center = (12 * w + 12) * 3;
    expect(b1[center]).toBeGreaterThan(b2[center]);
    expect(b2[center]).toBeGreaterThan(b3[center]);
    expect(b3[center]).toBeGreaterThan(b4[center]);
  });
});
