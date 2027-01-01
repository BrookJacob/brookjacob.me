import { useEffect, useRef, useState, useMemo, useCallback, type RefObject } from 'react';
import {
  buildLabBuffer,
  findNearDuplicatePairs,
  mergeSwatchPair,
  mergeAllNearDuplicateSwatches,
  NEAR_DUPLICATE_DELTA_E,
  rgbToLab,
  type ColorSwatch,
  type ColorSpaceMode,
} from '../lib/colorMath';
import {
  DEFAULT_GLOBAL_ADJUSTMENTS,
  hexToRgbColor,
  inksToDisplaySwatches,
  remapByNearestColor,
  swatchesToInks,
  type GlobalColorAdjustments,
  type Ink,
} from '../lib/color';
import {
  composeFinalLabels,
  computeInkCoverage,
  PAPER_EDIT_VALUE,
  remapEditLayer,
  type DirtyRect,
} from '../lib/labels';
import {
  planStack,
  type OverprintMode,
  type OverprintPlan,
} from '../lib/overprint';
import {
  compileRainbowRolls,
  remapRainbowRolls,
  type CompiledRainbowRollSet,
  type RainbowRoll,
} from '../lib/rainbowRoll';
import {
  applyLabPreFilter,
  labBufferToRgba,
  type PreFilterMode,
} from '../lib/prefilter';
import {
  smoothLabelMap,
  type SmoothingStats,
} from '../lib/labelSmoothing';
import {
  composePreviewLabels,
  type ComposedPreviewLabels,
} from '../lib/keyBlock';
import { quantizeImage, type SamplingMethod } from '../lib/quantization';
import { getReusableImageData } from '../lib/canvasUtils';
import type {
  QuantizeWorkerRequest,
  QuantizeWorkerResponse,
} from '../workers/quantize.worker';
import { useHiddenTabTrim } from './useHiddenTabTrim';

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
  samplingMethod?: SamplingMethod;
  imageVersion: number;
  currentStep: number;
  setCurrentStep: React.Dispatch<React.SetStateAction<number>>;
  isCumulativeMode: boolean;
  overprintMode: OverprintMode;
  inkOpacity: number;
  paperHex: string;
  showChangedOverlay: boolean;
  showEditedOverlay?: boolean;
  globalAdjustments?: GlobalColorAdjustments;
  inkOverrides?: Record<string, string>;
  onInkOverridesRemapped?: (nextOverrides: Record<string, string>) => void;
  rainbowRolls?: RainbowRoll[];
  onRainbowRollsRemapped?: (nextRolls: RainbowRoll[]) => void;
  renderRawComparison: boolean;
  hiddenInkIds?: ReadonlySet<string>;
  soloInkId?: string | null;
  onRemapNotice?: (message: string) => void;
}

export interface ClusterCache {
  rawSwatches: ColorSwatch[];
  swatches: ColorSwatch[];
  rawIndices: Uint8Array;
  /** Base labels after smoothing (before manual editLayer) */
  indices: Uint8Array;
  previewIndices: Uint8Array;
  previewWidth: number;
  previewHeight: number;
  changedMask: Uint8Array;
  width: number;
  height: number;
}

export interface RenderCounters {
  heavy: number;
  medium: number;
  fast: number;
}

const buildPassTargetMap = (
  k: number,
  step: number,
  cumulative: boolean,
  hiddenMask?: Uint8Array,
  soloIndex?: number | null
): Int16Array => {
  const stepIdx = Math.max(0, Math.min(step - 1, k - 1));
  const targetMap = new Int16Array(k);

  for (let j = 0; j < k; j++) {
    if (soloIndex !== null && soloIndex !== undefined && soloIndex >= 0 && soloIndex < k) {
      targetMap[j] = j === soloIndex ? j : -1;
    } else if (cumulative) {
      let target = Math.min(j, stepIdx);
      if (hiddenMask) {
        while (target >= 0 && hiddenMask[target]) {
          target--;
        }
      }
      targetMap[j] = target;
    } else {
      targetMap[j] = j <= stepIdx && !(hiddenMask && hiddenMask[j]) ? j : -1;
    }
  }

  return targetMap;
};

const buildPassLuts = (
  plan: OverprintPlan,
  step: number,
  cumulative: boolean,
  hiddenMask?: Uint8Array,
  soloIndex?: number | null
): { lutR: Uint8Array; lutG: Uint8Array; lutB: Uint8Array; targetMap: Int16Array } => {
  const k = plan.stack.length;
  const targetMap = buildPassTargetMap(k, step, cumulative, hiddenMask, soloIndex);
  const lutR = new Uint8Array(k);
  const lutG = new Uint8Array(k);
  const lutB = new Uint8Array(k);

  for (let j = 0; j < k; j++) {
    const target = targetMap[j];
    const color = target >= 0 ? plan.stack[target] : plan.paper;
    lutR[j] = color.r;
    lutG[j] = color.g;
    lutB[j] = color.b;
  }

  return { lutR, lutG, lutB, targetMap };
};

export const renderLutToCanvas = (
  canvas: HTMLCanvasElement | null,
  plan: OverprintPlan,
  step: number,
  cumulative: boolean,
  indices: Uint8Array,
  width: number,
  height: number,
  changedMask?: Uint8Array,
  baseWidth?: number,
  editLayer?: Uint8Array | null,
  showEditedOverlay?: boolean,
  hiddenMask?: Uint8Array,
  soloIndex?: number | null,
  compiledRolls?: CompiledRainbowRollSet
) => {
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const k = plan.stack.length;
  if (k === 0) return;

  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const outputImgData = getReusableImageData(canvas, ctx, width, height);
  const outData = outputImgData.data;

  const { lutR, lutG, lutB, targetMap } = buildPassLuts(plan, step, cumulative, hiddenMask, soloIndex);
  const hasEdits = Boolean(editLayer && baseWidth && baseWidth > 0);
  const hasChanged = Boolean(changedMask && baseWidth && baseWidth > 0);
  const hasRolls = Boolean(compiledRolls && compiledRolls.rolls.length > 0);

  if (hasChanged || hasEdits || hasRolls) {
    const bw = baseWidth && baseWidth > 0 ? baseWidth : width;
    const is2x = width === bw * 2;
    const rolls = compiledRolls?.rolls;
    const passToRoll = compiledRolls?.passToRoll;

    for (let y = 0; y < height; y++) {
      const by = is2x ? y >> 1 : y;
      const baseRow = by * bw;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        const i = p * 4;
        const baseP = baseRow + (is2x ? x >> 1 : x);
        const editVal = hasEdits ? editLayer![baseP] : 0;
        const isPaper = editVal === PAPER_EDIT_VALUE;
        let r: number;
        let g: number;
        let b: number;

        if (isPaper) {
          r = plan.paper.r;
          g = plan.paper.g;
          b = plan.paper.b;
        } else {
          const idx = editVal > 0 && editVal - 1 < k ? editVal - 1 : indices[p];
          r = lutR[idx];
          g = lutG[idx];
          b = lutB[idx];

          if (hasRolls && rolls && passToRoll) {
            const tIdx = targetMap[idx];
            if (tIdx >= 0 && tIdx < passToRoll.length) {
              const rollIdx = passToRoll[tIdx];
              if (rollIdx >= 0) {
                const roll = rolls[rollIdx];
                const rawT = x * roll.dx + y * roll.dy + roll.offset;
                const ti = rawT <= 0 ? 0 : rawT >= 255 ? 255 : Math.round(rawT);
                r = roll.lutR[ti];
                g = roll.lutG[ti];
                b = roll.lutB[ti];
              }
            }
          }
        }

        if (hasChanged && changedMask![baseP]) {
          // Highlight reassigned pixels in magenta tint (55% blend)
          r = Math.round(r * 0.45 + 236 * 0.55);
          g = Math.round(g * 0.45 + 72 * 0.55);
          b = Math.round(b * 0.45 + 153 * 0.55);
        }

        if (showEditedOverlay && editVal > 0) {
          // Cyan tint highlight for manually painted pixels
          r = Math.round(r * 0.5 + 14 * 0.5);
          g = Math.round(g * 0.5 + 165 * 0.5);
          b = Math.round(b * 0.5 + 233 * 0.5);
        }

        outData[i] = r;
        outData[i + 1] = g;
        outData[i + 2] = b;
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

/**
 * Fast dirty-rectangle repaint during interactive brush strokes.
 * `rect` is in base (1x) image pixel coordinates.
 */
export const renderDirtyRectToCanvas = (
  canvas: HTMLCanvasElement | null,
  plan: OverprintPlan,
  step: number,
  cumulative: boolean,
  indices: Uint8Array,
  width: number,
  height: number,
  baseWidth: number,
  baseHeight: number,
  rect: DirtyRect,
  editLayer: Uint8Array | null,
  changedMask?: Uint8Array,
  showEditedOverlay?: boolean,
  hiddenMask?: Uint8Array,
  soloIndex?: number | null,
  compiledRolls?: CompiledRainbowRollSet
) => {
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const k = plan.stack.length;
  if (k === 0) return;

  const is2x = width === baseWidth * 2 && height === baseHeight * 2;
  const scale = is2x ? 2 : 1;

  const x0 = Math.max(0, Math.min(width - 1, rect.x * scale));
  const y0 = Math.max(0, Math.min(height - 1, rect.y * scale));
  const x1 = Math.max(x0 + 1, Math.min(width, (rect.x + rect.width) * scale));
  const y1 = Math.max(y0 + 1, Math.min(height, (rect.y + rect.height) * scale));
  const rw = x1 - x0;
  const rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return;

  const imgData = ctx.createImageData(rw, rh);
  const outData = imgData.data;
  const { lutR, lutG, lutB, targetMap } = buildPassLuts(plan, step, cumulative, hiddenMask, soloIndex);
  const rolls = compiledRolls?.rolls;
  const passToRoll = compiledRolls?.passToRoll;
  const hasRolls = Boolean(rolls && rolls.length > 0 && passToRoll);

  for (let dy = 0; dy < rh; dy++) {
    const y = y0 + dy;
    const by = is2x ? y >> 1 : y;
    const baseRow = by * baseWidth;
    const srcRow = y * width;
    const dstRow = dy * rw;
    for (let dx = 0; dx < rw; dx++) {
      const x = x0 + dx;
      const baseP = baseRow + (is2x ? x >> 1 : x);
      const editVal = editLayer ? editLayer[baseP] : 0;
      const isPaper = editVal === PAPER_EDIT_VALUE;
      let r: number;
      let g: number;
      let b: number;

      if (isPaper) {
        r = plan.paper.r;
        g = plan.paper.g;
        b = plan.paper.b;
      } else {
        const idx = editVal > 0 && editVal - 1 < k ? editVal - 1 : indices[srcRow + x];
        r = lutR[idx];
        g = lutG[idx];
        b = lutB[idx];

        if (hasRolls && rolls && passToRoll) {
          const tIdx = targetMap[idx];
          if (tIdx >= 0 && tIdx < passToRoll.length) {
            const rollIdx = passToRoll[tIdx];
            if (rollIdx >= 0) {
              const roll = rolls[rollIdx];
              const rawT = x * roll.dx + y * roll.dy + roll.offset;
              const ti = rawT <= 0 ? 0 : rawT >= 255 ? 255 : Math.round(rawT);
              r = roll.lutR[ti];
              g = roll.lutG[ti];
              b = roll.lutB[ti];
            }
          }
        }
      }

      if (changedMask && changedMask[baseP]) {
        r = Math.round(r * 0.45 + 236 * 0.55);
        g = Math.round(g * 0.45 + 72 * 0.55);
        b = Math.round(b * 0.45 + 153 * 0.55);
      }
      if (showEditedOverlay && editVal > 0) {
        r = Math.round(r * 0.5 + 14 * 0.5);
        g = Math.round(g * 0.5 + 165 * 0.5);
        b = Math.round(b * 0.5 + 233 * 0.5);
      }

      const i = (dstRow + dx) * 4;
      outData[i] = r;
      outData[i + 1] = g;
      outData[i + 2] = b;
      outData[i + 3] = 255;
    }
  }

  ctx.putImageData(imgData, x0, y0);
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
  samplingMethod = 'wu-kmeans',
  imageVersion,
  currentStep,
  setCurrentStep,
  isCumulativeMode,
  overprintMode,
  inkOpacity,
  paperHex,
  showChangedOverlay,
  showEditedOverlay = false,
  globalAdjustments = DEFAULT_GLOBAL_ADJUSTMENTS,
  inkOverrides,
  onInkOverridesRemapped,
  rainbowRolls,
  onRainbowRollsRemapped,
  renderRawComparison,
  hiddenInkIds,
  soloInkId = null,
  onRemapNotice,
}: UseQuantizationWorkerParams) => {
  const [inks, setInks] = useState<Ink[]>([]);
  const [overprintPlan, setOverprintPlan] = useState<OverprintPlan | null>(null);
  const [compiledRainbowRolls, setCompiledRainbowRolls] = useState<
    CompiledRainbowRollSet | undefined
  >(undefined);
  const [smoothingStats, setSmoothingStats] = useState<SmoothingStats | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const isProcessingRef = useRef<boolean>(false);
  isProcessingRef.current = isProcessing;
  const [hasOutput, setHasOutput] = useState<boolean>(false);
  const [revision, setRevision] = useState<number>(0);
  const [outputPaintVersion, setOutputPaintVersion] = useState<number>(0);
  const [imageSize, setImageSize] = useState<{ width: number; height: number }>({
    width: 600,
    height: 400,
  });

  const workerRef = useRef<Worker | null>(null);
  const syncedWorkerImageKeyRef = useRef<string>('');
  const syncBaseLabRef = useRef<{ imageVersion: number; buffer: Float32Array } | null>(null);
  const syncFilteredRef = useRef<{
    key: string;
    lab: Float32Array;
    pixels: Uint8ClampedArray;
  } | null>(null);
  const quantizeRequestIdRef = useRef<number>(0);
  const smoothRequestIdRef = useRef<number>(0);
  const overprintPlanRef = useRef<OverprintPlan | null>(null);
  const compiledRainbowRollsRef = useRef<CompiledRainbowRollSet | undefined>(undefined);
  const compiledRollsCacheRef = useRef<{
    labels: Uint8Array;
    editLayer: Uint8Array | null;
    rolls: RainbowRoll[];
    stackKey: string;
    result: CompiledRainbowRollSet | undefined;
  } | null>(null);
  const renderCountersRef = useRef<RenderCounters>({ heavy: 0, medium: 0, fast: 0 });

  const inksRef = useRef<Ink[]>(inks);
  inksRef.current = inks;

  const editLayerRef = useRef<Uint8Array | null>(null);
  const globalAdjustmentsRef = useRef<GlobalColorAdjustments>(globalAdjustments);
  globalAdjustmentsRef.current = globalAdjustments;
  const inkOverridesRef = useRef<Record<string, string> | undefined>(inkOverrides);
  inkOverridesRef.current = inkOverrides;
  const onInkOverridesRemappedRef = useRef(onInkOverridesRemapped);
  onInkOverridesRemappedRef.current = onInkOverridesRemapped;
  const rainbowRollsRef = useRef<RainbowRoll[] | undefined>(rainbowRolls);
  rainbowRollsRef.current = rainbowRolls;
  const onRainbowRollsRemappedRef = useRef(onRainbowRollsRemapped);
  onRainbowRollsRemappedRef.current = onRainbowRollsRemapped;

  const currentStepRef = useRef<number>(currentStep);
  const isCumulativeModeRef = useRef<boolean>(isCumulativeMode);
  const shapeSmoothingRef = useRef<number>(shapeSmoothing);
  const minIslandAreaRef = useRef<number>(minIslandArea);
  const protectDarkestInkRef = useRef<boolean>(protectDarkestInk);
  const overprintModeRef = useRef<OverprintMode>(overprintMode);
  const inkOpacityRef = useRef<number>(inkOpacity);
  const paperHexRef = useRef<string>(paperHex);
  const showChangedOverlayRef = useRef<boolean>(showChangedOverlay);
  const showEditedOverlayRef = useRef<boolean>(showEditedOverlay);
  const renderRawComparisonRef = useRef<boolean>(renderRawComparison);
  const hiddenInkIdsRef = useRef<ReadonlySet<string> | undefined>(hiddenInkIds);
  const soloInkIdRef = useRef<string | null>(soloInkId);
  const onRemapNoticeRef = useRef(onRemapNotice);

  currentStepRef.current = currentStep;
  isCumulativeModeRef.current = isCumulativeMode;
  shapeSmoothingRef.current = shapeSmoothing;
  minIslandAreaRef.current = minIslandArea;
  protectDarkestInkRef.current = protectDarkestInk;
  overprintModeRef.current = overprintMode;
  inkOpacityRef.current = inkOpacity;
  paperHexRef.current = paperHex;
  showChangedOverlayRef.current = showChangedOverlay;
  showEditedOverlayRef.current = showEditedOverlay;
  renderRawComparisonRef.current = renderRawComparison;
  hiddenInkIdsRef.current = hiddenInkIds;
  soloInkIdRef.current = soloInkId;
  onRemapNoticeRef.current = onRemapNotice;

  const clusterAssignmentsRef = useRef<ClusterCache | null>(null);

  // Fast Tier: O(K) overprint plan + K-entry LUT render (1-2ms)
  const renderPassOutput = useCallback(
    (
      cache: ClusterCache,
      activeInks: Ink[] = inksRef.current,
      step: number = currentStepRef.current,
      cumulative: boolean = isCumulativeModeRef.current,
      mode: OverprintMode = overprintModeRef.current,
      opacity: number = inkOpacityRef.current,
      paper: string = paperHexRef.current,
      showChanged: boolean = showChangedOverlayRef.current,
      renderRaw: boolean = renderRawComparisonRef.current,
      adj: GlobalColorAdjustments = globalAdjustmentsRef.current,
      showEdited: boolean = showEditedOverlayRef.current,
      hiddenIds: ReadonlySet<string> | undefined = hiddenInkIdsRef.current,
      soloId: string | null = soloInkIdRef.current,
      activeRolls: RainbowRoll[] | undefined = rainbowRollsRef.current
    ) => {
      const displaySwatches =
        activeInks.length > 0 ? inksToDisplaySwatches(activeInks, adj) : cache.swatches;
      if (displaySwatches.length === 0) return;

      renderCountersRef.current.fast++;

      const plan = planStack(displaySwatches, {
        overprintMode: mode,
        inkOpacity: opacity,
        paperHex: paper,
      });
      overprintPlanRef.current = plan;
      setOverprintPlan(plan);

      let compiledRolls: CompiledRainbowRollSet | undefined;
      if (activeRolls && activeRolls.length > 0 && activeInks.length > 0) {
        const stackKey = `${cache.previewWidth}x${cache.previewHeight}|${activeInks.map((i) => i.id).join(',')}|${plan.stack.map((c) => c.hex).join(',')}`;
        const cachedRoll = compiledRollsCacheRef.current;
        if (
          cachedRoll &&
          cachedRoll.labels === cache.indices &&
          cachedRoll.editLayer === editLayerRef.current &&
          cachedRoll.rolls === activeRolls &&
          cachedRoll.stackKey === stackKey
        ) {
          compiledRolls = cachedRoll.result;
        } else {
          compiledRolls = compileRainbowRolls({
            rolls: activeRolls,
            inkIds: activeInks.map((ink) => ink.id),
            stackColors: plan.stack,
            labels: cache.indices,
            baseWidth: cache.width,
            baseHeight: cache.height,
            outputWidth: cache.previewWidth,
            outputHeight: cache.previewHeight,
            editLayer: editLayerRef.current,
          });
          compiledRollsCacheRef.current = {
            labels: cache.indices,
            editLayer: editLayerRef.current,
            rolls: activeRolls,
            stackKey,
            result: compiledRolls,
          };
        }
      } else {
        compiledRollsCacheRef.current = null;
      }
      compiledRainbowRollsRef.current = compiledRolls;
      setCompiledRainbowRolls(compiledRolls);

      let hiddenMask: Uint8Array | undefined;
      if (hiddenIds && hiddenIds.size > 0 && activeInks.length > 0) {
        hiddenMask = new Uint8Array(activeInks.length);
        for (let i = 0; i < activeInks.length; i++) {
          if (hiddenIds.has(activeInks[i].id)) hiddenMask[i] = 1;
        }
      }
      const soloIndex =
        soloId && activeInks.length > 0
          ? activeInks.findIndex((ink) => ink.id === soloId)
          : -1;

      renderLutToCanvas(
        outputCanvasRef.current,
        plan,
        step,
        cumulative,
        cache.previewIndices,
        cache.previewWidth,
        cache.previewHeight,
        showChanged ? cache.changedMask : undefined,
        cache.width,
        editLayerRef.current,
        showEdited,
        hiddenMask,
        soloIndex >= 0 ? soloIndex : null,
        compiledRolls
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
      setOutputPaintVersion((v) => v + 1);
      setIsProcessing(false);
    },
    [outputCanvasRef, rawOutputCanvasRef]
  );

  // Fast dirty-rect repaint during active brush stroke
  const repaintDirtyRect = useCallback(
    (rect: DirtyRect) => {
      const cache = clusterAssignmentsRef.current;
      const plan = overprintPlanRef.current;
      if (!cache || !plan) return;

      renderCountersRef.current.fast++;
      const activeInks = inksRef.current;
      const hiddenIds = hiddenInkIdsRef.current;
      let hiddenMask: Uint8Array | undefined;
      if (hiddenIds && hiddenIds.size > 0 && activeInks.length > 0) {
        hiddenMask = new Uint8Array(activeInks.length);
        for (let i = 0; i < activeInks.length; i++) {
          if (hiddenIds.has(activeInks[i].id)) hiddenMask[i] = 1;
        }
      }
      const soloId = soloInkIdRef.current;
      const soloIndex =
        soloId && activeInks.length > 0
          ? activeInks.findIndex((ink) => ink.id === soloId)
          : -1;
      renderDirtyRectToCanvas(
        outputCanvasRef.current,
        plan,
        currentStepRef.current,
        isCumulativeModeRef.current,
        cache.previewIndices,
        cache.previewWidth,
        cache.previewHeight,
        cache.width,
        cache.height,
        rect,
        editLayerRef.current,
        showChangedOverlayRef.current ? cache.changedMask : undefined,
        showEditedOverlayRef.current,
        hiddenMask,
        soloIndex >= 0 ? soloIndex : null,
        compiledRainbowRollsRef.current
      );
    },
    [outputCanvasRef]
  );

  // Recompute coverage stats from final labels (base + edits) and bump revision
  const commitEditStats = useCallback(() => {
    const cache = clusterAssignmentsRef.current;
    const activeInks = inksRef.current;
    if (!cache || activeInks.length === 0) return;

    const finalLabels = composeFinalLabels(cache.indices, editLayerRef.current, activeInks.length);
    const { coverage } = computeInkCoverage(finalLabels, activeInks.length);

    setSmoothingStats((prev) =>
      prev
        ? { ...prev, coverage }
        : {
            specksRemoved: 0,
            changedPixels: 0,
            totalPixels: finalLabels.length,
            reassignedPercent: 0,
            droppedInks: 0,
            coverage,
          }
    );
    setRevision((r) => r + 1);
    if (rainbowRollsRef.current && rainbowRollsRef.current.length > 0) {
      // Invalidate rainbow-roll geometry cache because editLayer pixels were mutated in place
      compiledRollsCacheRef.current = null;
      renderPassOutput(cache, activeInks);
    }
  }, [renderPassOutput]);

  // Reconcile new palette with previous overrides & edits using remapByNearestColor
  const reconcileInksAndEdits = useCallback(
    (newSwatches: ColorSwatch[], width: number, height: number): Ink[] => {
      const prevInks = inksRef.current;
      const nextInks = swatchesToInks(newSwatches, prevInks);
      const numPixels = width * height;

      if (prevInks.length === 0) {
        if (editLayerRef.current && editLayerRef.current.length !== numPixels) {
          editLayerRef.current = null;
        }
        return nextInks;
      }

      const hasOverrides = prevInks.some((ink) => Boolean(ink.overrideColor));
      const hasEdits = Boolean(editLayerRef.current);
      const prevRolls = rainbowRollsRef.current ?? [];
      const hasRolls = prevRolls.length > 0;

      if (!hasOverrides && !hasEdits && !hasRolls) {
        return nextInks;
      }

      const remap = remapByNearestColor(prevInks, nextInks, 25);
      let droppedOverrides = 0;

      if (hasOverrides) {
        const assignedNew = new Set<number>();
        const remappedMap: Record<string, string> = {};
        for (let i = 0; i < prevInks.length; i++) {
          const override = prevInks[i].overrideColor;
          if (!override) continue;
          const mappedIdx = remap.indexMap[i];
          if (mappedIdx >= 0 && !assignedNew.has(mappedIdx)) {
            nextInks[mappedIdx] = { ...nextInks[mappedIdx], overrideColor: override };
            remappedMap[nextInks[mappedIdx].id] = override.hex;
            assignedNew.add(mappedIdx);
          } else {
            droppedOverrides++;
          }
        }
        onInkOverridesRemappedRef.current?.(remappedMap);
      }

      let droppedRolls = 0;
      if (hasRolls) {
        const remappedRolls = remapRainbowRolls(prevRolls, remap.idMap);
        rainbowRollsRef.current = remappedRolls.nextRolls;
        droppedRolls = remappedRolls.droppedCount;
        onRainbowRollsRemappedRef.current?.(remappedRolls.nextRolls);
      }

      let droppedEditPixels = 0;
      if (editLayerRef.current) {
        if (editLayerRef.current.length !== numPixels) {
          editLayerRef.current = null;
        } else {
          const remappedEdits = remapEditLayer(editLayerRef.current, remap.indexMap);
          editLayerRef.current = remappedEdits.nextEditLayer;
          droppedEditPixels = remappedEdits.droppedPixels;
        }
      }

      const notices: string[] = [];
      if (droppedOverrides > 0) {
        notices.push(
          `${droppedOverrides} recolor override${droppedOverrides === 1 ? '' : 's'} dropped (no close ink match)`
        );
      }
      if (droppedRolls > 0) {
        notices.push(
          `${droppedRolls} gradient${droppedRolls === 1 ? '' : 's'} removed (fewer than 2 matching inks)`
        );
      }
      if (droppedEditPixels > 0) {
        notices.push(`${droppedEditPixels.toLocaleString()} painted pixels reverted (no close ink match)`);
      }
      if (notices.length > 0) {
        onRemapNoticeRef.current?.(notices.join('; '));
      }

      return nextInks;
    },
    []
  );

  // Apply completed Heavy-tier quantization result
  const applyQuantizeResult = useCallback(
    (res: {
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
      renderCountersRef.current.heavy++;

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

      const nextInks = reconcileInksAndEdits(finalSmooth.activeSwatches, res.width, res.height);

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
      inksRef.current = nextInks;

      const finalLabels = composeFinalLabels(cache.indices, editLayerRef.current, nextInks.length);
      const coverage = editLayerRef.current
        ? computeInkCoverage(finalLabels, nextInks.length).coverage
        : finalSmooth.stats.coverage;

      const clampedStep =
        nextInks.length > 0
          ? Math.max(1, Math.min(currentStepRef.current, nextInks.length))
          : currentStepRef.current;

      setInks(nextInks);
      setImageSize({ width: res.width, height: res.height });
      setSmoothingStats({ ...finalSmooth.stats, coverage });
      setCurrentStep(clampedStep);
      setRevision((r) => r + 1);
      renderPassOutput(cache, nextInks, clampedStep);
    },
    [reconcileInksAndEdits, renderPassOutput, setCurrentStep]
  );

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

        renderCountersRef.current.medium++;

        const nextInks = reconcileInksAndEdits(msg.activeSwatches, cached.width, cached.height);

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
        inksRef.current = nextInks;

        const finalLabels = composeFinalLabels(updated.indices, editLayerRef.current, nextInks.length);
        const coverage = editLayerRef.current
          ? computeInkCoverage(finalLabels, nextInks.length).coverage
          : msg.stats.coverage;

        const clampedStep =
          nextInks.length > 0
            ? Math.max(1, Math.min(currentStepRef.current, nextInks.length))
            : currentStepRef.current;

        setInks(nextInks);
        setSmoothingStats({ ...msg.stats, coverage });
        setCurrentStep(clampedStep);
        setRevision((r) => r + 1);
        renderPassOutput(updated, nextInks, clampedStep);
      }
    };

    worker.onerror = () => {
      setIsProcessing(false);
    };

    workerRef.current = worker;
    syncedWorkerImageKeyRef.current = '';

    return () => {
      quantizeRequestIdRef.current++;
      smoothRequestIdRef.current++;
      syncedWorkerImageKeyRef.current = '';
      worker?.terminate();
      workerRef.current = null;
    };
  }, [applyQuantizeResult, reconcileInksAndEdits, renderPassOutput, setCurrentStep]);

  useHiddenTabTrim(() => {
    syncBaseLabRef.current = null;
    syncFilteredRef.current = null;
    if (workerRef.current && !isProcessingRef.current) {
      syncedWorkerImageKeyRef.current = '';
      workerRef.current.postMessage({ type: 'trim-cache' } satisfies QuantizeWorkerRequest);
    }
  });

  // Heavy Tier dispatch: Stage A pre-filter + K-Means + assignment
  const dispatchQuantize = () => {
    const origCanvas = originalCanvasRef.current;
    if (!origCanvas) return;

    const width = origCanvas.width;
    const height = origCanvas.height;
    if (width <= 0 || height <= 0) return;

    setIsProcessing(true);
    const requestId = ++quantizeRequestIdRef.current;

    const basePayload = {
      width,
      height,
      paletteSize,
      motherMix,
      motherHex,
      pinnedColors,
      colorSpace,
      samplingMethod,
      shapeSmoothing: shapeSmoothingRef.current,
      minIslandArea: minIslandAreaRef.current,
      protectDarkestInk: protectDarkestInkRef.current,
    };

    if (workerRef.current) {
      const imgKey = `${imageVersion}|${width}x${height}`;
      const needsPixels = syncedWorkerImageKeyRef.current !== imgKey;
      let pixels: Uint8ClampedArray | undefined;
      const transfers: Transferable[] = [];
      if (needsPixels) {
        const origCtx = origCanvas.getContext('2d', { willReadFrequently: true });
        if (!origCtx) return;
        const imgData = origCtx.getImageData(0, 0, width, height);
        // Zero-copy transfer: imgData.data owns a fresh unshared ArrayBuffer
        pixels = imgData.data;
        transfers.push(pixels.buffer);
        syncedWorkerImageKeyRef.current = imgKey;
      }
      const message: QuantizeWorkerRequest = {
        type: 'quantize',
        requestId,
        imageVersion,
        preFilterMode,
        preFilterRadius,
        pixels,
        ...basePayload,
      };
      workerRef.current.postMessage(message, transfers);
      return;
    }

    const origCtx = origCanvas.getContext('2d', { willReadFrequently: true });
    if (!origCtx) return;
    const imgData = origCtx.getImageData(0, 0, width, height);
    const pixels = imgData.data;
    const payload = { pixels, ...basePayload };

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
    samplingMethod,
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
      prev.samplingMethod !== samplingMethod ||
      prev.motherHex !== motherHex ||
      prev.pinnedColors !== pinnedColors ||
      prev.preFilterMode !== preFilterMode;

    // Clear editLayer when a brand new image is loaded
    if (prev.imageVersion !== imageVersion && prev.imageVersion > 0) {
      editLayerRef.current = null;
    }

    prevImmediateDepsRef.current = {
      motherHex,
      pinnedColors,
      colorSpace,
      samplingMethod,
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
    samplingMethod,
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

      renderCountersRef.current.medium++;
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

      const nextInks = reconcileInksAndEdits(smoothed.activeSwatches, cached.width, cached.height);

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
      inksRef.current = nextInks;

      const finalLabels = composeFinalLabels(updated.indices, editLayerRef.current, nextInks.length);
      const coverage = editLayerRef.current
        ? computeInkCoverage(finalLabels, nextInks.length).coverage
        : smoothed.stats.coverage;

      const clampedStep =
        nextInks.length > 0
          ? Math.max(1, Math.min(currentStepRef.current, nextInks.length))
          : currentStepRef.current;

      setInks(nextInks);
      setSmoothingStats({ ...smoothed.stats, coverage });
      setCurrentStep(clampedStep);
      setRevision((r) => r + 1);
      renderPassOutput(updated, nextInks, clampedStep);
    }, 140);

    return () => window.clearTimeout(timer);
  }, [shapeSmoothing, minIslandArea, protectDarkestInk]);

  // Clamp currentStep whenever inks changes
  useEffect(() => {
    if (inks.length > 0) {
      setCurrentStep((prev) => Math.max(1, Math.min(prev, inks.length)));
    }
  }, [inks, setCurrentStep]);

  // Fast Tier sync when controlled inkOverrides changes (e.g. recolor picker or Undo/Redo)
  useEffect(() => {
    if (!inkOverrides || inksRef.current.length === 0) return;

    let changed = false;
    const nextInks = inksRef.current.map((ink) => {
      const targetHex = inkOverrides[ink.id];
      const currentHex = ink.overrideColor?.hex;
      if (targetHex === currentHex) return ink;
      changed = true;
      if (!targetHex) {
        const { overrideColor: _removed, ...rest } = ink;
        return rest;
      }
      return { ...ink, overrideColor: hexToRgbColor(targetHex) };
    });

    if (!changed) return;
    inksRef.current = nextInks;
    setInks(nextInks);
    setRevision((r) => r + 1);
    if (clusterAssignmentsRef.current) {
      renderPassOutput(clusterAssignmentsRef.current, nextInks);
    }
  }, [inkOverrides, renderPassOutput]);

  // Fast Tier effect: pass stepping, cumulative toggle, overprint settings, global recolor, and overlays
  useEffect(() => {
    if (clusterAssignmentsRef.current && inksRef.current.length > 0) {
      renderPassOutput(
        clusterAssignmentsRef.current,
        inksRef.current,
        currentStep,
        isCumulativeMode,
        overprintMode,
        inkOpacity,
        paperHex,
        showChangedOverlay,
        renderRawComparison,
        globalAdjustments,
        showEditedOverlay,
        hiddenInkIds,
        soloInkId,
        rainbowRolls
      );
    }
  }, [
    currentStep,
    isCumulativeMode,
    overprintMode,
    inkOpacity,
    paperHex,
    showChangedOverlay,
    showEditedOverlay,
    globalAdjustments,
    renderRawComparison,
    hiddenInkIds,
    soloInkId,
    rainbowRolls,
    renderPassOutput,
  ]);

  // Fast-tier per-ink override (no k-means, no reassignment)
  const setInkOverride = useCallback(
    (inkId: string, hex: string | null) => {
      const nextInks = inksRef.current.map((ink) => {
        if (ink.id !== inkId) return ink;
        if (!hex) {
          const { overrideColor: _removed, ...rest } = ink;
          return rest;
        }
        return { ...ink, overrideColor: hexToRgbColor(hex) };
      });
      inksRef.current = nextInks;
      setInks(nextInks);
      setRevision((r) => r + 1);
      if (clusterAssignmentsRef.current) {
        renderPassOutput(clusterAssignmentsRef.current, nextInks);
      }
    },
    [renderPassOutput]
  );

  // Fast-tier reset all per-ink overrides
  const resetAllInkOverrides = useCallback(() => {
    const nextInks = inksRef.current.map((ink) => {
      if (!ink.overrideColor) return ink;
      const { overrideColor: _removed, ...rest } = ink;
      return rest;
    });
    inksRef.current = nextInks;
    setInks(nextInks);
    setRevision((r) => r + 1);
    if (clusterAssignmentsRef.current) {
      renderPassOutput(clusterAssignmentsRef.current, nextInks);
    }
  }, [renderPassOutput]);

  // Explicit user-triggered pass re-sort by displayed CIELAB L* (lightest to darkest)
  const sortInksByLightness = useCallback(() => {
    const cache = clusterAssignmentsRef.current;
    const prevInks = inksRef.current;
    if (!cache || prevInks.length <= 1) return;

    const adj = globalAdjustmentsRef.current;
    const displaySwatches = inksToDisplaySwatches(prevInks, adj);
    const order = prevInks.map((ink, oldIdx) => ({
      ink,
      oldIdx,
      displayL: rgbToLab(
        displaySwatches[oldIdx].r,
        displaySwatches[oldIdx].g,
        displaySwatches[oldIdx].b
      )[0],
    }));

    order.sort((a, b) => b.displayL - a.displayL);

    const oldToNew = new Uint8Array(prevInks.length);
    const nextInks: Ink[] = order.map((entry, newIdx) => {
      oldToNew[entry.oldIdx] = newIdx;
      return { ...entry.ink, passIndex: newIdx };
    });

    const remapBuf = (buf: Uint8Array): Uint8Array => {
      const out = new Uint8Array(buf.length);
      for (let p = 0; p < buf.length; p++) {
        out[p] = oldToNew[buf[p]];
      }
      return out;
    };

    const nextIndices = remapBuf(cache.indices);
    const nextPreview =
      cache.previewIndices === cache.indices ? nextIndices : remapBuf(cache.previewIndices);

    if (editLayerRef.current) {
      const nextEdits = new Uint8Array(editLayerRef.current.length);
      for (let p = 0; p < editLayerRef.current.length; p++) {
        const e = editLayerRef.current[p];
        if (e === PAPER_EDIT_VALUE) {
          nextEdits[p] = PAPER_EDIT_VALUE;
        } else if (e > 0) {
          nextEdits[p] = oldToNew[e - 1] + 1;
        }
      }
      editLayerRef.current = nextEdits;
    }

    const updated: ClusterCache = {
      ...cache,
      swatches: inksToDisplaySwatches(nextInks, DEFAULT_GLOBAL_ADJUSTMENTS),
      indices: nextIndices,
      previewIndices: nextPreview,
    };
    clusterAssignmentsRef.current = updated;
    inksRef.current = nextInks;
    setInks(nextInks);

    const finalLabels = composeFinalLabels(updated.indices, editLayerRef.current, nextInks.length);
    const { coverage } = computeInkCoverage(finalLabels, nextInks.length);
    setSmoothingStats((prev) => (prev ? { ...prev, coverage } : prev));
    setRevision((r) => r + 1);
    renderPassOutput(updated, nextInks);
  }, [renderPassOutput]);

  // Remove inks with 0 pixels (e.g. after painting/replacing) and reindex labels + edits
  const removeUnusedInks = useCallback(() => {
    const cache = clusterAssignmentsRef.current;
    const prevInks = inksRef.current;
    if (!cache || prevInks.length <= 1) return;

    const finalLabels = composeFinalLabels(cache.indices, editLayerRef.current, prevInks.length);
    const { counts } = computeInkCoverage(finalLabels, prevInks.length);

    const keptIndices: number[] = [];
    for (let i = 0; i < prevInks.length; i++) {
      if (counts[i] > 0) keptIndices.push(i);
    }
    if (keptIndices.length === prevInks.length || keptIndices.length === 0) return;

    const oldToNew = new Int16Array(prevInks.length);
    oldToNew.fill(-1);
    const nextInks: Ink[] = keptIndices.map((oldIdx, newIdx) => {
      oldToNew[oldIdx] = newIdx;
      return { ...prevInks[oldIdx], passIndex: newIdx };
    });

    const remapBuf = (buf: Uint8Array): Uint8Array => {
      const out = new Uint8Array(buf.length);
      for (let p = 0; p < buf.length; p++) {
        const mapped = oldToNew[buf[p]];
        out[p] = mapped >= 0 ? mapped : 0;
      }
      return out;
    };

    const nextIndices = remapBuf(cache.indices);
    const nextPreview =
      cache.previewIndices === cache.indices ? nextIndices : remapBuf(cache.previewIndices);

    if (editLayerRef.current) {
      const remapped = remapEditLayer(editLayerRef.current, oldToNew);
      editLayerRef.current = remapped.nextEditLayer;
    }

    const updated: ClusterCache = {
      ...cache,
      swatches: inksToDisplaySwatches(nextInks, DEFAULT_GLOBAL_ADJUSTMENTS),
      indices: nextIndices,
      previewIndices: nextPreview,
    };
    clusterAssignmentsRef.current = updated;
    inksRef.current = nextInks;

    const nextFinal = composeFinalLabels(updated.indices, editLayerRef.current, nextInks.length);
    const { coverage } = computeInkCoverage(nextFinal, nextInks.length);
    const clampedStep = Math.max(1, Math.min(currentStepRef.current, nextInks.length));

    setInks(nextInks);
    setSmoothingStats((prev) => (prev ? { ...prev, coverage } : prev));
    setCurrentStep(clampedStep);
    setRevision((r) => r + 1);
    renderPassOutput(updated, nextInks, clampedStep);
  }, [renderPassOutput, setCurrentStep]);

  // Display swatches derived from Ink[] + globalAdjustments + overprintPlan
  const displaySwatches = useMemo<ColorSwatch[]>(
    () => inksToDisplaySwatches(inks, globalAdjustments),
    [inks, globalAdjustments]
  );

  const enrichedSwatches = useMemo<ColorSwatch[]>(() => {
    if (!overprintPlan || overprintPlan.inks.length !== displaySwatches.length) {
      return displaySwatches;
    }
    return displaySwatches.map((s, idx) => {
      const ink = overprintPlan.inks[idx];
      return {
        ...s,
        inkR: ink.r,
        inkG: ink.g,
        inkB: ink.b,
        inkHex: ink.hex,
      };
    });
  }, [displaySwatches, overprintPlan]);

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

    const nextInks = reconcileInksAndEdits(smoothed.activeSwatches, cached.width, cached.height);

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
    inksRef.current = nextInks;

    const clampedStep = Math.max(1, Math.min(currentStep, nextInks.length));
    setInks(nextInks);
    setSmoothingStats(smoothed.stats);
    setCurrentStep(clampedStep);
    setRevision((r) => r + 1);
    renderPassOutput(updated, nextInks, clampedStep);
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

    const nextInks = reconcileInksAndEdits(smoothed.activeSwatches, cached.width, cached.height);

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
    inksRef.current = nextInks;

    const clampedStep = Math.max(1, Math.min(currentStep, nextInks.length));
    setInks(nextInks);
    setSmoothingStats(smoothed.stats);
    setCurrentStep(clampedStep);
    setRevision((r) => r + 1);
    renderPassOutput(updated, nextInks, clampedStep);
  };

  const getFinalLabels = useCallback((): Uint8Array | null => {
    const cache = clusterAssignmentsRef.current;
    if (!cache || inksRef.current.length === 0) return null;
    return composeFinalLabels(cache.indices, editLayerRef.current, inksRef.current.length);
  }, []);

  const getFinalPreviewLabels = useCallback((): ComposedPreviewLabels | null => {
    const cache = clusterAssignmentsRef.current;
    if (!cache || inksRef.current.length === 0) return null;
    return composePreviewLabels(
      cache.previewIndices,
      cache.previewWidth,
      cache.previewHeight,
      editLayerRef.current,
      cache.width,
      cache.height,
      inksRef.current.length
    );
  }, []);

  const triggerFastRepaint = useCallback(() => {
    const cache = clusterAssignmentsRef.current;
    if (!cache || inksRef.current.length === 0) return;
    renderPassOutput(cache, inksRef.current);
  }, [renderPassOutput]);

  return {
    inks,
    swatches: enrichedSwatches,
    overprintPlan,
    overprintPlanRef,
    compiledRainbowRolls,
    smoothingStats,
    isProcessing,
    setIsProcessing,
    hasOutput,
    revision,
    outputPaintVersion,
    imageSize,
    clusterAssignmentsRef,
    editLayerRef,
    renderCountersRef,
    nearDuplicatePairs,
    handleMergeSwatches,
    handleMergeAllNearDuplicates,
    setInkOverride,
    resetAllInkOverrides,
    sortInksByLightness,
    removeUnusedInks,
    repaintDirtyRect,
    commitEditStats,
    getFinalLabels,
    getFinalPreviewLabels,
    triggerFastRepaint,
  };
};
