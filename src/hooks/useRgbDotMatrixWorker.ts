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

    worker.onmessage = (event: MessageEvent<RgbDotMatrixWorkerResponse>) => {
      const msg = event.data;

      if (msg.type === 'spectral-composited') {
        const resolver = pendingSpectralRef.current.get(msg.requestId);
        if (resolver) {
          pendingSpectralRef.current.delete(msg.requestId);
          resolver({ width: msg.width, height: msg.height, rgba: msg.rgba });
        }
        return;
      }

      if (msg.type === 'spectral-unsupported') {
        const resolver = pendingSpectralRef.current.get(msg.requestId);
        if (resolver) {
          pendingSpectralRef.current.delete(msg.requestId);
          resolver(null);
        }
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
        setResult(msg.result);
        if (!pendingPreviewRef.current) setIsProcessing(false);
      }
      flushPendingPreview();
    };

    worker.onerror = () => {
      previewBusyRef.current = false;
      setIsProcessing(false);
      for (const [, res] of pendingSpectralRef.current) res(null);
      pendingSpectralRef.current.clear();
      flushPendingPreview();
    };

    syncedImageKeyRef.current = '';
    workerRef.current = worker;

    return () => {
      previewReqIdRef.current = -1;
      previewBusyRef.current = false;
      pendingPreviewRef.current = null;
      pendingExportsRef.current.clear();
      for (const [, res] of pendingSpectralRef.current) res(null);
      pendingSpectralRef.current.clear();
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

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
          pixels = new Uint8ClampedArray(imgData.data);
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
      const requestId = nextReqIdRef.current++;
      return new Promise((resolve) => {
        pendingSpectralRef.current.set(requestId, resolve);
        const msg: RgbDotMatrixWorkerRequest = {
          type: 'composite-spectral',
          requestId,
          result: req.result,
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
