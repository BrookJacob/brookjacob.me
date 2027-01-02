import { describe, expect, it } from 'vitest';
import {
  ALL_WATERCOLOR_PIGMENTS_BY_ID,
  WATERCOLOR_STARTER_8_SET,
} from '../watercolorCatalog';
import {
  buildPigmentGlazingGrid,
  buildPigmentMixingChart,
  resolvePigmentConsistencyRgb,
  simulateDryGlazePair,
  simulateWetPigmentMix,
} from '../watercolorMixing';

describe('watercolorMixing', () => {
  it('glazing yellow over dry blue yields optical green (G channel dominates R and B)', () => {
    const yellow = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('hansa-yellow-light')!;
    const blue = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('phthalo-blue-gs')!;
    const res = simulateDryGlazePair(blue, yellow, '#FAF7F0', 'coffee', 'milk');
    expect(res.rgb[1]).toBeGreaterThan(res.rgb[0]);
    expect(res.rgb[1]).toBeGreaterThan(res.rgb[2] * 0.85);
  });

  it('scores heavy-staining Phthalo Blue as lower glaze disturbance risk than granulating Ultramarine', () => {
    const phthalo = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('phthalo-blue-gs')!;
    const ultra = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('ultramarine')!;
    const yellow = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('new-gamboge')!;

    const overPhthalo = simulateDryGlazePair(phthalo, yellow);
    const overUltra = simulateDryGlazePair(ultra, yellow);
    expect(overPhthalo.disturbanceScore).toBeLessThan(overUltra.disturbanceScore);
    expect(overPhthalo.disturbanceRisk).toBe('low');
    expect(overUltra.disturbanceRisk).toBe('high');
  });

  it('shifts color lighter/brighter at Tea consistency than Butter masstone', () => {
    const gamboge = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('new-gamboge')!;
    const tea = resolvePigmentConsistencyRgb(gamboge, 'tea');
    const butter = resolvePigmentConsistencyRgb(gamboge, 'butter');
    const lumTea = tea[0] + tea[1] + tea[2];
    const lumButter = butter[0] + butter[1] + butter[2];
    expect(lumTea).toBeGreaterThan(lumButter);
  });

  it('flags mudRisk when more than 3 pigments are mixed together', () => {
    const four = WATERCOLOR_STARTER_8_SET.slice(0, 4).map((pigment) => ({ pigment, weight: 1 }));
    const two = WATERCOLOR_STARTER_8_SET.slice(0, 2).map((pigment) => ({ pigment, weight: 1 }));
    expect(simulateWetPigmentMix(four).mudRisk).toBe(true);
    expect(simulateWetPigmentMix(two).mudRisk).toBe(false);
  });

  it('builds complete N×N Mixing Chart and Glazing Grid matrices', () => {
    const subset = WATERCOLOR_STARTER_8_SET.slice(0, 4);
    const mix = buildPigmentMixingChart(subset, '#FAF7F0', 'milk');
    const glaze = buildPigmentGlazingGrid(subset, '#FAF7F0', 'coffee');
    expect(mix).toHaveLength(4);
    expect(mix[0]).toHaveLength(4);
    expect(mix[1][1].isDiagonal).toBe(true);
    expect(glaze).toHaveLength(4);
    expect(glaze[0]).toHaveLength(4);
  });
});
