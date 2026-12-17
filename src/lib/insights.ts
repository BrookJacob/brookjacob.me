import type { AdjacencyContrastResult } from './labels';
import type { StudioSettings } from '../components/quantization/studioSettings';

export type InsightSeverity = 'info' | 'tip' | 'warn';

export type InsightActionId =
  | 'highlight-specks'
  | 'lower-palette'
  | 'show-contrast'
  | 'remove-unused';

export interface InsightAction {
  id: InsightActionId;
  label: string;
}

export interface Insight {
  id: string;
  severity: InsightSeverity;
  title: string;
  body: string;
  action?: InsightAction;
}

export interface InsightStats {
  coverage: number[];
  speckCount: number;
  speckPixelCount: number;
  totalPixels: number;
  contrastResult: AdjacencyContrastResult;
  lastChangeMovedPercent?: number | null;
}

/**
 * Deterministic, rule-based printmaking diagnostic insights from final labels + active settings.
 */
export const computeInsights = (
  stats: InsightStats,
  settings: Pick<StudioSettings, 'paletteSize' | 'motherMix' | 'preFilterMode' | 'minIslandArea'>
): Insight[] => {
  const insights: Insight[] = [];
  const { coverage, speckCount, contrastResult, lastChangeMovedPercent } = stats;

  // 1. Optional "Last change" note
  if (typeof lastChangeMovedPercent === 'number' && lastChangeMovedPercent >= 0.1) {
    insights.push({
      id: 'last-change',
      severity: 'info',
      title: `Last change reassigned ${lastChangeMovedPercent.toFixed(1)}% of pixels`,
      body:
        lastChangeMovedPercent > 25
          ? 'That adjustment reshaped a large share of your ink regions—check the Carving Guide and weak boundaries before cutting.'
          : 'Most shapes stayed stable while refining local color boundaries.',
    });
  }

  // 2. Isolated specks under 25px
  if (speckCount > 0) {
    const isHigh = speckCount >= 40;
    insights.push({
      id: 'isolated-specks',
      severity: isHigh ? 'warn' : 'tip',
      title: `${speckCount.toLocaleString()} isolated ${speckCount === 1 ? 'speck' : 'specks'} under 25px`,
      body: isHigh
        ? `${speckCount.toLocaleString()} tiny regions under 25px are very hard to carve cleanly on linoleum: try more pre-blur, raise Smallest Speck, or paint them out with the brush.`
        : `${speckCount} small ${speckCount === 1 ? 'island' : 'islands'} under 25px remain. You can leave them as texture or clean them up with Region Fill or the brush.`,
      action: { id: 'highlight-specks', label: 'Highlight specks' },
    });
  }

  // 3. Unused or low-coverage (<1%) inks
  const unusedCount = coverage.filter((c) => c <= 0).length;
  const lowCoveragePasses: number[] = [];
  for (let i = 0; i < coverage.length; i++) {
    if (coverage[i] > 0 && coverage[i] < 1) {
      lowCoveragePasses.push(i + 1);
    }
  }

  if (unusedCount > 0) {
    insights.push({
      id: 'unused-inks',
      severity: 'warn',
      title: `${unusedCount} unused ${unusedCount === 1 ? 'ink' : 'inks'} (0% area)`,
      body: 'Manual edits or merges left at least one pass with no pixels. Removing unused inks simplifies your carving script.',
      action: { id: 'remove-unused', label: 'Remove unused inks' },
    });
  }

  if (lowCoveragePasses.length > 0) {
    const passList = lowCoveragePasses.map((p) => `Pass ${p}`).join(', ');
    insights.push({
      id: 'low-coverage-inks',
      severity: 'tip',
      title: `${lowCoveragePasses.length} ${lowCoveragePasses.length === 1 ? 'ink covers' : 'inks cover'} under 1% of the block`,
      body: `${passList} ${lowCoveragePasses.length === 1 ? 'occupies' : 'occupy'} less than 1% of the print. Consider lowering Total Ink Colors or merging small accents into a nearby pass to save a printing run.`,
      action:
        settings.paletteSize > 2
          ? { id: 'lower-palette', label: `Try ${Math.max(2, settings.paletteSize - lowCoveragePasses.length)} inks` }
          : undefined,
    });
  }

  // 4. Weak adjacent boundaries summary
  if (contrastResult.flaggedPairs.length > 0) {
    const hasSevere = contrastResult.flaggedPairs.some((p) => p.severity === 'error');
    insights.push({
      id: 'weak-contrast',
      severity: hasSevere ? 'warn' : 'tip',
      title: contrastResult.summaryText,
      body: hasSevere
        ? 'At least one touching ink pair has ΔE2000 < 6 and will likely read as a single flat shape on paper. Recolor one ink for more contrast or merge them.'
        : 'Some neighboring inks have soft tonal or hue separation. Audition a slight lightness shift or merge if they do not need separate carves.',
      action: { id: 'show-contrast', label: 'Show weak edges' },
    });
  }

  // 5. Darkest ink coverage implication for carving
  if (coverage.length > 0) {
    const darkestPct = coverage[coverage.length - 1];
    let body: string;
    if (darkestPct >= 35) {
      body = `Your final dark pass covers ${darkestPct.toFixed(1)}% of the print—strong dark massing that keeps plenty of uncut linoleum standing for the final press run.`;
    } else if (darkestPct <= 8) {
      body = `Your final dark pass covers only ${darkestPct.toFixed(1)}% of the print. Expect delicate key lines and small raised islands—turn on Protect Darkest Ink and use a sharp V-gouge.`;
    } else {
      body = `Your final dark pass covers ${darkestPct.toFixed(1)}% of the print, giving a balanced key layer with manageable carving detail.`;
    }
    insights.push({
      id: 'darkest-ink-coverage',
      severity: 'info',
      title: `Final pass (Pass ${coverage.length}) covers ${darkestPct.toFixed(1)}%`,
      body,
    });
  }

  // 6. Mother color effect explanation
  if (settings.motherMix === 0) {
    insights.push({
      id: 'mother-mix',
      severity: 'info',
      title: 'Mother color is off (0%)',
      body: 'Inks keep their full raw chroma from the source image. Adding 10–15% mother color can pull disparate hues into a more cohesive print edition.',
    });
  } else if (settings.motherMix < 15) {
    insights.push({
      id: 'mother-mix',
      severity: 'info',
      title: `Subtle mother undertone (${settings.motherMix}%)`,
      body: `Mixing ${settings.motherMix}% mother color gently ties the palette together while preserving most of the original contrast between passes.`,
    });
  } else {
    insights.push({
      id: 'mother-mix',
      severity: 'tip',
      title: `Strong mother harmony (${settings.motherMix}%)`,
      body: `At ${settings.motherMix}% mix, inks share a pronounced tonal family—great for moody cohesion, though watch the Contrast check for neighboring passes getting too close.`,
    });
  }

  return insights;
};
