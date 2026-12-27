/**
 * CarveTab
 *
 * Pro inspector Carve tab combining printmaker review warnings
 * (InsightsPanel + ContrastPanel) at the top with the step-by-step carving
 * script below (including a one-click Copy button).
 */
import { useMemo, type FC } from 'react';
import type { AdjacentContrastPair } from '../../../lib/labels';
import { REACH_ERROR_WARNING_DELTA_E } from '../../../lib/overprint';
import {
  buildCssGradientPreview,
  buildCssGradientPreviewFromStops,
  formatPassRangeLabel,
  type CompiledRainbowRoll,
} from '../../../lib/rainbowRoll';
import { useStudio } from '../state/useStudio';
import { InsightsPanel } from '../InsightsPanel';
import { ContrastPanel, getPairKey } from '../ContrastPanel';
import { HelpTip } from '../HelpTip';
import { IconCheck, IconCopy } from '../../studios/shared/StudioIcons';

export const CarveTab: FC = () => {
  const { snapshot, ui, worker, paint, analysis, io } = useStudio();
  const { rainbowRolls } = snapshot;
  const { inks, swatches, overprintPlan, compiledRainbowRolls } = worker;

  const passRollMap = useMemo(() => {
    const idToIdx = new Map<string, number>();
    inks.forEach((ink, i) => idToIdx.set(ink.id, i));
    const compiledById = new Map<string, CompiledRainbowRoll>();
    if (compiledRainbowRolls) {
      for (const c of compiledRainbowRolls.rolls) compiledById.set(c.id, c);
    }
    const map = new Map<number, { label: string; angle: number; gradientCss: string }>();
    for (const roll of rainbowRolls) {
      const indices = roll.inkIds
        .map((id) => idToIdx.get(id))
        .filter((i): i is number => i !== undefined && i < swatches.length)
        .sort((a, b) => a - b);
      if (indices.length < 2) continue;
      const colors = indices.map((i) => ({
        hex: overprintPlan?.stack[i]?.hex ?? swatches[i].hex,
      }));
      const compiled = compiledById.get(roll.id);
      const entry = {
        label: formatPassRangeLabel(indices),
        angle: roll.angle,
        gradientCss:
          compiled && compiled.stops.length > 0
            ? buildCssGradientPreviewFromStops(compiled.stops, 90, roll.colorSpace)
            : buildCssGradientPreview(colors, 90, roll.reversed, roll.colorSpace),
      };
      for (const idx of indices) map.set(idx, entry);
    }
    return map;
  }, [compiledRainbowRolls, inks, overprintPlan, rainbowRolls, swatches]);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-5">
      {/* Deterministic Printmaker Insights */}
      <InsightsPanel
        insights={analysis.insights}
        onAction={ui.handleInsightAction}
        showSpeckOverlay={analysis.showSpeckOverlay}
      />

      {/* Adjacency Contrast Check */}
      <div className="pt-4 border-t border-paper-border/70 dark:border-carbon-border/70">
        <ContrastPanel
          result={analysis.contrastResult}
          showContrastOverlay={analysis.showContrastOverlay}
          onToggleContrastOverlay={() => {
            analysis.setShowContrastOverlay((v) => !v);
            analysis.setHighlightedPairKey(null);
          }}
          highlightedPairKey={analysis.highlightedPairKey}
          onHighlightPair={(pair: AdjacentContrastPair | null) => {
            if (!pair) {
              analysis.setHighlightedPairKey(null);
            } else {
              analysis.setHighlightedPairKey(getPairKey(pair.inkA, pair.inkB));
              analysis.setShowContrastOverlay(true);
            }
          }}
          onMergeBIntoA={(inkA, inkB) => paint.handleReplaceInk(inkB, inkA)}
          onRecolorInk={(inkIdx) => {
            const targetInk = inks[inkIdx];
            if (targetInk) {
              ui.setEditingStripInkId(targetInk.id);
              ui.setInspectorTab('layers');
            }
          }}
          helpSlot={<HelpTip topic="contrastCheck" />}
        />
      </div>

      {/* Step-by-step Reduction Carving Script */}
      <section
        aria-label="Reduction carving guide"
        className="pt-4 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
            Carving Script
          </h3>
          <button
            type="button"
            disabled={swatches.length === 0}
            onClick={() => void io.handleCopyCarvingScript()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 cursor-pointer"
          >
            {io.scriptCopyFeedback ? (
              <>
                <IconCheck className="w-3 h-3 text-green-600 dark:text-green-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <IconCopy className="w-3 h-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>

        <div className="p-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-[11px] text-amber-900 dark:text-amber-200 leading-snug">
          <strong className="font-mono">Step 0 · Highlight carve</strong>
          <br />
          Carve away unprinted paper areas (
          <span className="font-mono">
            {(overprintPlan?.paper.hex ?? '#FAF8F5').toUpperCase()}
          </span>
          ) before rolling Pass 1.
        </div>

        <ol className="space-y-2 list-none p-0 m-0">
          {swatches.map((swatch, idx) => {
            const inkHex = (
              overprintPlan?.inks[idx]?.hex ??
              swatch.inkHex ??
              swatch.hex
            ).toUpperCase();
            const simHex = (overprintPlan?.stack[idx]?.hex ?? swatch.hex).toUpperCase();
            const targetHex = swatch.hex.toUpperCase();
            const reachErr = overprintPlan?.reachError[idx] ?? 0;
            const isOverprintAdjusted = inkHex !== targetHex;
            const rollInfo = passRollMap.get(idx);

            return (
              <li
                key={`${swatch.inkPass}-${swatch.hex}`}
                className="p-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg flex items-start justify-between gap-2 text-[11px] leading-snug"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <strong className="font-mono text-paper-text dark:text-carbon-text">
                      Pass {swatch.inkPass} · {inkHex}
                    </strong>
                    {rollInfo && (
                      <span
                        className="inline-flex items-center gap-1 text-[9px] font-mono uppercase px-1 rounded border border-paper-accent/40 dark:border-carbon-accent/40 bg-paper-accent/10 dark:bg-carbon-accent/15 text-paper-text dark:text-carbon-text"
                        title={`Rainbow Roll: ${rollInfo.label} @ ${rollInfo.angle}°`}
                      >
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-1.5 rounded-[2px] border border-black/20"
                          style={{ background: rollInfo.gradientCss, forcedColorAdjust: 'none' }}
                        />
                        <span>Roll {rollInfo.angle}°</span>
                      </span>
                    )}
                    {swatch.isPinned && (
                      <span className="text-[9px] font-mono uppercase px-1 rounded bg-paper-border/40 dark:bg-carbon-border/40 text-paper-muted dark:text-carbon-muted">
                        Pin
                      </span>
                    )}
                    {reachErr >= REACH_ERROR_WARNING_DELTA_E && (
                      <span className="text-[10px] font-semibold px-1 rounded bg-red-600/15 text-red-700 dark:text-red-300">
                        ΔE {reachErr.toFixed(1)}
                      </span>
                    )}
                  </div>
                  <p className="text-paper-muted dark:text-carbon-muted m-0">
                    {idx < swatches.length - 1
                      ? `Print ${inkHex}, then carve areas that stay ${simHex}.`
                      : `Final pass (${inkHex}). Lock in outlines and detail cuts.`}
                  </p>
                  {isOverprintAdjusted && (
                    <p className="text-[10px] font-mono text-paper-muted/85 dark:text-carbon-muted/85 m-0">
                      Target {targetHex} → Mixed {simHex}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0 pt-0.5">
                  <span
                    className="w-5 h-5 rounded border border-black/20"
                    style={{ backgroundColor: inkHex }}
                    title={`Mix ink: ${inkHex}`}
                  />
                  {isOverprintAdjusted && (
                    <span
                      className="w-5 h-5 rounded border border-black/20"
                      style={{ backgroundColor: simHex }}
                      title={`Overprint appearance: ${simHex}`}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
};
