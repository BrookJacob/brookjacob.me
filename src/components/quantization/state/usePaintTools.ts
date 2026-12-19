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
  clearAllEditsAsDiff,
  fillLassoPolygon,
  floodFillRegion,
  replaceInkAsEdit,
  stampBrushSegment,
  type EdgeAwareContext,
  type Point2D,
  type StrokeRecorder,
} from '../../../lib/labels';
import { createEditDiff, finalizeStrokeDiff, type EditDiff } from '../../../lib/history';
import type { ImageCoord } from '../../../lib/viewport';
import type { PaintTool } from '../BrushToolbar';
import type { QuantizationWorkerApi } from './types';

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
  sample: 'Sample ink tool selected',
  restore: 'Restore tool selected',
};

export const usePaintTools = ({
  worker,
  originalCanvasRef,
  overlayCanvasRef,
  globalAdjustments,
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
  const [brushSize, setBrushSize] = useState<number>(24);
  const [edgeAware, setEdgeAware] = useState<boolean>(false);

  const activeStrokeRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
    recorder: StrokeRecorder;
    edgeAware?: EdgeAwareContext;
  } | null>(null);
  const activeLassoRef = useRef<{ active: boolean; points: Point2D[] } | null>(null);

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
            pushEditDiff(createEditDiff(res.indices, res.oldValues, res.newValues, 'Lasso fill'));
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

  const activeInkColor = inks[activeInkIndex]
    ? getInkDisplayColor(inks[activeInkIndex], globalAdjustments).hex
    : '#2563eb';

  return {
    activeInkIndex,
    setActiveInkIndex,
    activeInkColor,
    paintTool,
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
