import { describe, it, expect } from 'vitest';
import { createStarterInkLibrary } from '../inkLibrary';
import {
  buildCalibrationCardLayout,
  generateSyntheticCardScan,
} from '../calibrationCard';
import {
  applyHomography,
  computeHomography,
  detectCardFiducials,
  estimateSharpnessLaplacian,
  ingestWarpedCard,
  warpCardScanToCanonical,
} from '../scanAlignment';
import { ciede2000 } from '../color';
import { hexToRgb, rgbToLab } from '../colorMath';

describe('scanAlignment & calibration card ingestion', () => {
  it('computes exact projective homography round trips', () => {
    const src = [
      { x: 10, y: 20 },
      { x: 210, y: 15 },
      { x: 220, y: 310 },
      { x: 5, y: 295 },
    ];
    const dst = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 300 },
      { x: 0, y: 300 },
    ];
    const H = computeHomography(src, dst);
    expect(H).not.toBeNull();
    for (let i = 0; i < 4; i++) {
      const mapped = applyHomography(H!, src[i].x, src[i].y);
      expect(mapped.x).toBeCloseTo(dst[i].x, 4);
      expect(mapped.y).toBeCloseTo(dst[i].y, 4);
    }
  });

  it('detects corner fiducials, recovers rotation, flattens uneven lighting, and samples patches accurately', () => {
    const lib = createStarterInkLibrary();
    const extender = lib.find((i) => i.isExtender)!;
    const inks = lib.filter((i) => !i.isExtender).slice(1, 4); // Yellow, Red, Magenta

    const layout = buildCalibrationCardLayout({
      paperSize: 'letter',
      inks,
      extender,
      tintSteps: 2,
      patchSizeMm: 18,
      gapMm: 4,
      includeGrayRef: true,
      mirrored: false,
      carveFriendly: false,
      paperHex: '#faf8f5',
    });

    const scan = generateSyntheticCardScan(layout, {
      dpi: 96,
      rotationDeg: 2.8,
      lightingGradient: 0.16,
      whiteBalanceGain: [1.0, 0.94, 0.86],
      noiseAmplitude: 2,
    });

    const sharp = estimateSharpnessLaplacian(scan.rgba, scan.width, scan.height);
    expect(sharp.isBlurry).toBe(false);

    const det = detectCardFiducials(scan.rgba, scan.width, scan.height);
    expect(det.found).toBe(true);
    expect(det.orientationDetected).toBe(true);
    expect(det.corners).not.toBeNull();

    const warped = warpCardScanToCanonical(
      scan.rgba,
      scan.width,
      scan.height,
      layout,
      det.corners!,
      900
    );
    expect(warped).not.toBeNull();

    const ingested = ingestWarpedCard(warped!.rgba, warped!.width, warped!.height, layout, {
      whiteStrength: 1.0,
      grayStrength: 1.0,
    });

    expect(ingested.lighting.uniformityStatus).not.toBe('ok'); // gradient was 16%
    expect(ingested.idVerifiedCount).toBeGreaterThanOrEqual(layout.patches.length - 2);

    // Check color recovery accuracy across solid, tint, and overprint patches!
    const errors = ingested.samples
      .filter((s) => s.patch.kind !== 'gray-ref')
      .map((s) => {
        const exp = hexToRgb(s.patch.previewHex);
        return ciede2000(s.lab, rgbToLab(exp.r, exp.g, exp.b));
      });
    const meanDe = errors.reduce((a, b) => a + b, 0) / errors.length;
    expect(meanDe).toBeLessThan(4.5);
  });
});
