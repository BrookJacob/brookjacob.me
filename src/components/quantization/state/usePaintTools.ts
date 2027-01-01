/**
 * Manual label editing: brush / restore strokes, region fill, lasso fill,
 * ink sampling, ink replacement, and clearing all edits.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { rgbToLab } from '../../../lib/colorMath';
import { getInkDisplayColor, type GlobalColorAdjustments } from '../../../lib/color';
import {
  carveLassoPolygonToPreviousPass,
  carveRegionToPreviousPass,
  clearAllEditsAsDiff,
  fillLassoPolygon,
  floodFillRegion,
  replaceInkAsEdit,
  stampBrushSegment,
  stampCarveBrushSegment,
  type DirtyRect,
  type EdgeAwareContext,
  type Point2D,
  type StrokeRecorder,
} from '../../../lib/labels';
import { createEditDiff, finalizeStrokeDiff, type EditDiff } from '../../../lib/history';
import type { ImageCoord } from '../../../lib/viewport';
import type { CarveMode, PaintTool, QuantizationWorkerApi } from './types';

export interface UsePaintToolsParams {
  worker: Pick<
    QuantizationWorkerApi,
    | 'inks'
    | 'clusterAssignmentsRef'
    | 'editLayerRef'
    | 'triggerFastRepaint'
    | 'repaintDirtyRect'
    | 'commitEditStats'
  >;
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  overlayCanvasRef: RefObject<HTMLCanvasElement>;
  globalAdjustments: GlobalColorAdjustments;
  currentStep: number;
  isCumulativeMode: boolean;
  ensureEditLayer: () => Uint8Array | null;
  pushEditDiff: (diff: EditDiff) => void;
  announce: (msg: string) => void;
  setIsEyedropperActive: Dispatch<SetStateAction<boolean>>;
}

const TOOL_ANNOUNCEMENTS: Record<PaintTool, string> = {
  none: 'Pan tool selected',
  brush: 'Brush tool selected',
  fill: 'Region fill tool selected',
  lasso: 'Lasso tool selected',
  carve: 'Carve back tool selected',
  sample: 'Sample ink tool selected',
  restore: 'Restore tool selected',
};

export const usePaintTools = ({
  worker,
  originalCanvasRef,
  overlayCanvasRef,
  globalAdjustments,
  currentStep,
  isCumulativeMode,
  ensureEditLayer,
  pushEditDiff,
  announce,
  setIsEyedropperActive,
}: UsePaintToolsParams) => {
  const {
    inks,
    clusterAssignmentsRef,
    editLayerRef,
    triggerFastRepaint,
    repaintDirtyRect,
    commitEditStats,
  } = worker;

  const [activeInkIndex, setActiveInkIndex] = useState<number>(0);
  const [paintTool, setPaintTool] = useState<PaintTool>('none');
  const [carveMode, setCarveMode] = useState<CarveMode>('region');
  const [brushSize, setBrushSize] = useState<number>(24);
  const [edgeAware, setEdgeAware] = useState<boolean>(false);

  const activeStrokeRef = useRef<{
    active: boolean;
    kind: 'paint' | 'carve';
    lastX: number;
    lastY: number;
    recorder: StrokeRecorder;
    edgeAware?: EdgeAwareContext;
    maxVisiblePassIndex: number;
    isCumulativeMode: boolean;
  } | null>(null);
  const activeLassoRef = useRef<{
    active: boolean;
    kind: 'fill' | 'carve';
    points: Point2D[];
  } | null>(null);
  const pendingDirtyRectRef = useRef<DirtyRect | null>(null);
  const paintRafRef = useRef<number | null>(null);

  const flushPendingDirtyRect = useCallback(() => {
    if (paintRafRef.current !== null) {
      window.cancelAnimationFrame(paintRafRef.current);
      paintRafRef.current = null;
    }
    const rect = pendingDirtyRectRef.current;
    pendingDirtyRectRef.current = null;
    if (rect) {
      repaintDirtyRect(rect);
    }
  }, [repaintDirtyRect]);

  const scheduleDirtyRectRepaint = useCallback(
    (rect: DirtyRect) => {
      const prev = pendingDirtyRectRef.current;
      if (!prev) {
        pendingDirtyRectRef.current = { ...rect };
      } else {
        const x0 = Math.min(prev.x, rect.x);
        const y0 = Math.min(prev.y, rect.y);
        const x1 = Math.max(prev.x + prev.width, rect.x + rect.width);
        const y1 = Math.max(prev.y + prev.height, rect.y + rect.height);
        pendingDirtyRectRef.current = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      }
      if (paintRafRef.current === null) {
        paintRafRef.current = window.requestAnimationFrame(() => {
          paintRafRef.current = null;
          const next = pendingDirtyRectRef.current;
          pendingDirtyRectRef.current = null;
          if (next) repaintDirtyRect(next);
        });
      }
    },
    [repaintDirtyRect]
  );

  useEffect(() => {
    return () => {
      if (paintRafRef.current !== null) {
        window.cancelAnimationFrame(paintRafRef.current);
        paintRafRef.current = null;
      }
    };
  }, []);

  const clearLassoOverlay = useCallback(() => {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    const ctx = overlay.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, overlay.width, overlay.height);
    }
  }, [overlayCanvasRef]);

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
    [clusterAssignmentsRef, overlayCanvasRef]
  );

  const cancelActiveStroke = useCallback((): boolean => {
    if (paintRafRef.current !== null) {
      window.cancelAnimationFrame(paintRafRef.current);
      paintRafRef.current = null;
    }
    pendingDirtyRectRef.current = null;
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
      announce(TOOL_ANNOUNCEMENTS[tool]);
    },
    [announce, cancelActiveStroke, setIsEyedropperActive]
  );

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
    (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => {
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

      const maxVisiblePassIndex = Math.max(0, Math.min(currentStep - 1, inks.length - 1));

      if (paintTool === 'carve') {
        if (carveMode === 'region') {
          const res = carveRegionToPreviousPass(
            cache.indices,
            layer,
            cache.width,
            cache.height,
            coord.x,
            coord.y,
            inks.length,
            maxVisiblePassIndex,
            isCumulativeMode
          );
          if (res.indices.length > 0) {
            const targetLabel = res.toPass >= 0 ? `Pass ${res.toPass + 1}` : 'Paper';
            const fromLabel = `Pass ${res.fromPass + 1}`;
            pushEditDiff(
              createEditDiff(
                res.indices,
                res.oldValues,
                res.newValues,
                `Carve ${fromLabel} → ${targetLabel}`
              )
            );
            if (res.dirtyRect) {
              repaintDirtyRect(res.dirtyRect);
            } else {
              triggerFastRepaint();
            }
            commitEditStats();
            announce(`Carved ${fromLabel} region to ${targetLabel}`);
          }
          return;
        }

        if (carveMode === 'lasso') {
          activeLassoRef.current = {
            active: true,
            kind: 'carve',
            points: [{ x: coord.x, y: coord.y }],
          };
          drawLassoOverlay(activeLassoRef.current.points);
          return;
        }

        // carveMode === 'brush'
        const recorder: StrokeRecorder = {
          originalValues: new Map(),
          newValue: 0,
        };
        activeStrokeRef.current = {
          active: true,
          kind: 'carve',
          lastX: coord.x,
          lastY: coord.y,
          recorder,
          maxVisiblePassIndex,
          isCumulativeMode,
        };

        const dirty = stampCarveBrushSegment(
          cache.indices,
          layer,
          cache.width,
          cache.height,
          coord.x,
          coord.y,
          coord.x,
          coord.y,
          brushSize,
          inks.length,
          maxVisiblePassIndex,
          isCumulativeMode,
          recorder
        );
        if (dirty) {
          repaintDirtyRect(dirty);
        }
        return;
      }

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
          pushEditDiff(createEditDiff(res.indices, res.oldValues, res.newValues, 'Region fill'));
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
          kind: 'fill',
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
          kind: 'paint',
          lastX: coord.x,
          lastY: coord.y,
          recorder,
          edgeAware: edgeCtx,
          maxVisiblePassIndex,
          isCumulativeMode,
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
      carveMode,
      clusterAssignmentsRef,
      commitEditStats,
      currentStep,
      drawLassoOverlay,
      edgeAware,
      editLayerRef,
      ensureEditLayer,
      inks.length,
      isCumulativeMode,
      originalCanvasRef,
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
        const dirty =
          stroke.kind === 'carve'
            ? stampCarveBrushSegment(
                cache.indices,
                layer,
                cache.width,
                cache.height,
                stroke.lastX,
                stroke.lastY,
                coord.x,
                coord.y,
                brushSize,
                inks.length,
                stroke.maxVisiblePassIndex,
                stroke.isCumulativeMode,
                stroke.recorder
              )
            : stampBrushSegment(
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
          scheduleDirtyRectRepaint(dirty);
        }
      }
    },
    [
      brushSize,
      clusterAssignmentsRef,
      drawLassoOverlay,
      editLayerRef,
      inks.length,
      scheduleDirtyRectRepaint,
    ]
  );

  const handlePaintPointerUp = useCallback(() => {
    const cache = clusterAssignmentsRef.current;

    if (activeLassoRef.current?.active) {
      const { points: pts, kind } = activeLassoRef.current;
      activeLassoRef.current = null;
      clearLassoOverlay();
      if (cache && pts.length >= 3) {
        const layer = ensureEditLayer();
        if (layer) {
          const maxVisiblePassIndex = Math.max(0, Math.min(currentStep - 1, inks.length - 1));
          const res =
            kind === 'carve'
              ? carveLassoPolygonToPreviousPass(
                  cache.indices,
                  layer,
                  cache.width,
                  cache.height,
                  pts,
                  inks.length,
                  maxVisiblePassIndex,
                  isCumulativeMode
                )
              : fillLassoPolygon(layer, cache.width, cache.height, pts, activeInkIndex + 1);
          if (res.indices.length > 0) {
            pushEditDiff(
              createEditDiff(
                res.indices,
                res.oldValues,
                res.newValues,
                kind === 'carve' ? 'Carve lasso' : 'Lasso fill'
              )
            );
            if (res.dirtyRect) {
              repaintDirtyRect(res.dirtyRect);
            } else {
              triggerFastRepaint();
            }
            commitEditStats();
            if (kind === 'carve') {
              announce('Carved lasso selection to previous pass');
            }
          }
        }
      }
      return;
    }

    if (activeStrokeRef.current?.active) {
      flushPendingDirtyRect();
      const stroke = activeStrokeRef.current;
      activeStrokeRef.current = null;
      const layer = editLayerRef.current;
      if (layer) {
        const diff = finalizeStrokeDiff(
          stroke.recorder,
          layer,
          stroke.kind === 'carve' ? 'Carve brush stroke' : 'Brush stroke'
        );
        if (diff) {
          pushEditDiff(diff);
          commitEditStats();
        }
      }
    }
  }, [
    activeInkIndex,
    announce,
    clearLassoOverlay,
    clusterAssignmentsRef,
    commitEditStats,
    currentStep,
    editLayerRef,
    ensureEditLayer,
    flushPendingDirtyRect,
    inks.length,
    isCumulativeMode,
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

  const activeInkColor = inks[activeInkIndex]
    ? getInkDisplayColor(inks[activeInkIndex], globalAdjustments).hex
    : '#2563eb';

  return {
    activeInkIndex,
    setActiveInkIndex,
    activeInkColor,
    paintTool,
    carveMode,
    setCarveMode,
    brushSize,
    setBrushSize,
    edgeAware,
    setEdgeAware,
    activeLassoRef,
    cancelActiveStroke,
    handleSelectPaintTool,
    handleReplaceInk,
    handleClearAllEdits,
    handlePaintPointerDown,
    handlePaintPointerMove,
    handlePaintPointerUp,
  };
};

export type PaintTools = ReturnType<typeof usePaintTools>;
