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
import {
  planStack,
  type OverprintMode,
  type OverprintPlan,
} from '../lib/overprint';
import {
  applyLabPreFilter,
  labBufferToRgba,
  type PreFilterMode,
} from '../lib/prefilter';
import {
  smoothLabelMap,
  type SmoothingStats,
} from '../lib/labelSmoothing';
import { quantizeImage } from '../lib/quantization';
import type {
  QuantizeWorkerRequest,
  QuantizeWorkerResponse,
} from '../workers/quantize.worker';

export interface UseQuantizationWorkerParams {
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  outputCanvasRef: RefObject<HTMLCanvasElement>;
  rawOutputCanvasRef: RefObject<HTMLCanvasElement>;
  paletteSize: number;
  preFilterMode: PreFilterMode;
  preFilterRadius: number;
  shapeSmoothing: number;
  minIslandArea: number;
  protectDarkestInk: boolean;
  motherMix: number;
  motherHex: string;
  pinnedColors: string[];
  colorSpace: ColorSpaceMode;
  imageVersion: number;
  currentStep: number;
  setCurrentStep: React.Dispatch<React.SetStateAction<number>>;
  isCumulativeMode: boolean;
  overprintMode: OverprintMode;
  inkOpacity: number;
  paperHex: string;
  showChangedOverlay: boolean;
  renderRawComparison: boolean;
}

interface ClusterCache {
  rawSwatches: ColorSwatch[];
  swatches: ColorSwatch[];
  rawIndices: Uint8Array;
  indices: Uint8Array;
  previewIndices: Uint8Array;
  previewWidth: number;
  previewHeight: number;
  changedMask: Uint8Array;
  width: number;
  height: number;
}

const renderLutToCanvas = (
  canvas: HTMLCanvasElement | null,
  plan: OverprintPlan,
  step: number,
  cumulative: boolean,
  indices: Uint8Array,
  width: number,
  height: number,
  changedMask?: Uint8Array,
  baseWidth?: number
) => {
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const k = plan.stack.length;
  if (k === 0) return;

  canvas.width = width;
  canvas.height = height;

  const outputImgData = ctx.createImageData(width, height);
  const outData = outputImgData.data;

  const stepIdx = Math.max(0, Math.min(step - 1, k - 1));
  const lutR = new Uint8Array(k);
  const lutG = new Uint8Array(k);
  const lutB = new Uint8Array(k);

  for (let j = 0; j < k; j++) {
    const color = cumulative
      ? plan.stack[Math.min(j, stepIdx)]
      : j <= stepIdx
      ? plan.stack[j]
      : plan.paper;
    lutR[j] = color.r;
    lutG[j] = color.g;
    lutB[j] = color.b;
  }

  if (changedMask && baseWidth && baseWidth > 0) {
    const is2x = width === baseWidth * 2;
    for (let y = 0; y < height; y++) {
      const by = is2x ? y >> 1 : y;
      const baseRow = by * baseWidth;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        const i = p * 4;
        const idx = indices[p];
        const r = lutR[idx];
        const g = lutG[idx];
        const b = lutB[idx];

        if (changedMask[baseRow + (is2x ? x >> 1 : x)]) {
          // Highlight reassigned pixels in magenta tint (55% blend)
          outData[i] = Math.round(r * 0.45 + 236 * 0.55);
          outData[i + 1] = Math.round(g * 0.45 + 72 * 0.55);
          outData[i + 2] = Math.round(b * 0.45 + 153 * 0.55);
        } else {
          outData[i] = r;
          outData[i + 1] = g;
          outData[i + 2] = b;
        }
        outData[i + 3] = 255;
      }
    }
  } else {
    for (let p = 0, i = 0; p < indices.length; p++, i += 4) {
      const idx = indices[p];
      outData[i] = lutR[idx];
      outData[i + 1] = lutG[idx];
      outData[i + 2] = lutB[idx];
      outData[i + 3] = 255;
    }
  }

  ctx.putImageData(outputImgData, 0, 0);
};

export const useQuantizationWorker = ({
  originalCanvasRef,
  outputCanvasRef,
  rawOutputCanvasRef,
  paletteSize,
  preFilterMode,
  preFilterRadius,
  shapeSmoothing,
  minIslandArea,
  protectDarkestInk,
  motherMix,
  motherHex,
  pinnedColors,
  colorSpace,
  imageVersion,
  currentStep,
  setCurrentStep,
  isCumulativeMode,
  overprintMode,
  inkOpacity,
  paperHex,
  showChangedOverlay,
  renderRawComparison,
}: UseQuantizationWorkerParams) => {
  const [swatches, setSwatches] = useState<ColorSwatch[]>([]);
  const [overprintPlan, setOverprintPlan] = useState<OverprintPlan | null>(null);
  const [smoothingStats, setSmoothingStats] = useState<SmoothingStats | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [hasOutput, setHasOutput] = useState<boolean>(false);

  const workerRef = useRef<Worker | null>(null);
  const syncBaseLabRef = useRef<{ imageVersion: number; buffer: Float32Array } | null>(null);
  const syncFilteredRef = useRef<{
    key: string;
    lab: Float32Array;
    pixels: Uint8ClampedArray;
  } | null>(null);
  const quantizeRequestIdRef = useRef<number>(0);
  const smoothRequestIdRef = useRef<number>(0);
  const overprintPlanRef = useRef<OverprintPlan | null>(null);

  const currentStepRef = useRef<number>(currentStep);
  const isCumulativeModeRef = useRef<boolean>(isCumulativeMode);
  const shapeSmoothingRef = useRef<number>(shapeSmoothing);
  const minIslandAreaRef = useRef<number>(minIslandArea);
  const protectDarkestInkRef = useRef<boolean>(protectDarkestInk);
  const overprintModeRef = useRef<OverprintMode>(overprintMode);
  const inkOpacityRef = useRef<number>(inkOpacity);
  const paperHexRef = useRef<string>(paperHex);
  const showChangedOverlayRef = useRef<boolean>(showChangedOverlay);
  const renderRawComparisonRef = useRef<boolean>(renderRawComparison);

  currentStepRef.current = currentStep;
  isCumulativeModeRef.current = isCumulativeMode;
  shapeSmoothingRef.current = shapeSmoothing;
  minIslandAreaRef.current = minIslandArea;
  protectDarkestInkRef.current = protectDarkestInk;
  overprintModeRef.current = overprintMode;
  inkOpacityRef.current = inkOpacity;
  paperHexRef.current = paperHex;
  showChangedOverlayRef.current = showChangedOverlay;
  renderRawComparisonRef.current = renderRawComparison;

  const clusterAssignmentsRef = useRef<ClusterCache | null>(null);

  // Fast Tier: O(K) overprint plan + K-entry LUT render (1-2ms)
  const renderPassOutput = (
    cache: ClusterCache,
    step: number = currentStepRef.current,
    cumulative: boolean = isCumulativeModeRef.current,
    mode: OverprintMode = overprintModeRef.current,
    opacity: number = inkOpacityRef.current,
    paper: string = paperHexRef.current,
    showChanged: boolean = showChangedOverlayRef.current,
    renderRaw: boolean = renderRawComparisonRef.current
  ) => {
    if (cache.swatches.length === 0) return;

    const plan = planStack(cache.swatches, {
      overprintMode: mode,
      inkOpacity: opacity,
      paperHex: paper,
    });
    overprintPlanRef.current = plan;
    setOverprintPlan(plan);

    renderLutToCanvas(
      outputCanvasRef.current,
      plan,
      step,
      cumulative,
      cache.previewIndices,
      cache.previewWidth,
      cache.previewHeight,
      showChanged ? cache.changedMask : undefined,
      cache.width
    );

    if (renderRaw && rawOutputCanvasRef.current && cache.rawSwatches.length > 0) {
      const rawPlan = planStack(cache.rawSwatches, {
        overprintMode: mode,
        inkOpacity: opacity,
        paperHex: paper,
      });
      renderLutToCanvas(
        rawOutputCanvasRef.current,
        rawPlan,
        step,
        cumulative,
        cache.rawIndices,
        cache.width,
        cache.height
      );
    }

    setHasOutput(true);
    setIsProcessing(false);
  };

  // Apply completed Heavy-tier quantization result
  const applyQuantizeResult = (res: {
    rawSwatches: ColorSwatch[];
    swatches: ColorSwatch[];
    rawIndices: Uint8Array;
    indices: Uint8Array;
    previewIndices: Uint8Array;
    previewWidth: number;
    previewHeight: number;
    changedMask: Uint8Array;
    stats: SmoothingStats;
    width: number;
    height: number;
    shapeSmoothing: number;
    minIslandArea: number;
    protectDarkestInk: boolean;
  }) => {
    const needsResmooth =
      res.shapeSmoothing !== shapeSmoothingRef.current ||
      res.minIslandArea !== minIslandAreaRef.current ||
      res.protectDarkestInk !== protectDarkestInkRef.current;

    const finalSmooth = needsResmooth
      ? smoothLabelMap(res.rawIndices, res.rawSwatches, res.width, res.height, {
          shapeSmoothing: shapeSmoothingRef.current,
          minIslandArea: minIslandAreaRef.current,
          protectDarkestInk: protectDarkestInkRef.current,
          enablePreview2x: true,
        })
      : {
          activeSwatches: res.swatches,
          indices: res.indices,
          previewIndices: res.previewIndices,
          previewWidth: res.previewWidth,
          previewHeight: res.previewHeight,
          changedMask: res.changedMask,
          stats: res.stats,
        };

    const cache: ClusterCache = {
      rawSwatches: res.rawSwatches,
      swatches: finalSmooth.activeSwatches,
      rawIndices: res.rawIndices,
      indices: finalSmooth.indices,
      previewIndices: finalSmooth.previewIndices,
      previewWidth: finalSmooth.previewWidth,
      previewHeight: finalSmooth.previewHeight,
      changedMask: finalSmooth.changedMask,
      width: res.width,
      height: res.height,
    };
    clusterAssignmentsRef.current = cache;

    const clampedStep =
      cache.swatches.length > 0
        ? Math.max(1, Math.min(currentStepRef.current, cache.swatches.length))
        : currentStepRef.current;

    setSwatches(cache.swatches);
    setSmoothingStats(finalSmooth.stats);
    setCurrentStep(clampedStep);
    renderPassOutput(cache, clampedStep);
  };

  // Initialize Web Worker once on mount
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
        smoothRequestIdRef.current++;
        applyQuantizeResult(msg);
        return;
      }

      if (msg.type === 'smoothed') {
        if (msg.requestId !== smoothRequestIdRef.current) return;
        const cached = clusterAssignmentsRef.current;
        if (!cached) return;

        const updated: ClusterCache = {
          ...cached,
          swatches: msg.activeSwatches,
          indices: msg.indices,
          previewIndices: msg.previewIndices,
          previewWidth: msg.previewWidth,
          previewHeight: msg.previewHeight,
          changedMask: msg.changedMask,
        };
        clusterAssignmentsRef.current = updated;

        const clampedStep =
          updated.swatches.length > 0
            ? Math.max(1, Math.min(currentStepRef.current, updated.swatches.length))
            : currentStepRef.current;

        setSwatches(updated.swatches);
        setSmoothingStats(msg.stats);
        setCurrentStep(clampedStep);
        renderPassOutput(updated, clampedStep);
      }
    };

    worker.onerror = () => {
      setIsProcessing(false);
    };

    workerRef.current = worker;

    return () => {
      quantizeRequestIdRef.current++;
      smoothRequestIdRef.current++;
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Heavy Tier dispatch: Stage A pre-filter + K-Means + assignment
  const dispatchQuantize = () => {
    const origCanvas = originalCanvasRef.current;
    if (!origCanvas) return;

    const origCtx = origCanvas.getContext('2d', { willReadFrequently: true });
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
      shapeSmoothing: shapeSmoothingRef.current,
      minIslandArea: minIslandAreaRef.current,
      protectDarkestInk: protectDarkestInkRef.current,
    };

    if (workerRef.current) {
      const message: QuantizeWorkerRequest = {
        type: 'quantize',
        requestId,
        imageVersion,
        preFilterMode,
        preFilterRadius,
        ...payload,
      };
      workerRef.current.postMessage(message, [pixels.buffer]);
      return;
    }

    // Synchronous fallback when Web Workers are unavailable
    const numPixels = width * height;
    const usePreFilter = preFilterMode !== 'off' && preFilterRadius > 0;
    const needsBaseLab = colorSpace === 'lab' || usePreFilter;
    let baseLab: Float32Array | undefined;

    if (needsBaseLab) {
      const cached = syncBaseLabRef.current;
      if (cached && cached.imageVersion === imageVersion && cached.buffer.length === numPixels * 3) {
        baseLab = cached.buffer;
      } else {
        baseLab = buildLabBuffer(pixels, numPixels);
        syncBaseLabRef.current = { imageVersion, buffer: baseLab };
        syncFilteredRef.current = null;
      }
    }

    let sourcePixels: Uint8ClampedArray = pixels;
    let activeLab = baseLab;

    if (usePreFilter && baseLab) {
      const key = `${imageVersion}:${preFilterMode}:${preFilterRadius}`;
      const cachedF = syncFilteredRef.current;
      if (cachedF && cachedF.key === key) {
        activeLab = cachedF.lab;
        sourcePixels = cachedF.pixels;
      } else {
        const filteredLab = applyLabPreFilter(baseLab, width, height, preFilterMode, preFilterRadius);
        const filteredPixels = labBufferToRgba(filteredLab, numPixels);
        syncFilteredRef.current = { key, lab: filteredLab, pixels: filteredPixels };
        activeLab = filteredLab;
        sourcePixels = filteredPixels;
      }
    }

    const result = quantizeImage({
      ...payload,
      pixels: sourcePixels,
      labBuffer: colorSpace === 'lab' ? activeLab : undefined,
    });
    if (requestId !== quantizeRequestIdRef.current) return;
    applyQuantizeResult(result);
  };

  const prevImmediateDepsRef = useRef({
    motherHex,
    pinnedColors,
    colorSpace,
    preFilterMode,
    imageVersion,
  });

  // Heavy Tier effect: palette + pre-filter settings only
  useEffect(() => {
    if (imageVersion <= 0) return;

    const prev = prevImmediateDepsRef.current;
    const isImmediate =
      prev.imageVersion !== imageVersion ||
      prev.colorSpace !== colorSpace ||
      prev.motherHex !== motherHex ||
      prev.pinnedColors !== pinnedColors ||
      prev.preFilterMode !== preFilterMode;

    prevImmediateDepsRef.current = {
      motherHex,
      pinnedColors,
      colorSpace,
      preFilterMode,
      imageVersion,
    };

    if (isImmediate) {
      dispatchQuantize();
      return;
    }

    const timer = window.setTimeout(() => {
      dispatchQuantize();
    }, 150);

    return () => window.clearTimeout(timer);
  }, [
    paletteSize,
    preFilterMode,
    preFilterRadius,
    motherMix,
    motherHex,
    pinnedColors,
    colorSpace,
    imageVersion,
  ]);

  // Medium Tier effect: Stage B + C label smoothing on cached rawIndices (never redoes K-Means)
  useEffect(() => {
    if (!clusterAssignmentsRef.current) return;

    const timer = window.setTimeout(() => {
      const cached = clusterAssignmentsRef.current;
      if (!cached) return;

      setIsProcessing(true);
      const requestId = ++smoothRequestIdRef.current;

      if (workerRef.current) {
        const rawCopy = new Uint8Array(cached.rawIndices);
        const message: QuantizeWorkerRequest = {
          type: 'smooth',
          requestId,
          rawIndices: rawCopy,
          rawSwatches: cached.rawSwatches,
          width: cached.width,
          height: cached.height,
          shapeSmoothing,
          minIslandArea,
          protectDarkestInk,
        };
        workerRef.current.postMessage(message, [rawCopy.buffer]);
        return;
      }

      const smoothed = smoothLabelMap(
        cached.rawIndices,
        cached.rawSwatches,
        cached.width,
        cached.height,
        {
          shapeSmoothing,
          minIslandArea,
          protectDarkestInk,
          enablePreview2x: true,
        }
      );

      const updated: ClusterCache = {
        ...cached,
        swatches: smoothed.activeSwatches,
        indices: smoothed.indices,
        previewIndices: smoothed.previewIndices,
        previewWidth: smoothed.previewWidth,
        previewHeight: smoothed.previewHeight,
        changedMask: smoothed.changedMask,
      };
      clusterAssignmentsRef.current = updated;

      const clampedStep =
        updated.swatches.length > 0
          ? Math.max(1, Math.min(currentStepRef.current, updated.swatches.length))
          : currentStepRef.current;

      setSwatches(updated.swatches);
      setSmoothingStats(smoothed.stats);
      setCurrentStep(clampedStep);
      renderPassOutput(updated, clampedStep);
    }, 140);

    return () => window.clearTimeout(timer);
  }, [shapeSmoothing, minIslandArea, protectDarkestInk]);

  // Clamp currentStep whenever swatches changes (e.g. after empty ink drop or deduplication)
  useEffect(() => {
    if (swatches.length > 0) {
      setCurrentStep((prev) => Math.max(1, Math.min(prev, swatches.length)));
    }
  }, [swatches, setCurrentStep]);

  // Fast Tier effect: pass stepping, cumulative toggle, overprint settings, and overlays
  useEffect(() => {
    if (clusterAssignmentsRef.current) {
      renderPassOutput(
        clusterAssignmentsRef.current,
        currentStep,
        isCumulativeMode,
        overprintMode,
        inkOpacity,
        paperHex,
        showChangedOverlay,
        renderRawComparison
      );
    }
  }, [
    currentStep,
    isCumulativeMode,
    overprintMode,
    inkOpacity,
    paperHex,
    showChangedOverlay,
    renderRawComparison,
  ]);

  const enrichedSwatches = useMemo<ColorSwatch[]>(() => {
    if (!overprintPlan || overprintPlan.inks.length !== swatches.length) {
      return swatches;
    }
    return swatches.map((s, idx) => {
      const ink = overprintPlan.inks[idx];
      return {
        ...s,
        inkR: ink.r,
        inkG: ink.g,
        inkB: ink.b,
        inkHex: ink.hex,
      };
    });
  }, [swatches, overprintPlan]);

  const nearDuplicatePairs = useMemo(
    () => findNearDuplicatePairs(enrichedSwatches, NEAR_DUPLICATE_DELTA_E),
    [enrichedSwatches]
  );

  // Merge a single near-duplicate swatch pair and re-smooth immediately
  const handleMergeSwatches = (indexA: number, indexB: number) => {
    const cached = clusterAssignmentsRef.current;
    if (!cached || cached.swatches.length <= 2) return;
    if (indexA === indexB || indexA >= cached.swatches.length || indexB >= cached.swatches.length) {
      return;
    }

    quantizeRequestIdRef.current++;
    smoothRequestIdRef.current++;

    const { nextSwatches, nextRawIndices } = mergeSwatchPair(
      cached.swatches,
      cached.indices,
      indexA,
      indexB
    );
    const smoothed = smoothLabelMap(
      nextRawIndices,
      nextSwatches,
      cached.width,
      cached.height,
      {
        shapeSmoothing,
        minIslandArea,
        protectDarkestInk,
        enablePreview2x: true,
      }
    );

    const updated: ClusterCache = {
      rawSwatches: nextSwatches,
      swatches: smoothed.activeSwatches,
      rawIndices: nextRawIndices,
      indices: smoothed.indices,
      previewIndices: smoothed.previewIndices,
      previewWidth: smoothed.previewWidth,
      previewHeight: smoothed.previewHeight,
      changedMask: smoothed.changedMask,
      width: cached.width,
      height: cached.height,
    };
    clusterAssignmentsRef.current = updated;

    const clampedStep = Math.max(1, Math.min(currentStep, updated.swatches.length));
    setSwatches(updated.swatches);
    setSmoothingStats(smoothed.stats);
    setCurrentStep(clampedStep);
    renderPassOutput(updated, clampedStep);
  };

  // Iteratively merge all near-duplicate pairs (closest Delta E first)
  const handleMergeAllNearDuplicates = () => {
    const cached = clusterAssignmentsRef.current;
    if (!cached || cached.swatches.length <= 2) return;

    quantizeRequestIdRef.current++;
    smoothRequestIdRef.current++;

    const { nextSwatches, nextRawIndices } = mergeAllNearDuplicateSwatches(
      cached.swatches,
      cached.indices,
      NEAR_DUPLICATE_DELTA_E
    );
    const smoothed = smoothLabelMap(
      nextRawIndices,
      nextSwatches,
      cached.width,
      cached.height,
      {
        shapeSmoothing,
        minIslandArea,
        protectDarkestInk,
        enablePreview2x: true,
      }
    );

    const updated: ClusterCache = {
      rawSwatches: nextSwatches,
      swatches: smoothed.activeSwatches,
      rawIndices: nextRawIndices,
      indices: smoothed.indices,
      previewIndices: smoothed.previewIndices,
      previewWidth: smoothed.previewWidth,
      previewHeight: smoothed.previewHeight,
      changedMask: smoothed.changedMask,
      width: cached.width,
      height: cached.height,
    };
    clusterAssignmentsRef.current = updated;

    const clampedStep = Math.max(1, Math.min(currentStep, updated.swatches.length));
    setSwatches(updated.swatches);
    setSmoothingStats(smoothed.stats);
    setCurrentStep(clampedStep);
    renderPassOutput(updated, clampedStep);
  };

  return {
    swatches: enrichedSwatches,
    overprintPlan,
    overprintPlanRef,
    smoothingStats,
    isProcessing,
    setIsProcessing,
    hasOutput,
    nearDuplicatePairs,
    handleMergeSwatches,
    handleMergeAllNearDuplicates,
  };
};
