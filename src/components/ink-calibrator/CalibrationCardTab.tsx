import { useMemo, useState, type FC } from 'react';
import {
  CARD_PAPER_SIZES,
  buildCalibrationCardLayout,
  buildCalibrationCardPdf,
  buildCalibrationCardSvg,
  generateSyntheticCardScan,
  renderCalibrationCardToRgba,
  type CalibrationCardLayout,
  type CardPaperSizeId,
} from '../../lib/calibrationCard';
import type { InkRecord } from '../../lib/inkLibrary';
import { injectPngDpi } from '../../lib/pngExport';
import { rgbaToPngBlob } from '../../lib/imageLoader';
import { downloadBlob, GooglePhotosExportButton, IconExport, SliderField } from '../studios/shared';

export interface CalibrationCardTabProps {
  pigmentInks: InkRecord[];
  extenderInk?: InkRecord;
  paperHex: string;
  onPaperHexChange: (hex: string) => void;
  layout: CalibrationCardLayout;
  selectedInkIds: string[];
  onSelectedInkIdsChange: (ids: string[]) => void;
  paperSize: CardPaperSizeId;
  onPaperSizeChange: (size: CardPaperSizeId) => void;
  tintSteps: number;
  onTintStepsChange: (n: number) => void;
  patchSizeMm: number;
  onPatchSizeMmChange: (n: number) => void;
  gapMm: number;
  onGapMmChange: (n: number) => void;
  includeGrayRef: boolean;
  onIncludeGrayRefChange: (v: boolean) => void;
  mirrored: boolean;
  onMirroredChange: (v: boolean) => void;
  carveFriendly: boolean;
  onCarveFriendlyChange: (v: boolean) => void;
  onSendSyntheticScan: (rgba: Uint8ClampedArray, width: number, height: number, label: string) => void;
  onNotify: (msg: string, variant?: 'info' | 'error') => void;
}

export const CalibrationCardTab: FC<CalibrationCardTabProps> = ({
  pigmentInks,
  extenderInk,
  paperHex,
  onPaperHexChange,
  layout,
  selectedInkIds,
  onSelectedInkIdsChange,
  paperSize,
  onPaperSizeChange,
  tintSteps,
  onTintStepsChange,
  patchSizeMm,
  onPatchSizeMmChange,
  gapMm,
  onGapMmChange,
  includeGrayRef,
  onIncludeGrayRefChange,
  mirrored,
  onMirroredChange,
  carveFriendly,
  onCarveFriendlyChange,
  onSendSyntheticScan,
  onNotify,
}) => {
  const [filledPreview, setFilledPreview] = useState(true);
  const [synRotDeg, setSynRotDeg] = useState(2.2);
  const [synGradient, setSynGradient] = useState(0.14);
  const [synWarmCast, setSynWarmCast] = useState(true);
  const [exportingPng, setExportingPng] = useState(false);

  const svgMarkup = useMemo(
    () => buildCalibrationCardSvg(layout, { filledPreview }),
    [layout, filledPreview]
  );

  const toggleInk = (id: string) => {
    if (selectedInkIds.includes(id)) {
      if (selectedInkIds.length <= 1) return;
      onSelectedInkIdsChange(selectedInkIds.filter((x) => x !== id));
    } else if (selectedInkIds.length < 6) {
      onSelectedInkIdsChange([...selectedInkIds, id]);
    } else {
      onNotify('Up to 6 inks per calibration card keeps patches large enough for brayer printing.', 'info');
    }
  };

  const handleDownloadSvg = () => {
    const outSvg = buildCalibrationCardSvg(layout, { filledPreview: false });
    downloadBlob(new Blob([outSvg], { type: 'image/svg+xml;charset=utf-8' }), `calibration-card-${layout.layoutSignature}.svg`);
    onNotify('Downloaded outline vector calibration card (.svg).');
  };

  const handleDownloadPdf = () => {
    const bytes = buildCalibrationCardPdf(layout, { filledPreview: false });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    downloadBlob(new Blob([copy], { type: 'application/pdf' }), `calibration-card-${layout.layoutSignature}.pdf`);
    onNotify(`Downloaded physical-scale PDF (${layout.widthMm}×${layout.heightMm} mm). Print at 100% scale.`);
  };

  const buildCalibrationCardPngPayload = async () => {
    const rendered = renderCalibrationCardToRgba(layout, 200, { filledPreview: false });
    const blob = await rgbaToPngBlob(rendered.rgba, rendered.width, rendered.height);
    const tagged = injectPngDpi(new Uint8Array(await blob.arrayBuffer()), 200);
    const copy = new Uint8Array(tagged.byteLength);
    copy.set(tagged);
    return {
      blob: new Blob([copy], { type: 'image/png' }),
      fileName: `calibration-card-${layout.layoutSignature}-200dpi.png`,
      description: `Ink Calibrator Studio · Calibration Card ${layout.layoutSignature} (${layout.widthMm}×${layout.heightMm} mm · 200 DPI)`,
    };
  };

  const handleDownloadPng = async () => {
    setExportingPng(true);
    try {
      const payload = await buildCalibrationCardPngPayload();
      downloadBlob(payload.blob, payload.fileName);
      onNotify('Downloaded 200 DPI PNG calibration card.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PNG export failed.', 'error');
    } finally {
      setExportingPng(false);
    }
  };

  const handleSynthetic = () => {
    const syn = generateSyntheticCardScan(layout, {
      dpi: 95,
      rotationDeg: synRotDeg,
      lightingGradient: synGradient,
      whiteBalanceGain: synWarmCast ? [1.0, 0.95, 0.87] : [1, 1, 1],
      noiseAmplitude: 2.0,
    });
    onSendSyntheticScan(
      syn.rgba,
      syn.width,
      syn.height,
      `synthetic-${layout.layoutSignature}.png`
    );
  };

  const carveLayoutNote = layout.autoScaled
    ? `Auto-scaled patch size to ${layout.effectivePatchMm} mm to fit paper.`
    : `Patch size: ${layout.effectivePatchMm} mm (${layout.patches.length} total patches).`;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* Controls */}
      <div className="xl:col-span-5 space-y-4">
        <section className="p-4 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg space-y-3">
          <h3 className="font-serif text-base font-bold m-0">Card Layout</h3>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-xs space-y-1">
              <span className="font-semibold">Paper Size</span>
              <select
                value={paperSize}
                onChange={(e) => onPaperSizeChange(e.target.value as CardPaperSizeId)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs"
              >
                {Object.values(CARD_PAPER_SIZES).filter((s) => s.id !== 'custom').map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs space-y-1">
              <span className="font-semibold">Paper Color</span>
              <div className="flex items-center gap-2">
                <input type="color" value={paperHex} onChange={(e) => onPaperHexChange(e.target.value)} className="w-8 h-8 rounded border border-paper-border cursor-pointer" />
                <input value={paperHex} onChange={(e) => onPaperHexChange(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-mono" />
              </div>
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-semibold block">Inks on Card ({selectedInkIds.length}/6)</span>
            <div className="flex flex-wrap gap-1.5">
              {pigmentInks.map((ink) => {
                const active = selectedInkIds.includes(ink.id);
                return (
                  <button
                    key={ink.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleInk(ink.id)}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-xs cursor-pointer transition-colors ${
                      active
                        ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/10 font-semibold'
                        : 'border-paper-border dark:border-carbon-border opacity-65 hover:opacity-100'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-xs border border-black/20" style={{ backgroundColor: ink.nominalHex }} />
                    <span>{ink.name}</span>
                  </button>
                );
              })}
            </div>
            {extenderInk && (
              <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
                Extender base for tint steps: <strong>{extenderInk.name}</strong>
              </p>
            )}
          </div>

          <SliderField label="Tint Steps per Ink" value={tintSteps} min={0} max={4} onChange={onTintStepsChange} valueDisplay={`${tintSteps}`} />
          {(() => {
            const minPatch = carveFriendly ? 18 : 12;
            const fitCeiling = Math.min(36, Math.floor(layout.maxFitPatchMm));
            const patchFitLocked = fitCeiling <= minPatch;
            const effectiveMax = Math.max(minPatch, fitCeiling);
            const displayVal = patchFitLocked
              ? layout.effectivePatchMm
              : Math.min(effectiveMax, Math.max(minPatch, patchSizeMm));
            return (
              <SliderField
                label="Patch Size (mm)"
                value={displayVal}
                min={minPatch}
                max={effectiveMax}
                disabled={patchFitLocked}
                onChange={onPatchSizeMmChange}
                valueDisplay={`${layout.effectivePatchMm} mm`}
                hint={
                  patchFitLocked
                    ? `Auto-fitted to ${layout.effectivePatchMm} mm to fit all patches on this sheet.`
                    : layout.autoScaled
                      ? `Capped at ${effectiveMax} mm for current paper & ink count.`
                      : undefined
                }
              />
            );
          })()}
          <SliderField
            label="Gap (mm)"
            value={carveFriendly ? Math.max(5, gapMm) : gapMm}
            min={carveFriendly ? 5 : 2}
            max={10}
            onChange={onGapMmChange}
            valueDisplay={`${carveFriendly ? Math.max(5, gapMm) : gapMm} mm`}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={includeGrayRef} onChange={(e) => onIncludeGrayRefChange(e.target.checked)} />
              <span>Neutral gray slot</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={mirrored} onChange={(e) => onMirroredChange(e.target.checked)} />
              <span>Mirrored (block transfer)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
              <input type="checkbox" checked={carveFriendly} onChange={(e) => onCarveFriendlyChange(e.target.checked)} />
              <span>Carve-friendly layout (large patches, minimal labels)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
              <input type="checkbox" checked={filledPreview} onChange={(e) => setFilledPreview(e.target.checked)} />
              <span>Show predicted ink colors in preview</span>
            </label>
          </div>

          <p className="text-[11px] font-mono text-paper-muted dark:text-carbon-muted m-0">
            {layout.layoutSignature} · {carveLayoutNote}
          </p>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
            >
              <IconExport className="w-3.5 h-3.5" /> PDF
            </button>
            <button
              type="button"
              onClick={handleDownloadSvg}
              className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold hover:bg-paper-border/20 cursor-pointer"
            >
              <IconExport className="w-3.5 h-3.5" /> SVG
            </button>
            <button
              type="button"
              disabled={exportingPng}
              onClick={() => void handleDownloadPng()}
              className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold hover:bg-paper-border/20 disabled:opacity-50 cursor-pointer"
            >
              <IconExport className="w-3.5 h-3.5" /> PNG
            </button>
          </div>
          <GooglePhotosExportButton
            disabled={exportingPng}
            label="Save Card PNG to Google Photos"
            getExportPayload={buildCalibrationCardPngPayload}
            onSuccess={(res) => onNotify(`Saved ${res.fileName} to Google Photos (${res.albumTitle}).`)}
            onError={(msg) => onNotify(msg, 'error')}
          />
        </section>

        {/* Zero-print synthetic scan testing */}
        <section className="p-4 rounded-xl border border-blue-500/35 bg-blue-500/5 space-y-2.5">
          <div>
            <h3 className="font-serif text-sm font-bold m-0 text-paper-text dark:text-carbon-text">
              Test Without Printing (Synthetic Scan)
            </h3>
            <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
              Applied when you click Generate Synthetic Scan below.
            </p>
          </div>
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
            Renders this card with Kubelka-Munk physics plus rotation, uneven lighting, warm lamp cast, and sensor noise, then sends it straight to Scan &amp; Fit.
          </p>
          <SliderField label="Rotation (°)" value={synRotDeg} min={-6} max={6} step={0.2} onChange={setSynRotDeg} valueDisplay={`${synRotDeg.toFixed(1)}°`} />
          <SliderField label="Lighting Gradient" value={Math.round(synGradient * 100)} min={0} max={40} onChange={(v) => setSynGradient(v / 100)} valueDisplay={`${Math.round(synGradient * 100)}%`} />
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={synWarmCast} onChange={(e) => setSynWarmCast(e.target.checked)} />
            <span>Add warm tungsten white-balance cast</span>
          </label>
          <button
            type="button"
            onClick={handleSynthetic}
            className="w-full min-h-[36px] rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
          >
            Generate Synthetic Scan &amp; Open Scan &amp; Fit →
          </button>
        </section>
      </div>

      {/* Live vector preview */}
      <div className="xl:col-span-7 flex flex-col">
        <div className="flex-1 min-h-[420px] rounded-xl border border-paper-border dark:border-carbon-border bg-black/5 dark:bg-white/5 p-4 flex items-center justify-center overflow-auto">
          <div
            className="max-w-[520px] w-full shadow-lg bg-white rounded-sm overflow-hidden [&>svg]:w-full [&>svg]:h-auto [&>svg]:block"
            aria-label={`Calibration card preview: ${layout.patches.length} patches`}
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        </div>
      </div>
    </div>
  );
};

// Re-export helper convenience if needed
export { buildCalibrationCardLayout };
