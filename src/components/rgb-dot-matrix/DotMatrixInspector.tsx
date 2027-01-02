/**
 * DotMatrixInspector
 *
 * Built on shared StudioInspector & StudioSection boilerplate components.
 * Supports opt-in Simple | Pro modes:
 * - Simple: Image source, Starter Recipes, Print Width, Quick Export hint
 * - Pro: Full Radix Accordion covering Image, Color & Ink (Kubelka-Munk / CMYK / RGB+W),
 *        Halftone & Angles, Mesh & Preflight (StudioPreflightCard), and Sampling & Plates.
 */
import { useId, type FC } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  CHANNEL_META,
  CLASSIC_ANGLES_CMYK,
  CLASSIC_ANGLES_RGB,
  CLASSIC_ANGLES_SPOT,
  DEFAULT_SUBSTRATE_CMYK,
  DEFAULT_SUBSTRATE_RGB,
  HALFTONE_LIMITS,
  MESH_OPTIONS,
  MESH_PRESETS,
  getMaxRadiusCap,
  getMinIntraCellSeparation,
  type ChannelKey,
  type ColorModel,
  type DotBlendMode,
  type DotPlacementMode,
  type DotSamplingMode,
  type DotShape,
  type HalftoneCurve,
  type HalftoneParams,
  type MeshCount,
  type MinDotPolicy,
  type PlatePolarity,
  type PreflightStats,
} from '../../lib/rgbDotMatrix';
import { useInkLibrary } from '../../hooks/useInkLibrary';
import {
  STUDIO_SEG_ITEM_CLS as SEG_ITEM_CLS,
  STUDIO_SELECT_CLS as SELECT_CLS,
  STUDIO_WORKING_RES_MAX,
  STUDIO_WORKING_RES_MIN,
  SliderField,
  StudioArtworkSourcePanel,
  StudioHelpTip,
  StudioInspector,
  StudioPreflightCard,
  StudioRecipePicker,
  StudioSection,
  type BoilerplateStudioMode,
  type PreflightMetric,
  type PreflightWarning,
  type StudioRecipeItem,
} from '../studios/shared';
import { DOT_MATRIX_HELP, DOT_MATRIX_RECIPES } from './dotMatrixRecipes';

export interface DotMatrixInspectorProps {
  isCompact: boolean;
  studioMode: BoilerplateStudioMode;
  activeRailTool?: string;
  params: HalftoneParams;
  activeRecipeId: string | null;
  platePolarity: PlatePolarity;
  selectedPreset: string;
  selectedPresetLabel: string;
  imageTransformsSummary: string | null;
  maxDimension: number;
  nativeSize: { width: number; height: number };
  workingSize: { width: number; height: number };
  preflight: PreflightStats | null;
  activeDotCount: number;
  onParamsChange: (patch: Partial<HalftoneParams>) => void;
  onApplyRecipe: (recipe: StudioRecipeItem<Partial<HalftoneParams>>) => void;
  onPlatePolarityChange: (polarity: PlatePolarity) => void;
  onPresetChange: (preset: string) => void;
  onMaxDimensionChange: (maxDim: number) => void;
  onUploadClick: () => void;
  onSelectFile: (file: File) => void;
  onOpenImageEditor: () => void;
  onResetImageTransforms: () => void;
  onImportError?: (message: string) => void;
  onOpenExport: () => void;
}


/** Lazy-mounted only in Spot color mode so RGB/CMYK sessions never open Ink Library IndexedDB. */
const SpotInkLibrarySelectors: FC<{
  channels: ChannelKey[];
  inkColors: Record<ChannelKey, string>;
  onSelectColor: (ch: ChannelKey, hex: string) => void;
}> = ({ channels, inkColors, onSelectColor }) => {
  const inkLib = useInkLibrary();
  if (inkLib.pigmentInks.length === 0) return null;
  return (
    <div className="space-y-1">
      {channels.map((ch) => (
        <label key={`lib-${ch}`} className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-mono text-paper-muted dark:text-carbon-muted shrink-0">
            {CHANNEL_META[ch].label}
          </span>
          <select
            value=""
            onChange={(e) => {
              const found = inkLib.pigmentInks.find((ink) => ink.id === e.target.value);
              if (found) {
                onSelectColor(ch, found.nominalHex);
              }
            }}
            className="flex-1 min-w-0 px-2 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px]"
          >
            <option value="">
              Load from Ink Library ({inkColors[ch]?.toUpperCase()})…
            </option>
            {inkLib.pigmentInks.map((ink) => (
              <option key={ink.id} value={ink.id}>
                {ink.name} ({ink.nominalHex.toUpperCase()})
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
};

export const DotMatrixInspector: FC<DotMatrixInspectorProps> = ({
  isCompact,
  studioMode,
  activeRailTool,
  params,
  activeRecipeId,
  platePolarity,
  selectedPreset,
  selectedPresetLabel,
  imageTransformsSummary,
  maxDimension,
  nativeSize,
  workingSize,
  preflight,
  activeDotCount,
  onParamsChange,
  onApplyRecipe,
  onPlatePolarityChange,
  onPresetChange,
  onMaxDimensionChange,
  onUploadClick,
  onSelectFile,
  onOpenImageEditor,
  onResetImageTransforms,
  onImportError,
  onOpenExport,
}) => {
  const blendSelectId = useId();
  const meshSelectId = useId();
  const printWidthId = useId();
  const simpleWidthId = useId();
  const underbaseCheckId = useId();
  const overlapCheckId = useId();
  const alphaCheckId = useId();

  const maxCap = getMaxRadiusCap(params.gridSpacing, params.allowOverlap);
  const minSep = getMinIntraCellSeparation(
    params.gridSpacing,
    params.scaleFactor,
    params.placementMode
  );
  const willOverlap = params.maxRadius * 2 > minSep + 0.01;
  const meshInfo = MESH_PRESETS[params.meshCount];
  const colorBadge =
    params.colorModel === 'cmyk'
      ? 'CMYK'
      : params.colorModel === 'spot'
      ? (params.spotCount ?? 2) === 3
        ? 'Tritone'
        : 'Duotone'
      : params.whiteUnderbase
      ? 'RGB+W'
      : 'RGB';
  const placementBadge =
    params.placementMode === 'angled-grid'
      ? 'Angled'
      : params.placementMode === 'fm-stochastic'
      ? 'FM'
      : params.placementMode === 'subsample'
      ? 'Sub'
      : 'Tri';
  const preflightBadge = preflight
    ? `${params.meshCount} · ${Math.round(preflight.effectiveLpi)} LPI`
    : `${params.meshCount} mesh`;

  const preflightMetrics: PreflightMetric[] = preflight
    ? [
        {
          label: 'Effective LPI',
          value: `${preflight.effectiveLpi.toFixed(1)} (rec ≤${meshInfo.recommendedMaxLpi})`,
          tone: preflight.effectiveLpi > meshInfo.recommendedMaxLpi ? 'warn' : 'default',
        },
        {
          label: 'Min printable dot',
          value: `${preflight.minPrintableDiameterMm.toFixed(2)} mm`,
        },
        {
          label: 'Peak ink coverage',
          value: `${preflight.peakInkCoveragePct}%`,
          tone: params.colorModel === 'cmyk' && preflight.peakInkCoveragePct > 280 ? 'warn' : 'default',
        },
        {
          label: 'Active dots',
          value: activeDotCount.toLocaleString(),
        },
      ]
    : [];

  const preflightWarnings: PreflightWarning[] = [];
  if (preflight && preflight.subPrintableCount > 0) {
    preflightWarnings.push({
      id: 'sub-printable',
      severity: 'warn',
      message: `${preflight.subPrintableCount.toLocaleString()} dot(s) below ${meshInfo.minDotMm} mm washout floor${
        params.minDotPolicy === 'drop'
          ? ' (dropped).'
          : params.minDotPolicy === 'clamp'
          ? ' (clamped to min).'
          : '.'
      }`,
    });
  }
  if (willOverlap && params.placementMode !== 'angled-grid') {
    preflightWarnings.push({
      id: 'overlap',
      severity: 'warn',
      message: `Dot diameter (${(params.maxRadius * 2).toFixed(1)} px) exceeds separation (${minSep.toFixed(1)} px).`,
    });
  }

  const handleModelSwitch = (nextModel: ColorModel) => {
    if (nextModel === params.colorModel) return;
    onParamsChange({
      colorModel: nextModel,
      substrateHex: nextModel === 'rgb' ? DEFAULT_SUBSTRATE_RGB : DEFAULT_SUBSTRATE_CMYK,
      angles: {
        ...params.angles,
        ...(nextModel === 'cmyk'
          ? CLASSIC_ANGLES_CMYK
          : nextModel === 'spot'
          ? CLASSIC_ANGLES_SPOT
          : CLASSIC_ANGLES_RGB),
      },
      placementMode: nextModel === 'cmyk' || nextModel === 'spot' ? 'angled-grid' : params.placementMode,
    });
  };

  const resetClassicAngles = () => {
    onParamsChange({
      angles: {
        ...params.angles,
        ...(params.colorModel === 'cmyk'
          ? CLASSIC_ANGLES_CMYK
          : params.colorModel === 'spot'
          ? CLASSIC_ANGLES_SPOT
          : CLASSIC_ANGLES_RGB),
      },
    });
  };

  const editableChannels: ChannelKey[] =
    params.colorModel === 'cmyk'
      ? ['c', 'm', 'y', 'k']
      : params.colorModel === 'spot'
      ? (params.spotCount ?? 2) === 3
        ? ['s1', 's2', 's3']
        : ['s1', 's2']
      : params.whiteUnderbase
      ? ['r', 'g', 'b', 'w']
      : ['r', 'g', 'b'];

  const artworkPanel = (
    <StudioArtworkSourcePanel
      selectedPreset={selectedPreset}
      onPresetChange={onPresetChange}
      onUploadClick={onUploadClick}
      onSelectFile={onSelectFile}
      onImportError={onImportError}
      imageTransformsSummary={imageTransformsSummary}
      onOpenImageEditor={onOpenImageEditor}
      onResetImageTransforms={onResetImageTransforms}
    />
  );

  const simpleContent = (
    <>
      {/* Source */}
      <div className="space-y-2">
        <span className="text-xs font-medium block">Artwork</span>
        {artworkPanel}
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
          Drag &amp; drop onto canvas or press <kbd className="font-mono">Ctrl+V</kbd> to paste.
        </p>
      </div>

      <StudioRecipePicker
        recipes={DOT_MATRIX_RECIPES}
        activeRecipeId={activeRecipeId}
        onSelect={onApplyRecipe}
        label="Print Recipes"
      />

      <SliderField
        label="Dot Density (Grid Spacing)"
        value={params.gridSpacing}
        min={HALFTONE_LIMITS.gridSpacingMin}
        max={HALFTONE_LIMITS.gridSpacingMax}
        step={1}
        showNumberInput
        numberSuffix="px"
        onChange={(gridSpacing) => onParamsChange({ gridSpacing })}
      />

      <label htmlFor={simpleWidthId} className="block space-y-1 text-xs">
        <span className="font-medium block">Print Width (inches)</span>
        <input
          id={simpleWidthId}
          type="number"
          min={1}
          max={60}
          step={0.25}
          value={params.printWidthIn}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (Number.isFinite(v) && v >= 0.5 && v <= 60) {
              onParamsChange({ printWidthIn: v });
            }
          }}
          className="w-full min-h-[34px] px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono text-xs"
        />
      </label>

      {preflight && (
        <StudioPreflightCard metrics={preflightMetrics.slice(0, 2)} warnings={preflightWarnings} />
      )}

      <button
        type="button"
        onClick={onOpenExport}
        className="w-full min-h-[38px] rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
      >
        Export Film Plates / ZIP &rarr;
      </button>
    </>
  );

  const imageTabContent = (
    <Accordion.Root type="multiple" defaultValue={['source']}>
      <StudioSection value="source" title="Image" badge={imageTransformsSummary ?? selectedPresetLabel}>
        {artworkPanel}
        <SliderField
          label="Working Resolution"
          value={maxDimension}
          min={STUDIO_WORKING_RES_MIN}
          max={STUDIO_WORKING_RES_MAX}
          step={50}
          showNumberInput
          numberSuffix="px"
          onChange={onMaxDimensionChange}
          hint={
            nativeSize.width > workingSize.width || nativeSize.height > workingSize.height
              ? `Preview ${workingSize.width}×${workingSize.height} (native ${nativeSize.width}×${nativeSize.height}).`
              : `Native ${workingSize.width}×${workingSize.height}.`
          }
        />
      </StudioSection>
    </Accordion.Root>
  );

  const colorTabContent = (
    <Accordion.Root type="multiple" defaultValue={['color']}>
      <StudioSection value="color" title="Color & Ink" badge={colorBadge}>
          <ToggleGroup.Root
            type="single"
            value={params.colorModel}
            onValueChange={(next) => {
              if (next === 'cmyk' || next === 'rgb' || next === 'spot') handleModelSwitch(next);
            }}
            aria-label="Separation color model"
            className="grid grid-cols-3 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
          >
            <ToggleGroup.Item value="cmyk" className={SEG_ITEM_CLS}>
              CMYK
            </ToggleGroup.Item>
            <ToggleGroup.Item value="rgb" className={SEG_ITEM_CLS}>
              RGB
            </ToggleGroup.Item>
            <ToggleGroup.Item value="spot" className={SEG_ITEM_CLS}>
              Spot Inks
            </ToggleGroup.Item>
          </ToggleGroup.Root>

          {params.colorModel === 'spot' && (
            <div className="space-y-2 p-2.5 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 dark:bg-carbon-border/15">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">Spot Channels</span>
                <ToggleGroup.Root
                  type="single"
                  value={String(params.spotCount ?? 2)}
                  onValueChange={(v) => {
                    if (v === '2' || v === '3') onParamsChange({ spotCount: Number(v) as 2 | 3 });
                  }}
                  className="inline-flex rounded-md border border-paper-border dark:border-carbon-border p-0.5"
                >
                  <ToggleGroup.Item value="2" className="px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg">
                    Duotone (2)
                  </ToggleGroup.Item>
                  <ToggleGroup.Item value="3" className="px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg">
                    Tritone (3)
                  </ToggleGroup.Item>
                </ToggleGroup.Root>
              </div>
              <SpotInkLibrarySelectors
                channels={editableChannels}
                inkColors={params.inkColors}
                onSelectColor={(ch, hex) =>
                  onParamsChange({ inkColors: { ...params.inkColors, [ch]: hex } })
                }
              />
            </div>
          )}

          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <label htmlFor={blendSelectId}>Ink Blending Physics</label>
              <StudioHelpTip {...DOT_MATRIX_HELP.spectralKm} />
            </span>
            <select
              id={blendSelectId}
              value={params.blendMode}
              onChange={(e) => onParamsChange({ blendMode: e.target.value as DotBlendMode })}
              className={SELECT_CLS}
            >
              <option value="spectral-km">Spectral Kubelka-Munk (Most Realistic)</option>
              <option value="multiply">Subtractive Multiply (Fast)</option>
              <option value="source-over">Source-Over (Legacy Python Parity)</option>
              <option value="additive">Additive Light (Screen Preview)</option>
            </select>
          </div>

          {params.blendMode === 'spectral-km' && (
            <SliderField
              label={params.colorModel === 'cmyk' ? 'Ink Density / Film' : 'Ink Opacity (Hiding S·X)'}
              value={params.inkThickness}
              min={HALFTONE_LIMITS.thicknessMin}
              max={HALFTONE_LIMITS.thicknessMax}
              step={0.05}
              valueDisplay={params.inkThickness.toFixed(2)}
              onChange={(inkThickness) => onParamsChange({ inkThickness })}
            />
          )}

          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium">Substrate</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onParamsChange({ substrateHex: '#faf8f5' })}
                title="Cotton Rag White"
                className="w-5 h-5 rounded border border-paper-border bg-[#faf8f5] cursor-pointer"
              />
              <button
                type="button"
                onClick={() => onParamsChange({ substrateHex: '#e6dcc8' })}
                title="Natural Kraft / Cream"
                className="w-5 h-5 rounded border border-paper-border bg-[#e6dcc8] cursor-pointer"
              />
              <button
                type="button"
                onClick={() => onParamsChange({ substrateHex: '#141413' })}
                title="Black Stock"
                className="w-5 h-5 rounded border border-paper-border bg-[#141413] cursor-pointer"
              />
              <input
                type="color"
                aria-label="Substrate color"
                value={params.substrateHex}
                onChange={(e) => onParamsChange({ substrateHex: e.target.value })}
                className="w-7 h-6 rounded border border-paper-border bg-transparent cursor-pointer"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium block">Ink Swatches</span>
            <div className="grid grid-cols-2 gap-1.5">
              {editableChannels.map((ch) => (
                <label
                  key={ch}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 text-[11px] cursor-pointer"
                >
                  <span className="truncate">{CHANNEL_META[ch].label}</span>
                  <input
                    type="color"
                    aria-label={`${CHANNEL_META[ch].label} ink color`}
                    value={params.inkColors[ch]}
                    onChange={(e) =>
                      onParamsChange({
                        inkColors: { ...params.inkColors, [ch]: e.target.value },
                      })
                    }
                    className="w-6 h-5 border-0 bg-transparent cursor-pointer shrink-0"
                  />
                </label>
              ))}
            </div>
          </div>

          {params.colorModel === 'cmyk' ? (
            <>
              <SliderField
                label="Black Generation (GCR)"
                helpSlot={<StudioHelpTip {...DOT_MATRIX_HELP.gcr} />}
                value={Math.round(params.gcrAmount * 100)}
                min={0}
                max={100}
                step={5}
                valueDisplay={`${Math.round(params.gcrAmount * 100)}%`}
                onChange={(pct) => onParamsChange({ gcrAmount: pct / 100 })}
              />
              <SliderField
                label="Total Ink Limit (TAC)"
                value={params.tacLimitPercent ?? 280}
                min={180}
                max={400}
                step={10}
                valueDisplay={`${params.tacLimitPercent ?? 280}%`}
                onChange={(tacLimitPercent) => onParamsChange({ tacLimitPercent })}
              />
            </>
          ) : params.colorModel === 'spot' ? (
            <SliderField
              label="Total Ink Limit (TAC)"
              value={Math.min((params.spotCount ?? 2) * 100, params.tacLimitPercent ?? (params.spotCount ?? 2) * 100)}
              min={100}
              max={(params.spotCount ?? 2) * 100}
              step={10}
              valueDisplay={`${Math.min((params.spotCount ?? 2) * 100, params.tacLimitPercent ?? (params.spotCount ?? 2) * 100)}%`}
              onChange={(tacLimitPercent) => onParamsChange({ tacLimitPercent })}
            />
          ) : (
            <div className="space-y-2 pt-1">
              <label htmlFor={underbaseCheckId} className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  id={underbaseCheckId}
                  type="checkbox"
                  checked={params.whiteUnderbase}
                  onChange={(e) => onParamsChange({ whiteUnderbase: e.target.checked })}
                  className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                />
                <span>Add White Underbase Plate (4th film)</span>
              </label>
              {params.whiteUnderbase && (
                <SliderField
                  label="Underbase Choke"
                  helpSlot={<StudioHelpTip {...DOT_MATRIX_HELP.underbaseChoke} />}
                  value={params.underbaseChokeMm}
                  min={HALFTONE_LIMITS.chokeMin}
                  max={HALFTONE_LIMITS.chokeMax}
                  step={0.05}
                  valueDisplay={`${params.underbaseChokeMm.toFixed(2)} mm`}
                  onChange={(underbaseChokeMm) => onParamsChange({ underbaseChokeMm })}
                />
              )}
            </div>
          )}
      </StudioSection>
    </Accordion.Root>
  );

  const halftoneTabContent = (
    <Accordion.Root type="multiple" defaultValue={['halftone']}>
      <StudioSection value="halftone" title="Halftone & Angles" badge={placementBadge}>
          <ToggleGroup.Root
            type="single"
            value={
              params.colorModel === 'spot' &&
              (params.placementMode === 'triangle' || params.placementMode === 'subsample')
                ? 'angled-grid'
                : params.placementMode
            }
            onValueChange={(next) => {
              if (
                next === 'triangle' ||
                next === 'subsample' ||
                next === 'angled-grid' ||
                next === 'fm-stochastic'
              ) {
                onParamsChange({ placementMode: next as DotPlacementMode });
              }
            }}
            aria-label="Dot placement mode"
            className="grid grid-cols-4 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
          >
            <ToggleGroup.Item value="angled-grid" className={SEG_ITEM_CLS}>
              Angled
            </ToggleGroup.Item>
            <ToggleGroup.Item value="fm-stochastic" className={SEG_ITEM_CLS}>
              FM Dither
            </ToggleGroup.Item>
            <ToggleGroup.Item
              value="triangle"
              disabled={params.colorModel === 'spot'}
              title={params.colorModel === 'spot' ? 'Spot separations use Angled Grid or FM Dither' : undefined}
              className={`${SEG_ITEM_CLS} disabled:opacity-40 disabled:cursor-not-allowed`}
            >
              Triangle
            </ToggleGroup.Item>
            <ToggleGroup.Item
              value="subsample"
              disabled={params.colorModel === 'spot'}
              title={params.colorModel === 'spot' ? 'Spot separations use Angled Grid or FM Dither' : undefined}
              className={`${SEG_ITEM_CLS} disabled:opacity-40 disabled:cursor-not-allowed`}
            >
              Sub
            </ToggleGroup.Item>
          </ToggleGroup.Root>

          <SliderField
            label="Grid Spacing"
            value={params.gridSpacing}
            min={HALFTONE_LIMITS.gridSpacingMin}
            max={HALFTONE_LIMITS.gridSpacingMax}
            step={1}
            showNumberInput
            numberSuffix="px"
            onChange={(gridSpacing) => onParamsChange({ gridSpacing })}
          />

          {(params.placementMode === 'triangle' || params.placementMode === 'subsample') &&
            params.colorModel !== 'spot' && (
            <SliderField
              label="Scale Factor"
              value={params.scaleFactor}
              min={HALFTONE_LIMITS.scaleFactorMin}
              max={HALFTONE_LIMITS.scaleFactorMax}
              step={0.01}
              showNumberInput
              onChange={(scaleFactor) => onParamsChange({ scaleFactor })}
            />
          )}

          {(params.placementMode === 'angled-grid' ||
            params.colorModel === 'spot' ||
            (params.dotShape !== 'circle' && params.dotShape !== 'square')) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">Screen Angles (°)</span>
              <button
                type="button"
                onClick={resetClassicAngles}
                className="text-[10px] font-mono text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
              >
                Classic Rosette
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {editableChannels.map((ch) => (
                <label
                  key={ch}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 text-[11px]"
                >
                  <span className="font-mono font-semibold">{CHANNEL_META[ch].shortLabel}</span>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    step={1}
                    value={params.angles[ch]}
                    onChange={(e) => {
                      const deg = parseFloat(e.target.value);
                      if (Number.isFinite(deg)) {
                        onParamsChange({
                          angles: { ...params.angles, [ch]: Math.max(0, Math.min(180, deg)) },
                        });
                      }
                    }}
                    aria-label={`${CHANNEL_META[ch].label} screen angle degrees`}
                    className="w-12 px-1 py-0.5 text-right font-mono rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
                  />
                </label>
              ))}
            </div>
          </div>
          )}

          <div className="space-y-1.5">
            <span className="text-xs font-medium block">Dot / Screen Shape</span>
            <ToggleGroup.Root
              type="single"
              value={params.dotShape}
              onValueChange={(next) => {
                if (
                  next === 'circle' ||
                  next === 'ellipse' ||
                  next === 'square' ||
                  next === 'diamond' ||
                  next === 'line' ||
                  next === 'crosshatch'
                ) {
                  onParamsChange({ dotShape: next as DotShape });
                }
              }}
              aria-label="Dot shape"
              className="grid grid-cols-3 gap-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
            >
              <ToggleGroup.Item value="circle" className={SEG_ITEM_CLS}>
                Circle
              </ToggleGroup.Item>
              <ToggleGroup.Item value="ellipse" className={SEG_ITEM_CLS}>
                Ellipse
              </ToggleGroup.Item>
              <ToggleGroup.Item value="square" className={SEG_ITEM_CLS}>
                Square
              </ToggleGroup.Item>
              <ToggleGroup.Item value="diamond" className={SEG_ITEM_CLS}>
                Diamond
              </ToggleGroup.Item>
              <ToggleGroup.Item value="line" className={SEG_ITEM_CLS}>
                Line
              </ToggleGroup.Item>
              <ToggleGroup.Item value="crosshatch" className={SEG_ITEM_CLS}>
                Hatch
              </ToggleGroup.Item>
            </ToggleGroup.Root>
          </div>

          <SliderField
            label="Stochastic Jitter"
            value={params.jitterPercent}
            min={HALFTONE_LIMITS.jitterMin}
            max={HALFTONE_LIMITS.jitterMax}
            step={1}
            valueDisplay={`${params.jitterPercent}%`}
            onChange={(jitterPercent) => onParamsChange({ jitterPercent })}
          />

          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              Halftone Curve
              <StudioHelpTip {...DOT_MATRIX_HELP.areaLinear} />
            </span>
            <ToggleGroup.Root
              type="single"
              value={params.halftoneCurve}
              onValueChange={(next) => {
                if (next === 'area-linear' || next === 'radius-linear') {
                  onParamsChange({ halftoneCurve: next as HalftoneCurve });
                }
              }}
              aria-label="Halftone tone curve"
              className="grid grid-cols-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
            >
              <ToggleGroup.Item value="area-linear" className={SEG_ITEM_CLS}>
                Area-Linear (√)
              </ToggleGroup.Item>
              <ToggleGroup.Item value="radius-linear" className={SEG_ITEM_CLS}>
                Radius-Linear
              </ToggleGroup.Item>
            </ToggleGroup.Root>
          </div>

          <SliderField
            label="Dot Gain Compensation"
            helpSlot={<StudioHelpTip {...DOT_MATRIX_HELP.dotGain} />}
            value={params.dotGainPercent}
            min={HALFTONE_LIMITS.dotGainMin}
            max={HALFTONE_LIMITS.dotGainMax}
            step={1}
            valueDisplay={`${params.dotGainPercent}%`}
            onChange={(dotGainPercent) => onParamsChange({ dotGainPercent })}
          />
      </StudioSection>
    </Accordion.Root>
  );

  const platesTabContent = (
    <Accordion.Root type="multiple" defaultValue={['mesh', 'plates']}>
      <StudioSection value="mesh" title="Mesh & Preflight" badge={preflightBadge}>
          <div className="grid grid-cols-2 gap-2">
            <label htmlFor={meshSelectId} className="space-y-1 text-xs">
              <span className="inline-flex items-center gap-1 font-medium">
                Mesh
                <StudioHelpTip {...DOT_MATRIX_HELP.meshPreflight} />
              </span>
              <select
                id={meshSelectId}
                value={params.meshCount}
                onChange={(e) => onParamsChange({ meshCount: Number(e.target.value) as MeshCount })}
                className={SELECT_CLS}
              >
                {MESH_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m} mesh ({MESH_PRESETS[m].minDotMm}mm)
                  </option>
                ))}
              </select>
            </label>

            <label htmlFor={printWidthId} className="space-y-1 text-xs">
              <span className="font-medium block">Print Width (in)</span>
              <input
                id={printWidthId}
                type="number"
                min={0.5}
                max={60}
                step={0.25}
                value={params.printWidthIn}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v) && v >= 0.5 && v <= 60) {
                    onParamsChange({ printWidthIn: v });
                  }
                }}
                className="w-full min-h-[34px] px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono text-xs"
              />
            </label>
          </div>

          <StudioPreflightCard metrics={preflightMetrics} warnings={preflightWarnings} />

          <div className="space-y-1.5">
            <span className="text-xs font-medium block">Sub-Printable Dot Policy</span>
            <ToggleGroup.Root
              type="single"
              value={params.minDotPolicy}
              onValueChange={(next) => {
                if (next === 'keep' || next === 'drop' || next === 'clamp') {
                  onParamsChange({ minDotPolicy: next as MinDotPolicy });
                }
              }}
              aria-label="Sub-printable dot policy"
              className="grid grid-cols-3 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
            >
              <ToggleGroup.Item value="keep" className={SEG_ITEM_CLS}>
                Keep
              </ToggleGroup.Item>
              <ToggleGroup.Item value="drop" className={SEG_ITEM_CLS}>
                Drop
              </ToggleGroup.Item>
              <ToggleGroup.Item value="clamp" className={SEG_ITEM_CLS}>
                Clamp
              </ToggleGroup.Item>
            </ToggleGroup.Root>
          </div>

          <SliderField
            label="Min Dot Radius"
            value={params.minRadius}
            min={0}
            max={params.maxRadius}
            step={0.25}
            showNumberInput
            numberSuffix="px"
            onChange={(minRadius) => onParamsChange({ minRadius })}
          />

          <SliderField
            label="Max Dot Radius"
            value={params.maxRadius}
            min={HALFTONE_LIMITS.maxRadiusMin}
            max={maxCap}
            step={0.25}
            showNumberInput
            numberSuffix="px"
            onChange={(maxRadius) => onParamsChange({ maxRadius })}
          />

          <label htmlFor={overlapCheckId} className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              id={overlapCheckId}
              type="checkbox"
              checked={params.allowOverlap}
              onChange={(e) => onParamsChange({ allowOverlap: e.target.checked })}
              className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
            />
            <span>Allow Overlap (up to 50 px)</span>
          </label>
        </StudioSection>

        <StudioSection value="plates" title="Sampling & Plates" badge={platePolarity === 'positive' ? 'Pos' : 'Neg'}>
          <ToggleGroup.Root
            type="single"
            value={params.samplingMode}
            onValueChange={(next) => {
              if (next === 'cell-average' || next === 'center-pixel') {
                onParamsChange({ samplingMode: next as DotSamplingMode });
              }
            }}
            aria-label="Color sampling mode"
            className="grid grid-cols-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
          >
            <ToggleGroup.Item value="cell-average" className={SEG_ITEM_CLS}>
              Cell Avg
            </ToggleGroup.Item>
            <ToggleGroup.Item value="center-pixel" className={SEG_ITEM_CLS}>
              Center Pixel
            </ToggleGroup.Item>
          </ToggleGroup.Root>

          <SliderField
            label="Gamma"
            value={params.gamma}
            min={HALFTONE_LIMITS.gammaMin}
            max={HALFTONE_LIMITS.gammaMax}
            step={0.05}
            showNumberInput
            onChange={(gamma) => onParamsChange({ gamma })}
          />

          <SliderField
            label="Trap (+) / Choke (−)"
            helpSlot={<StudioHelpTip {...DOT_MATRIX_HELP.trapChoke} />}
            value={params.trapChokeMm}
            min={HALFTONE_LIMITS.trapMin}
            max={HALFTONE_LIMITS.trapMax}
            step={0.05}
            valueDisplay={`${params.trapChokeMm >= 0 ? '+' : ''}${params.trapChokeMm.toFixed(2)} mm`}
            onChange={(trapChokeMm) => onParamsChange({ trapChokeMm })}
          />

          <label htmlFor={alphaCheckId} className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              id={alphaCheckId}
              type="checkbox"
              checked={params.alphaEnabled}
              onChange={(e) => onParamsChange({ alphaEnabled: e.target.checked })}
              className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
            />
            <span>Enable Preview Alpha</span>
          </label>

          {params.alphaEnabled && (
            <SliderField
              label="Opacity"
              value={params.opacityPercent}
              min={0}
              max={100}
              step={1}
              valueDisplay={`${Math.round(params.opacityPercent)}%`}
              onChange={(opacityPercent) => onParamsChange({ opacityPercent })}
            />
          )}

          <ToggleGroup.Root
            type="single"
            value={platePolarity}
            onValueChange={(next) => {
              if (next === 'positive' || next === 'negative') {
                onPlatePolarityChange(next as PlatePolarity);
              }
            }}
            aria-label="Plate polarity"
            className="grid grid-cols-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
          >
            <ToggleGroup.Item value="positive" className={SEG_ITEM_CLS}>
              Positive (B on W)
            </ToggleGroup.Item>
            <ToggleGroup.Item value="negative" className={SEG_ITEM_CLS}>
              Negative (W on B)
            </ToggleGroup.Item>
          </ToggleGroup.Root>
        </StudioSection>
      </Accordion.Root>
  );

  return (
    <StudioInspector
      isCompact={isCompact}
      ariaLabel="Halftone inspector"
      mobileSummaryTitle={studioMode === 'simple' ? 'Controls' : 'Inspector'}
      mobileSummaryMeta={`${colorBadge} · ${preflightBadge}`}
      studioMode={studioMode}
      activeRailTool={activeRailTool}
      defaultTab="color"
      simpleContent={simpleContent}
      tabs={[
        { id: 'image', label: 'Image', content: imageTabContent },
        { id: 'color', label: 'Color', content: colorTabContent },
        { id: 'halftone', label: 'Halftone', content: halftoneTabContent },
        {
          id: 'plates',
          label: 'Plates',
          dotTone: preflightWarnings.length > 0 ? 'warn' : undefined,
          content: platesTabContent,
        },
      ]}
    />
  );
};
