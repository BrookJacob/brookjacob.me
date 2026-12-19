/**
 * DotMatrixInspector
 *
 * Right sidebar on desktop (@2xl/studio+) and swipe-up BottomSheet on compact
 * screens. Organizes Source, Sampling & Placement, Grid & Dots (with live
 * overlap guard/warning), and Preview Blending / Plate Polarity cleanly.
 */
import { useId, useState, type FC } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  RGB_DOT_MATRIX_LIMITS,
  getMaxRadiusCap,
  getMinIntraCellSeparation,
  type DotBlendMode,
  type DotSamplingMode,
  type DotShape,
  type PlatePolarity,
  type RgbDotMatrixParams,
} from '../../lib/rgbDotMatrix';
import { SliderField } from '../studios/shared/SliderField';
import { BottomSheet, type SheetSnap } from '../studios/shared/BottomSheet';
import { IconUpload, IconWarn } from '../studios/shared/StudioIcons';

export interface DotMatrixInspectorProps {
  isCompact: boolean;
  params: RgbDotMatrixParams;
  platePolarity: PlatePolarity;
  selectedPreset: string;
  maxDimension: number;
  nativeSize: { width: number; height: number };
  workingSize: { width: number; height: number };
  cellCount: number;
  activeDotCount: number;
  onParamsChange: (patch: Partial<RgbDotMatrixParams>) => void;
  onPlatePolarityChange: (polarity: PlatePolarity) => void;
  onPresetChange: (preset: string) => void;
  onMaxDimensionChange: (maxDim: number) => void;
  onUploadClick: () => void;
}

const SEG_ROOT_CLS =
  'grid grid-cols-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 text-[11px] w-full';
const SEG_ITEM_CLS =
  'min-h-[28px] px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent';

const SELECT_CLS =
  'w-full min-h-[34px] text-xs px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-medium cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent';

const SECTION_HEADING_CLS =
  'text-[10px] font-mono uppercase tracking-widest font-semibold text-paper-muted dark:text-carbon-muted';

export const DotMatrixInspector: FC<DotMatrixInspectorProps> = ({
  isCompact,
  params,
  platePolarity,
  selectedPreset,
  maxDimension,
  nativeSize,
  workingSize,
  cellCount,
  activeDotCount,
  onParamsChange,
  onPlatePolarityChange,
  onPresetChange,
  onMaxDimensionChange,
  onUploadClick,
}) => {
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
  const presetId = useId();
  const overlapCheckId = useId();
  const alphaCheckId = useId();

  const maxCap = getMaxRadiusCap(params.gridSpacing, params.allowOverlap);
  const minSep = getMinIntraCellSeparation(
    params.gridSpacing,
    params.scaleFactor,
    params.subsampleEnabled
  );
  const willOverlap = params.maxRadius * 2 > minSep + 0.01;
  const isHeavyDotCount = activeDotCount > 100_000;

  const content = (
    <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-5">
      {/* 1. Source Image */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className={SECTION_HEADING_CLS}>Source Image</h3>
          <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
            {nativeSize.width}×{nativeSize.height}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor={presetId} className="sr-only">
            Choose sample preset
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
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 text-xs font-semibold text-paper-text dark:text-carbon-text whitespace-nowrap cursor-pointer shrink-0 transition-colors"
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
              ? `Preview downscaled to ${workingSize.width}×${workingSize.height}. Full native export available.`
              : `Previewing at native resolution (${workingSize.width}×${workingSize.height}).`
          }
        />
      </section>

      <hr className="border-paper-border/70 dark:border-carbon-border/70" />

      {/* 2. Sampling & Placement */}
      <section className="space-y-3">
        <h3 className={SECTION_HEADING_CLS}>Sampling &amp; Placement</h3>

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Sampling
          </span>
          <ToggleGroup.Root
            type="single"
            value={params.samplingMode}
            onValueChange={(next) => {
              if (next === 'cell-average' || next === 'center-pixel') {
                onParamsChange({ samplingMode: next as DotSamplingMode });
              }
            }}
            aria-label="Color sampling mode"
            className={SEG_ROOT_CLS}
          >
            <ToggleGroup.Item value="cell-average" className={SEG_ITEM_CLS}>
              Cell Avg
            </ToggleGroup.Item>
            <ToggleGroup.Item value="center-pixel" className={SEG_ITEM_CLS}>
              Center Pixel
            </ToggleGroup.Item>
          </ToggleGroup.Root>
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
            Cell Avg uses an O(1) integral image to eliminate texture speckle.
          </p>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Dot Placement
          </span>
          <ToggleGroup.Root
            type="single"
            value={params.subsampleEnabled ? 'subsample' : 'triangle'}
            onValueChange={(next) => {
              if (next === 'triangle' || next === 'subsample') {
                onParamsChange({ subsampleEnabled: next === 'subsample' });
              }
            }}
            aria-label="Dot placement mode"
            className={SEG_ROOT_CLS}
          >
            <ToggleGroup.Item value="triangle" className={SEG_ITEM_CLS}>
              Triangle
            </ToggleGroup.Item>
            <ToggleGroup.Item value="subsample" className={SEG_ITEM_CLS}>
              Sub-sample
            </ToggleGroup.Item>
          </ToggleGroup.Root>
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
            {params.subsampleEnabled
              ? 'Assigns R, G, and B to 3 distinct dominant quadrants (no center pile-up).'
              : 'Fixed L-triangle anchors at top-left (R), top-right (G), and bottom-left (B).'}
          </p>
        </div>

        <SliderField
          label="Scale Factor"
          value={params.scaleFactor}
          min={RGB_DOT_MATRIX_LIMITS.scaleFactorMin}
          max={RGB_DOT_MATRIX_LIMITS.scaleFactorMax}
          step={0.01}
          showNumberInput
          onChange={(scaleFactor) => onParamsChange({ scaleFactor })}
          hint="Pulls dot anchors toward each cell center (applies to both Triangle and Sub-sample)."
        />
      </section>

      <hr className="border-paper-border/70 dark:border-carbon-border/70" />

      {/* 3. Grid & Dot Geometry */}
      <section className="space-y-3">
        <h3 className={SECTION_HEADING_CLS}>Grid &amp; Dots</h3>

        <SliderField
          label="Grid Spacing"
          value={params.gridSpacing}
          min={RGB_DOT_MATRIX_LIMITS.gridSpacingMin}
          max={RGB_DOT_MATRIX_LIMITS.gridSpacingMax}
          step={1}
          showNumberInput
          numberSuffix="px"
          onChange={(gridSpacing) => onParamsChange({ gridSpacing })}
        />

        <SliderField
          label="Min Dot Radius"
          value={params.minRadius}
          min={0}
          max={params.maxRadius}
          step={0.25}
          showNumberInput
          numberSuffix="px"
          onChange={(minRadius) => onParamsChange({ minRadius })}
          hint="Default 0 leaves pure black regions dot-free."
        />

        <SliderField
          label="Max Dot Radius"
          value={params.maxRadius}
          min={RGB_DOT_MATRIX_LIMITS.maxRadiusMin}
          max={maxCap}
          step={0.25}
          showNumberInput
          numberSuffix="px"
          onChange={(maxRadius) => onParamsChange({ maxRadius })}
          hint={`Cap: ${maxCap.toFixed(1)} px${params.allowOverlap ? ' (overlap unlocked)' : ' (gridSpacing ÷ 2)'}.`}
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
            className="accent-paper-accent dark:accent-carbon-accent rounded cursor-pointer"
          />
          <span>Allow Overlap (unlock radius up to 50 px)</span>
        </label>

        {willOverlap && (
          <div
            role="status"
            className="flex items-start gap-2 px-2.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-900 dark:text-amber-200 leading-snug"
          >
            <IconWarn className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Adjacent R/G/B dots overlap (diameter {(params.maxRadius * 2).toFixed(1)} px &gt;{' '}
              {minSep.toFixed(1)} px separation).
            </span>
          </div>
        )}

        <SliderField
          label="Gamma"
          value={params.gamma}
          min={RGB_DOT_MATRIX_LIMITS.gammaMin}
          max={RGB_DOT_MATRIX_LIMITS.gammaMax}
          step={0.05}
          showNumberInput
          onChange={(gamma) => onParamsChange({ gamma })}
        />

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Dot Shape
          </span>
          <ToggleGroup.Root
            type="single"
            value={params.dotShape}
            onValueChange={(next) => {
              if (next === 'circle' || next === 'square') {
                onParamsChange({ dotShape: next as DotShape });
              }
            }}
            aria-label="Dot shape"
            className={SEG_ROOT_CLS}
          >
            <ToggleGroup.Item value="circle" className={SEG_ITEM_CLS}>
              Circle
            </ToggleGroup.Item>
            <ToggleGroup.Item value="square" className={SEG_ITEM_CLS}>
              Square
            </ToggleGroup.Item>
          </ToggleGroup.Root>
        </div>
      </section>

      <hr className="border-paper-border/70 dark:border-carbon-border/70" />

      {/* 4. Blending & Film Plate Polarity */}
      <section className="space-y-3">
        <h3 className={SECTION_HEADING_CLS}>Preview Blending &amp; Plates</h3>

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
            Composite Blend Mode
          </span>
          <ToggleGroup.Root
            type="single"
            value={params.blendMode}
            onValueChange={(next) => {
              if (next === 'source-over' || next === 'additive') {
                onParamsChange({ blendMode: next as DotBlendMode });
              }
            }}
            aria-label="Composite blend mode"
            className={SEG_ROOT_CLS}
          >
            <ToggleGroup.Item value="source-over" className={SEG_ITEM_CLS}>
              Source-Over
            </ToggleGroup.Item>
            <ToggleGroup.Item value="additive" className={SEG_ITEM_CLS}>
              Additive
            </ToggleGroup.Item>
          </ToggleGroup.Root>
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
            {params.blendMode === 'additive'
              ? 'Additive light mixing (R+G=Yellow, R+G+B=White).'
              : 'Painter’s order (R → G → B), matching the original Python script.'}
          </p>
        </div>

        <label
          htmlFor={alphaCheckId}
          className="flex items-center gap-2 text-xs text-paper-text dark:text-carbon-text cursor-pointer select-none"
        >
          <input
            id={alphaCheckId}
            type="checkbox"
            checked={params.alphaEnabled}
            onChange={(e) => onParamsChange({ alphaEnabled: e.target.checked })}
            className="accent-paper-accent dark:accent-carbon-accent rounded cursor-pointer"
          />
          <span>Enable Alpha Blending</span>
        </label>

        {params.alphaEnabled && (
          <SliderField
            label="Dot Opacity"
            value={params.opacityPercent}
            min={RGB_DOT_MATRIX_LIMITS.opacityMin}
            max={RGB_DOT_MATRIX_LIMITS.opacityMax}
            step={1}
            valueDisplay={`${Math.round(params.opacityPercent)}%`}
            onChange={(opacityPercent) => onParamsChange({ opacityPercent })}
            hint="Preview/composite only — film plates always export at solid opacity."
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
            className={SEG_ROOT_CLS}
          >
            <ToggleGroup.Item value="positive" className={SEG_ITEM_CLS}>
              Positive
            </ToggleGroup.Item>
            <ToggleGroup.Item value="negative" className={SEG_ITEM_CLS}>
              Negative
            </ToggleGroup.Item>
          </ToggleGroup.Root>
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
            {platePolarity === 'positive'
              ? 'Black dots on white — standard screen-printing film positive.'
              : 'White dots on black — inverted film negative.'}
          </p>
        </div>

        {isHeavyDotCount && (
          <div className="px-2.5 py-2 rounded-lg border border-blue-500/30 bg-blue-500/10 text-[11px] text-blue-900 dark:text-blue-200 leading-snug">
            High dot density ({activeDotCount.toLocaleString()} dots). Rendered off the main thread
            in a Web Worker; SVG export files may be large.
          </div>
        )}
      </section>
    </div>
  );

  if (isCompact) {
    return (
      <BottomSheet
        snap={sheetSnap}
        onSnapChange={setSheetSnap}
        summary={
          <>
            <span>Controls</span>
            <span className="font-mono text-[10px] font-normal text-paper-muted dark:text-carbon-muted">
              {params.gridSpacing}px · {cellCount.toLocaleString()} cells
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
        <aside aria-label="Dot matrix controls" className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {content}
        </aside>
      </BottomSheet>
    );
  }

  return (
    <aside
      aria-label="Dot matrix controls"
      className="flex flex-col shrink-0 min-h-0 min-w-0 h-full w-[280px] @3xl/studio:w-[304px] @5xl/studio:w-[344px] border-l border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden"
    >
      {content}
    </aside>
  );
};
