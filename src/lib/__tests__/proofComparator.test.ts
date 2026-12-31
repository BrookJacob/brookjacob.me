import { describe, it, expect } from 'vitest';
import { createStarterInkLibrary } from '../inkLibrary';
import {
  analyzeProofDiscrepancy,
  computeDeltaEMap,
  computeEditionSpread,
  generateSyntheticProofScan,
  replanRemainingPasses,
  simulateProofState,
  type ComparatorPassConfig,
} from '../proofComparator';

describe('proofComparator', () => {
  const lib = createStarterInkLibrary();
  const width = 48;
  const height = 48;
  const labels = new Uint8Array(width * height);
  // Quadrant layout: pass 0, 1, 2, 3
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const q = (y >= 24 ? 2 : 0) + (x >= 24 ? 1 : 0);
      labels[y * width + x] = q;
    }
  }

  const passes: ComparatorPassConfig[] = [
    { pass: 1, label: 'Yellow', nominalHex: '#f0c419', inkRecord: lib.find((i) => i.id === 'starter-hansa-yellow') },
    { pass: 2, label: 'Red', nominalHex: '#c83e2b', inkRecord: lib.find((i) => i.id === 'starter-cad-red-hue') },
    { pass: 3, label: 'Blue', nominalHex: '#0b4f8a', inkRecord: lib.find((i) => i.id === 'starter-phthalo-blue') },
    { pass: 4, label: 'Black', nominalHex: '#1f1e1c', inkRecord: lib.find((i) => i.id === 'starter-carbon-black') },
  ];

  it('produces zero ΔE when scan matches simulation identically', () => {
    const sim = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 2,
      engine: 'spectral-km',
      overprintMode: 'multiply',
      inkOpacity: 85,
      inkGainPx: 0,
      densityVariation: 0,
    });
    const deMap = computeDeltaEMap(sim.rgba, sim.rgba, width, height);
    const summary = analyzeProofDiscrepancy({
      simRgba: sim.rgba,
      scanRgba: sim.rgba,
      deltaEMap: deMap,
      labels,
      inkedMask: sim.inkedMask,
      paperRgb: sim.paperRgb,
      passes,
      width,
      height,
      scanDpi: 150,
    });
    expect(summary.meanDeltaE).toBe(0);
    expect(summary.missingInkPct).toBe(0);
    expect(summary.strayInkPct).toBe(0);
  });

  it('detects synthetic color drift, registration shift, and edition spread', () => {
    const sim = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 2,
      engine: 'spectral-km',
      overprintMode: 'opaque',
      inkOpacity: 100,
      inkGainPx: 0,
      densityVariation: 0,
    });

    const scan1 = generateSyntheticProofScan(sim.rgba, width, height, {
      shiftXpx: 3,
      colorShiftRgb: [22, -12, -15],
      dropoutRate: 0.08,
      paperRgb: sim.paperRgb,
    });
    const scan2 = generateSyntheticProofScan(sim.rgba, width, height, {
      colorShiftRgb: [-10, 8, 6],
    });

    const deMap = computeDeltaEMap(sim.rgba, scan1, width, height);
    const summary = analyzeProofDiscrepancy({
      simRgba: sim.rgba,
      scanRgba: scan1,
      deltaEMap: deMap,
      labels,
      inkedMask: sim.inkedMask,
      paperRgb: sim.paperRgb,
      passes,
      width,
      height,
      scanDpi: 150,
      marginSwatch: { expectedHex: '#c83e2b', measuredRgb: [225, 48, 30] },
    });

    expect(summary.meanDeltaE).toBeGreaterThan(3);
    expect(summary.colorOffsetSummary.magnitude).toBeGreaterThan(1);
    expect(summary.marginSwatchCheck).toBeDefined();

    const spread = computeEditionSpread([scan1, scan2], width, height);
    expect(spread.meanSpreadDeltaE).toBeGreaterThan(2);
  });

  it('re-plans remaining passes non-destructively from measured substrate', () => {
    const plan = replanRemainingPasses({
      passes,
      completedPass: 2,
      measuredPassRegionHex: '#b87a52', // shifted warmer/darker than expected
      libraryInks: lib,
      maxInks: 2,
      allowExtender: true,
    });
    expect(plan.suggestions).toHaveLength(2);
    expect(plan.suggestions[0].pass).toBe(3);
    expect(plan.suggestions[1].pass).toBe(4);
    expect(plan.suggestions[0].suggestedRecipe).not.toBeNull();
  });

  it('produces visible pixel texture from densityVariation across opaque inks and overprint engines', () => {
    const flatKm = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 4,
      engine: 'spectral-km',
      overprintMode: 'opaque',
      inkOpacity: 100,
      inkGainPx: 0,
      densityVariation: 0,
    });
    const variedKm = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 4,
      engine: 'spectral-km',
      overprintMode: 'opaque',
      inkOpacity: 100,
      inkGainPx: 0,
      densityVariation: 0.25,
    });
    const variedOpaque = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 4,
      engine: 'quantization-overprint',
      overprintMode: 'opaque',
      inkOpacity: 100,
      inkGainPx: 0,
      densityVariation: 0.25,
    });
    const flatOpaque = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 4,
      engine: 'quantization-overprint',
      overprintMode: 'opaque',
      inkOpacity: 100,
      inkGainPx: 0,
      densityVariation: 0,
    });

    const maxDiff = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => {
      let best = 0;
      for (let i = 0; i < a.length; i += 4) {
        const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
        if (d > best) best = d;
      }
      return best;
    };

    expect(maxDiff(flatKm.rgba, variedKm.rgba)).toBeGreaterThan(15);
    expect(maxDiff(flatOpaque.rgba, variedOpaque.rgba)).toBeGreaterThan(15);
  });

  it('expands inked coverage on positive inkGainPx and contracts on negative inkGainPx deterministically', () => {
    const base = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 2,
      engine: 'quantization-overprint',
      overprintMode: 'opaque',
      inkOpacity: 100,
      inkGainPx: 0,
      densityVariation: 0,
    });
    const dilated = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 2,
      engine: 'quantization-overprint',
      overprintMode: 'opaque',
      inkOpacity: 100,
      inkGainPx: 2,
      densityVariation: 0,
    });
    const eroded = simulateProofState({
      width,
      height,
      labels,
      paperHex: '#faf8f5',
      passes,
      upToPass: 2,
      engine: 'quantization-overprint',
      overprintMode: 'opaque',
      inkOpacity: 100,
      inkGainPx: -2,
      densityVariation: 0,
    });

    const countInked = (mask: Uint8Array) => mask.reduce((acc, v) => acc + (v > 0 ? 1 : 0), 0);
    // Pass 1 covers the whole block (labels >= 0), while pass 2 covers labels >= 1 (3 quadrants).
    // Check that pixel (23, 10) near the pass-2 vertical edge (x=24) flips to pass-2 red when dilated!
    const edgeIdx = (10 * width + 23) * 4;
    expect(dilated.rgba[edgeIdx]).not.toBe(base.rgba[edgeIdx]);
    // And pixel (25, 10) inside pass-2 erodes back to pass-1 yellow when inkGainPx = -2
    const innerIdx = (10 * width + 25) * 4;
    expect(eroded.rgba[innerIdx]).not.toBe(base.rgba[innerIdx]);
    expect(countInked(dilated.inkedMask)).toBeGreaterThanOrEqual(countInked(eroded.inkedMask));
  });
});
