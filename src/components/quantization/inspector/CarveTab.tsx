/**
 * CarveTab
 *
 * Pro inspector Carve tab combining printmaker review warnings
 * (InsightsPanel + ContrastPanel) at the top with the step-by-step carving
 * script below (including a one-click Copy button).
 */
import { useMemo, useState, type FC } from 'react';
import type { AdjacentContrastPair } from '../../../lib/labels';
import { REACH_ERROR_WARNING_DELTA_E } from '../../../lib/overprint';
import {
  CARVING_MEDIUM_OPTIONS,
  type CarvingMediumId,
} from '../../../lib/engravingHatching';
import {
  estimateEditionInkUsage,
  evaluatePassCarvingPreflight,
} from '../../../lib/quantizationPreflight';
import { useInkLibrary } from '../../../hooks/useInkLibrary';
import { ciede2000 } from '../../../lib/color';
import { hexToRgb, rgbToLab } from '../../../lib/colorMath';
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
  const { snapshot, passes, ui, worker, paint, analysis, io } = useStudio();
  const { rainbowRolls } = snapshot;
  const { inks, swatches, overprintPlan, compiledRainbowRolls, getFinalLabels, imageSize } = worker;
  const inkLib = useInkLibrary();

  const { printWidthIn, setPrintWidthIn } = ui;
  const [editionSize, setEditionSize] = useState<number>(20);
  const [widthDraft, setWidthDraft] = useState<string | null>(null);
  const [editionDraft, setEditionDraft] = useState<string | null>(null);
  const [carvingMedium, setCarvingMedium] = useState<CarvingMediumId>('battleship-lino');

  // Split 2D EDT ridge preflight from editionSize ink-batch arithmetic so changing editionSize never re-runs EDT
  const passIdx = swatches.length > 0 ? Math.max(0, Math.min(swatches.length - 1, passes.currentStep - 1)) : 0;

  const ridgePreflight = useMemo(() => {
    const finalLabels = getFinalLabels();
    if (!finalLabels || imageSize.width === 0 || imageSize.height === 0 || swatches.length === 0) {
      return null;
    }
    return evaluatePassCarvingPreflight(
      finalLabels,
      imageSize.width,
      imageSize.height,
      passIdx,
      printWidthIn,
      carvingMedium
    );
  }, [
    getFinalLabels,
    worker.revision,
    imageSize.width,
    imageSize.height,
    swatches.length,
    passIdx,
    printWidthIn,
    carvingMedium,
  ]);

  const batchEstimate = useMemo(() => {
    const finalLabels = getFinalLabels();
    if (!finalLabels || imageSize.width === 0 || imageSize.height === 0 || swatches.length === 0) {
      return null;
    }
    return estimateEditionInkUsage({
      labels: finalLabels,
      width: imageSize.width,
      height: imageSize.height,
      passHexes: swatches.map((s, idx) => overprintPlan?.inks[idx]?.hex ?? s.hex),
      printWidthIn,
      editionSize,
    });
  }, [
    getFinalLabels,
    worker.revision,
    imageSize.width,
    imageSize.height,
    swatches,
    overprintPlan,
    printWidthIn,
    editionSize,
  ]);

  const physicalPreflight =
    ridgePreflight && batchEstimate ? { ridge: ridgePreflight, batch: batchEstimate, passIdx } : null;

  const closestLibraryMatches = useMemo(() => {
    if (inkLib.pigmentInks.length === 0 || swatches.length === 0) return [];
    return swatches.map((s, idx) => {
      const hex = overprintPlan?.inks[idx]?.hex ?? s.hex;
      const rgb = hexToRgb(hex);
      const lab = rgbToLab(rgb.r, rgb.g, rgb.b);
      let bestName = '';
      let bestDe = Infinity;
      for (const libInk of inkLib.pigmentInks) {
        const lRgb = hexToRgb(libInk.nominalHex);
        const de = ciede2000(lab, rgbToLab(lRgb.r, lRgb.g, lRgb.b));
        if (de < bestDe) {
          bestDe = de;
          bestName = libInk.name;
        }
      }
      return { name: bestName, deltaE: Math.round(bestDe * 10) / 10 };
    });
  }, [inkLib.pigmentInks, swatches, overprintPlan]);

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

      {/* Physical mm Gouge Preflight & Edition Ink Usage Estimator */}
      {physicalPreflight && (
        <section
          aria-label="Physical carving preflight and ink estimator"
          className="pt-4 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-2.5 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
              Physical Preflight &amp; Ink Batch
            </h3>
            <span
              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded uppercase ${
                physicalPreflight.ridge.status === 'fragile'
                  ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                  : physicalPreflight.ridge.status === 'caution'
                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {physicalPreflight.ridge.status}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <label className="space-y-0.5">
              <span className="text-paper-muted dark:text-carbon-muted">Width (in) · Export &amp; Preflight</span>
              <input
                type="number"
                min={2}
                max={36}
                step={0.5}
                value={widthDraft ?? printWidthIn}
                onFocus={() => setWidthDraft(String(printWidthIn))}
                onChange={(e) => {
                  const raw = e.target.value;
                  setWidthDraft(raw);
                  const parsed = parseFloat(raw);
                  if (Number.isFinite(parsed) && parsed >= 2 && parsed <= 36) {
                    setPrintWidthIn(parsed);
                  }
                }}
                onBlur={(e) => {
                  const parsed = parseFloat(e.target.value);
                  if (Number.isFinite(parsed)) {
                    setPrintWidthIn(Math.max(2, Math.min(36, parsed)));
                  }
                  setWidthDraft(null);
                }}
                className="w-full px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-paper-muted dark:text-carbon-muted">Edition Prints</span>
              <input
                type="number"
                min={1}
                max={500}
                step={1}
                value={editionDraft ?? editionSize}
                onFocus={() => setEditionDraft(String(editionSize))}
                onChange={(e) => {
                  const raw = e.target.value;
                  setEditionDraft(raw);
                  const parsed = parseInt(raw, 10);
                  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 500) {
                    setEditionSize(parsed);
                  }
                }}
                onBlur={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  if (Number.isFinite(parsed)) {
                    setEditionSize(Math.max(1, Math.min(500, parsed)));
                  }
                  setEditionDraft(null);
                }}
                className="w-full px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono"
              />
            </label>
          </div>

          <label className="block space-y-0.5 text-[11px]">
            <span className="text-paper-muted dark:text-carbon-muted">Block Medium</span>
            <select
              value={carvingMedium}
              onChange={(e) => setCarvingMedium(e.target.value as CarvingMediumId)}
              className="w-full px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
            >
              {CARVING_MEDIUM_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} (≥ {m.minBridgeMm} mm)
                </option>
              ))}
            </select>
          </label>

          <div className="p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 text-[11px] font-mono space-y-1">
            <div className="flex justify-between">
              <span className="text-paper-muted dark:text-carbon-muted">Print Size</span>
              <span>
                {physicalPreflight.ridge.physicalWidthMm} × {physicalPreflight.ridge.physicalHeightMm} mm
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-paper-muted dark:text-carbon-muted">
                Pass {physicalPreflight.passIdx + 1} Fragile Ridges
              </span>
              <span>
                {physicalPreflight.ridge.fragileSharePct.toFixed(1)}% (min ~
                {physicalPreflight.ridge.estimatedMinFeatureMm} mm)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-paper-muted dark:text-carbon-muted">
                Edition Ink ({editionSize}×)
              </span>
              <span>
                {physicalPreflight.batch.totalGrams} g · {physicalPreflight.batch.totalMl} mL
              </span>
            </div>
          </div>

          {closestLibraryMatches.length > 0 && (
            <div className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted space-y-0.5">
              <div className="uppercase tracking-wider">Closest Ink Library Matches</div>
              {closestLibraryMatches.slice(0, 6).map((m, i) => (
                <div key={i} className="flex justify-between gap-2">
                  <span className="truncate">
                    P{i + 1}: {m.name}
                  </span>
                  <span>
                    ΔE {m.deltaE} · {physicalPreflight.batch.passes[i]?.estimatedGrams ?? 0}g
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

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
