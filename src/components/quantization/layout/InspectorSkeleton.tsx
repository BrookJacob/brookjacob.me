/**
 * InspectorSkeleton
 *
 * Phase 2 right inspector (stacks below canvas on narrow containers until Phase 5
 * adds the swipe-up BottomSheet). Uses Radix Tabs (Pro: Adjust | Layers | Carve)
 * and Radix Accordion to slot in existing controls with zero lost functionality.
 * Phase 3 replaces the slotted legacy panels with dedicated SimplePanel,
 * AdjustTab, LayersTab, and CarveTab components.
 */
import { useId, type FC } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import * as Accordion from '@radix-ui/react-accordion';
import { NEAR_DUPLICATE_DELTA_E, type ColorSpaceMode } from '../../../lib/colorMath';
import type { AdjacentContrastPair } from '../../../lib/labels';
import type { OverprintMode } from '../../../lib/overprint';
import type { PreFilterMode } from '../../../lib/prefilter';
import { useStudio } from '../state/useStudio';
import type { InspectorTab } from '../state/types';
import { SliderField } from '../SliderField';
import { ColorField } from '../ColorField';
import { RecipePicker } from '../RecipePicker';
import { PassScrubber } from '../PassScrubber';
import { InkStrip } from '../InkStrip';
import { InkPaletteTab } from '../InkPaletteTab';
import { InsightsPanel } from '../InsightsPanel';
import { ContrastPanel, getPairKey } from '../ContrastPanel';
import { CarvingScriptTab } from '../CarvingScriptTab';
import { HelpTip } from '../HelpTip';

const AccordionSection: FC<{ value: string; title: string; badge?: string; children: React.ReactNode }> = ({
  value,
  title,
  badge,
  children,
}) => (
  <Accordion.Item
    value={value}
    className="border-b border-paper-border/70 dark:border-carbon-border/70"
  >
    <Accordion.Header className="m-0">
      <Accordion.Trigger className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/15 dark:hover:bg-carbon-border/20 cursor-pointer group focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent">
        <span>{title}</span>
        <span className="inline-flex items-center gap-1.5">
          {badge && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-paper-border/30 dark:bg-carbon-border/30 text-paper-muted dark:text-carbon-muted font-normal">
              {badge}
            </span>
          )}
          <span
            aria-hidden="true"
            className="text-[10px] text-paper-muted dark:text-carbon-muted transition-transform group-data-[state=open]:rotate-180"
          >
            ▾
          </span>
        </span>
      </Accordion.Trigger>
    </Accordion.Header>
    <Accordion.Content className="px-3 pb-3.5 pt-1 space-y-3">{children}</Accordion.Content>
  </Accordion.Item>
);

export const InspectorSkeleton: FC = () => {
  const { refs, snapshot, history, passes, view, ui, image, worker, paint, analysis, io } =
    useStudio();
  const {
    settings,
    pinnedColors,
    globalAdjustments,
    dispatchSettings,
    setPaletteSize,
    handleGlobalAdjustmentsChange,
    handleSetInkOverride,
    handleResetAllInkOverrides,
    handleApplyRecipe,
    customTargetSeed,
    addPinnedColor,
    removePinnedColor,
  } = snapshot;
  const { inks, swatches, overprintPlan, smoothingStats, hasOutput, isProcessing, nearDuplicatePairs } =
    worker;

  const simpleFileId = useId();
  const simplePresetId = useId();
  const proFileId = useId();
  const proPresetId = useId();
  const colorSpaceSelectId = useId();
  const preFilterModeSelectId = useId();
  const overprintModeSelectId = useId();
  const layersPlaceholderId = useId();
  const carvePlaceholderId = useId();

  const warningCount = analysis.contrastResult.flaggedPairs.length;

  const renderImageControls = (presetId: string, fileId: string, includeMaxDim: boolean) => (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <label
          htmlFor={presetId}
          className="block text-xs font-medium text-paper-text dark:text-carbon-text"
        >
          Sample Preset
        </label>
        <select
          id={presetId}
          value={image.selectedPreset === 'custom' ? '' : image.selectedPreset}
          onChange={(e) => {
            if (e.target.value) image.handlePresetChange(e.target.value);
          }}
          className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-medium cursor-pointer focus:outline-none focus:ring-2 focus:ring-paper-accent dark:focus:ring-carbon-accent"
        >
          {image.selectedPreset === 'custom' && <option value="">Custom Uploaded Image</option>}
          <option value="sunset">Mountain Sunset Preset</option>
          <option value="wave">Ocean Wave Preset</option>
          <option value="forest">Foggy Pine Forest Preset</option>
          {image.hasInitialImage && <option value="initial">Custom Studio Artwork</option>}
        </select>
      </div>

      <div className="space-y-1.5">
        <input
          type="file"
          onChange={image.handleFileUpload}
          accept="image/*"
          className="hidden"
          id={fileId}
        />
        <label
          htmlFor={fileId}
          className="cursor-pointer w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg hover:opacity-90 transition-opacity"
        >
          Upload Local Image
        </label>
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
          Processed locally in your browser.
        </p>
      </div>

      {includeMaxDim && (
        <div className="pt-2 border-t border-paper-border/50 dark:border-carbon-border/50">
          <SliderField
            label="Max Working Size"
            helpSlot={<HelpTip topic="maxDimension" />}
            value={settings.maxDimension}
            min={200}
            max={4068}
            showNumberInput
            numberSuffix="px"
            hint="Longest edge for uploaded images (default 800px, max 4068px)."
            onChange={(val) => dispatchSettings({ type: 'SET_MAX_DIMENSION', value: val })}
          />
        </div>
      )}
    </div>
  );

  return (
    <aside
      aria-label="Studio inspector"
      className="flex flex-col shrink-0 min-h-0 min-w-0 max-h-[44%] @2xl/studio:max-h-none @2xl/studio:h-full @2xl/studio:w-[272px] @3xl/studio:w-[296px] @5xl/studio:w-[320px] border-t @2xl/studio:border-t-0 @2xl/studio:border-l border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden"
    >
      {ui.studioMode === 'simple' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
          {/* 1. Image */}
          <section aria-label="Image source" className="space-y-2">
            <h3 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
              Image
            </h3>
            {renderImageControls(simplePresetId, simpleFileId, false)}
          </section>

          {/* 2. Recipe */}
          <section
            aria-label="Starting recipe"
            className="pt-3 border-t border-paper-border/60 dark:border-carbon-border/60 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
                Recipe
              </h3>
              <RecipePicker
                onApplyRecipe={handleApplyRecipe}
                hasEditsOrOverrides={history.hasEditsOrOverrides}
              />
            </div>
          </section>

          {/* 3. Ink count */}
          <section
            aria-label="Ink count"
            className="pt-3 border-t border-paper-border/60 dark:border-carbon-border/60"
          >
            <SliderField
              label="Ink Colors"
              helpSlot={<HelpTip topic="paletteSize" />}
              value={settings.paletteSize}
              min={2}
              max={30}
              showNumberInput
              numberSuffix="Inks"
              onChange={setPaletteSize}
            />
          </section>

          {/* 4. Passes scrubber */}
          <section
            aria-label="Reduction passes"
            className="pt-3 border-t border-paper-border/60 dark:border-carbon-border/60 space-y-2"
          >
            <h3 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
              Passes
            </h3>
            <PassScrubber
              swatches={swatches}
              overprintPlan={overprintPlan}
              currentStep={passes.currentStep}
              totalPasses={passes.totalPasses}
              onStepChange={passes.setCurrentStep}
            />
          </section>

          {/* 5. Export shortcut */}
          <div className="pt-3 border-t border-paper-border/60 dark:border-carbon-border/60">
            <button
              type="button"
              onClick={() => void io.handleSaveImage()}
              disabled={!hasOutput || isProcessing}
              className="w-full min-h-[36px] px-3 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity cursor-pointer"
            >
              {io.saveFeedback ? '✓ Saved PNG!' : 'Download Current Pass PNG'}
            </button>
          </div>
        </div>
      ) : (
        <Tabs.Root
          value={ui.inspectorTab}
          onValueChange={(next) => {
            if (next === 'adjust' || next === 'layers' || next === 'carve') {
              ui.setInspectorTab(next as InspectorTab);
            }
          }}
          className="flex flex-col flex-1 min-h-0 min-w-0"
        >
          <Tabs.List
            aria-label="Inspector sections"
            className="grid grid-cols-3 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 shrink-0 text-xs font-semibold"
          >
            <Tabs.Trigger
              value="adjust"
              className="min-h-[36px] px-2 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              Adjust
            </Tabs.Trigger>
            <Tabs.Trigger
              value="layers"
              className="min-h-[36px] px-2 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer inline-flex items-center justify-center gap-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <span>Layers</span>
              <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                {swatches.length}
              </span>
              {nearDuplicatePairs.length > 0 && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                  title={`${nearDuplicatePairs.length} near-duplicate ink pair(s) (ΔE < ${NEAR_DUPLICATE_DELTA_E})`}
                />
              )}
            </Tabs.Trigger>
            <Tabs.Trigger
              value="carve"
              className="min-h-[36px] px-2 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer inline-flex items-center justify-center gap-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <span>Carve</span>
              {warningCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none font-semibold ${
                    analysis.contrastResult.flaggedPairs.some((p) => p.severity === 'error')
                      ? 'bg-red-500/20 text-red-700 dark:text-red-300'
                      : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {warningCount}
                </span>
              )}
            </Tabs.Trigger>
          </Tabs.List>

          {/* Adjust Tab: slots existing Image, Palette, Carving, and Inks panels */}
          <Tabs.Content value="adjust" className="flex-1 min-h-0 overflow-y-auto focus:outline-none">
            <Accordion.Root type="multiple" defaultValue={['image', 'palette']}>
              <AccordionSection value="image" title="Image" badge={image.selectedPresetLabel}>
                {renderImageControls(proPresetId, proFileId, true)}
              </AccordionSection>

              <AccordionSection value="palette" title="Palette" badge={`${settings.paletteSize} inks`}>
                <div className="flex items-center justify-between gap-2 pb-1">
                  <span className="text-[11px] text-paper-muted dark:text-carbon-muted">
                    Starting recipe
                  </span>
                  <RecipePicker
                    onApplyRecipe={handleApplyRecipe}
                    hasEditsOrOverrides={history.hasEditsOrOverrides}
                  />
                </div>

                <SliderField
                  label="Total Ink Colors (K-Means)"
                  helpSlot={<HelpTip topic="paletteSize" />}
                  value={settings.paletteSize}
                  min={2}
                  max={30}
                  showNumberInput
                  numberSuffix="Inks"
                  hint="Up to 30 reduction layers, sorted lightest to darkest by CIELAB L*."
                  onChange={setPaletteSize}
                />

                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1">
                    <label
                      htmlFor={colorSpaceSelectId}
                      className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                    >
                      Color Space
                    </label>
                    <HelpTip topic="colorSpace" />
                  </span>
                  <select
                    id={colorSpaceSelectId}
                    value={settings.colorSpace}
                    onChange={(e) =>
                      dispatchSettings({
                        type: 'SET_COLOR_SPACE',
                        value: e.target.value as ColorSpaceMode,
                      })
                    }
                    className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-paper-accent dark:focus:ring-carbon-accent"
                  >
                    <option value="lab">CIELAB Perceptual (GIMP Standard)</option>
                    <option value="false-lab">
                      Serendipitous False CIELAB (&quot;View From A Distance&quot;)
                    </option>
                    <option value="rgb">Standard sRGB</option>
                  </select>
                </div>

                <SliderField
                  label="Mother Color Undertone"
                  helpSlot={<HelpTip topic="motherMix" />}
                  value={settings.motherMix}
                  min={0}
                  max={30}
                  valueDisplay={settings.motherMix === 0 ? 'Off' : `${settings.motherMix}%`}
                  hint="Blends a shared undertone into all unpinned inks."
                  onChange={(val) => dispatchSettings({ type: 'SET_MOTHER_MIX', value: val })}
                />

                <ColorField
                  label="Mother Color Tint"
                  helpSlot={<HelpTip topic="motherHex" />}
                  value={settings.motherHex}
                  actionLabel="+ Set Color"
                  activeLabel="Active"
                  pickerAriaLabel="Mother Color Undertone Picker"
                  onCommit={(hex) => dispatchSettings({ type: 'SET_MOTHER_HEX', value: hex })}
                />
              </AccordionSection>

              <AccordionSection
                value="cleanup"
                title="Clean up"
                badge={
                  settings.preFilterMode === 'off' &&
                  settings.shapeSmoothing === 0 &&
                  settings.minIslandArea === 0
                    ? 'Off'
                    : 'Active'
                }
              >
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1">
                    <label
                      htmlFor={preFilterModeSelectId}
                      className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                    >
                      Pre-filter (CIELAB)
                    </label>
                    <HelpTip topic="preFilterMode" />
                  </span>
                  <select
                    id={preFilterModeSelectId}
                    value={settings.preFilterMode}
                    onChange={(e) =>
                      dispatchSettings({
                        type: 'SET_PRE_FILTER_MODE',
                        value: e.target.value as PreFilterMode,
                      })
                    }
                    className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-paper-accent dark:focus:ring-carbon-accent"
                  >
                    <option value="off">Off (Raw Image)</option>
                    <option value="gaussian">Gaussian (Separable)</option>
                    <option value="median">Median (Edge-Preserving)</option>
                    <option value="kuwahara">Kuwahara (Painterly Flat Regions)</option>
                  </select>
                </div>

                <SliderField
                  label="Pre-blur"
                  helpSlot={<HelpTip topic="preFilterRadius" />}
                  value={settings.preFilterRadius}
                  min={1}
                  max={60}
                  showNumberInput
                  numberSuffix="px"
                  disabled={settings.preFilterMode === 'off'}
                  onChange={(val) => dispatchSettings({ type: 'SET_PRE_FILTER_RADIUS', value: val })}
                />

                <SliderField
                  label="Shape Smoothing"
                  helpSlot={<HelpTip topic="shapeSmoothing" />}
                  value={settings.shapeSmoothing}
                  min={0}
                  max={32}
                  showNumberInput
                  numberSuffix="px"
                  onChange={(val) => dispatchSettings({ type: 'SET_SHAPE_SMOOTHING', value: val })}
                />

                <SliderField
                  label="Smallest Speck"
                  helpSlot={<HelpTip topic="minIslandArea" />}
                  value={settings.minIslandArea}
                  min={0}
                  max={5000}
                  showNumberInput
                  numberSuffix="px"
                  onChange={(val) => dispatchSettings({ type: 'SET_MIN_ISLAND_AREA', value: val })}
                />

                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={settings.protectDarkestInk}
                    onChange={(e) =>
                      dispatchSettings({ type: 'SET_PROTECT_DARKEST_INK', value: e.target.checked })
                    }
                    className="mt-0.5 w-4 h-4 accent-paper-accent dark:accent-carbon-accent rounded cursor-pointer shrink-0"
                  />
                  <span className="text-xs text-paper-text dark:text-carbon-text leading-snug">
                    <span className="font-medium inline-flex items-center gap-1">
                      <span>Protect darkest ink</span>
                      <HelpTip topic="protectDarkestInk" />
                    </span>
                  </span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={view.showChangedOverlay}
                    onChange={(e) => view.setShowChangedOverlay(e.target.checked)}
                    className="w-4 h-4 accent-pink-600 rounded cursor-pointer shrink-0"
                  />
                  <span className="text-xs text-paper-text dark:text-carbon-text">
                    Show what changed (magenta)
                  </span>
                </label>

                {smoothingStats && (
                  <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
                    <strong>{smoothingStats.specksRemoved}</strong> specks removed,{' '}
                    <strong>{smoothingStats.reassignedPercent.toFixed(1)}%</strong> reassigned.
                  </p>
                )}
              </AccordionSection>

              <AccordionSection
                value="inks"
                title="Inks & Paper"
                badge={
                  settings.overprintMode === 'opaque'
                    ? 'Opaque'
                    : `${settings.overprintMode} ${settings.inkOpacity}%`
                }
              >
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1">
                    <label
                      htmlFor={overprintModeSelectId}
                      className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                    >
                      Overprint Mode
                    </label>
                    <HelpTip topic="overprintMode" />
                  </span>
                  <select
                    id={overprintModeSelectId}
                    value={settings.overprintMode}
                    onChange={(e) =>
                      dispatchSettings({
                        type: 'SET_OVERPRINT_MODE',
                        value: e.target.value as OverprintMode,
                      })
                    }
                    className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-paper-accent dark:focus:ring-carbon-accent"
                  >
                    <option value="opaque">Opaque (Full Coverage)</option>
                    <option value="lerp">Linear Blend (Semi-Opaque)</option>
                    <option value="multiply">Multiply (Transparent Glaze)</option>
                  </select>
                </div>

                <SliderField
                  label="Ink Opacity"
                  helpSlot={<HelpTip topic="inkOpacity" />}
                  value={settings.inkOpacity}
                  min={0}
                  max={100}
                  valueDisplay={`${settings.inkOpacity}%`}
                  disabled={settings.overprintMode === 'opaque'}
                  onChange={(val) => dispatchSettings({ type: 'SET_INK_OPACITY', value: val })}
                />

                <ColorField
                  label="Paper Color"
                  helpSlot={<HelpTip topic="paperHex" />}
                  value={settings.paperHex}
                  actionLabel="Set Paper"
                  activeLabel="Active"
                  pickerAriaLabel="Paper Stock Color Picker"
                  onCommit={(hex) => dispatchSettings({ type: 'SET_PAPER_HEX', value: hex })}
                />

                <div className="pt-2 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-2">
                  <h4 className="text-xs font-semibold text-paper-text dark:text-carbon-text inline-flex items-center gap-1 m-0">
                    <span>Pinned Target Colors</span>
                    <HelpTip topic="pinnedColors" />
                  </h4>
                  <ColorField
                    value={customTargetSeed}
                    actionLabel="+ Lock Target"
                    disableWhenUnchanged={false}
                    pickerAriaLabel="Custom Target Color Picker"
                    onCommit={(hex) => addPinnedColor(hex)}
                  />
                  {pinnedColors.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {pinnedColors.map((hex) => (
                        <span
                          key={hex}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shrink-0"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full border border-black/20 inline-block"
                            style={{ backgroundColor: hex }}
                          />
                          <span>{hex.toUpperCase()}</span>
                          <button
                            type="button"
                            onClick={() => removePinnedColor(hex)}
                            aria-label={`Remove pinned target ${hex.toUpperCase()}`}
                            className="text-paper-muted hover:text-red-600 font-bold ml-0.5 leading-none cursor-pointer"
                          >
                            &times;
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-paper-muted dark:text-carbon-muted italic m-0">
                      Use the picker above or Eyedropper (I) to pin a target color.
                    </p>
                  )}
                </div>
              </AccordionSection>
            </Accordion.Root>
          </Tabs.Content>

          {/* Layers Tab: slots PassScrubber + InkStrip + InkPaletteTab (merged into layer rows in Phase 3) */}
          <Tabs.Content
            value="layers"
            className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 focus:outline-none"
          >
            <PassScrubber
              swatches={swatches}
              overprintPlan={overprintPlan}
              currentStep={passes.currentStep}
              totalPasses={passes.totalPasses}
              onStepChange={passes.setCurrentStep}
            />

            <InkStrip
              inks={inks}
              globalAdjustments={globalAdjustments}
              coverage={smoothingStats?.coverage}
              activeInkIndex={paint.activeInkIndex}
              onSelectActiveInk={paint.setActiveInkIndex}
              onSetInkOverride={handleSetInkOverride}
              onRemoveUnusedInks={worker.removeUnusedInks}
              editingInkId={ui.editingStripInkId}
              onEditingInkIdChange={ui.setEditingStripInkId}
            />

            <InkPaletteTab
              id={layersPlaceholderId}
              labelledBy={layersPlaceholderId}
              isActive
              inks={inks}
              swatches={swatches}
              overprintPlan={overprintPlan}
              coverage={smoothingStats?.coverage}
              currentStep={passes.currentStep}
              nearDuplicatePairs={nearDuplicatePairs}
              globalAdjustments={globalAdjustments}
              onGlobalAdjustmentsChange={handleGlobalAdjustmentsChange}
              onSetInkOverride={handleSetInkOverride}
              onResetAllOverrides={handleResetAllInkOverrides}
              onSortByLightness={worker.sortInksByLightness}
              onMergeSwatches={worker.handleMergeSwatches}
              onMergeAllNearDuplicates={worker.handleMergeAllNearDuplicates}
              onReplaceInk={paint.handleReplaceInk}
              onRemoveUnusedInks={worker.removeUnusedInks}
              onDownloadPaletteJson={() => io.handleDownloadPalette('json')}
              onDownloadPaletteGpl={() => io.handleDownloadPalette('gpl')}
              onUploadPalette={() => refs.paletteImportInputRef.current?.click()}
            />
          </Tabs.Content>

          {/* Carve Tab: slots InsightsPanel + ContrastPanel + CarvingScriptTab */}
          <Tabs.Content
            value="carve"
            className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 focus:outline-none"
          >
            <InsightsPanel
              insights={analysis.insights}
              onAction={ui.handleInsightAction}
              showSpeckOverlay={analysis.showSpeckOverlay}
            />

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

            <CarvingScriptTab
              id={carvePlaceholderId}
              labelledBy={carvePlaceholderId}
              isActive
              swatches={swatches}
              overprintPlan={overprintPlan}
            />
          </Tabs.Content>
        </Tabs.Root>
      )}
    </aside>
  );
};
