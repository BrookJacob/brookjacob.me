import type { useQuantizationWorker } from '../../../hooks/useQuantizationWorker';

export type QuantizationWorkerApi = ReturnType<typeof useQuantizationWorker>;

export type StudioMode = 'simple' | 'pro';

export type InspectorTab = 'adjust' | 'layers' | 'carve';

export type RailTool = 'pan' | 'zoom' | 'eyedropper' | 'brush' | 'fill' | 'lasso' | 'restore';

export type PaintTool = 'none' | 'brush' | 'fill' | 'lasso' | 'sample' | 'restore';

export type CanvasViewMode = 'source' | 'output' | 'split';

export type SplitCompareBase = 'source' | 'raw';

export interface CanvasViewportHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
}
