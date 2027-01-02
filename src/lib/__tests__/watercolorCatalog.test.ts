import { describe, expect, it } from 'vitest';
import {
  ALL_WATERCOLOR_PIGMENTS_BY_ID,
  NEOCOLOR_LIQUID_PALETTE_SET,
  WATERCOLOR_STARTER_8_SET,
  WATERCOLOR_STUDIO_14_SET,
  classifyPigmentPair,
  getPaletteForMode,
} from '../watercolorCatalog';

describe('watercolorCatalog', () => {
  it('encodes the exact Crash Course Starter 8 split-primary + earths pigments', () => {
    expect(WATERCOLOR_STARTER_8_SET).toHaveLength(8);
    const codes = new Set(WATERCOLOR_STARTER_8_SET.map((p) => p.pigmentCode));
    expect(codes.has('PY3')).toBe(true);
    expect(codes.has('PY150')).toBe(true);
    expect(codes.has('PV19')).toBe(true);
    expect(codes.has('PR255')).toBe(true);
    expect(codes.has('PB29')).toBe(true);
    expect(codes.has('PB15:3')).toBe(true);
    expect(codes.has('PBr7')).toBe(true);
    expect(codes.has('PY43')).toBe(true);
  });

  it('expands to 14 studio tubes including PG7 and PB35', () => {
    expect(WATERCOLOR_STUDIO_14_SET).toHaveLength(14);
    expect(ALL_WATERCOLOR_PIGMENTS_BY_ID.get('phthalo-green')?.pigmentCode).toBe('PG7');
    expect(ALL_WATERCOLOR_PIGMENTS_BY_ID.get('cerulean-blue')?.granulation).toBeGreaterThan(0.8);
  });

  it('maps Neocolor II Box of 30 into liquid palette while excluding opaque White 001 by default', () => {
    expect(NEOCOLOR_LIQUID_PALETTE_SET).toHaveLength(30);
    const liquidMode = getPaletteForMode('neocolor-ii-liquid');
    expect(liquidMode).toHaveLength(29);
    expect(liquidMode.some((p) => p.pigmentCode === 'NC-001')).toBe(false);
  });

  it('recognizes classic Crash Course Section 7 pairings', () => {
    const ultra = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('ultramarine')!;
    const sienna = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('burnt-sienna')!;
    const pGreen = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('phthalo-green')!;
    const rose = ALL_WATERCOLOR_PIGMENTS_BY_ID.get('quinacridone-rose')!;

    expect(classifyPigmentPair(ultra, sienna)?.label).toBe('Classic Neutral Gray');
    expect(classifyPigmentPair(pGreen, rose)?.label).toBe('Luminous Near-Black');
    expect(classifyPigmentPair(ultra, rose)?.label).toBe('Vivid Violet');
  });
});
