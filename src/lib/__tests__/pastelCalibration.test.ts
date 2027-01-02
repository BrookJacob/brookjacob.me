import { describe, expect, it } from 'vitest';
import { rgbToLab } from '../colorMath';
import {
  buildNeocolorCalibrationLayout,
  buildNeocolorCalibrationPdf,
  generateSyntheticNeocolorScan,
  ingestNeocolorSwatchScan,
  mergeNeocolorCalibrationEntries,
} from '../pastelCalibration';

function deltaE(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

describe('pastelCalibration (Dry & Wet Swatch Card + Scan Fit)', () => {
  it('generates a valid PDF 1.4 swatch card for 10, 15, and 30 sticks', () => {
    for (const setSize of [10, 15, 30] as const) {
      const layout = buildNeocolorCalibrationLayout({ paperSize: 'letter', setSize });
      expect(layout.sticks.length).toBe(setSize);
      // 4 paper refs + 1 gray ref + 2*setSize dry/wet boxes
      expect(layout.cardLayout.patches.length).toBe(5 + setSize * 2);

      const pdf = buildNeocolorCalibrationPdf(layout, { filledPreview: false });
      const header = new TextDecoder().decode(pdf.subarray(0, 8));
      expect(header).toBe('%PDF-1.4');
      expect(pdf.byteLength).toBeGreaterThan(2000);
    }
  });

  it('recovers dry and wet swatch colors from a distorted synthetic scan and skips blank boxes', () => {
    const layout = buildNeocolorCalibrationLayout({
      paperSize: 'letter',
      setSize: 15,
      paperHex: '#f4efe4',
    });

    const unswatched = ['035', '171'];
    const synth = generateSyntheticNeocolorScan(layout, {
      width: 900,
      paperHex: '#f4efe4',
      distort: true,
      unswatchedCodes: unswatched,
    });

    const res = ingestNeocolorSwatchScan(synth.rgba, synth.width, synth.height, layout);
    expect(res.ok).toBe(true);
    expect(res.corners).not.toBeNull();
    // Warped RGBA preview is opt-in (default false) to avoid retaining ~6.3 MB in dialog state
    expect(res.warpedRgba).toBeUndefined();
    expect(res.skippedBlankCodes).toEqual(expect.arrayContaining(unswatched));
    expect(res.swatchedCount).toBe(15 - unswatched.length);
    expect(res.wetSwatchedCount).toBe(15 - unswatched.length);

    const withPreview = ingestNeocolorSwatchScan(synth.rgba, synth.width, synth.height, layout, {
      includeWarpedPreview: true,
    });
    expect(withPreview.ok).toBe(true);
    expect(withPreview.warpedRgba).toBeInstanceOf(Uint8ClampedArray);
    expect(withPreview.warpedRgba!.length).toBe(
      (withPreview.warpedWidth ?? 0) * (withPreview.warpedHeight ?? 0) * 4
    );

    // Check color recovery accuracy across all swatched sticks (dry & wet)
    for (const [code, expected] of Object.entries(synth.expectedEntries)) {
      const entry = res.entries[code];
      expect(entry).toBeDefined();
      const expDryLab = rgbToLab(expected.dryRgb[0], expected.dryRgb[1], expected.dryRgb[2]);
      const expWetLab = rgbToLab(expected.wetRgb[0], expected.wetRgb[1], expected.wetRgb[2]);
      expect(deltaE(entry.dryLab, expDryLab)).toBeLessThan(12);
      expect(entry.wetLab).toBeDefined();
      expect(deltaE(entry.wetLab!, expWetLab)).toBeLessThan(12);
    }
  });

  it('generates multi-page Full Physics (3 pressures + over-black) PDFs and measures real opacity differences', () => {
    const p0 = buildNeocolorCalibrationLayout({
      paperSize: 'letter',
      setSize: 30,
      paperHex: '#f5f1e8',
      cardMode: 'full-physics',
      pageIndex: 0,
    });
    const p2 = buildNeocolorCalibrationLayout({
      paperSize: 'letter',
      setSize: 30,
      paperHex: '#f5f1e8',
      cardMode: 'full-physics',
      pageIndex: 2,
    });

    expect(p0.cardMode).toBe('full-physics');
    expect(p0.pageCount).toBe(3);
    expect(p0.sticks.length).toBe(10);
    expect(p2.sticks.length).toBe(10);
    // 4 paper refs + 1 gray ref + 1 black ref + 10*7 swatch patches
    expect(p0.cardLayout.patches.length).toBe(6 + 10 * 7);

    const pdf = buildNeocolorCalibrationPdf(p0, { filledPreview: false, includeAllPages: true });
    const header = new TextDecoder().decode(pdf.subarray(0, 8));
    expect(header).toBe('%PDF-1.4');
    // Verify multi-page PDF contains all 3 pages
    const pdfText = new TextDecoder().decode(pdf);
    expect(pdfText).toContain('/Count 3');

    // Run synthetic distorted scan on page 0 (contains 001 White opaque, 035 Ochre opaque)
    // and page 2 (contains 159 Prussian Blue semi-transparent, 171 Turquoise semi-transparent)
    const synth0 = generateSyntheticNeocolorScan(p0, { width: 1000, paperHex: '#f5f1e8', distort: true });
    const res0 = ingestNeocolorSwatchScan(synth0.rgba, synth0.width, synth0.height, p0);
    expect(res0.ok).toBe(true);
    expect(res0.swatchedCount).toBe(10);

    const synth2 = generateSyntheticNeocolorScan(p2, { width: 1000, paperHex: '#f5f1e8', distort: true });
    const res2 = ingestNeocolorSwatchScan(synth2.rgba, synth2.width, synth2.height, p2);
    expect(res2.ok).toBe(true);
    expect(res2.swatchedCount).toBe(10);

    const merged = mergeNeocolorCalibrationEntries(res0.entries, res2.entries);
    expect(Object.keys(merged).length).toBe(20);

    // Opaque White (001) & Ochre (035) must recover significantly higher measuredOpacity than semi-transparent Prussian Blue (159)
    expect(merged['001'].measuredOpacity).toBeGreaterThan(0.8);
    expect(merged['035'].measuredOpacity).toBeGreaterThan(0.72);
    expect(merged['159'].measuredOpacity).toBeDefined();
    expect(merged['001'].measuredOpacity!).toBeGreaterThan(merged['159'].measuredOpacity! + 0.15);
    expect(merged['035'].measuredSolubility).toBeDefined();
    expect(merged['035'].dryLightHex).toBeDefined();
    expect(merged['035'].dryHeavyHex).toBeDefined();
    expect(merged['035'].overBlackHex).toBeDefined();
  });
});
