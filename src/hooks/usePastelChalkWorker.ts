import { useCallback, useEffect, useRef, useState } from 'react';
import {
  generatePastelChalk,
  type PastelChalkParams,
  type PastelChalkResult,
  type PastelProgressFrame,
} from '../lib/pastelChalk';
import {
  buildPastelReductionBundle,
  type BuildPastelReductionBundleInput,
} from '../lib/pastelExport';
import type { PastelWorkerRequest, PastelWorkerResponse } from '../workers/pastelChalk.worker';

const HIGH_RES_PROXY_THRESHOLD = 1200;
const PROXY_MAX_DIM = 960;
const FULL_RES_ABORT_MS = 300;

export function usePastelChalkWorker(
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageVersion: number,
  params: PastelChalkParams
) {
  const [result, setResult] = useState<PastelChalkResult | null>(null);
  const [progress, setProgress] = useState<PastelProgressFrame | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const latestGenReqIdRef = useRef(0);
  const busyRef = useRef(false);
  const busyIsFullHighResRef = useRef(false);
  const busyStartedAtRef = useRef(0);
  const pendingRef = useRef<(() => void) | null>(null);
  const syncedImageKeyRef = useRef<string>('');
  const pendingExportsRef = useRef<
    Map<number, { resolve: (res: { zipBytes: Uint8Array; passCount: number }) => void; reject: (err: Error) => void }>
  >(new Map());

  const spawnWorker = useCallback((): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    const worker = new Worker(
      new URL('../workers/pastelChalk.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const flushPending = () => {
      const next = pendingRef.current;
      pendingRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<PastelWorkerResponse>) => {
      const msg = event.data;

      if (msg.kind === 'export-result') {
        const exp = pendingExportsRef.current.get(msg.requestId);
        if (exp) {
          pendingExportsRef.current.delete(msg.requestId);
          exp.resolve({ zipBytes: msg.zipBytes, passCount: msg.passCount });
        }
        return;
      }

      if (msg.kind === 'error') {
        const exp = pendingExportsRef.current.get(msg.requestId);
        if (exp) {
          pendingExportsRef.current.delete(msg.requestId);
          exp.reject(new Error(msg.error));
          return;
        }
      }

      if (msg.kind === 'progress') {
        if (msg.requestId === latestGenReqIdRef.current) {
          setProgress(msg.progress);
        }
        return;
      }

      if (msg.kind === 'proxy-done') {
        busyRef.current = false;
        busyIsFullHighResRef.current = false;
        flushPending();
        return;
      }

      busyRef.current = false;
      busyIsFullHighResRef.current = false;
      if (msg.requestId === latestGenReqIdRef.current) {
        setProgress(null);
        if (msg.kind === 'error') {
          setError(msg.error);
        } else if (msg.kind === 'result') {
          setError(null);
          setResult(msg.result);
        }
        if (!pendingRef.current) setIsProcessing(false);
      }
      flushPending();
    };
    worker.onerror = (err) => {
      busyRef.current = false;
      busyIsFullHighResRef.current = false;
      setProgress(null);
      setIsProcessing(false);
      setError(err.message || 'Pastel worker failed.');
      for (const [, exp] of pendingExportsRef.current) {
        exp.reject(new Error(err.message || 'Pastel worker failed.'));
      }
      pendingExportsRef.current.clear();
      flushPending();
    };
    syncedImageKeyRef.current = '';
    workerRef.current = worker;
    return worker;
  }, []);

  useEffect(() => {
    spawnWorker();
    return () => {
      pendingRef.current = null;
      busyRef.current = false;
      busyIsFullHighResRef.current = false;
      for (const [, exp] of pendingExportsRef.current) {
        exp.reject(new Error('Pastel worker terminated.'));
      }
      pendingExportsRef.current.clear();
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [spawnWorker]);

  // Only re-run stroke synthesis when stroke/palette/substrate/wet-wash geometry changes.
  // Toned paper hex, oil impasto relief, and physical sheet width (when unlocked) update instantaneously on the main thread.
  const strokeKey = JSON.stringify({
    medium: params.medium,
    paperType: params.paperType,
    paperScale: params.paperScale,
    toothStrength: params.toothStrength,
    strokeWidth: params.strokeWidth,
    strokeLength: params.strokeLength,
    physicalScaleLock: params.physicalScaleLock,
    stickTipWidthMm: params.stickTipWidthMm,
    strokeLengthMm: params.strokeLengthMm,
    drawingWidthIn: params.physicalScaleLock ? params.drawingWidthIn : null,
    pressure: params.pressure,
    layers: params.layers,
    contourFollow: params.contourFollow,
    strokeAngleDeg: params.strokeAngleDeg,
    colorAngleSpreadDeg: params.colorAngleSpreadDeg ?? 0,
    stickAngles: params.stickAngles ?? {},
    smudgeAmount: params.smudgeAmount,
    chalkiness: params.chalkiness,
    waterWash: params.waterWash,
    waterLoad: params.waterLoad,
    washAfterLayer: params.washAfterLayer ?? 1,
    vibrancy: params.vibrancy,
    trueStickColor: params.trueStickColor,
    subtractiveMixing: params.subtractiveMixing !== false,
    allowStickMixes: params.allowStickMixes !== false,
    mixBlendStrength: params.mixBlendStrength ?? 0.6,
    stickCount: params.stickCount,
    disabledStickCodes: params.disabledStickCodes,
    calibratedPalette: params.calibratedPalette ?? null,
    seed: params.seed,
    formMode: params.formMode ?? 'classic-scatter',
    edgeLockStrength: params.edgeLockStrength ?? 0.72,
    ribbonCurvature: params.ribbonCurvature ?? 0.72,
    regionScale: params.regionScale ?? 1.0,
    facetAngleSpreadDeg: params.facetAngleSpreadDeg ?? 45,
    errorFocus: params.errorFocus ?? 0.68,
    contourLineStrength: params.contourLineStrength ?? 0.72,
    contourLineWidth: params.contourLineWidth ?? 0.75,
    planarOutlineStrength: params.planarOutlineStrength ?? 0,
    formSimplification: params.formSimplification ?? 0.55,
    markVariation: params.markVariation ?? 0.35,
  });

  useEffect(() => {
    const canvas = sourceCanvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;

    const isHighRes = Math.max(canvas.width, canvas.height) > HIGH_RES_PROXY_THRESHOLD;

    const dispatch = (proxy: boolean) => {
      const c = sourceCanvasRef.current;
      if (!c || c.width === 0 || c.height === 0) return;

      const reqId = ++reqIdRef.current;
      latestGenReqIdRef.current = reqId;
      if (!proxy) setProgress((prev) => prev); // keep any live proxy preview visible while refining
      setIsProcessing(true);

      const worker = workerRef.current;
      if (worker) {
        const imgKey = `${imageVersion}|${c.width}x${c.height}`;
        const needsPixels = syncedImageKeyRef.current !== imgKey;
        let pixels: Uint8ClampedArray | undefined;
        const transfers: Transferable[] = [];
        if (needsPixels) {
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          const imgData = ctx.getImageData(0, 0, c.width, c.height);
          pixels = new Uint8ClampedArray(imgData.data);
          transfers.push(pixels.buffer);
          syncedImageKeyRef.current = imgKey;
        }

        busyRef.current = true;
        busyIsFullHighResRef.current = !proxy && isHighRes;
        busyStartedAtRef.current = performance.now();

        const msg: PastelWorkerRequest = {
          type: 'generate',
          requestId: reqId,
          imageVersion,
          width: c.width,
          height: c.height,
          pixels,
          params,
          proxy,
          proxyMaxDim: PROXY_MAX_DIM,
        };
        worker.postMessage(msg, transfers);
      } else if (!proxy) {
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        const imgData = ctx.getImageData(0, 0, c.width, c.height);
        try {
          const res = generatePastelChalk(imgData.data, c.width, c.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Pastel rendering failed.');
        } finally {
          setIsProcessing(false);
        }
      }
    };

    const scheduleJob = (proxy: boolean) => {
      const worker = workerRef.current;
      if (worker && busyRef.current) {
        // Abort stale full-res high-res job if it has already been running >300ms and no export is in flight
        if (
          busyIsFullHighResRef.current &&
          pendingExportsRef.current.size === 0 &&
          performance.now() - busyStartedAtRef.current > FULL_RES_ABORT_MS
        ) {
          worker.terminate();
          busyRef.current = false;
          busyIsFullHighResRef.current = false;
          pendingRef.current = null;
          spawnWorker();
          dispatch(proxy);
          return;
        }
        pendingRef.current = () => dispatch(proxy);
        setIsProcessing(true);
      } else {
        dispatch(proxy);
      }
    };

    if (isHighRes && workerRef.current) {
      // Proxy-first during high-res drags (~30ms), then full-res refine once settled (~220ms)
      const proxyTimer = window.setTimeout(() => scheduleJob(true), 30);
      const fullTimer = window.setTimeout(() => scheduleJob(false), 220);
      return () => {
        window.clearTimeout(proxyTimer);
        window.clearTimeout(fullTimer);
      };
    }

    const timer = window.setTimeout(() => scheduleJob(false), 30);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, strokeKey, spawnWorker]);

  const exportReductionBundle = useCallback(
    (
      input: BuildPastelReductionBundleInput
    ): Promise<{ zipBytes: Uint8Array; passCount: number }> => {
      const worker = workerRef.current;
      if (!worker) {
        return buildPastelReductionBundle(input).then((b) => ({
          zipBytes: b.zipBytes,
          passCount: b.passCount,
        }));
      }
      const reqId = ++reqIdRef.current;
      return new Promise((resolve, reject) => {
        pendingExportsRef.current.set(reqId, { resolve, reject });
        const msg: PastelWorkerRequest = {
          type: 'export-reduction-bundle',
          requestId: reqId,
          input,
        };
        worker.postMessage(msg);
      });
    },
    []
  );

  return { result, progress, isProcessing, error, exportReductionBundle };
}
