/**
 * SimplePanel
 *
 * Streamlined single-column inspector for blog readers and quick previews:
 * Image picker, Starting Recipe, Ink count (Radix Slider), compact Passes
 * scrubber with ink swatches, and PNG download shortcut.
 * Pro-only settings remain active silently underneath.
 */
import { useId, type FC } from 'react';
import { useStudio } from '../state/useStudio';
import { SliderField } from '../../studios/shared/SliderField';
import { StudioRecipePicker } from '../../studios/shared/StudioRecipePicker';
import { QUANTIZATION_RECIPE_ITEMS } from '../RecipePicker';
import { HelpTip } from '../HelpTip';
import { IconCheck, IconCrop, IconExport } from '../../studios/shared/StudioIcons';
import { GooglePhotosImportButton } from '../../studios/shared/GooglePhotosImportButton';
import { PassTransport } from '../layout/PassTransport';

export const SimplePanel: FC = () => {
  const { snapshot, history, passes, ui, image, worker, io } = useStudio();
  const { settings, setPaletteSize, handleApplyRecipe } = snapshot;
  const { swatches, overprintPlan, hasOutput, isProcessing } = worker;
  const presetSelectId = useId();
  const fileInputId = useId();

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-5">
      {/* 1. Image */}
      <section aria-label="Image source" className="space-y-2.5">
        <label
          htmlFor={presetSelectId}
          className="block text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted"
        >
          Image
        </label>
        <select
          id={presetSelectId}
          value={image.selectedPreset === 'custom' ? '' : image.selectedPreset}
          onChange={(e) => {
            if (e.target.value) image.handlePresetChange(e.target.value);
          }}
          className="w-full min-h-[36px] text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-medium cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent"
        >
          {image.selectedPreset === 'custom' && <option value="">Custom Uploaded Image</option>}
          <option value="sunset">Mountain Sunset Preset</option>
          <option value="wave">Ocean Wave Preset</option>
          <option value="forest">Foggy Pine Forest Preset</option>
          {image.hasInitialImage && <option value="initial">Custom Studio Artwork</option>}
        </select>

        <input
          id={fileInputId}
          type="file"
          accept="image/*"
          onChange={image.handleFileUpload}
          className="hidden"
        />
        <label
          htmlFor={fileInputId}
          className="cursor-pointer w-full min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 transition-colors"
        >
          Upload Your Own Image
        </label>

        <GooglePhotosImportButton
          maxDim={4096}
          onSelectFile={image.handleFile}
          onError={(msg) => image.setLoadError(msg)}
        />

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => ui.setIsImageEditorOpen(true)}
            className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 transition-colors cursor-pointer"
          >
            <IconCrop className="w-3.5 h-3.5" />
            <span>{image.transformsSummary ? 'Edit Crop & Tone' : 'Crop & Edit Image'}</span>
          </button>
          {image.transformsSummary && (
            <button
              type="button"
              onClick={image.resetTransforms}
              aria-label="Reset image crop and tone edits"
              title="Reset image edits"
              className="min-h-[36px] px-2.5 py-2 text-xs font-semibold rounded-lg border border-paper-border dark:border-carbon-border text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer shrink-0"
            >
              Reset
            </button>
          )}
        </div>
        {image.transformsSummary && (
          <p className="text-[11px] font-mono text-paper-accent dark:text-carbon-accent m-0">
            Active: {image.transformsSummary}
          </p>
        )}
      </section>

      {/* 2. Recipe */}
      <section
        aria-label="Starting recipe"
        className="pt-4 border-t border-paper-border/60 dark:border-carbon-border/60 space-y-2"
      >
        <StudioRecipePicker
          recipes={QUANTIZATION_RECIPE_ITEMS}
          onSelect={(item) => handleApplyRecipe(item.payload)}
          label="Quick Recipes"
        />
        {history.hasEditsOrOverrides && (
          <p className="text-[10px] text-amber-800 dark:text-amber-300 m-0 leading-snug">
            Applying a recipe remaps existing brush edits and recolors to the new palette.
          </p>
        )}
      </section>

      {/* 3. Ink Count */}
      <section
        aria-label="Ink count"
        className="pt-4 border-t border-paper-border/60 dark:border-carbon-border/60"
      >
        <SliderField
          label="Ink Colors"
          helpSlot={<HelpTip topic="paletteSize" />}
          value={settings.paletteSize}
          min={2}
          max={30}
          showNumberInput
          numberSuffix="inks"
          hint="Fewer inks = bolder graphic shapes and fewer carves."
          onChange={setPaletteSize}
        />
      </section>

      {/* 4. Passes Scrubber with Playback & Swatches */}
      <section
        aria-label="Reduction passes"
        className="pt-4 border-t border-paper-border/60 dark:border-carbon-border/60 space-y-2.5"
      >
        <SliderField
          label="Reduction Pass"
          value={passes.currentStep}
          min={1}
          max={Math.max(1, passes.totalPasses)}
          valueDisplay={`${passes.currentStep} / ${passes.totalPasses}`}
          onChange={(step) => {
            passes.stopPlayPasses();
            passes.setCurrentStep(step);
          }}
        />

        <div className="flex items-center justify-between gap-2">
          <PassTransport showLabel />
          {passes.currentStep < passes.totalPasses && (
            <button
              type="button"
              onClick={() => {
                passes.stopPlayPasses();
                passes.setCurrentStep(passes.totalPasses);
              }}
              className="text-[11px] font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
            >
              Show all
            </button>
          )}
        </div>

        {swatches.length > 0 && (
          <div
            role="group"
            aria-label="Ink pass swatches"
            className="flex flex-wrap gap-1.5 pt-0.5"
          >
            {swatches.map((swatch, idx) => {
              const passNum = idx + 1;
              const isIncluded = passNum <= passes.currentStep;
              const isCurrent = passNum === passes.currentStep;
              const hex = overprintPlan?.stack[idx]?.hex ?? swatch.hex;
              return (
                <button
                  key={`${swatch.inkPass}-${swatch.hex}`}
                  type="button"
                  onClick={() => {
                    passes.stopPlayPasses();
                    passes.setCurrentStep(passNum);
                  }}
                  aria-label={`Jump to pass ${passNum} (${hex.toUpperCase()})`}
                  aria-pressed={isCurrent}
                  title={`Pass ${passNum}: ${hex.toUpperCase()}`}
                  style={{ backgroundColor: hex }}
                  className={`w-7 h-7 rounded-md border transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
                    isCurrent
                      ? 'ring-2 ring-paper-text dark:ring-carbon-text ring-offset-2 ring-offset-paper-bg dark:ring-offset-carbon-bg border-black/30 scale-105'
                      : isIncluded
                      ? 'border-black/25 hover:scale-105'
                      : 'border-black/15 opacity-30 hover:opacity-75'
                  }`}
                />
              );
            })}
          </div>
        )}
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
          Lightest inks print first; each step shows the print after that pass.
        </p>
      </section>

      {/* 5. Export Shortcut */}
      <div className="pt-4 border-t border-paper-border/60 dark:border-carbon-border/60 space-y-2">
        <button
          type="button"
          onClick={() => void io.handleSaveImage()}
          disabled={!hasOutput || isProcessing}
          className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
        >
          {io.saveFeedback ? (
            <>
              <IconCheck className="w-3.5 h-3.5" />
              <span>Saved PNG</span>
            </>
          ) : (
            <>
              <IconExport className="w-3.5 h-3.5" />
              <span>Download Pass PNG</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => ui.setIsExportOpen(true)}
          className="w-full min-h-[32px] text-[11px] font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:underline cursor-pointer"
        >
          More export options (palette, script, settings)…
        </button>
      </div>
    </div>
  );
};
