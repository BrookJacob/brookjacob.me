/**
 * Two-tier React hook wrapping the Halftone Web Worker.
 *
 * - Heavy tier (worker, debounced): regenerates Float32Array dot geometry while caching
 *   source pixels + Float64Array summed-area tables inside the worker per `imageVersion`.
 * - Spectral K-M compositing helper: `compositeSpectralAsync()` executes offscreen dot
 *   rasterization and 16-band Kubelka-Munk compositing off the main thread.
 * - Export helper: `generateForExport()` runs on the worker without mutating live preview state.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  generateDotMatrix,
  type ChannelKey,
  type DotGeometryParams,
  type DotMatrixResult,
} from '../lib/rgbDotMatrix';
import type {
  RgbDotMatrixWorkerRequest,
  RgbDotMatrixWorkerResponse,
} from '../workers/rgbDotMatrix.worker';
import { useHiddenTabTrim } from './useHiddenTabTrim';

export interface UseRgbDotMatrixWorkerParams {
  sourceCanvasRef: RefObject<HTMLCanvasElement | null>;
  imageVersion: number;
  geometryParams: DotGeometryParams;
}

export interface SpectralCompositeRequest {
  result: DotMatrixResult;
  substrateHex: string;
  inkColors: Record<ChannelKey, string>;
  inkThickness: number;
  alphaEnabled: boolean;
  opacityPercent: number;
}

export const useRgbDotMatrixWorker = ({
  sourceCanvasRef,
  imageVersion,
  geometryParams,
}: UseRgbDotMatrixWorkerParams) => {
  const [result, setResult] = useState<DotMatrixResult | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  const workerRef = useRef<Worker | null>(null);
  const previewReqIdRef = useRef<number>(0);
  const nextReqIdRef = useRef<number>(1);
  const previewBusyRef = useRef<boolean>(false);
  const pendingPreviewRef = useRef<(() => void) | null>(null);
  const syncedImageKeyRef = useRef<string>('');
  const geometryIdMapRef = useRef<WeakMap<DotMatrixResult, number>>(new WeakMap());
  const nextGeometryIdRef = useRef<number>(1);
  const syncedSpectralGeomIdRef = useRef<number>(-1);
  const spectralBusyRef = useRef<boolean>(false);
  const queuedSpectralRef = useRef<{
    req: SpectralCompositeRequest;
    resolve: (res: { width: number; height: number; rgba: Uint8ClampedArray } | null) => void;
  } | null>(null);
  const pendingExportsRef = useRef<Map<number, (res: DotMatrixResult) => void>>(new Map());
  const pendingSpectralRef = useRef<
    Map<number, (res: { width: number; height: number; rgba: Uint8ClampedArray } | null) => void>
  >(new Map());

  useEffect(() => {
    if (typeof Worker === 'undefined') return;

    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('../workers/rgbDotMatrix.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      return;
    }

    const flushPendingPreview = () => {
      const next = pendingPreviewRef.current;
      pendingPreviewRef.current = null;
      if (next) next();
    };

    const dispatchSpectralNow = (
      req: SpectralCompositeRequest,
      resolve: (res: { width: number; height: number; rgba: Uint8ClampedArray } | null) => void
    ) => {
      const activeWorker = workerRef.current;
      if (!activeWorker) {
        resolve(null);
        return;
      }
      let geomId = geometryIdMapRef.current.get(req.result);
      if (geomId === undefined) {
        geomId = nextGeometryIdRef.current++;
        geometryIdMapRef.current.set(req.result, geomId);
      }
      const needsResult = syncedSpectralGeomIdRef.current !== geomId;
      if (needsResult) {
        syncedSpectralGeomIdRef.current = geomId;
      }
      spectralBusyRef.current = true;
      const requestId = nextReqIdRef.current++;
      pendingSpectralRef.current.set(requestId, resolve);
      const msg: RgbDotMatrixWorkerRequest = {
        type: 'composite-spectral',
        requestId,
        geometryId: geomId,
        result: needsResult ? req.result : undefined,
        substrateHex: req.substrateHex,
        inkColors: req.inkColors,
        inkThickness: req.inkThickness,
        alphaEnabled: req.alphaEnabled,
        opacityPercent: req.opacityPercent,
      };
      activeWorker.postMessage(msg);
    };

    const flushQueuedSpectral = () => {
      const queued = queuedSpectralRef.current;
      queuedSpectralRef.current = null;
      if (queued) {
        dispatchSpectralNow(queued.req, queued.resolve);
      }
    };

    worker.onmessage = (event: MessageEvent<RgbDotMatrixWorkerResponse>) => {
      const msg = event.data;

      if (msg.type === 'spectral-composited') {
        spectralBusyRef.current = false;
        const resolver = pendingSpectralRef.current.get(msg.requestId);
        if (resolver) {
          pendingSpectralRef.current.delete(msg.requestId);
          resolver({ width: msg.width, height: msg.height, rgba: msg.rgba });
        }
        flushQueuedSpectral();
        return;
      }

      if (msg.type === 'spectral-unsupported') {
        spectralBusyRef.current = false;
        const resolver = pendingSpectralRef.current.get(msg.requestId);
        if (resolver) {
          pendingSpectralRef.current.delete(msg.requestId);
          resolver(null);
        }
        flushQueuedSpectral();
        return;
      }

      if (msg.type !== 'generated') return;

      const exportResolver = pendingExportsRef.current.get(msg.requestId);
      if (exportResolver) {
        pendingExportsRef.current.delete(msg.requestId);
        exportResolver(msg.result);
        return;
      }

      previewBusyRef.current = false;
      if (msg.requestId === previewReqIdRef.current) {
        geometryIdMapRef.current.set(msg.result, nextGeometryIdRef.current++);
        setResult(msg.result);
        if (!pendingPreviewRef.current) setIsProcessing(false);
      }
      flushPendingPreview();
    };

    worker.onerror = () => {
      previewBusyRef.current = false;
      spectralBusyRef.current = false;
      syncedSpectralGeomIdRef.current = -1;
      setIsProcessing(false);
      if (queuedSpectralRef.current) {
        queuedSpectralRef.current.resolve(null);
        queuedSpectralRef.current = null;
      }
      for (const [, res] of pendingSpectralRef.current) res(null);
      pendingSpectralRef.current.clear();
      flushPendingPreview();
    };

    syncedImageKeyRef.current = '';
    syncedSpectralGeomIdRef.current = -1;
    workerRef.current = worker;

    return () => {
      previewReqIdRef.current = -1;
      previewBusyRef.current = false;
      spectralBusyRef.current = false;
      pendingPreviewRef.current = null;
      pendingExportsRef.current.clear();
      if (queuedSpectralRef.current) {
        queuedSpectralRef.current.resolve(null);
        queuedSpectralRef.current = null;
      }
      for (const [, res] of pendingSpectralRef.current) res(null);
      pendingSpectralRef.current.clear();
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  useHiddenTabTrim(() => {
    if (
      workerRef.current &&
      !previewBusyRef.current &&
      !spectralBusyRef.current &&
      pendingExportsRef.current.size === 0 &&
      pendingSpectralRef.current.size === 0
    ) {
      syncedImageKeyRef.current = '';
      syncedSpectralGeomIdRef.current = -1;
      workerRef.current.postMessage({ type: 'trim-cache' } satisfies RgbDotMatrixWorkerRequest);
    }
  });

  // Stable serialized key covering nested `angles` object cleanly
  const paramsKey = JSON.stringify(geometryParams);
  const latestParamsRef = useRef<DotGeometryParams>(geometryParams);
  latestParamsRef.current = geometryParams;

  useEffect(() => {
    if (imageVersion === 0) return;

    const dispatchPreview = () => {
      const canvas = sourceCanvasRef.current;
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;

      const width = canvas.width;
      const height = canvas.height;
      const params = latestParamsRef.current;

      const worker = workerRef.current;
      if (worker) {
        const imgKey = `${imageVersion}|${width}x${height}`;
        const needsPixels = syncedImageKeyRef.current !== imgKey;
        let pixels: Uint8ClampedArray | undefined;
        const transfers: Transferable[] = [];
        if (needsPixels) {
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          const imgData = ctx.getImageData(0, 0, width, height);
          // Zero-copy transfer: imgData.data owns a fresh unshared ArrayBuffer
          pixels = imgData.data;
          transfers.push(pixels.buffer);
          syncedImageKeyRef.current = imgKey;
        }

        previewBusyRef.current = true;
        const requestId = nextReqIdRef.current++;
        previewReqIdRef.current = requestId;
        setIsProcessing(true);
        const msg: RgbDotMatrixWorkerRequest = {
          type: 'generate',
          requestId,
          imageVersion,
          pixels,
          width,
          height,
          params,
        };
        worker.postMessage(msg, transfers);
      } else {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        const imgData = ctx.getImageData(0, 0, width, height);
        setIsProcessing(true);
        const generated = generateDotMatrix(imgData.data, width, height, params);
        setResult(generated);
        setIsProcessing(false);
      }
    };

    const timer = window.setTimeout(() => {
      if (workerRef.current && previewBusyRef.current) {
        pendingPreviewRef.current = dispatchPreview;
        setIsProcessing(true);
      } else {
        dispatchPreview();
      }
    }, 25);

    return () => window.clearTimeout(timer);
  }, [sourceCanvasRef, imageVersion, paramsKey]);

  const compositeSpectralAsync = useCallback(
    (
      req: SpectralCompositeRequest
    ): Promise<{ width: number; height: number; rgba: Uint8ClampedArray } | null> => {
      const worker = workerRef.current;
      if (!worker || typeof OffscreenCanvas === 'undefined') {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        if (spectralBusyRef.current) {
          // Latest-wins coalescing: supersede any queued spectral frame while one is running
          if (queuedSpectralRef.current) {
            queuedSpectralRef.current.resolve(null);
          }
          queuedSpectralRef.current = { req, resolve };
          return;
        }
        let geomId = geometryIdMapRef.current.get(req.result);
        if (geomId === undefined) {
          geomId = nextGeometryIdRef.current++;
          geometryIdMapRef.current.set(req.result, geomId);
        }
        const needsResult = syncedSpectralGeomIdRef.current !== geomId;
        if (needsResult) {
          syncedSpectralGeomIdRef.current = geomId;
        }
        spectralBusyRef.current = true;
        const requestId = nextReqIdRef.current++;
        pendingSpectralRef.current.set(requestId, resolve);
        const msg: RgbDotMatrixWorkerRequest = {
          type: 'composite-spectral',
          requestId,
          geometryId: geomId,
          result: needsResult ? req.result : undefined,
          substrateHex: req.substrateHex,
          inkColors: req.inkColors,
          inkThickness: req.inkThickness,
          alphaEnabled: req.alphaEnabled,
          opacityPercent: req.opacityPercent,
        };
        worker.postMessage(msg);
      });
    },
    []
  );

  const generateForExport = useCallback(
    (
      pixels: Uint8ClampedArray,
      width: number,
      height: number,
      params: DotGeometryParams
    ): Promise<DotMatrixResult> => {
      const worker = workerRef.current;
      if (!worker) {
        return Promise.resolve(generateDotMatrix(pixels, width, height, params));
      }

      const copy = new Uint8ClampedArray(pixels);
      const requestId = nextReqIdRef.current++;
      return new Promise<DotMatrixResult>((resolve) => {
        pendingExportsRef.current.set(requestId, resolve);
        const msg: RgbDotMatrixWorkerRequest = {
          type: 'generate',
          requestId,
          pixels: copy,
          width,
          height,
          params,
        };
        worker.postMessage(msg, [copy.buffer]);
      });
    },
    []
  );

  return {
    result,
    isProcessing,
    generateForExport,
    compositeSpectralAsync,
  };
};
