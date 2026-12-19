import { describe, it, expect } from 'vitest';
import { createStarterInkLibrary } from '../inkLibrary';
import {
  buildCalibrationCardLayout,
  generateSyntheticCardScan,
} from '../calibrationCard';
import { detectCardFiducials, ingestWarpedCard, warpCardScanToCanonical } from '../scanAlignment';
import { fitInksFromObservations, type FitObservation } from '../inkFitting';

describe('inkFitting (16-band regularized Kubelka-Munk)', () => {
  it('recovers solid, tint, and order-dependent overprint patches from a synthetic distorted scan', () => {
    const lib = createStarterInkLibrary();
    const extender = lib.find((i) => i.isExtender)!;
    const yellow = lib.find((i) => i.id === 'starter-hansa-yellow')!;
    const blue = lib.find((i) => i.id === 'starter-phthalo-blue')!;
    const red = lib.find((i) => i.id === 'starter-cad-red-hue')!;
    const inks = [yellow, blue, red];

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
      dpi: 90,
      rotationDeg: 2.0,
      lightingGradient: 0.1,
      whiteBalanceGain: [1.0, 0.96, 0.91],
      noiseAmplitude: 1.5,
    });
    const det = detectCardFiducials(scan.rgba, scan.width, scan.height);
    expect(det.found).toBe(true);
    const warped = warpCardScanToCanonical(scan.rgba, scan.width, scan.height, layout, det.corners!, 820)!;
    const ingested = ingestWarpedCard(warped.rgba, warped.width, warped.height, layout);

    const observations: FitObservation[] = ingested.samples
      .filter((s) => s.patch.kind === 'solid' || s.patch.kind === 'tint' || s.patch.kind === 'overprint')
      .map((s) => ({
        patchCode: s.patch.code,
        kind: s.patch.kind as 'solid' | 'tint' | 'overprint',
        primaryInkId: s.patch.primaryInkId!,
        secondaryInkId: s.patch.secondaryInkId,
        inkRatio: s.patch.inkRatio,
        measuredHex: s.correctedHex,
        substrateHex: layout.paperHex,
      }));

    const report = fitInksFromObservations(inks, observations, {
      extender,
      outerPasses: 3,
      innerIterations: 80,
    });

    expect(report.cancelled).toBe(false);
    expect(report.results).toHaveLength(3);
    expect(report.overallMeanDeltaE).toBeLessThan(3.5);
    // Transparent blue should have lower hiding power than opaque red
    const fitBlue = report.results.find((r) => r.inkId === blue.id)!;
    const fitRed = report.results.find((r) => r.inkId === red.id)!;
    expect(fitRed.opacityEstimate).toBeGreaterThan(fitBlue.opacityEstimate);
  });
});
