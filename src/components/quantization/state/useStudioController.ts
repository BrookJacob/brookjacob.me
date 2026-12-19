/**
 * useStudioController
 *
 * Composes every piece of Quantization Studio state (snapshot history, image
 * source, quantization worker, pixel edits, analysis, I/O, and UI chrome) into
 * one grouped object that StudioProvider exposes via context.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GlobalColorAdjustments } from '../../../lib/color';
import { countEditedPixels } from '../../../lib/labels';
import type { InsightActionId } from '../../../lib/insights';
import type { StartingRecipe } from '../../../lib/recipes';
import type { ImageCoord } from '../../../lib/viewport';
import { useQuantizationWorker } from '../../../hooks/useQuantizationWorker';
import { DEFAULT_STUDIO_SETTINGS, studioSettingsReducer } from '../studioSettings';
import { useStudioHistory } from '../useStudioHistory';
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
    undo,
    redo,
    clearFuture: clearStudioFuture,
  } = useStudioHistory();

  const { settings, pinnedColors, isCumulativeMode, isMirrored, globalAdjustments, inkOverrides } =
    historyState;

  // ---------------------------------------------------------------------------
  // Canvas + hidden input refs
  // ---------------------------------------------------------------------------
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const rawOutputCanvasRef = useRef<HTMLCanvasElement>(null);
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
  const [remapToast, setRemapToast] = useState<string | null>(null);
  const [hiddenInkIds, setHiddenInkIds] = useState<Set<string>>(() => new Set());
  const [soloInkId, setSoloInkId] = useState<string | null>(null);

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
  const image = useImageSource({
    initialImageSrc,
    originalCanvasRef,
    maxDimension: settings.maxDimension,
    setIsProcessingRef,
  });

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
    renderRawComparison: canvasViewMode === 'split' && splitCompareBase === 'raw',
    hiddenInkIds,
    soloInkId,
    onRemapNotice: showRemapToast,
  });
  setIsProcessingRef.current = worker.setIsProcessing;

  const { clusterAssignmentsRef, editLayerRef } = worker;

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
    ensureEditLayer,
    pushEditDiff: unified.pushEditDiff,
    announce,
    setIsEyedropperActive,
  });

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
    isCumulativeMode,
    isMirrored,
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

  // Reset layer visibility / solo when loading a new image
  useEffect(() => {
    setHiddenInkIds((prev) => (prev.size === 0 ? prev : new Set()));
    setSoloInkId(null);
  }, [image.imageVersion]);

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
  const prevPaletteSizeRef = useRef<number>(settings.paletteSize);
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
      if (isExportOpen || e.defaultPrevented) return;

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
    selectRailTool,
    setActiveInkIndex,
    setBrushSize,
    studioMode,
  ]);

  // ---------------------------------------------------------------------------
  // Derived values
  // ---------------------------------------------------------------------------
  const totalPasses = worker.swatches.length || settings.paletteSize;
  const editedPixelCount =
    worker.revision >= 0 && unified.editHistoryVersion >= 0 ? countEditedPixels(editLayerRef.current) : 0;
  const hasEditsOrOverrides = editedPixelCount > 0 || worker.inks.some((i) => Boolean(i.overrideColor));

  return {
    refs: {
      outputCanvasRef,
      originalCanvasRef,
      rawOutputCanvasRef,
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
      dispatchSettings,
      setPaletteSize,
      toggleCumulative,
      toggleMirror,
      handleGlobalAdjustmentsChange,
      handleSetInkOverride,
      handleResetAllInkOverrides,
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
      handleInsightAction,
    },
    image,
    worker,
    paint,
    analysis,
    io,
  };
};

export type StudioController = ReturnType<typeof useStudioController>;
