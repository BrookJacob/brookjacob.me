import { describe, expect, it } from 'vitest';
import { applyWetBrushSimulation } from '../pastelWetSim';

function makeDryPatch(w: number, h: number, dryDep: number, rgb: [number, number, number]) {
  const n = w * h;
  const paperHeight = new Float32Array(n).fill(0.5);
  const dryPigmentRgb = new Uint8ClampedArray(n * 3);
  const dryDeposit = new Float32Array(n);
  const wetPigmentRgb = new Uint8ClampedArray(n * 3);
  const wetDeposit = new Float32Array(n);
  const waterMap = new Float32Array(n);
  const wetEdgeRing = new Float32Array(n);
  const impastoHeight = new Float32Array(n);

  for (let y = 10; y <= 22; y++) {
    for (let x = 8; x <= 24; x++) {
      const p = y * w + x;
      dryDeposit[p] = dryDep;
      impastoHeight[p] = dryDep * 0.8;
      dryPigmentRgb[p * 3] = rgb[0];
      dryPigmentRgb[p * 3 + 1] = rgb[1];
      dryPigmentRgb[p * 3 + 2] = rgb[2];
      waterMap[p] = 0.85;
    }
  }

  return {
    paperHeight,
    dryPigmentRgb,
    dryDeposit,
    wetPigmentRgb,
    wetDeposit,
    waterMap,
    wetEdgeRing,
    impastoHeight,
  };
}

describe('pastelWetSim (Automatic Section 14/15 Neocolor II Physics)', () => {
  it('preserves more surviving dry wax on heavy strokes and low-agitation Damp brushes than scrubbing', () => {
    const dampHeavy = makeDryPatch(32, 32, 0.9, [36, 73, 154]);
    const scrubHeavy = makeDryPatch(32, 32, 0.9, [36, 73, 154]);
    const dampLight = makeDryPatch(32, 32, 0.25, [36, 73, 154]);

    applyWetBrushSimulation({
      width: 32,
      height: 32,
      ...dampHeavy,
      medium: 'neocolor-ii',
      waterLoad: 0.65,
      brushAgitation: 0.14,
      strokePressure: 0.95,
    });
    applyWetBrushSimulation({
      width: 32,
      height: 32,
      ...scrubHeavy,
      medium: 'neocolor-ii',
      waterLoad: 0.65,
      brushAgitation: 0.92,
      strokePressure: 0.95,
    });
    applyWetBrushSimulation({
      width: 32,
      height: 32,
      ...dampLight,
      medium: 'neocolor-ii',
      waterLoad: 0.65,
      brushAgitation: 0.14,
      strokePressure: 0.25,
    });

    const c = 16 * 32 + 16;
    // Damp brush retains significantly more dry stroke texture than scrubbing
    expect(dampHeavy.dryDeposit[c]).toBeGreaterThan(scrubHeavy.dryDeposit[c] + 0.15);
    // Heavy pressure retains higher fraction of dry wax than light pressure under identical wetting
    expect(dampHeavy.dryDeposit[c] / 0.9).toBeGreaterThan(dampLight.dryDeposit[c] / 0.25 + 0.1);
  });

  it('drifts dissolved Neocolor II pigment downward when boardTiltDeg is set', () => {
    const tilted = makeDryPatch(32, 40, 0.8, [226, 36, 42]);

    applyWetBrushSimulation({
      width: 32,
      height: 40,
      ...tilted,
      medium: 'neocolor-ii',
      waterLoad: 0.9,
      brushAgitation: 0.65,
      boardTiltDeg: 28,
      dryingSpeed: 0.8,
    });

    let topMass = 0;
    let bottomMass = 0;
    for (let x = 8; x <= 24; x++) {
      for (let y = 10; y <= 14; y++) topMass += tilted.wetDeposit[y * 32 + x];
      for (let y = 19; y <= 25; y++) bottomMass += tilted.wetDeposit[y * 32 + x];
    }
    expect(bottomMass).toBeGreaterThan(topMass * 1.15);
  });
});
