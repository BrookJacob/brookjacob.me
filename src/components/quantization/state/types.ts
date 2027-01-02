import type { useQuantizationWorker } from '../../../hooks/useQuantizationWorker';

export type QuantizationWorkerApi = ReturnType<typeof useQuantizationWorker>;

export type StudioMode = 'simple' | 'pro';

export type InspectorTab = 'image' | 'adjust' | 'layers' | 'carve';

export type RailTool = 'pan' | 'zoom' | 'eyedropper' | 'brush' | 'fill' | 'lasso' | 'carve' | 'restore';

export type PaintTool = 'none' | 'brush' | 'fill' | 'lasso' | 'carve' | 'sample' | 'restore';

export type CarveMode = 'region' | 'brush' | 'lasso';

export type CanvasViewMode = 'source' | 'output' | 'key-block' | 'split';

export type SplitCompareBase = 'source' | 'raw';

export type { CanvasViewportHandle } from '../../studios/shared/types';
