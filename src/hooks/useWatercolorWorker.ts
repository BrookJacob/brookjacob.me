import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  WatercolorParams,
  WatercolorProgressFrame,
  WatercolorResult,
} from '../lib/watercolorTypesAndComposite';
import {
  replayWatercolorTouchUpOps,
  type WatercolorTouchUpHistoryEntry,
  type WatercolorTouchUpOp,
  type WatercolorWorkingSurface,
} from '../lib/watercolorTouchUp';
import type {
  WatercolorWorkerRequest,
  WatercolorWorkerResponse,
} from '../workers/watercolor.worker';
import { useHiddenTabTrim } from './useHiddenTabTrim';

const HIGH_RES_PROXY_THRESHOLD = 1100;
const PROXY_MAX_DIM = 860;

function captureDownsampledPixels(
  canvas: HTMLCanvasElement,
  maxDim: number,
  scratchRef: React.MutableRefObject<HTMLCanvasElement | null>
): { width: number; height: number; pixels: Uint8ClampedArray } | null {
  const longest = Math.max(canvas.width, canvas.height);
  const scale = longest > maxDim ? maxDim / longest : 1;
  const dstW = Math.max(1, Math.round(canvas.width * scale));
  const dstH = Math.max(1, Math.round(canvas.height * scale));
  if (!scratchRef.current) scratchRef.current = document.createElement('canvas');
  const off = scratchRef.current;
  if (off.width !== dstW) off.width = dstW;
  if (off.height !== dstH) off.height = dstH;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.clearRect(0, 0, dstW, dstH);
  ctx.drawImage(canvas, 0, 0, dstW, dstH);
  return { width: dstW, height: dstH, pixels: ctx.getImageData(0, 0, dstW, dstH).data };
}

export function useWatercolorWorker(
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageVersion: number,
  params: WatercolorParams
) {
  const [result, setResult] = useState<WatercolorResult | null>(null);
  const [progress, setProgress] = useState<WatercolorProgressFrame | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const proxyWorkerRef = useRef<Worker | null>(null);
  const proxyScratchRef = useRef<HTMLCanvasElement | null>(null);

  const reqIdRef = useRef(0);
  const latestGenReqIdRef = useRef(0);
  const latestProxyReqIdRef = useRef(0);
  const latestFinishedFullRef = useRef(0);

  const busyRef = useRef(false);
  const pendingFullRef = useRef<(() => void) | null>(null);
  const syncedFullKeyRef = useRef('');

  const proxyBusyRef = useRef(false);
  const pendingProxyRef = useRef<(() => void) | null>(null);
  const syncedProxyKeyRef = useRef('');

  const pendingReplaysRef = useRef<
    Map<
      number,
      {
        resolve: (res: {
          surface: WatercolorWorkingSurface;
          history: WatercolorTouchUpHistoryEntry[];
        }) => void;
        reject: (err: Error) => void;
      }
    >
  >(new Map());

  const spawnFullWorker = useCallback((): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    const worker = new Worker(
      new URL('../workers/watercolor.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const flushPending = () => {
      const next = pendingFullRef.current;
      pendingFullRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<WatercolorWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === 'replay-result') {
        const rep = pendingReplaysRef.current.get(msg.requestId);
        if (rep) {
          pendingReplaysRef.current.delete(msg.requestId);
          rep.resolve({ surface: msg.surface, history: msg.history });
        }
        return;
      }
      if (msg.kind === 'error') {
        const rep = pendingReplaysRef.current.get(msg.requestId);
        if (rep) {
          pendingReplaysRef.current.delete(msg.requestId);
          rep.reject(new Error(msg.error));
          return;
        }
      }
      if (msg.kind === 'progress') {
        if (msg.requestId === latestGenReqIdRef.current) setProgress(msg.progress);
        return;
      }
      busyRef.current = false;
      if (msg.requestId === latestGenReqIdRef.current) {
        latestFinishedFullRef.current = msg.requestId;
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
      setProgress(null);
      setIsProcessing(false);
      setError(err.message || 'Watercolor worker failed.');
      for (const [, rep] of pendingReplaysRef.current) {
        rep.reject(new Error(err.message || 'Watercolor worker failed.'));
      }
      pendingReplaysRef.current.clear();
      flushPending();
    };
    syncedFullKeyRef.current = '';
    workerRef.current = worker;
    return worker;
  }, []);

  const ensureProxyWorker = useCallback((): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    if (proxyWorkerRef.current) return proxyWorkerRef.current;
    const worker = new Worker(
      new URL('../workers/watercolor.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const flushProxy = () => {
      const next = pendingProxyRef.current;
      pendingProxyRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<WatercolorWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === 'progress') {
        if (
          msg.requestId === latestProxyReqIdRef.current &&
          msg.requestId > latestFinishedFullRef.current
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
      syncedProxyKeyRef.current = '';
      flushProxy();
    };
    syncedProxyKeyRef.current = '';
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
      for (const [, rep] of pendingReplaysRef.current) {
        rep.reject(new Error('Watercolor worker terminated.'));
      }
      pendingReplaysRef.current.clear();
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
      syncedProxyKeyRef.current = '';
    }
    if (proxyScratchRef.current) {
      proxyScratchRef.current.width = 0;
      proxyScratchRef.current.height = 0;
      proxyScratchRef.current = null;
    }
    if (workerRef.current && !busyRef.current && pendingReplaysRef.current.size === 0) {
      syncedFullKeyRef.current = '';
      workerRef.current.postMessage({ type: 'trim-cache' } satisfies WatercolorWorkerRequest);
    }
  });

  const paramsKey = useMemo(() => JSON.stringify(params), [params]);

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
      const needsPixels = syncedProxyKeyRef.current !== imgKey;
      let pixels: Uint8ClampedArray | undefined;
      let sendW = c.width;
      let sendH = c.height;
      const transfers: Transferable[] = [];
      if (needsPixels) {
        const down = captureDownsampledPixels(c, PROXY_MAX_DIM, proxyScratchRef);
        if (!down) return;
        pixels = down.pixels;
        sendW = down.width;
        sendH = down.height;
        transfers.push(pixels.buffer);
        syncedProxyKeyRef.current = imgKey;
      } else {
        const scale = Math.max(c.width, c.height) > PROXY_MAX_DIM ? PROXY_MAX_DIM / Math.max(c.width, c.height) : 1;
        sendW = Math.max(1, Math.round(c.width * scale));
        sendH = Math.max(1, Math.round(c.height * scale));
      }

      proxyBusyRef.current = true;
      pWorker.postMessage(
        {
          type: 'generate',
          requestId: reqId,
          imageVersion,
          width: sendW,
          height: sendH,
          pixels,
          params,
          proxy: true,
          proxyMaxDim: PROXY_MAX_DIM,
        } satisfies WatercolorWorkerRequest,
        transfers
      );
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
        const needsPixels = syncedFullKeyRef.current !== imgKey;
        let pixels: Uint8ClampedArray | undefined;
        const transfers: Transferable[] = [];
        if (needsPixels) {
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          pixels = ctx.getImageData(0, 0, c.width, c.height).data;
          transfers.push(pixels.buffer);
          syncedFullKeyRef.current = imgKey;
        }
        busyRef.current = true;
        worker.postMessage(
          {
            type: 'generate',
            requestId: reqId,
            imageVersion,
            width: c.width,
            height: c.height,
            pixels,
            params,
            proxy: false,
          } satisfies WatercolorWorkerRequest,
          transfers
        );
      } else {
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        const imgData = ctx.getImageData(0, 0, c.width, c.height);
        void import('../lib/watercolorEngine')
          .then(({ generateWatercolor }) => {
            if (reqId !== latestGenReqIdRef.current) return;
            setResult(generateWatercolor(imgData.data, c.width, c.height, params));
            setError(null);
          })
          .catch((err) => {
            if (reqId !== latestGenReqIdRef.current) return;
            setError(err instanceof Error ? err.message : 'Watercolor synthesis failed.');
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
      if (workerRef.current && busyRef.current) {
        pendingFullRef.current = dispatchFull;
        setIsProcessing(true);
      } else {
        dispatchFull();
      }
    };

    if (isHighRes && workerRef.current) {
      const pTimer = window.setTimeout(scheduleProxy, 30);
      const fTimer = window.setTimeout(scheduleFull, 210);
      return () => {
        window.clearTimeout(pTimer);
        window.clearTimeout(fTimer);
      };
    }

    const timer = window.setTimeout(scheduleFull, 30);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, paramsKey, ensureProxyWorker]);

  const replayTouchUpOpsAsync = useCallback(
    (
      baseResult: WatercolorResult,
      ops: WatercolorTouchUpOp[],
      activeParams: WatercolorParams
    ): Promise<{
      surface: WatercolorWorkingSurface;
      history: WatercolorTouchUpHistoryEntry[];
    }> => {
      const worker = workerRef.current;
      if (!worker) {
        return Promise.resolve(replayWatercolorTouchUpOps(baseResult, ops, activeParams));
      }
      const reqId = ++reqIdRef.current;
      return new Promise((resolve, reject) => {
        pendingReplaysRef.current.set(reqId, { resolve, reject });
        worker.postMessage({
          type: 'replay-touchup',
          requestId: reqId,
          baseResult,
          ops,
          params: activeParams,
        } satisfies WatercolorWorkerRequest);
      });
    },
    []
  );

  return {
    result,
    progress,
    isProcessing,
    error,
    replayTouchUpOpsAsync,
  };
}
