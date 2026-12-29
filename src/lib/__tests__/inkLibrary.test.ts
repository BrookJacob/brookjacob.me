import { describe, it, expect } from 'vitest';
import {
  INK_LIBRARY_FORMAT,
  INK_LIBRARY_SCHEMA_VERSION,
  createCranfieldCaligoProcessInks,
  createInMemoryInkLibrary,
  createStarterInkLibrary,
  createUncalibratedInk,
  migrateLibraryEnvelope,
  serializeRecipesCsv,
} from '../inkLibrary';

describe('Ink Library model, migrations, and API', () => {
  it('seeds realistic starter inks with valid 16-band K/S spectra', () => {
    const starter = createStarterInkLibrary();
    expect(starter.length).toBeGreaterThanOrEqual(6);
    expect(starter.some((i) => i.isExtender)).toBe(true);
    for (const ink of starter) {
      expect(ink.kSpectrum).toHaveLength(16);
      expect(ink.sSpectrum).toHaveLength(16);
      expect(ink.opacityEstimate).toBeGreaterThanOrEqual(0);
      expect(ink.opacityEstimate).toBeLessThanOrEqual(1);
      expect(ink.kSpectrum.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
      expect(ink.sSpectrum.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
    }
  });

  it('provides the 6-tube Cranfield Caligo Safe Wash Process Set with valid K/S spectra', () => {
    const caligo = createCranfieldCaligoProcessInks();
    expect(caligo).toHaveLength(6);
    const ids = caligo.map((i) => i.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'caligo-sw-process-blue',
        'caligo-sw-process-red',
        'caligo-sw-process-yellow',
        'caligo-sw-black',
        'caligo-sw-opaque-white',
        'caligo-sw-extender',
      ])
    );
    expect(caligo.every((i) => i.brand === 'Cranfield Caligo Safe Wash')).toBe(true);
    expect(caligo.find((i) => i.id === 'caligo-sw-extender')?.isExtender).toBe(true);
    for (const ink of caligo) {
      expect(ink.kSpectrum).toHaveLength(16);
      expect(ink.sSpectrum).toHaveLength(16);
      expect(ink.kSpectrum.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
      expect(ink.sSpectrum.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
    }

    const starterIds = new Set(createStarterInkLibrary().map((i) => i.id));
    for (const id of ids) {
      expect(starterIds.has(id)).toBe(true);
    }
  });

  it('migrates v0 bare ink array without K/S spectra into schema v1', () => {
    const legacy = [
      { id: 'old-blue', name: 'Prussian Blue', brand: 'Shop', type: 'transparent', hex: '#14345a' },
      { bad: true },
    ];
    const { envelope, warnings } = migrateLibraryEnvelope(legacy);
    expect(envelope.format).toBe(INK_LIBRARY_FORMAT);
    expect(envelope.schemaVersion).toBe(INK_LIBRARY_SCHEMA_VERSION);
    expect(envelope.inks).toHaveLength(1);
    expect(envelope.inks[0].kSpectrum).toHaveLength(16);
    expect(envelope.inks[0].nominalHex).toBe('#14345a');
    expect(envelope.recipes).toEqual([]);
    expect(warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects unsupported formats or future schema versions', () => {
    expect(() => migrateLibraryEnvelope({ format: 'wrong-format', schemaVersion: 1, inks: [] })).toThrow(
      /Unsupported library format/i
    );
    expect(() =>
      migrateLibraryEnvelope({ format: INK_LIBRARY_FORMAT, schemaVersion: 99, inks: [] })
    ).toThrow(/newer/i);
  });

  it('supports CRUD, recipes, and merge/replace JSON round trip', async () => {
    const lib = createInMemoryInkLibrary();
    const ink = createUncalibratedInk({
      id: 'ink-test-1',
      name: 'Raw Sienna',
      brand: 'Cranfield',
      type: 'semi-transparent',
      nominalHex: '#b46f2b',
    });

    await lib.save(ink);
    expect((await lib.get('ink-test-1'))?.name).toBe('Raw Sienna');
    expect(await lib.list()).toHaveLength(1);

    await lib.saveRecipe({
      id: 'rec-1',
      name: 'Warm Sky',
      edition: 'Harbor II',
      passNumber: 2,
      substrateHex: '#faf8f5',
      targetHex: '#b46f2b',
      predictedHex: '#b5702c',
      deltaE: 0.4,
      ingredients: [{ inkId: 'ink-test-1', inkName: 'Raw Sienna', ratio: 1 }],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    const exported = await lib.exportJson();
    const csv = serializeRecipesCsv(await lib.listRecipes());
    expect(csv).toContain('Warm Sky');
    expect(csv).toContain('Harbor II');

    const lib2 = createInMemoryInkLibrary();
    const res = await lib2.importJson(exported, 'replace');
    expect(res.inksImported).toBe(1);
    expect(res.recipesImported).toBe(1);
    expect((await lib2.get('ink-test-1'))?.brand).toBe('Cranfield');

    await lib2.delete('ink-test-1');
    expect(await lib2.get('ink-test-1')).toBeNull();
  });
});
