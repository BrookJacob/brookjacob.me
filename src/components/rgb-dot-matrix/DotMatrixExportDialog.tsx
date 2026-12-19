/**
 * DotMatrixExportDialog
 *
 * Press-ready Radix Dialog supporting:
 * - Physical print dimensions (in / mm) synced with live studio LPI/preflight
 * - Transparency sheet presets (Custom Fit / Letter 8.5×11 / Tabloid 11×17 / Super B 13×19)
 * - Mirror for Film Exposure toggle (independent of preview)
 * - Staggered plate labels (light-table stack readability)
 * - 10%–100% exposure step wedge bar in margin
 * - Embedded DPI metadata (pHYs PNG chunk + SVG physical units)
 * - True 1-bit B&W thresholded grayscale PNG option (with safe 8-bit fallback)
 * - Dynamic active plate export (3 RGB, 4 RGB+White Underbase, or 4 CMYK)
 */
import { useEffect, useId, useMemo, useState, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  CHANNEL_META,
  SHEET_PRESETS,
  buildCompositeSvg,
  buildPlateSvg,
  computePrintLayout,
  renderCompositeToCanvas,
  renderPlateToCanvas,
  type ChannelKey,
  type DotMatrixResult,
  type HalftoneParams,
  type PhysicalUnit,
  type PlatePolarity,
  type PrintLayout,
  type SheetPresetId,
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
  params: HalftoneParams;
  platePolarity: PlatePolarity;
  onPlatePolarityChange: (polarity: PlatePolarity) => void;
  onPrintWidthInChange: (widthIn: number) => void;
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
  onPrintWidthInChange,
  result,
  nativeSize,
  isDownscaled,
  onResolveExportResult,
  onNotify,
}) => {
  const [baseName, setBaseName] = useState<string>(defaultBaseName);
  const [useNativeRes, setUseNativeRes] = useState<boolean>(false);
  const [unit, setUnit] = useState<PhysicalUnit>('in');
  const [sheetPreset, setSheetPreset] = useState<SheetPresetId>('custom');
  const [dpi, setDpi] = useState<number>(300);
  const [plateMarks, setPlateMarks] = useState<boolean>(true);
  const [compositeMarks, setCompositeMarks] = useState<boolean>(false);
  const [marginValue, setMarginValue] = useState<number>(0.5);
  const [mirrorForExposure, setMirrorForExposure] = useState<boolean>(false);
  const [staggeredLabels, setStaggeredLabels] = useState<boolean>(true);
  const [exposureStepWedge, setExposureStepWedge] = useState<boolean>(true);
  const [pngBitDepth, setPngBitDepth] = useState<'8bit' | '1bit'>('8bit');
  const [threshold, setThreshold] = useState<number>(128);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  const baseNameId = useId();
  const widthId = useId();
  const dpiId = useId();
  const sheetId = useId();
  const marginId = useId();
  const nativeId = useId();
  const plateMarksId = useId();
  const compositeMarksId = useId();
  const mirrorId = useId();
  const staggerId = useId();
  const wedgeId = useId();
  const thresholdId = useId();

  useEffect(() => {
    setBaseName(defaultBaseName);
  }, [defaultBaseName]);

  const physicalWidthDisplay =
    unit === 'mm' ? Number((params.printWidthIn * 25.4).toFixed(1)) : params.printWidthIn;

  const refSize =
    useNativeRes && isDownscaled
      ? nativeSize
      : result
      ? { width: result.width, height: result.height }
      : nativeSize;

  const plateLayout = useMemo(
    () =>
      computePrintLayout({
        srcWidth: refSize.width,
        srcHeight: refSize.height,
        physicalWidth: physicalWidthDisplay,
        unit,
        dpi,
        registrationMarks: plateMarks,
        marginValue,
        sheetPreset,
        mirrorForExposure,
        staggeredLabels,
        exposureStepWedge,
      }),
    [
      refSize.width,
      refSize.height,
      physicalWidthDisplay,
      unit,
      dpi,
      plateMarks,
      marginValue,
      sheetPreset,
      mirrorForExposure,
      staggeredLabels,
      exposureStepWedge,
    ]
  );

  const compositeLayout = useMemo(
    () =>
      computePrintLayout({
        srcWidth: refSize.width,
        srcHeight: refSize.height,
        physicalWidth: physicalWidthDisplay,
        unit,
        dpi,
        registrationMarks: compositeMarks,
        marginValue,
        sheetPreset,
        mirrorForExposure,
        staggeredLabels: false,
        exposureStepWedge,
      }),
    [
      refSize.width,
      refSize.height,
      physicalWidthDisplay,
      unit,
      dpi,
      compositeMarks,
      marginValue,
      sheetPreset,
      mirrorForExposure,
      exposureStepWedge,
    ]
  );

  const activePlates = result?.channelOrder ?? (params.colorModel === 'cmyk' ? ['y', 'm', 'c', 'k'] : params.whiteUnderbase ? ['w', 'r', 'g', 'b'] : ['r', 'g', 'b']);
  const plateMP = (plateLayout.canvasWidthPx * plateLayout.canvasHeightPx) / 1_000_000;
  const compMP = (compositeLayout.canvasWidthPx * compositeLayout.canvasHeightPx) / 1_000_000;
  const plateTooLarge = plateMP > MAX_SAFE_RASTER_MP;
  const compTooLarge = compMP > MAX_SAFE_RASTER_MP;
  const cleanStem = (baseName.trim() || defaultBaseName || 'artwork').replace(/[^a-zA-Z0-9_-]+/g, '-');

  const handleUnitChange = (nextUnit: PhysicalUnit) => {
    if (nextUnit === unit) return;
    setMarginValue(
      nextUnit === 'mm'
        ? Number((marginValue * 25.4).toFixed(1))
        : Number((marginValue / 25.4).toFixed(2))
    );
    setUnit(nextUnit);
  };

  const buildSinglePlatePngBlob = async (
    exportRes: DotMatrixResult,
    channel: ChannelKey,
    layout: PrintLayout,
    plateIndex: number,
    plateCount: number
  ): Promise<Blob> => {
    const canvas = document.createElement('canvas');
    renderPlateToCanvas(canvas, exportRes, channel, {
      polarity: platePolarity,
      layout,
      plateIndex,
      plateCount,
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
      if (!exportRes) throw new Error('No halftone ready to export.');
      const canvas = document.createElement('canvas');
      renderCompositeToCanvas(canvas, exportRes, {
        blendMode: params.blendMode,
        substrateHex: params.substrateHex,
        inkColors: params.inkColors,
        inkThickness: params.inkThickness,
        alphaEnabled: params.alphaEnabled,
        opacityPercent: params.opacityPercent,
        layout: compositeLayout,
      });
      const blob = await canvasToDpiPngBlob(canvas, compositeLayout.dpi);
      downloadBlob(blob, `${cleanStem}_${params.colorModel}_composite.png`);
    }, `Exported ${cleanStem}_${params.colorModel}_composite.png (${compositeLayout.dpi} DPI)`);

  const exportCompositeSvg = () =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No halftone ready to export.');
      const svg = buildCompositeSvg(exportRes, {
        blendMode: params.blendMode,
        substrateHex: params.substrateHex,
        inkColors: params.inkColors,
        inkThickness: params.inkThickness,
        alphaEnabled: params.alphaEnabled,
        opacityPercent: params.opacityPercent,
        layout: compositeLayout,
      });
      downloadBlob(
        new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
        `${cleanStem}_${params.colorModel}_composite.svg`
      );
    }, `Exported ${cleanStem}_${params.colorModel}_composite.svg`);

  const exportPlatesPng = (channels: ChannelKey[]) =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No halftone ready to export.');
      const order = exportRes.channelOrder;
      for (let i = 0; i < channels.length; i++) {
        const ch = channels[i];
        const idx = Math.max(0, order.indexOf(ch));
        const blob = await buildSinglePlatePngBlob(exportRes, ch, plateLayout, idx, order.length);
        const name = CHANNEL_META[ch].plateName.replace(/\s+/g, '_');
        downloadBlob(blob, `${cleanStem}_SCREEN_${name}.png`);
        if (i < channels.length - 1) await sleep(260);
      }
    }, channels.length > 1 ? `Exported ${channels.length} plate PNGs (${plateLayout.dpi} DPI, ${pngBitDepth === '1bit' ? '1-bit' : '8-bit'})` : `Exported ${CHANNEL_META[channels[0]].plateName} plate PNG`);

  const exportPlatesSvg = (channels: ChannelKey[]) =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No halftone ready to export.');
      const order = exportRes.channelOrder;
      for (let i = 0; i < channels.length; i++) {
        const ch = channels[i];
        const idx = Math.max(0, order.indexOf(ch));
        const svg = buildPlateSvg(exportRes, ch, {
          polarity: platePolarity,
          layout: plateLayout,
          plateIndex: idx,
          plateCount: order.length,
        });
        const name = CHANNEL_META[ch].plateName.replace(/\s+/g, '_');
        downloadBlob(
          new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
          `${cleanStem}_SCREEN_${name}.svg`
        );
        if (i < channels.length - 1) await sleep(260);
      }
    }, channels.length > 1 ? `Exported ${channels.length} vector plate SVGs` : `Exported ${CHANNEL_META[channels[0]].plateName} plate SVG`);

  const artHeightDisplay = (
    plateLayout.physicalHeightIn * (unit === 'mm' ? 25.4 : 1)
  ).toFixed(unit === 'mm' ? 1 : 2);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-2rem)] max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden focus:outline-none">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-paper-border dark:border-carbon-border shrink-0">
            <div>
              <Dialog.Title className="font-serif text-lg font-bold m-0">
                Export Artwork &amp; Screen-Printing Films
              </Dialog.Title>
              <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 m-0">
                {activePlates.length} active plate(s) ({params.colorModel.toUpperCase()}
                {params.whiteUnderbase ? ' + White Underbase' : ''}) · DPI metadata, sheet presets, mirror exposure, wedge &amp; 1-bit PNG / SVG.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close export dialog"
                className="p-1.5 rounded-lg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 cursor-pointer"
              >
                <IconClose className="w-4 h-4" />
              </button>
            </Dialog.Close>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-xs">
            <div className="space-y-2">
              <label htmlFor={baseNameId} className="block font-semibold">
                Filename base
              </label>
              <input
                id={baseNameId}
                type="text"
                value={baseName}
                onChange={(e) => setBaseName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono text-xs"
              />
              {isDownscaled && (
                <label htmlFor={nativeId} className="flex items-center gap-2 cursor-pointer pt-0.5">
                  <input
                    id={nativeId}
                    type="checkbox"
                    checked={useNativeRes}
                    onChange={(e) => setUseNativeRes(e.target.checked)}
                    className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                  />
                  <span>
                    Re-generate from full native image ({nativeSize.width}×{nativeSize.height})
                  </span>
                </label>
              )}
            </div>

            {/* Print Dimensions, Sheet Preset & DPI */}
            <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest font-semibold text-paper-muted dark:text-carbon-muted">
                  Sheet Size, Dimensions &amp; DPI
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

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label htmlFor={sheetId} className="space-y-1 sm:col-span-2">
                  <span className="font-medium block">Transparency sheet</span>
                  <select
                    id={sheetId}
                    value={sheetPreset}
                    onChange={(e) => setSheetPreset(e.target.value as SheetPresetId)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs"
                  >
                    {Object.values(SHEET_PRESETS).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label htmlFor={widthId} className="space-y-1">
                  <span className="font-medium block">Art width ({unit})</span>
                  <input
                    id={widthId}
                    type="number"
                    min={unit === 'mm' ? 12 : 0.5}
                    max={unit === 'mm' ? 1500 : 60}
                    step={unit === 'mm' ? 1 : 0.25}
                    value={physicalWidthDisplay}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val) && val > 0) {
                        onPrintWidthInChange(unit === 'mm' ? val / 25.4 : val);
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono"
                  />
                </label>

                <div className="space-y-1">
                  <span className="font-medium block">Art height</span>
                  <div className="px-2.5 py-1.5 rounded-lg border border-paper-border/60 dark:border-carbon-border/60 bg-paper-border/20 dark:bg-carbon-border/20 font-mono text-paper-muted dark:text-carbon-muted">
                    {artHeightDisplay} {unit}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor={dpiId} className="inline-flex items-center gap-1.5">
                  <span className="font-medium">DPI:</span>
                  <input
                    id={dpiId}
                    type="number"
                    min={72}
                    max={2400}
                    value={dpi}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (Number.isFinite(val) && val >= 36 && val <= 2400) setDpi(val);
                    }}
                    className="w-20 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono"
                  />
                </label>
                {DPI_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDpi(preset)}
                    className={`px-2 py-0.5 rounded-md font-mono text-[11px] border cursor-pointer ${
                      dpi === preset
                        ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/10 dark:bg-carbon-accent/15 text-paper-accent dark:text-carbon-accent font-semibold'
                        : 'border-paper-border dark:border-carbon-border text-paper-muted dark:text-carbon-muted'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
                <span className="ml-auto font-mono text-[11px] text-paper-muted dark:text-carbon-muted">
                  Sheet: {plateLayout.canvasWidthPx}×{plateLayout.canvasHeightPx} px ({plateMP.toFixed(1)} MP)
                </span>
              </div>

              {sheetPreset !== 'custom' && !plateLayout.fitsOnSheet && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-500/45 bg-amber-500/10 text-amber-900 dark:text-amber-200 leading-snug">
                  <IconWarn className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Artwork + registration margin exceeds {SHEET_PRESETS[sheetPreset].label}; canvas was expanded to fit marks cleanly. Reduce art width/margin or pick a larger sheet.
                  </span>
                </div>
              )}

              {(plateTooLarge || compTooLarge) && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200 leading-snug"
                >
                  <IconWarn className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Exceeds {MAX_SAFE_RASTER_MP} MP — raster PNG disabled to avoid browser memory errors. Lower DPI or export <strong>Vector SVG</strong>.
                  </span>
                </div>
              )}
            </div>

            {/* Exposure, Registration & Film Options */}
            <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 space-y-3">
              <span className="font-mono text-[10px] uppercase tracking-widest font-semibold text-paper-muted dark:text-carbon-muted block">
                Exposure &amp; Registration Marks
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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

                <label htmlFor={mirrorId} className="flex items-center gap-2 cursor-pointer">
                  <input
                    id={mirrorId}
                    type="checkbox"
                    checked={mirrorForExposure}
                    onChange={(e) => setMirrorForExposure(e.target.checked)}
                    className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                  />
                  <span>Mirror for emulsion contact exposure</span>
                </label>

                <label htmlFor={staggerId} className="flex items-center gap-2 cursor-pointer">
                  <input
                    id={staggerId}
                    type="checkbox"
                    checked={staggeredLabels}
                    onChange={(e) => setStaggeredLabels(e.target.checked)}
                    disabled={!plateMarks}
                    className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                  />
                  <span>Staggered labels (light-table stacking)</span>
                </label>

                <label htmlFor={wedgeId} className="flex items-center gap-2 cursor-pointer">
                  <input
                    id={wedgeId}
                    type="checkbox"
                    checked={exposureStepWedge}
                    onChange={(e) => setExposureStepWedge(e.target.checked)}
                    disabled={!plateMarks}
                    className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                  />
                  <span>10–100% exposure step wedge</span>
                </label>

                <label htmlFor={compositeMarksId} className="flex items-center gap-2 cursor-pointer">
                  <input
                    id={compositeMarksId}
                    type="checkbox"
                    checked={compositeMarks}
                    onChange={(e) => setCompositeMarks(e.target.checked)}
                    className="accent-paper-accent dark:accent-carbon-accent cursor-pointer"
                  />
                  <span>Marks on composite preview</span>
                </label>

                <label htmlFor={marginId} className="flex items-center gap-2">
                  <span className="font-medium shrink-0">Margin ({unit})</span>
                  <input
                    id={marginId}
                    type="number"
                    min={unit === 'mm' ? 5 : 0.2}
                    max={unit === 'mm' ? 60 : 2.5}
                    step={unit === 'mm' ? 1 : 0.1}
                    disabled={!plateMarks && !compositeMarks}
                    value={marginValue}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val) && val > 0) setMarginValue(val);
                    }}
                    className="w-20 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono disabled:opacity-50"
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
              <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border space-y-2.5">
                <h3 className="font-serif font-bold text-sm m-0">Composite Proof</h3>
                <button
                  type="button"
                  disabled={!result || isExporting || compTooLarge}
                  onClick={exportCompositePng}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold disabled:opacity-40 cursor-pointer hover:opacity-90"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  Composite PNG
                </button>
                <button
                  type="button"
                  disabled={!result || isExporting}
                  onClick={exportCompositeSvg}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border font-semibold disabled:opacity-40 cursor-pointer hover:bg-paper-border/25"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  Composite SVG
                </button>
              </div>

              <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border space-y-2.5">
                <h3 className="font-serif font-bold text-sm m-0">
                  Film Plates ({activePlates.length})
                </h3>
                <button
                  type="button"
                  disabled={!result || isExporting || plateTooLarge}
                  onClick={() => exportPlatesPng(activePlates)}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold disabled:opacity-40 cursor-pointer hover:opacity-90"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  All {activePlates.length} Plate PNGs
                </button>
                <button
                  type="button"
                  disabled={!result || isExporting}
                  onClick={() => exportPlatesSvg(activePlates)}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-accent/50 dark:border-carbon-accent/50 text-paper-accent dark:text-carbon-accent font-semibold disabled:opacity-40 cursor-pointer hover:bg-paper-accent/10"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  All {activePlates.length} Plate SVGs
                </button>

                <div className="flex flex-wrap items-center gap-1 pt-1 text-[10px] font-mono">
                  {activePlates.map((ch) => (
                    <button
                      key={`png-${ch}`}
                      type="button"
                      disabled={!result || isExporting || plateTooLarge}
                      onClick={() => exportPlatesPng([ch])}
                      className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border hover:bg-paper-border/30 disabled:opacity-40 cursor-pointer"
                    >
                      {CHANNEL_META[ch].shortLabel} PNG
                    </button>
                  ))}
                  {activePlates.map((ch) => (
                    <button
                      key={`svg-${ch}`}
                      type="button"
                      disabled={!result || isExporting}
                      onClick={() => exportPlatesSvg([ch])}
                      className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border hover:bg-paper-border/30 disabled:opacity-40 cursor-pointer"
                    >
                      {CHANNEL_META[ch].shortLabel} SVG
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="px-5 py-3 border-t border-paper-border dark:border-carbon-border flex items-center justify-between gap-3 text-[11px] text-paper-muted dark:text-carbon-muted shrink-0">
            <span>
              {isExporting
                ? 'Preparing downloads…'
                : `Trap/Choke: ${params.trapChokeMm >= 0 ? '+' : ''}${params.trapChokeMm.toFixed(2)} mm${params.whiteUnderbase && params.colorModel === 'rgb' ? ` · Underbase choke: ${params.underbaseChokeMm.toFixed(2)} mm` : ''}`}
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
