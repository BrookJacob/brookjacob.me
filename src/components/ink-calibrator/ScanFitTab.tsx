import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FC,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import type { CalibrationCardLayout } from '../../lib/calibrationCard';
import { loadScanFile, drawRgbaToCanvas } from '../../lib/imageLoader';
import type { FitObservation, FitReport } from '../../lib/inkFitting';
import { generateInkId, type InkRecord } from '../../lib/inkLibrary';
import {
  applyLightingCorrectionToRgba,
  ingestWarpedCard,
  type FiducialDetectionResult,
  type LightingCorrectionModel,
  type PatchSample,
  type Point2D,
} from '../../lib/scanAlignment';
import type {
  InkStudioWorkerRequest,
  InkStudioWorkerResponse,
} from '../../workers/inkFitting.worker';
import { GooglePhotosImportButton, IconUpload, IconWarn, SliderField } from '../studios/shared';

export interface ScanSourceBuffer {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  fileName: string;
  iccNote?: string;
  isNonSrgb?: boolean;
}

export interface ScanFitTabProps {
  layout: CalibrationCardLayout;
  inks: InkRecord[];
  extenderInk?: InkRecord;
  incomingScan: ScanSourceBuffer | null;
  onSaveFittedInks: (updatedInks: InkRecord[]) => Promise<void>;
  onNotify: (msg: string, variant?: 'info' | 'error') => void;
}

export const ScanFitTab: FC<ScanFitTabProps> = ({
  layout,
  inks,
  extenderInk,
  incomingScan,
  onSaveFittedInks,
  onNotify,
}) => {
  const [scan, setScan] = useState<ScanSourceBuffer | null>(null);
  const [detection, setDetection] = useState<FiducialDetectionResult | null>(null);
  const [sharpness, setSharpness] = useState<{ variance: number; isBlurry: boolean; note?: string } | null>(null);
  const [warped, setWarped] = useState<{ rgba: Uint8ClampedArray; width: number; height: number } | null>(null);
  const [samples, setSamples] = useState<PatchSample[]>([]);
  const [lighting, setLighting] = useState<LightingCorrectionModel | null>(null);
  const [idStats, setIdStats] = useState<{ verified: number; total: number } | null>(null);

  const [whiteStrength, setWhiteStrength] = useState(1.0);
  const [grayStrength, setGrayStrength] = useState(1.0);
  const [showCorrected, setShowCorrected] = useState(true);
  const [showOverlay, setShowOverlay] = useState(true);
  const [selectedPatchNum, setSelectedPatchNum] = useState<number | null>(null);
  const [patchOffsets, setPatchOffsets] = useState<Record<number, { dx: number; dy: number }>>({});

  // Manual 4-corner fallback picking state
  const [manualMode, setManualMode] = useState(false);
  const [manualCorners, setManualCorners] = useState<Point2D[]>([]);

  // Worker status
  const [isWorking, setIsWorking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageText, setStageText] = useState('');
  const [fitReport, setFitReport] = useState<FitReport | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(1);
  const activeReqIdRef = useRef<number | null>(null);
  const rawCanvasRef = useRef<HTMLCanvasElement>(null);
  const warpedCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Initialize Ink Studio Web Worker once
  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('../../workers/inkFitting.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<InkStudioWorkerResponse>) => {
      const msg = event.data;
      if (msg.requestId !== activeReqIdRef.current) return;

      if (msg.type === 'progress') {
        setProgress(msg.progress);
        setStageText(msg.stage);
        return;
      }
      if (msg.type === 'cardDetected') {
        setIsWorking(false);
        setProgress(1);
        setStageText('');
        setDetection(msg.detection);
        setSharpness(msg.sharpness);
        if (msg.warped) setWarped(msg.warped);
        if (msg.samples) setSamples(msg.samples);
        if (msg.lighting) setLighting(msg.lighting);
        if (typeof msg.idVerifiedCount === 'number' && typeof msg.idTotalCheckable === 'number') {
          setIdStats({ verified: msg.idVerifiedCount, total: msg.idTotalCheckable });
        }
        if (!msg.detection.found) {
          setErrorMsg(
            msg.detection.warnings[0] ?? 'Could not find all 4 corner marks. Switch to Manual 4-Corner Selection.'
          );
        } else {
          setErrorMsg(null);
        }
        return;
      }
      if (msg.type === 'fitted') {
        setIsWorking(false);
        setProgress(1);
        setStageText('');
        setFitReport(msg.report);
        if (msg.report.cancelled) {
          onNotify('Fitting cancelled.');
        } else {
          onNotify(`Fit complete — overall mean ΔE ${msg.report.overallMeanDeltaE.toFixed(2)}.`);
        }
        return;
      }
      if (msg.type === 'error') {
        setIsWorking(false);
        setErrorMsg(msg.message);
      }
    };
    worker.onerror = () => {
      setIsWorking(false);
      setErrorMsg('Background worker failed while processing the scan.');
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, [onNotify]);

  // Fast main-thread re-sampling from cached warped buffer (instant, avoids re-running 1000px homography warp)
  const resampleFromWarped = useCallback(
    (
      nextOffsets: Record<number, { dx: number; dy: number }>,
      ns: number,
      ng: number
    ): boolean => {
      if (!warped) return false;
      const ingested = ingestWarpedCard(warped.rgba, warped.width, warped.height, layout, {
        patchOffsets: nextOffsets,
        whiteStrength: ns,
        grayStrength: ng,
      });
      setSamples(ingested.samples);
      setLighting(ingested.lighting);
      setIdStats({ verified: ingested.idVerifiedCount, total: ingested.idTotalCheckable });
      setFitReport(null);
      return true;
    },
    [layout, warped]
  );

  const dispatchDetect = useCallback(
    (
      src: ScanSourceBuffer,
      overrideCorners?: [Point2D, Point2D, Point2D, Point2D],
      offsets: Record<number, { dx: number; dy: number }> = patchOffsets,
      ws = whiteStrength,
      gs = grayStrength
    ) => {
      const worker = workerRef.current;
      if (!worker) return;
      const reqId = reqIdRef.current++;
      activeReqIdRef.current = reqId;
      setIsWorking(true);
      setProgress(0.05);
      setStageText('Analyzing scan…');
      setErrorMsg(null);
      setFitReport(null);

      const copy = new Uint8ClampedArray(src.rgba);
      const req: InkStudioWorkerRequest = {
        type: 'detectCard',
        requestId: reqId,
        rgba: copy,
        width: src.width,
        height: src.height,
        layout,
        manualCorners: overrideCorners,
        patchOffsets: offsets,
        whiteStrength: ws,
        grayStrength: gs,
      };
      worker.postMessage(req, [copy.buffer]);
    },
    [grayStrength, layout, patchOffsets, whiteStrength]
  );

  // Accept incoming synthetic scan from Test Card tab
  useEffect(() => {
    if (!incomingScan) return;
    setScan(incomingScan);
    setPatchOffsets({});
    setSelectedPatchNum(null);
    setManualMode(false);
    setManualCorners([]);
    dispatchDetect(incomingScan, undefined, {}, whiteStrength, grayStrength);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingScan]);

  // Draw raw scan canvas + corner markers
  useEffect(() => {
    const canvas = rawCanvasRef.current;
    if (!canvas || !scan) return;
    drawRgbaToCanvas(canvas, scan.rgba, scan.width, scan.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pts = manualMode ? manualCorners : detection?.corners ?? [];
    if (pts.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#c85a32';
      ctx.lineWidth = Math.max(2, scan.width / 300);
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      if (pts.length === 4) ctx.closePath();
      ctx.stroke();

      const labels = ['TL', 'TR', 'BR', 'BL'];
      pts.forEach((p, idx) => {
        ctx.fillStyle = idx === 0 ? '#2563eb' : '#c85a32';
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(6, scan.width / 90), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = `bold ${Math.max(10, Math.round(scan.width / 70))}px monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labels[idx] ?? String(idx + 1), p.x, p.y);
      });
      ctx.restore();
    }
  }, [scan, detection, manualMode, manualCorners]);

  // Draw warped canonical card canvas (raw vs lighting-corrected + patch grid overlay)
  useEffect(() => {
    const canvas = warpedCanvasRef.current;
    if (!canvas || !warped) return;

    const displayRgba =
      showCorrected && lighting
        ? applyLightingCorrectionToRgba(
            warped.rgba,
            warped.width,
            warped.height,
            lighting,
            whiteStrength,
            grayStrength
          )
        : warped.rgba;

    drawRgbaToCanvas(canvas, displayRgba, warped.width, warped.height);

    if (showOverlay) {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const pxPerMmX = warped.width / layout.widthMm;
      const pxPerMmY = warped.height / layout.heightMm;

      for (const s of samples) {
        const p = s.patch;
        const off = patchOffsets[p.patchNumber] ?? { dx: 0, dy: 0 };
        const x = (p.xMm + off.dx) * pxPerMmX;
        const y = (p.yMm + off.dy) * pxPerMmY;
        const w = p.wMm * pxPerMmX;
        const h = p.hMm * pxPerMmY;
        const isSel = p.patchNumber === selectedPatchNum;

        ctx.strokeStyle = isSel
          ? '#2563eb'
          : s.idVerified === false
          ? '#dc2626'
          : '#16a34a';
        ctx.lineWidth = isSel ? 3 : 1.5;
        ctx.strokeRect(x, y, w, h);

        // Draw central 50% interior sampling box
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = isSel ? '#2563eb' : 'rgba(255,255,255,0.85)';
        ctx.strokeRect(x + w * 0.25, y + h * 0.25, w * 0.5, h * 0.5);
        ctx.setLineDash([]);
      }
    }
  }, [warped, showCorrected, showOverlay, lighting, whiteStrength, grayStrength, layout, samples, patchOffsets, selectedPatchNum]);

  const ingestScanFile = async (file: File) => {
    try {
      const decoded = await loadScanFile(file, 1600);
      const buf: ScanSourceBuffer = {
        rgba: decoded.previewRgba,
        width: decoded.previewWidth,
        height: decoded.previewHeight,
        fileName: decoded.fileName,
        iccNote: decoded.iccInfo.note,
        isNonSrgb: decoded.iccInfo.hasEmbeddedProfile && !decoded.iccInfo.isLikelySrgb,
      };
      decoded.dispose();
      setScan(buf);
      setPatchOffsets({});
      setSelectedPatchNum(null);
      setManualMode(false);
      setManualCorners([]);
      dispatchDetect(buf, undefined, {}, whiteStrength, grayStrength);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load scan file.');
    }
  };

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await ingestScanFile(file);
  };

  const handleRawCanvasClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!manualMode || !scan) return;
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * scan.width;
    const y = ((e.clientY - rect.top) / rect.height) * scan.height;
    const next = [...manualCorners, { x, y }].slice(0, 4);
    setManualCorners(next);
    if (next.length === 4) {
      setManualMode(false);
      dispatchDetect(scan, next as [Point2D, Point2D, Point2D, Point2D]);
    }
  };

  const handleWarpedCanvasClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!warped) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xMm = ((e.clientX - rect.left) / rect.width) * layout.widthMm;
    const yMm = ((e.clientY - rect.top) / rect.height) * layout.heightMm;
    const hit = layout.patches.find((p) => {
      const off = patchOffsets[p.patchNumber] ?? { dx: 0, dy: 0 };
      return xMm >= p.xMm + off.dx && xMm <= p.xMm + off.dx + p.wMm && yMm >= p.yMm + off.dy && yMm <= p.yMm + off.dy + p.hMm;
    });
    setSelectedPatchNum(hit ? hit.patchNumber : null);
  };

  const nudgeSelectedPatch = (dxDelta: number, dyDelta: number) => {
    if (!selectedPatchNum || !scan) return;
    const prev = patchOffsets[selectedPatchNum] ?? { dx: 0, dy: 0 };
    const nextOffsets = {
      ...patchOffsets,
      [selectedPatchNum]: {
        dx: Math.round((prev.dx + dxDelta) * 10) / 10,
        dy: Math.round((prev.dy + dyDelta) * 10) / 10,
      },
    };
    setPatchOffsets(nextOffsets);
    if (!resampleFromWarped(nextOffsets, whiteStrength, grayStrength)) {
      dispatchDetect(
        scan,
        manualCorners.length === 4 ? (manualCorners as [Point2D, Point2D, Point2D, Point2D]) : detection?.corners ?? undefined,
        nextOffsets
      );
    }
  };

  const handleRunFit = () => {
    const worker = workerRef.current;
    if (!worker || samples.length === 0) return;
    const observations: FitObservation[] = samples
      .filter((s) => (s.patch.kind === 'solid' || s.patch.kind === 'tint' || s.patch.kind === 'overprint') && s.patch.primaryInkId)
      .map((s) => ({
        patchCode: s.patch.code,
        kind: s.patch.kind as 'solid' | 'tint' | 'overprint',
        primaryInkId: s.patch.primaryInkId!,
        secondaryInkId: s.patch.secondaryInkId,
        inkRatio: s.patch.inkRatio,
        measuredHex: s.correctedHex,
        substrateHex: layout.paperHex,
      }));

    if (observations.length === 0) {
      setErrorMsg('No ink patches available to fit. Check that the card layout matches this scan.');
      return;
    }

    const reqId = reqIdRef.current++;
    activeReqIdRef.current = reqId;
    setIsWorking(true);
    setProgress(0.02);
    setStageText('Starting Kubelka-Munk solver…');
    setErrorMsg(null);

    const cardInks = inks.filter((i) => layout.inkIds.includes(i.id));
    worker.postMessage({
      type: 'fit',
      requestId: reqId,
      inks: cardInks,
      observations,
      extender: extenderInk,
      outerPasses: 4,
      innerIterations: 95,
    } satisfies InkStudioWorkerRequest);
  };

  const handleCancel = () => {
    if (workerRef.current && activeReqIdRef.current !== null) {
      workerRef.current.postMessage({
        type: 'cancel',
        requestId: activeReqIdRef.current,
      } satisfies InkStudioWorkerRequest);
    }
    setIsWorking(false);
    setStageText('');
  };

  const handleSaveFitToLibrary = async () => {
    if (!fitReport) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const updated: InkRecord[] = [];
      for (const r of fitReport.results) {
        const base = inks.find((i) => i.id === r.inkId);
        if (!base) continue;
        updated.push({
          ...base,
          kSpectrum: r.kSpectrum,
          sSpectrum: r.sSpectrum,
          opacityEstimate: r.opacityEstimate,
          tintStrength: r.tintStrength,
          type: r.inferredType,
          nominalHex: r.nominalHex,
          calibrationHistory: [
            ...base.calibrationHistory,
            {
              id: generateInkId('cal'),
              date: now,
              source: scan?.fileName.startsWith('synthetic-') ? 'synthetic' : 'card-scan',
              patchCount: r.patchCount,
              meanDeltaE: r.meanDeltaE,
              maxDeltaE: r.maxDeltaE,
              fitModel: fitReport.fitModel,
              scanMetadata: {
                fileName: scan?.fileName,
                width: scan?.width,
                height: scan?.height,
                lightingWarning: lighting?.warning,
              },
            },
          ],
        });
      }
      await onSaveFittedInks(updated);
      onNotify(`Saved fitted K/S parameters for ${updated.length} inks to your local Ink Library.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save calibration fit.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Upload & Action Bar */}
      <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="min-h-[36px] inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
        >
          <IconUpload className="w-3.5 h-3.5" />
          Upload Card Scan / Photo
        </button>
        <input ref={fileRef} type="file" accept="image/*" onChange={(e) => void handleUpload(e)} className="hidden" />
        <GooglePhotosImportButton
          variant="compact"
          label="Import Scan from Google Photos"
          className="min-h-[36px] px-3 py-1.5 font-semibold"
          onSelectFile={ingestScanFile}
          onError={(msg) => setErrorMsg(msg)}
        />

        {scan && (
          <>
            <button
              type="button"
              onClick={() => {
                setManualMode(true);
                setManualCorners([]);
              }}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold hover:bg-paper-border/20 cursor-pointer"
            >
              {manualMode ? `Click corner ${manualCorners.length + 1}/4 (TL→TR→BR→BL)` : 'Manual 4-Corner Pick'}
            </button>
            <button
              type="button"
              disabled={samples.length === 0 || isWorking}
              onClick={handleRunFit}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
            >
              Fit K/S Spectra
            </button>
            <span className="ml-auto text-[11px] font-mono text-paper-muted dark:text-carbon-muted truncate max-w-[260px]">
              {scan.fileName} ({scan.width}×{scan.height})
            </span>
          </>
        )}
      </div>

      {/* Progress / Error / Diagnostics */}
      {isWorking && (
        <div role="status" className="p-3 rounded-xl border border-blue-500/40 bg-blue-500/10 flex items-center gap-3">
          <div className="flex-1 space-y-1">
            <div className="flex justify-between text-xs font-mono">
              <span>{stageText || 'Working…'}</span>
              <span>{Math.round(progress * 100)}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-blue-500/20 overflow-hidden">
              <div className="h-full bg-blue-600 transition-all" style={{ width: `${Math.max(5, progress * 100)}%` }} />
            </div>
          </div>
          <button type="button" onClick={handleCancel} className="px-2.5 py-1 rounded-lg border border-paper-border text-xs font-semibold cursor-pointer">
            Cancel
          </button>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="p-3 rounded-xl border border-red-500/40 bg-red-500/10 flex items-start gap-2 text-xs text-red-700 dark:text-red-300">
          <IconWarn className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {(sharpness?.isBlurry || scan?.isNonSrgb || lighting?.warning) && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {sharpness?.isBlurry && (
            <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-900 dark:text-amber-200">
              <strong>Sharpness:</strong> {sharpness.note}
            </div>
          )}
          {scan?.isNonSrgb && (
            <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-900 dark:text-amber-200">
              <strong>Color Profile:</strong> {scan.iccNote}
            </div>
          )}
          {lighting?.warning && (
            <div className={`p-2.5 rounded-lg border text-[11px] ${
              lighting.uniformityStatus === 'reject'
                ? 'border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            }`}>
              <strong>Lighting:</strong> {lighting.warning}
            </div>
          )}
        </div>
      )}

      {!scan ? (
        <div className="p-12 text-center rounded-xl border border-dashed border-paper-border dark:border-carbon-border space-y-2">
          <p className="font-serif text-base font-bold m-0">No scan loaded yet</p>
          <p className="text-xs text-paper-muted dark:text-carbon-muted max-w-md mx-auto m-0">
            Upload a flatbed scan or phone photo of your printed calibration card — or switch to the{' '}
            <strong>Test Card</strong> tab and click <strong>Generate Synthetic Scan</strong> to try the full pipeline without printing anything.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Raw scan + detected corners */}
          <div className="xl:col-span-5 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="font-semibold">1. Source Scan &amp; Corners</span>
              {detection && (
                <span className={detection.found ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                  {detection.found ? `Marks found (${Math.round(detection.confidence * 100)}%)` : 'Marks missing'}
                </span>
              )}
            </div>
            <div className="rounded-xl border border-paper-border dark:border-carbon-border bg-black/5 overflow-hidden">
              <canvas
                ref={rawCanvasRef}
                onClick={handleRawCanvasClick}
                className={`w-full h-auto block ${manualMode ? 'cursor-crosshair' : ''}`}
                aria-label="Uploaded calibration card scan with detected corner marks"
              />
            </div>
          </div>

          {/* Warped card + lighting correction + patch nudge */}
          <div className="xl:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
              <span className="font-semibold">2. Aligned Patches &amp; Lighting Correction</span>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showCorrected} onChange={(e) => setShowCorrected(e.target.checked)} />
                  <span>Corrected</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showOverlay} onChange={(e) => setShowOverlay(e.target.checked)} />
                  <span>Grid overlay</span>
                </label>
                {idStats && idStats.total > 0 && (
                  <span className="text-paper-muted dark:text-carbon-muted">
                    IDs {idStats.verified}/{idStats.total}
                  </span>
                )}
              </div>
            </div>

            {lighting && (() => {
              const gRgb = lighting.measuredGrayRgb;
              const grayLuma = gRgb ? 0.2126 * gRgb[0] + 0.7152 * gRgb[1] + 0.0722 * gRgb[2] : 0;
              const likelyUntapedGraySlot = Boolean(gRgb && grayLuma > 205 && lighting.grayGamma > 1.45);
              return (
                <div className="space-y-2 p-3 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <SliderField
                      label="White-Point Correction"
                      value={Math.round(whiteStrength * 100)}
                      min={0}
                      max={100}
                      onChange={(v) => {
                        const ns = v / 100;
                        setWhiteStrength(ns);
                        if (!showCorrected) setShowCorrected(true);
                        if (!resampleFromWarped(patchOffsets, ns, grayStrength) && scan && detection?.corners) {
                          dispatchDetect(scan, detection.corners, patchOffsets, ns, grayStrength);
                        }
                      }}
                      valueDisplay={`${Math.round(whiteStrength * 100)}%`}
                    />
                    <SliderField
                      label="Gray Ref Gamma"
                      value={Math.round(grayStrength * 100)}
                      min={0}
                      max={100}
                      disabled={!lighting.measuredGrayRgb}
                      onChange={(v) => {
                        const ng = v / 100;
                        setGrayStrength(ng);
                        if (!showCorrected) setShowCorrected(true);
                        if (!resampleFromWarped(patchOffsets, whiteStrength, ng) && scan && detection?.corners) {
                          dispatchDetect(scan, detection.corners, patchOffsets, whiteStrength, ng);
                        }
                      }}
                      valueDisplay={lighting.measuredGrayRgb ? `${Math.round(grayStrength * 100)}% (γ ${lighting.grayGamma.toFixed(2)})` : 'No gray ref'}
                    />
                  </div>
                  {likelyUntapedGraySlot && grayStrength > 0.05 && (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
                      <span>
                        <strong>G0 looks un-taped</strong> (very bright gray slot). Tape a 50% gray chip over G0 when scanning, or set Gray Ref Gamma to 0%.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setGrayStrength(0);
                          resampleFromWarped(patchOffsets, whiteStrength, 0);
                        }}
                        className="shrink-0 px-2 py-0.5 rounded bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer"
                      >
                        Set 0%
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="rounded-xl border border-paper-border dark:border-carbon-border bg-black/5 overflow-hidden">
              <canvas
                ref={warpedCanvasRef}
                onClick={handleWarpedCanvasClick}
                className="w-full max-w-[560px] mx-auto h-auto block cursor-pointer"
                aria-label="Perspective-corrected calibration card. Click a patch to nudge it."
              />
            </div>

            {selectedPatchNum !== null && (
              <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-xs">
                <span className="font-mono font-semibold">
                  Nudge Patch #{selectedPatchNum} ({layout.patches.find((p) => p.patchNumber === selectedPatchNum)?.code})
                </span>
                <div className="flex gap-1 ml-auto">
                  <button type="button" onClick={() => nudgeSelectedPatch(-0.5, 0)} className="px-2 py-1 rounded border border-paper-border bg-paper-bg cursor-pointer">←</button>
                  <button type="button" onClick={() => nudgeSelectedPatch(0, -0.5)} className="px-2 py-1 rounded border border-paper-border bg-paper-bg cursor-pointer">↑</button>
                  <button type="button" onClick={() => nudgeSelectedPatch(0, 0.5)} className="px-2 py-1 rounded border border-paper-border bg-paper-bg cursor-pointer">↓</button>
                  <button type="button" onClick={() => nudgeSelectedPatch(0.5, 0)} className="px-2 py-1 rounded border border-paper-border bg-paper-bg cursor-pointer">→</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fit Results: Measured vs Predicted + Save to Library */}
      {fitReport && (
        <section className="p-4 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-serif text-lg font-bold m-0">Fit Results ({fitReport.fitModel})</h3>
              <p className="text-xs font-mono text-paper-muted dark:text-carbon-muted m-0">
                Overall Mean ΔE2000: <strong>{fitReport.overallMeanDeltaE.toFixed(2)}</strong> · Max ΔE: <strong>{fitReport.overallMaxDeltaE.toFixed(2)}</strong>
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveFitToLibrary()}
              className="min-h-[36px] px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save Fit to Ink Library'}
            </button>
          </div>

          {/* Per-ink summary cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {fitReport.results.map((r) => {
              const ink = inks.find((i) => i.id === r.inkId);
              return (
                <div key={r.inkId} className="p-3 rounded-lg border border-paper-border dark:border-carbon-border flex items-center gap-3 text-xs">
                  <span className="w-9 h-9 rounded-lg border border-black/15 shrink-0" style={{ backgroundColor: r.nominalHex }} />
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{ink?.name ?? r.inkId}</div>
                    <div className="font-mono text-[11px] text-paper-muted dark:text-carbon-muted">
                      ΔE {r.meanDeltaE.toFixed(2)} (max {r.maxDeltaE.toFixed(2)})
                    </div>
                    <div className="text-[11px] text-paper-muted dark:text-carbon-muted capitalize">
                      {r.inferredType} · hiding {(r.opacityEstimate * 100).toFixed(0)}% · tint {r.tintStrength.toFixed(2)}×
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Measured vs Predicted swatches */}
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-64 overflow-y-auto">
            {fitReport.comparisons.map((c) => (
              <div key={c.observation.patchCode} className="rounded-lg border border-paper-border/70 dark:border-carbon-border/70 overflow-hidden text-[10px] font-mono">
                <div className="grid grid-cols-2 h-9">
                  <div style={{ backgroundColor: c.observation.measuredHex }} title={`Measured ${c.observation.measuredHex}`} />
                  <div style={{ backgroundColor: c.predictedHex }} title={`Predicted ${c.predictedHex}`} />
                </div>
                <div className="px-1.5 py-1 flex justify-between items-center">
                  <span className="font-semibold">{c.observation.patchCode}</span>
                  <span className={c.deltaE > 5 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}>
                    Δ{c.deltaE.toFixed(1)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
