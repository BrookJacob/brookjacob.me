/**
 * AdjustTab
 *
 * Pro inspector Adjust tab with four collapsible Radix Accordion sections
 * (all open by default on first view):
 *   1. Image        — preset / upload, max working size
 *   2. Palette      — starting recipe, ink count, color space, mother color
 *   3. Clean up     — pre-filter, shape smoothing, min island area, darkest ink
 *   4. Inks & Paper — overprint mode, ink opacity, paper color, pinned targets
 */
import { useId, type FC, type ReactNode } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import type { ColorSpaceMode } from '../../../lib/colorMath';
import type { OverprintMode } from '../../../lib/overprint';
import type { PreFilterMode } from '../../../lib/prefilter';
import type { SamplingMethod } from '../../../lib/quantization';
import { useStudio } from '../state/useStudio';
import { SliderField } from '../../studios/shared/SliderField';
import { ColorField } from '../ColorField';
import { RecipePicker } from '../RecipePicker';
import {
  STUDIO_WORKING_RES_DEFAULT,
  STUDIO_WORKING_RES_MAX,
  STUDIO_WORKING_RES_MIN,
} from '../../studios/shared/useStudioImageSource';
import { HelpTip } from '../HelpTip';
import { GooglePhotosImportButton } from '../../studios/shared/GooglePhotosImportButton';
import { IconCrop } from '../../studios/shared/StudioIcons';

const SELECT_CLS =
  'w-full min-h-[34px] text-xs px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-medium cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent';

const Section: FC<{ value: string; title: string; badge?: string; children: ReactNode }> = ({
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
            className="text-[10px] text-paper-muted dark:text-carbon-muted transition-transform motion-reduce:transition-none group-data-[state=open]:rotate-180"
          >
            ▾
          </span>
        </span>
      </Accordion.Trigger>
    </Accordion.Header>
    <Accordion.Content className="px-3 pb-3.5 pt-1 space-y-3">{children}</Accordion.Content>
  </Accordion.Item>
);

const ImageSection: FC = () => {
  const { snapshot, ui, image } = useStudio();
  const presetId = useId();
  const fileId = useId();

  return (
    <Section value="image" title="Image" badge={image.transformsSummary ?? image.selectedPresetLabel}>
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
          className={SELECT_CLS}
        >
          {image.selectedPreset === 'custom' && <option value="">Custom Uploaded Image</option>}
          <option value="sunset">Mountain Sunset Preset</option>
          <option value="wave">Ocean Wave Preset</option>
          <option value="forest">Foggy Pine Forest Preset</option>
          {image.hasInitialImage && <option value="initial">Custom Studio Artwork</option>}
        </select>
      </div>

      <div className="space-y-1">
        <input
          id={fileId}
          type="file"
          accept="image/*"
          onChange={image.handleFileUpload}
          className="hidden"
        />
        <label
          htmlFor={fileId}
          className="cursor-pointer w-full min-h-[34px] inline-flex items-center justify-center px-3 py-1.5 text-xs font-semibold rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg hover:opacity-90 transition-opacity"
        >
          Upload Local Image
        </label>
        <GooglePhotosImportButton
          maxDim={4096}
          onSelectFile={image.handleFile}
          onError={(msg) => image.setLoadError(msg)}
        />
        <div className="flex items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => ui.setIsImageEditorOpen(true)}
            className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 transition-colors cursor-pointer"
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
              className="min-h-[34px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-paper-border dark:border-carbon-border text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer shrink-0"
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
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
          Processed locally in your browser.
        </p>
      </div>

      <div className="pt-2 border-t border-paper-border/50 dark:border-carbon-border/50">
        <SliderField
          label="Working Resolution"
          helpSlot={<HelpTip topic="maxDimension" />}
          value={snapshot.settings.maxDimension}
          min={STUDIO_WORKING_RES_MIN}
          max={STUDIO_WORKING_RES_MAX}
          showNumberInput
          numberSuffix="px"
          hint={`Longest edge for uploaded images (default ${STUDIO_WORKING_RES_DEFAULT}px, max ${STUDIO_WORKING_RES_MAX}px).`}
          onChange={(val) => snapshot.dispatchSettings({ type: 'SET_MAX_DIMENSION', value: val })}
        />
      </div>
    </Section>
  );
};

const PaletteSection: FC = () => {
  const { snapshot, history } = useStudio();
  const { settings, dispatchSettings, setPaletteSize, handleApplyRecipe } = snapshot;
  const colorSpaceId = useId();
  const samplingMethodId = useId();

  return (
    <Section value="palette" title="Palette" badge={`${settings.paletteSize} inks`}>
      <div className="flex items-center justify-between gap-2 pb-1">
        <span className="text-[11px] text-paper-muted dark:text-carbon-muted">Starting recipe</span>
        <RecipePicker
          onApplyRecipe={handleApplyRecipe}
          hasEditsOrOverrides={history.hasEditsOrOverrides}
        />
      </div>

      <SliderField
        label="Total Ink Colors"
        helpSlot={<HelpTip topic="paletteSize" />}
        value={settings.paletteSize}
        min={2}
        max={30}
        showNumberInput
        numberSuffix="inks"
        hint="Up to 30 reduction layers, sorted lightest to darkest by CIELAB L*."
        onChange={setPaletteSize}
      />

      <div className="space-y-1.5">
        <span className="inline-flex items-center gap-1">
          <label
            htmlFor={colorSpaceId}
            className="block text-xs font-medium text-paper-text dark:text-carbon-text"
          >
            Color Space
          </label>
          <HelpTip topic="colorSpace" />
        </span>
        <select
          id={colorSpaceId}
          value={settings.colorSpace}
          onChange={(e) =>
            dispatchSettings({
              type: 'SET_COLOR_SPACE',
              value: e.target.value as ColorSpaceMode,
            })
          }
          className={SELECT_CLS}
        >
          <option value="lab">CIELAB Perceptual (GIMP Standard)</option>
          <option value="false-lab">
            Serendipitous False CIELAB (&quot;View From A Distance&quot;)
          </option>
          <option value="rgb">Standard sRGB</option>
        </select>
      </div>

      <div className="space-y-1.5">
        <span className="inline-flex items-center gap-1">
          <label
            htmlFor={samplingMethodId}
            className="block text-xs font-medium text-paper-text dark:text-carbon-text"
          >
            Color Sampling
          </label>
          <HelpTip topic="samplingMethod" />
        </span>
        <select
          id={samplingMethodId}
          value={settings.samplingMethod}
          onChange={(e) =>
            dispatchSettings({
              type: 'SET_SAMPLING_METHOD',
              value: e.target.value as SamplingMethod,
            })
          }
          className={SELECT_CLS}
        >
          <option value="wu-kmeans">Wu + K-Means (Celebi Balanced)</option>
          <option value="accent-wu-kmeans">Accent-Preserving (Wu + Chroma Boost)</option>
          <option value="kmeans">K-Means++ (Classic)</option>
        </select>
      </div>

      <div className="pt-2 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-3">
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
      </div>
    </Section>
  );
};

const CleanupSection: FC = () => {
  const { snapshot, view, worker } = useStudio();
  const { settings, dispatchSettings } = snapshot;
  const { smoothingStats } = worker;
  const preFilterId = useId();

  const cleanupBadge =
    settings.preFilterMode === 'off' &&
    settings.shapeSmoothing === 0 &&
    settings.minIslandArea === 0
      ? 'Off'
      : 'Active';

  return (
    <Section value="cleanup" title="Clean up" badge={cleanupBadge}>
      <div className="space-y-1.5">
        <span className="inline-flex items-center gap-1">
          <label
            htmlFor={preFilterId}
            className="block text-xs font-medium text-paper-text dark:text-carbon-text"
          >
            Pre-filter (CIELAB)
          </label>
          <HelpTip topic="preFilterMode" />
        </span>
        <select
          id={preFilterId}
          value={settings.preFilterMode}
          onChange={(e) =>
            dispatchSettings({
              type: 'SET_PRE_FILTER_MODE',
              value: e.target.value as PreFilterMode,
            })
          }
          className={SELECT_CLS}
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
        hint={
          settings.preFilterMode === 'off'
            ? 'Choose a pre-filter mode above to adjust radius.'
            : 'Runs in CIELAB space before clustering.'
        }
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
        hint="Rounds sharp tips while keeping crisp boundaries."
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
        hint="Merges islands smaller than this area into neighbors."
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
          <span className="block text-[11px] text-paper-muted dark:text-carbon-muted">
            Keeps thin key-line detail intact during smoothing.
          </span>
        </span>
      </label>

      <div className="pt-2 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-2">
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={view.showChangedOverlay}
            onChange={(e) => view.setShowChangedOverlay(e.target.checked)}
            className="w-4 h-4 accent-pink-600 rounded cursor-pointer shrink-0"
          />
          <span className="text-xs text-paper-text dark:text-carbon-text">
            Highlight changed pixels (magenta)
          </span>
        </label>

        {smoothingStats && (
          <div className="p-2 rounded-lg bg-paper-border/20 dark:bg-carbon-border/20 text-[11px] text-paper-text dark:text-carbon-text leading-snug">
            <strong>{smoothingStats.specksRemoved}</strong>{' '}
            {smoothingStats.specksRemoved === 1 ? 'speck' : 'specks'} removed ·{' '}
            <strong>{smoothingStats.reassignedPercent.toFixed(1)}%</strong> reassigned
            {smoothingStats.droppedInks > 0 && (
              <span className="block text-paper-muted dark:text-carbon-muted mt-0.5">
                {smoothingStats.droppedInks} empty {smoothingStats.droppedInks === 1 ? 'ink' : 'inks'}{' '}
                dropped.
              </span>
            )}
          </div>
        )}
      </div>
    </Section>
  );
};

const InksPaperSection: FC = () => {
  const { snapshot } = useStudio();
  const {
    settings,
    pinnedColors,
    customTargetSeed,
    dispatchSettings,
    addPinnedColor,
    removePinnedColor,
  } = snapshot;
  const overprintId = useId();

  const badge =
    settings.overprintMode === 'opaque'
      ? 'Opaque'
      : `${settings.overprintMode} ${settings.inkOpacity}%`;

  return (
    <Section value="inks" title="Inks & Paper" badge={badge}>
      <div className="space-y-1.5">
        <span className="inline-flex items-center gap-1">
          <label
            htmlFor={overprintId}
            className="block text-xs font-medium text-paper-text dark:text-carbon-text"
          >
            Overprint Mode
          </label>
          <HelpTip topic="overprintMode" />
        </span>
        <select
          id={overprintId}
          value={settings.overprintMode}
          onChange={(e) =>
            dispatchSettings({
              type: 'SET_OVERPRINT_MODE',
              value: e.target.value as OverprintMode,
            })
          }
          className={SELECT_CLS}
        >
          <option value="opaque">Opaque (Full Coverage)</option>
          <option value="lerp">Linear Blend (Semi-Opaque)</option>
          <option value="multiply">Multiply (Transparent Glaze)</option>
          <option value="spectral-km">Spectral Kubelka-Munk (Pigment Optics)</option>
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
        hint={
          settings.overprintMode === 'opaque'
            ? 'Switch to Blend, Multiply, or Spectral K-M to adjust opacity.'
            : settings.overprintMode === 'spectral-km'
              ? 'Adjusts physical spectral glaze thickness & hiding instantly.'
              : 'Solves ink mix recipes in Layers/Carve to hit targets; canvas changes once ink gamut clamps.'
        }
        onChange={(val) => dispatchSettings({ type: 'SET_INK_OPACITY', value: val })}
      />

      <ColorField
        label="Paper Color"
        helpSlot={<HelpTip topic="paperHex" />}
        value={settings.paperHex}
        actionLabel="Set Paper"
        activeLabel="Active"
        pickerAriaLabel="Paper Stock Color Picker"
        hint="Base sheet tone for unprinted highlights."
        onCommit={(hex) => dispatchSettings({ type: 'SET_PAPER_HEX', value: hex })}
      />

      <div className="pt-2 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-2">
        <h4 className="text-xs font-semibold text-paper-text dark:text-carbon-text inline-flex items-center gap-1 m-0">
          <span>Pinned Target Colors</span>
          <HelpTip topic="pinnedColors" />
        </h4>
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 leading-snug">
          Steers clustering toward target colors. To repaint an existing pass without re-clustering,
          use the Layers tab.
        </p>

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
            No pinned targets yet. Use the picker above or Eyedropper (I).
          </p>
        )}
      </div>
    </Section>
  );
};

export const AdjustTab: FC = () => (
  <Accordion.Root type="multiple" defaultValue={['image', 'palette', 'cleanup', 'inks']}>
    <ImageSection />
    <PaletteSection />
    <CleanupSection />
    <InksPaperSection />
  </Accordion.Root>
);
