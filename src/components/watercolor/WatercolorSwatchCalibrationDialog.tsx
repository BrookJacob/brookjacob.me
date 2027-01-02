/**
 * WatercolorSwatchCalibrationDialog Component
 *
 * Modal workflow for calibrating a user's real watercolor tubes/pans on their own
 * 300gsm paper:
 *   1. Download printable US Letter / A4 fiducial PDF (Masstone / Tea / Lifted boxes).
 *   2. Upload a scan/photo (or run a Synthetic Test Scan in-browser).
 *   3. Review extracted Masstone, Tea undertone & measured staining, save to IndexedDB, and activate.
 */
import { useCallback, useMemo, useRef, useState, type ChangeEvent, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { WatercolorPigmentDef } from '../../lib/watercolorCatalog';
import {
  buildWatercolorCalibrationLayout,
  buildWatercolorCalibrationPdf,
  generateSyntheticWatercolorScan,
  ingestWatercolorSwatchScan,
  type WatercolorCalibrationProfile,
  type WatercolorScanIngestionResult,
} from '../../lib/watercolorCalibration';
import {
  IconClose,
  IconExport,
  IconUpload,
  STUDIO_SELECT_CLS,
  bytesToBlob,
  downloadBlob,
} from '../studios/shared';

export interface WatercolorSwatchCalibrationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pigments: ReadonlyArray<WatercolorPigmentDef>;
  profiles: WatercolorCalibrationProfile[];
  activeProfileId: string | null;
  currentPaperHex: string;
  onSelectProfile: (id: string | null, applyPaperHex?: boolean) => void;
  onSaveProfile: (
    profile: WatercolorCalibrationProfile,
    activate: boolean,
    applyPaperHex: boolean
  ) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onNotify: (msg: string, variant?: 'info' | 'error') => void;
}

export const WatercolorSwatchCalibrationDialog: FC<WatercolorSwatchCalibrationDialogProps> = ({
  open,
  onOpenChange,
  pigments,
  profiles,
  activeProfileId,
  currentPaperHex,
  onSelectProfile,
  onSaveProfile,
  onDeleteProfile,
  onNotify,
}) => {
  const [paperSize, setPaperSize] = useState<'letter' | 'a4'>('letter');
  const [profileName, setProfileName] = useState('My 300gsm Tube Swatches');
  const [paperName, setPaperName] = useState('Arches 300gsm Cold Press');
  const [applyPaperTone, setApplyPaperTone] = useState(true);
  const [scanResult, setScanResult] = useState<WatercolorScanIngestionResult | null>(null);
  const [isScanning, setIsScanning] = useState(false);

  const scanInputRef = useRef<HTMLInputElement>(null);

  const layout = useMemo(
    () =>
      buildWatercolorCalibrationLayout({
        paperSize,
        pigments,
        paperHex: currentPaperHex,
      }),
    [paperSize, pigments, currentPaperHex]
  );

  const handleDownloadPdf = useCallback(
    (filledPreview: boolean) => {
      const pdfBytes = buildWatercolorCalibrationPdf(layout, { filledPreview });
      downloadBlob(
        bytesToBlob(pdfBytes, 'application/pdf'),
        `watercolor-calibration-${layout.pigments.length}-${paperSize}${filledPreview ? '-preview' : ''}.pdf`
      );
      onNotify(`Downloaded ${layout.pigments.length}-pigment calibration card PDF (${paperSize.toUpperCase()}).`);
    },
    [layout, paperSize, onNotify]
  );

  const handleSyntheticTest = useCallback(() => {
    setIsScanning(true);
    try {
      const synth = generateSyntheticWatercolorScan(layout, {
        width: 900,
        paperHex: currentPaperHex,
        distort: true,
      });
      const res = ingestWatercolorSwatchScan(synth.rgba, synth.width, synth.height, layout);
      setScanResult(res);
      if (res.ok) {
        onNotify(
          `Calibrated ${res.calibratedCount} pigments (${res.stainingMeasuredCount} lifting tests measured).`
        );
      } else {
        onNotify(res.error || 'Synthetic calibration failed.', 'error');
      }
    } finally {
      setIsScanning(false);
    }
  }, [layout, currentPaperHex, onNotify]);

  const handleUploadScan = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setIsScanning(true);
      try {
        const bitmap = await createImageBitmap(file);
        const maxDim = 1600;
        const scale = Math.max(bitmap.width, bitmap.height) > maxDim ? maxDim / Math.max(bitmap.width, bitmap.height) : 1;
        const w = Math.max(1, Math.round(bitmap.width * scale));
        const h = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas unavailable.');
        ctx.drawImage(bitmap, 0, 0, w, h);
        bitmap.close();
        const imgData = ctx.getImageData(0, 0, w, h);
        const res = ingestWatercolorSwatchScan(imgData.data, w, h, layout);
        setScanResult(res);
        if (res.ok) {
          onNotify(
            `Calibrated ${res.calibratedCount} pigments (${res.stainingMeasuredCount} staining tests) from scan.`
          );
        } else {
          onNotify(res.error || 'Could not calibrate scan.', 'error');
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Scan upload failed.', 'error');
      } finally {
        setIsScanning(false);
      }
    },
    [layout, onNotify]
  );

  const handleSave = async () => {
    if (!scanResult?.ok) return;
    const profile: WatercolorCalibrationProfile = {
      id: `wc-cal-${Date.now().toString(36)}`,
      name: profileName.trim() || 'Watercolor Swatch Profile',
      paperName: paperName.trim() || '300gsm Cotton',
      paperHex: scanResult.sampledPaperHex,
      createdAt: new Date().toISOString(),
      entries: scanResult.entries,
    };
    await onSaveProfile(profile, true, applyPaperTone);
    setScanResult(null);
    onOpenChange(false);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-xs" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[100] w-[min(46rem,calc(100vw-1.5rem))] max-h-[86dvh] -translate-x-1/2 -translate-y-1/2 flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden focus:outline-none">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-paper-border dark:border-carbon-border shrink-0">
            <div>
              <Dialog.Title className="font-serif text-lg font-bold m-0 leading-tight">
                Watercolor Swatch &amp; Staining Calibration
              </Dialog.Title>
              <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 mb-0">
                Measure your real tubes&apos; Masstone (M), Tea wash (T), and Lifted staining (L) on your actual paper.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close calibration dialog"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-paper-muted hover:text-paper-text hover:bg-paper-border/30 cursor-pointer shrink-0"
            >
              <IconClose className="w-4 h-4" />
            </Dialog.Close>
          </div>

          <div className="p-5 overflow-y-auto flex-1 min-h-0 space-y-4 text-xs">
            {/* Saved Profiles */}
            {profiles.length > 0 && (
              <div className="space-y-1.5">
                <span className="font-semibold block">Saved Profiles (Local IndexedDB)</span>
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => onSelectProfile(null)}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-left cursor-pointer ${
                      activeProfileId === null
                        ? 'border-blue-500/50 bg-blue-500/10'
                        : 'border-paper-border dark:border-carbon-border'
                    }`}
                  >
                    <span className="font-semibold">Default Catalog Pigments</span>
                    {activeProfileId === null && <span className="font-mono text-[10px]">Active</span>}
                  </button>
                  {profiles.map((prof) => {
                    const isActive = prof.id === activeProfileId;
                    return (
                      <div
                        key={prof.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border ${
                          isActive
                            ? 'border-blue-500/50 bg-blue-500/10'
                            : 'border-paper-border dark:border-carbon-border'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectProfile(prof.id, applyPaperTone)}
                          className="flex-1 text-left cursor-pointer"
                        >
                          <div className="font-semibold">{prof.name}</div>
                          <div className="text-[10px] text-paper-muted">
                            {prof.paperName} · {Object.keys(prof.entries).length} pigments · Paper {prof.paperHex}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteProfile(prof.id)}
                          className="text-[10px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Step 1: Print PDF Card */}
            <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 space-y-2.5">
              <div className="font-semibold">Step 1 · Print Swatch Card ({layout.pigments.length} Pigments)</div>
              <p className="text-[11px] text-paper-muted m-0">
                Paint <strong>M</strong> (Butter masstone), <strong>T</strong> (diluted Tea wash), and <strong>L</strong> (paint, let dry 1 min, then wet &amp; blot with a clean thirsty brush to measure staining).
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Calibration sheet paper size"
                  value={paperSize}
                  onChange={(e) => setPaperSize(e.target.value as 'letter' | 'a4')}
                  className={`${STUDIO_SELECT_CLS} w-32`}
                >
                  <option value="letter">US Letter</option>
                  <option value="a4">A4</option>
                </select>
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg font-semibold cursor-pointer"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  <span>Blank Card PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/25 font-semibold cursor-pointer"
                >
                  <span>Filled Preview PDF</span>
                </button>
              </div>
            </div>

            {/* Step 2: Upload Scan or Run Synthetic Test */}
            <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 space-y-2.5">
              <div className="font-semibold">Step 2 · Scan or Photograph Swatched Card</div>
              <input
                ref={scanInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadScan(e)}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => scanInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold cursor-pointer disabled:opacity-40"
                >
                  <IconUpload className="w-3.5 h-3.5" />
                  <span>{isScanning ? 'Scanning…' : 'Upload Scan / Photo'}</span>
                </button>
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={handleSyntheticTest}
                  className="px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/25 font-semibold cursor-pointer disabled:opacity-40"
                >
                  Run Synthetic Test Scan
                </button>
              </div>
            </div>

            {/* Step 3: Review & Save */}
            {scanResult && (
              <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border space-y-3">
                {!scanResult.ok ? (
                  <p className="text-rose-600 dark:text-rose-400 font-semibold m-0">
                    {scanResult.error}
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        Extracted {scanResult.calibratedCount} pigments ({scanResult.stainingMeasuredCount} staining tests) · Paper {scanResult.sampledPaperHex}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 max-h-44 overflow-y-auto">
                      {Object.values(scanResult.entries).map((entry) => {
                        const pig = layout.pigments.find((p) => p.id === entry.id);
                        return (
                          <div
                            key={entry.id}
                            className="p-1.5 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 text-[10px]"
                          >
                            <div className="flex gap-1 mb-1">
                              <span
                                className="flex-1 h-5 rounded border border-black/15"
                                style={{ backgroundColor: entry.masstoneHex }}
                                title={`Masstone ${entry.masstoneHex}`}
                              />
                              <span
                                className="flex-1 h-5 rounded border border-black/15"
                                style={{ backgroundColor: entry.undertoneHex }}
                                title={`Tea ${entry.undertoneHex}`}
                              />
                            </div>
                            <div className="font-mono font-semibold truncate">
                              {pig?.pigmentCode ?? entry.id}
                            </div>
                            {typeof entry.measuredStaining === 'number' && (
                              <div className="text-paper-muted">
                                Stain {Math.round(entry.measuredStaining * 100)}%
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        aria-label="Calibration profile name"
                        value={profileName}
                        onChange={(e) => setProfileName(e.target.value)}
                        placeholder="Profile Name"
                        className="px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
                      />
                      <input
                        type="text"
                        aria-label="Paper name"
                        value={paperName}
                        onChange={(e) => setPaperName(e.target.value)}
                        placeholder="Paper Stock Name"
                        className="px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
                      />
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={applyPaperTone}
                        onChange={(e) => setApplyPaperTone(e.target.checked)}
                        className="accent-paper-accent dark:accent-carbon-accent"
                      />
                      <span>Also update canvas paper tone to sampled {scanResult.sampledPaperHex}</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => void handleSave()}
                      className="w-full py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold cursor-pointer"
                    >
                      Save Profile to IndexedDB &amp; Activate
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="px-5 py-3 border-t border-paper-border dark:border-carbon-border flex items-center justify-end shrink-0">
            <Dialog.Close asChild>
              <button
                type="button"
                className="px-3 py-1 rounded-lg border border-paper-border text-xs font-semibold hover:bg-paper-border/25 cursor-pointer"
              >
                Close
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
