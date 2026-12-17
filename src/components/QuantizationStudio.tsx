/**
 * QuantizationStudio Component
 *
 * Interactive browser studio simulating the reduction linocut workflows
 * developed in the GIMP 3.0 `prep_transfer_cumulative.py` Python plugin.
 *
 * Features:
 * - Web Worker K-Means++ Color Quantization with 5-bit Weighted Histogram (Up to 30 inks)
 * - Pinned Target Colors & Semi-Supervised K-Means (Eyedropper canvas picking)
 * - Linear-Light Overprint Engine (Opaque, Linear Lerp, Multiply) with Ink Solving & Reachability ΔE
 * - Cumulative Layer Reduction Transfer (Matching GIMP plugin pre-press logic)
 * - Press Mirror View (Horizontal Flip toggle for hand transfer registration)
 * - Label-Map Speckle Cleanup (Mode/Majority Filter + Min-Area Island Removal) & Mother Color Harmony
 * - Near-Duplicate ΔE Ink Warnings & Swatch Merging
 * - Automated CIELAB Lightness (L*) Linocut Carving Script Generator
 *
 * @component
 */

import {
  useState,
  useEffect,
  useRef,
  useId,
  useCallback,
  type FC,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  rgbToHex,
  rgbToLab,
  NEAR_DUPLICATE_DELTA_E,
  type ColorSpaceMode,
} from '../lib/colorMath';
import {
  getInkDisplayColor,
  type GlobalColorAdjustments,
} from '../lib/color';
import {
  clearAllEditsAsDiff,
  computeAdjacencyContrast,
  computeInkCoverage,
  countEditedPixels,
  detectIsolatedSpecks,
  fillLassoPolygon,
  floodFillRegion,
  replaceInkAsEdit,
  stampBrushSegment,
  type AdjacencyContrastResult,
  type AdjacentContrastPair,
  type EdgeAwareContext,
  type Point2D,
  type StrokeRecorder,
} from '../lib/labels';
import {
  computeInsights,
  type Insight,
  type InsightActionId,
} from '../lib/insights';
import type { StartingRecipe } from '../lib/recipes';
import {
  createEditDiff,
  EditHistory,
  finalizeStrokeDiff,
  type EditDiff,
} from '../lib/history';
import {
  DEFAULT_PALETTE_MATCH_MAX_DELTA_E,
  filterPaletteForImage,
  parsePaletteText,
  serializePaletteGpl,
  serializePaletteJson,
} from '../lib/paletteIO';
import type { ImageCoord } from '../lib/viewport';
import type { OverprintMode } from '../lib/overprint';
import type { PreFilterMode } from '../lib/prefilter';
import { drawSampleImage, drawWaveImage, drawForestImage } from '../lib/studioPresets';
import { useQuantizationWorker } from '../hooks/useQuantizationWorker';
import {
  DEFAULT_STUDIO_SETTINGS,
  studioSettingsReducer,
  type StudioSettings,
} from './quantization/studioSettings';
import { useStudioHistory } from './quantization/useStudioHistory';
import { Toolbar, type PanelId } from './quantization/Toolbar';
import { StatusStrip } from './quantization/StatusStrip';
import { SidePanel } from './quantization/SidePanel';
import { SliderField } from './quantization/SliderField';
import { ColorField } from './quantization/ColorField';
import {
  CanvasViewTab,
  type CanvasViewMode,
  type SplitCompareBase,
} from './quantization/CanvasViewTab';
import { InkPaletteTab } from './quantization/InkPaletteTab';
import { InkStrip } from './quantization/InkStrip';
import { BrushToolbar, type PaintTool } from './quantization/BrushToolbar';
import { ContrastPanel, getPairKey } from './quantization/ContrastPanel';
import { InsightsPanel } from './quantization/InsightsPanel';
import { RecipePicker } from './quantization/RecipePicker';
import { HelpTip } from './quantization/HelpTip';
import { CarvingScriptTab } from './quantization/CarvingScriptTab';

export interface QuantizationStudioProps {
  initialImageSrc?: string;
}

const sampleCanvasAtCoord = (
  canvas: HTMLCanvasElement | null,
  coord: ImageCoord,
  baseWidth: number,
  baseHeight: number
): string | null => {
  if (!canvas || !coord.inBounds || canvas.width <= 0 || canvas.height <= 0) return null;
  const scaleX = baseWidth > 0 ? canvas.width / baseWidth : 1;
  const scaleY = baseHeight > 0 ? canvas.height / baseHeight : 1;
  const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(coord.x * scaleX)));
  const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(coord.y * scaleY)));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const pixel = ctx.getImageData(px, py, 1, 1).data;
  return rgbToHex(pixel[0], pixel[1], pixel[2]);
};

const PRESET_LABELS: Record<string, string> = {
  sunset: 'Sunset',
  wave: 'Wave',
  forest: 'Forest',
  initial: 'Artwork',
  custom: 'Custom',
};

export const QuantizationStudio: FC<QuantizationStudioProps> = ({ initialImageSrc }) => {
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

  const {
    settings,
    pinnedColors,
    isCumulativeMode,
    isMirrored,
    globalAdjustments,
    inkOverrides,
  } = historyState;

  const [currentStep, setCurrentStep] = useState<number>(DEFAULT_STUDIO_SETTINGS.paletteSize);
  const [activeTab, setActiveTab] = useState<'canvas' | 'script' | 'swatches' | 'review'>('canvas');
  const [openPanel, setOpenPanel] = useState<PanelId | null>(null);
  const [imageVersion, setImageVersion] = useState<number>(0);
  const [selectedPreset, setSelectedPreset] = useState<string>(initialImageSrc ? 'initial' : 'sunset');

  const [customTargetSeed, setCustomTargetSeed] = useState<string>('#3b82f6');
  const [isEyedropperActive, setIsEyedropperActive] = useState<boolean>(false);
  const [showChangedOverlay, setShowChangedOverlay] = useState<boolean>(false);
  const [showEditedOverlay, setShowEditedOverlay] = useState<boolean>(false);
  const [activeInkIndex, setActiveInkIndex] = useState<number>(0);
  const [paintTool, setPaintTool] = useState<PaintTool>('none');
  const [brushSize, setBrushSize] = useState<number>(24);
  const [edgeAware, setEdgeAware] = useState<boolean>(false);
  const [editHistoryVersion, setEditHistoryVersion] = useState<number>(0);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const [editingStripInkId, setEditingStripInkId] = useState<string | null>(null);
  const [contrastResult, setContrastResult] = useState<AdjacencyContrastResult>({
    totalEdgeLength: 0,
    allPairs: [],
    flaggedPairs: [],
    flaggedEdgeShare: 0,
    summaryText: '0 weak boundaries (0.0% of edge length)',
  });
  const [showContrastOverlay, setShowContrastOverlay] = useState<boolean>(false);
  const [highlightedPairKey, setHighlightedPairKey] = useState<string | null>(null);
  const [showSpeckOverlay, setShowSpeckOverlay] = useState<boolean>(false);
  const [insights, setInsights] = useState<Insight[]>([]);
  const [appliedRecipeBanner, setAppliedRecipeBanner] = useState<string | null>(null);
  const [canvasViewMode, setCanvasViewMode] = useState<CanvasViewMode>('output');
  const [splitCompareBase, setSplitCompareBase] = useState<SplitCompareBase>('source');
  const [saveFeedback, setSaveFeedback] = useState<boolean>(false);
  const [scriptCopyFeedback, setScriptCopyFeedback] = useState<boolean>(false);
  const [importFeedback, setImportFeedback] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [remapToast, setRemapToast] = useState<string | null>(null);

  const showRemapToast = useCallback((msg: string) => {
    setRemapToast(msg);
  }, []);

  useEffect(() => {
    if (!remapToast) return;
    const t = window.setTimeout(() => setRemapToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [remapToast]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const rawOutputCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const speckMaskRef = useRef<Uint8Array | null>(null);
  const prevLabelsSnapshotRef = useRef<{ labels: Uint8Array; width: number; height: number } | null>(null);
  const lastChangeMovedPctRef = useRef<number | null>(null);
  const editHistoryRef = useRef<EditHistory>(new EditHistory());
  const undoTimelineRef = useRef<Array<'edit' | 'studio'>>([]);
  const redoTimelineRef = useRef<Array<'edit' | 'studio'>>([]);
  const prevStudioPastLenRef = useRef<number>(0);
  const isUndoingRedoingRef = useRef<boolean>(false);
  const activeStrokeRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
    recorder: StrokeRecorder;
    edgeAware?: EdgeAwareContext;
  } | null>(null);
  const activeLassoRef = useRef<{ active: boolean; points: Point2D[] } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const settingsImportInputRef = useRef<HTMLInputElement>(null);
  const paletteImportInputRef = useRef<HTMLInputElement>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const maxDimensionRef = useRef<number>(settings.maxDimension);
  maxDimensionRef.current = settings.maxDimension;
  const prevPaletteSizeRef = useRef<number>(settings.paletteSize);
  const toolbarButtonRefs = useRef<Record<PanelId, HTMLButtonElement | null>>({
    image: null,
    palette: null,
    carving: null,
    inks: null,
    export: null,
  });
  const tabRefs = useRef<
    Record<'canvas' | 'swatches' | 'script' | 'review', HTMLButtonElement | null>
  >({
    canvas: null,
    swatches: null,
    script: null,
    review: null,
  });

  const fileInputId = useId();
  const presetSelectId = useId();
  const colorSpaceSelectId = useId();
  const preFilterModeSelectId = useId();
  const overprintModeSelectId = useId();
  const panelImageId = useId();
  const panelPaletteId = useId();
  const panelCarvingId = useId();
  const panelInksId = useId();
  const panelExportId = useId();
  const tabCanvasId = useId();
  const panelCanvasId = useId();
  const tabSwatchesId = useId();
  const panelSwatchesId = useId();
  const tabScriptId = useId();
  const panelScriptId = useId();
  const tabReviewId = useId();
  const panelReviewId = useId();

  const panelDomIds: Record<PanelId, string> = {
    image: panelImageId,
    palette: panelPaletteId,
    carving: panelCarvingId,
    inks: panelInksId,
    export: panelExportId,
  };

  const handleGlobalAdjustmentsChange = useCallback(
    (next: GlobalColorAdjustments) => {
      updateSnapshot(
        (prev) => ({ ...prev, globalAdjustments: next }),
        'GLOBAL_ADJUSTMENTS'
      );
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

  const {
    inks,
    swatches,
    overprintPlan,
    smoothingStats,
    isProcessing,
    setIsProcessing,
    hasOutput,
    revision,
    imageSize,
    clusterAssignmentsRef,
    editLayerRef,
    nearDuplicatePairs,
    handleMergeSwatches,
    handleMergeAllNearDuplicates,
    sortInksByLightness,
    removeUnusedInks,
    repaintDirtyRect,
    commitEditStats,
    getFinalLabels,
    triggerFastRepaint,
  } = useQuantizationWorker({
    originalCanvasRef,
    outputCanvasRef: canvasRef,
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
    imageVersion,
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
    onRemapNotice: showRemapToast,
  });

  // Track chronological studio snapshot pushes so Undo/Redo interleaves edits & settings accurately
  useEffect(() => {
    const prevLen = prevStudioPastLenRef.current;
    prevStudioPastLenRef.current = studioPastLength;

    if (isUndoingRedoingRef.current) {
      isUndoingRedoingRef.current = false;
      return;
    }

    if (studioPastLength > prevLen) {
      undoTimelineRef.current.push('studio');
      redoTimelineRef.current = [];
      editHistoryRef.current.clearRedo();
      setEditHistoryVersion((v) => v + 1);
    }
  }, [studioPastLength]);

  // Reset pixel edit history when a new image is loaded
  useEffect(() => {
    editHistoryRef.current.clear();
    undoTimelineRef.current = undoTimelineRef.current.filter((k) => k !== 'edit');
    redoTimelineRef.current = redoTimelineRef.current.filter((k) => k !== 'edit');
    setEditHistoryVersion((v) => v + 1);
  }, [imageVersion]);

  const pushEditDiff = useCallback(
    (diff: EditDiff) => {
      if (diff.indices.length === 0) return;
      editHistoryRef.current.push(diff);
      undoTimelineRef.current.push('edit');
      redoTimelineRef.current = [];
      clearStudioFuture();
      setEditHistoryVersion((v) => v + 1);
    },
    [clearStudioFuture]
  );

  const announce = useCallback((msg: string) => {
    setLiveAnnouncement(msg);
  }, []);

  const ensureEditLayer = useCallback((): Uint8Array | null => {
    const cache = clusterAssignmentsRef.current;
    if (!cache) return null;
    const len = cache.width * cache.height;
    if (!editLayerRef.current || editLayerRef.current.length !== len) {
      editLayerRef.current = new Uint8Array(len);
    }
    return editLayerRef.current;
  }, [clusterAssignmentsRef, editLayerRef]);

  const clearLassoOverlay = useCallback(() => {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    const ctx = overlay.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, overlay.width, overlay.height);
    }
  }, []);

  const drawLassoOverlay = useCallback(
    (points: Point2D[]) => {
      const overlay = overlayCanvasRef.current;
      const cache = clusterAssignmentsRef.current;
      if (!overlay || !cache) return;
      if (overlay.width !== cache.width) overlay.width = cache.width;
      if (overlay.height !== cache.height) overlay.height = cache.height;
      const ctx = overlay.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, overlay.width, overlay.height);
      if (points.length < 2) return;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, cache.width / 300);
      ctx.stroke();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#111827';
      ctx.stroke();
      ctx.restore();
    },
    [clusterAssignmentsRef]
  );

  const cancelActiveStroke = useCallback((): boolean => {
    if (activeStrokeRef.current?.active) {
      const layer = editLayerRef.current;
      if (layer) {
        for (const [p, oldVal] of activeStrokeRef.current.recorder.originalValues.entries()) {
          layer[p] = oldVal;
        }
      }
      activeStrokeRef.current = null;
      triggerFastRepaint();
      announce('Stroke canceled');
      return true;
    }
    if (activeLassoRef.current?.active) {
      activeLassoRef.current = null;
      clearLassoOverlay();
      announce('Lasso canceled');
      return true;
    }
    return false;
  }, [announce, clearLassoOverlay, editLayerRef, triggerFastRepaint]);

  const handleSelectPaintTool = useCallback(
    (tool: PaintTool) => {
      cancelActiveStroke();
      setPaintTool(tool);
      if (tool !== 'none') {
        setIsEyedropperActive(false);
      }
      const names: Record<PaintTool, string> = {
        none: 'Pan tool selected',
        brush: 'Brush tool selected',
        fill: 'Region fill tool selected',
        lasso: 'Lasso tool selected',
        sample: 'Sample ink tool selected',
        restore: 'Restore tool selected',
      };
      announce(names[tool]);
    },
    [announce, cancelActiveStroke]
  );

  const handleUnifiedUndo = useCallback(() => {
    const timeline = undoTimelineRef.current;
    while (timeline.length > 0) {
      const kind = timeline.pop()!;
      if (kind === 'edit' && editHistoryRef.current.canUndo) {
        const layer = ensureEditLayer();
        if (layer) {
          editHistoryRef.current.undo(layer);
          redoTimelineRef.current.push('edit');
          setEditHistoryVersion((v) => v + 1);
          triggerFastRepaint();
          commitEditStats();
          announce('Undid paint edit');
          return;
        }
      }
      if (kind === 'studio' && canUndo) {
        isUndoingRedoingRef.current = true;
        redoTimelineRef.current.push('studio');
        undo();
        announce('Undid studio change');
        return;
      }
    }

    // Fallback if either stack still has entries
    if (editHistoryRef.current.canUndo) {
      const layer = ensureEditLayer();
      if (layer) {
        editHistoryRef.current.undo(layer);
        redoTimelineRef.current.push('edit');
        setEditHistoryVersion((v) => v + 1);
        triggerFastRepaint();
        commitEditStats();
        announce('Undid paint edit');
        return;
      }
    }
    if (canUndo) {
      isUndoingRedoingRef.current = true;
      redoTimelineRef.current.push('studio');
      undo();
      announce('Undid studio change');
    }
  }, [announce, canUndo, commitEditStats, ensureEditLayer, triggerFastRepaint, undo]);

  const handleUnifiedRedo = useCallback(() => {
    const timeline = redoTimelineRef.current;
    while (timeline.length > 0) {
      const kind = timeline.pop()!;
      if (kind === 'edit' && editHistoryRef.current.canRedo) {
        const layer = ensureEditLayer();
        if (layer) {
          editHistoryRef.current.redo(layer);
          undoTimelineRef.current.push('edit');
          setEditHistoryVersion((v) => v + 1);
          triggerFastRepaint();
          commitEditStats();
          announce('Redid paint edit');
          return;
        }
      }
      if (kind === 'studio' && canRedo) {
        isUndoingRedoingRef.current = true;
        undoTimelineRef.current.push('studio');
        redo();
        announce('Redid studio change');
        return;
      }
    }

    // Fallback if either stack still has entries
    if (editHistoryRef.current.canRedo) {
      const layer = ensureEditLayer();
      if (layer) {
        editHistoryRef.current.redo(layer);
        undoTimelineRef.current.push('edit');
        setEditHistoryVersion((v) => v + 1);
        triggerFastRepaint();
        commitEditStats();
        announce('Redid paint edit');
        return;
      }
    }
    if (canRedo) {
      isUndoingRedoingRef.current = true;
      undoTimelineRef.current.push('studio');
      redo();
      announce('Redid studio change');
    }
  }, [announce, canRedo, commitEditStats, ensureEditLayer, redo, triggerFastRepaint]);

  const handleReplaceInk = useCallback(
    (fromIndex: number, toIndex: number) => {
      const cache = clusterAssignmentsRef.current;
      const layer = ensureEditLayer();
      if (!cache || !layer || fromIndex === toIndex) return;

      const diffData = replaceInkAsEdit(cache.indices, layer, fromIndex, toIndex);
      if (diffData.indices.length === 0) return;

      pushEditDiff(
        createEditDiff(
          diffData.indices,
          diffData.oldValues,
          diffData.newValues,
          `Replace Pass ${fromIndex + 1} with Pass ${toIndex + 1}`
        )
      );
      triggerFastRepaint();
      commitEditStats();
      announce(`Reassigned Pass ${fromIndex + 1} pixels to Pass ${toIndex + 1}`);
    },
    [announce, clusterAssignmentsRef, commitEditStats, ensureEditLayer, pushEditDiff, triggerFastRepaint]
  );

  const handleClearAllEdits = useCallback(() => {
    const layer = editLayerRef.current;
    if (!layer) return;
    const diffData = clearAllEditsAsDiff(layer);
    if (diffData.indices.length === 0) return;

    pushEditDiff(
      createEditDiff(diffData.indices, diffData.oldValues, diffData.newValues, 'Clear all edits')
    );
    triggerFastRepaint();
    commitEditStats();
    announce('Cleared all manual pixel edits');
  }, [announce, commitEditStats, editLayerRef, pushEditDiff, triggerFastRepaint]);

  const handlePaintPointerDown = useCallback(
    (coord: ImageCoord, e: React.PointerEvent<HTMLDivElement>) => {
      const cache = clusterAssignmentsRef.current;
      if (!cache || inks.length === 0 || !coord.inBounds) return;

      // Alt-click or Sample tool: pick active ink from final label map
      if (e.altKey || paintTool === 'sample') {
        const p = coord.y * cache.width + coord.x;
        const editVal = editLayerRef.current ? editLayerRef.current[p] : 0;
        const sampledIdx = editVal > 0 ? editVal - 1 : cache.indices[p];
        if (sampledIdx >= 0 && sampledIdx < inks.length) {
          setActiveInkIndex(sampledIdx);
          announce(`Sampled Pass ${sampledIdx + 1} ink`);
        }
        return;
      }

      const layer = ensureEditLayer();
      if (!layer) return;

      const targetEditValue = paintTool === 'restore' ? 0 : activeInkIndex + 1;

      if (paintTool === 'fill') {
        const res = floodFillRegion(
          cache.indices,
          layer,
          cache.width,
          cache.height,
          coord.x,
          coord.y,
          targetEditValue
        );
        if (res.indices.length > 0) {
          pushEditDiff(
            createEditDiff(res.indices, res.oldValues, res.newValues, 'Region fill')
          );
          if (res.dirtyRect) {
            repaintDirtyRect(res.dirtyRect);
          } else {
            triggerFastRepaint();
          }
          commitEditStats();
        }
        return;
      }

      if (paintTool === 'lasso') {
        activeLassoRef.current = {
          active: true,
          points: [{ x: coord.x, y: coord.y }],
        };
        drawLassoOverlay(activeLassoRef.current.points);
        return;
      }

      if (paintTool === 'brush' || paintTool === 'restore') {
        let edgeCtx: EdgeAwareContext | undefined;
        if (paintTool === 'brush' && edgeAware && originalCanvasRef.current) {
          const origCtx = originalCanvasRef.current.getContext('2d', {
            willReadFrequently: true,
          });
          if (origCtx) {
            const imgData = origCtx.getImageData(0, 0, cache.width, cache.height);
            const p = coord.y * cache.width + coord.x;
            const i = p * 4;
            edgeCtx = {
              sourceRgba: imgData.data,
              seedLab: rgbToLab(imgData.data[i], imgData.data[i + 1], imgData.data[i + 2]),
              toleranceSq: 18 * 18,
            };
          }
        }

        const recorder: StrokeRecorder = {
          originalValues: new Map(),
          newValue: targetEditValue,
        };
        activeStrokeRef.current = {
          active: true,
          lastX: coord.x,
          lastY: coord.y,
          recorder,
          edgeAware: edgeCtx,
        };

        const dirty = stampBrushSegment(
          layer,
          cache.width,
          cache.height,
          coord.x,
          coord.y,
          coord.x,
          coord.y,
          brushSize,
          targetEditValue,
          recorder,
          edgeCtx
        );
        if (dirty) {
          repaintDirtyRect(dirty);
        }
      }
    },
    [
      activeInkIndex,
      announce,
      brushSize,
      clusterAssignmentsRef,
      commitEditStats,
      drawLassoOverlay,
      edgeAware,
      editLayerRef,
      ensureEditLayer,
      inks.length,
      paintTool,
      pushEditDiff,
      repaintDirtyRect,
      triggerFastRepaint,
    ]
  );

  const handlePaintPointerMove = useCallback(
    (coord: ImageCoord) => {
      const cache = clusterAssignmentsRef.current;
      if (!cache) return;

      if (activeLassoRef.current?.active) {
        const pts = activeLassoRef.current.points;
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(coord.x - last.x, coord.y - last.y) >= 2) {
          pts.push({ x: coord.x, y: coord.y });
          drawLassoOverlay(pts);
        }
        return;
      }

      if (activeStrokeRef.current?.active) {
        const layer = editLayerRef.current;
        if (!layer) return;
        const stroke = activeStrokeRef.current;
        const dirty = stampBrushSegment(
          layer,
          cache.width,
          cache.height,
          stroke.lastX,
          stroke.lastY,
          coord.x,
          coord.y,
          brushSize,
          stroke.recorder.newValue,
          stroke.recorder,
          stroke.edgeAware
        );
        stroke.lastX = coord.x;
        stroke.lastY = coord.y;
        if (dirty) {
          repaintDirtyRect(dirty);
        }
      }
    },
    [brushSize, clusterAssignmentsRef, drawLassoOverlay, editLayerRef, repaintDirtyRect]
  );

  const handlePaintPointerUp = useCallback(() => {
    const cache = clusterAssignmentsRef.current;

    if (activeLassoRef.current?.active) {
      const pts = activeLassoRef.current.points;
      activeLassoRef.current = null;
      clearLassoOverlay();
      if (cache && pts.length >= 3) {
        const layer = ensureEditLayer();
        if (layer) {
          const res = fillLassoPolygon(layer, cache.width, cache.height, pts, activeInkIndex + 1);
          if (res.indices.length > 0) {
            pushEditDiff(
              createEditDiff(res.indices, res.oldValues, res.newValues, 'Lasso fill')
            );
            if (res.dirtyRect) {
              repaintDirtyRect(res.dirtyRect);
            } else {
              triggerFastRepaint();
            }
            commitEditStats();
          }
        }
      }
      return;
    }

    if (activeStrokeRef.current?.active) {
      const stroke = activeStrokeRef.current;
      activeStrokeRef.current = null;
      const layer = editLayerRef.current;
      if (layer) {
        const diff = finalizeStrokeDiff(stroke.recorder, layer, 'Brush stroke');
        if (diff) {
          pushEditDiff(diff);
          commitEditStats();
        }
      }
    }
  }, [
    activeInkIndex,
    clearLassoOverlay,
    clusterAssignmentsRef,
    commitEditStats,
    editLayerRef,
    ensureEditLayer,
    pushEditDiff,
    repaintDirtyRect,
    triggerFastRepaint,
  ]);

  // Clamp activeInkIndex when ink count shrinks
  useEffect(() => {
    if (inks.length > 0 && activeInkIndex >= inks.length) {
      setActiveInkIndex(inks.length - 1);
    }
  }, [inks.length, activeInkIndex]);

  // Phase 3 & 4: Debounced adjacent-region contrast, speck detection, and deterministic insights
  useEffect(() => {
    if (inks.length === 0) {
      setContrastResult({
        totalEdgeLength: 0,
        allPairs: [],
        flaggedPairs: [],
        flaggedEdgeShare: 0,
        summaryText: '0 weak boundaries (0.0% of edge length)',
      });
      setInsights([]);
      speckMaskRef.current = null;
      return;
    }

    const timer = window.setTimeout(() => {
      const cache = clusterAssignmentsRef.current;
      const finalLabels = getFinalLabels();
      if (!cache || !finalLabels) return;

      // Track % of pixels that moved since the previous revision (same image dimensions)
      const prevSnap = prevLabelsSnapshotRef.current;
      if (
        prevSnap &&
        prevSnap.width === cache.width &&
        prevSnap.height === cache.height &&
        prevSnap.labels.length === finalLabels.length
      ) {
        let moved = 0;
        for (let p = 0; p < finalLabels.length; p++) {
          if (finalLabels[p] !== prevSnap.labels[p]) moved++;
        }
        if (moved > 0) {
          lastChangeMovedPctRef.current = (moved / finalLabels.length) * 100;
        }
      } else {
        lastChangeMovedPctRef.current = null;
      }
      prevLabelsSnapshotRef.current = {
        labels: new Uint8Array(finalLabels),
        width: cache.width,
        height: cache.height,
      };

      const displayColors = inks.map((ink) => getInkDisplayColor(ink, globalAdjustments));
      const res = computeAdjacencyContrast(finalLabels, cache.width, cache.height, displayColors);
      setContrastResult(res);

      const { coverage } = computeInkCoverage(finalLabels, inks.length);
      const { speckCount, speckPixelCount, speckMask } = detectIsolatedSpecks(
        finalLabels,
        cache.width,
        cache.height,
        25
      );
      speckMaskRef.current = speckMask;

      const nextInsights = computeInsights(
        {
          coverage,
          speckCount,
          speckPixelCount,
          totalPixels: finalLabels.length,
          contrastResult: res,
          lastChangeMovedPercent: lastChangeMovedPctRef.current,
        },
        {
          paletteSize: settings.paletteSize,
          motherMix: settings.motherMix,
          preFilterMode: settings.preFilterMode,
          minIslandArea: settings.minIslandArea,
        }
      );
      setInsights(nextInsights);
    }, 60);

    return () => window.clearTimeout(timer);
  }, [
    revision,
    inks,
    globalAdjustments,
    settings.paletteSize,
    settings.motherMix,
    settings.preFilterMode,
    settings.minIslandArea,
    clusterAssignmentsRef,
    getFinalLabels,
  ]);

  // Render contrast boundary and/or speck highlight overlay onto overlayCanvasRef
  useEffect(() => {
    const overlay = overlayCanvasRef.current;
    const cache = clusterAssignmentsRef.current;
    if (!overlay || !cache) return;
    if (activeLassoRef.current?.active) return;

    const shouldDrawContrast =
      (showContrastOverlay || highlightedPairKey !== null) &&
      contrastResult.flaggedPairs.length > 0;
    const shouldDrawSpecks = showSpeckOverlay && Boolean(speckMaskRef.current);

    if (!shouldDrawContrast && !shouldDrawSpecks) {
      const ctx = overlay.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, overlay.width, overlay.height);
      return;
    }

    const finalLabels = getFinalLabels();
    if (!finalLabels) return;

    const { width, height } = cache;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
    const ctx = overlay.getContext('2d');
    if (!ctx) return;

    const imgData = ctx.createImageData(width, height);
    const data = imgData.data;

    const paintPixel = (p: number, rgb: [number, number, number], alpha = 235) => {
      const i = p * 4;
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = alpha;
    };

    if (shouldDrawSpecks && speckMaskRef.current && speckMaskRef.current.length === width * height) {
      const mask = speckMaskRef.current;
      for (let p = 0; p < mask.length; p++) {
        if (mask[p]) {
          paintPixel(p, [217, 70, 239], 220); // vivid fuchsia for specks < 25px
        }
      }
    }

    if (shouldDrawContrast) {
      const k = inks.length;
      const pairColor = new Map<number, [number, number, number]>();
      for (const pair of contrastResult.flaggedPairs) {
        const key = getPairKey(pair.inkA, pair.inkB);
        if (highlightedPairKey && key !== highlightedPairKey) continue;
        const code = pair.inkA * k + pair.inkB;
        if (highlightedPairKey === key) {
          pairColor.set(code, [37, 99, 235]); // vivid blue for focused highlight
        } else if (pair.severity === 'error') {
          pairColor.set(code, [239, 68, 68]); // red
        } else {
          pairColor.set(code, [245, 158, 11]); // amber
        }
      }

      if (pairColor.size > 0) {
        for (let y = 0; y < height; y++) {
          const rowOff = y * width;
          const hasBottom = y + 1 < height;
          const nextRowOff = rowOff + width;
          for (let x = 0; x < width; x++) {
            const p = rowOff + x;
            const a = finalLabels[p];

            if (x + 1 < width) {
              const b = finalLabels[p + 1];
              if (b !== a) {
                const lo = a < b ? a : b;
                const hi = a < b ? b : a;
                const rgb = pairColor.get(lo * k + hi);
                if (rgb) {
                  paintPixel(p, rgb);
                  paintPixel(p + 1, rgb);
                }
              }
            }
            if (hasBottom) {
              const b = finalLabels[nextRowOff + x];
              if (b !== a) {
                const lo = a < b ? a : b;
                const hi = a < b ? b : a;
                const rgb = pairColor.get(lo * k + hi);
                if (rgb) {
                  paintPixel(p, rgb);
                  paintPixel(nextRowOff + x, rgb);
                }
              }
            }
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }, [
    showContrastOverlay,
    showSpeckOverlay,
    highlightedPairKey,
    contrastResult,
    insights,
    inks.length,
    revision,
    clusterAssignmentsRef,
    getFinalLabels,
  ]);

  const handleApplyRecipe = useCallback(
    (recipe: StartingRecipe) => {
      updateSnapshot((prev) => ({
        ...prev,
        settings: studioSettingsReducer(prev.settings, {
          type: 'LOAD_SETTINGS',
          settings: recipe.settings,
        }),
        isCumulativeMode:
          typeof recipe.isCumulativeMode === 'boolean'
            ? recipe.isCumulativeMode
            : prev.isCumulativeMode,
      }));
      if (typeof recipe.settings.paletteSize === 'number') {
        setCurrentStep(recipe.settings.paletteSize);
      }
      setAppliedRecipeBanner(recipe.name);
      announce(`Applied recipe: ${recipe.name}`);
    },
    [announce, updateSnapshot]
  );

  const handleInsightAction = useCallback(
    (actionId: InsightActionId) => {
      if (actionId === 'highlight-specks') {
        setShowSpeckOverlay((prev) => {
          const next = !prev;
          if (next) setActiveTab('canvas');
          return next;
        });
      } else if (actionId === 'show-contrast') {
        setShowContrastOverlay(true);
        setHighlightedPairKey(null);
        setActiveTab('canvas');
      } else if (actionId === 'remove-unused') {
        removeUnusedInks();
      } else if (actionId === 'lower-palette') {
        const lowCount =
          smoothingStats?.coverage.filter((c) => c > 0 && c < 1).length ?? 1;
        const targetK = Math.max(2, settings.paletteSize - lowCount);
        dispatchSettings({ type: 'SET_PALETTE_SIZE', value: targetK });
        setCurrentStep(targetK);
      }
    },
    [dispatchSettings, removeUnusedInks, settings.paletteSize, smoothingStats?.coverage]
  );

  const closePanel = useCallback((returnFocus: boolean) => {
    setOpenPanel((prev) => {
      if (prev && returnFocus) {
        const trigger = toolbarButtonRefs.current[prev];
        window.requestAnimationFrame(() => trigger?.focus());
      }
      return null;
    });
  }, []);

  const handleTogglePanel = useCallback(
    (panel: PanelId) => {
      setOpenPanel((prev) => {
        if (prev === panel) {
          const trigger = toolbarButtonRefs.current[panel];
          window.requestAnimationFrame(() => trigger?.focus());
          return null;
        }
        return panel;
      });
    },
    []
  );

  // Draw a loaded HTMLImageElement onto the source canvas constrained to maxDim
  const drawLoadedImageToCanvas = useCallback(
    (img: HTMLImageElement, maxDim: number, skipIfSameSize = false) => {
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) return;
      const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      let w = img.width;
      let h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w > h) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
      }

      if (skipIfSameSize && origCanvas.width === w && origCanvas.height === h) {
        return;
      }

      origCanvas.width = w;
      origCanvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);
      setImageVersion((v) => v + 1);
    },
    []
  );

  // Load image from URL into the source canvas
  const loadImageFromUrl = (url: string) => {
    setLoadError(null);
    setIsProcessing(true);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loadedImageRef.current = img;
      drawLoadedImageToCanvas(img, maxDimensionRef.current);
    };
    img.onerror = () => {
      loadedImageRef.current = null;
      setLoadError('Could not load the requested image. Showing the default Mountain Sunset sample instead.');
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) {
        setIsProcessing(false);
        return;
      }
      const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setIsProcessing(false);
        return;
      }
      origCanvas.width = 600;
      origCanvas.height = 400;
      drawSampleImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    };
    img.src = url;
  };

  // Initialize sample canvas on mount
  useEffect(() => {
    if (initialImageSrc) {
      loadImageFromUrl(initialImageSrc);
    } else {
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) return;
      const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      origCanvas.width = 600;
      origCanvas.height = 400;
      drawSampleImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    }
  }, [initialImageSrc]);

  // Sync visible pass count whenever paletteSize changes (including Undo/Redo)
  useEffect(() => {
    if (prevPaletteSizeRef.current !== settings.paletteSize) {
      prevPaletteSizeRef.current = settings.paletteSize;
      setCurrentStep(settings.paletteSize);
    }
  }, [settings.paletteSize]);

  // Re-draw loaded image when maxDimension setting changes (debounced for slider drags)
  useEffect(() => {
    const img = loadedImageRef.current;
    if (!img) return;

    const timer = window.setTimeout(() => {
      drawLoadedImageToCanvas(img, settings.maxDimension, true);
    }, 200);

    return () => window.clearTimeout(timer);
  }, [settings.maxDimension, drawLoadedImageToCanvas]);

  // Keyboard shortcuts: Esc, Undo/Redo, paint tool hotkeys (V/B/F/L/I/R), brush size ([/]), inks (1-9)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (cancelActiveStroke()) return;
        if (isEyedropperActive) {
          setIsEyedropperActive(false);
        } else if (openPanel !== null) {
          closePanel(true);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isFormField =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          (target.tagName === 'INPUT' &&
            !['checkbox', 'radio', 'range', 'button'].includes(
              (target as HTMLInputElement).type
            )));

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
        handleSelectPaintTool('none');
      } else if (lower === 'b') {
        handleSelectPaintTool('brush');
      } else if (lower === 'f') {
        handleSelectPaintTool('fill');
      } else if (lower === 'l') {
        handleSelectPaintTool('lasso');
      } else if (lower === 'i') {
        handleSelectPaintTool('sample');
      } else if (lower === 'r') {
        handleSelectPaintTool('restore');
      } else if (e.key === '[') {
        setBrushSize((s) => Math.max(2, s - (s > 20 ? 4 : 2)));
      } else if (e.key === ']') {
        setBrushSize((s) => Math.min(120, s + (s >= 20 ? 4 : 2)));
      } else if (e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        if (idx < inks.length) {
          setActiveInkIndex(idx);
          announce(`Active ink: Pass ${idx + 1}`);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    announce,
    cancelActiveStroke,
    closePanel,
    handleSelectPaintTool,
    handleUnifiedRedo,
    handleUnifiedUndo,
    inks.length,
    isEyedropperActive,
    openPanel,
  ]);

  // Handle Save Image download process: encode PNG Blob on demand (baking in mirror flip if active)
  const handleSaveImage = async () => {
    const sourceCanvas = canvasRef.current;
    if (!sourceCanvas || !hasOutput || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return;

    const passSuffix = `pass-${currentStep}-of-${swatches.length || settings.paletteSize}`;
    const modeSuffix =
      settings.overprintMode === 'opaque'
        ? '-opaque'
        : `-${settings.overprintMode}${settings.inkOpacity}`;
    const mirrorSuffix = isMirrored ? '-mirrored' : '';
    const fileName = `linocut-${selectedPreset}-${passSuffix}${modeSuffix}${mirrorSuffix}.png`;

    let exportCanvas: HTMLCanvasElement = sourceCanvas;
    if (isMirrored) {
      const mirrorCanvas = document.createElement('canvas');
      mirrorCanvas.width = sourceCanvas.width;
      mirrorCanvas.height = sourceCanvas.height;
      const mCtx = mirrorCanvas.getContext('2d');
      if (mCtx) {
        mCtx.save();
        mCtx.translate(sourceCanvas.width, 0);
        mCtx.scale(-1, 1);
        mCtx.drawImage(sourceCanvas, 0, 0);
        mCtx.restore();
        exportCanvas = mirrorCanvas;
      }
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      exportCanvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!blob) return;

    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);

    setSaveFeedback(true);
    setTimeout(() => setSaveFeedback(false), 2200);
  };

  // Download current displayed palette as JSON or GIMP (.gpl)
  const handleDownloadPalette = (format: 'json' | 'gpl') => {
    if (swatches.length === 0) return;
    const content =
      format === 'gpl'
        ? serializePaletteGpl(swatches, `Linocut ${selectedPresetLabel}`)
        : serializePaletteJson(swatches, `Linocut ${selectedPresetLabel}`);
    const mime = format === 'gpl' ? 'text/plain' : 'application/json';
    const blob = new Blob([content], { type: mime });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = `linocut-palette-${selectedPreset}.${format}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
    announce(`Downloaded ${swatches.length}-color palette as .${format}`);
  };

  // Upload a palette (.json, .gpl, or hex list), avoiding colors not close to the current photo
  const handleUploadPaletteFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLoadError(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setLoadError('Could not read the selected palette file.');
    };
    reader.onload = (event) => {
      const text = String(event.target?.result ?? '');
      const parsedHexes = parsePaletteText(text);
      if (parsedHexes.length === 0) {
        setLoadError('No valid hex colors found in the uploaded palette file (.json, .gpl, or hex list).');
        return;
      }

      const origCanvas = originalCanvasRef.current;
      let matched = parsedHexes.slice(0, 30);
      let avoidedHexes: string[] = [];
      let usedFallback = false;

      if (origCanvas && origCanvas.width > 0 && origCanvas.height > 0) {
        const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const imgData = ctx.getImageData(0, 0, origCanvas.width, origCanvas.height);
          const filtered = filterPaletteForImage(
            parsedHexes,
            imgData.data,
            DEFAULT_PALETTE_MATCH_MAX_DELTA_E
          );
          matched = filtered.matched.slice(0, 30);
          avoidedHexes = filtered.avoided.map((a) => a.hex.toUpperCase());
          usedFallback = filtered.usedFallbackClosest;
        }
      }

      if (matched.length === 0) {
        setLoadError('Uploaded palette could not be applied.');
        return;
      }

      const nextPaletteSize = Math.max(2, Math.min(30, matched.length));
      updateSnapshot((prev) => ({
        ...prev,
        pinnedColors: matched,
        inkOverrides: {},
        settings: studioSettingsReducer(prev.settings, {
          type: 'SET_PALETTE_SIZE',
          value: nextPaletteSize,
        }),
      }));
      setCurrentStep(nextPaletteSize);

      if (usedFallback) {
        const msg = `No uploaded colors were within ΔE ${DEFAULT_PALETTE_MATCH_MAX_DELTA_E} of this photo — applied the ${matched.length} closest (${matched.map((h) => h.toUpperCase()).join(', ')}) and avoided ${avoidedHexes.length}.`;
        showRemapToast(msg);
        announce(msg);
      } else if (avoidedHexes.length > 0) {
        const preview = avoidedHexes.slice(0, 4).join(', ');
        const suffix = avoidedHexes.length > 4 ? ` +${avoidedHexes.length - 4} more` : '';
        const msg = `Loaded ${matched.length} of ${parsedHexes.length} palette colors (avoided ${avoidedHexes.length} with no close match in this photo: ${preview}${suffix}).`;
        showRemapToast(msg);
        announce(msg);
      } else {
        const msg = `Loaded all ${matched.length} colors from palette.`;
        showRemapToast(msg);
        announce(msg);
      }
    };
    reader.readAsText(file);
  };

  // Export studio settings as JSON
  const handleExportSettingsJson = () => {
    const payload = {
      preset: selectedPreset,
      settings,
      pinnedColors,
      isCumulativeMode,
      isMirrored,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = `linocut-settings-${selectedPreset}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
  };

  // Import studio settings from an exported JSON file (single atomic undoable snapshot)
  const handleImportSettingsFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLoadError(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setLoadError('Could not read the selected settings file.');
    };
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(String(event.target?.result ?? ''));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Invalid root object');
        }

        const rawSettings: Partial<StudioSettings> =
          parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)
            ? parsed.settings
            : parsed;

        const validPinned: string[] | null = Array.isArray(parsed.pinnedColors)
          ? Array.from(
              new Set<string>(
                parsed.pinnedColors
                  .filter(
                    (c: unknown): c is string =>
                      typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)
                  )
                  .map((c: string) => c.toLowerCase())
              )
            )
          : null;

        updateSnapshot((prev) => ({
          ...prev,
          settings: studioSettingsReducer(prev.settings, {
            type: 'LOAD_SETTINGS',
            settings: rawSettings,
          }),
          pinnedColors: validPinned ?? prev.pinnedColors,
          isCumulativeMode:
            typeof parsed.isCumulativeMode === 'boolean'
              ? parsed.isCumulativeMode
              : prev.isCumulativeMode,
          isMirrored:
            typeof parsed.isMirrored === 'boolean' ? parsed.isMirrored : prev.isMirrored,
        }));

        setImportFeedback(true);
        setTimeout(() => setImportFeedback(false), 2200);
      } catch {
        setLoadError('Could not import settings: please select a valid studio JSON file.');
      }
    };
    reader.readAsText(file);
  };

  // Copy plain-text carving script (using inkHex) to clipboard
  const handleCopyCarvingScript = async () => {
    if (swatches.length === 0) return;
    const paperHex = (overprintPlan?.paper.hex ?? settings.paperHex).toUpperCase();
    const lines = [
      '--- AUTOMATED REDUCTION CARVING INSTRUCTIONS ---',
      `Mode: ${settings.overprintMode === 'opaque' ? 'Opaque' : `${settings.overprintMode} ${settings.inkOpacity}%`} | Paper: ${paperHex}`,
      `Step 0 (Initial Highlight Carve): Carve away all paper highlight areas (${paperHex}) before printing Pass 1.`,
      ...swatches.map((swatch, idx) => {
        const inkHex = (overprintPlan?.inks[idx]?.hex ?? swatch.inkHex ?? swatch.hex).toUpperCase();
        const simHex = (overprintPlan?.stack[idx]?.hex ?? swatch.hex).toUpperCase();
        const note =
          idx < swatches.length - 1
            ? `After printing ink ${inkHex}, carve away all regions that should remain ${simHex}.`
            : `Final pass completed (ink ${inkHex}).`;
        return `Step ${idx + 1}: Print Ink Pass ${swatch.inkPass} (${inkHex}) — ${note}`;
      }),
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setScriptCopyFeedback(true);
      setTimeout(() => setScriptCopyFeedback(false), 2200);
    } catch {
      // Clipboard API may be unavailable in insecure contexts
    }
  };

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
      return {
        ...prev,
        pinnedColors: updated,
        settings: nextSettings,
      };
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

  // Eyedropper activation: tries native EyeDropper API first, falls back to in-canvas picker
  const handleToggleEyedropper = async () => {
    if (isEyedropperActive) {
      setIsEyedropperActive(false);
      return;
    }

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

    setActiveTab('canvas');
    setIsEyedropperActive(true);
  };

  const handleEyedropperSample = (coord: ImageCoord, sampleSource: 'source' | 'output') => {
    if (!isEyedropperActive) return;
    const targetCanvas = sampleSource === 'source' ? originalCanvasRef.current : canvasRef.current;
    const hex = sampleCanvasAtCoord(targetCanvas, coord, imageSize.width, imageSize.height);
    if (hex) {
      addPinnedColor(hex);
      setIsEyedropperActive(false);
    }
  };

  // Handle custom image upload
  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoadError(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setLoadError('Could not read the selected file. Please try a different image.');
      setIsProcessing(false);
    };
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => {
        setLoadError('Could not decode the selected image. Please try a PNG, JPEG, or WebP file.');
        setIsProcessing(false);
      };
      img.onload = () => {
        loadedImageRef.current = img;
        drawLoadedImageToCanvas(img, maxDimensionRef.current);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Handle preset switching
  const handlePresetChange = (val: string) => {
    setSelectedPreset(val);
    setLoadError(null);
    const origCanvas = originalCanvasRef.current;
    if (!origCanvas) return;
    const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    origCanvas.width = 600;
    origCanvas.height = 400;
    if (val === 'sunset') {
      loadedImageRef.current = null;
      drawSampleImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    } else if (val === 'wave') {
      loadedImageRef.current = null;
      drawWaveImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    } else if (val === 'forest') {
      loadedImageRef.current = null;
      drawForestImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    } else if (val === 'initial' && initialImageSrc) {
      loadImageFromUrl(initialImageSrc);
    }
  };

  // Keyboard navigation for ARIA tablist (ArrowLeft, ArrowRight, Home, End)
  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const order: ('canvas' | 'swatches' | 'script' | 'review')[] = [
      'canvas',
      'swatches',
      'script',
      'review',
    ];
    const currentIdx = order.indexOf(activeTab);
    let nextIdx = -1;

    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % order.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + order.length) % order.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = order.length - 1;

    if (nextIdx !== -1) {
      e.preventDefault();
      const nextTab = order[nextIdx];
      setActiveTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  const totalPasses = swatches.length || settings.paletteSize;
  const selectedPresetLabel = PRESET_LABELS[selectedPreset] ?? 'Custom';
  const hasSidePanel = openPanel !== null && openPanel !== 'export';
  const editedPixelCount = revision >= 0 && editHistoryVersion >= 0
    ? countEditedPixels(editLayerRef.current)
    : 0;
  const activeInkColor =
    inks[activeInkIndex]
      ? getInkDisplayColor(inks[activeInkIndex], globalAdjustments).hex
      : '#2563eb';
  const effectiveCanUndo = editHistoryRef.current.canUndo || canUndo;
  const effectiveCanRedo = editHistoryRef.current.canRedo || canRedo;

  return (
    <div className="w-full max-w-full overflow-clip bg-paper-bg dark:bg-carbon-bg border border-paper-border dark:border-carbon-border rounded-xl shadow-md p-3 sm:p-6 my-8 font-sans min-w-0">
      {/* 1. Title Row */}
      <div className="border-b border-paper-border dark:border-carbon-border pb-3 mb-4 min-w-0">
        <span className="text-xs font-mono uppercase tracking-widest font-semibold text-blue-600 dark:text-blue-400">
          Interactive Reduction Linocut Studio
        </span>
        <h2 className="font-serif text-2xl font-bold text-paper-text dark:text-carbon-text mt-0.5">
          Quantization &amp; Cumulative Transfer Engine
        </h2>
      </div>

      {/* 2. Toolbar */}
      <Toolbar
        openPanel={openPanel}
        onTogglePanel={handleTogglePanel}
        panelDomIds={panelDomIds}
        buttonRefs={toolbarButtonRefs}
        settings={settings}
        selectedPresetLabel={selectedPresetLabel}
        isCumulativeMode={isCumulativeMode}
        onToggleCumulative={() =>
          updateSnapshot((prev) => ({
            ...prev,
            isCumulativeMode: !prev.isCumulativeMode,
          }))
        }
        isMirrored={isMirrored}
        onToggleMirror={() =>
          updateSnapshot((prev) => ({
            ...prev,
            isMirrored: !prev.isMirrored,
          }))
        }
        isEyedropperActive={isEyedropperActive}
        onToggleEyedropper={handleToggleEyedropper}
        canUndo={effectiveCanUndo}
        canRedo={effectiveCanRedo}
        onUndo={handleUnifiedUndo}
        onRedo={handleUnifiedRedo}
        hasOutput={hasOutput}
        isProcessing={isProcessing}
        saveFeedback={saveFeedback}
        scriptCopyFeedback={scriptCopyFeedback}
        importFeedback={importFeedback}
        onSaveImage={handleSaveImage}
        onExportSettingsJson={handleExportSettingsJson}
        onImportSettingsJson={() => settingsImportInputRef.current?.click()}
        onDownloadPaletteJson={() => handleDownloadPalette('json')}
        onDownloadPaletteGpl={() => handleDownloadPalette('gpl')}
        onUploadPalette={() => paletteImportInputRef.current?.click()}
        onCopyCarvingScript={handleCopyCarvingScript}
        onCloseExportMenu={() => closePanel(false)}
        recipeSlot={
          <RecipePicker
            onApplyRecipe={handleApplyRecipe}
            hasEditsOrOverrides={
              editedPixelCount > 0 || inks.some((i) => Boolean(i.overrideColor))
            }
          />
        }
      />

      <input
        ref={settingsImportInputRef}
        type="file"
        accept="application/json,.json"
        onChange={handleImportSettingsFile}
        aria-label="Import studio settings JSON file"
        className="hidden"
      />

      <input
        ref={paletteImportInputRef}
        type="file"
        accept=".json,.gpl,.txt,application/json,text/plain"
        onChange={handleUploadPaletteFile}
        aria-label="Upload color palette file"
        className="hidden"
      />

      {/* 3. Status Strip */}
      <StatusStrip
        settings={settings}
        pinnedCount={pinnedColors.length}
        isMirrored={isMirrored}
        isCumulativeMode={isCumulativeMode}
        onOpenPanel={(panel) => setOpenPanel(panel)}
        onToggleMirror={() =>
          updateSnapshot((prev) => ({ ...prev, isMirrored: !prev.isMirrored }))
        }
        onToggleCumulative={() =>
          updateSnapshot((prev) => ({
            ...prev,
            isCumulativeMode: !prev.isCumulativeMode,
          }))
        }
      />

      {/* Visible Image Load Error Banner */}
      {loadError && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200 text-xs flex items-center justify-between gap-3"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setLoadError(null)}
            aria-label="Dismiss image load error"
            className="px-2 py-0.5 rounded border border-red-500/40 hover:bg-red-500/20 text-[11px] font-semibold shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Screen-reader live region for tool changes, edits, and recipes */}
      <p role="status" aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </p>

      {/* Applied Recipe Banner with Undo */}
      {appliedRecipeBanner && (
        <div
          role="status"
          className="mb-3 p-2.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-900 dark:text-blue-200 text-xs flex items-center justify-between gap-3"
        >
          <span>
            Applied recipe <strong>{appliedRecipeBanner}</strong>. Your image was kept; any edits or recolors were remapped.
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                handleUnifiedUndo();
                setAppliedRecipeBanner(null);
              }}
              className="px-2 py-0.5 rounded bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700 cursor-pointer"
            >
              Undo
            </button>
            <button
              type="button"
              onClick={() => setAppliedRecipeBanner(null)}
              className="px-2 py-0.5 rounded border border-blue-500/40 hover:bg-blue-500/20 text-[11px] font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Remap Notification Toast */}
      {remapToast && (
        <div
          role="status"
          aria-live="polite"
          className="mb-3 p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200 text-xs flex items-center justify-between gap-3"
        >
          <span>{remapToast}</span>
          <button
            type="button"
            onClick={() => setRemapToast(null)}
            className="px-2 py-0.5 rounded border border-amber-500/40 hover:bg-amber-500/20 text-[11px] font-semibold shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 4. Workspace: Main Canvas/Tabs Area + Docked Side Panel */}
      <div className="flex flex-col md:flex-row gap-4 items-start min-w-0">
        {/* Main Column */}
        <div className="flex-1 min-w-0 w-full">
          {/* Tab Navigation Controls */}
          <div
            role="tablist"
            aria-label="Quantization Studio Views"
            className="flex border-b border-paper-border dark:border-carbon-border mb-4 text-xs font-semibold overflow-x-auto whitespace-nowrap max-w-full min-w-0"
          >
            <button
              ref={(el) => {
                tabRefs.current.canvas = el;
              }}
              id={tabCanvasId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'canvas'}
              aria-controls={panelCanvasId}
              tabIndex={activeTab === 'canvas' ? 0 : -1}
              onClick={() => setActiveTab('canvas')}
              onKeyDown={handleTabKeyDown}
              className={`px-4 py-2 border-b-2 transition-colors shrink-0 cursor-pointer ${
                activeTab === 'canvas'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
                  : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
              }`}
            >
              Canvas
            </button>
            <button
              ref={(el) => {
                tabRefs.current.swatches = el;
              }}
              id={tabSwatchesId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'swatches'}
              aria-controls={panelSwatchesId}
              tabIndex={activeTab === 'swatches' ? 0 : -1}
              onClick={() => setActiveTab('swatches')}
              onKeyDown={handleTabKeyDown}
              className={`px-4 py-2 border-b-2 transition-colors shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'swatches'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
                  : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
              }`}
            >
              <span>Swatches ({swatches.length})</span>
              {nearDuplicatePairs.length > 0 && (
                <span
                  className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40"
                  title={`${nearDuplicatePairs.length} near-duplicate ink pair${nearDuplicatePairs.length === 1 ? '' : 's'} detected (ΔE < ${NEAR_DUPLICATE_DELTA_E})`}
                >
                  {nearDuplicatePairs.length} similar
                </span>
              )}
            </button>
            <button
              ref={(el) => {
                tabRefs.current.script = el;
              }}
              id={tabScriptId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'script'}
              aria-controls={panelScriptId}
              tabIndex={activeTab === 'script' ? 0 : -1}
              onClick={() => setActiveTab('script')}
              onKeyDown={handleTabKeyDown}
              className={`px-4 py-2 border-b-2 transition-colors shrink-0 cursor-pointer ${
                activeTab === 'script'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
                  : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
              }`}
            >
              Carving Guide
            </button>
            <button
              ref={(el) => {
                tabRefs.current.review = el;
              }}
              id={tabReviewId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'review'}
              aria-controls={panelReviewId}
              tabIndex={activeTab === 'review' ? 0 : -1}
              onClick={() => setActiveTab('review')}
              onKeyDown={handleTabKeyDown}
              className={`px-4 py-2 border-b-2 transition-colors shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'review'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
                  : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
              }`}
            >
              <span>Review</span>
              {contrastResult.flaggedPairs.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                    contrastResult.flaggedPairs.some((p) => p.severity === 'error')
                      ? 'bg-red-500/20 text-red-800 dark:text-red-300 border-red-500/40'
                      : 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/40'
                  }`}
                >
                  {contrastResult.flaggedPairs.length}
                </span>
              )}
            </button>
          </div>

          {/* Tab Content Subcomponents */}
          <CanvasViewTab
            id={panelCanvasId}
            labelledBy={tabCanvasId}
            isActive={activeTab === 'canvas'}
            originalCanvasRef={originalCanvasRef}
            outputCanvasRef={canvasRef}
            rawOutputCanvasRef={rawOutputCanvasRef}
            overlayCanvasRef={overlayCanvasRef}
            imageWidth={imageSize.width}
            imageHeight={imageSize.height}
            splitCompareBase={splitCompareBase}
            onSplitCompareBaseChange={setSplitCompareBase}
            onViewModeChange={setCanvasViewMode}
            swatches={swatches}
            overprintPlan={overprintPlan}
            isEyedropperActive={isEyedropperActive}
            onCancelEyedropper={() => setIsEyedropperActive(false)}
            isMirrored={isMirrored}
            currentStep={currentStep}
            totalPasses={totalPasses}
            onStepChange={setCurrentStep}
            isProcessing={isProcessing}
            hasOutput={hasOutput}
            saveFeedback={saveFeedback}
            onEyedropperSample={handleEyedropperSample}
            isPaintToolActive={paintTool !== 'none'}
            toolCursorClass={
              paintTool === 'brush' || paintTool === 'restore'
                ? 'cursor-none'
                : paintTool !== 'none'
                ? 'cursor-crosshair'
                : undefined
            }
            brushCursor={{
              diameterPx: brushSize,
              colorHex: paintTool === 'restore' ? '#ffffff' : activeInkColor,
              visible: paintTool === 'brush' || paintTool === 'restore',
            }}
            onPaintPointerDown={handlePaintPointerDown}
            onPaintPointerMove={handlePaintPointerMove}
            onPaintPointerUp={handlePaintPointerUp}
            onPaintPointerCancel={cancelActiveStroke}
            aboveCanvas={
              <>
                <BrushToolbar
                  activeTool={paintTool}
                  onSelectTool={handleSelectPaintTool}
                  brushSize={brushSize}
                  onBrushSizeChange={setBrushSize}
                  edgeAware={edgeAware}
                  onEdgeAwareChange={setEdgeAware}
                  showEditedOverlay={showEditedOverlay}
                  onToggleEditedOverlay={() => setShowEditedOverlay((v) => !v)}
                  editedPixelCount={editedPixelCount}
                  onClearAllEdits={handleClearAllEdits}
                  brushHelpSlot={<HelpTip topic="brush" />}
                  fillHelpSlot={<HelpTip topic="regionFill" />}
                />
                <InkStrip
                  inks={inks}
                  globalAdjustments={globalAdjustments}
                  coverage={smoothingStats?.coverage}
                  activeInkIndex={activeInkIndex}
                  onSelectActiveInk={setActiveInkIndex}
                  onSetInkOverride={handleSetInkOverride}
                  onRemoveUnusedInks={removeUnusedInks}
                  editingInkId={editingStripInkId}
                  onEditingInkIdChange={setEditingStripInkId}
                />
              </>
            }
            onSaveImage={handleSaveImage}
          />

          <InkPaletteTab
            id={panelSwatchesId}
            labelledBy={tabSwatchesId}
            isActive={activeTab === 'swatches'}
            inks={inks}
            swatches={swatches}
            overprintPlan={overprintPlan}
            coverage={smoothingStats?.coverage}
            currentStep={currentStep}
            nearDuplicatePairs={nearDuplicatePairs}
            globalAdjustments={globalAdjustments}
            onGlobalAdjustmentsChange={handleGlobalAdjustmentsChange}
            onSetInkOverride={handleSetInkOverride}
            onResetAllOverrides={handleResetAllInkOverrides}
            onSortByLightness={sortInksByLightness}
            onMergeSwatches={handleMergeSwatches}
            onMergeAllNearDuplicates={handleMergeAllNearDuplicates}
            onReplaceInk={handleReplaceInk}
            onRemoveUnusedInks={removeUnusedInks}
            onDownloadPaletteJson={() => handleDownloadPalette('json')}
            onDownloadPaletteGpl={() => handleDownloadPalette('gpl')}
            onUploadPalette={() => paletteImportInputRef.current?.click()}
          />

          <CarvingScriptTab
            id={panelScriptId}
            labelledBy={tabScriptId}
            isActive={activeTab === 'script'}
            swatches={swatches}
            overprintPlan={overprintPlan}
          />

          <div
            id={panelReviewId}
            role="tabpanel"
            aria-labelledby={tabReviewId}
            hidden={activeTab !== 'review'}
            className={activeTab === 'review' ? 'space-y-4 min-w-0' : 'hidden'}
          >
            <InsightsPanel
              insights={insights}
              onAction={handleInsightAction}
              showSpeckOverlay={showSpeckOverlay}
            />

            <ContrastPanel
              result={contrastResult}
              showContrastOverlay={showContrastOverlay}
              onToggleContrastOverlay={() => {
                setShowContrastOverlay((v) => !v);
                setHighlightedPairKey(null);
              }}
              highlightedPairKey={highlightedPairKey}
              onHighlightPair={(pair: AdjacentContrastPair | null) => {
                if (!pair) {
                  setHighlightedPairKey(null);
                } else {
                  setHighlightedPairKey(getPairKey(pair.inkA, pair.inkB));
                  setShowContrastOverlay(true);
                  setActiveTab('canvas');
                }
              }}
              onMergeBIntoA={(inkA, inkB) => handleReplaceInk(inkB, inkA)}
              onRecolorInk={(inkIdx) => {
                const targetInk = inks[inkIdx];
                if (targetInk) {
                  setEditingStripInkId(targetInk.id);
                  setActiveTab('canvas');
                }
              }}
              helpSlot={<HelpTip topic="contrastCheck" />}
            />
          </div>
        </div>

        {/* Docked Side Panel (right on desktop, normal flow below sticky canvas on mobile) */}
        {hasSidePanel && (
          <>
            {openPanel === 'image' && (
              <SidePanel
                id={panelDomIds.image}
                title="Image Source"
                subtitle="Choose a built-in study or upload your own artwork"
                onClose={() => closePanel(true)}
              >
                <div className="space-y-2">
                  <label
                    htmlFor={presetSelectId}
                    className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                  >
                    Sample Preset
                  </label>
                  <select
                    id={presetSelectId}
                    value={selectedPreset === 'custom' ? '' : selectedPreset}
                    onChange={(e) => {
                      if (e.target.value) handlePresetChange(e.target.value);
                    }}
                    className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-medium cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {selectedPreset === 'custom' && (
                      <option value="">Custom Uploaded Image</option>
                    )}
                    <option value="sunset">Mountain Sunset Preset</option>
                    <option value="wave">Ocean Wave Preset</option>
                    <option value="forest">Foggy Pine Forest Preset</option>
                    {initialImageSrc && <option value="initial">Custom Studio Artwork</option>}
                  </select>
                </div>

                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-2">
                  <span className="block text-xs font-medium text-paper-text dark:text-carbon-text">
                    Upload Image
                  </span>
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={(e) => {
                      setSelectedPreset('custom');
                      handleFileUpload(e);
                    }}
                    accept="image/*"
                    className="hidden"
                    id={fileInputId}
                  />
                  <label
                    htmlFor={fileInputId}
                    className="cursor-pointer w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-paper-accent dark:bg-carbon-accent text-white hover:opacity-90 transition-opacity"
                  >
                    Choose Local Image File
                  </label>
                  <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
                    Processed locally in your browser.
                  </p>
                </div>

                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50">
                  <SliderField
                    label="Max Working Size"
                    helpSlot={<HelpTip topic="maxDimension" />}
                    value={settings.maxDimension}
                    min={200}
                    max={4068}
                    showNumberInput
                    numberSuffix="px"
                    hint="Longest edge for uploaded/loaded images (default 800px, max 4068px). Higher sizes preserve fine detail and export resolution, but take longer to cluster."
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_MAX_DIMENSION', value: val })
                    }
                  />
                </div>
              </SidePanel>
            )}

            {openPanel === 'palette' && (
              <SidePanel
                id={panelDomIds.palette}
                title="Palette & Color Science"
                subtitle="Clustering count, perceptual space, and mother harmony"
                onClose={() => closePanel(true)}
              >
                <SliderField
                  label="Total Ink Colors (K-Means)"
                  helpSlot={<HelpTip topic="paletteSize" />}
                  value={settings.paletteSize}
                  min={2}
                  max={30}
                  showNumberInput
                  numberSuffix="Inks"
                  hint="Up to 30 reduction layers, sorted lightest to darkest by CIELAB L*."
                  onChange={(val) => {
                    dispatchSettings({ type: 'SET_PALETTE_SIZE', value: val });
                    setCurrentStep(val);
                  }}
                />

                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-1.5">
                  <span className="inline-flex items-center gap-1">
                    <label
                      htmlFor={colorSpaceSelectId}
                      className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                    >
                      Color Space
                    </label>
                    <HelpTip topic="colorSpace" />
                  </span>
                  <select
                    id={colorSpaceSelectId}
                    value={settings.colorSpace}
                    onChange={(e) =>
                      dispatchSettings({
                        type: 'SET_COLOR_SPACE',
                        value: e.target.value as ColorSpaceMode,
                      })
                    }
                    className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="lab">CIELAB Perceptual (GIMP Plugin Standard)</option>
                    <option value="false-lab">
                      Serendipitous False CIELAB (&quot;View From A Distance&quot;)
                    </option>
                    <option value="rgb">Standard sRGB</option>
                  </select>
                </div>

                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-3">
                  <SliderField
                    label="Mother Color Undertone"
                    helpSlot={<HelpTip topic="motherMix" />}
                    value={settings.motherMix}
                    min={0}
                    max={30}
                    valueDisplay={settings.motherMix === 0 ? 'Off' : `${settings.motherMix}%`}
                    hint="Blends a shared undertone into all unpinned inks for cohesive harmony."
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_MOTHER_MIX', value: val })
                    }
                  />

                  <ColorField
                    label="Mother Color Tint"
                    helpSlot={<HelpTip topic="motherHex" />}
                    value={settings.motherHex}
                    actionLabel="+ Set Color"
                    activeLabel="Active"
                    pickerAriaLabel="Mother Color Undertone Picker"
                    onCommit={(hex) =>
                      dispatchSettings({ type: 'SET_MOTHER_HEX', value: hex })
                    }
                  />
                </div>
              </SidePanel>
            )}

            {openPanel === 'carving' && (
              <SidePanel
                id={panelDomIds.carving}
                title="Carving Prep"
                subtitle="Lab pre-filtering, crisp label smoothing, and speck removal"
                onClose={() => closePanel(true)}
              >
                {/* Stage A: Pre-filter */}
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1">
                      <label
                        htmlFor={preFilterModeSelectId}
                        className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                      >
                        Pre-filter (CIELAB)
                      </label>
                      <HelpTip topic="preFilterMode" />
                    </span>
                    <select
                      id={preFilterModeSelectId}
                      value={settings.preFilterMode}
                      onChange={(e) =>
                        dispatchSettings({
                          type: 'SET_PRE_FILTER_MODE',
                          value: e.target.value as PreFilterMode,
                        })
                      }
                      className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="off">Off (Raw Image)</option>
                      <option value="gaussian">Gaussian (Separable)</option>
                      <option value="median">Median (Edge-Preserving)</option>
                      <option value="kuwahara">Kuwahara (Painterly Flat Regions)</option>
                    </select>
                  </div>

                  <SliderField
                    label="Pre-blur"
                    helpSlot={<HelpTip topic="preFilterRadius" />}
                    value={settings.preFilterRadius}
                    min={1}
                    max={60}
                    showNumberInput
                    numberSuffix="px"
                    disabled={settings.preFilterMode === 'off'}
                    hint={
                      settings.preFilterMode === 'off'
                        ? 'Select a pre-filter mode above to adjust radius.'
                        : 'Runs on the cached CIELAB buffer before palette sampling and assignment.'
                    }
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_PRE_FILTER_RADIUS', value: val })
                    }
                  />
                </div>

                {/* Stage B & C: Label-map Smoothing */}
                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-4">
                  <SliderField
                    label="Shape Smoothing"
                    helpSlot={<HelpTip topic="shapeSmoothing" />}
                    value={settings.shapeSmoothing}
                    min={0}
                    max={32}
                    showNumberInput
                    numberSuffix="px"
                    hint="Gaussian-weighted majority vote on labels (surface tension: rounds sharp tips, keeps crisp boundaries with 2× edge preview)."
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_SHAPE_SMOOTHING', value: val })
                    }
                  />

                  <SliderField
                    label="Smallest Speck"
                    helpSlot={<HelpTip topic="minIslandArea" />}
                    value={settings.minIslandArea}
                    min={0}
                    max={5000}
                    showNumberInput
                    numberSuffix="px"
                    hint="Minimum 4-connected region area. Smaller islands merge into the neighbor sharing the longest border."
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_MIN_ISLAND_AREA', value: val })
                    }
                  />

                  <label className="flex items-start gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={settings.protectDarkestInk}
                      onChange={(e) =>
                        dispatchSettings({
                          type: 'SET_PROTECT_DARKEST_INK',
                          value: e.target.checked,
                        })
                      }
                      className="mt-0.5 w-4 h-4 accent-blue-600 rounded cursor-pointer shrink-0"
                    />
                    <span className="text-xs text-paper-text dark:text-carbon-text leading-snug">
                      <span className="font-medium inline-flex items-center gap-1">
                        <span>Protect darkest ink</span>
                        <HelpTip topic="protectDarkestInk" />
                      </span>
                      <span className="text-[11px] text-paper-muted dark:text-carbon-muted">
                        Prevents thin key-line detail in the darkest pass from being smoothed away.
                      </span>
                    </span>
                  </label>
                </div>

                {/* Planning Aids */}
                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-2.5">
                  <span className="block text-xs font-semibold text-paper-text dark:text-carbon-text">
                    Planning Aids
                  </span>

                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showChangedOverlay}
                      onChange={(e) => setShowChangedOverlay(e.target.checked)}
                      className="w-4 h-4 accent-pink-600 rounded cursor-pointer shrink-0"
                    />
                    <span className="text-xs text-paper-text dark:text-carbon-text">
                      Show what changed (magenta highlight)
                    </span>
                  </label>

                  {smoothingStats && (
                    <div className="p-2.5 rounded-lg bg-paper-border/20 dark:bg-carbon-border/20 border border-paper-border/40 dark:border-carbon-border/40 text-[11px] text-paper-text dark:text-carbon-text leading-snug">
                      {smoothingStats.changedPixels > 0 || smoothingStats.specksRemoved > 0 ? (
                        <>
                          <strong>{smoothingStats.specksRemoved}</strong>{' '}
                          {smoothingStats.specksRemoved === 1 ? 'speck' : 'specks'} removed,{' '}
                          <strong>{smoothingStats.reassignedPercent.toFixed(1)}%</strong> of area
                          reassigned.
                          {smoothingStats.droppedInks > 0 && (
                            <span className="block mt-0.5 text-paper-muted dark:text-carbon-muted">
                              {smoothingStats.droppedInks} empty{' '}
                              {smoothingStats.droppedInks === 1 ? 'ink' : 'inks'} dropped.
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-paper-muted dark:text-carbon-muted">
                          0 specks removed, 0.0% of area reassigned.
                        </span>
                      )}
                    </div>
                  )}

                  <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
                    Tip: Switch Canvas to <strong>Split → Raw Labels</strong> for a before/after wipe.
                  </p>
                </div>
              </SidePanel>
            )}

            {openPanel === 'inks' && (
              <SidePanel
                id={panelDomIds.inks}
                title="Inks & Overprint"
                subtitle="Simulate translucent ink layers and pin target colors"
                onClose={() => closePanel(true)}
              >
                {/* Overprint Engine Controls */}
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1">
                      <label
                        htmlFor={overprintModeSelectId}
                        className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                      >
                        Overprint Mode
                      </label>
                      <HelpTip topic="overprintMode" />
                    </span>
                    <select
                      id={overprintModeSelectId}
                      value={settings.overprintMode}
                      onChange={(e) =>
                        dispatchSettings({
                          type: 'SET_OVERPRINT_MODE',
                          value: e.target.value as OverprintMode,
                        })
                      }
                      className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="opaque">Opaque (Full Coverage)</option>
                      <option value="lerp">Linear Blend (Semi-Opaque)</option>
                      <option value="multiply">Multiply (Transparent Glaze)</option>
                    </select>
                  </div>

                  <SliderField
                    label="Ink Opacity"
                    helpSlot={<HelpTip topic="inkOpacity" />}
                    value={settings.inkOpacity}
                    min={0}
                    max={100}
                    valueDisplay={`${settings.inkOpacity}%`}
                    disabled={settings.overprintMode === 'opaque'}
                    hint={
                      settings.overprintMode === 'opaque'
                        ? 'Opaque mode ignores opacity and prints full coverage.'
                        : 'Global ink opacity in linear light. Updates instantly without re-clustering.'
                    }
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_INK_OPACITY', value: val })
                    }
                  />

                  <ColorField
                    label="Paper Color"
                    helpSlot={<HelpTip topic="paperHex" />}
                    value={settings.paperHex}
                    actionLabel="Set Paper"
                    activeLabel="Active"
                    pickerAriaLabel="Paper Stock Color Picker"
                    hint="Base sheet tone used for unprinted highlights and Pass 1 overprint solving."
                    onCommit={(hex) =>
                      dispatchSettings({ type: 'SET_PAPER_HEX', value: hex })
                    }
                  />
                </div>

                {/* Pinned Target Colors Section */}
                <div className="pt-4 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-3">
                  <div>
                    <h4 className="text-xs font-semibold text-paper-text dark:text-carbon-text inline-flex items-center gap-1">
                      <span>Pinned Target Colors</span>
                      <HelpTip topic="pinnedColors" />
                    </h4>
                    <p className="text-[11px] text-paper-muted dark:text-carbon-muted mt-0.5 leading-snug">
                      Pinned colors steer K-Means clustering toward the <strong>target</strong> final printed appearance you want. To repaint an existing ink without re-clustering, click its swatch in the Ink Strip or Swatches tab.
                    </p>
                  </div>

                  <ColorField
                    value={customTargetSeed}
                    actionLabel="+ Lock Target"
                    disableWhenUnchanged={false}
                    pickerAriaLabel="Custom Target Color Picker"
                    onCommit={(hex) => addPinnedColor(hex)}
                  />

                  {pinnedColors.length > 0 ? (
                    <div className="space-y-1.5">
                      <span className="block text-[11px] font-semibold text-paper-muted dark:text-carbon-muted">
                        Locked Targets ({pinnedColors.length})
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {pinnedColors.map((hex) => (
                          <span
                            key={hex}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-2xs shrink-0"
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-black/20 inline-block"
                              style={{ backgroundColor: hex }}
                            />
                            <span>{hex.toUpperCase()}</span>
                            <button
                              type="button"
                              onClick={() => removePinnedColor(hex)}
                              aria-label={`Remove pinned target ${hex.toUpperCase()}`}
                              className="text-paper-muted hover:text-red-600 font-bold ml-1 transition-colors leading-none cursor-pointer"
                              title="Remove pinned target color"
                            >
                              &times;
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-paper-muted dark:text-carbon-muted italic">
                      No pinned targets yet. Use the picker above or the toolbar Eyedropper to lock a target color.
                    </p>
                  )}
                </div>
              </SidePanel>
            )}
          </>
        )}
      </div>
    </div>
  );
};
