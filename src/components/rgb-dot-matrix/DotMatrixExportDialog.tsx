/**
 * DotMatrixExportDialog
 *
 * Press-ready Radix Dialog supporting:
 * - Physical print dimensions (in / mm) with auto-locked aspect ratio
 * - DPI metadata (pHYs PNG chunk + SVG physical units)
 * - Registration marks & spec footer (default ON for film plates)
 * - True 1-bit B&W thresholded grayscale PNG option (with safe 8-bit fallback)
 * - Positive (black dots on white) & Negative plate polarity
 * - Raster megapixel safety guard (> 64 MP recommends Vector SVG)
 * - Optional native-resolution re-generation when preview is downscaled
 */
import { useEffect, useId, useMemo, useState, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  CHANNEL_META,
  buildCompositeSvg,
  buildPlateSvg,
  computePrintLayout,
  renderCompositeToCanvas,
  renderPlateToCanvas,
  type ChannelKey,
  type DotMatrixResult,
  type PhysicalUnit,
  type PlatePolarity,
  type PrintLayout,
  type RgbDotMatrixParams,
} from '../../lib/rgbDotMatrix';
import {
  encode1BitGrayscalePng,
  grayToRgba,
  injectPngDpi,
  thresholdRgbaToGray,
} from '../../lib/pngExport';
import { downloadBlob } from '../studios/shared/downloadUtils';
import { IconClose, IconExport, IconWarn } from '../studios/shared/StudioIcons';

const MAX_SAFE_RASTER_MP = 64;
const DPI_PRESETS = [150, 300, 600, 1200] as const;

export interface DotMatrixExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultBaseName: string;
  params: RgbDotMatrixParams;
  platePolarity: PlatePolarity;
  onPlatePolarityChange: (polarity: PlatePolarity) => void;
  result: DotMatrixResult | null;
  nativeSize: { width: number; height: number };
  isDownscaled: boolean;
  onResolveExportResult: (useNative: boolean) => Promise<DotMatrixResult | null>;
  onNotify: (message: string, variant?: 'info' | 'error') => void;
}

const SEG_ITEM_CLS =
  'min-h-[28px] px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs';

async function canvasToDpiPngBlob(canvas: HTMLCanvasElement, dpi: number): Promise<Blob> {
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG from canvas.'));
    }, 'image/png');
  });
  const bytes = new Uint8Array(await rawBlob.arrayBuffer());
  const tagged = injectPngDpi(bytes, dpi);
  const copy = new Uint8Array(tagged.byteLength);
  copy.set(tagged);
  return new Blob([copy], { type: 'image/png' });
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => window.setTimeout(resolve, ms));
}

export const DotMatrixExportDialog: FC<DotMatrixExportDialogProps> = ({
  open,
  onOpenChange,
  defaultBaseName,
  params,
  platePolarity,
  onPlatePolarityChange,
  result,
  nativeSize,
  isDownscaled,
  onResolveExportResult,
  onNotify,
}) => {
  const [baseName, setBaseName] = useState<string>(defaultBaseName);
  const [useNativeRes, setUseNativeRes] = useState<boolean>(false);
  const [unit, setUnit] = useState<PhysicalUnit>('in');
  const [physicalWidth, setPhysicalWidth] = useState<number>(8);
  const [dpi, setDpi] = useState<number>(300);
  const [plateMarks, setPlateMarks] = useState<boolean>(true);
  const [compositeMarks, setCompositeMarks] = useState<boolean>(false);
  const [marginValue, setMarginValue] = useState<number>(0.5);
  const [pngBitDepth, setPngBitDepth] = useState<'8bit' | '1bit'>('8bit');
  const [threshold, setThreshold] = useState<number>(128);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  const baseNameId = useId();
  const widthId = useId();
  const dpiId = useId();
  const marginId = useId();
  const nativeId = useId();
  const plateMarksId = useId();
  const compositeMarksId = useId();
  const thresholdId = useId();

  useEffect(() => {
    setBaseName(defaultBaseName);
  }, [defaultBaseName]);

  const refSize = useNativeRes && isDownscaled ? nativeSize : result ? { width: result.width, height: result.height } : nativeSize;

  const plateLayout = useMemo(
    () =>
      computePrintLayout({
        srcWidth: refSize.width,
        srcHeight: refSize.height,
        physicalWidth,
        unit,
        dpi,
        registrationMarks: plateMarks,
        marginValue,
      }),
    [refSize.width, refSize.height, physicalWidth, unit, dpi, plateMarks, marginValue]
  );

  const compositeLayout = useMemo(
    () =>
      computePrintLayout({
        srcWidth: refSize.width,
        srcHeight: refSize.height,
        physicalWidth,
        unit,
        dpi,
        registrationMarks: compositeMarks,
        marginValue,
      }),
    [refSize.width, refSize.height, physicalWidth, unit, dpi, compositeMarks, marginValue]
  );

  const plateMP = (plateLayout.canvasWidthPx * plateLayout.canvasHeightPx) / 1_000_000;
  const compMP = (compositeLayout.canvasWidthPx * compositeLayout.canvasHeightPx) / 1_000_000;
  const plateTooLarge = plateMP > MAX_SAFE_RASTER_MP;
  const compTooLarge = compMP > MAX_SAFE_RASTER_MP;

  const cleanStem = (baseName.trim() || defaultBaseName || 'artwork').replace(/[^a-zA-Z0-9_-]+/g, '-');

  const handleUnitChange = (nextUnit: PhysicalUnit) => {
    if (nextUnit === unit) return;
    if (nextUnit === 'mm') {
      setPhysicalWidth(Number((physicalWidth * 25.4).toFixed(1)));
      setMarginValue(Number((marginValue * 25.4).toFixed(1)));
    } else {
      setPhysicalWidth(Number((physicalWidth / 25.4).toFixed(2)));
      setMarginValue(Number((marginValue / 25.4).toFixed(2)));
    }
    setUnit(nextUnit);
  };

  const buildSinglePlatePngBlob = async (
    exportRes: DotMatrixResult,
    channel: ChannelKey,
    layout: PrintLayout
  ): Promise<Blob> => {
    const canvas = document.createElement('canvas');
    renderPlateToCanvas(canvas, exportRes, channel, {
      polarity: platePolarity,
      layout,
    });

    if (pngBitDepth === '1bit') {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const gray = thresholdRgbaToGray(rgba, threshold);
      try {
        const png1Bit = await encode1BitGrayscalePng(gray, canvas.width, canvas.height, layout.dpi);
        const copy = new Uint8Array(png1Bit.byteLength);
        copy.set(png1Bit);
        return new Blob([copy], { type: 'image/png' });
      } catch {
        // Fallback: crisp pure 0/255 8-bit PNG with pHYs DPI metadata
        const binRgba = grayToRgba(gray);
        ctx.putImageData(new ImageData(new Uint8ClampedArray(binRgba), canvas.width, canvas.height), 0, 0);
        return canvasToDpiPngBlob(canvas, layout.dpi);
      }
    }

    return canvasToDpiPngBlob(canvas, layout.dpi);
  };

  const runExport = async (task: () => Promise<void>, successMessage: string) => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      await task();
      onNotify(successMessage, 'info');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Export failed.';
      onNotify(message, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const exportCompositePng = () =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No dot matrix ready to export.');
      const canvas = document.createElement('canvas');
      renderCompositeToCanvas(canvas, exportRes, {
        alphaEnabled: params.alphaEnabled,
        opacityPercent: params.opacityPercent,
        blendMode: params.blendMode,
        layout: compositeLayout,
      });
      const blob = await canvasToDpiPngBlob(canvas, compositeLayout.dpi);
      downloadBlob(blob, `${cleanStem}_dotmatrix.png`);
    }, `Exported ${cleanStem}_dotmatrix.png (${compositeLayout.dpi} DPI)`);

  const exportCompositeSvg = () =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No dot matrix ready to export.');
      const svg = buildCompositeSvg(exportRes, {
        alphaEnabled: params.alphaEnabled,
        opacityPercent: params.opacityPercent,
        blendMode: params.blendMode,
        layout: compositeLayout,
      });
      downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${cleanStem}_dotmatrix.svg`);
    }, `Exported ${cleanStem}_dotmatrix.svg`);

  const exportPlatesPng = (channels: ChannelKey[]) =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No dot matrix ready to export.');
      for (let i = 0; i < channels.length; i++) {
        const ch = channels[i];
        const blob = await buildSinglePlatePngBlob(exportRes, ch, plateLayout);
        downloadBlob(blob, `${cleanStem}_SCREEN_${CHANNEL_META[ch].plateName}.png`);
        if (i < channels.length - 1) await sleep(260);
      }
    }, channels.length === 3 ? `Exported 3 plate PNGs (${plateLayout.dpi} DPI, ${pngBitDepth === '1bit' ? '1-bit' : '8-bit'})` : `Exported ${CHANNEL_META[channels[0]].plateName} plate PNG`);

  const exportPlatesSvg = (channels: ChannelKey[]) =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No dot matrix ready to export.');
      for (let i = 0; i < channels.length; i++) {
        const ch = channels[i];
        const svg = buildPlateSvg(exportRes, ch, {
          polarity: platePolarity,
          layout: plateLayout,
        });
        downloadBlob(
          new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
          `${cleanStem}_SCREEN_${CHANNEL_META[ch].plateName}.svg`
        );
        if (i < channels.length - 1) await sleep(260);
      }
    }, channels.length === 3 ? 'Exported 3 vector plate SVGs' : `Exported ${CHANNEL_META[channels[0]].plateName} plate SVG`);

  const artHeightDisplay = (
    plateLayout.physicalHeightIn * (unit === 'mm' ? 25.4 : 1)
  ).toFixed(unit === 'mm' ? 1 : 2);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-2rem)] max-w-xl max-h-[90dvh] flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden focus:outline-none">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-paper-border dark:border-carbon-border shrink-0">
            <div>
              <Dialog.Title className="font-serif text-lg font-bold m-0">
                Export Artwork &amp; Screen-Printing Plates
              </Dialog.Title>
              <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 m-0">
                Physical size, embedded DPI metadata, registration marks, 1-bit B&amp;W PNG, and vector SVG.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close export dialog"
                className="p-1.5 rounded-lg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/30 cursor-pointer"
              >
                <IconClose className="w-4 h-4" />
              </button>
            </Dialog.Close>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5 text-xs">
            {/* Filename + Source res */}
            <div className="space-y-2.5">
              <label htmlFor={baseNameId} className="block font-semibold">
                Filename base
              </label>
              <input
                id={baseNameId}
                type="text"
                value={baseName}
                onChange={(e) => setBaseName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent"
              />

              {isDownscaled && (
                <label
                  htmlFor={nativeId}
                  className="flex items-center gap-2 text-xs text-paper-text dark:text-carbon-text cursor-pointer pt-1"
                >
                  <input
                    id={nativeId}
                    type="checkbox"
                    checked={useNativeRes}
                    onChange={(e) => setUseNativeRes(e.target.checked)}
                    className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                  />
                  <span>
                    Generate dot matrix from full original resolution ({nativeSize.width}×{nativeSize.height})
                  </span>
                </label>
              )}
            </div>

            {/* Print Dimensions & DPI */}
            <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest font-semibold text-paper-muted dark:text-carbon-muted">
                  Print Dimensions &amp; DPI
                </span>
                <ToggleGroup.Root
                  type="single"
                  value={unit}
                  onValueChange={(next) => {
                    if (next === 'in' || next === 'mm') handleUnitChange(next);
                  }}
                  aria-label="Physical unit"
                  className="inline-flex rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5"
                >
                  <ToggleGroup.Item value="in" className={SEG_ITEM_CLS}>
                    in
                  </ToggleGroup.Item>
                  <ToggleGroup.Item value="mm" className={SEG_ITEM_CLS}>
                    mm
                  </ToggleGroup.Item>
                </ToggleGroup.Root>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label htmlFor={widthId} className="space-y-1">
                  <span className="font-medium block">Art width ({unit})</span>
                  <input
                    id={widthId}
                    type="number"
                    min={unit === 'mm' ? 10 : 0.5}
                    max={unit === 'mm' ? 1500 : 60}
                    step={unit === 'mm' ? 1 : 0.25}
                    value={physicalWidth}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val) && val > 0) setPhysicalWidth(val);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono"
                  />
                </label>

                <div className="space-y-1">
                  <span className="font-medium block">Art height (locked)</span>
                  <div className="px-2.5 py-1.5 rounded-lg border border-paper-border/60 dark:border-carbon-border/60 bg-paper-border/20 dark:bg-carbon-border/20 font-mono text-paper-muted dark:text-carbon-muted">
                    {artHeightDisplay} {unit}
                  </div>
                </div>

                <label htmlFor={dpiId} className="space-y-1">
                  <span className="font-medium block">DPI</span>
                  <input
                    id={dpiId}
                    type="number"
                    min={72}
                    max={2400}
                    step={1}
                    value={dpi}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (Number.isFinite(val) && val >= 36 && val <= 2400) setDpi(val);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {DPI_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDpi(preset)}
                    className={`px-2 py-0.5 rounded-md font-mono text-[11px] border cursor-pointer transition-colors ${
                      dpi === preset
                        ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/10 dark:bg-carbon-accent/15 text-paper-accent dark:text-carbon-accent font-semibold'
                        : 'border-paper-border dark:border-carbon-border text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                    }`}
                  >
                    {preset} DPI
                  </button>
                ))}
                <span className="ml-auto font-mono text-[11px] text-paper-muted dark:text-carbon-muted">
                  Plates: {plateLayout.canvasWidthPx}×{plateLayout.canvasHeightPx} px ({plateMP.toFixed(1)} MP)
                </span>
              </div>

              {(plateTooLarge || compTooLarge) && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200 leading-snug"
                >
                  <IconWarn className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Output exceeds {MAX_SAFE_RASTER_MP} MP — raster PNG export is disabled to avoid browser memory errors. Lower DPI/width or use <strong>Vector SVG</strong> for lossless full-size films.
                  </span>
                </div>
              )}
            </div>

            {/* Plate Options */}
            <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 space-y-3">
              <span className="font-mono text-[10px] uppercase tracking-widest font-semibold text-paper-muted dark:text-carbon-muted block">
                Registration &amp; Film Options
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label htmlFor={plateMarksId} className="flex items-center gap-2 cursor-pointer">
                    <input
                      id={plateMarksId}
                      type="checkbox"
                      checked={plateMarks}
                      onChange={(e) => setPlateMarks(e.target.checked)}
                      className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                    />
                    <span>Registration marks on film plates</span>
                  </label>
                  <label htmlFor={compositeMarksId} className="flex items-center gap-2 cursor-pointer">
                    <input
                      id={compositeMarksId}
                      type="checkbox"
                      checked={compositeMarks}
                      onChange={(e) => setCompositeMarks(e.target.checked)}
                      className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                    />
                    <span>Registration marks on composite</span>
                  </label>
                </div>

                <label htmlFor={marginId} className="space-y-1">
                  <span className="font-medium block">Margin ({unit})</span>
                  <input
                    id={marginId}
                    type="number"
                    min={unit === 'mm' ? 4 : 0.15}
                    max={unit === 'mm' ? 60 : 2.5}
                    step={unit === 'mm' ? 1 : 0.1}
                    disabled={!plateMarks && !compositeMarks}
                    value={marginValue}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val) && val > 0) setMarginValue(val);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono disabled:opacity-50"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1">
                  <span className="font-medium block">Polarity</span>
                  <ToggleGroup.Root
                    type="single"
                    value={platePolarity}
                    onValueChange={(next) => {
                      if (next === 'positive' || next === 'negative') onPlatePolarityChange(next);
                    }}
                    aria-label="Export plate polarity"
                    className="grid grid-cols-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5"
                  >
                    <ToggleGroup.Item value="positive" className={SEG_ITEM_CLS}>
                      Positive
                    </ToggleGroup.Item>
                    <ToggleGroup.Item value="negative" className={SEG_ITEM_CLS}>
                      Negative
                    </ToggleGroup.Item>
                  </ToggleGroup.Root>
                </div>

                <div className="space-y-1">
                  <span className="font-medium block">Plate PNG format</span>
                  <ToggleGroup.Root
                    type="single"
                    value={pngBitDepth}
                    onValueChange={(next) => {
                      if (next === '8bit' || next === '1bit') setPngBitDepth(next);
                    }}
                    aria-label="Plate PNG bit depth"
                    className="grid grid-cols-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5"
                  >
                    <ToggleGroup.Item value="8bit" className={SEG_ITEM_CLS}>
                      8-bit AA
                    </ToggleGroup.Item>
                    <ToggleGroup.Item value="1bit" className={SEG_ITEM_CLS}>
                      1-bit B&amp;W
                    </ToggleGroup.Item>
                  </ToggleGroup.Root>
                </div>
              </div>

              {pngBitDepth === '1bit' && (
                <label htmlFor={thresholdId} className="flex items-center gap-3 pt-1">
                  <span className="font-medium shrink-0">1-bit threshold</span>
                  <input
                    id={thresholdId}
                    type="range"
                    min={1}
                    max={254}
                    value={threshold}
                    onChange={(e) => setThreshold(parseInt(e.target.value, 10))}
                    className="flex-1 accent-paper-accent dark:accent-carbon-accent"
                  />
                  <span className="font-mono w-8 text-right">{threshold}</span>
                </label>
              )}
            </div>

            {/* Download Actions */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Composite */}
              <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border space-y-2.5">
                <h3 className="font-serif font-bold text-sm m-0">Composite Preview</h3>
                <button
                  type="button"
                  disabled={!result || isExporting || compTooLarge}
                  onClick={exportCompositePng}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer hover:opacity-90 transition-opacity"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  Composite PNG
                </button>
                <button
                  type="button"
                  disabled={!result || isExporting}
                  onClick={exportCompositeSvg}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 transition-colors"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  Composite SVG
                </button>
              </div>

              {/* Screen-Printing Plates */}
              <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border space-y-2.5">
                <h3 className="font-serif font-bold text-sm m-0">Screen-Printing Plates</h3>
                <button
                  type="button"
                  disabled={!result || isExporting || plateTooLarge}
                  onClick={() => exportPlatesPng(['r', 'g', 'b'])}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer hover:opacity-90 transition-opacity"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  All 3 Plate PNGs
                </button>
                <button
                  type="button"
                  disabled={!result || isExporting}
                  onClick={() => exportPlatesSvg(['r', 'g', 'b'])}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-accent/50 dark:border-carbon-accent/50 text-paper-accent dark:text-carbon-accent font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer hover:bg-paper-accent/10 dark:hover:bg-carbon-accent/10 transition-colors"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  All 3 Plate SVGs
                </button>

                <div className="flex items-center justify-between gap-1 pt-1 text-[11px] font-mono">
                  <span className="text-paper-muted dark:text-carbon-muted">Single:</span>
                  <div className="flex items-center gap-1">
                    {(['r', 'g', 'b'] as ChannelKey[]).map((ch) => (
                      <button
                        key={`png-${ch}`}
                        type="button"
                        disabled={!result || isExporting || plateTooLarge}
                        onClick={() => exportPlatesPng([ch])}
                        title={`Download ${CHANNEL_META[ch].label} PNG`}
                        className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border hover:bg-paper-border/30 disabled:opacity-40 cursor-pointer"
                      >
                        {ch.toUpperCase()} PNG
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-mono">
                  <span className="text-paper-muted dark:text-carbon-muted">Vector:</span>
                  <div className="flex items-center gap-1">
                    {(['r', 'g', 'b'] as ChannelKey[]).map((ch) => (
                      <button
                        key={`svg-${ch}`}
                        type="button"
                        disabled={!result || isExporting}
                        onClick={() => exportPlatesSvg([ch])}
                        title={`Download ${CHANNEL_META[ch].label} SVG`}
                        className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border hover:bg-paper-border/30 disabled:opacity-40 cursor-pointer"
                      >
                        {ch.toUpperCase()} SVG
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Footer status */}
          <div className="px-5 py-3 border-t border-paper-border dark:border-carbon-border flex items-center justify-between gap-3 text-[11px] text-paper-muted dark:text-carbon-muted shrink-0">
            <span>
              {isExporting
                ? 'Preparing download…'
                : '3-plate exports trigger staggered downloads to prevent browser blocking.'}
            </span>
            <Dialog.Close asChild>
              <button
                type="button"
                className="px-3 py-1 rounded-lg border border-paper-border dark:border-carbon-border font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 cursor-pointer"
              >
                Done
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
