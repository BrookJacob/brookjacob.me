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
import { useMemo, type FC } from 'react';
import * as Toggle from '@radix-ui/react-toggle';
import * as Popover from '@radix-ui/react-popover';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  DEFAULT_GLOBAL_ADJUSTMENTS,
  getInkDisplayColor,
  isNeutralAdjustments,
} from '../../../lib/color';
import { NEAR_DUPLICATE_DELTA_E } from '../../../lib/colorMath';
import { useStudio } from '../state/useStudio';
import { SliderField } from '../../studios/shared/SliderField';
import { HelpTip } from '../HelpTip';
import { LayerRow } from './LayerRow';
import { IconMore, IconSliders } from '../../studios/shared/StudioIcons';
import { PassTransport } from '../layout/PassTransport';

export interface LayersTabProps {
  isCompact?: boolean;
}

export const LayersTab: FC<LayersTabProps> = ({ isCompact = false }) => {
  const { refs, snapshot, history, passes, view, ui, worker, paint, io } = useStudio();
  const {
    settings,
    globalAdjustments,
    handleGlobalAdjustmentsChange,
    handleSetInkOverride,
    handleResetAllInkOverrides,
  } = snapshot;
  const { inks, overprintPlan, smoothingStats, nearDuplicatePairs } = worker;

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
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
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
                isAboveStep={idx + 1 > passes.currentStep}
                isHidden={isHidden}
                isSolo={isSolo}
                isDimmedBySolo={isDimmedBySolo}
                reachError={reachError}
                similarPairs={similarPairs}
                isPopoverOpen={ui.editingStripInkId === ink.id}
                onPopoverOpenChange={(open) => ui.setEditingStripInkId(open ? ink.id : null)}
                onSelect={() => {
                  passes.stopPlayPasses();
                  paint.setActiveInkIndex(idx);
                  passes.setCurrentStep(idx + 1);
                }}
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
