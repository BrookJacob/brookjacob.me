import { useMemo, useState, type FC } from 'react';
import {
  NEAR_DUPLICATE_DELTA_E,
  type ColorSwatch,
  type NearDuplicatePair,
} from '../../lib/colorMath';
import {
  DEFAULT_GLOBAL_ADJUSTMENTS,
  getInkDisplayColor,
  isNeutralAdjustments,
  isValidHexColor,
  type GlobalColorAdjustments,
  type Ink,
} from '../../lib/color';
import {
  REACH_ERROR_WARNING_DELTA_E,
  type OverprintPlan,
} from '../../lib/overprint';
import { HelpTip } from './HelpTip';

export interface InkPaletteTabProps {
  id: string;
  labelledBy: string;
  isActive: boolean;
  inks: Ink[];
  swatches: ColorSwatch[];
  overprintPlan: OverprintPlan | null;
  coverage?: number[];
  currentStep: number;
  nearDuplicatePairs: NearDuplicatePair[];
  globalAdjustments: GlobalColorAdjustments;
  onGlobalAdjustmentsChange: (next: GlobalColorAdjustments) => void;
  onSetInkOverride: (inkId: string, hex: string | null) => void;
  onResetAllOverrides: () => void;
  onSortByLightness: () => void;
  onMergeSwatches: (indexA: number, indexB: number) => void;
  onMergeAllNearDuplicates: () => void;
  onReplaceInk?: (fromIndex: number, toIndex: number) => void;
  onRemoveUnusedInks?: () => void;
  onDownloadPaletteJson?: () => void;
  onDownloadPaletteGpl?: () => void;
  onUploadPalette?: () => void;
}

export const InkPaletteTab: FC<InkPaletteTabProps> = ({
  id,
  labelledBy,
  isActive,
  inks,
  swatches,
  overprintPlan,
  coverage,
  currentStep,
  nearDuplicatePairs,
  globalAdjustments,
  onGlobalAdjustmentsChange,
  onSetInkOverride,
  onResetAllOverrides,
  onSortByLightness,
  onMergeSwatches,
  onMergeAllNearDuplicates,
  onReplaceInk,
  onRemoveUnusedInks,
  onDownloadPaletteJson,
  onDownloadPaletteGpl,
  onUploadPalette,
}) => {
  const [editingInkId, setEditingInkId] = useState<string | null>(null);
  const [hexDrafts, setHexDrafts] = useState<Record<string, string>>({});
  const [replaceTargetByInk, setReplaceTargetByInk] = useState<Record<string, number>>({});

  const nearDuplicateHexSet = useMemo(() => {
    const set = new Set<string>();
    for (const pair of nearDuplicatePairs) {
      set.add(pair.swatchA.hex);
      set.add(pair.swatchB.hex);
    }
    return set;
  }, [nearDuplicatePairs]);

  const overrideCount = useMemo(
    () => inks.filter((ink) => Boolean(ink.overrideColor)).length,
    [inks]
  );
  const hasGlobalChanges = !isNeutralAdjustments(globalAdjustments);
  const unusedCount = coverage ? coverage.filter((c) => c <= 0).length : 0;

  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={!isActive}
      className={isActive ? 'space-y-4 min-w-0' : 'hidden'}
    >
      {/* Fast-Tier Global Recolor & Pass Order Controls */}
      <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/10 space-y-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-semibold text-paper-text dark:text-carbon-text inline-flex items-center gap-1.5">
              <span>Recolor Inks (Instant Repaint)</span>
              <HelpTip topic="recolor" />
              <HelpTip topic="globalAdjustments" />
            </h3>
            <p className="text-[11px] text-paper-muted dark:text-carbon-muted mt-0.5 leading-snug">
              <strong>Pins</strong> steer K-Means clustering; <strong>recoloring</strong> only repaints existing regions without re-clustering or changing pass order. Global Lab/LCH adjustments skip inks with a custom override.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {onDownloadPaletteJson && (
              <button
                type="button"
                onClick={onDownloadPaletteJson}
                disabled={inks.length === 0}
                title="Download current displayed palette as JSON"
                className="px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
              >
                Download Palette
              </button>
            )}
            {onDownloadPaletteGpl && (
              <button
                type="button"
                onClick={onDownloadPaletteGpl}
                disabled={inks.length === 0}
                title="Download current displayed palette as GIMP .gpl"
                className="px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-mono font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
              >
                .gpl
              </button>
            )}
            {onUploadPalette && (
              <button
                type="button"
                onClick={onUploadPalette}
                title="Upload a .json, .gpl, or hex palette (colors far from this photo are automatically avoided)"
                className="px-2.5 py-1 rounded-lg border border-blue-600/50 bg-blue-600/10 text-blue-700 dark:text-blue-300 text-[11px] font-semibold hover:bg-blue-600/20 cursor-pointer"
              >
                Upload Palette
              </button>
            )}
            <button
              type="button"
              onClick={onSortByLightness}
              disabled={inks.length <= 1}
              className="px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
            >
              Sort passes by lightness
            </button>
            {(overrideCount > 0 || hasGlobalChanges) && (
              <button
                type="button"
                onClick={() => {
                  onGlobalAdjustmentsChange(DEFAULT_GLOBAL_ADJUSTMENTS);
                  onResetAllOverrides();
                }}
                className="px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-semibold hover:bg-paper-border/20 cursor-pointer"
              >
                Reset All
              </button>
            )}
            {unusedCount > 0 && onRemoveUnusedInks && (
              <button
                type="button"
                onClick={onRemoveUnusedInks}
                className="px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-200 text-[11px] font-semibold hover:bg-amber-500/25 cursor-pointer"
              >
                Remove {unusedCount} unused
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-[11px] font-medium text-paper-text dark:text-carbon-text">
              <span>Hue Shift</span>
              <span className="font-mono text-paper-muted dark:text-carbon-muted">
                {globalAdjustments.hueShift > 0 ? `+${globalAdjustments.hueShift}°` : `${globalAdjustments.hueShift}°`}
              </span>
            </span>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={globalAdjustments.hueShift}
              onChange={(e) =>
                onGlobalAdjustmentsChange({
                  ...globalAdjustments,
                  hueShift: Number(e.target.value),
                })
              }
              className="w-full accent-blue-600 cursor-pointer"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-[11px] font-medium text-paper-text dark:text-carbon-text">
              <span>Saturation</span>
              <span className="font-mono text-paper-muted dark:text-carbon-muted">
                {globalAdjustments.saturation}%
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={200}
              step={1}
              value={globalAdjustments.saturation}
              onChange={(e) =>
                onGlobalAdjustmentsChange({
                  ...globalAdjustments,
                  saturation: Number(e.target.value),
                })
              }
              className="w-full accent-blue-600 cursor-pointer"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-[11px] font-medium text-paper-text dark:text-carbon-text">
              <span>Lightness (L*)</span>
              <span className="font-mono text-paper-muted dark:text-carbon-muted">
                {globalAdjustments.lightness > 0 ? `+${globalAdjustments.lightness}` : globalAdjustments.lightness}
              </span>
            </span>
            <input
              type="range"
              min={-30}
              max={30}
              step={1}
              value={globalAdjustments.lightness}
              onChange={(e) =>
                onGlobalAdjustmentsChange({
                  ...globalAdjustments,
                  lightness: Number(e.target.value),
                })
              }
              className="w-full accent-blue-600 cursor-pointer"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-[11px] font-medium text-paper-text dark:text-carbon-text">
              <span>Warmth (Lab b*)</span>
              <span className="font-mono text-paper-muted dark:text-carbon-muted">
                {globalAdjustments.warmth > 0 ? `+${globalAdjustments.warmth}` : globalAdjustments.warmth}
              </span>
            </span>
            <input
              type="range"
              min={-30}
              max={30}
              step={1}
              value={globalAdjustments.warmth}
              onChange={(e) =>
                onGlobalAdjustmentsChange({
                  ...globalAdjustments,
                  warmth: Number(e.target.value),
                })
              }
              className="w-full accent-blue-600 cursor-pointer"
            />
          </label>
        </div>

        {(hasGlobalChanges || overrideCount > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-paper-muted dark:text-carbon-muted">
            {overrideCount > 0 && (
              <span>
                <span className="inline-block w-2 h-2 rounded-full bg-blue-600 mr-1 align-middle" />
                {overrideCount} custom-recolored {overrideCount === 1 ? 'ink' : 'inks'} (unaffected by global sliders)
              </span>
            )}
            {hasGlobalChanges && (
              <button
                type="button"
                onClick={() => onGlobalAdjustmentsChange(DEFAULT_GLOBAL_ADJUSTMENTS)}
                className="underline hover:text-paper-text dark:hover:text-carbon-text cursor-pointer"
              >
                Reset global sliders
              </button>
            )}
          </div>
        )}
      </div>

      {nearDuplicatePairs.length > 0 && (
        <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              Near-Duplicate Inks Detected ({nearDuplicatePairs.length} pair{nearDuplicatePairs.length === 1 ? '' : 's'} with ΔE &lt; {NEAR_DUPLICATE_DELTA_E})
            </div>
            {nearDuplicatePairs.length > 1 && swatches.length > 2 && (
              <button
                type="button"
                onClick={onMergeAllNearDuplicates}
                className="px-2.5 py-1 rounded text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer shrink-0"
              >
                Merge All Similar
              </button>
            )}
          </div>
          <p className="text-[11px] text-amber-900/80 dark:text-amber-200/80">
            Separating nearly identical inks wastes a reduction carve. Merge a pair to combine their regions into one pass:
          </p>
          <div className="flex flex-col gap-1.5">
            {nearDuplicatePairs.map((pair) => (
              <div
                key={`${pair.indexA}-${pair.indexB}-${pair.swatchA.hex}-${pair.swatchB.hex}`}
                className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-amber-500/30 bg-paper-bg/80 dark:bg-carbon-bg/80"
              >
                <div className="flex items-center gap-2 flex-wrap font-mono text-[11px]">
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-3.5 h-3.5 rounded border border-black/20 inline-block shrink-0"
                      style={{ backgroundColor: pair.swatchA.hex }}
                    />
                    <span>Pass {pair.swatchA.inkPass} ({pair.swatchA.hex.toUpperCase()})</span>
                  </span>
                  <span className="text-paper-muted dark:text-carbon-muted">+</span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-3.5 h-3.5 rounded border border-black/20 inline-block shrink-0"
                      style={{ backgroundColor: pair.swatchB.hex }}
                    />
                    <span>Pass {pair.swatchB.inkPass} ({pair.swatchB.hex.toUpperCase()})</span>
                  </span>
                  <span className="text-[10px] font-sans font-semibold text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded bg-amber-500/15">
                    ΔE {pair.deltaE.toFixed(1)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onMergeSwatches(pair.indexA, pair.indexB)}
                  disabled={swatches.length <= 2}
                  className="px-2.5 py-1 rounded text-[11px] font-semibold border border-amber-600/50 text-amber-900 dark:text-amber-200 hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                >
                  Merge
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 min-w-0">
        {swatches.map((swatch, idx) => {
          const ink = inks[idx];
          const inkId = ink?.id ?? `swatch-${idx}`;
          const isOverridden = Boolean(ink?.overrideColor);
          const isEditing = editingInkId === inkId;
          const displayColor = ink ? getInkDisplayColor(ink, globalAdjustments) : swatch;
          const isUnused = coverage && coverage[idx] !== undefined && coverage[idx] <= 0;

          const isNearDup = nearDuplicateHexSet.has(swatch.hex);
          const inkHex = overprintPlan?.inks[idx]?.hex ?? swatch.inkHex ?? swatch.hex;
          const simHex = overprintPlan?.stack[idx]?.hex ?? swatch.hex;
          const reachErr = overprintPlan?.reachError[idx] ?? 0;
          const isUnreachable = reachErr >= REACH_ERROR_WARNING_DELTA_E;

          const currentDraft = hexDrafts[inkId] ?? displayColor.hex;

          return (
            <div
              key={inkId}
              className={`p-3 rounded-xl border text-xs flex flex-col gap-2.5 transition-all min-w-0 ${
                swatch.inkPass <= currentStep
                  ? isNearDup || isUnreachable
                    ? 'border-amber-500/70 bg-amber-500/5'
                    : 'border-paper-text/30 dark:border-carbon-text/30 bg-paper-border/10 dark:bg-carbon-border/10'
                  : 'opacity-45 border-dashed border-gray-400'
              }`}
            >
              {/* Card Header: Pass #, Lightness, Badges */}
              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                <span className="font-mono font-bold text-paper-text dark:text-carbon-text inline-flex items-center gap-1.5">
                  {isOverridden && (
                    <span
                      className="w-2 h-2 rounded-full bg-blue-600 inline-block shrink-0"
                      title="Custom recolor override active"
                    />
                  )}
                  <span>Pass {swatch.inkPass}</span>
                  <span className="font-normal text-[10px] text-paper-muted dark:text-carbon-muted">
                    • L* {Math.round(swatch.lightness)}
                    {coverage && coverage[idx] !== undefined
                      ? ` • ${coverage[idx].toFixed(1)}%`
                      : ''}
                  </span>
                </span>

                <div className="flex items-center gap-1 flex-wrap">
                  {isUnused && (
                    <span className="text-[10px] font-mono uppercase tracking-wider bg-gray-600 text-white rounded px-1.5 py-0.5">
                      Unused
                    </span>
                  )}
                  {isOverridden && (
                    <span className="text-[10px] font-mono uppercase tracking-wider bg-blue-600 text-white rounded px-1.5 py-0.5">
                      Recolored
                    </span>
                  )}
                  {swatch.isPinned && (
                    <span
                      className="text-[10px] font-mono uppercase tracking-wider bg-black/75 text-white rounded px-1.5 py-0.5"
                      title="User-pinned target color"
                    >
                      Pinned
                    </span>
                  )}
                  {isNearDup && (
                    <span
                      className="text-[10px] font-mono uppercase tracking-wider bg-amber-600/90 text-white rounded px-1.5 py-0.5"
                      title={`Close to another ink (ΔE < ${NEAR_DUPLICATE_DELTA_E})`}
                    >
                      Similar
                    </span>
                  )}
                  {isUnreachable && (
                    <span
                      className="text-[10px] font-mono font-semibold bg-red-600/90 text-white rounded px-1.5 py-0.5"
                      title={`Target color cannot be fully reached over the previous pass at this opacity/mode (ΔE ${reachErr.toFixed(1)} error)`}
                    >
                      ΔE {reachErr.toFixed(1)}
                    </span>
                  )}
                </div>
              </div>

              {/* Three Chips: Display (clickable to recolor) / Ink / Simulated */}
              <div className="grid grid-cols-3 gap-1.5 min-w-0">
                <div className="flex flex-col items-center gap-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (isEditing) {
                        setEditingInkId(null);
                      } else {
                        setHexDrafts((prev) => ({ ...prev, [inkId]: displayColor.hex }));
                        setEditingInkId(inkId);
                      }
                    }}
                    aria-expanded={isEditing}
                    aria-label={`Recolor Pass ${swatch.inkPass} swatch (${displayColor.hex.toUpperCase()})`}
                    title="Click to recolor this ink without re-clustering"
                    className={`w-full h-9 rounded-md border shadow-inner cursor-pointer transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${
                      isEditing ? 'ring-2 ring-blue-600 border-blue-600' : 'border-black/15'
                    }`}
                    style={{ backgroundColor: displayColor.hex }}
                  />
                  <span className="text-[9px] uppercase tracking-wider text-paper-muted dark:text-carbon-muted font-semibold">
                    {isOverridden ? 'Override' : 'Target'}
                  </span>
                  <span className="font-mono text-[10px] font-semibold uppercase text-paper-text dark:text-carbon-text truncate max-w-full">
                    {displayColor.hex}
                  </span>
                </div>

                <div className="flex flex-col items-center gap-1 min-w-0">
                  <div
                    className="w-full h-9 rounded-md border border-black/15 shadow-inner"
                    style={{ backgroundColor: inkHex }}
                    title={`Ink to mix and print: ${inkHex.toUpperCase()}`}
                  />
                  <span className="text-[9px] uppercase tracking-wider text-paper-muted dark:text-carbon-muted font-semibold">
                    Ink
                  </span>
                  <span className="font-mono text-[10px] font-semibold uppercase text-paper-text dark:text-carbon-text truncate max-w-full">
                    {inkHex}
                  </span>
                </div>

                <div className="flex flex-col items-center gap-1 min-w-0">
                  <div
                    className="w-full h-9 rounded-md border border-black/15 shadow-inner"
                    style={{ backgroundColor: simHex }}
                    title={`Simulated overprint result: ${simHex.toUpperCase()}`}
                  />
                  <span className="text-[9px] uppercase tracking-wider text-paper-muted dark:text-carbon-muted font-semibold">
                    Simulated
                  </span>
                  <span className="font-mono text-[10px] font-semibold uppercase text-paper-text dark:text-carbon-text truncate max-w-full">
                    {simHex}
                  </span>
                </div>
              </div>

              {/* Inline Recolor Editor */}
              {isEditing && ink && (
                <div className="pt-2 border-t border-paper-border/60 dark:border-carbon-border/60 space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label={`Color picker for Pass ${swatch.inkPass}`}
                      value={displayColor.hex}
                      onChange={(e) => {
                        setHexDrafts((prev) => ({ ...prev, [inkId]: e.target.value }));
                        onSetInkOverride(ink.id, e.target.value);
                      }}
                      className="w-8 h-7 rounded border border-paper-border dark:border-carbon-border cursor-pointer bg-transparent shrink-0"
                    />
                    <input
                      type="text"
                      aria-label={`Hex color for Pass ${swatch.inkPass}`}
                      value={currentDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setHexDrafts((prev) => ({ ...prev, [inkId]: val }));
                        const normalized = val.startsWith('#') ? val : `#${val}`;
                        if (isValidHexColor(normalized)) {
                          onSetInkOverride(ink.id, normalized.toLowerCase());
                        }
                      }}
                      maxLength={7}
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono text-[11px] uppercase"
                    />
                    {isOverridden && (
                      <button
                        type="button"
                        onClick={() => {
                          onSetInkOverride(ink.id, null);
                          setHexDrafts((prev) => ({ ...prev, [inkId]: ink.targetColor.hex }));
                        }}
                        className="px-2 py-1 rounded border border-paper-border dark:border-carbon-border text-[10px] font-semibold hover:bg-paper-border/20 cursor-pointer shrink-0"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  {isOverridden && (
                    <div className="text-[10px] text-paper-muted dark:text-carbon-muted font-mono">
                      Clustered target: {ink.targetColor.hex.toUpperCase()}
                    </div>
                  )}
                </div>
              )}

              {/* Keyboard-accessible Replace Ink A with B */}
              {onReplaceInk && inks.length > 1 && (
                <div className="pt-2 border-t border-paper-border/40 dark:border-carbon-border/40 flex items-center gap-1.5">
                  <label className="sr-only" htmlFor={`replace-${inkId}`}>
                    Replace Pass {swatch.inkPass} pixels with another ink
                  </label>
                  <select
                    id={`replace-${inkId}`}
                    value={replaceTargetByInk[inkId] ?? (idx === 0 ? 1 : 0)}
                    onChange={(e) =>
                      setReplaceTargetByInk((prev) => ({
                        ...prev,
                        [inkId]: Number(e.target.value),
                      }))
                    }
                    className="flex-1 min-w-0 text-[11px] px-1.5 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text"
                  >
                    {inks.map((other, otherIdx) =>
                      otherIdx === idx ? null : (
                        <option key={other.id} value={otherIdx}>
                          Pass {otherIdx + 1} ({getInkDisplayColor(other, globalAdjustments).hex.toUpperCase()})
                        </option>
                      )
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const targetIdx = replaceTargetByInk[inkId] ?? (idx === 0 ? 1 : 0);
                      if (targetIdx !== idx) {
                        onReplaceInk(idx, targetIdx);
                      }
                    }}
                    className="px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-semibold hover:bg-paper-border/20 cursor-pointer shrink-0"
                  >
                    Replace with
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
