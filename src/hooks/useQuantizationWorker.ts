import { useEffect, useRef, useState, useMemo, type RefObject } from 'react';
import {
  buildLabBuffer,
  findNearDuplicatePairs,
  mergeSwatchPair,
  mergeAllNearDuplicateSwatches,
  NEAR_DUPLICATE_DELTA_E,
  type ColorSwatch,
  type ColorSpaceMode,
} from '../lib/colorMath';
import { cleanLabelMap, quantizeImage } from '../lib/quantization';
import type {
  QuantizeWorkerRequest,
  QuantizeWorkerResponse,
} from '../workers/quantize.worker';

export interface UseQuantizationWorkerParams {
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  outputCanvasRef: RefObject<HTMLCanvasElement>;
  paletteSize: number;
  speckleCleanup: number;
  motherMix: number;
  motherHex: string;
  pinnedColors: string[];
  colorSpace: ColorSpaceMode;
  imageVersion: number;
  currentStep: number;
  setCurrentStep: React.Dispatch<React.SetStateAction<number>>;
  isCumulativeMode: boolean;
}

export const useQuantizationWorker = ({
  originalCanvasRef,
  outputCanvasRef,
  paletteSize,
  speckleCleanup,
  motherMix,
  motherHex,
  pinnedColors,
  colorSpace,
  imageVersion,
  currentStep,
  setCurrentStep,
  isCumulativeMode,
}: UseQuantizationWorkerParams) => {
  const [swatches, setSwatches] = useState<ColorSwatch[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [hasOutput, setHasOutput] = useState<boolean>(false);

  const workerRef = useRef<Worker | null>(null);
  const syncLabCacheRef = useRef<{ imageVersion: number; buffer: Float32Array } | null>(null);
  const quantizeRequestIdRef = useRef<number>(0);
  const cleanupRequestIdRef = useRef<number>(0);

  const currentStepRef = useRef<number>(currentStep);
  const isCumulativeModeRef = useRef<boolean>(isCumulativeMode);
  const speckleCleanupRef = useRef<number>(speckleCleanup);
  currentStepRef.current = currentStep;
  isCumulativeModeRef.current = isCumulativeMode;
  speckleCleanupRef.current = speckleCleanup;

  const clusterAssignmentsRef = useRef<{
    rawIndices: Uint8Array;
    indices: Uint8Array;
    swatches: ColorSwatch[];
    width: number;
    height: number;
  } | null>(null);

  // Fast Pass Output Renderer: Renders cached cluster indices in ~1-2ms without re-running K-Means
  const renderPassOutput = (
    step: number,
    cumulative: boolean,
    swatchesList: ColorSwatch[],
    indices: Uint8Array,
    width: number,
    height: number
  ) => {
    const procCanvas = outputCanvasRef.current;
    if (!procCanvas) return;
    const procCtx = procCanvas.getContext('2d');
    if (!procCtx) return;

    procCanvas.width = width;
    procCanvas.height = height;

    const outputImgData = procCtx.createImageData(width, height);
    const outData = outputImgData.data;

    const targetStep = Math.min(step, swatchesList.length);
    const stepSwatch = swatchesList.find((s) => s.inkPass === targetStep) || swatchesList[0];

    for (let p = 0, i = 0; p < indices.length; p++, i += 4) {
      const closestSwatch = swatchesList[indices[p]] || swatchesList[0];
      const pixelPass = closestSwatch.inkPass;

      if (cumulative) {
        if (pixelPass >= targetStep) {
          outData[i] = stepSwatch.r;
          outData[i + 1] = stepSwatch.g;
          outData[i + 2] = stepSwatch.b;
          outData[i + 3] = 255;
        } else {
          outData[i] = closestSwatch.r;
          outData[i + 1] = closestSwatch.g;
          outData[i + 2] = closestSwatch.b;
          outData[i + 3] = 255;
        }
      } else {
        if (pixelPass <= targetStep) {
          outData[i] = closestSwatch.r;
          outData[i + 1] = closestSwatch.g;
          outData[i + 2] = closestSwatch.b;
          outData[i + 3] = 255;
        } else {
          outData[i] = 250;
          outData[i + 1] = 248;
          outData[i + 2] = 245;
          outData[i + 3] = 255;
        }
      }
    }

    procCtx.putImageData(outputImgData, 0, 0);
    setHasOutput(true);
    setIsProcessing(false);
  };

  // Apply a completed quantization result (shared by worker responses and sync fallback)
  const applyQuantizeResult = (
    swatchesList: ColorSwatch[],
    rawIndices: Uint8Array,
    cleanedIndices: Uint8Array,
    width: number,
    height: number,
    resultCleanup: number
  ) => {
    const finalIndices =
      resultCleanup === speckleCleanupRef.current
        ? cleanedIndices
        : cleanLabelMap(rawIndices, width, height, swatchesList.length, speckleCleanupRef.current);

    clusterAssignmentsRef.current = {
      rawIndices,
      indices: finalIndices,
      swatches: swatchesList,
      width,
      height,
    };

    const clampedStep =
      swatchesList.length > 0
        ? Math.max(1, Math.min(currentStepRef.current, swatchesList.length))
        : currentStepRef.current;

    setSwatches(swatchesList);
    setCurrentStep(clampedStep);
    renderPassOutput(
      clampedStep,
      isCumulativeModeRef.current,
      swatchesList,
      finalIndices,
      width,
      height
    );
  };

  // Initialize quantization Web Worker once on mount and terminate on unmount
  useEffect(() => {
    if (typeof Worker === 'undefined') return;

    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('../workers/quantize.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      return;
    }

    worker.onmessage = (event: MessageEvent<QuantizeWorkerResponse>) => {
      const msg = event.data;

      if (msg.type === 'quantized') {
        if (msg.requestId !== quantizeRequestIdRef.current) return;
        cleanupRequestIdRef.current++;
        applyQuantizeResult(
          msg.swatches,
          msg.rawIndices,
          msg.indices,
          msg.width,
          msg.height,
          msg.speckleCleanup
        );
        return;
      }

      if (msg.type === 'cleaned') {
        if (msg.requestId !== cleanupRequestIdRef.current) return;
        const cached = clusterAssignmentsRef.current;
        if (!cached) return;
        cached.indices = msg.indices;
        renderPassOutput(
          currentStepRef.current,
          isCumulativeModeRef.current,
          cached.swatches,
          msg.indices,
          cached.width,
          cached.height
        );
      }
    };

    worker.onerror = () => {
      setIsProcessing(false);
    };

    workerRef.current = worker;

    return () => {
      quantizeRequestIdRef.current++;
      cleanupRequestIdRef.current++;
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Dispatch quantization to Web Worker (with sync fallback)
  const dispatchQuantize = () => {
    const origCanvas = originalCanvasRef.current;
    if (!origCanvas) return;

    const origCtx = origCanvas.getContext('2d');
    if (!origCtx) return;

    const width = origCanvas.width;
    const height = origCanvas.height;
    if (width <= 0 || height <= 0) return;

    setIsProcessing(true);
    const requestId = ++quantizeRequestIdRef.current;
    const imgData = origCtx.getImageData(0, 0, width, height);
    const pixels = new Uint8ClampedArray(imgData.data);

    const payload = {
      pixels,
      width,
      height,
      paletteSize,
      motherMix,
      motherHex,
      pinnedColors,
      colorSpace,
      speckleCleanup,
    };

    if (workerRef.current) {
      const message: QuantizeWorkerRequest = {
        type: 'quantize',
        requestId,
        imageVersion,
        ...payload,
      };
      workerRef.current.postMessage(message, [pixels.buffer]);
      return;
    }

    // Synchronous fallback if Web Workers are unavailable (with cached Float32Array Lab buffer)
    let labBuffer: Float32Array | undefined;
    if (colorSpace === 'lab') {
      const numPixels = width * height;
      const cached = syncLabCacheRef.current;
      if (cached && cached.imageVersion === imageVersion && cached.buffer.length === numPixels * 3) {
        labBuffer = cached.buffer;
      } else {
        labBuffer = buildLabBuffer(pixels, numPixels);
        syncLabCacheRef.current = { imageVersion, buffer: labBuffer };
      }
    }

    const result = quantizeImage({ ...payload, labBuffer });
    if (requestId !== quantizeRequestIdRef.current) return;
    applyQuantizeResult(
      result.swatches,
      result.rawIndices,
      result.indices,
      result.width,
      result.height,
      result.speckleCleanup
    );
  };

  const prevImmediateDepsRef = useRef({
    motherHex,
    pinnedColors,
    colorSpace,
    imageVersion,
  });

  // Re-run heavy K-Means clustering pipeline: immediate for discrete changes, debounced for slider drags
  useEffect(() => {
    if (imageVersion <= 0) return;

    const prev = prevImmediateDepsRef.current;
    const isImmediate =
      prev.imageVersion !== imageVersion ||
      prev.colorSpace !== colorSpace ||
      prev.motherHex !== motherHex ||
      prev.pinnedColors !== pinnedColors;

    prevImmediateDepsRef.current = { motherHex, pinnedColors, colorSpace, imageVersion };

    if (isImmediate) {
      dispatchQuantize();
      return;
    }

    const timer = window.setTimeout(() => {
      dispatchQuantize();
    }, 150);

    return () => window.clearTimeout(timer);
  }, [paletteSize, motherMix, motherHex, pinnedColors, colorSpace, imageVersion]);

  // Debounced label-map cleanup re-run when speckle cleanup slider changes (no K-Means re-run needed)
  useEffect(() => {
    if (!clusterAssignmentsRef.current) return;

    const timer = window.setTimeout(() => {
      const cached = clusterAssignmentsRef.current;
      if (!cached) return;

      const requestId = ++cleanupRequestIdRef.current;
      if (workerRef.current) {
        const rawCopy = new Uint8Array(cached.rawIndices);
        const message: QuantizeWorkerRequest = {
          type: 'cleanup',
          requestId,
          rawIndices: rawCopy,
          width: cached.width,
          height: cached.height,
          numLabels: cached.swatches.length,
          speckleCleanup,
        };
        workerRef.current.postMessage(message, [rawCopy.buffer]);
        return;
      }

      const cleaned = cleanLabelMap(
        cached.rawIndices,
        cached.width,
        cached.height,
        cached.swatches.length,
        speckleCleanup
      );
      cached.indices = cleaned;
      renderPassOutput(
        currentStepRef.current,
        isCumulativeModeRef.current,
        cached.swatches,
        cleaned,
        cached.width,
        cached.height
      );
    }, 100);

    return () => window.clearTimeout(timer);
  }, [speckleCleanup]);

  // Clamp currentStep whenever swatches changes (e.g. after deduplication reduces swatch count)
  useEffect(() => {
    if (swatches.length > 0) {
      setCurrentStep((prev) => Math.max(1, Math.min(prev, swatches.length)));
    }
  }, [swatches]);

  // Fast re-render when dragging print pass step or toggling cumulative transfer mode
  useEffect(() => {
    if (clusterAssignmentsRef.current) {
      const { swatches: sList, indices, width, height } = clusterAssignmentsRef.current;
      renderPassOutput(currentStep, isCumulativeMode, sList, indices, width, height);
    }
  }, [currentStep, isCumulativeMode]);

  const nearDuplicatePairs = useMemo(
    () => findNearDuplicatePairs(swatches, NEAR_DUPLICATE_DELTA_E),
    [swatches]
  );

  // Merge a single near-duplicate swatch pair and re-render immediately
  const handleMergeSwatches = (indexA: number, indexB: number) => {
    const cached = clusterAssignmentsRef.current;
    if (!cached || cached.swatches.length <= 2) return;
    if (indexA === indexB || indexA >= cached.swatches.length || indexB >= cached.swatches.length) {
      return;
    }

    quantizeRequestIdRef.current++;
    cleanupRequestIdRef.current++;

    const { nextSwatches, nextRawIndices } = mergeSwatchPair(
      cached.swatches,
      cached.rawIndices,
      indexA,
      indexB
    );
    const cleaned = cleanLabelMap(
      nextRawIndices,
      cached.width,
      cached.height,
      nextSwatches.length,
      speckleCleanup
    );

    clusterAssignmentsRef.current = {
      rawIndices: nextRawIndices,
      indices: cleaned,
      swatches: nextSwatches,
      width: cached.width,
      height: cached.height,
    };

    const clampedStep = Math.max(1, Math.min(currentStep, nextSwatches.length));
    setSwatches(nextSwatches);
    setCurrentStep(clampedStep);
    renderPassOutput(clampedStep, isCumulativeMode, nextSwatches, cleaned, cached.width, cached.height);
  };

  // Iteratively merge all near-duplicate pairs (closest Delta E first)
  const handleMergeAllNearDuplicates = () => {
    const cached = clusterAssignmentsRef.current;
    if (!cached || cached.swatches.length <= 2) return;

    quantizeRequestIdRef.current++;
    cleanupRequestIdRef.current++;

    const { nextSwatches, nextRawIndices } = mergeAllNearDuplicateSwatches(
      cached.swatches,
      cached.rawIndices,
      NEAR_DUPLICATE_DELTA_E
    );
    const cleaned = cleanLabelMap(
      nextRawIndices,
      cached.width,
      cached.height,
      nextSwatches.length,
      speckleCleanup
    );

    clusterAssignmentsRef.current = {
      rawIndices: nextRawIndices,
      indices: cleaned,
      swatches: nextSwatches,
      width: cached.width,
      height: cached.height,
    };

    const clampedStep = Math.max(1, Math.min(currentStep, nextSwatches.length));
    setSwatches(nextSwatches);
    setCurrentStep(clampedStep);
    renderPassOutput(clampedStep, isCumulativeMode, nextSwatches, cleaned, cached.width, cached.height);
  };

  return {
    swatches,
    isProcessing,
    setIsProcessing,
    hasOutput,
    nearDuplicatePairs,
    handleMergeSwatches,
    handleMergeAllNearDuplicates,
  };
};
