/**
 * useStudioController
 *
 * Composes every piece of Quantization Studio state (snapshot history, image
 * source, quantization worker, pixel edits, analysis, I/O, and UI chrome) into
 * one grouped object that StudioProvider exposes via context.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GlobalColorAdjustments } from '../../../lib/color';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  isDefaultImageTransforms,
  summarizeImageTransforms,
  type ImageTransforms,
} from '../../../lib/imageTransforms';
import { countEditedPixels } from '../../../lib/labels';
import { putRgbaToCanvas } from '../../../lib/canvasUtils';
import {
  clampKeyBlockLineWidth,
  DEFAULT_KEY_BLOCK_LINE_WIDTH_PX,
  renderKeyBlockRgba,
} from '../../../lib/keyBlock';
import type { InsightActionId } from '../../../lib/insights';
import {
  DEFAULT_BLEND_SOFTNESS,
  estimateRainbowRollAngle,
  formatPassRangeLabel,
  normalizeAngle,
  rainbowRollsEqual,
  type RainbowRoll,
} from '../../../lib/rainbowRoll';
import type { StartingRecipe } from '../../../lib/recipes';
import type { ImageCoord } from '../../../lib/viewport';
import { useQuantizationWorker } from '../../../hooks/useQuantizationWorker';
import { loadDraft, useDraftAutoSave } from '../../studios/shared/useDraftPersistence';
import {
  useLazyWakeOnChange,
  useStudioPreviewCache,
  useStudioPreviewRestore,
} from '../../studios/shared/useStudioPreviewCache';
import { DEFAULT_STUDIO_SETTINGS, studioSettingsReducer } from '../studioSettings';
import { useStudioHistory } from '../useStudioHistory';
import {
  QUANTIZATION_DRAFT_KEY,
  QUANTIZATION_PHOTO_DRAFT_KEY,
  validateQuantizationDraft,
  type QuantizationStudioDraft,
} from './quantizationDraft';
import { sampleCanvasAtCoord } from './studioFileUtils';
import { useImageSource } from './useImageSource';
import { useUnifiedHistory } from './useUnifiedHistory';
import { usePaintTools } from './usePaintTools';
import { useStudioAnalysis } from './useStudioAnalysis';
import { useStudioIO } from './useStudioIO';
import type {
  CanvasViewMode,
  CanvasViewportHandle,
  InspectorTab,
  RailTool,
  SplitCompareBase,
  StudioMode,
} from './types';

const NOTICE_TIMEOUT_MS = 5000;

export interface UseStudioControllerParams {
  initialImageSrc?: string;
}

export const useStudioController = ({ initialImageSrc }: UseStudioControllerParams) => {
  // ---------------------------------------------------------------------------
  // Undoable studio snapshot (settings, pinned colors, toggles, ink overrides)
  // ---------------------------------------------------------------------------
  const {
    state: historyState,
    pastLength: studioPastLength,
    canUndo,
    canRedo,
    dispatchSettings,
    updateSnapshot,
    replaceSnapshot,
    undo,
    redo,
    clearFuture: clearStudioFuture,
  } = useStudioHistory();

  const {
    settings,
    pinnedColors,
    isCumulativeMode,
    isMirrored,
    globalAdjustments,
    inkOverrides,
    rainbowRolls,
  } = historyState;

  // ---------------------------------------------------------------------------
  // Canvas + hidden input refs
  // ---------------------------------------------------------------------------
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const rawOutputCanvasRef = useRef<HTMLCanvasElement>(null);
  const keyBlockCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const viewportApiRef = useRef<CanvasViewportHandle | null>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const settingsImportInputRef = useRef<HTMLInputElement>(null);
  const paletteImportInputRef = useRef<HTMLInputElement>(null);

  // ---------------------------------------------------------------------------
  // UI chrome state
  // ---------------------------------------------------------------------------
  const [studioMode, setStudioModeState] = useState<StudioMode>('simple');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('adjust');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [isImageEditorOpen, setIsImageEditorOpen] = useState<boolean>(false);
  const [imageTransforms, setImageTransforms] = useState<ImageTransforms>(DEFAULT_IMAGE_TRANSFORMS);
  const [isZoomToolActive, setIsZoomToolActive] = useState<boolean>(false);
  const [viewportZoom, setViewportZoom] = useState<number>(1);
  const [currentStep, setCurrentStep] = useState<number>(DEFAULT_STUDIO_SETTINGS.paletteSize);
  const [isPlayingPasses, setIsPlayingPasses] = useState<boolean>(false);
  const [customTargetSeed, setCustomTargetSeed] = useState<string>('#3b82f6');
  const [isEyedropperActive, setIsEyedropperActive] = useState<boolean>(false);
  const [showChangedOverlay, setShowChangedOverlay] = useState<boolean>(false);
  const [showEditedOverlay, setShowEditedOverlay] = useState<boolean>(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const [editingStripInkId, setEditingStripInkId] = useState<string | null>(null);
  const [appliedRecipeBanner, setAppliedRecipeBanner] = useState<string | null>(null);
  const [canvasViewMode, setCanvasViewMode] = useState<CanvasViewMode>('output');
  const [splitCompareBase, setSplitCompareBase] = useState<SplitCompareBase>('source');
  const [keyBlockLineWidth, setKeyBlockLineWidthState] = useState<number>(
    DEFAULT_KEY_BLOCK_LINE_WIDTH_PX
  );
  const setKeyBlockLineWidth = useCallback((value: number) => {
    setKeyBlockLineWidthState(clampKeyBlockLineWidth(value));
  }, []);
  const [remapToast, setRemapToast] = useState<string | null>(null);
  const [hiddenInkIds, setHiddenInkIds] = useState<Set<string>>(() => new Set());
  const [soloInkId, setSoloInkId] = useState<string | null>(null);
  const [printWidthIn, setPrintWidthIn] = useState<number>(8);
  const [draftHydrated, setDraftHydrated] = useState<boolean>(false);

  const prevPaletteSizeRef = useRef<number>(settings.paletteSize);
  const rollSeqRef = useRef<number>(1);

  // Restore saved localStorage draft client-side only (prevents SSR hydration mismatch).
  // Runs before `useImageSource`'s async IndexedDB photo restore so `settings.maxDimension`
  // is already hydrated before the restored photo draws to the source canvas.
  useEffect(() => {
    if (!initialImageSrc) {
      const saved = loadDraft(QUANTIZATION_DRAFT_KEY, validateQuantizationDraft);
      if (saved) {
        prevPaletteSizeRef.current = saved.snapshot.settings.paletteSize;
        for (const roll of saved.snapshot.rainbowRolls) {
          const m = /^roll-(\d+)$/.exec(roll.id);
          if (m) {
            rollSeqRef.current = Math.max(rollSeqRef.current, Number(m[1]) + 1);
          }
        }
        replaceSnapshot(saved.snapshot);
        setImageTransforms(saved.imageTransforms);
        setStudioModeState(saved.studioMode);
        setInspectorTab(saved.inspectorTab);
        setCanvasViewMode(saved.canvasViewMode);
        setSplitCompareBase(saved.splitCompareBase);
        setKeyBlockLineWidthState(saved.keyBlockLineWidth);
        setCurrentStep(saved.currentStep);
        setShowChangedOverlay(saved.showChangedOverlay);
        setShowEditedOverlay(saved.showEditedOverlay);
      }
    }
    setDraftHydrated(true);
  }, [initialImageSrc, replaceSnapshot]);

  const draftPayload = useMemo<QuantizationStudioDraft>(
    () => ({
      snapshot: historyState,
      imageTransforms,
      studioMode,
      inspectorTab,
      canvasViewMode,
      splitCompareBase,
      keyBlockLineWidth,
      currentStep,
      showChangedOverlay,
      showEditedOverlay,
    }),
    [
      historyState,
      imageTransforms,
      studioMode,
      inspectorTab,
      canvasViewMode,
      splitCompareBase,
      keyBlockLineWidth,
      currentStep,
      showChangedOverlay,
      showEditedOverlay,
    ]
  );

  useDraftAutoSave(QUANTIZATION_DRAFT_KEY, draftPayload, draftHydrated && !initialImageSrc);

  const announce = useCallback((msg: string) => {
    setLiveAnnouncement(msg);
  }, []);

  const showRemapToast = useCallback((msg: string) => {
    setRemapToast(msg);
  }, []);

  useEffect(() => {
    if (!remapToast) return;
    const t = window.setTimeout(() => setRemapToast(null), NOTICE_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, [remapToast]);

  // ---------------------------------------------------------------------------
  // Source image
  // ---------------------------------------------------------------------------
  const setIsProcessingRef = useRef<(value: boolean) => void>(() => {});
  const previewRestore = useStudioPreviewRestore({
    studioKey: initialImageSrc ? undefined : QUANTIZATION_PHOTO_DRAFT_KEY,
    disableRestore: Boolean(initialImageSrc),
    forceWake: draftHydrated && canvasViewMode !== 'output',
  });
  const clearPreviewRef = useRef<() => void>(() => {});
  const handleSourceReplaced = useCallback(() => {
    setImageTransforms(DEFAULT_IMAGE_TRANSFORMS);
    clearPreviewRef.current();
  }, []);

  const image = useImageSource({
    initialImageSrc,
    draftStorageKey: initialImageSrc ? undefined : QUANTIZATION_PHOTO_DRAFT_KEY,
    deferInitialLoad: !draftHydrated || previewRestore.shouldDeferCompute,
    originalCanvasRef,
    maxDimension: settings.maxDimension,
    transforms: imageTransforms,
    onSourceReplaced: handleSourceReplaced,
    setIsProcessingRef,
  });

  const handleApplyImageTransforms = useCallback(
    (next: ImageTransforms) => {
      setImageTransforms(next);
      viewportApiRef.current?.resetZoom();
      const summary = summarizeImageTransforms(next);
      announce(summary ? `Applied image edits: ${summary}` : 'Restored original uncropped image');
    },
    [announce]
  );

  const handleResetImageTransforms = useCallback(() => {
    if (isDefaultImageTransforms(imageTransforms)) return;
    setImageTransforms(DEFAULT_IMAGE_TRANSFORMS);
    viewportApiRef.current?.resetZoom();
    announce('Reset image crop and edits');
  }, [announce, imageTransforms]);

  const imageTransformsSummary = useMemo(
    () => summarizeImageTransforms(imageTransforms),
    [imageTransforms]
  );

  // ---------------------------------------------------------------------------
  // Ink overrides + global adjustments (snapshot updaters)
  // ---------------------------------------------------------------------------
  const isUndoingRedoingRef = useRef<boolean>(false);

  const handleGlobalAdjustmentsChange = useCallback(
    (next: GlobalColorAdjustments) => {
      updateSnapshot((prev) => ({ ...prev, globalAdjustments: next }), 'GLOBAL_ADJUSTMENTS');
    },
    [updateSnapshot]
  );

  const handleSetInkOverride = useCallback(
    (inkId: string, hex: string | null) => {
      updateSnapshot(
        (prev) => {
          const next = { ...prev.inkOverrides };
          if (!hex) {
            delete next[inkId];
          } else {
            next[inkId] = hex.toLowerCase();
          }
          return { ...prev, inkOverrides: next };
        },
        `RECOLOR_${inkId}`
      );
    },
    [updateSnapshot]
  );

  const handleResetAllInkOverrides = useCallback(() => {
    updateSnapshot((prev) => ({ ...prev, inkOverrides: {} }));
  }, [updateSnapshot]);

  const handleInkOverridesRemapped = useCallback(
    (remapped: Record<string, string>) => {
      // Sync remapped overrides silently into current snapshot without adding an extra undo step
      isUndoingRedoingRef.current = true;
      updateSnapshot((prev) => ({ ...prev, inkOverrides: remapped }));
    },
    [updateSnapshot]
  );

  const rainbowRollsRef = useRef(rainbowRolls);
  rainbowRollsRef.current = rainbowRolls;

  const handleRainbowRollsRemapped = useCallback(
    (remapped: RainbowRoll[]) => {
      if (rainbowRollsEqual(rainbowRollsRef.current, remapped)) return;
      // Sync remapped rainbow rolls silently into current snapshot without adding an extra undo step
      isUndoingRedoingRef.current = true;
      updateSnapshot((prev) => ({ ...prev, rainbowRolls: remapped }));
    },
    [updateSnapshot]
  );

  // ---------------------------------------------------------------------------
  // Quantization worker
  // ---------------------------------------------------------------------------
  const worker = useQuantizationWorker({
    originalCanvasRef,
    outputCanvasRef,
    rawOutputCanvasRef,
    paletteSize: settings.paletteSize,
    preFilterMode: settings.preFilterMode,
    preFilterRadius: settings.preFilterRadius,
    shapeSmoothing: settings.shapeSmoothing,
    minIslandArea: settings.minIslandArea,
    protectDarkestInk: settings.protectDarkestInk,
    motherMix: settings.motherMix,
    motherHex: settings.motherHex,
    pinnedColors,
    colorSpace: settings.colorSpace,
    samplingMethod: settings.samplingMethod,
    imageVersion: image.imageVersion,
    currentStep,
    setCurrentStep,
    isCumulativeMode,
    overprintMode: settings.overprintMode,
    inkOpacity: settings.inkOpacity,
    paperHex: settings.paperHex,
    showChangedOverlay,
    showEditedOverlay,
    globalAdjustments,
    inkOverrides,
    onInkOverridesRemapped: handleInkOverridesRemapped,
    rainbowRolls,
    onRainbowRollsRemapped: handleRainbowRollsRemapped,
    renderRawComparison: canvasViewMode === 'split' && splitCompareBase === 'raw',
    hiddenInkIds,
    soloInkId,
    onRemapNotice: showRemapToast,
  });
  setIsProcessingRef.current = worker.setIsProcessing;

  const previewCache = useStudioPreviewCache({
    studioKey: initialImageSrc ? undefined : QUANTIZATION_PHOTO_DRAFT_KEY,
    outputCanvasRef,
    hasLiveOutput: worker.hasOutput,
    isProcessing: worker.isProcessing,
    renderToken: worker.outputPaintVersion,
    skipEncoding: canvasViewMode === 'key-block',
    restore: previewRestore,
  });
  clearPreviewRef.current = previewCache.clearPreview;

  const { clusterAssignmentsRef, editLayerRef } = worker;

  const handleCreateRainbowRoll = useCallback(
    (selectedInkIds: string[]): string | null => {
      const currentInks = worker.inks;
      const idToIndex = new Map<string, number>();
      currentInks.forEach((ink, idx) => idToIndex.set(ink.id, idx));

      const uniqueValidIds = Array.from(new Set(selectedInkIds)).filter((id) => idToIndex.has(id));
      if (uniqueValidIds.length < 2) return null;

      uniqueValidIds.sort((a, b) => idToIndex.get(a)! - idToIndex.get(b)!);
      const memberIndices = uniqueValidIds.map((id) => idToIndex.get(id)!);

      let angle = 180;
      const cache = clusterAssignmentsRef.current;
      if (cache) {
        angle = estimateRainbowRollAngle(
          cache.indices,
          cache.width,
          cache.height,
          memberIndices,
          editLayerRef.current,
          currentInks.length
        );
      }

      const id = `roll-${rollSeqRef.current++}`;
      const newRoll: RainbowRoll = {
        id,
        inkIds: uniqueValidIds,
        angle,
        colorSpace: 'oklab',
        boundsMode: 'region',
        stopSpacing: 'bands',
        reversed: false,
        blendSoftness: DEFAULT_BLEND_SOFTNESS,
      };

      const claimed = new Set(uniqueValidIds);
      updateSnapshot((prev) => {
        const pruned = prev.rainbowRolls
          .map((roll) => {
            const remainingIds = roll.inkIds.filter((inkId) => !claimed.has(inkId));
            let nextWeights = roll.bandWeights;
            if (nextWeights && remainingIds.length !== roll.inkIds.length) {
              const filtered: Record<string, number> = {};
              for (const remId of remainingIds) {
                if (typeof nextWeights[remId] === 'number') {
                  filtered[remId] = nextWeights[remId];
                }
              }
              nextWeights = Object.keys(filtered).length > 0 ? filtered : undefined;
            }
            return {
              ...roll,
              inkIds: remainingIds,
              bandWeights: nextWeights,
            };
          })
          .filter((roll) => roll.inkIds.length >= 2);
        return { ...prev, rainbowRolls: [...pruned, newRoll] };
      });

      const label = formatPassRangeLabel(memberIndices);
      announce(`Created rainbow roll gradient for ${label} at ${angle} degrees`);
      return id;
    },
    [announce, clusterAssignmentsRef, editLayerRef, updateSnapshot, worker.inks]
  );

  const handleUpdateRainbowRoll = useCallback(
    (
      rollId: string,
      patch: Partial<Omit<RainbowRoll, 'id'>>,
      coalesceKey: string | null = null
    ) => {
      updateSnapshot(
        (prev) => ({
          ...prev,
          rainbowRolls: prev.rainbowRolls.map((roll) => {
            if (roll.id !== rollId) return roll;
            return {
              ...roll,
              ...patch,
              angle: patch.angle !== undefined ? normalizeAngle(patch.angle) : roll.angle,
            };
          }),
        }),
        coalesceKey
      );
    },
    [updateSnapshot]
  );

  const handleAutoDetectRainbowRollAngle = useCallback(
    (rollId: string) => {
      const roll = rainbowRolls.find((r) => r.id === rollId);
      const cache = clusterAssignmentsRef.current;
      if (!roll || !cache) return;
      const idToIndex = new Map<string, number>();
      worker.inks.forEach((ink, idx) => idToIndex.set(ink.id, idx));
      const memberIndices = roll.inkIds
        .map((id) => idToIndex.get(id))
        .filter((i): i is number => i !== undefined)
        .sort((a, b) => a - b);
      if (memberIndices.length < 2) return;
      const angle = estimateRainbowRollAngle(
        cache.indices,
        cache.width,
        cache.height,
        memberIndices,
        editLayerRef.current,
        worker.inks.length
      );
      handleUpdateRainbowRoll(rollId, { angle });
      announce(`Auto-fitted gradient direction to ${angle} degrees`);
    },
    [
      announce,
      clusterAssignmentsRef,
      editLayerRef,
      handleUpdateRainbowRoll,
      rainbowRolls,
      worker.inks,
    ]
  );

  const handleRemoveRainbowRoll = useCallback(
    (rollId: string) => {
      updateSnapshot((prev) => ({
        ...prev,
        rainbowRolls: prev.rainbowRolls.filter((roll) => roll.id !== rollId),
      }));
      announce('Removed rainbow roll gradient');
    },
    [announce, updateSnapshot]
  );

  const handleClearAllRainbowRolls = useCallback(() => {
    updateSnapshot((prev) => ({ ...prev, rainbowRolls: [] }));
    announce('Removed all rainbow roll gradients');
  }, [announce, updateSnapshot]);

  const ensureEditLayer = useCallback((): Uint8Array | null => {
    const cache = clusterAssignmentsRef.current;
    if (!cache) return null;
    const len = cache.width * cache.height;
    if (!editLayerRef.current || editLayerRef.current.length !== len) {
      editLayerRef.current = new Uint8Array(len);
    }
    return editLayerRef.current;
  }, [clusterAssignmentsRef, editLayerRef]);

  // ---------------------------------------------------------------------------
  // Unified undo/redo, paint tools, analysis, I/O
  // ---------------------------------------------------------------------------
  const unified = useUnifiedHistory({
    studioPastLength,
    canUndo,
    canRedo,
    undo,
    redo,
    clearStudioFuture,
    imageVersion: image.imageVersion,
    isUndoingRedoingRef,
    ensureEditLayer,
    triggerFastRepaint: worker.triggerFastRepaint,
    commitEditStats: worker.commitEditStats,
    announce,
  });

  const paint = usePaintTools({
    worker,
    originalCanvasRef,
    overlayCanvasRef,
    globalAdjustments,
    currentStep,
    isCumulativeMode,
    ensureEditLayer,
    pushEditDiff: unified.pushEditDiff,
    announce,
    setIsEyedropperActive,
  });

  const lazyWakeKey = previewRestore.shouldDeferCompute
    ? JSON.stringify({
        historyState,
        imageTransforms,
        inspectorTab,
        canvasViewMode,
        splitCompareBase,
        keyBlockLineWidth,
        currentStep,
        isPlayingPasses,
        showChangedOverlay,
        showEditedOverlay,
        isEyedropperActive,
        isExportOpen,
        isImageEditorOpen,
        paintTool: paint.paintTool,
        hiddenInkIds: Array.from(hiddenInkIds),
        soloInkId,
        printWidthIn,
      })
    : '';
  useLazyWakeOnChange(
    previewRestore.shouldDeferCompute,
    draftHydrated,
    lazyWakeKey,
    previewRestore.wake
  );

  const analysis = useStudioAnalysis({
    worker,
    settings,
    globalAdjustments,
    overlayCanvasRef,
    activeLassoRef: paint.activeLassoRef,
  });

  const io = useStudioIO({
    outputCanvasRef,
    originalCanvasRef,
    worker,
    settings,
    pinnedColors,
    rainbowRolls,
    isCumulativeMode,
    isMirrored,
    keyBlockLineWidth,
    currentStep,
    setCurrentStep,
    selectedPreset: image.selectedPreset,
    selectedPresetLabel: image.selectedPresetLabel,
    updateSnapshot,
    setLoadError: image.setLoadError,
    showNotice: showRemapToast,
    announce,
  });

  // ---------------------------------------------------------------------------
  // Snapshot actions
  // ---------------------------------------------------------------------------
  const setPaletteSize = useCallback(
    (value: number) => {
      dispatchSettings({ type: 'SET_PALETTE_SIZE', value });
      setCurrentStep(value);
    },
    [dispatchSettings]
  );

  const toggleCumulative = useCallback(() => {
    updateSnapshot((prev) => ({ ...prev, isCumulativeMode: !prev.isCumulativeMode }));
  }, [updateSnapshot]);

  const toggleMirror = useCallback(() => {
    updateSnapshot((prev) => ({ ...prev, isMirrored: !prev.isMirrored }));
  }, [updateSnapshot]);

  const handleApplyRecipe = useCallback(
    (recipe: StartingRecipe) => {
      updateSnapshot((prev) => ({
        ...prev,
        settings: studioSettingsReducer(prev.settings, {
          type: 'LOAD_SETTINGS',
          settings: recipe.settings,
        }),
        isCumulativeMode:
          typeof recipe.isCumulativeMode === 'boolean' ? recipe.isCumulativeMode : prev.isCumulativeMode,
      }));
      if (typeof recipe.settings.paletteSize === 'number') {
        setCurrentStep(recipe.settings.paletteSize);
      }
      setAppliedRecipeBanner(recipe.name);
      announce(`Applied recipe: ${recipe.name}`);
    },
    [announce, updateSnapshot]
  );

  // Add custom pinned target color
  const addPinnedColor = (hex: string) => {
    const formatted = hex.toLowerCase();
    setCustomTargetSeed(formatted);
    let nextPaletteSize: number | null = null;
    updateSnapshot((prev) => {
      if (prev.pinnedColors.includes(formatted)) return prev;
      const updated = [...prev.pinnedColors, formatted];
      const nextSettings =
        prev.settings.paletteSize < updated.length
          ? { ...prev.settings, paletteSize: updated.length }
          : prev.settings;
      if (nextSettings.paletteSize !== prev.settings.paletteSize) {
        nextPaletteSize = nextSettings.paletteSize;
      }
      return { ...prev, pinnedColors: updated, settings: nextSettings };
    });
    if (nextPaletteSize !== null) {
      setCurrentStep(nextPaletteSize);
    }
  };

  // Remove pinned target color
  const removePinnedColor = (hex: string) => {
    const target = hex.toLowerCase();
    updateSnapshot((prev) => ({
      ...prev,
      pinnedColors: prev.pinnedColors.filter((c) => c.toLowerCase() !== target),
    }));
  };

  // Reset layer visibility / solo (and clear image-specific rainbow rolls on new image load)
  const prevImageVersionRef = useRef<number>(image.imageVersion);
  useEffect(() => {
    setHiddenInkIds((prev) => (prev.size === 0 ? prev : new Set()));
    setSoloInkId(null);
    if (prevImageVersionRef.current > 0 && prevImageVersionRef.current !== image.imageVersion) {
      handleRainbowRollsRemapped([]);
    }
    prevImageVersionRef.current = image.imageVersion;
  }, [handleRainbowRollsRemapped, image.imageVersion]);

  // Drop stale IDs if inks are removed or merged
  useEffect(() => {
    const validIds = new Set(worker.inks.map((i) => i.id));
    setHiddenInkIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    setSoloInkId((prev) => (prev && !validIds.has(prev) ? null : prev));
  }, [worker.inks]);

  const toggleInkHidden = useCallback((inkId: string) => {
    setHiddenInkIds((prev) => {
      const next = new Set(prev);
      if (next.has(inkId)) next.delete(inkId);
      else next.add(inkId);
      return next;
    });
  }, []);

  const toggleInkSolo = useCallback((inkId: string) => {
    setSoloInkId((prev) => (prev === inkId ? null : inkId));
  }, []);

  const resetLayerVisibility = useCallback(() => {
    setHiddenInkIds(new Set());
    setSoloInkId(null);
  }, []);

  // Sync visible pass count whenever paletteSize changes (including Undo/Redo)
  useEffect(() => {
    if (prevPaletteSizeRef.current !== settings.paletteSize) {
      prevPaletteSizeRef.current = settings.paletteSize;
      setCurrentStep(settings.paletteSize);
    }
  }, [settings.paletteSize]);

  // Step through reduction passes automatically while playback is active
  const passCountForPlayback = worker.swatches.length || settings.paletteSize;
  useEffect(() => {
    if (!isPlayingPasses || passCountForPlayback <= 1) {
      setIsPlayingPasses(false);
      return;
    }

    const timer = window.setInterval(() => {
      setCurrentStep((prev) => (prev >= passCountForPlayback ? 1 : prev + 1));
    }, 850);

    return () => window.clearInterval(timer);
  }, [isPlayingPasses, passCountForPlayback]);

  // Stop pass playback when a new image loads
  useEffect(() => {
    setIsPlayingPasses(false);
  }, [image.imageVersion]);

  const togglePlayPasses = useCallback(() => {
    setIsPlayingPasses((prev) => !prev);
  }, []);

  const stopPlayPasses = useCallback(() => {
    setIsPlayingPasses(false);
  }, []);

  // ---------------------------------------------------------------------------
  // Eyedropper
  // ---------------------------------------------------------------------------
  // Tries native EyeDropper API first, falls back to in-canvas picker
  const handleToggleEyedropper = useCallback(async () => {
    if (isEyedropperActive) {
      setIsEyedropperActive(false);
      return;
    }

    paint.cancelActiveStroke();
    paint.handleSelectPaintTool('none');
    setIsZoomToolActive(false);

    if (typeof window !== 'undefined' && 'EyeDropper' in window) {
      try {
        const eyeDropper = new (window as any).EyeDropper();
        const result = await eyeDropper.open();
        if (result?.sRGBHex) {
          addPinnedColor(result.sRGBHex);
          return;
        }
      } catch {
        return;
      }
    }

    setIsEyedropperActive(true);
    announce('Eyedropper active — click the canvas to pin a target color');
  }, [announce, isEyedropperActive, paint, addPinnedColor]);

  const handleEyedropperSample = (coord: ImageCoord, sampleSource: 'source' | 'output') => {
    if (!isEyedropperActive) return;
    const targetCanvas = sampleSource === 'source' ? originalCanvasRef.current : outputCanvasRef.current;
    const hex = sampleCanvasAtCoord(targetCanvas, coord, worker.imageSize.width, worker.imageSize.height);
    if (hex) {
      addPinnedColor(hex);
      setIsEyedropperActive(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Insights actions
  // ---------------------------------------------------------------------------
  const { setShowSpeckOverlay, setShowContrastOverlay, setHighlightedPairKey } = analysis;
  const { removeUnusedInks, smoothingStats } = worker;
  const handleInsightAction = useCallback(
    (actionId: InsightActionId) => {
      if (actionId === 'highlight-specks') {
        setShowSpeckOverlay((prev) => !prev);
      } else if (actionId === 'show-contrast') {
        setShowContrastOverlay(true);
        setHighlightedPairKey(null);
      } else if (actionId === 'remove-unused') {
        removeUnusedInks();
      } else if (actionId === 'lower-palette') {
        const lowCount = smoothingStats?.coverage.filter((c) => c > 0 && c < 1).length ?? 1;
        const targetK = Math.max(2, settings.paletteSize - lowCount);
        dispatchSettings({ type: 'SET_PALETTE_SIZE', value: targetK });
        setCurrentStep(targetK);
      }
    },
    [
      dispatchSettings,
      removeUnusedInks,
      setHighlightedPairKey,
      setShowContrastOverlay,
      setShowSpeckOverlay,
      settings.paletteSize,
      smoothingStats?.coverage,
    ]
  );

  // ---------------------------------------------------------------------------
  // Mode, Fullscreen & Tool Rail coordination
  // ---------------------------------------------------------------------------
  const { cancelActiveStroke, handleSelectPaintTool, setBrushSize, setActiveInkIndex } = paint;

  const setStudioMode = useCallback(
    (mode: StudioMode) => {
      setStudioModeState(mode);
      if (mode === 'simple') {
        cancelActiveStroke();
        handleSelectPaintTool('none');
      }
      announce(mode === 'pro' ? 'Switched to Pro mode' : 'Switched to Simple mode');
    },
    [announce, cancelActiveStroke, handleSelectPaintTool]
  );

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => !prev);
  }, []);

  const selectRailTool = useCallback(
    (tool: RailTool) => {
      if (tool === 'eyedropper') {
        void handleToggleEyedropper();
        return;
      }
      setIsEyedropperActive(false);
      if (tool === 'zoom') {
        cancelActiveStroke();
        handleSelectPaintTool('none');
        setIsZoomToolActive(true);
        announce('Zoom tool selected — click to zoom in, Alt-click to zoom out');
        return;
      }
      setIsZoomToolActive(false);
      if (tool === 'pan') {
        handleSelectPaintTool('none');
        return;
      }
      if (studioMode === 'simple') return;
      handleSelectPaintTool(tool);
    },
    [announce, cancelActiveStroke, handleSelectPaintTool, handleToggleEyedropper, studioMode]
  );

  const activeRailTool: RailTool = isEyedropperActive
    ? 'eyedropper'
    : isZoomToolActive
    ? 'zoom'
    : paint.paintTool === 'brush' ||
      paint.paintTool === 'fill' ||
      paint.paintTool === 'lasso' ||
      paint.paintTool === 'carve' ||
      paint.paintTool === 'restore'
    ? paint.paintTool
    : 'pan';

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts: Esc, Undo/Redo, tool hotkeys (V/Z/I/B/G/F/L/R), zoom (+/- /0), brush size ([/]), inks (1-9)
  // ---------------------------------------------------------------------------
  const { handleUnifiedUndo, handleUnifiedRedo } = unified;
  const inkCount = worker.inks.length;
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isExportOpen || isImageEditorOpen || e.defaultPrevented) return;

      const target = e.target as HTMLElement | null;
      const inMenuOrListbox = Boolean(
        target?.closest('[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')
      );

      if (e.key === 'Escape') {
        if (inMenuOrListbox) return;
        if (cancelActiveStroke()) return;
        if (isEyedropperActive) {
          setIsEyedropperActive(false);
        } else if (isFullscreen) {
          setIsFullscreen(false);
        }
        return;
      }

      if (inMenuOrListbox) return;

      const isFormField =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          (target.tagName === 'INPUT' &&
            !['checkbox', 'radio', 'range', 'button'].includes((target as HTMLInputElement).type)));

      if (e.ctrlKey || e.metaKey) {
        if (isFormField) return;

        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUnifiedUndo();
        } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleUnifiedRedo();
        }
        return;
      }

      if (isFormField || e.altKey) return;

      const lower = e.key.toLowerCase();
      if (lower === 'v') {
        selectRailTool('pan');
      } else if (lower === 'z') {
        selectRailTool('zoom');
      } else if (lower === 'i') {
        selectRailTool('eyedropper');
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        viewportApiRef.current?.zoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        viewportApiRef.current?.zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        viewportApiRef.current?.resetZoom();
      } else if (studioMode === 'pro') {
        if (lower === 'b') {
          selectRailTool('brush');
        } else if (lower === 'g' || lower === 'f') {
          selectRailTool('fill');
        } else if (lower === 'l') {
          selectRailTool('lasso');
        } else if (lower === 'e') {
          selectRailTool('carve');
        } else if (lower === 'r') {
          selectRailTool('restore');
        } else if (e.key === '[') {
          setBrushSize((s) => Math.max(2, s - (s > 20 ? 4 : 2)));
        } else if (e.key === ']') {
          setBrushSize((s) => Math.min(120, s + (s >= 20 ? 4 : 2)));
        } else if (e.key >= '1' && e.key <= '9') {
          const idx = Number(e.key) - 1;
          if (idx < inkCount) {
            setActiveInkIndex(idx);
            announce(`Active ink: Pass ${idx + 1}`);
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    announce,
    cancelActiveStroke,
    handleUnifiedRedo,
    handleUnifiedUndo,
    inkCount,
    isEyedropperActive,
    isExportOpen,
    isFullscreen,
    isImageEditorOpen,
    selectRailTool,
    setActiveInkIndex,
    setBrushSize,
    studioMode,
  ]);

  // Render smoothed Key Block canvas whenever Key Block view is active (debounced for line-width drags)
  useEffect(() => {
    if (canvasViewMode !== 'key-block' || !worker.hasOutput) return;
    const timer = window.setTimeout(() => {
      const canvas = keyBlockCanvasRef.current;
      if (!canvas) return;
      const preview = worker.getFinalPreviewLabels();
      if (!preview || preview.width <= 0 || preview.height <= 0) return;

      const { rgba, width, height } = renderKeyBlockRgba({
        labels: preview.labels,
        width: preview.width,
        height: preview.height,
        scale: preview.scale,
        lineWidthPx: keyBlockLineWidth,
        mirrored: false, // Mirroring is applied visually via CSS -scale-x-100 on the canvas element
      });
      putRgbaToCanvas(canvas, rgba, width, height);
    }, 40);
    return () => window.clearTimeout(timer);
  }, [
    canvasViewMode,
    keyBlockLineWidth,
    unified.editHistoryVersion,
    worker.getFinalPreviewLabels,
    worker.hasOutput,
    worker.revision,
  ]);

  // ---------------------------------------------------------------------------
  // Derived values
  // ---------------------------------------------------------------------------
  const totalPasses = worker.swatches.length || settings.paletteSize;
  const editedPixelCount = useMemo(
    () =>
      worker.revision >= 0 && unified.editHistoryVersion >= 0
        ? countEditedPixels(editLayerRef.current)
        : 0,
    [worker.revision, unified.editHistoryVersion, editLayerRef]
  );
  const hasEditsOrOverrides =
    editedPixelCount > 0 ||
    worker.inks.some((i) => Boolean(i.overrideColor)) ||
    rainbowRolls.length > 0;

  return {
    refs: {
      outputCanvasRef,
      originalCanvasRef,
      rawOutputCanvasRef,
      keyBlockCanvasRef,
      overlayCanvasRef,
      viewportApiRef,
      fullscreenButtonRef,
      settingsImportInputRef,
      paletteImportInputRef,
    },
    snapshot: {
      settings,
      pinnedColors,
      isCumulativeMode,
      isMirrored,
      globalAdjustments,
      inkOverrides,
      rainbowRolls,
      dispatchSettings,
      setPaletteSize,
      toggleCumulative,
      toggleMirror,
      handleGlobalAdjustmentsChange,
      handleSetInkOverride,
      handleResetAllInkOverrides,
      handleCreateRainbowRoll,
      handleUpdateRainbowRoll,
      handleAutoDetectRainbowRollAngle,
      handleRemoveRainbowRoll,
      handleClearAllRainbowRolls,
      handleApplyRecipe,
      customTargetSeed,
      addPinnedColor,
      removePinnedColor,
    },
    history: {
      undo: unified.handleUnifiedUndo,
      redo: unified.handleUnifiedRedo,
      canUndo: unified.effectiveCanUndo,
      canRedo: unified.effectiveCanRedo,
      editedPixelCount,
      hasEditsOrOverrides,
    },
    passes: {
      currentStep,
      setCurrentStep,
      totalPasses,
      isPlayingPasses,
      togglePlayPasses,
      stopPlayPasses,
      hiddenInkIds,
      soloInkId,
      toggleInkHidden,
      toggleInkSolo,
      resetLayerVisibility,
    },
    view: {
      canvasViewMode,
      setCanvasViewMode,
      splitCompareBase,
      setSplitCompareBase,
      keyBlockLineWidth,
      setKeyBlockLineWidth,
      showChangedOverlay,
      setShowChangedOverlay,
      showEditedOverlay,
      setShowEditedOverlay,
      isEyedropperActive,
      setIsEyedropperActive,
      isZoomToolActive,
      setIsZoomToolActive,
      viewportZoom,
      setViewportZoom,
      handleToggleEyedropper,
      handleEyedropperSample,
      cachedPreview: previewCache.cachedPreview,
      isLazySuspended: previewCache.isLazySuspended,
      wakeLazyPreview: previewCache.wake,
    },
    ui: {
      studioMode,
      setStudioMode,
      inspectorTab,
      setInspectorTab,
      isFullscreen,
      setIsFullscreen,
      toggleFullscreen,
      isExportOpen,
      setIsExportOpen,
      isImageEditorOpen,
      setIsImageEditorOpen,
      activeRailTool,
      selectRailTool,
      editingStripInkId,
      setEditingStripInkId,
      liveAnnouncement,
      announce,
      appliedRecipeBanner,
      setAppliedRecipeBanner,
      remapToast,
      setRemapToast,
      printWidthIn,
      setPrintWidthIn,
      handleInsightAction,
    },
    image: {
      ...image,
      transforms: imageTransforms,
      transformsSummary: imageTransformsSummary,
      applyTransforms: handleApplyImageTransforms,
      resetTransforms: handleResetImageTransforms,
    },
    worker,
    paint,
    analysis,
    io,
  };
};

export type StudioController = ReturnType<typeof useStudioController>;
