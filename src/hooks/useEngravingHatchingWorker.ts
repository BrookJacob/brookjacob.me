import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildEngravingSvg,
  generateEngraving,
  type EngravingParams,
  type EngravingResult,
} from '../lib/engravingHatching';
import type {
  EngravingProgressFrame,
  EngravingWorkerRequest,
  EngravingWorkerResponse,
} from '../workers/engravingHatching.worker';
import { useHiddenTabTrim } from './useHiddenTabTrim';

const HIGH_RES_PROXY_THRESHOLD = 1200;
const PROXY_MAX_DIM = 960;
const FULL_RES_ABORT_MS = 300;

export function useEngravingHatchingWorker(
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageVersion: number,
  params: EngravingParams
) {
  const [result, setResult] = useState<EngravingResult | null>(null);
  const [progress, setProgress] = useState<EngravingProgressFrame | null>(null);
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
  const prevStrokeKeyRef = useRef<string>('');
  const pendingSvgExportsRef = useRef<
    Map<number, { resolve: (svg: string) => void; reject: (err: Error) => void }>
  >(new Map());

  const spawnWorker = useCallback((): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    const worker = new Worker(new URL('../workers/engravingHatching.worker.ts', import.meta.url), {
      type: 'module',
    });
    const flushPending = () => {
      const next = pendingRef.current;
      pendingRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<EngravingWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === 'svg-result') {
        const exp = pendingSvgExportsRef.current.get(msg.requestId);
        if (exp) {
          pendingSvgExportsRef.current.delete(msg.requestId);
          exp.resolve(msg.svg);
        }
        return;
      }
      if (msg.kind === 'error') {
        const exp = pendingSvgExportsRef.current.get(msg.requestId);
        if (exp) {
          pendingSvgExportsRef.current.delete(msg.requestId);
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
      setError(err.message || 'Engraving worker failed.');
      for (const [, exp] of pendingSvgExportsRef.current) {
        exp.reject(new Error(err.message || 'Engraving worker failed.'));
      }
      pendingSvgExportsRef.current.clear();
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
      for (const [, exp] of pendingSvgExportsRef.current) {
        exp.reject(new Error('Engraving worker terminated.'));
      }
      pendingSvgExportsRef.current.clear();
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [spawnWorker]);

  useHiddenTabTrim(() => {
    if (workerRef.current && !busyRef.current && pendingSvgExportsRef.current.size === 0) {
      syncedImageKeyRef.current = '';
      workerRef.current.postMessage({ type: 'trim-cache' } satisfies EngravingWorkerRequest);
    }
  });

  // Stroke geometry key (separate from `printWidthIn` and `medium`, which only affect fragility preflight)
  const strokeKey = JSON.stringify({
    pattern: params.pattern,
    lineSpacing: params.lineSpacing,
    minWidthRatio: params.minWidthRatio,
    maxWidthRatio: params.maxWidthRatio,
    angleDeg: params.angleDeg,
    waveAmplitude: params.waveAmplitude,
    waveFrequency: params.waveFrequency,
    crossHatchThreshold: params.crossHatchThreshold,
    enableSecondaryPass: params.enableSecondaryPass,
    gamma: params.gamma,
    contrast: params.contrast,
    invertTone: params.invertTone,
    focusX: params.focusX,
    focusY: params.focusY,
    spiralMode: params.spiralMode,
    flowSmoothRadius: params.flowSmoothRadius,
    voronoiIterations: params.voronoiIterations,
    guillocheStyle: params.guillocheStyle,
    guillocheStrands: params.guillocheStrands,
    guillocheLobes: params.guillocheLobes,
    guillochePhaseMod: params.guillochePhaseMod,
  });

  const preflightKey = `${params.printWidthIn}|${params.medium}`;

  useEffect(() => {
    if (imageVersion <= 0) return;
    const canvas = sourceCanvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;

    const isHighRes = Math.max(canvas.width, canvas.height) > HIGH_RES_PROXY_THRESHOLD;
    const isPreflightOnly =
      prevStrokeKeyRef.current === `${imageVersion}|${strokeKey}` &&
      syncedImageKeyRef.current === `${imageVersion}|${canvas.width}x${canvas.height}`;
    prevStrokeKeyRef.current = `${imageVersion}|${strokeKey}`;

    const dispatch = (proxy: boolean) => {
      const c = sourceCanvasRef.current;
      if (!c || c.width === 0 || c.height === 0) return;
      const reqId = ++reqIdRef.current;
      latestGenReqIdRef.current = reqId;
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
          // Zero-copy transfer: imgData.data owns a fresh unshared ArrayBuffer
          pixels = imgData.data;
          transfers.push(pixels.buffer);
          syncedImageKeyRef.current = imgKey;
        }

        busyRef.current = true;
        busyIsFullHighResRef.current = !proxy && isHighRes && !isPreflightOnly;
        busyStartedAtRef.current = performance.now();

        const msg: EngravingWorkerRequest = {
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
          const res = generateEngraving(imgData.data, c.width, c.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Engraving generation failed.');
        } finally {
          setIsProcessing(false);
        }
      }
    };

    const scheduleJob = (proxy: boolean) => {
      const worker = workerRef.current;
      if (worker && busyRef.current) {
        if (
          busyIsFullHighResRef.current &&
          pendingSvgExportsRef.current.size === 0 &&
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

    if (isHighRes && !isPreflightOnly && workerRef.current) {
      const proxyTimer = window.setTimeout(() => scheduleJob(true), 25);
      const fullTimer = window.setTimeout(() => scheduleJob(false), 200);
      return () => {
        window.clearTimeout(proxyTimer);
        window.clearTimeout(fullTimer);
      };
    }

    const timer = window.setTimeout(() => scheduleJob(false), 25);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, strokeKey, preflightKey, spawnWorker]);

  const exportSvgAsync = useCallback(
    (
      fallbackResult: EngravingResult | null,
      options: {
        inkHex: string;
        paperHex: string;
        includeBackground: boolean;
        mirrored: boolean;
        physicalWidthMm: number;
      }
    ): Promise<string> => {
      const worker = workerRef.current;
      if (!worker) {
        if (!fallbackResult) return Promise.reject(new Error('No engraving result available.'));
        return Promise.resolve(buildEngravingSvg(fallbackResult, options));
      }
      const reqId = ++reqIdRef.current;
      return new Promise((resolve, reject) => {
        pendingSvgExportsRef.current.set(reqId, { resolve, reject });
        const msg: EngravingWorkerRequest = {
          type: 'export-svg',
          requestId: reqId,
          options,
        };
        worker.postMessage(msg);
      });
    },
    []
  );

  return { result, progress, isProcessing, error, exportSvgAsync };
}
