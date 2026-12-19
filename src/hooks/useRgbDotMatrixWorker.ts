/**
 * Two-tier React hook wrapping the RGB Dot Matrix Web Worker.
 *
 * - Heavy tier (worker, debounced): regenerates Float32Array dot geometry when
 *   source image or geometry params change.
 * - Fast tier (instant main thread): caller repaints from cached `result` when
 *   only viewMode, blendMode, alphaEnabled, opacityPercent, or polarity change.
 * - Export helper: `generateForExport()` runs on the worker without mutating
 *   live preview state so native-resolution exports never stall the UI.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  generateDotMatrix,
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
  const pendingExportsRef = useRef<Map<number, (res: DotMatrixResult) => void>>(new Map());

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

    worker.onmessage = (event: MessageEvent<RgbDotMatrixWorkerResponse>) => {
      const msg = event.data;
      if (msg.type !== 'generated') return;

      const exportResolver = pendingExportsRef.current.get(msg.requestId);
      if (exportResolver) {
        pendingExportsRef.current.delete(msg.requestId);
        exportResolver(msg.result);
        return;
      }

      if (msg.requestId !== previewReqIdRef.current) return;
      setResult(msg.result);
      setIsProcessing(false);
    };

    worker.onerror = () => {
      setIsProcessing(false);
    };

    workerRef.current = worker;

    return () => {
      previewReqIdRef.current = -1;
      pendingExportsRef.current.clear();
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  const {
    gridSpacing,
    scaleFactor,
    minRadius,
    maxRadius,
    allowOverlap,
    gamma,
    dotShape,
    samplingMode,
    subsampleEnabled,
  } = geometryParams;

  // Dispatch debounced geometry generation whenever source or geometry params change
  useEffect(() => {
    if (imageVersion === 0) return;

    const timer = window.setTimeout(() => {
      const canvas = sourceCanvasRef.current;
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const width = canvas.width;
      const height = canvas.height;
      const imgData = ctx.getImageData(0, 0, width, height);
      const pixels = new Uint8ClampedArray(imgData.data);
      const params: DotGeometryParams = {
        gridSpacing,
        scaleFactor,
        minRadius,
        maxRadius,
        allowOverlap,
        gamma,
        dotShape,
        samplingMode,
        subsampleEnabled,
      };

      const worker = workerRef.current;
      if (worker) {
        const requestId = nextReqIdRef.current++;
        previewReqIdRef.current = requestId;
        setIsProcessing(true);
        const msg: RgbDotMatrixWorkerRequest = {
          type: 'generate',
          requestId,
          pixels,
          width,
          height,
          params,
        };
        worker.postMessage(msg, [pixels.buffer]);
      } else {
        setIsProcessing(true);
        const generated = generateDotMatrix(pixels, width, height, params);
        setResult(generated);
        setIsProcessing(false);
      }
    }, 35);

    return () => window.clearTimeout(timer);
  }, [
    sourceCanvasRef,
    imageVersion,
    gridSpacing,
    scaleFactor,
    minRadius,
    maxRadius,
    allowOverlap,
    gamma,
    dotShape,
    samplingMode,
    subsampleEnabled,
  ]);

  /** Compute dot geometry for an arbitrary RGBA buffer without mutating preview state. */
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
  };
};
