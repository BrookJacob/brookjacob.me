import { describe, expect, it } from 'vitest';
import {
  NEOCOLOR_II_10_CODES,
  NEOCOLOR_II_15_CODES,
  NEOCOLOR_II_30_SET,
  NEOCOLOR_II_DIAMETER_MM,
  analyzeNeocolorShopping,
  formatLightfastnessStars,
  getDisabledCodesForSetSize,
  getNonArchivalStickCodes,
} from '../neocolorCatalog';

describe('neocolorCatalog', () => {
  it('defines consistent nested 10, 15, and 30 stick sets with lightfastness ratings', () => {
    expect(NEOCOLOR_II_DIAMETER_MM).toBe(8.65);
    expect(NEOCOLOR_II_30_SET.length).toBe(30);
    expect(NEOCOLOR_II_10_CODES.size).toBe(10);
    expect(NEOCOLOR_II_15_CODES.size).toBe(15);

    const allCodes = new Set(NEOCOLOR_II_30_SET.map((s) => s.code));
    for (const c of NEOCOLOR_II_10_CODES) {
      expect(NEOCOLOR_II_15_CODES.has(c)).toBe(true);
      expect(allCodes.has(c)).toBe(true);
    }
    for (const c of NEOCOLOR_II_15_CODES) {
      expect(allCodes.has(c)).toBe(true);
    }

    for (const st of NEOCOLOR_II_30_SET) {
      expect([1, 2, 3]).toContain(st.lightfastness);
      expect(formatLightfastnessStars(st.lightfastness).length).toBe(st.lightfastness);
    }

    expect(getDisabledCodesForSetSize(10).length).toBe(20);
    expect(getDisabledCodesForSetSize(15).length).toBe(15);
    expect(getDisabledCodesForSetSize(30).length).toBe(0);
    expect(getNonArchivalStickCodes(2).length).toBeGreaterThan(0);
  });

  it('recommends Box of 10 + singles vs Box of 15 vs Box of 30 accurately', () => {
    // Palette completely inside Box of 10
    const report10 = analyzeNeocolorShopping([
      { code: '001', name: 'White', hex: '#FFFFFF', coveragePct: 40 },
      { code: '009', name: 'Black', hex: '#222222', coveragePct: 30 },
      { code: '160', name: 'Cobalt Blue', hex: '#1E72B9', coveragePct: 30 },
    ]);
    expect(report10.sets[10].coveredAreaPct).toBe(100);
    expect(report10.sets[10].singlesToAdd.length).toBe(0);
    expect(report10.recommended.setSize).toBe(10);
    expect(report10.fugitiveSticks.length).toBe(0);

    // Palette using 10-set + 4 Box-15 extras + 1 Box-30 extra -> should recommend Box of 15 + 1 single
    const report15 = analyzeNeocolorShopping([
      { code: '001', name: 'White', hex: '#FFFFFF', coveragePct: 20 },
      { code: '035', name: 'Ochre', hex: '#DA9544', coveragePct: 20 },
      { code: '060', name: 'Vermilion', hex: '#EB4027', coveragePct: 20 },
      { code: '140', name: 'Ultramarine', hex: '#24499A', coveragePct: 15 },
      { code: '171', name: 'Turquoise Blue', hex: '#0097A9', coveragePct: 15 },
      { code: '159', name: 'Prussian Blue', hex: '#18355E', coveragePct: 10 },
    ]);
    expect(report15.sets[15].singlesToAdd.map((s) => s.code)).toEqual(['159']);
    expect(report15.sets[15].coveredAreaPct).toBe(90);
    expect(report15.recommended.setSize).toBe(15);
    expect(report15.fugitiveSticks.map((s) => s.code)).toEqual(['035']);

    // Wide 24-stick palette -> should recommend Box of 30
    const wideSticks = NEOCOLOR_II_30_SET.slice(0, 26).map((s) => ({
      code: s.code,
      name: s.name,
      hex: s.hex,
      coveragePct: 100 / 26,
    }));
    const report30 = analyzeNeocolorShopping(wideSticks);
    expect(report30.recommended.setSize).toBe(30);
    expect(report30.sets[30].singlesToAdd.length).toBe(0);
  });
});
