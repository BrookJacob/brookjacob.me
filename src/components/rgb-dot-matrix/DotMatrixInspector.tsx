/**
 * DotMatrixInspector
 *
 * Collapsible Radix Accordion inspector styled identically to Quantization Studio's
 * AdjustTab. Covers Source, Color & Ink (Spectral Kubelka-Munk / CMYK / RGB+W),
 * Halftone & Angles (area-linear sqrt, dot gain, ellipse, jitter, per-channel angles),
 * Mesh & Preflight (110–355 mesh, live LPI, min printable dot, Keep/Drop/Clamp),
 * and Preview & Plates (alpha, polarity, trap/choke, sampling, gamma).
 */
import { useId, useState, type FC, type ReactNode } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  CHANNEL_META,
  CLASSIC_ANGLES_CMYK,
  CLASSIC_ANGLES_RGB,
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
import { SliderField } from '../studios/shared/SliderField';
import { BottomSheet, type SheetSnap } from '../studios/shared/BottomSheet';
import { IconUpload, IconWarn } from '../studios/shared/StudioIcons';

export interface DotMatrixInspectorProps {
  isCompact: boolean;
  params: HalftoneParams;
  platePolarity: PlatePolarity;
  selectedPreset: string;
  selectedPresetLabel: string;
  maxDimension: number;
  nativeSize: { width: number; height: number };
  workingSize: { width: number; height: number };
  channelOrder: ChannelKey[];
  preflight: PreflightStats | null;
  activeDotCount: number;
  onParamsChange: (patch: Partial<HalftoneParams>) => void;
  onPlatePolarityChange: (polarity: PlatePolarity) => void;
  onPresetChange: (preset: string) => void;
  onMaxDimensionChange: (maxDim: number) => void;
  onUploadClick: () => void;
}

const SELECT_CLS =
  'w-full min-h-[34px] text-xs px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-medium cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent';

const SEG_ITEM_CLS =
  'min-h-[28px] px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent';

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

export const DotMatrixInspector: FC<DotMatrixInspectorProps> = ({
  isCompact,
  params,
  platePolarity,
  selectedPreset,
  selectedPresetLabel,
  maxDimension,
  nativeSize,
  workingSize,
  channelOrder,
  preflight,
  activeDotCount,
  onParamsChange,
  onPlatePolarityChange,
  onPresetChange,
  onMaxDimensionChange,
  onUploadClick,
}) => {
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
  const presetId = useId();
  const blendSelectId = useId();
  const meshSelectId = useId();
  const printWidthId = useId();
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
    params.colorModel === 'cmyk' ? 'CMYK' : params.whiteUnderbase ? 'RGB+W' : 'RGB';
  const placementBadge =
    params.placementMode === 'angled-grid'
      ? 'Angled'
      : params.placementMode === 'subsample'
      ? 'Sub'
      : 'Tri';
  const preflightBadge = preflight
    ? `${params.meshCount} · ${Math.round(preflight.effectiveLpi)} LPI`
    : `${params.meshCount} mesh`;

  const handleModelSwitch = (nextModel: ColorModel) => {
    if (nextModel === params.colorModel) return;
    onParamsChange({
      colorModel: nextModel,
      substrateHex: nextModel === 'cmyk' ? DEFAULT_SUBSTRATE_CMYK : DEFAULT_SUBSTRATE_RGB,
      angles: {
        ...params.angles,
        ...(nextModel === 'cmyk' ? CLASSIC_ANGLES_CMYK : CLASSIC_ANGLES_RGB),
      },
      // Default to angled grid for clean screen-print rosettes in CMYK
      placementMode: nextModel === 'cmyk' ? 'angled-grid' : params.placementMode,
    });
  };

  const resetClassicAngles = () => {
    onParamsChange({
      angles: {
        ...params.angles,
        ...(params.colorModel === 'cmyk' ? CLASSIC_ANGLES_CMYK : CLASSIC_ANGLES_RGB),
      },
    });
  };

  const editableChannels: ChannelKey[] =
    params.colorModel === 'cmyk'
      ? ['c', 'm', 'y', 'k']
      : params.whiteUnderbase
      ? ['r', 'g', 'b', 'w']
      : ['r', 'g', 'b'];

  const panelBody = (
    <Accordion.Root
      type="multiple"
      defaultValue={['source', 'color', 'halftone', 'mesh', 'plates']}
      className="flex-1 min-h-0 overflow-y-auto"
    >
      {/* 1. Source Image */}
      <Section value="source" title="Image" badge={selectedPresetLabel}>
        <div className="flex items-center gap-2">
          <label htmlFor={presetId} className="sr-only">
            Sample Preset
          </label>
          <select
            id={presetId}
            value={selectedPreset === 'custom' ? 'sunset' : selectedPreset}
            onChange={(e) => onPresetChange(e.target.value)}
            className={SELECT_CLS}
          >
            <option value="sunset">Mountain Sunset</option>
            <option value="wave">Ocean Wave</option>
            <option value="forest">Foggy Pine Forest</option>
          </select>

          <button
            type="button"
            onClick={onUploadClick}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/25 text-xs font-semibold text-paper-text dark:text-carbon-text whitespace-nowrap cursor-pointer shrink-0"
          >
            <IconUpload className="w-3.5 h-3.5" />
            Upload
          </button>
        </div>

        <SliderField
          label="Working Max Size"
          value={maxDimension}
          min={400}
          max={2000}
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
      </Section>

      {/* 2. Color & Physical Ink Mixing */}
      <Section value="color" title="Color & Ink" badge={colorBadge}>
        <ToggleGroup.Root
          type="single"
          value={params.colorModel}
          onValueChange={(next) => {
            if (next === 'cmyk' || next === 'rgb') handleModelSwitch(next);
          }}
          aria-label="Separation color model"
          className="grid grid-cols-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
        >
          <ToggleGroup.Item value="cmyk" className={SEG_ITEM_CLS}>
            CMYK (Light Stock)
          </ToggleGroup.Item>
          <ToggleGroup.Item value="rgb" className={SEG_ITEM_CLS}>
            RGB (Dark Stock)
          </ToggleGroup.Item>
        </ToggleGroup.Root>

        <div className="space-y-1.5">
          <label htmlFor={blendSelectId} className="block text-xs font-medium text-paper-text dark:text-carbon-text">
            Ink Blending Physics
          </label>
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
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
            {params.blendMode === 'spectral-km'
              ? params.colorModel === 'cmyk'
                ? '16-band Beer-Lambert spectral glaze over substrate (blue + yellow → green).'
                : '16-band Kubelka-Munk hiding layer over dark substrate.'
              : params.blendMode === 'additive'
              ? 'Digital RGB light mixing (does not match physical ink).'
              : params.blendMode === 'multiply'
              ? 'Fast RGB multiply approximation over substrate.'
              : 'Opaque painter’s order matching the original script.'}
          </p>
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

        {/* Substrate swatch */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-paper-text dark:text-carbon-text">Substrate</span>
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
              className="w-7 h-6 rounded border border-paper-border dark:border-carbon-border bg-transparent cursor-pointer"
            />
          </div>
        </div>

        {/* Editable Ink Swatches */}
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Ink Swatches
          </span>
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
          <SliderField
            label="Black Generation (GCR)"
            value={Math.round(params.gcrAmount * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round(params.gcrAmount * 100)}%`}
            onChange={(pct) => onParamsChange({ gcrAmount: pct / 100 })}
            hint="Replaces gray CMY overlap with Black (K) to reduce total ink build-up."
          />
        ) : (
          <div className="space-y-2 pt-1">
            <label
              htmlFor={underbaseCheckId}
              className="flex items-center gap-2 text-xs text-paper-text dark:text-carbon-text cursor-pointer"
            >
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
                value={params.underbaseChokeMm}
                min={HALFTONE_LIMITS.chokeMin}
                max={HALFTONE_LIMITS.chokeMax}
                step={0.05}
                valueDisplay={`${params.underbaseChokeMm.toFixed(2)} mm`}
                onChange={(underbaseChokeMm) => onParamsChange({ underbaseChokeMm })}
                hint="Shrinks white dots inward so white never peeks past misregistered top colors."
              />
            )}
          </div>
        )}
      </Section>

      {/* 3. Halftone Geometry, Angles & Curve */}
      <Section value="halftone" title="Halftone & Angles" badge={placementBadge}>
        <ToggleGroup.Root
          type="single"
          value={params.placementMode}
          onValueChange={(next) => {
            if (next === 'triangle' || next === 'subsample' || next === 'angled-grid') {
              onParamsChange({ placementMode: next as DotPlacementMode });
            }
          }}
          aria-label="Dot placement mode"
          className="grid grid-cols-3 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
        >
          <ToggleGroup.Item value="angled-grid" className={SEG_ITEM_CLS}>
            Angled
          </ToggleGroup.Item>
          <ToggleGroup.Item value="triangle" className={SEG_ITEM_CLS}>
            Triangle
          </ToggleGroup.Item>
          <ToggleGroup.Item value="subsample" className={SEG_ITEM_CLS}>
            Sub-sample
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

        {params.placementMode !== 'angled-grid' && (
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

        {/* Per-channel screen angles */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-paper-text dark:text-carbon-text">
              Screen Angles (°)
            </span>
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

        {/* Dot shape: Circle | Ellipse | Square */}
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Dot Shape
          </span>
          <ToggleGroup.Root
            type="single"
            value={params.dotShape}
            onValueChange={(next) => {
              if (next === 'circle' || next === 'ellipse' || next === 'square') {
                onParamsChange({ dotShape: next as DotShape });
              }
            }}
            aria-label="Dot shape"
            className="grid grid-cols-3 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 w-full"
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
          hint="Deterministic offset breaks moiré without flickering."
        />

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Halftone Curve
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
          value={params.dotGainPercent}
          min={HALFTONE_LIMITS.dotGainMin}
          max={HALFTONE_LIMITS.dotGainMax}
          step={1}
          valueDisplay={`${params.dotGainPercent}%`}
          onChange={(dotGainPercent) => onParamsChange({ dotGainPercent })}
          hint="Pulls midtones down so press ink spread lands on target."
        />
      </Section>

      {/* 4. Mesh Count & Press Preflight */}
      <Section value="mesh" title="Mesh & Preflight" badge={preflightBadge}>
        <div className="grid grid-cols-2 gap-2">
          <label htmlFor={meshSelectId} className="space-y-1 text-xs">
            <span className="font-medium block">Screen Mesh</span>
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
        </div>

        {/* Live Preflight Readout Card */}
        {preflight && (
          <div className="p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/15 dark:bg-carbon-border/20 text-[11px] font-mono space-y-1">
            <div className="flex justify-between">
              <span className="text-paper-muted dark:text-carbon-muted">Effective LPI</span>
              <span
                className={
                  preflight.effectiveLpi > meshInfo.recommendedMaxLpi
                    ? 'text-amber-600 dark:text-amber-400 font-bold'
                    : 'font-semibold'
                }
              >
                {preflight.effectiveLpi.toFixed(1)} (rec ≤{meshInfo.recommendedMaxLpi})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-paper-muted dark:text-carbon-muted">Min printable dot</span>
              <span className="font-semibold">{preflight.minPrintableDiameterMm.toFixed(2)} mm</span>
            </div>
            <div className="flex justify-between">
              <span className="text-paper-muted dark:text-carbon-muted">Peak ink coverage</span>
              <span
                className={
                  params.colorModel === 'cmyk' && preflight.peakInkCoveragePct > 280
                    ? 'text-amber-600 dark:text-amber-400 font-bold'
                    : 'font-semibold'
                }
              >
                {preflight.peakInkCoveragePct}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-paper-muted dark:text-carbon-muted">Active dots</span>
              <span>{activeDotCount.toLocaleString()}</span>
            </div>
          </div>
        )}

        {preflight && preflight.subPrintableCount > 0 && (
          <div
            role="status"
            className="flex items-start gap-2 px-2.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-900 dark:text-amber-200 leading-snug"
          >
            <IconWarn className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              {preflight.subPrintableCount.toLocaleString()} dot(s) below {meshInfo.minDotMm} mm washout floor
              {params.minDotPolicy === 'drop'
                ? ' (dropped).'
                : params.minDotPolicy === 'clamp'
                ? ' (clamped to min).'
                : '.'}
            </span>
          </div>
        )}

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Sub-Printable Dot Policy
          </span>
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

        <label
          htmlFor={overlapCheckId}
          className="flex items-center gap-2 text-xs text-paper-text dark:text-carbon-text cursor-pointer select-none"
        >
          <input
            id={overlapCheckId}
            type="checkbox"
            checked={params.allowOverlap}
            onChange={(e) => onParamsChange({ allowOverlap: e.target.checked })}
            className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
          />
          <span>Allow Overlap (up to 50 px)</span>
        </label>

        {willOverlap && params.placementMode !== 'angled-grid' && (
          <div className="flex items-start gap-2 px-2.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-900 dark:text-amber-200 leading-snug">
            <IconWarn className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Dot diameter ({(params.maxRadius * 2).toFixed(1)} px) exceeds separation ({minSep.toFixed(1)} px).
            </span>
          </div>
        )}
      </Section>

      {/* 5. Fine-Tuning & Plate Options */}
      <Section value="plates" title="Sampling & Plates" badge={platePolarity === 'positive' ? 'Pos' : 'Neg'}>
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
          value={params.trapChokeMm}
          min={HALFTONE_LIMITS.trapMin}
          max={HALFTONE_LIMITS.trapMax}
          step={0.05}
          valueDisplay={`${params.trapChokeMm >= 0 ? '+' : ''}${params.trapChokeMm.toFixed(2)} mm`}
          onChange={(trapChokeMm) => onParamsChange({ trapChokeMm })}
          hint="Adjusts color plate dot radii to forgive hand-pulled registration."
        />

        <label
          htmlFor={alphaCheckId}
          className="flex items-center gap-2 text-xs text-paper-text dark:text-carbon-text cursor-pointer select-none"
        >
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

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Plate Polarity
          </span>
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
        </div>
      </Section>
    </Accordion.Root>
  );

  if (isCompact) {
    return (
      <BottomSheet
        snap={sheetSnap}
        onSnapChange={setSheetSnap}
        summary={
          <>
            <span>Inspector</span>
            <span className="font-mono text-[10px] font-normal text-paper-muted dark:text-carbon-muted">
              {colorBadge} · {preflightBadge}
            </span>
          </>
        }
        quickActions={
          <button
            type="button"
            onClick={() => setSheetSnap((prev) => (prev === 'peek' ? 'half' : 'peek'))}
            className="min-h-[30px] px-2.5 py-1 rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 text-[11px] font-semibold text-paper-text dark:text-carbon-text cursor-pointer"
          >
            {sheetSnap === 'peek' ? 'Adjust' : 'Done'}
          </button>
        }
      >
        <aside aria-label="Halftone inspector" className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {panelBody}
        </aside>
      </BottomSheet>
    );
  }

  return (
    <aside
      aria-label="Halftone inspector"
      className="flex flex-col shrink-0 min-h-0 min-w-0 h-full w-[288px] @3xl/studio:w-[312px] @5xl/studio:w-[348px] border-l border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden"
    >
      {panelBody}
    </aside>
  );
};
