import { describe, expect, it } from 'vitest';
import { WATERCOLOR_STARTER_8_SET } from '../watercolorCatalog';
import {
  buildWatercolorCalibrationLayout,
  buildWatercolorCalibrationPdf,
  generateSyntheticWatercolorScan,
  ingestWatercolorSwatchScan,
} from '../watercolorCalibration';

describe('watercolorCalibration', () => {
  it('builds a valid physical-mm PDF card with 3 boxes (Masstone, Tea, Lifted) per pigment', () => {
    const layout = buildWatercolorCalibrationLayout({
      paperSize: 'letter',
      pigments: WATERCOLOR_STARTER_8_SET,
      paperHex: '#FAF7F0',
    });

    expect(layout.pigments).toHaveLength(8);
    expect(Object.keys(layout.patchLookup)).toHaveLength(8 * 3);

    const pdf = buildWatercolorCalibrationPdf(layout, { filledPreview: false });
    const header = new TextDecoder().decode(pdf.subarray(0, 8));
    expect(header).toContain('%PDF-1.');
    expect(pdf.length).toBeGreaterThan(2000);
  });

  it('rectifies a synthetic distorted scan and extracts calibrated Masstone, Tea, and empirical staining', () => {
    const layout = buildWatercolorCalibrationLayout({
      paperSize: 'letter',
      pigments: WATERCOLOR_STARTER_8_SET,
      paperHex: '#FAF7F0',
    });
    const synth = generateSyntheticWatercolorScan(layout, {
      width: 900,
      paperHex: '#FAF7F0',
      distort: true,
    });

    const ingested = ingestWatercolorSwatchScan(synth.rgba, synth.width, synth.height, layout);
    expect(ingested.ok).toBe(true);
    expect(ingested.calibratedCount).toBeGreaterThanOrEqual(6);
    expect(ingested.stainingMeasuredCount).toBeGreaterThanOrEqual(6);

    // Phthalo Blue (heavy staining) should measure higher empirical staining than low-staining Ultramarine
    const phthalo = ingested.entries['phthalo-blue-gs'];
    const ultra = ingested.entries['ultramarine'];
    expect(phthalo?.measuredStaining).toBeDefined();
    expect(ultra?.measuredStaining).toBeDefined();
    if (phthalo?.measuredStaining !== undefined && ultra?.measuredStaining !== undefined) {
      expect(phthalo.measuredStaining).toBeGreaterThan(ultra.measuredStaining);
    }
  });
});
