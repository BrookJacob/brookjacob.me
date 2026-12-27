/**
 * LayersTab
 *
 * Photoshop-style reduction pass panel (last pass on top, Paper base at bottom).
 * Replaces InkStrip + Swatches tab + PassScrubber.
 *
 * Includes:
 * - Overlays header: Show changed (magenta), Show edited (cyan) + Clear edits
 * - Global ink tone sliders (Radix Popover + Radix SliderField)
 * - Palette utility menu (sort by lightness, remove unused, merge similar, reset, I/O)
 * - Compact pass readout & Show All shortcut when scrubbed below top pass
 * - LayerRow list ordered from highest pass down to Pass 1 + Paper base row
 */
import { useEffect, useMemo, useState, type FC } from 'react';
import * as Toggle from '@radix-ui/react-toggle';
import * as Popover from '@radix-ui/react-popover';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  DEFAULT_GLOBAL_ADJUSTMENTS,
  getInkDisplayColor,
  isNeutralAdjustments,
} from '../../../lib/color';
import { NEAR_DUPLICATE_DELTA_E } from '../../../lib/colorMath';
import {
  buildCssGradientPreview,
  buildCssGradientPreviewFromStops,
  formatPassRangeLabel,
  type CompiledRainbowRoll,
} from '../../../lib/rainbowRoll';
import { useStudio } from '../state/useStudio';
import { SliderField } from '../../studios/shared/SliderField';
import { HelpTip } from '../HelpTip';
import { LayerRow } from './LayerRow';
import { RainbowRollCard, type RainbowRollMember } from './RainbowRollCard';
import { IconGradient, IconMore, IconSliders } from '../../studios/shared/StudioIcons';
import { PassTransport } from '../layout/PassTransport';

export interface LayersTabProps {
  isCompact?: boolean;
}

export const LayersTab: FC<LayersTabProps> = ({ isCompact = false }) => {
  const { refs, snapshot, history, passes, view, ui, worker, paint, io } = useStudio();
  const {
    settings,
    globalAdjustments,
    rainbowRolls,
    handleGlobalAdjustmentsChange,
    handleSetInkOverride,
    handleResetAllInkOverrides,
    handleCreateRainbowRoll,
    handleUpdateRainbowRoll,
    handleAutoDetectRainbowRollAngle,
    handleRemoveRainbowRoll,
    handleClearAllRainbowRolls,
  } = snapshot;
  const { inks, overprintPlan, smoothingStats, nearDuplicatePairs } = worker;

  const [selectedInkIds, setSelectedInkIds] = useState<Set<string>>(() => new Set());
  const [anchorIndex, setAnchorIndex] = useState<number | null>(null);
  const [expandedRollId, setExpandedRollId] = useState<string | null>(null);

  // Drop stale selected ink IDs when palette changes
  useEffect(() => {
    const validIds = new Set(inks.map((i) => i.id));
    setSelectedInkIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [inks]);

  const hasGlobalChanges = !isNeutralAdjustments(globalAdjustments);
  const overrideCount = useMemo(
    () => inks.filter((ink) => Boolean(ink.overrideColor)).length,
    [inks]
  );
  const unusedCount = smoothingStats?.coverage.filter((c) => c <= 0).length ?? 0;
  const hasVisibilityOverrides = passes.hiddenInkIds.size > 0 || passes.soloInkId !== null;

  // Build ordered layer indices: last pass on top (Photoshop stacking order)
  const stackedIndices = useMemo(
    () => Array.from({ length: inks.length }, (_, i) => inks.length - 1 - i),
    [inks.length]
  );

  const layerSummary = useMemo(
    () =>
      inks.map((ink, idx) => ({
        index: idx,
        label: `Pass ${idx + 1}`,
        hex: getInkDisplayColor(ink, globalAdjustments).hex,
      })),
    [inks, globalAdjustments]
  );

  // Resolved active rainbow rolls + per-ink badge lookup
  const { resolvedRolls, inkRollBadgeMap } = useMemo(() => {
    const idToIdx = new Map<string, number>();
    inks.forEach((ink, idx) => idToIdx.set(ink.id, idx));

    const compiledById = new Map<string, CompiledRainbowRoll>();
    if (worker.compiledRainbowRolls) {
      for (const compiled of worker.compiledRainbowRolls.rolls) {
        compiledById.set(compiled.id, compiled);
      }
    }

    const resolved: Array<{
      roll: (typeof rainbowRolls)[number];
      members: RainbowRollMember[];
      compiled?: CompiledRainbowRoll;
    }> = [];
    const badgeMap = new Map<string, { label: string; gradientCss: string }>();

    for (const roll of rainbowRolls) {
      const members: RainbowRollMember[] = [];
      for (const id of roll.inkIds) {
        const idx = idToIdx.get(id);
        if (idx === undefined) continue;
        const hex =
          overprintPlan?.stack[idx]?.hex ??
          getInkDisplayColor(inks[idx], globalAdjustments).hex;
        members.push({ inkId: id, index: idx, hex });
      }
      members.sort((a, b) => a.index - b.index);
      if (members.length < 2) continue;

      const compiled = compiledById.get(roll.id);
      resolved.push({ roll, members, compiled });
      const label = `Rainbow Roll (${formatPassRangeLabel(members.map((m) => m.index))})`;
      const gradientCss =
        compiled && compiled.stops.length > 0
          ? buildCssGradientPreviewFromStops(compiled.stops, 90, roll.colorSpace)
          : buildCssGradientPreview(members, 90, roll.reversed, roll.colorSpace);
      for (const m of members) {
        badgeMap.set(m.inkId, { label, gradientCss });
      }
    }

    return { resolvedRolls: resolved, inkRollBadgeMap: badgeMap };
  }, [globalAdjustments, inks, overprintPlan, rainbowRolls, worker.compiledRainbowRolls]);

  // Selected layers in ascending pass order for the inline Gradient action bar
  const selectedMembers = useMemo(() => {
    const list: Array<{ inkId: string; index: number; hex: string }> = [];
    inks.forEach((ink, idx) => {
      if (selectedInkIds.has(ink.id)) {
        list.push({
          inkId: ink.id,
          index: idx,
          hex:
            overprintPlan?.stack[idx]?.hex ??
            getInkDisplayColor(ink, globalAdjustments).hex,
        });
      }
    });
    return list;
  }, [globalAdjustments, inks, overprintPlan, selectedInkIds]);

  const isSelectionNonContiguous = useMemo(() => {
    if (selectedMembers.length < 2) return false;
    const minIdx = selectedMembers[0].index;
    const maxIdx = selectedMembers[selectedMembers.length - 1].index;
    return maxIdx - minIdx + 1 > selectedMembers.length;
  }, [selectedMembers]);

  const selectRangeBetween = (fromIdx: number, toIdx: number, additive: boolean) => {
    const lo = Math.max(0, Math.min(fromIdx, toIdx));
    const hi = Math.min(inks.length - 1, Math.max(fromIdx, toIdx));
    setSelectedInkIds((prev) => {
      const next = additive ? new Set(prev) : new Set<string>();
      for (let i = lo; i <= hi; i++) {
        const targetInk = inks[i];
        if (targetInk) next.add(targetInk.id);
      }
      return next;
    });
  };

  const handleToggleRowRangeSelect = (idx: number, shiftKey: boolean) => {
    const ink = inks[idx];
    if (!ink) return;
    if (shiftKey && anchorIndex !== null) {
      selectRangeBetween(anchorIndex, idx, true);
      return;
    }
    setSelectedInkIds((prev) => {
      const next = new Set(prev);
      if (next.has(ink.id)) next.delete(ink.id);
      else next.add(ink.id);
      return next;
    });
    setAnchorIndex(idx);
  };

  const handleCreateGradientFromSelection = () => {
    if (selectedMembers.length < 2) return;
    const createdId = handleCreateRainbowRoll(selectedMembers.map((m) => m.inkId));
    if (createdId) {
      setExpandedRollId(createdId);
      setSelectedInkIds(new Set());
    }
  };

  const handleFillSelectedRange = () => {
    if (selectedMembers.length < 2) return;
    const lo = selectedMembers[0].index;
    const hi = selectedMembers[selectedMembers.length - 1].index;
    selectRangeBetween(lo, hi, false);
  };

  const paperHex = (overprintPlan?.paper.hex ?? settings.paperHex).toUpperCase();

  return (
    <div className="flex flex-col flex-1 min-h-0 min-w-0">
      {/* Header Controls: Overlays + Tone + Utilities */}
      <div className="px-2.5 py-2 border-b border-paper-border/70 dark:border-carbon-border/70 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 flex-wrap min-w-0">
            <Toggle.Root
              pressed={view.showChangedOverlay}
              onPressedChange={(next) => view.setShowChangedOverlay(next)}
              title="Highlight pixels changed by smoothing in magenta"
              className="min-h-[26px] px-2 py-0.5 rounded-md border border-paper-border dark:border-carbon-border text-[11px] font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-pink-600 data-[state=on]:text-white data-[state=on]:border-pink-600 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              Changed
            </Toggle.Root>

            <Toggle.Root
              pressed={view.showEditedOverlay}
              onPressedChange={(next) => view.setShowEditedOverlay(next)}
              title="Highlight manually painted pixels in cyan"
              className="min-h-[26px] px-2 py-0.5 rounded-md border border-paper-border dark:border-carbon-border text-[11px] font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-sky-600 data-[state=on]:text-white data-[state=on]:border-sky-600 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              Edited{history.editedPixelCount > 0 ? ` (${history.editedPixelCount.toLocaleString()})` : ''}
            </Toggle.Root>

            {history.editedPixelCount > 0 && (
              <button
                type="button"
                onClick={paint.handleClearAllEdits}
                className="min-h-[26px] px-1.5 py-0.5 rounded-md text-[11px] font-semibold text-red-700 dark:text-red-300 hover:bg-red-500/15 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Global Ink Tone Popover */}
            <Popover.Root>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  aria-label="Global ink tone adjustments"
                  title="Global ink tone adjustments"
                  className={`min-w-[28px] min-h-[28px] rounded-md border flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
                    hasGlobalChanges
                      ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/15 text-paper-accent dark:text-carbon-accent'
                      : 'border-paper-border dark:border-carbon-border text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25'
                  }`}
                >
                  <IconSliders className="w-3.5 h-3.5" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  side={isCompact ? 'bottom' : 'left'}
                  align={isCompact ? 'end' : 'start'}
                  sideOffset={10}
                  collisionPadding={12}
                  className="z-[100] w-64 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-3 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-paper-text dark:text-carbon-text inline-flex items-center gap-1">
                      <span>Global Ink Tone</span>
                      <HelpTip topic="globalAdjustments" />
                    </span>
                    {hasGlobalChanges && (
                      <button
                        type="button"
                        onClick={() => handleGlobalAdjustmentsChange(DEFAULT_GLOBAL_ADJUSTMENTS)}
                        className="text-[11px] font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  <SliderField
                    label="Hue Shift"
                    value={globalAdjustments.hueShift}
                    min={-180}
                    max={180}
                    valueDisplay={
                      globalAdjustments.hueShift > 0
                        ? `+${globalAdjustments.hueShift}°`
                        : `${globalAdjustments.hueShift}°`
                    }
                    onChange={(hueShift) =>
                      handleGlobalAdjustmentsChange({ ...globalAdjustments, hueShift })
                    }
                  />
                  <SliderField
                    label="Saturation"
                    value={globalAdjustments.saturation}
                    min={0}
                    max={200}
                    valueDisplay={`${globalAdjustments.saturation}%`}
                    onChange={(saturation) =>
                      handleGlobalAdjustmentsChange({ ...globalAdjustments, saturation })
                    }
                  />
                  <SliderField
                    label="Lightness (L*)"
                    value={globalAdjustments.lightness}
                    min={-30}
                    max={30}
                    valueDisplay={
                      globalAdjustments.lightness > 0
                        ? `+${globalAdjustments.lightness}`
                        : `${globalAdjustments.lightness}`
                    }
                    onChange={(lightness) =>
                      handleGlobalAdjustmentsChange({ ...globalAdjustments, lightness })
                    }
                  />
                  <SliderField
                    label="Warmth (Lab b*)"
                    value={globalAdjustments.warmth}
                    min={-30}
                    max={30}
                    valueDisplay={
                      globalAdjustments.warmth > 0
                        ? `+${globalAdjustments.warmth}`
                        : `${globalAdjustments.warmth}`
                    }
                    onChange={(warmth) =>
                      handleGlobalAdjustmentsChange({ ...globalAdjustments, warmth })
                    }
                  />
                  {overrideCount > 0 && (
                    <p className="text-[10px] text-paper-muted dark:text-carbon-muted m-0">
                      Skips {overrideCount} custom-recolored {overrideCount === 1 ? 'ink' : 'inks'}.
                    </p>
                  )}
                  <Popover.Arrow className="fill-paper-border dark:fill-carbon-border" />
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

            {/* Layer Utilities Menu */}
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label="Layer and palette utilities"
                  title="Palette utilities"
                  className="min-w-[28px] min-h-[28px] rounded-md border border-paper-border dark:border-carbon-border flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
                >
                  <IconMore className="w-3.5 h-3.5" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={6}
                  collisionPadding={12}
                  className="z-[100] w-56 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-1 text-xs"
                >
                  <DropdownMenu.Item
                    disabled={inks.length <= 1}
                    onSelect={worker.sortInksByLightness}
                    className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                  >
                    Sort passes by lightness
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    disabled={inks.length < 2}
                    onSelect={() => {
                      setSelectedInkIds(new Set(inks.map((ink) => ink.id)));
                      setAnchorIndex(0);
                    }}
                    className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none"
                  >
                    Select all passes for gradient
                  </DropdownMenu.Item>
                  {resolvedRolls.length > 0 && (
                    <DropdownMenu.Item
                      onSelect={handleClearAllRainbowRolls}
                      className="px-2.5 py-1.5 rounded-lg cursor-pointer text-red-700 dark:text-red-300 hover:bg-red-500/10 focus:bg-red-500/10 focus:outline-none"
                    >
                      Remove all gradients ({resolvedRolls.length})
                    </DropdownMenu.Item>
                  )}
                  {unusedCount > 0 && (
                    <DropdownMenu.Item
                      onSelect={worker.removeUnusedInks}
                      className="px-2.5 py-1.5 rounded-lg cursor-pointer text-amber-800 dark:text-amber-300 hover:bg-amber-500/15 focus:bg-amber-500/15 focus:outline-none"
                    >
                      Remove {unusedCount} unused {unusedCount === 1 ? 'ink' : 'inks'}
                    </DropdownMenu.Item>
                  )}
                  {nearDuplicatePairs.length > 0 && inks.length > 2 && (
                    <DropdownMenu.Item
                      onSelect={worker.handleMergeAllNearDuplicates}
                      className="px-2.5 py-1.5 rounded-lg cursor-pointer text-amber-800 dark:text-amber-300 hover:bg-amber-500/15 focus:bg-amber-500/15 focus:outline-none"
                    >
                      Merge {nearDuplicatePairs.length} similar pair
                      {nearDuplicatePairs.length === 1 ? '' : 's'}
                    </DropdownMenu.Item>
                  )}
                  {(overrideCount > 0 || hasGlobalChanges) && (
                    <DropdownMenu.Item
                      onSelect={() => {
                        handleGlobalAdjustmentsChange(DEFAULT_GLOBAL_ADJUSTMENTS);
                        handleResetAllInkOverrides();
                      }}
                      className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none"
                    >
                      Reset all recolors &amp; tone
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />
                  <DropdownMenu.Item
                    onSelect={() => refs.paletteImportInputRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none"
                  >
                    Upload palette (.json / .gpl)
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    disabled={inks.length === 0}
                    onSelect={() => io.handleDownloadPalette('json')}
                    className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none data-[disabled]:opacity-40"
                  >
                    Download palette (.json)
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    disabled={inks.length === 0}
                    onSelect={() => io.handleDownloadPalette('gpl')}
                    className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none data-[disabled]:opacity-40"
                  >
                    Download palette (.gpl)
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>

        {/* Pass Playback + Status + Show All / Reset Visibility */}
        <div className="flex items-center justify-between gap-2">
          <PassTransport />
          <div className="flex flex-col items-end gap-0.5 min-w-0 text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
            <span className="whitespace-nowrap">
              Pass {passes.currentStep}/{passes.totalPasses} · top = last
            </span>
            {(passes.currentStep < passes.totalPasses || hasVisibilityOverrides) && (
              <div className="flex items-center gap-2 shrink-0">
                {passes.currentStep < passes.totalPasses && (
                  <button
                    type="button"
                    onClick={() => {
                      passes.stopPlayPasses();
                      passes.setCurrentStep(passes.totalPasses);
                    }}
                    className="font-sans font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
                  >
                    Show all
                  </button>
                )}
                {hasVisibilityOverrides && (
                  <button
                    type="button"
                    onClick={passes.resetLayerVisibility}
                    className="font-sans font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
                  >
                    Unhide all
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Gradient Selection Action Bar */}
      {selectedMembers.length >= 2 && (
        <div
          role="region"
          aria-label="Create gradient from selected passes"
          className="mx-2 mt-2 p-2.5 rounded-xl border border-paper-accent/55 dark:border-carbon-accent/55 bg-paper-accent/[0.07] dark:bg-carbon-accent/[0.1] space-y-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-paper-text dark:text-carbon-text">
              <span>
                {formatPassRangeLabel(selectedMembers.map((m) => m.index))} ({selectedMembers.length})
              </span>
              <HelpTip topic="rainbowRoll" />
            </span>
            <button
              type="button"
              onClick={() => setSelectedInkIds(new Set())}
              className="text-[10px] font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:underline cursor-pointer"
            >
              Clear
            </button>
          </div>

          <div
            role="img"
            aria-label={`Preview gradient across ${selectedMembers.length} selected passes`}
            className="h-3 w-full rounded-md border border-black/25 shadow-2xs"
            style={{
              background: buildCssGradientPreview(selectedMembers, 90, false, 'oklab'),
              forcedColorAdjust: 'none',
            }}
          />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCreateGradientFromSelection}
              className="flex-1 min-h-[28px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-[11px] font-semibold hover:opacity-90 transition-opacity cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <IconGradient className="w-3.5 h-3.5" />
              <span>Create Gradient</span>
            </button>
            {isSelectionNonContiguous && (
              <button
                type="button"
                onClick={handleFillSelectedRange}
                title={`Select every pass from Pass ${selectedMembers[0].index + 1} through Pass ${selectedMembers[selectedMembers.length - 1].index + 1}`}
                className="min-h-[28px] px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer shrink-0"
              >
                Fill {selectedMembers[0].index + 1}–{selectedMembers[selectedMembers.length - 1].index + 1}
              </button>
            )}
          </div>
        </div>
      )}

      {selectedMembers.length === 1 && (
        <div className="mx-2 mt-2 px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/15 dark:bg-carbon-border/20 text-[11px] text-paper-muted dark:text-carbon-muted flex items-center justify-between gap-2 shrink-0">
          <span>
            Pass {selectedMembers[0].index + 1} selected · Shift-click or check another pass for a gradient
          </span>
          <button
            type="button"
            onClick={() => setSelectedInkIds(new Set())}
            className="font-semibold text-paper-text dark:text-carbon-text hover:underline cursor-pointer shrink-0"
          >
            Clear
          </button>
        </div>
      )}

      {/* Near-duplicate banner (only if present) */}
      {nearDuplicatePairs.length > 0 && (
        <div className="mx-2 mt-2 px-2.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 shrink-0">
          <span>
            {nearDuplicatePairs.length} similar pair{nearDuplicatePairs.length === 1 ? '' : 's'} (ΔE
            &lt; {NEAR_DUPLICATE_DELTA_E})
          </span>
          {inks.length > 2 && (
            <button
              type="button"
              onClick={worker.handleMergeAllNearDuplicates}
              className="px-2 py-0.5 rounded bg-amber-600 text-white font-semibold text-[10px] hover:bg-amber-700 cursor-pointer shrink-0"
            >
              Merge all
            </button>
          )}
        </div>
      )}

      {/* Layer Stack (Last Pass on Top) */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
        {/* Active Rainbow Rolls */}
        {resolvedRolls.length > 0 && (
          <div className="space-y-1.5 pb-1">
            {resolvedRolls.map(({ roll, members, compiled }, rollIdx) => (
              <RainbowRollCard
                key={roll.id}
                roll={roll}
                rollNumber={rollIdx + 1}
                members={members}
                compiled={compiled}
                isExpanded={expandedRollId === roll.id}
                onToggleExpand={() =>
                  setExpandedRollId((prev) => (prev === roll.id ? null : roll.id))
                }
                onUpdate={(patch, coalesceKey) =>
                  handleUpdateRainbowRoll(roll.id, patch, coalesceKey ?? null)
                }
                onAutoDetectAngle={() => handleAutoDetectRainbowRollAngle(roll.id)}
                onRemove={() => {
                  handleRemoveRainbowRoll(roll.id);
                  if (expandedRollId === roll.id) setExpandedRollId(null);
                }}
                onRecolorMember={(inkId) => ui.setEditingStripInkId(inkId)}
              />
            ))}
          </div>
        )}

        {/* Quiet discoverability hint when no gradient or selection is active */}
        {resolvedRolls.length === 0 && selectedMembers.length === 0 && inks.length >= 2 && (
          <p className="px-1.5 py-0.5 m-0 text-[10px] text-paper-muted dark:text-carbon-muted leading-snug">
            Check or Shift-click 2+ passes to blend a rainbow roll gradient.
          </p>
        )}

        <div role="list" aria-label="Reduction ink layers (last pass on top)" className="space-y-0.5">
          {stackedIndices.map((idx) => {
            const ink = inks[idx];
            if (!ink) return null;
            const displayHex = getInkDisplayColor(ink, globalAdjustments).hex;
            const inkHex = overprintPlan?.inks[idx]?.hex ?? displayHex;
            const coveragePct = smoothingStats?.coverage[idx] ?? 0;
            const reachError = overprintPlan?.reachError[idx] ?? 0;
            const similarPairs = nearDuplicatePairs.filter(
              (p) => p.indexA === idx || p.indexB === idx
            );
            const isHidden = passes.hiddenInkIds.has(ink.id);
            const isSolo = passes.soloInkId === ink.id;
            const isDimmedBySolo = passes.soloInkId !== null && !isSolo;

            return (
              <LayerRow
                key={ink.id}
                ink={ink}
                index={idx}
                totalCount={inks.length}
                isCompact={isCompact}
                displayHex={displayHex}
                inkHex={inkHex}
                coveragePct={coveragePct}
                isSelected={paint.activeInkIndex === idx}
                isRangeSelected={selectedInkIds.has(ink.id)}
                hasAnyRangeSelection={selectedInkIds.size > 0}
                rainbowRollBadge={inkRollBadgeMap.get(ink.id) ?? null}
                isAboveStep={idx + 1 > passes.currentStep}
                isHidden={isHidden}
                isSolo={isSolo}
                isDimmedBySolo={isDimmedBySolo}
                reachError={reachError}
                similarPairs={similarPairs}
                isPopoverOpen={ui.editingStripInkId === ink.id}
                onPopoverOpenChange={(open) => ui.setEditingStripInkId(open ? ink.id : null)}
                onSelect={(shiftKey) => {
                  if (shiftKey) {
                    const start = anchorIndex ?? paint.activeInkIndex;
                    if (anchorIndex === null) setAnchorIndex(start);
                    selectRangeBetween(start, idx, false);
                    return;
                  }
                  passes.stopPlayPasses();
                  paint.setActiveInkIndex(idx);
                  passes.setCurrentStep(idx + 1);
                  setAnchorIndex(idx);
                  if (selectedInkIds.size > 0) setSelectedInkIds(new Set());
                }}
                onToggleRangeSelect={(shiftKey) => handleToggleRowRangeSelect(idx, shiftKey)}
                onToggleHidden={() => passes.toggleInkHidden(ink.id)}
                onToggleSolo={() => passes.toggleInkSolo(ink.id)}
                onSetOverride={(hex) => handleSetInkOverride(ink.id, hex)}
                onMergeWith={(otherIdx) => worker.handleMergeSwatches(idx, otherIdx)}
                onReplaceInto={(toIdx) => paint.handleReplaceInk(idx, toIdx)}
                otherLayers={layerSummary.filter((l) => l.index !== idx)}
              />
            );
          })}
        </div>

        {/* Base Paper Sheet Row (bottom of stack) */}
        <div
          aria-label={`Paper base ${paperHex}`}
          className="mt-1.5 flex items-center gap-2 px-2 py-1.5 rounded-lg border border-dashed border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/10 text-[11px]"
        >
          <span className="w-6 shrink-0" aria-hidden="true" />
          <span
            className="w-7 h-7 rounded-md border border-black/20 shrink-0"
            style={{ backgroundColor: paperHex }}
          />
          <div className="min-w-0">
            <div className="font-semibold text-paper-text dark:text-carbon-text leading-tight">
              Paper Base
            </div>
            <div className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
              {paperHex} · unprinted
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
