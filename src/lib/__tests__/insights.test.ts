import { describe, it, expect } from 'vitest';
import { computeInsights } from '../insights';
import { STARTING_RECIPES } from '../recipes';
import { HELP_TEXT } from '../helpText';
import { studioSettingsReducer, DEFAULT_STUDIO_SETTINGS } from '../../components/quantization/studioSettings';
import type { AdjacencyContrastResult } from '../labels';
import { hexToRgbColor } from '../color';

const emptyContrast: AdjacencyContrastResult = {
  totalEdgeLength: 1000,
  allPairs: [],
  flaggedPairs: [],
  flaggedEdgeShare: 0,
  summaryText: '0 weak boundaries (0.0% of edge length)',
};

describe('computeInsights', () => {
  it('flags isolated specks under 25px with a highlight action', () => {
    const insights = computeInsights(
      {
        coverage: [40, 35, 25],
        speckCount: 412,
        speckPixelCount: 1800,
        totalPixels: 100000,
        contrastResult: emptyContrast,
      },
      { paletteSize: 3, motherMix: 0, preFilterMode: 'off', minIslandArea: 0 }
    );

    const speckCard = insights.find((c) => c.id === 'isolated-specks');
    expect(speckCard).toBeDefined();
    expect(speckCard?.severity).toBe('warn');
    expect(speckCard?.title).toContain('412');
    expect(speckCard?.action?.id).toBe('highlight-specks');
  });

  it('flags low-coverage (<1%) and unused (0%) inks and suggests lowering palette size', () => {
    const insights = computeInsights(
      {
        coverage: [50, 0, 0.4, 49.6],
        speckCount: 0,
        speckPixelCount: 0,
        totalPixels: 10000,
        contrastResult: emptyContrast,
      },
      { paletteSize: 4, motherMix: 12, preFilterMode: 'gaussian', minIslandArea: 10 }
    );

    expect(insights.find((c) => c.id === 'unused-inks')?.action?.id).toBe('remove-unused');
    expect(insights.find((c) => c.id === 'low-coverage-inks')?.action?.id).toBe('lower-palette');
    expect(insights.find((c) => c.id === 'darkest-ink-coverage')?.body).toContain('49.6%');
    expect(insights.find((c) => c.id === 'mother-mix')?.title).toContain('12%');
  });

  it('includes weak-contrast warning and last-change note when present', () => {
    const weakContrast: AdjacencyContrastResult = {
      totalEdgeLength: 500,
      allPairs: [],
      flaggedPairs: [
        {
          inkA: 0,
          inkB: 1,
          colorA: hexToRgbColor('#555555'),
          colorB: hexToRgbColor('#595959'),
          boundaryLength: 100,
          boundaryShare: 0.2,
          deltaE: 2.1,
          deltaL: 1.5,
          severity: 'error',
          lowValueContrast: true,
          reason: 'Will likely read as one shape',
        },
      ],
      flaggedEdgeShare: 0.2,
      summaryText: '1 weak boundary (20.0% of edge length)',
    };

    const insights = computeInsights(
      {
        coverage: [50, 45, 5],
        speckCount: 0,
        speckPixelCount: 0,
        totalPixels: 10000,
        contrastResult: weakContrast,
        lastChangeMovedPercent: 31.4,
      },
      { paletteSize: 3, motherMix: 20, preFilterMode: 'off', minIslandArea: 0 }
    );

    expect(insights.find((c) => c.id === 'weak-contrast')?.severity).toBe('warn');
    expect(insights.find((c) => c.id === 'last-change')?.title).toContain('31.4%');
    expect(insights.find((c) => c.id === 'darkest-ink-coverage')?.body).toContain('V-gouge');
    expect(insights.find((c) => c.id === 'mother-mix')?.severity).toBe('tip');
  });
});

describe('STARTING_RECIPES & HELP_TEXT', () => {
  it('all recipes apply cleanly through studioSettingsReducer without losing valid ranges', () => {
    for (const recipe of STARTING_RECIPES) {
      const next = studioSettingsReducer(DEFAULT_STUDIO_SETTINGS, {
        type: 'LOAD_SETTINGS',
        settings: recipe.settings,
      });
      expect(next.paletteSize).toBe(recipe.settings.paletteSize);
      expect(next.paletteSize).toBeGreaterThanOrEqual(2);
    }
  });

  it('all help text entries have non-empty label and body', () => {
    for (const entry of Object.values(HELP_TEXT)) {
      expect(entry.label.trim().length).toBeGreaterThan(0);
      expect(entry.body.trim().length).toBeGreaterThan(10);
    }
  });
});
