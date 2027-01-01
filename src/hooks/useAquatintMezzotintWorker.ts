import { useCallback, useEffect, useRef, useState } from 'react';
import {
  generateAquatintMezzotint,
  renderIntaglioPreviewRgba,
  type AquatintMezzotintParams,
  type AquatintMezzotintResult,
  type IntaglioRenderOptions,
} from '../lib/aquatintMezzotint';
import type {
  AquatintProgressFrame,
  AquatintWorkerRequest,
  AquatintWorkerResponse,
} from '../workers/aquatintMezzotint.worker';
import { useHiddenTabTrim } from './useHiddenTabTrim';

const HIGH_RES_PROXY_THRESHOLD = 1200;
const PROXY_MAX_DIM = 960;
const FULL_RES_ABORT_MS = 300;

export function useAquatintMezzotintWorker(
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageVersion: number,
  params: AquatintMezzotintParams
) {
  const [result, setResult] = useState<AquatintMezzotintResult | null>(null);
  const [progress, setProgress] = useState<AquatintProgressFrame | null>(null);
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
  const pendingPreviewRef = useRef<
    Map<
      number,
      {
        resolve: (res: { width: number; height: number; rgba: Uint8ClampedArray } | null) => void;
      }
    >
  >(new Map());

  const spawnWorker = useCallback((): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    const worker = new Worker(
      new URL('../workers/aquatintMezzotint.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const flushPending = () => {
      const next = pendingRef.current;
      pendingRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<AquatintWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === 'preview-rgba') {
        const p = pendingPreviewRef.current.get(msg.requestId);
        if (p) {
          pendingPreviewRef.current.delete(msg.requestId);
          p.resolve({ width: msg.width, height: msg.height, rgba: msg.rgba });
        }
        return;
      }
      if (msg.kind === 'error') {
        const p = pendingPreviewRef.current.get(msg.requestId);
        if (p) {
          pendingPreviewRef.current.delete(msg.requestId);
          p.resolve(null);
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
      setError(err.message || 'Aquatint worker failed.');
      for (const [, p] of pendingPreviewRef.current) p.resolve(null);
      pendingPreviewRef.current.clear();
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
      for (const [, p] of pendingPreviewRef.current) p.resolve(null);
      pendingPreviewRef.current.clear();
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [spawnWorker]);

  useHiddenTabTrim(() => {
    if (workerRef.current && !busyRef.current && pendingPreviewRef.current.size === 0) {
      syncedImageKeyRef.current = '';
      workerRef.current.postMessage({ type: 'trim-cache' } satisfies AquatintWorkerRequest);
    }
  });

  // Only re-run plate etching / rocker simulation when plate geometry fields change.
  // Ink/paper hex, plate tone, wipe streaks, paper tooth, platemark, plate width, and mordant schedule update instantaneously on the main thread.
  const plateKey = JSON.stringify({
    process: params.process,
    biteSteps: params.biteSteps,
    stepSharpness: params.stepSharpness,
    grainSize: params.grainSize,
    rosinCoverage: params.rosinCoverage,
    foulBite: params.foulBite,
    rockerPasses: params.rockerPasses,
    rockerPitch: params.rockerPitch,
    burnishSoftness: params.burnishSoftness,
    toneSmoothing: params.toneSmoothing,
    contrast: params.contrast,
    gamma: params.gamma,
    invertTone: params.invertTone,
    seed: params.seed,
  });

  useEffect(() => {
    if (imageVersion <= 0) return;
    const canvas = sourceCanvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;

    const isHighRes = Math.max(canvas.width, canvas.height) > HIGH_RES_PROXY_THRESHOLD;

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
        busyIsFullHighResRef.current = !proxy && isHighRes;
        busyStartedAtRef.current = performance.now();

        const msg: AquatintWorkerRequest = {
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
          const res = generateAquatintMezzotint(imgData.data, c.width, c.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Intaglio plate generation failed.');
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
  }, [sourceCanvasRef, imageVersion, plateKey, spawnWorker]);

  const renderPreviewAsync = useCallback(
    (
      fallbackResult: AquatintMezzotintResult | null,
      options: IntaglioRenderOptions
    ): Promise<{ width: number; height: number; rgba: Uint8ClampedArray } | null> => {
      const worker = workerRef.current;
      if (!worker) {
        if (!fallbackResult || fallbackResult.width === 0) return Promise.resolve(null);
        const rgba = renderIntaglioPreviewRgba(fallbackResult, options);
        return Promise.resolve({ width: fallbackResult.width, height: fallbackResult.height, rgba });
      }
      const reqId = ++reqIdRef.current;
      return new Promise((resolve) => {
        pendingPreviewRef.current.set(reqId, { resolve });
        const msg: AquatintWorkerRequest = {
          type: 'render-preview',
          requestId: reqId,
          options,
        };
        worker.postMessage(msg);
      });
    },
    []
  );

  return { result, progress, isProcessing, error, renderPreviewAsync };
}
