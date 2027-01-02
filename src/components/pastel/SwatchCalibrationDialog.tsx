/**
 * SwatchCalibrationDialog Component
 *
 * Modal workflow for calibrating Caran d'Ache Neocolor II Dry & Wet swatches on
 * the user's actual paper:
 *   1. Print / download physical-mm fiducial PDF sheet (10, 15, or 30 sticks).
 *   2. Upload a flatbed scan or evenly lit photo (or run a Synthetic Test Scan).
 *   3. Review extracted Dry & Wet swatches, save to IndexedDB, and activate.
 */
import { useCallback, useMemo, useRef, useState, type ChangeEvent, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { hexToRgb, rgbToLab } from '../../lib/colorMath';
import { NEOCOLOR_II_BY_CODE, type NeocolorSetSize } from '../../lib/neocolorCatalog';
import {
  buildNeocolorCalibrationLayout,
  buildNeocolorCalibrationPdf,
  generateSyntheticNeocolorScan,
  ingestNeocolorSwatchScan,
  mergeNeocolorCalibrationEntries,
  type NeocolorCalibrationCardMode,
  type NeocolorCalibrationLayout,
  type NeocolorCalibrationProfile,
  type NeocolorScanIngestionResult,
} from '../../lib/pastelCalibration';
import { parseCalibrationProfileJson } from '../../lib/pastelCalibrationDb';
import type { CalibratedStickSwatch } from '../../lib/pastelTypesAndComposite';
import { bytesToBlob, downloadBlob } from '../studios/shared/downloadUtils';
import { STUDIO_SELECT_CLS } from '../studios/shared/studioClasses';

export interface SwatchCalibrationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profiles: NeocolorCalibrationProfile[];
  activeProfileId: string | null;
  currentPaperHex: string;
  onSelectProfile: (id: string | null, applyPaperHex?: boolean) => void;
  onSaveProfile: (profile: NeocolorCalibrationProfile, activate: boolean, applyPaperHex: boolean) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
  /** Optional worker-offloaded scan ingestion (falls back to main thread if omitted). */
  onIngestScan?: (
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    layout: NeocolorCalibrationLayout
  ) => Promise<NeocolorScanIngestionResult>;
  /** Optional worker-offloaded synthetic scan generation + ingestion. */
  onRunSyntheticScan?: (
    layout: NeocolorCalibrationLayout,
    paperHex: string
  ) => Promise<NeocolorScanIngestionResult>;
}

export const SwatchCalibrationDialog: FC<SwatchCalibrationDialogProps> = ({
  open,
  onOpenChange,
  profiles,
  activeProfileId,
  currentPaperHex,
  onSelectProfile,
  onSaveProfile,
  onDeleteProfile,
  onNotify,
  onIngestScan,
  onRunSyntheticScan,
}) => {
  const [paperSize, setPaperSize] = useState<'letter' | 'a4'>('letter');
  const [setSize, setSetSize] = useState<NeocolorSetSize>(30);
  const [cardMode, setCardMode] = useState<NeocolorCalibrationCardMode>('compact');
  const [pageIndex, setPageIndex] = useState<number>(0);
  const [profileName, setProfileName] = useState('My Neocolor II Swatches');
  const [paperName, setPaperName] = useState('300gsm Cold-Press Rag');
  const [applyPaperTone, setApplyPaperTone] = useState(true);
  const [scanResult, setScanResult] = useState<NeocolorScanIngestionResult | null>(null);
  const [draftEntries, setDraftEntries] = useState<Record<string, CalibratedStickSwatch>>({});
  const [sampledPaperHex, setSampledPaperHex] = useState<string>(currentPaperHex);
  const [isScanning, setIsScanning] = useState(false);

  const scanInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const layout = useMemo(
    () =>
      buildNeocolorCalibrationLayout({
        paperSize,
        setSize,
        paperHex: currentPaperHex,
        cardMode,
        pageIndex,
      }),
    [paperSize, setSize, currentPaperHex, cardMode, pageIndex]
  );

  const handleDownloadPdf = useCallback(
    (filledPreview: boolean) => {
      const pdfBytes = buildNeocolorCalibrationPdf(layout, {
        filledPreview,
        includeAllPages: true,
      });
      const modeTag = cardMode === 'full-physics' ? 'full-physics' : 'swatch-card';
      downloadBlob(
        bytesToBlob(pdfBytes, 'application/pdf'),
        `neocolor-ii-${setSize}-${modeTag}-${paperSize}${filledPreview ? '-preview' : ''}.pdf`
      );
      onNotify(
        cardMode === 'full-physics'
          ? `Downloaded ${setSize}-stick Full Physics PDF (${layout.pageCount} page${layout.pageCount === 1 ? '' : 's'}, 3 pressures + over-black).`
          : `Downloaded ${setSize}-stick Dry & Wet calibration PDF (${paperSize.toUpperCase()}).`
      );
    },
    [layout, setSize, paperSize, cardMode, onNotify]
  );

  const applyIngestionResult = useCallback(
    (res: NeocolorScanIngestionResult) => {
      setScanResult(res);
      if (res.ok) {
        setDraftEntries((prev) =>
          cardMode === 'full-physics'
            ? mergeNeocolorCalibrationEntries(prev, res.entries)
            : res.entries
        );
        setSampledPaperHex(res.sampledPaperHex);
        onNotify(
          cardMode === 'full-physics'
            ? `Merged page ${pageIndex + 1}/${layout.pageCount}: ${res.swatchedCount} sticks calibrated with opacity & solubility (paper ${res.sampledPaperHex.toUpperCase()}).`
            : `Calibrated ${res.swatchedCount} dry & ${res.wetSwatchedCount} wet swatches (paper ${res.sampledPaperHex.toUpperCase()}).`
        );
      } else {
        onNotify(res.error || 'Could not calibrate scan.', 'error');
      }
    },
    [cardMode, pageIndex, layout.pageCount, onNotify]
  );

  const handleSyntheticTest = useCallback(async () => {
    setIsScanning(true);
    try {
      const res = onRunSyntheticScan
        ? await onRunSyntheticScan(layout, currentPaperHex)
        : (() => {
            const synth = generateSyntheticNeocolorScan(layout, {
              width: 900,
              paperHex: currentPaperHex,
              distort: true,
            });
            return ingestNeocolorSwatchScan(synth.rgba, synth.width, synth.height, layout, {
              includeWarpedPreview: false,
            });
          })();
      applyIngestionResult(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Synthetic calibration test failed.',
        'error'
      );
    } finally {
      setIsScanning(false);
    }
  }, [layout, currentPaperHex, onRunSyntheticScan, applyIngestionResult, onNotify]);

  const handleScanFileChange = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setIsScanning(true);
      try {
        const bmp = await createImageBitmap(file);
        const maxDim = 1600;
        const scale = Math.max(bmp.width, bmp.height) > maxDim ? maxDim / Math.max(bmp.width, bmp.height) : 1;
        const w = Math.max(120, Math.round(bmp.width * scale));
        const h = Math.max(120, Math.round(bmp.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D context unavailable.');
        ctx.drawImage(bmp, 0, 0, w, h);
        bmp.close();
        // Zero-copy: imgData.data owns a fresh unshared ArrayBuffer transferred directly to worker
        const imgData = ctx.getImageData(0, 0, w, h);
        const res = onIngestScan
          ? await onIngestScan(imgData.data, w, h, layout)
          : ingestNeocolorSwatchScan(imgData.data, w, h, layout, {
              includeWarpedPreview: false,
            });
        applyIngestionResult(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to decode calibration scan image.', 'error');
      } finally {
        setIsScanning(false);
      }
    },
    [layout, onIngestScan, applyIngestionResult, onNotify]
  );

  const handleManualEntryColor = useCallback(
    (code: string, variant: 'dry' | 'wet', hex: string) => {
      const { r, g, b } = hexToRgb(hex);
      const lab = rgbToLab(r, g, b);
      setDraftEntries((prev) => {
        const cur = prev[code];
        const def = NEOCOLOR_II_BY_CODE.get(code);
        const baseDryRgb = cur?.dryRgb ?? (def ? [def.r, def.g, def.b] : [r, g, b]);
        const baseDryHex = cur?.dryHex ?? (def ? def.hex : hex);
        const baseDryLab = cur?.dryLab ?? (def ? def.lab : lab);
        if (variant === 'dry') {
          return {
            ...prev,
            [code]: {
              ...cur,
              code,
              dryHex: hex,
              dryRgb: [r, g, b],
              dryLab: lab,
            },
          };
        }
        return {
          ...prev,
          [code]: {
            ...cur,
            code,
            dryHex: baseDryHex,
            dryRgb: baseDryRgb,
            dryLab: baseDryLab,
            wetHex: hex,
            wetRgb: [r, g, b],
            wetLab: lab,
          },
        };
      });
    },
    []
  );

  const handleSave = useCallback(async () => {
    const count = Object.keys(draftEntries).length;
    if (count === 0) {
      onNotify('Scan a swatch sheet or run the synthetic test first.', 'error');
      return;
    }
    const profile: NeocolorCalibrationProfile = {
      id: `nc2-cal-${Date.now().toString(36)}`,
      name: profileName.trim() || `Neocolor II (${setSize}) Calibration`,
      paperName: paperName.trim() || 'Custom Paper',
      paperHex: sampledPaperHex,
      createdAt: new Date().toISOString(),
      setSize,
      entries: draftEntries,
    };
    await onSaveProfile(profile, true, applyPaperTone);
    onOpenChange(false);
  }, [draftEntries, profileName, setSize, paperName, sampledPaperHex, onSaveProfile, applyPaperTone, onOpenChange, onNotify]);

  const handleImportJson = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = parseCalibrationProfileJson(text);
        if (!parsed) throw new Error('Invalid Neocolor II calibration JSON file.');
        await onSaveProfile(parsed, true, false);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Could not import calibration JSON.', 'error');
      }
    },
    [onSaveProfile, onNotify]
  );

  const draftList = useMemo(() => Object.values(draftEntries), [draftEntries]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[94vw] max-w-2xl max-h-[88vh] -translate-x-1/2 -translate-y-1/2 flex flex-col rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden">
          <div className="flex items-start justify-between gap-3 px-5 py-3.5 border-b border-paper-border dark:border-carbon-border">
            <div>
              <Dialog.Title className="text-sm font-bold">
                Neocolor II Dry &amp; Wet Swatch Calibration
              </Dialog.Title>
              <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5">
                Print the fiducial swatch card, rub dry &amp; wet swatches on your actual paper, then scan to calibrate CIELAB matching and wash colors.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close calibration dialog"
                className="px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border text-xs hover:bg-paper-border/20 cursor-pointer"
              >
                ✕
              </button>
            </Dialog.Close>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5 text-xs">
            {/* Step 1: Printable Swatch Sheet */}
            <section className="space-y-2.5 p-3.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/10">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-xs">1. Print Swatch Sheet (Dry + Wet)</h3>
                <span className="font-mono text-[10px] text-paper-muted dark:text-carbon-muted">
                  {layout.cardLayout.layoutSignature}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-paper-muted dark:text-carbon-muted">Card Layout</span>
                  <select
                    value={cardMode}
                    onChange={(e) => {
                      setCardMode(e.target.value as NeocolorCalibrationCardMode);
                      setPageIndex(0);
                    }}
                    className={STUDIO_SELECT_CLS}
                  >
                    <option value="compact">Compact (Dry + Wet · 1 pg)</option>
                    <option value="full-physics">Full Physics (3 Pressures + Black)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-paper-muted dark:text-carbon-muted">Tin Size</span>
                  <select
                    value={setSize}
                    onChange={(e) => {
                      setSetSize(Number(e.target.value) as NeocolorSetSize);
                      setPageIndex(0);
                    }}
                    className={STUDIO_SELECT_CLS}
                  >
                    <option value={30}>Box of 30 (7500.330)</option>
                    <option value={15}>Box of 15 (7500.315)</option>
                    <option value={10}>Box of 10 (7500.310)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-paper-muted dark:text-carbon-muted">Sheet Size</span>
                  <select
                    value={paperSize}
                    onChange={(e) => setPaperSize(e.target.value as 'letter' | 'a4')}
                    className={STUDIO_SELECT_CLS}
                  >
                    <option value="letter">US Letter (8.5 × 11 in)</option>
                    <option value="a4">ISO A4 (210 × 297 mm)</option>
                  </select>
                </label>
              </div>
              {cardMode === 'full-physics' && (
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
                  Full Physics prints <strong>{layout.pageCount} page{layout.pageCount === 1 ? '' : 's'}</strong> (10 sticks/page): Light, Medium &amp; Heavy dry + wetted swatches plus an Over-Black cell to measure real pigment opacity, solubility, and staining.
                </p>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(false)}
                  className="px-3 py-1.5 rounded-md bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold hover:opacity-90 cursor-pointer"
                >
                  Download Blank Swatch PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(true)}
                  className="px-3 py-1.5 rounded-md border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 cursor-pointer"
                >
                  Download Reference Guide PDF
                </button>
              </div>
            </section>

            {/* Step 2: Upload Scan or Run Synthetic Test */}
            <section className="space-y-2.5 p-3.5 rounded-lg border border-paper-border dark:border-carbon-border">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-xs">2. Scan or Photograph Swatched Sheet</h3>
                {scanResult?.ok && (
                  <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                    ✓ {scanResult.swatchedCount} dry · {scanResult.wetSwatchedCount} wet sampled
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {cardMode === 'full-physics' && layout.pageCount > 1 && (
                  <select
                    aria-label="Calibration scan page"
                    value={pageIndex}
                    onChange={(e) => setPageIndex(Number(e.target.value))}
                    className="px-2 py-1.5 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-mono"
                  >
                    {Array.from({ length: layout.pageCount }, (_, idx) => (
                      <option key={idx} value={idx}>
                        Page {idx + 1} of {layout.pageCount}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => scanInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-md bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {isScanning ? 'Aligning & Sampling…' : 'Upload Scan / Photo'}
                </button>
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => void handleSyntheticTest()}
                  className="px-3 py-1.5 rounded-md border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 cursor-pointer"
                >
                  Run Synthetic Test Scan
                </button>
                <button
                  type="button"
                  onClick={() => jsonInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-md border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 cursor-pointer"
                >
                  Import JSON Profile
                </button>
              </div>

              {scanResult && !scanResult.ok && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 m-0">
                  {scanResult.error}
                </p>
              )}

              {scanResult?.ok && scanResult.warnings.length > 0 && (
                <div className="text-[11px] text-amber-700 dark:text-amber-300 space-y-0.5">
                  {scanResult.warnings.map((w, idx) => (
                    <p key={idx} className="m-0">⚠ {w}</p>
                  ))}
                </div>
              )}

              {draftList.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-paper-border/60 dark:border-carbon-border/60">
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[11px] text-paper-muted dark:text-carbon-muted">Profile Name</span>
                      <input
                        type="text"
                        value={profileName}
                        onChange={(e) => setProfileName(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-paper-muted dark:text-carbon-muted">Paper Stock</span>
                      <input
                        type="text"
                        value={paperName}
                        onChange={(e) => setPaperName(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs"
                      />
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-1.5 font-mono">
                      Sampled Bare Paper:
                      <span
                        className="inline-block w-3.5 h-3.5 rounded border border-black/20"
                        style={{ backgroundColor: sampledPaperHex }}
                      />
                      <span>{sampledPaperHex.toUpperCase()}</span>
                    </span>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={applyPaperTone}
                        onChange={(e) => setApplyPaperTone(e.target.checked)}
                        className="accent-paper-accent cursor-pointer"
                      />
                      <span>Adopt paper tone on save</span>
                    </label>
                  </div>

                  <div className="max-h-48 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 pr-1">
                    {draftList.map((entry) => {
                      const def = NEOCOLOR_II_BY_CODE.get(entry.code);
                      return (
                        <div
                          key={entry.code}
                          className="flex items-center justify-between gap-1.5 px-2 py-1 rounded border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/10 dark:bg-carbon-border/10 font-mono text-[10px]"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold" title={def?.name}>
                              {entry.code} {def?.name.slice(0, 9)}
                            </div>
                            {(entry.measuredOpacity !== undefined || entry.measuredSolubility !== undefined) && (
                              <div className="text-[9px] text-paper-muted dark:text-carbon-muted">
                                {entry.measuredOpacity !== undefined ? `Op ${Math.round(entry.measuredOpacity * 100)}%` : ''}
                                {entry.measuredOpacity !== undefined && entry.measuredSolubility !== undefined ? ' · ' : ''}
                                {entry.measuredSolubility !== undefined ? `Sol ${Math.round(entry.measuredSolubility * 100)}%` : ''}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <input
                              type="color"
                              aria-label={`${entry.code} dry swatch`}
                              title={`Dry: ${entry.dryHex}`}
                              value={entry.dryHex}
                              onChange={(e) => handleManualEntryColor(entry.code, 'dry', e.target.value)}
                              className="w-5 h-5 cursor-pointer bg-transparent border-0"
                            />
                            <input
                              type="color"
                              aria-label={`${entry.code} wet swatch`}
                              title={`Wet: ${entry.wetHex ?? entry.dryHex}`}
                              value={entry.wetHex ?? entry.dryHex}
                              onChange={(e) => handleManualEntryColor(entry.code, 'wet', e.target.value)}
                              className="w-5 h-5 cursor-pointer bg-transparent border-0"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSave()}
                      className="px-4 py-1.5 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer"
                    >
                      Save &amp; Activate Calibration ({draftList.length} sticks)
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* Step 3: Saved Local Profiles */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-xs">Saved Calibration Profiles ({profiles.length})</h3>
                {activeProfileId && (
                  <button
                    type="button"
                    onClick={() => onSelectProfile(null)}
                    className="text-[11px] underline text-paper-muted hover:text-paper-text cursor-pointer"
                  >
                    Revert to Factory Hexes
                  </button>
                )}
              </div>
              {profiles.length === 0 ? (
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
                  No saved paper profiles yet. Scan your swatched sheet above (or run the Synthetic Test Scan) to create one.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {profiles.map((prof) => {
                    const active = prof.id === activeProfileId;
                    const count = Object.keys(prof.entries).length;
                    return (
                      <div
                        key={prof.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border ${
                          active
                            ? 'border-blue-500/60 bg-blue-500/10'
                            : 'border-paper-border dark:border-carbon-border'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate flex items-center gap-1.5">
                            <span
                              className="w-3 h-3 rounded-full border border-black/20 shrink-0"
                              style={{ backgroundColor: prof.paperHex }}
                            />
                            <span>{prof.name}</span>
                            {active && (
                              <span className="text-[10px] font-mono text-blue-600 dark:text-blue-400">
                                ACTIVE
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                            {prof.paperName} · {count} calibrated sticks (Box of {prof.setSize})
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {!active && (
                            <button
                              type="button"
                              onClick={() => onSelectProfile(prof.id, false)}
                              className="px-2 py-1 rounded border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 cursor-pointer"
                            >
                              Use
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              downloadBlob(
                                new Blob([JSON.stringify(prof, null, 2)], { type: 'application/json' }),
                                `${prof.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-calibration.json`
                              );
                            }}
                            className="px-2 py-1 rounded border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 cursor-pointer"
                          >
                            JSON
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteProfile(prof.id)}
                            className="px-2 py-1 rounded border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          <input
            ref={scanInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void handleScanFileChange(e)}
            className="hidden"
          />
          <input
            ref={jsonInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportJson(e)}
            className="hidden"
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
