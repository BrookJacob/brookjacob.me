/**
 * CanvasStage
 *
 * Always-visible center stage wrapping the floating ViewHeader, interactive
 * fit-to-stage CanvasViewport, stacked canvases (source, raw, output, overlay),
 * split comparison wipe, and floating eyedropper / paint-options overlays.
 */
import { useRef, useState, type FC, type PointerEvent as ReactPointerEvent } from 'react';
import type { ImageCoord } from '../../../lib/viewport';
import { useStudio } from '../state/useStudio';
import { CanvasViewport, PIXELATED_ZOOM_THRESHOLD } from '../CanvasViewport';
import { BrushToolbar } from '../BrushToolbar';
import { HelpTip } from '../HelpTip';
import { ViewHeader } from './ViewHeader';

export const CanvasStage: FC = () => {
  const { refs, snapshot, history, passes, view, ui, worker, paint } = useStudio();
  const { isMirrored } = snapshot;
  const { hasOutput, imageSize } = worker;
  const viewMode = view.canvasViewMode;
  const splitCompareBase = view.splitCompareBase;

  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState<boolean>(false);
  const innerStageRef = useRef<HTMLDivElement>(null);

  const canvasImageRendering =
    view.viewportZoom >= PIXELATED_ZOOM_THRESHOLD ? ('pixelated' as const) : ('auto' as const);

  const updateSplitFromClientX = (clientX: number) => {
    const stage = innerStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.max(5, Math.min(95, pct)));
  };

  const handleDividerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (view.isEyedropperActive) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingSplit(true);
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    e.stopPropagation();
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    e.stopPropagation();
    setIsDraggingSplit(false);
  };

  const isPaintToolActive = paint.paintTool !== 'none';
  const isToolInteractive =
    view.isEyedropperActive || (isPaintToolActive && viewMode !== 'source' && hasOutput);

  const handleToolPointerDown = (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => {
    if (view.isEyedropperActive) {
      if (!coord.inBounds) return;
      if (viewMode === 'source') {
        view.handleEyedropperSample(coord, 'source');
        return;
      }
      if (viewMode === 'output') {
        view.handleEyedropperSample(coord, 'output');
        return;
      }
      const stage = innerStageRef.current;
      if (!stage) {
        view.handleEyedropperSample(coord, 'output');
        return;
      }
      const rect = stage.getBoundingClientRect();
      const clickPct = ((e.clientX - rect.left) / rect.width) * 100;
      view.handleEyedropperSample(coord, clickPct < splitPercent ? 'source' : 'output');
      return;
    }

    if (isPaintToolActive && viewMode !== 'source') {
      paint.handlePaintPointerDown(coord, e);
    }
  };

  const toolCursorClass = view.isEyedropperActive
    ? 'cursor-crosshair ring-2 ring-inset ring-paper-accent dark:ring-carbon-accent'
    : paint.paintTool === 'brush' || paint.paintTool === 'restore'
    ? 'cursor-none'
    : isPaintToolActive
    ? 'cursor-crosshair'
    : undefined;

  return (
    <section
      aria-label="Artwork canvas"
      className="relative flex flex-col flex-1 min-w-0 min-h-[240px] h-full bg-paper-border/20 dark:bg-carbon-border/25 overflow-hidden"
    >
      {/* Floating View Header Bar */}
      <ViewHeader />

      {/* Temporary slotted BrushToolbar while painting in Pro mode (replaced by ToolOptionsBar in Phase 4) */}
      {ui.studioMode === 'pro' && (paint.paintTool !== 'none' || history.editedPixelCount > 0) && (
        <div className="px-2.5 shrink-0">
          <BrushToolbar
            activeTool={paint.paintTool}
            onSelectTool={paint.handleSelectPaintTool}
            brushSize={paint.brushSize}
            onBrushSizeChange={paint.setBrushSize}
            edgeAware={paint.edgeAware}
            onEdgeAwareChange={paint.setEdgeAware}
            showEditedOverlay={view.showEditedOverlay}
            onToggleEditedOverlay={() => view.setShowEditedOverlay((v) => !v)}
            editedPixelCount={history.editedPixelCount}
            onClearAllEdits={paint.handleClearAllEdits}
            brushHelpSlot={<HelpTip topic="brush" />}
            fillHelpSlot={<HelpTip topic="regionFill" />}
          />
        </div>
      )}

      {/* Stage Area */}
      <div className="relative flex-1 min-h-0 min-w-0 flex flex-col">
        {/* Eyedropper hint overlay (floating — zero layout shift) */}
        {view.isEyedropperActive && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 max-w-[92%] px-3 py-1.5 rounded-full bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg text-[11px] font-medium shadow-lg flex items-center gap-2">
            <span className="truncate">Click the image to pin a target color.</span>
            <button
              type="button"
              onClick={() => view.setIsEyedropperActive(false)}
              className="px-2 py-0.5 rounded-full bg-paper-bg/20 dark:bg-carbon-bg/20 hover:bg-paper-bg/30 dark:hover:bg-carbon-bg/30 text-[10px] font-semibold shrink-0 cursor-pointer"
            >
              Esc
            </button>
          </div>
        )}

        <CanvasViewport
          imageWidth={imageSize.width}
          imageHeight={imageSize.height}
          isMirrored={isMirrored}
          isToolInteractive={isToolInteractive}
          isZoomToolActive={view.isZoomToolActive}
          fitToStage
          hideHeader
          apiRef={refs.viewportApiRef}
          toolCursorClass={toolCursorClass}
          brushCursor={
            viewMode !== 'source' && !view.isEyedropperActive && !view.isZoomToolActive
              ? {
                  diameterPx: paint.brushSize,
                  colorHex: paint.paintTool === 'restore' ? '#ffffff' : paint.activeInkColor,
                  visible: paint.paintTool === 'brush' || paint.paintTool === 'restore',
                }
              : undefined
          }
          onToolPointerDown={handleToolPointerDown}
          onToolPointerMove={
            isPaintToolActive && !view.isEyedropperActive && viewMode !== 'source'
              ? paint.handlePaintPointerMove
              : undefined
          }
          onToolPointerUp={
            isPaintToolActive && !view.isEyedropperActive && viewMode !== 'source'
              ? paint.handlePaintPointerUp
              : undefined
          }
          onToolPointerCancel={paint.cancelActiveStroke}
          onZoomChange={view.setViewportZoom}
        >
          <div ref={innerStageRef} className="relative w-full h-full flex items-center justify-center">
            {/* Source Canvas */}
            <canvas
              ref={refs.originalCanvasRef}
              style={{ imageRendering: canvasImageRendering }}
              className={`w-full h-full rounded-md shadow-sm ${
                isMirrored ? '-scale-x-100' : ''
              } ${
                viewMode === 'source' || (viewMode === 'split' && splitCompareBase === 'source')
                  ? 'block'
                  : 'hidden'
              }`}
            />

            {/* Raw Unsmoothed Labels Canvas */}
            <canvas
              ref={refs.rawOutputCanvasRef}
              style={{ imageRendering: canvasImageRendering }}
              aria-label="Raw unsmoothed quantized labels"
              className={`w-full h-full rounded-md shadow-sm ${
                isMirrored ? '-scale-x-100' : ''
              } ${viewMode === 'split' && splitCompareBase === 'raw' ? 'block' : 'hidden'}`}
            />

            {/* Output Canvas */}
            <div
              className={
                viewMode === 'split'
                  ? 'absolute inset-0 w-full h-full pointer-events-none'
                  : viewMode === 'output' && hasOutput
                  ? 'w-full h-full'
                  : 'hidden'
              }
              style={
                viewMode === 'split'
                  ? { clipPath: `inset(0 0 0 ${splitPercent}%)` }
                  : undefined
              }
            >
              <canvas
                ref={refs.outputCanvasRef}
                style={{ imageRendering: canvasImageRendering }}
                aria-label={`Quantized Reduction Layer Output - Pass ${passes.currentStep} of ${passes.totalPasses}${
                  isMirrored ? ' (Mirrored for Block Transfer)' : ''
                }`}
                className={`w-full h-full rounded-md shadow-sm ${
                  isMirrored ? '-scale-x-100' : ''
                } ${hasOutput ? 'block' : 'hidden'}`}
              />
            </div>

            {/* Diagnostic / Lasso / Contrast Overlay Canvas */}
            <canvas
              ref={refs.overlayCanvasRef}
              style={{ imageRendering: canvasImageRendering }}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 w-full h-full rounded-md ${
                isMirrored ? '-scale-x-100' : ''
              } ${viewMode !== 'source' && hasOutput ? 'block' : 'hidden'}`}
            />

            {/* Split Divider Handle */}
            {viewMode === 'split' && hasOutput && (
              <>
                <span className="absolute bottom-2 left-2 z-10 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono uppercase pointer-events-none">
                  {splitCompareBase === 'raw' ? 'Raw Labels' : 'Source'}
                </span>
                <span className="absolute bottom-2 right-2 z-10 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono uppercase pointer-events-none">
                  {splitCompareBase === 'raw' ? 'Smoothed' : 'Output'}
                </span>
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Split comparison divider"
                  aria-valuemin={5}
                  aria-valuemax={95}
                  aria-valuenow={Math.round(splitPercent)}
                  onPointerDown={handleDividerPointerDown}
                  onPointerMove={handleDividerPointerMove}
                  onPointerUp={handleDividerPointerUp}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      setSplitPercent((p) => Math.max(5, p - 5));
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      setSplitPercent((p) => Math.min(95, p + 5));
                    }
                  }}
                  style={{ left: `${splitPercent}%` }}
                  className="absolute inset-y-0 z-20 -ml-3 w-6 flex items-center justify-center cursor-ew-resize touch-none focus:outline-none group"
                >
                  <div className="w-0.5 h-full bg-white shadow-[0_0_4px_rgba(0,0,0,0.65)]" />
                  <div className="absolute w-6 h-6 rounded-full bg-white text-gray-800 border border-black/25 shadow-md flex items-center justify-center text-[10px] font-bold group-focus-visible:ring-2 group-focus-visible:ring-blue-500">
                    ⇔
                  </div>
                </div>
              </>
            )}

            {/* Loading placeholder */}
            {!hasOutput && viewMode === 'output' && (
              <div className="absolute inset-0 text-xs text-paper-muted dark:text-carbon-muted flex flex-col items-center justify-center text-center gap-2">
                <span
                  className="inline-block w-4 h-4 rounded-full border-2 border-paper-muted/30 dark:border-carbon-muted/30 border-t-paper-accent dark:border-t-carbon-accent animate-spin"
                  aria-hidden="true"
                />
                <span>Rendering preview…</span>
              </div>
            )}
          </div>
        </CanvasViewport>

        {/* Subtle bottom-left pass readout pill */}
        {hasOutput && (
          <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
            {viewMode === 'source'
              ? `${imageSize.width}×${imageSize.height}`
              : `Pass ${passes.currentStep} of ${passes.totalPasses}`}
          </div>
        )}
      </div>
    </section>
  );
};
