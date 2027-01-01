/**
 * Shared Studio Canvas Stage Component
 *
 * Composes StudioViewHeader + CanvasViewport + Source/Output canvases +
 * SplitCompareOverlay + loading spinner + bottom status HUD slot.
 */
import {
  useEffect,
  useRef,
  type FC,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { CanvasViewport, type CanvasViewportProps } from './CanvasViewport';
import { createZeroCopyImageData } from '../../../lib/canvasUtils';
import type { ImageCoord } from '../../../lib/viewport';
import type { CanvasViewportHandle } from './types';
import { SplitCompareOverlay } from './SplitCompareStage';
import { StudioViewHeader, type BoilerplateCompareMode } from './StudioViewHeader';
import type { CachedStudioPreview } from './useStudioPreviewCache';

export interface StudioProgressivePreview {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  stage: string;
  percent: number;
}

export interface StudioCanvasStageProps {
  ariaLabel: string;
  isCompact: boolean;
  viewSlot?: ReactNode;
  compareMode: BoilerplateCompareMode;
  allowSplit?: boolean;
  isMirrored: boolean;
  /** Whether to mirror the displayed canvas visually with CSS (-scale-x-100). */
  applyVisualMirror?: boolean;
  isPixelatedZoom: boolean;
  pixelatedThreshold?: number;
  zoom: number;
  activeRailTool: string;
  imageWidth: number;
  imageHeight: number;
  hasOutput: boolean;
  /** Instant cached output preview from IndexedDB shown while `!hasOutput` and worker computes. */
  cachedPreview?: CachedStudioPreview | null;
  /** True while paused at 0% CPU after a browser tab discard, showing `cachedPreview`. */
  isLazySuspended?: boolean;
  /** Callback to immediately wake a lazy-suspended studio and start worker computation. */
  onWakeLazyPreview?: () => void;
  /** Optional live progressive preview frames streamed from a long-running worker. */
  progressivePreview?: StudioProgressivePreview | null;
  loadingLabel?: string;
  outputAriaLabel: string;
  splitRightLabel: string;
  splitPercent: number;
  sourceCanvasRef: RefObject<HTMLCanvasElement>;
  outputCanvasRef: RefObject<HTMLCanvasElement>;
  innerStageRef: RefObject<HTMLDivElement>;
  viewportApiRef: MutableRefObject<CanvasViewportHandle | null>;
  onCompareModeChange: (mode: BoilerplateCompareMode) => void;
  onMirroredChange: (mirrored: boolean) => void;
  onPixelatedZoomChange: (enabled: boolean) => void;
  onZoomChange: (zoom: number) => void;
  onSplitChange: (pct: number) => void;
  /** Optional bottom HUD overlay rendered inside the canvas viewport wrapper. */
  statusSlot?: ReactNode;
  /** Optional interactive pointer-tool routing (e.g. manual brush / smudge / wet tools). */
  isToolInteractive?: boolean;
  toolCursorClass?: string;
  brushCursor?: CanvasViewportProps['brushCursor'];
  onToolPointerDown?: (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => void;
  onToolPointerMove?: (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => void;
  onToolPointerUp?: (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => void;
  onToolPointerCancel?: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

export const StudioCanvasStage: FC<StudioCanvasStageProps> = ({
  ariaLabel,
  isCompact,
  viewSlot,
  compareMode,
  allowSplit = true,
  isMirrored,
  applyVisualMirror = true,
  isPixelatedZoom,
  pixelatedThreshold = 2.5,
  zoom,
  activeRailTool,
  imageWidth,
  imageHeight,
  hasOutput,
  cachedPreview = null,
  isLazySuspended = false,
  onWakeLazyPreview,
  progressivePreview = null,
  loadingLabel = 'Processing…',
  outputAriaLabel,
  splitRightLabel,
  splitPercent,
  sourceCanvasRef,
  outputCanvasRef,
  innerStageRef,
  viewportApiRef,
  onCompareModeChange,
  onMirroredChange,
  onPixelatedZoomChange,
  onZoomChange,
  onSplitChange,
  statusSlot,
  isToolInteractive = false,
  toolCursorClass,
  brushCursor,
  onToolPointerDown,
  onToolPointerMove,
  onToolPointerUp,
  onToolPointerCancel,
}) => {
  const progressiveCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputClipRef = useRef<HTMLDivElement>(null);
  const progressiveClipRef = useRef<HTMLDivElement>(null);
  const splitClipTargetsRef = useRef([outputClipRef, progressiveClipRef]);
  const showCachedPreview =
    !hasOutput && Boolean(cachedPreview) && compareMode !== 'source';
  // Keep cachedPreview steady on initial reload instead of overwriting it with early 5% progress frames
  const showProgressive =
    Boolean(progressivePreview) && !showCachedPreview && compareMode !== 'source';
  const viewportWidth = showCachedPreview && cachedPreview ? cachedPreview.width : imageWidth;
  const viewportHeight = showCachedPreview && cachedPreview ? cachedPreview.height : imageHeight;
  const canSplit = allowSplit && hasOutput;
  const isSourceVisible = compareMode === 'source' || (compareMode === 'split' && canSplit);
  const isOutputVisible = compareMode === 'output' || (compareMode === 'split' && canSplit);
  const isSplitActive = compareMode === 'split' && canSplit;
  const imageRendering =
    isPixelatedZoom && zoom >= pixelatedThreshold ? ('pixelated' as const) : ('auto' as const);
  const mirrorCls = applyVisualMirror && isMirrored ? '-scale-x-100' : '';

  useEffect(() => {
    if (!showProgressive || !progressivePreview) return;
    const canvas = progressiveCanvasRef.current;
    if (!canvas || progressivePreview.width <= 0 || progressivePreview.height <= 0) return;
    if (canvas.width !== progressivePreview.width) canvas.width = progressivePreview.width;
    if (canvas.height !== progressivePreview.height) canvas.height = progressivePreview.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(
      createZeroCopyImageData(
        progressivePreview.rgba,
        progressivePreview.width,
        progressivePreview.height
      ),
      0,
      0
    );
  }, [showProgressive, progressivePreview]);

  return (
    <section
      aria-label={ariaLabel}
      className={`relative flex flex-col flex-1 min-w-0 min-h-[200px] h-full bg-paper-border/20 dark:bg-carbon-border/25 overflow-hidden ${
        isCompact ? 'pb-[56px]' : ''
      }`}
    >
      <StudioViewHeader
        viewSlot={viewSlot}
        compareMode={compareMode}
        allowSplit={allowSplit}
        isMirrored={isMirrored}
        isPixelatedZoom={isPixelatedZoom}
        pixelatedThresholdLabel={`≥${Math.round(pixelatedThreshold * 100)}%`}
        zoom={zoom}
        onCompareModeChange={onCompareModeChange}
        onMirroredChange={onMirroredChange}
        onPixelatedZoomChange={onPixelatedZoomChange}
        onZoomIn={() => viewportApiRef.current?.zoomIn()}
        onZoomOut={() => viewportApiRef.current?.zoomOut()}
        onResetZoom={() => viewportApiRef.current?.resetZoom()}
      />

      <div className="relative flex-1 min-h-0 min-w-0 flex flex-col">
        <CanvasViewport
          imageWidth={viewportWidth}
          imageHeight={viewportHeight}
          isMirrored={applyVisualMirror ? isMirrored : false}
          isToolInteractive={isToolInteractive}
          isZoomToolActive={activeRailTool === 'zoom'}
          fitToStage
          hideHeader
          pixelatedZoom={isPixelatedZoom}
          pixelatedThreshold={pixelatedThreshold}
          apiRef={viewportApiRef}
          toolCursorClass={toolCursorClass}
          brushCursor={brushCursor}
          onToolPointerDown={onToolPointerDown}
          onToolPointerMove={onToolPointerMove}
          onToolPointerUp={onToolPointerUp}
          onToolPointerCancel={onToolPointerCancel}
          onZoomChange={onZoomChange}
        >
          <div ref={innerStageRef} className="relative w-full h-full flex items-center justify-center">
            <canvas
              ref={sourceCanvasRef}
              style={{ imageRendering }}
              aria-label="Source image"
              className={`w-full h-full rounded-md shadow-sm ${mirrorCls} ${
                isSourceVisible ? 'block' : 'hidden'
              }`}
            />
            <div
              ref={outputClipRef}
              className={
                isSplitActive
                  ? 'absolute inset-0 w-full h-full pointer-events-none'
                  : isOutputVisible && hasOutput
                  ? 'w-full h-full'
                  : 'hidden'
              }
              style={isSplitActive ? { clipPath: `inset(0 0 0 ${splitPercent}%)` } : undefined}
            >
              <canvas
                ref={outputCanvasRef}
                style={{ imageRendering }}
                aria-label={outputAriaLabel}
                className={`w-full h-full rounded-md shadow-sm ${mirrorCls} ${
                  hasOutput ? 'block' : 'hidden'
                }`}
              />
            </div>

            {showProgressive && (
              <div
                ref={progressiveClipRef}
                className="absolute inset-0 w-full h-full pointer-events-none"
                style={isSplitActive ? { clipPath: `inset(0 0 0 ${splitPercent}%)` } : undefined}
              >
                <canvas
                  ref={progressiveCanvasRef}
                  aria-label={`${outputAriaLabel} (live preview)`}
                  style={{ imageRendering: 'auto' }}
                  className={`w-full h-full rounded-md shadow-sm select-none ${mirrorCls}`}
                />
              </div>
            )}

            {showCachedPreview && cachedPreview && (
              <img
                src={cachedPreview.url}
                alt={outputAriaLabel}
                decoding="async"
                draggable={false}
                style={{ imageRendering }}
                className={`absolute inset-0 w-full h-full rounded-md shadow-sm select-none pointer-events-none ${mirrorCls}`}
              />
            )}

            {isSplitActive && (
              <SplitCompareOverlay
                containerRef={innerStageRef}
                clipTargetRefs={splitClipTargetsRef.current}
                splitPercent={splitPercent}
                leftLabel="Source"
                rightLabel={splitRightLabel}
                onSplitChange={onSplitChange}
              />
            )}

            {!hasOutput && !showCachedPreview && !showProgressive && compareMode !== 'source' && (
              <div className="absolute inset-0 text-xs text-paper-muted flex flex-col items-center justify-center gap-2">
                <span
                  className="inline-block w-4 h-4 rounded-full border-2 border-paper-muted/30 border-t-paper-accent animate-spin"
                  aria-hidden="true"
                />
                <span>{loadingLabel}</span>
              </div>
            )}
          </div>
        </CanvasViewport>

        {showProgressive && progressivePreview && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute top-2.5 right-2.5 z-20 flex flex-col gap-1 min-w-[176px] max-w-[248px] px-2.5 py-1.5 rounded-lg bg-paper-bg/92 dark:bg-carbon-bg/92 border border-paper-border/80 dark:border-carbon-border/80 backdrop-blur-xs shadow-sm text-[10px] font-mono text-paper-text dark:text-carbon-text"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 truncate">
                <span
                  className="inline-block w-2.5 h-2.5 rounded-full border-2 border-paper-muted/30 dark:border-carbon-muted/30 border-t-paper-accent dark:border-t-carbon-accent animate-spin shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate">{progressivePreview.stage}</span>
              </span>
              <span className="shrink-0 text-paper-muted dark:text-carbon-muted">
                {Math.round(progressivePreview.percent)}%
              </span>
            </div>
            <div className="w-full h-1 rounded-full bg-paper-border/50 dark:bg-carbon-border/50 overflow-hidden">
              <div
                className="h-full rounded-full bg-paper-accent dark:bg-carbon-accent transition-[width] duration-150 ease-out"
                style={{ width: `${Math.max(4, Math.min(100, progressivePreview.percent))}%` }}
              />
            </div>
          </div>
        )}

        {showCachedPreview && isLazySuspended && (
          <div
            role="status"
            aria-live="polite"
            className="absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-paper-bg/92 dark:bg-carbon-bg/92 border border-paper-border/80 dark:border-carbon-border/80 backdrop-blur-xs shadow-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted"
          >
            <span>Restored preview · Idle</span>
            {onWakeLazyPreview && (
              <button
                type="button"
                onClick={onWakeLazyPreview}
                className="px-1.5 py-0.5 rounded-full bg-paper-accent/15 dark:bg-carbon-accent/20 text-paper-accent dark:text-carbon-accent hover:bg-paper-accent/25 dark:hover:bg-carbon-accent/30 font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
              >
                Recalculate
              </button>
            )}
          </div>
        )}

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
            <span>
              {progressivePreview
                ? `Cached preview · ${Math.round(progressivePreview.percent)}%`
                : `Cached preview · ${loadingLabel}`}
            </span>
          </div>
        )}

        {statusSlot}
      </div>
    </section>
  );
};
