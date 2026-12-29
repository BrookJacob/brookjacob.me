import { describe, it, expect } from 'vitest';
import { createStarterInkLibrary } from '../inkLibrary';
import {
  buildCalibrationCardLayout,
  buildCalibrationCardPdf,
  buildCalibrationCardSvg,
  decodePatchIdBits,
  encodePatchIdBits,
  generateSyntheticCardScan,
} from '../calibrationCard';

describe('calibrationCard & pdfExport', () => {
  const lib = createStarterInkLibrary();
  const extender = lib.find((i) => i.isExtender)!;
  const sampleInks = lib.filter((i) => !i.isExtender).slice(0, 3);

  it('round-trips patch ID micro-barcodes with parity checking', () => {
    for (let n = 0; n <= 63; n++) {
      const bits = encodePatchIdBits(n);
      expect(bits).toHaveLength(8);
      expect(decodePatchIdBits(bits)).toBe(n);

      // Single-bit flip must fail parity check
      const corrupted = [...bits];
      corrupted[3] = corrupted[3] ? 0 : 1;
      expect(decodePatchIdBits(corrupted)).toBeNull();
    }
  });

  it('includes solids, tint steps, paper refs, gray ref, and both overprint orders', () => {
    const layout = buildCalibrationCardLayout({
      paperSize: 'letter',
      inks: sampleInks,
      extender,
      tintSteps: 3,
      patchSizeMm: 18,
      gapMm: 4,
      includeGrayRef: true,
      mirrored: false,
      carveFriendly: false,
    });

    expect(layout.marks).toHaveLength(4);
    expect(layout.patches.filter((p) => p.kind === 'solid')).toHaveLength(3);
    expect(layout.patches.filter((p) => p.kind === 'tint')).toHaveLength(9);
    // 3 inks => 3 * 2 = 6 ordered overprint pairs (both A->B and B->A)
    expect(layout.patches.filter((p) => p.kind === 'overprint')).toHaveLength(6);
    expect(layout.patches.filter((p) => p.kind === 'paper').length).toBeGreaterThanOrEqual(2);
    expect(layout.patches.filter((p) => p.kind === 'gray-ref')).toHaveLength(1);

    // Every patch must stay inside page bounds
    for (const p of layout.patches) {
      expect(p.xMm).toBeGreaterThanOrEqual(0);
      expect(p.yMm).toBeGreaterThanOrEqual(0);
      expect(p.xMm + p.wMm).toBeLessThanOrEqual(layout.widthMm);
      expect(p.yMm + p.hMm).toBeLessThanOrEqual(layout.heightMm);
    }
  });

  it('mirrors patch X positions when mirrored=true while keeping marks in place', () => {
    const normal = buildCalibrationCardLayout({
      paperSize: 'a4',
      inks: sampleInks.slice(0, 2),
      extender,
      tintSteps: 2,
      patchSizeMm: 20,
      gapMm: 4,
      includeGrayRef: false,
      mirrored: false,
      carveFriendly: true,
    });
    const mirrored = buildCalibrationCardLayout({
      paperSize: 'a4',
      inks: sampleInks.slice(0, 2),
      extender,
      tintSteps: 2,
      patchSizeMm: 20,
      gapMm: 4,
      includeGrayRef: false,
      mirrored: true,
      carveFriendly: true,
    });

    const pN = normal.patches.find((p) => p.code === 'S1')!;
    const pM = mirrored.patches.find((p) => p.code === 'S1')!;
    expect(pN.xMm + pM.xMm + pM.wMm).toBeCloseTo(normal.widthMm, 1);
  });

  it('generates valid SVG, PDF 1.4, and synthetic distorted scan buffers', () => {
    const layout = buildCalibrationCardLayout({
      paperSize: 'letter',
      inks: sampleInks,
      extender,
      tintSteps: 2,
      patchSizeMm: 18,
      gapMm: 4,
      includeGrayRef: true,
      mirrored: false,
      carveFriendly: false,
    });

    const svg = buildCalibrationCardSvg(layout, { filledPreview: false });
    expect(svg).toContain('<svg');
    expect(svg).toContain(`width="${layout.widthMm}mm"`);
    expect(svg).toContain('mark-tl');
    expect(svg).toContain('O1&gt;2');

    const pdf = buildCalibrationCardPdf(layout, { filledPreview: true });
    const text = new TextDecoder().decode(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain('/MediaBox');
    expect(text).toContain('%%EOF');

    const scan = generateSyntheticCardScan(layout, {
      dpi: 60,
      rotationDeg: 2.0,
      lightingGradient: 0.12,
      whiteBalanceGain: [1.0, 0.96, 0.9],
      noiseAmplitude: 2,
    });
    expect(scan.width).toBeGreaterThan(400);
    expect(scan.height).toBeGreaterThan(500);
  });

  it('exposes accurate maxFitPatchMm ceiling and reflects ink tintStrength in tint patch previews', () => {
    const weakInk = { ...sampleInks[0], tintStrength: 0.25 };
    const strongInk = { ...sampleInks[0], tintStrength: 3.0 };

    const weakCard = buildCalibrationCardLayout({
      paperSize: 'letter',
      inks: [weakInk],
      extender,
      tintSteps: 2,
      patchSizeMm: 22,
      gapMm: 4,
      includeGrayRef: false,
      mirrored: false,
      carveFriendly: false,
    });
    const strongCard = buildCalibrationCardLayout({
      paperSize: 'letter',
      inks: [strongInk],
      extender,
      tintSteps: 2,
      patchSizeMm: 22,
      gapMm: 4,
      includeGrayRef: false,
      mirrored: false,
      carveFriendly: false,
    });

    expect(weakCard.maxFitPatchMm).toBeGreaterThan(22);
    const weakTint = weakCard.patches.find((p) => p.kind === 'tint')!;
    const strongTint = strongCard.patches.find((p) => p.kind === 'tint')!;
    expect(weakTint.previewHex).not.toBe(strongTint.previewHex);
  });
});
