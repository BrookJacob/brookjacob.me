/**
 * DotMatrixExportDialog
 *
 * Press-ready tabbed Radix Dialog using shared boilerplate I/O helpers:
 *   - Films & Composite: DPI-tagged PNG (8-bit or 1-bit B&W), vector SVG,
 *     transparency sheet presets (Letter / Tabloid / 13×19"), mirror exposure,
 *     staggered plate labels, exposure step wedge, AND one-click ZIP archive bundling!
 *   - Recipe & Notes: Settings JSON Export / Import + Plain-text Print Notes `.txt`.
 */
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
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
import { buildZipArchive, type ZipEntry } from '../../lib/zipExport';
import { buildHandoffUrl, saveStudioHandoff } from '../../lib/studioHandoff';
import { getStudioUrl } from '../../lib/urls';
import {
  IconClose,
  IconExport,
  IconUpload,
  IconWarn,
  GooglePhotosExportButton,
  downloadBlob,
  exportPlainText,
  exportSettingsJson,
  parseSettingsJson,
} from '../studios/shared';
import { StudioTransferTileTab } from '../studios/shared/StudioTransferTileTab';
import {
  buildPrintNotesText,
  validateDotMatrixSnapshot,
  type DotMatrixSnapshot,
} from './dotMatrixRecipes';

const MAX_SAFE_RASTER_MP = 64;
const DPI_PRESETS = [150, 300, 600, 1200] as const;

export interface DotMatrixExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultBaseName: string;
  snapshot: DotMatrixSnapshot;
  params: HalftoneParams;
  platePolarity: PlatePolarity;
  onPlatePolarityChange: (polarity: PlatePolarity) => void;
  onPrintWidthInChange: (widthIn: number) => void;
  onImportSnapshot: (snapshot: DotMatrixSnapshot) => void;
  result: DotMatrixResult | null;
  nativeSize: { width: number; height: number };
  isDownscaled: boolean;
  onResolveExportResult: (useNative: boolean) => Promise<DotMatrixResult | null>;
  onNotify: (message: string, variant?: 'info' | 'error') => void;
}

const SEG_ITEM_CLS =
  'min-h-[28px] px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs';

const TAB_TRIGGER_CLS =
  'min-h-[36px] px-3 py-2 text-xs font-semibold border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer whitespace-nowrap';

async function canvasToDpiPngBytes(canvas: HTMLCanvasElement, dpi: number): Promise<Uint8Array> {
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG from canvas.'));
    }, 'image/png');
  });
  return injectPngDpi(new Uint8Array(await rawBlob.arrayBuffer()), dpi);
}

function bytesToBlob(bytes: Uint8Array, type: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type });
}

export const DotMatrixExportDialog: FC<DotMatrixExportDialogProps> = ({
  open,
  onOpenChange,
  defaultBaseName,
  snapshot,
  params,
  platePolarity,
  onPlatePolarityChange,
  onPrintWidthInChange,
  onImportSnapshot,
  result,
  nativeSize,
  isDownscaled,
  onResolveExportResult,
  onNotify,
}) => {
  const [baseName, setBaseName] = useState(defaultBaseName);
  const [useNativeRes, setUseNativeRes] = useState(false);
  const [unit, setUnit] = useState<PhysicalUnit>('in');
  const [sheetPreset, setSheetPreset] = useState<SheetPresetId>('custom');
  const [dpi, setDpi] = useState(300);
  const [plateMarks, setPlateMarks] = useState(true);
  const [compositeMarks, setCompositeMarks] = useState(false);
  const [marginValue, setMarginValue] = useState(0.5);
  const [mirrorForExposure, setMirrorForExposure] = useState(false);
  const [staggeredLabels, setStaggeredLabels] = useState(true);
  const [exposureStepWedge, setExposureStepWedge] = useState(true);
  const [pngBitDepth, setPngBitDepth] = useState<'8bit' | '1bit'>('8bit');
  const [threshold, setThreshold] = useState(128);
  const [isExporting, setIsExporting] = useState(false);

  const importInputRef = useRef<HTMLInputElement>(null);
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
    [refSize.width, refSize.height, physicalWidthDisplay, unit, dpi, plateMarks, marginValue, sheetPreset, mirrorForExposure, staggeredLabels, exposureStepWedge]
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
    [refSize.width, refSize.height, physicalWidthDisplay, unit, dpi, compositeMarks, marginValue, sheetPreset, mirrorForExposure, exposureStepWedge]
  );

  const activePlates: ChannelKey[] =
    result?.channelOrder ??
    (params.colorModel === 'cmyk'
      ? ['y', 'm', 'c', 'k']
      : params.whiteUnderbase
      ? ['w', 'r', 'g', 'b']
      : ['r', 'g', 'b']);
  const plateMP = (plateLayout.canvasWidthPx * plateLayout.canvasHeightPx) / 1_000_000;
  const compMP = (compositeLayout.canvasWidthPx * compositeLayout.canvasHeightPx) / 1_000_000;
  const plateTooLarge = plateMP > MAX_SAFE_RASTER_MP;
  const compTooLarge = compMP > MAX_SAFE_RASTER_MP;
  const cleanStem = (baseName.trim() || defaultBaseName || 'artwork').replace(/[^a-zA-Z0-9_-]+/g, '-');
  const recipeNotesText = useMemo(
    () => buildPrintNotesText(cleanStem, snapshot, result?.preflight.effectiveLpi),
    [cleanStem, snapshot, result?.preflight.effectiveLpi]
  );

  const handleUnitChange = (nextUnit: PhysicalUnit) => {
    if (nextUnit === unit) return;
    setMarginValue(
      nextUnit === 'mm'
        ? Number((marginValue * 25.4).toFixed(1))
        : Number((marginValue / 25.4).toFixed(2))
    );
    setUnit(nextUnit);
  };

  const buildSinglePlatePngBytes = async (
    exportRes: DotMatrixResult,
    channel: ChannelKey,
    layout: PrintLayout,
    plateIndex: number,
    plateCount: number
  ): Promise<Uint8Array> => {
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
        return await encode1BitGrayscalePng(gray, canvas.width, canvas.height, layout.dpi);
      } catch {
        const binRgba = grayToRgba(gray);
        ctx.putImageData(new ImageData(new Uint8ClampedArray(binRgba), canvas.width, canvas.height), 0, 0);
        return canvasToDpiPngBytes(canvas, layout.dpi);
      }
    }

    return canvasToDpiPngBytes(canvas, layout.dpi);
  };

  const runExport = async (task: () => Promise<void>, successMessage: string) => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      await task();
      onNotify(successMessage, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const buildCompositePngPayload = async () => {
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
    const blob = bytesToBlob(await canvasToDpiPngBytes(canvas, compositeLayout.dpi), 'image/png');
    const fileName = `${cleanStem}_${params.colorModel}_composite.png`;
    const description = `RGB Dot Matrix Studio · ${params.colorModel.toUpperCase()} Composite Proof · ${compositeLayout.dpi} DPI · ${params.printWidthIn}" wide`;
    return { blob, fileName, description };
  };

  const exportCompositePng = () =>
    runExport(async () => {
      const payload = await buildCompositePngPayload();
      downloadBlob(payload.blob, payload.fileName);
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
      downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${cleanStem}_${params.colorModel}_composite.svg`);
    }, `Exported ${cleanStem}_${params.colorModel}_composite.svg`);

  const exportSinglePlatePng = (ch: ChannelKey) =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No halftone ready to export.');
      const idx = Math.max(0, exportRes.channelOrder.indexOf(ch));
      const bytes = await buildSinglePlatePngBytes(exportRes, ch, plateLayout, idx, exportRes.channelOrder.length);
      const name = CHANNEL_META[ch].plateName.replace(/\s+/g, '_');
      downloadBlob(bytesToBlob(bytes, 'image/png'), `${cleanStem}_SCREEN_${name}.png`);
    }, `Exported ${CHANNEL_META[ch].plateName} plate PNG`);

  const exportSinglePlateSvg = (ch: ChannelKey) =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No halftone ready to export.');
      const idx = Math.max(0, exportRes.channelOrder.indexOf(ch));
      const svg = buildPlateSvg(exportRes, ch, {
        polarity: platePolarity,
        layout: plateLayout,
        plateIndex: idx,
        plateCount: exportRes.channelOrder.length,
      });
      const name = CHANNEL_META[ch].plateName.replace(/\s+/g, '_');
      downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${cleanStem}_SCREEN_${name}.svg`);
    }, `Exported ${CHANNEL_META[ch].plateName} plate SVG`);

  const exportPlatesZip = (format: 'png' | 'svg') =>
    runExport(async () => {
      const exportRes = await onResolveExportResult(useNativeRes && isDownscaled);
      if (!exportRes) throw new Error('No halftone ready to export.');
      const encoder = new TextEncoder();
      const entries: ZipEntry[] = [];
      const order = exportRes.channelOrder;

      for (let i = 0; i < order.length; i++) {
        const ch = order[i];
        const name = CHANNEL_META[ch].plateName.replace(/\s+/g, '_');
        if (format === 'png') {
          const bytes = await buildSinglePlatePngBytes(exportRes, ch, plateLayout, i, order.length);
          entries.push({ name: `${cleanStem}_SCREEN_${name}.png`, data: bytes });
        } else {
          const svg = buildPlateSvg(exportRes, ch, {
            polarity: platePolarity,
            layout: plateLayout,
            plateIndex: i,
            plateCount: order.length,
          });
          entries.push({ name: `${cleanStem}_SCREEN_${name}.svg`, data: encoder.encode(svg) });
        }
      }

      // Include print notes & reloadable JSON recipe inside the bundle
      const notes = buildPrintNotesText(cleanStem, snapshot, exportRes.preflight.effectiveLpi);
      entries.push({ name: `${cleanStem}_print-notes.txt`, data: encoder.encode(notes) });
      const recipeJson = JSON.stringify(
        { studioId: 'rgb-dot-matrix', version: 1, exportedAt: new Date().toISOString(), settings: snapshot },
        null,
        2
      );
      entries.push({ name: `${cleanStem}_recipe.json`, data: encoder.encode(recipeJson) });

      const zipBytes = buildZipArchive(entries);
      downloadBlob(bytesToBlob(zipBytes, 'application/zip'), `${cleanStem}_${format.toUpperCase()}_plates.zip`);
    }, `Downloaded ${cleanStem}_${format.toUpperCase()}_plates.zip (${activePlates.length} plates + recipe)`);

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseSettingsJson(text, 'rgb-dot-matrix', validateDotMatrixSnapshot);
      onImportSnapshot(parsed);
      onNotify(`Imported recipe from ${file.name}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid recipe JSON.', 'error');
    }
  };

  const artHeightDisplay = (plateLayout.physicalHeightIn * (unit === 'mm' ? 25.4 : 1)).toFixed(unit === 'mm' ? 1 : 2);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-2rem)] max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden focus:outline-none">
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            aria-label="Import recipe JSON file"
            className="hidden"
          />

          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-paper-border dark:border-carbon-border shrink-0">
            <div>
              <Dialog.Title className="font-serif text-lg font-bold m-0">
                Export Films, Bundles &amp; Recipes
              </Dialog.Title>
              <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 m-0">
                {activePlates.length} plate(s) ({params.colorModel.toUpperCase()}
                {params.whiteUnderbase && params.colorModel === 'rgb' ? ' + White Underbase' : ''}) · ZIP bundles include print notes &amp; reloadable recipe JSON.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close export dialog"
                className="p-1.5 rounded-lg text-paper-muted hover:text-paper-text hover:bg-paper-border/30 cursor-pointer"
              >
                <IconClose className="w-4 h-4" />
              </button>
            </Dialog.Close>
          </div>

          <Tabs.Root defaultValue="films" className="flex flex-col flex-1 min-h-0">
            <Tabs.List className="flex items-center gap-1 px-5 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 shrink-0">
              <Tabs.Trigger value="films" className={TAB_TRIGGER_CLS}>
                Film Plates &amp; Proof
              </Tabs.Trigger>
              <Tabs.Trigger value="transfer" className={TAB_TRIGGER_CLS}>
                Transfer &amp; Tile PDF
              </Tabs.Trigger>
              <Tabs.Trigger value="recipe" className={TAB_TRIGGER_CLS}>
                Recipe JSON &amp; Notes
              </Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="films" className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-xs focus:outline-none">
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
                    <span>Re-generate from full native image ({nativeSize.width}×{nativeSize.height})</span>
                  </label>
                )}
              </div>

              <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-widest font-semibold text-paper-muted">
                    Sheet Size, Dimensions &amp; DPI
                  </span>
                  <ToggleGroup.Root
                    type="single"
                    value={unit}
                    onValueChange={(next) => {
                      if (next === 'in' || next === 'mm') handleUnitChange(next);
                    }}
                    className="inline-flex rounded-lg border border-paper-border bg-paper-border/20 p-0.5"
                  >
                    <ToggleGroup.Item value="in" className={SEG_ITEM_CLS}>in</ToggleGroup.Item>
                    <ToggleGroup.Item value="mm" className={SEG_ITEM_CLS}>mm</ToggleGroup.Item>
                  </ToggleGroup.Root>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <label htmlFor={sheetId} className="space-y-1 sm:col-span-2">
                    <span className="font-medium block">Transparency sheet</span>
                    <select
                      id={sheetId}
                      value={sheetPreset}
                      onChange={(e) => setSheetPreset(e.target.value as SheetPresetId)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-paper-border bg-paper-bg dark:bg-carbon-bg text-xs"
                    >
                      {Object.values(SHEET_PRESETS).map((s) => (
                        <option key={s.id} value={s.id}>{s.label}</option>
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
                      className="w-full px-2.5 py-1.5 rounded-lg border border-paper-border bg-paper-bg dark:bg-carbon-bg font-mono"
                    />
                  </label>
                  <div className="space-y-1">
                    <span className="font-medium block">Art height</span>
                    <div className="px-2.5 py-1.5 rounded-lg border border-paper-border/60 bg-paper-border/20 font-mono text-paper-muted">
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
                      className="w-20 px-2 py-1 rounded-lg border border-paper-border bg-paper-bg dark:bg-carbon-bg font-mono"
                    />
                  </label>
                  {DPI_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDpi(preset)}
                      className={`px-2 py-0.5 rounded-md font-mono text-[11px] border cursor-pointer ${
                        dpi === preset
                          ? 'border-paper-accent bg-paper-accent/10 text-paper-accent font-semibold'
                          : 'border-paper-border text-paper-muted'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <span className="ml-auto font-mono text-[11px] text-paper-muted">
                    {plateLayout.canvasWidthPx}×{plateLayout.canvasHeightPx} px ({plateMP.toFixed(1)} MP)
                  </span>
                </div>

                {sheetPreset !== 'custom' && !plateLayout.fitsOnSheet && (
                  <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-500/45 bg-amber-500/10 text-amber-900 dark:text-amber-200">
                    <IconWarn className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>Artwork + margin exceeds {SHEET_PRESETS[sheetPreset].label}; canvas expanded to fit marks.</span>
                  </div>
                )}

                {(plateTooLarge || compTooLarge) && (
                  <div role="alert" className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200">
                    <IconWarn className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>Exceeds {MAX_SAFE_RASTER_MP} MP — raster PNG disabled. Lower DPI or export <strong>Vector SVG ZIP</strong>.</span>
                  </div>
                )}
              </div>

              <div className="p-3.5 rounded-xl border border-paper-border bg-paper-border/10 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label htmlFor={plateMarksId} className="flex items-center gap-2 cursor-pointer">
                    <input id={plateMarksId} type="checkbox" checked={plateMarks} onChange={(e) => setPlateMarks(e.target.checked)} className="accent-paper-accent cursor-pointer" />
                    <span>Registration marks on plates</span>
                  </label>
                  <label htmlFor={mirrorId} className="flex items-center gap-2 cursor-pointer">
                    <input id={mirrorId} type="checkbox" checked={mirrorForExposure} onChange={(e) => setMirrorForExposure(e.target.checked)} className="accent-paper-accent cursor-pointer" />
                    <span>Mirror for exposure contact</span>
                  </label>
                  <label htmlFor={staggerId} className="flex items-center gap-2 cursor-pointer">
                    <input id={staggerId} type="checkbox" checked={staggeredLabels} onChange={(e) => setStaggeredLabels(e.target.checked)} disabled={!plateMarks} className="accent-paper-accent cursor-pointer" />
                    <span>Staggered light-table labels</span>
                  </label>
                  <label htmlFor={wedgeId} className="flex items-center gap-2 cursor-pointer">
                    <input id={wedgeId} type="checkbox" checked={exposureStepWedge} onChange={(e) => setExposureStepWedge(e.target.checked)} disabled={!plateMarks} className="accent-paper-accent cursor-pointer" />
                    <span>10–100% exposure step wedge</span>
                  </label>
                  <label htmlFor={compositeMarksId} className="flex items-center gap-2 cursor-pointer">
                    <input id={compositeMarksId} type="checkbox" checked={compositeMarks} onChange={(e) => setCompositeMarks(e.target.checked)} className="accent-paper-accent cursor-pointer" />
                    <span>Marks on composite proof</span>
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
                      className="w-20 px-2 py-1 rounded-lg border border-paper-border bg-paper-bg dark:bg-carbon-bg font-mono disabled:opacity-50"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <ToggleGroup.Root
                    type="single"
                    value={platePolarity}
                    onValueChange={(next) => { if (next === 'positive' || next === 'negative') onPlatePolarityChange(next); }}
                    aria-label="Export plate polarity"
                    className="grid grid-cols-2 rounded-lg border border-paper-border bg-paper-border/20 p-0.5"
                  >
                    <ToggleGroup.Item value="positive" className={SEG_ITEM_CLS}>Positive</ToggleGroup.Item>
                    <ToggleGroup.Item value="negative" className={SEG_ITEM_CLS}>Negative</ToggleGroup.Item>
                  </ToggleGroup.Root>
                  <ToggleGroup.Root
                    type="single"
                    value={pngBitDepth}
                    onValueChange={(next) => { if (next === '8bit' || next === '1bit') setPngBitDepth(next); }}
                    aria-label="Plate PNG bit depth"
                    className="grid grid-cols-2 rounded-lg border border-paper-border bg-paper-border/20 p-0.5"
                  >
                    <ToggleGroup.Item value="8bit" className={SEG_ITEM_CLS}>8-bit AA</ToggleGroup.Item>
                    <ToggleGroup.Item value="1bit" className={SEG_ITEM_CLS}>1-bit B&amp;W</ToggleGroup.Item>
                  </ToggleGroup.Root>
                </div>

                {pngBitDepth === '1bit' && (
                  <label htmlFor={thresholdId} className="flex items-center gap-3 pt-1">
                    <span className="font-medium shrink-0">1-bit threshold</span>
                    <input id={thresholdId} type="range" min={1} max={254} value={threshold} onChange={(e) => setThreshold(parseInt(e.target.value, 10))} className="flex-1 accent-paper-accent" />
                    <span className="font-mono w-8 text-right">{threshold}</span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl border border-paper-border space-y-2.5">
                  <h3 className="font-serif font-bold text-sm m-0">Composite Proof</h3>
                  <button type="button" disabled={!result || isExporting || compTooLarge} onClick={exportCompositePng} className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold disabled:opacity-40 cursor-pointer">
                    <IconExport className="w-3.5 h-3.5" /> Composite PNG
                  </button>
                  <button type="button" disabled={!result || isExporting} onClick={exportCompositeSvg} className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border font-semibold disabled:opacity-40 cursor-pointer hover:bg-paper-border/25">
                    <IconExport className="w-3.5 h-3.5" /> Composite SVG
                  </button>
                  <button
                    type="button"
                    disabled={!result || isExporting}
                    onClick={async () => {
                      if (!result) return;
                      try {
                        setIsExporting(true);
                        const tmp = document.createElement('canvas');
                        renderCompositeToCanvas(tmp, result, {
                          blendMode: params.blendMode,
                          substrateHex: params.substrateHex,
                          inkColors: params.inkColors,
                          inkThickness: params.inkThickness,
                          alphaEnabled: params.alphaEnabled,
                          opacityPercent: params.opacityPercent,
                        });
                        const pngBytes = await canvasToDpiPngBytes(tmp, dpi);
                        await saveStudioHandoff({
                          sourceStudio: 'rgb-dot-matrix',
                          targetStudio: 'block-transfer',
                          kind: 'image',
                          name: `${cleanStem}-halftone`,
                          bytes: pngBytes,
                          width: result.width,
                          height: result.height,
                          physicalWidthIn: params.printWidthIn,
                        });
                        window.location.href = buildHandoffUrl(getStudioUrl('block-transfer'));
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Handoff failed.', 'error');
                      } finally {
                        setIsExporting(false);
                      }
                    }}
                    className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 font-semibold disabled:opacity-40 cursor-pointer hover:bg-blue-500/20"
                  >
                    &rarr; Send to Block Transfer
                  </button>
                  <GooglePhotosExportButton
                    disabled={!result || isExporting || compTooLarge}
                    label="Save Composite to Photos"
                    getExportPayload={buildCompositePngPayload}
                    onSuccess={(res) => onNotify(`Saved ${res.fileName} to Google Photos (${res.albumTitle}).`, 'info')}
                    onError={(msg) => onNotify(msg, 'error')}
                  />
                </div>

                <div className="p-3.5 rounded-xl border border-paper-border space-y-2.5">
                  <h3 className="font-serif font-bold text-sm m-0">Film Plates ({activePlates.length})</h3>
                  <button type="button" disabled={!result || isExporting || plateTooLarge} onClick={() => exportPlatesZip('png')} className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold disabled:opacity-40 cursor-pointer">
                    <IconExport className="w-3.5 h-3.5" /> Download PNG Plates (.zip)
                  </button>
                  <button type="button" disabled={!result || isExporting} onClick={() => exportPlatesZip('svg')} className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-accent/50 text-paper-accent dark:text-carbon-accent font-semibold disabled:opacity-40 cursor-pointer hover:bg-paper-accent/10">
                    <IconExport className="w-3.5 h-3.5" /> Download SVG Plates (.zip)
                  </button>
                  <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[10px] font-mono">
                    {activePlates.map((ch) => (
                      <button key={`png-${ch}`} type="button" disabled={!result || isExporting || plateTooLarge} onClick={() => exportSinglePlatePng(ch)} className="px-1.5 py-0.5 rounded border border-paper-border hover:bg-paper-border/30 disabled:opacity-40 cursor-pointer">
                        {CHANNEL_META[ch].shortLabel} PNG
                      </button>
                    ))}
                    {activePlates.map((ch) => (
                      <button key={`svg-${ch}`} type="button" disabled={!result || isExporting} onClick={() => exportSinglePlateSvg(ch)} className="px-1.5 py-0.5 rounded border border-paper-border hover:bg-paper-border/30 disabled:opacity-40 cursor-pointer">
                        {CHANNEL_META[ch].shortLabel} SVG
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </Tabs.Content>

            <Tabs.Content value="transfer" className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-xs focus:outline-none">
              <StudioTransferTileTab
                disabled={!result || isExporting}
                sourceWidth={result?.width ?? nativeSize.width}
                sourceHeight={result?.height ?? nativeSize.height}
                defaultWidthIn={params.printWidthIn}
                defaultMirrored={mirrorForExposure}
                defaultRenderMode="full-tone"
                resolveSource={() => {
                  if (!result) return null;
                  const tmp = document.createElement('canvas');
                  renderCompositeToCanvas(tmp, result, {
                    blendMode: params.blendMode,
                    substrateHex: params.substrateHex,
                    inkColors: params.inkColors,
                    inkThickness: params.inkThickness,
                    alphaEnabled: params.alphaEnabled,
                    opacityPercent: params.opacityPercent,
                  });
                  const ctx = tmp.getContext('2d', { willReadFrequently: true });
                  if (!ctx) return null;
                  return {
                    title: `${cleanStem}-halftone`,
                    width: tmp.width,
                    height: tmp.height,
                    rgba: new Uint8ClampedArray(ctx.getImageData(0, 0, tmp.width, tmp.height).data),
                  };
                }}
                onNotify={onNotify}
                onOpenFullStudio={async () => {
                  if (!result) return;
                  const tmp = document.createElement('canvas');
                  renderCompositeToCanvas(tmp, result, {
                    blendMode: params.blendMode,
                    substrateHex: params.substrateHex,
                    inkColors: params.inkColors,
                    inkThickness: params.inkThickness,
                    alphaEnabled: params.alphaEnabled,
                    opacityPercent: params.opacityPercent,
                  });
                  const pngBytes = await canvasToDpiPngBytes(tmp, dpi);
                  await saveStudioHandoff({
                    sourceStudio: 'rgb-dot-matrix',
                    targetStudio: 'block-transfer',
                    kind: 'image',
                    name: `${cleanStem}-halftone`,
                    bytes: pngBytes,
                    width: result.width,
                    height: result.height,
                    physicalWidthIn: params.printWidthIn,
                  });
                  window.location.href = buildHandoffUrl(getStudioUrl('block-transfer'));
                }}
              />
            </Tabs.Content>

            <Tabs.Content value="recipe" className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-xs focus:outline-none">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportSettingsJson('rgb-dot-matrix', 1, snapshot, `${cleanStem}_recipe.json`)}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold cursor-pointer"
                >
                  <IconExport className="w-3.5 h-3.5" /> Export Recipe JSON
                </button>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border font-semibold hover:bg-paper-border/25 cursor-pointer"
                >
                  <IconUpload className="w-3.5 h-3.5" /> Import Recipe JSON
                </button>
                <button
                  type="button"
                  onClick={() => exportPlainText(recipeNotesText, `${cleanStem}_print-notes.txt`)}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border font-semibold hover:bg-paper-border/25 cursor-pointer"
                >
                  <IconExport className="w-3.5 h-3.5" /> Download Notes (.txt)
                </button>
              </div>

              <div className="space-y-1.5">
                <span className="font-semibold block">Print Notes Preview</span>
                <pre className="p-3 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/15 font-mono text-[11px] whitespace-pre-wrap leading-relaxed m-0">
                  {recipeNotesText}
                </pre>
              </div>
            </Tabs.Content>
          </Tabs.Root>

          <div className="px-5 py-3 border-t border-paper-border dark:border-carbon-border flex items-center justify-between gap-3 text-[11px] text-paper-muted shrink-0">
            <span>
              {isExporting ? 'Packaging export…' : 'Draft settings auto-save locally in your browser.'}
            </span>
            <Dialog.Close asChild>
              <button type="button" className="px-3 py-1 rounded-lg border border-paper-border font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 cursor-pointer">
                Done
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
