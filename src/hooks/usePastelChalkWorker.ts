import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  PastelChalkParams,
  PastelChalkResult,
  PastelProgressFrame,
} from '../lib/pastelTypesAndComposite';
import type { BuildPastelReductionBundleInput } from '../lib/pastelExport';
import {
  replayTouchUpOpsTiled,
  type PastelTouchUpOp,
  type PastelWorkingSurface,
  type TiledTouchUpHistoryEntry,
} from '../lib/pastelTouchUp';
import type {
  NeocolorCalibrationLayout,
  NeocolorScanIngestionResult,
} from '../lib/pastelCalibration';
import type { PastelWorkerRequest, PastelWorkerResponse } from '../workers/pastelChalk.worker';
import { useHiddenTabTrim } from './useHiddenTabTrim';

const HIGH_RES_PROXY_THRESHOLD = 1200;
const PROXY_MAX_DIM = 960;
const FULL_RES_ABORT_MS = 800;

// Assign stable numeric tokens to calibratedPalette object identities so strokeKey avoids serializing 30 swatches per render
const calibrationTokenMap = new WeakMap<object, number>();
let nextCalibrationToken = 1;
function getCalibrationToken(pal: PastelChalkParams['calibratedPalette']): number {
  if (!pal) return 0;
  let tok = calibrationTokenMap.get(pal);
  if (tok === undefined) {
    tok = nextCalibrationToken++;
    calibrationTokenMap.set(pal, tok);
  }
  return tok;
}

function captureDownsampledProxyPixels(
  canvas: HTMLCanvasElement,
  maxDim: number,
  scratchCanvasRef: React.MutableRefObject<HTMLCanvasElement | null>
): { width: number; height: number; pixels: Uint8ClampedArray } | null {
  const longest = Math.max(canvas.width, canvas.height);
  const scale = longest > maxDim ? maxDim / longest : 1;
  const dstW = Math.max(1, Math.round(canvas.width * scale));
  const dstH = Math.max(1, Math.round(canvas.height * scale));
  if (!scratchCanvasRef.current) {
    scratchCanvasRef.current = document.createElement('canvas');
  }
  const off = scratchCanvasRef.current;
  if (off.width !== dstW) off.width = dstW;
  if (off.height !== dstH) off.height = dstH;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.clearRect(0, 0, dstW, dstH);
  ctx.drawImage(canvas, 0, 0, dstW, dstH);
  const imgData = ctx.getImageData(0, 0, dstW, dstH);
  return { width: dstW, height: dstH, pixels: imgData.data };
}

export function usePastelChalkWorker(
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageVersion: number,
  params: PastelChalkParams
) {
  const [result, setResult] = useState<PastelChalkResult | null>(null);
  const [progress, setProgress] = useState<PastelProgressFrame | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Dual workers: dedicated full-res worker keeps fullCache warm across interactive proxy drags
  const workerRef = useRef<Worker | null>(null);
  const proxyWorkerRef = useRef<Worker | null>(null);
  const proxyScratchCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const reqIdRef = useRef(0);
  const latestGenReqIdRef = useRef(0);
  const latestProxyReqIdRef = useRef(0);
  const latestFinishedFullReqIdRef = useRef(0);

  const busyRef = useRef(false);
  const busyIsFullHighResRef = useRef(false);
  const busyStartedAtRef = useRef(0);
  const pendingFullRef = useRef<(() => void) | null>(null);
  const syncedFullImageKeyRef = useRef<string>('');

  const proxyBusyRef = useRef(false);
  const pendingProxyRef = useRef<(() => void) | null>(null);
  const syncedProxyImageKeyRef = useRef<string>('');

  const pendingExportsRef = useRef<
    Map<
      number,
      {
        resolve: (res: { zipBytes: Uint8Array; passCount: number }) => void;
        reject: (err: Error) => void;
      }
    >
  >(new Map());
  const pendingReplaysRef = useRef<
    Map<
      number,
      {
        resolve: (res: { surface: PastelWorkingSurface; history: TiledTouchUpHistoryEntry[] }) => void;
        reject: (err: Error) => void;
      }
    >
  >(new Map());
  const pendingCalibrationsRef = useRef<
    Map<
      number,
      {
        resolve: (res: NeocolorScanIngestionResult) => void;
        reject: (err: Error) => void;
      }
    >
  >(new Map());

  const spawnFullWorker = useCallback((): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    const worker = new Worker(
      new URL('../workers/pastelChalk.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const flushPending = () => {
      const next = pendingFullRef.current;
      pendingFullRef.current = null;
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

      if (msg.kind === 'replay-result') {
        const rep = pendingReplaysRef.current.get(msg.requestId);
        if (rep) {
          pendingReplaysRef.current.delete(msg.requestId);
          rep.resolve({ surface: msg.surface, history: msg.history });
        }
        return;
      }

      if (msg.kind === 'calibrate-result') {
        const cal = pendingCalibrationsRef.current.get(msg.requestId);
        if (cal) {
          pendingCalibrationsRef.current.delete(msg.requestId);
          cal.resolve(msg.result);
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
        const rep = pendingReplaysRef.current.get(msg.requestId);
        if (rep) {
          pendingReplaysRef.current.delete(msg.requestId);
          rep.reject(new Error(msg.error));
          return;
        }
        const cal = pendingCalibrationsRef.current.get(msg.requestId);
        if (cal) {
          pendingCalibrationsRef.current.delete(msg.requestId);
          cal.reject(new Error(msg.error));
          return;
        }
      }

      if (msg.kind === 'progress') {
        if (msg.requestId === latestGenReqIdRef.current) {
          setProgress(msg.progress);
        }
        return;
      }

      busyRef.current = false;
      busyIsFullHighResRef.current = false;
      if (msg.requestId === latestGenReqIdRef.current) {
        latestFinishedFullReqIdRef.current = msg.requestId;
        setProgress(null);
        if (msg.kind === 'error') {
          setError(msg.error);
        } else if (msg.kind === 'result') {
          setError(null);
          setResult(msg.result);
        }
        if (!pendingFullRef.current) setIsProcessing(false);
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
      for (const [, rep] of pendingReplaysRef.current) {
        rep.reject(new Error(err.message || 'Pastel worker failed.'));
      }
      pendingReplaysRef.current.clear();
      for (const [, cal] of pendingCalibrationsRef.current) {
        cal.reject(new Error(err.message || 'Pastel worker failed.'));
      }
      pendingCalibrationsRef.current.clear();
      flushPending();
    };
    syncedFullImageKeyRef.current = '';
    workerRef.current = worker;
    return worker;
  }, []);

  const ensureProxyWorker = useCallback((): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    if (proxyWorkerRef.current) return proxyWorkerRef.current;
    const worker = new Worker(
      new URL('../workers/pastelChalk.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const flushProxy = () => {
      const next = pendingProxyRef.current;
      pendingProxyRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<PastelWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === 'progress') {
        // Only display proxy frame if it is the latest proxy job and not superseded by a finished full-res result
        if (
          msg.requestId === latestProxyReqIdRef.current &&
          msg.requestId > latestFinishedFullReqIdRef.current
        ) {
          setProgress(msg.progress);
        }
        return;
      }
      if (msg.kind === 'proxy-done' || msg.kind === 'error') {
        proxyBusyRef.current = false;
        flushProxy();
      }
    };
    worker.onerror = () => {
      proxyBusyRef.current = false;
      syncedProxyImageKeyRef.current = '';
      flushProxy();
    };
    syncedProxyImageKeyRef.current = '';
    proxyWorkerRef.current = worker;
    return worker;
  }, []);

  useEffect(() => {
    spawnFullWorker();
    return () => {
      pendingFullRef.current = null;
      pendingProxyRef.current = null;
      busyRef.current = false;
      proxyBusyRef.current = false;
      busyIsFullHighResRef.current = false;
      for (const [, exp] of pendingExportsRef.current) {
        exp.reject(new Error('Pastel worker terminated.'));
      }
      pendingExportsRef.current.clear();
      for (const [, rep] of pendingReplaysRef.current) {
        rep.reject(new Error('Pastel worker terminated.'));
      }
      pendingReplaysRef.current.clear();
      for (const [, cal] of pendingCalibrationsRef.current) {
        cal.reject(new Error('Pastel worker terminated.'));
      }
      pendingCalibrationsRef.current.clear();
      workerRef.current?.terminate();
      workerRef.current = null;
      proxyWorkerRef.current?.terminate();
      proxyWorkerRef.current = null;
    };
  }, [spawnFullWorker]);

  useHiddenTabTrim(() => {
    if (!proxyBusyRef.current && proxyWorkerRef.current) {
      proxyWorkerRef.current.terminate();
      proxyWorkerRef.current = null;
      syncedProxyImageKeyRef.current = '';
    }
    if (proxyScratchCanvasRef.current) {
      proxyScratchCanvasRef.current.width = 0;
      proxyScratchCanvasRef.current.height = 0;
      proxyScratchCanvasRef.current = null;
    }
    if (
      workerRef.current &&
      !busyRef.current &&
      pendingExportsRef.current.size === 0 &&
      pendingReplaysRef.current.size === 0 &&
      pendingCalibrationsRef.current.size === 0
    ) {
      syncedFullImageKeyRef.current = '';
      workerRef.current.postMessage({ type: 'trim-cache' } satisfies PastelWorkerRequest);
    }
  });

  // Memoize strokeKey so unrelated studio renders don't stringify 40+ fields + 30 calibration swatches
  const disabledKey = params.disabledStickCodes.join(',');
  const stickAnglesKey = useMemo(() => {
    const map = params.stickAngles;
    if (!map) return '';
    const keys = Object.keys(map);
    if (keys.length === 0) return '';
    keys.sort();
    return keys.map((k) => `${k}:${map[k]}`).join(',');
  }, [params.stickAngles]);
  const calToken = getCalibrationToken(params.calibratedPalette);

  const strokeKey = useMemo(
    () =>
      [
        params.medium,
        params.paperType,
        params.paperScale,
        params.toothStrength,
        params.strokeWidth,
        params.strokeLength,
        params.physicalScaleLock ? 1 : 0,
        params.stickTipWidthMm,
        params.strokeLengthMm,
        params.physicalScaleLock ? params.drawingWidthIn : '',
        params.pressure,
        params.layers,
        params.contourFollow,
        params.strokeAngleDeg,
        params.colorAngleSpreadDeg ?? 0,
        stickAnglesKey,
        params.smudgeAmount,
        params.chalkiness,
        params.waterWash,
        params.waterLoad,
        params.brushAgitation ?? 0.42,
        params.boardTiltDeg ?? 0,
        params.paperAbsorbency ?? 0.58,
        params.dryingSpeed ?? 1.0,
        params.washAfterLayer ?? 1,
        params.vibrancy,
        params.trueStickColor ? 1 : 0,
        params.subtractiveMixing !== false ? 1 : 0,
        params.allowStickMixes !== false ? 1 : 0,
        params.mixBlendStrength ?? 0.6,
        params.stickCount,
        disabledKey,
        calToken,
        params.seed,
        params.formMode ?? 'classic-scatter',
        params.edgeLockStrength ?? 0.72,
        params.ribbonCurvature ?? 0.72,
        params.regionScale ?? 1.0,
        params.facetAngleSpreadDeg ?? 45,
        params.errorFocus ?? 0.68,
        params.contourLineStrength ?? 0.72,
        params.contourLineWidth ?? 0.75,
        params.planarOutlineStrength ?? 0,
        params.formSimplification ?? 0.55,
        params.markVariation ?? 0.35,
      ].join('|'),
    [
      params.medium,
      params.paperType,
      params.paperScale,
      params.toothStrength,
      params.strokeWidth,
      params.strokeLength,
      params.physicalScaleLock,
      params.stickTipWidthMm,
      params.strokeLengthMm,
      params.drawingWidthIn,
      params.pressure,
      params.layers,
      params.contourFollow,
      params.strokeAngleDeg,
      params.colorAngleSpreadDeg,
      stickAnglesKey,
      params.smudgeAmount,
      params.chalkiness,
      params.waterWash,
      params.waterLoad,
      params.brushAgitation,
      params.boardTiltDeg,
      params.paperAbsorbency,
      params.dryingSpeed,
      params.washAfterLayer,
      params.vibrancy,
      params.trueStickColor,
      params.subtractiveMixing,
      params.allowStickMixes,
      params.mixBlendStrength,
      params.stickCount,
      disabledKey,
      calToken,
      params.seed,
      params.formMode,
      params.edgeLockStrength,
      params.ribbonCurvature,
      params.regionScale,
      params.facetAngleSpreadDeg,
      params.errorFocus,
      params.contourLineStrength,
      params.contourLineWidth,
      params.planarOutlineStrength,
      params.formSimplification,
      params.markVariation,
    ]
  );

  useEffect(() => {
    if (imageVersion <= 0) return;
    const canvas = sourceCanvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;

    const isHighRes = Math.max(canvas.width, canvas.height) > HIGH_RES_PROXY_THRESHOLD;

    const dispatchProxy = () => {
      const c = sourceCanvasRef.current;
      if (!c || c.width === 0 || c.height === 0) return;
      const pWorker = ensureProxyWorker();
      if (!pWorker) return;

      const reqId = ++reqIdRef.current;
      latestProxyReqIdRef.current = reqId;
      setIsProcessing(true);

      const imgKey = `${imageVersion}|${c.width}x${c.height}`;
      const needsPixels = syncedProxyImageKeyRef.current !== imgKey;
      let pixels: Uint8ClampedArray | undefined;
      let sendW = c.width;
      let sendH = c.height;
      const transfers: Transferable[] = [];
      if (needsPixels) {
        // GPU-downsample to <=960px on a tiny offscreen canvas (transfers ~2.7 MB instead of 66 MB)
        const down = captureDownsampledProxyPixels(c, PROXY_MAX_DIM, proxyScratchCanvasRef);
        if (!down) return;
        pixels = down.pixels;
        sendW = down.width;
        sendH = down.height;
        transfers.push(pixels.buffer);
        syncedProxyImageKeyRef.current = imgKey;
      } else {
        const longest = Math.max(c.width, c.height);
        const scale = longest > PROXY_MAX_DIM ? PROXY_MAX_DIM / longest : 1;
        sendW = Math.max(1, Math.round(c.width * scale));
        sendH = Math.max(1, Math.round(c.height * scale));
      }

      proxyBusyRef.current = true;
      const msg: PastelWorkerRequest = {
        type: 'generate',
        requestId: reqId,
        imageVersion,
        width: sendW,
        height: sendH,
        fullWidth: c.width,
        pixels,
        params,
        proxy: true,
        proxyMaxDim: PROXY_MAX_DIM,
      };
      pWorker.postMessage(msg, transfers);
    };

    const dispatchFull = () => {
      const c = sourceCanvasRef.current;
      if (!c || c.width === 0 || c.height === 0) return;

      const reqId = ++reqIdRef.current;
      latestGenReqIdRef.current = reqId;
      setIsProcessing(true);

      const worker = workerRef.current;
      if (worker) {
        const imgKey = `${imageVersion}|${c.width}x${c.height}`;
        const needsPixels = syncedFullImageKeyRef.current !== imgKey;
        let pixels: Uint8ClampedArray | undefined;
        const transfers: Transferable[] = [];
        if (needsPixels) {
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          const imgData = ctx.getImageData(0, 0, c.width, c.height);
          // Zero-copy transfer: imgData.data owns a fresh unshared ArrayBuffer
          pixels = imgData.data;
          transfers.push(pixels.buffer);
          syncedFullImageKeyRef.current = imgKey;
        }

        busyRef.current = true;
        busyIsFullHighResRef.current = isHighRes;
        busyStartedAtRef.current = performance.now();

        const msg: PastelWorkerRequest = {
          type: 'generate',
          requestId: reqId,
          imageVersion,
          width: c.width,
          height: c.height,
          pixels,
          params,
          proxy: false,
          proxyMaxDim: PROXY_MAX_DIM,
        };
        worker.postMessage(msg, transfers);
      } else {
        // Dynamic import keeps the worker-only synthesis DSP engine out of the main-thread bundle
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        const imgData = ctx.getImageData(0, 0, c.width, c.height);
        const w = c.width;
        const h = c.height;
        void import('../lib/pastelChalk')
          .then(({ generatePastelChalk }) => {
            if (reqId !== latestGenReqIdRef.current) return;
            const res = generatePastelChalk(imgData.data, w, h, params);
            setResult(res);
            setError(null);
          })
          .catch((err) => {
            if (reqId !== latestGenReqIdRef.current) return;
            setError(err instanceof Error ? err.message : 'Pastel rendering failed.');
          })
          .finally(() => {
            if (reqId === latestGenReqIdRef.current) setIsProcessing(false);
          });
      }
    };

    const scheduleProxy = () => {
      if (proxyBusyRef.current) {
        pendingProxyRef.current = dispatchProxy;
        setIsProcessing(true);
      } else {
        dispatchProxy();
      }
    };

    const scheduleFull = () => {
      const worker = workerRef.current;
      if (worker && busyRef.current) {
        // Only terminate & respawn a stale high-res full job if it's been running >800ms with no side jobs in flight
        if (
          busyIsFullHighResRef.current &&
          pendingExportsRef.current.size === 0 &&
          pendingReplaysRef.current.size === 0 &&
          pendingCalibrationsRef.current.size === 0 &&
          performance.now() - busyStartedAtRef.current > FULL_RES_ABORT_MS
        ) {
          worker.terminate();
          busyRef.current = false;
          busyIsFullHighResRef.current = false;
          pendingFullRef.current = null;
          spawnFullWorker();
          dispatchFull();
          return;
        }
        pendingFullRef.current = dispatchFull;
        setIsProcessing(true);
      } else {
        dispatchFull();
      }
    };

    if (isHighRes && workerRef.current) {
      // Dedicated proxy worker shows fast ~30ms interactive preview without disturbing full-res cache; full-res refines once settled (~220ms)
      const proxyTimer = window.setTimeout(scheduleProxy, 30);
      const fullTimer = window.setTimeout(scheduleFull, 220);
      return () => {
        window.clearTimeout(proxyTimer);
        window.clearTimeout(fullTimer);
      };
    }

    const timer = window.setTimeout(scheduleFull, 30);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, strokeKey, spawnFullWorker, ensureProxyWorker]);

  const exportReductionBundle = useCallback(
    (
      input: BuildPastelReductionBundleInput,
      options?: { transferComposite?: boolean }
    ): Promise<{ zipBytes: Uint8Array; passCount: number }> => {
      const worker = workerRef.current;
      if (!worker) {
        return import('../lib/pastelExport').then(({ buildPastelReductionBundle }) =>
          buildPastelReductionBundle(input).then((b) => ({
            zipBytes: b.zipBytes,
            passCount: b.passCount,
          }))
        );
      }
      const reqId = ++reqIdRef.current;
      return new Promise((resolve, reject) => {
        pendingExportsRef.current.set(reqId, { resolve, reject });
        const msg: PastelWorkerRequest = {
          type: 'export-reduction-bundle',
          requestId: reqId,
          input,
        };
        const transfers: Transferable[] = [];
        if (options?.transferComposite) {
          const comp = 'source' in input ? input.source.compositeRgba : input.compositeRgba;
          if (comp && comp.buffer instanceof ArrayBuffer) {
            transfers.push(comp.buffer);
          }
        }
        worker.postMessage(msg, transfers);
      });
    },
    []
  );

  const replayTouchUpOpsAsync = useCallback(
    (
      baseResult: PastelChalkResult,
      ops: PastelTouchUpOp[],
      activeParams: PastelChalkParams
    ): Promise<{ surface: PastelWorkingSurface; history: TiledTouchUpHistoryEntry[] }> => {
      const worker = workerRef.current;
      if (!worker) {
        return Promise.resolve(replayTouchUpOpsTiled(baseResult, ops, activeParams));
      }
      const reqId = ++reqIdRef.current;
      return new Promise((resolve, reject) => {
        pendingReplaysRef.current.set(reqId, { resolve, reject });
        const msg: PastelWorkerRequest = {
          type: 'replay-touchup',
          requestId: reqId,
          baseResult,
          ops,
          params: activeParams,
        };
        worker.postMessage(msg);
      });
    },
    []
  );

  const calibrateSwatchScanAsync = useCallback(
    (
      rgba: Uint8ClampedArray,
      width: number,
      height: number,
      layout: NeocolorCalibrationLayout
    ): Promise<NeocolorScanIngestionResult> => {
      const worker = workerRef.current;
      if (!worker) {
        return import('../lib/pastelCalibration').then(({ ingestNeocolorSwatchScan }) =>
          ingestNeocolorSwatchScan(rgba, width, height, layout, { includeWarpedPreview: false })
        );
      }
      const reqId = ++reqIdRef.current;
      return new Promise((resolve, reject) => {
        pendingCalibrationsRef.current.set(reqId, { resolve, reject });
        const msg: PastelWorkerRequest = {
          type: 'calibrate-scan',
          requestId: reqId,
          rgba,
          width,
          height,
          layout,
          includeWarpedPreview: false,
        };
        const transfers: Transferable[] = rgba.buffer instanceof ArrayBuffer ? [rgba.buffer] : [];
        worker.postMessage(msg, transfers);
      });
    },
    []
  );

  const runSyntheticCalibrationAsync = useCallback(
    (
      layout: NeocolorCalibrationLayout,
      paperHex: string
    ): Promise<NeocolorScanIngestionResult> => {
      const worker = workerRef.current;
      if (!worker) {
        return import('../lib/pastelCalibration').then(
          ({ generateSyntheticNeocolorScan, ingestNeocolorSwatchScan }) => {
            const synth = generateSyntheticNeocolorScan(layout, {
              width: 900,
              paperHex,
              distort: true,
            });
            return ingestNeocolorSwatchScan(synth.rgba, synth.width, synth.height, layout, {
              includeWarpedPreview: false,
            });
          }
        );
      }
      const reqId = ++reqIdRef.current;
      return new Promise((resolve, reject) => {
        pendingCalibrationsRef.current.set(reqId, { resolve, reject });
        const msg: PastelWorkerRequest = {
          type: 'calibrate-synthetic',
          requestId: reqId,
          layout,
          paperHex,
          width: 900,
          distort: true,
        };
        worker.postMessage(msg);
      });
    },
    []
  );

  return {
    result,
    progress,
    isProcessing,
    error,
    exportReductionBundle,
    replayTouchUpOpsAsync,
    calibrateSwatchScanAsync,
    runSyntheticCalibrationAsync,
  };
}
