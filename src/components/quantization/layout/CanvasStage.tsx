/**
 * CanvasStage
 *
 * Always-visible center stage wrapping the floating ViewHeader, interactive
 * fit-to-stage CanvasViewport, stacked canvases (source, raw, output, overlay),
 * split comparison wipe, and floating eyedropper / paint-options overlays.
 */
import { useRef, useState, type FC, type PointerEvent as ReactPointerEvent } from 'react';
import * as Slider from '@radix-ui/react-slider';
import {
  keyBlockLineWidthMm,
  MAX_KEY_BLOCK_LINE_WIDTH_PX,
  MIN_KEY_BLOCK_LINE_WIDTH_PX,
} from '../../../lib/keyBlock';
import type { ImageCoord } from '../../../lib/viewport';
import { useStudio } from '../state/useStudio';
import { CanvasViewport, PIXELATED_ZOOM_THRESHOLD } from '../../studios/shared/CanvasViewport';
import { IconCheck, IconExport } from '../../studios/shared/StudioIcons';
import { ViewHeader } from './ViewHeader';
import { ToolOptionsBar } from './ToolOptionsBar';

export interface CanvasStageProps {
  isCompact?: boolean;
}

export const CanvasStage: FC<CanvasStageProps> = ({ isCompact = false }) => {
  const { refs, snapshot, passes, view, ui, worker, paint, io } = useStudio();
  const { isMirrored } = snapshot;
  const { hasOutput, isProcessing, imageSize } = worker;
  const viewMode = view.canvasViewMode;
  const splitCompareBase = view.splitCompareBase;
  const cachedPreview = view.cachedPreview;
  const isLazySuspended = view.isLazySuspended;
  const showCachedPreview =
    !hasOutput && Boolean(cachedPreview) && (viewMode === 'output' || viewMode === 'split');
  const viewportWidth = showCachedPreview && cachedPreview ? cachedPreview.width : imageSize.width;
  const viewportHeight =
    showCachedPreview && cachedPreview ? cachedPreview.height : imageSize.height;
  const physicalWidthMm = Math.round(ui.printWidthIn * 254) / 10;
  const keyBlockStrokeMm = keyBlockLineWidthMm(
    view.keyBlockLineWidth,
    imageSize.width,
    physicalWidthMm
  );

  const [splitPercent, setSplitPercent] = useState<number>(50);
  const innerStageRef = useRef<HTMLDivElement>(null);
  const outputClipRef = useRef<HTMLDivElement>(null);
  const splitHandleRef = useRef<HTMLDivElement>(null);
  const isDraggingSplitRef = useRef<boolean>(false);
  const liveSplitPercentRef = useRef<number>(50);
  const splitDragRectRef = useRef<DOMRect | null>(null);
  if (!isDraggingSplitRef.current) {
    liveSplitPercentRef.current = splitPercent;
  }

  const canvasImageRendering =
    view.viewportZoom >= PIXELATED_ZOOM_THRESHOLD ? ('pixelated' as const) : ('auto' as const);

  const updateSplitFromClientX = (clientX: number) => {
    const rect = splitDragRectRef.current ?? innerStageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = Math.max(5, Math.min(95, ((clientX - rect.left) / rect.width) * 100));
    liveSplitPercentRef.current = pct;
    if (outputClipRef.current) {
      outputClipRef.current.style.clipPath = `inset(0 0 0 ${pct}%)`;
    }
    if (splitHandleRef.current) {
      splitHandleRef.current.style.left = `${pct}%`;
      splitHandleRef.current.setAttribute('aria-valuenow', String(Math.round(pct)));
    }
  };

  const handleDividerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (view.isEyedropperActive) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingSplitRef.current = true;
    splitDragRectRef.current = innerStageRef.current?.getBoundingClientRect() ?? null;
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplitRef.current) return;
    e.stopPropagation();
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplitRef.current) return;
    e.stopPropagation();
    isDraggingSplitRef.current = false;
    splitDragRectRef.current = null;
    setSplitPercent(liveSplitPercentRef.current);
  };

  const isPaintToolActive = paint.paintTool !== 'none';
  const isPaintView = viewMode === 'output' || viewMode === 'split';
  const isToolInteractive =
    (view.isEyedropperActive && viewMode !== 'key-block') ||
    (isPaintToolActive && isPaintView && hasOutput);

  const handleToolPointerDown = (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => {
    if (view.isEyedropperActive) {
      if (!coord.inBounds || viewMode === 'key-block') return;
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
      view.handleEyedropperSample(coord, clickPct < liveSplitPercentRef.current ? 'source' : 'output');
      return;
    }

    if (isPaintToolActive && isPaintView) {
      paint.handlePaintPointerDown(coord, e);
    }
  };

  const isBrushCursorTool =
    isPaintView &&
    (paint.paintTool === 'brush' ||
      paint.paintTool === 'restore' ||
      (paint.paintTool === 'carve' && paint.carveMode === 'brush'));

  const toolCursorClass =
    view.isEyedropperActive && viewMode !== 'key-block'
      ? 'cursor-crosshair ring-2 ring-inset ring-paper-accent dark:ring-carbon-accent'
      : isBrushCursorTool
      ? 'cursor-none'
      : isPaintToolActive && isPaintView
      ? 'cursor-crosshair'
      : undefined;

  return (
    <section
      aria-label="Artwork canvas"
      className={`relative flex flex-col flex-1 min-w-0 min-h-[200px] h-full bg-paper-border/20 dark:bg-carbon-border/25 overflow-hidden ${
        isCompact ? 'pb-[56px]' : ''
      }`}
    >
      {/* Floating View Header Bar */}
      <ViewHeader />

      {/* Contextual Key Block Thickness & Quick Export Bar */}
      {viewMode === 'key-block' && (
        <div
          role="toolbar"
          aria-label="Key block controls"
          className="px-2.5 pb-1 flex items-center justify-center shrink-0 min-w-0"
        >
          <div className="max-w-full flex flex-wrap items-center gap-2.5 px-3 py-1.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg/92 dark:bg-carbon-bg/92 backdrop-blur-sm shadow-xs text-[11px]">
            <span className="font-semibold text-paper-text dark:text-carbon-text shrink-0">
              Line Width
            </span>
            <Slider.Root
              value={[view.keyBlockLineWidth]}
              min={MIN_KEY_BLOCK_LINE_WIDTH_PX}
              max={MAX_KEY_BLOCK_LINE_WIDTH_PX}
              step={0.5}
              onValueChange={([next]) => {
                if (typeof next === 'number') view.setKeyBlockLineWidth(next);
              }}
              className="relative flex items-center select-none touch-none w-28 h-5 cursor-pointer"
            >
              <Slider.Track className="relative grow h-1.5 rounded-full bg-paper-border dark:bg-carbon-border overflow-hidden">
                <Slider.Range className="absolute h-full rounded-full bg-paper-accent dark:bg-carbon-accent" />
              </Slider.Track>
              <Slider.Thumb
                aria-label="Key block line thickness in pixels"
                className="block w-3.5 h-3.5 rounded-full bg-paper-bg dark:bg-carbon-bg border-2 border-paper-accent dark:border-carbon-accent shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent pointer-coarse:w-5 pointer-coarse:h-5"
              />
            </Slider.Root>
            <span className="font-mono text-[10px] text-paper-muted dark:text-carbon-muted shrink-0">
              {view.keyBlockLineWidth}px
              {keyBlockStrokeMm > 0 ? ` · ${keyBlockStrokeMm.toFixed(2)}mm` : ''}
            </span>
            <span
              role="separator"
              aria-orientation="vertical"
              className="w-px h-4 border-l border-paper-border dark:border-carbon-border shrink-0"
            />
            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!hasOutput || isProcessing}
                onClick={() => void io.handleDownloadKeyBlockPng()}
                className="min-h-[26px] inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                {io.keyBlockPngFeedback ? (
                  <IconCheck className="w-3 h-3" />
                ) : (
                  <IconExport className="w-3 h-3" />
                )}
                <span>PNG</span>
              </button>
              <button
                type="button"
                disabled={!hasOutput || isProcessing}
                onClick={() => io.handleDownloadKeyBlockSvg(physicalWidthMm)}
                className="min-h-[26px] inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 cursor-pointer"
              >
                <IconExport className="w-3 h-3" />
                <span>SVG</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Contextual Paint Tool Options Bar (Pro mode only) */}
      {viewMode !== 'key-block' && <ToolOptionsBar isCompact={isCompact} />}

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
          imageWidth={viewportWidth}
          imageHeight={viewportHeight}
          isMirrored={isMirrored}
          isToolInteractive={isToolInteractive}
          isZoomToolActive={view.isZoomToolActive}
          fitToStage
          hideHeader
          apiRef={refs.viewportApiRef}
          toolCursorClass={toolCursorClass}
          brushCursor={
            isPaintView && !view.isEyedropperActive && !view.isZoomToolActive
              ? {
                  diameterPx: paint.brushSize,
                  colorHex:
                    paint.paintTool === 'restore' || paint.paintTool === 'carve'
                      ? '#ffffff'
                      : paint.activeInkColor,
                  visible: isBrushCursorTool,
                }
              : undefined
          }
          onToolPointerDown={handleToolPointerDown}
          onToolPointerMove={
            isPaintToolActive && !view.isEyedropperActive && isPaintView
              ? paint.handlePaintPointerMove
              : undefined
          }
          onToolPointerUp={
            isPaintToolActive && !view.isEyedropperActive && isPaintView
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
              ref={outputClipRef}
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

            {/* Key Block Canvas (all smoothed color-change boundaries uniformly black) */}
            <canvas
              ref={refs.keyBlockCanvasRef}
              style={{ imageRendering: canvasImageRendering }}
              aria-label={`Key Block Color Boundaries (${view.keyBlockLineWidth}px${
                isMirrored ? ', Mirrored for Block Transfer' : ''
              })`}
              className={`w-full h-full rounded-md shadow-sm ${
                isMirrored ? '-scale-x-100' : ''
              } ${viewMode === 'key-block' && hasOutput ? 'block' : 'hidden'}`}
            />

            {/* Diagnostic / Lasso / Contrast Overlay Canvas */}
            <canvas
              ref={refs.overlayCanvasRef}
              style={{ imageRendering: canvasImageRendering }}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 w-full h-full rounded-md ${
                isMirrored ? '-scale-x-100' : ''
              } ${isPaintView && hasOutput ? 'block' : 'hidden'}`}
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
                  ref={splitHandleRef}
                  role="slider"
                  tabIndex={0}
                  aria-label="Split comparison divider"
                  aria-valuemin={5}
                  aria-valuemax={95}
                  aria-valuenow={Math.round(splitPercent)}
                  onPointerDown={handleDividerPointerDown}
                  onPointerMove={handleDividerPointerMove}
                  onPointerUp={handleDividerPointerUp}
                  onPointerCancel={handleDividerPointerUp}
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

            {/* Instant Cached Preview (shown before first live worker render completes) */}
            {showCachedPreview && cachedPreview && (
              <img
                src={cachedPreview.url}
                alt={`Quantized Reduction Layer Output - Pass ${passes.currentStep} of ${passes.totalPasses}${
                  isMirrored ? ' (Mirrored for Block Transfer)' : ''
                }`}
                decoding="async"
                draggable={false}
                style={{ imageRendering: canvasImageRendering }}
                className={`absolute inset-0 w-full h-full rounded-md shadow-sm select-none pointer-events-none ${
                  isMirrored ? '-scale-x-100' : ''
                }`}
              />
            )}

            {/* Loading placeholder */}
            {!hasOutput && !showCachedPreview && (viewMode === 'output' || viewMode === 'key-block') && (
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

        {/* Restored lazy preview pill (0% CPU until user interacts or clicks Recalculate) */}
        {showCachedPreview && isLazySuspended && (
          <div
            role="status"
            aria-live="polite"
            className="absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-paper-bg/92 dark:bg-carbon-bg/92 border border-paper-border/80 dark:border-carbon-border/80 backdrop-blur-xs shadow-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted"
          >
            <span>Restored preview · Idle</span>
            <button
              type="button"
              onClick={view.wakeLazyPreview}
              className="px-1.5 py-0.5 rounded-full bg-paper-accent/15 dark:bg-carbon-accent/20 text-paper-accent dark:text-carbon-accent hover:bg-paper-accent/25 dark:hover:bg-carbon-accent/30 font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              Recalculate
            </button>
          </div>
        )}

        {/* Subtle non-blocking refresh pill while showing instant cached preview */}
        {showCachedPreview && !isLazySuspended && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-paper-bg/90 dark:bg-carbon-bg/90 border border-paper-border/80 dark:border-carbon-border/80 backdrop-blur-xs shadow-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted"
          >
            <span
              className="inline-block w-3 h-3 rounded-full border-2 border-paper-muted/30 dark:border-carbon-muted/30 border-t-paper-accent dark:border-t-carbon-accent animate-spin shrink-0"
              aria-hidden="true"
            />
            <span>Cached preview · Refreshing…</span>
          </div>
        )}

        {/* Subtle bottom-left pass readout pill */}
        {hasOutput && (
          <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 max-w-[calc(100%-1.25rem)] truncate px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
            {viewMode === 'source'
              ? `${imageSize.width}×${imageSize.height}`
              : viewMode === 'key-block'
              ? `Key Block · ${view.keyBlockLineWidth}px${isMirrored ? ' · Mirrored' : ''}`
              : `Pass ${passes.currentStep} of ${passes.totalPasses}`}
          </div>
        )}
      </div>
    </section>
  );
};
