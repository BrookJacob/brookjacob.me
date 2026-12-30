/**
 * Shared Studio Canvas Stage Component
 *
 * Composes StudioViewHeader + CanvasViewport + Source/Output canvases +
 * SplitCompareOverlay + loading spinner + bottom status HUD slot.
 */
import type { FC, MutableRefObject, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { CanvasViewport, type CanvasViewportProps } from './CanvasViewport';
import type { ImageCoord } from '../../../lib/viewport';
import type { CanvasViewportHandle } from './types';
import { SplitCompareOverlay } from './SplitCompareStage';
import { StudioViewHeader, type BoilerplateCompareMode } from './StudioViewHeader';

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
  const canSplit = allowSplit && hasOutput;
  const isSourceVisible = compareMode === 'source' || (compareMode === 'split' && canSplit);
  const isOutputVisible = compareMode === 'output' || (compareMode === 'split' && canSplit);
  const isSplitActive = compareMode === 'split' && canSplit;
  const imageRendering =
    isPixelatedZoom && zoom >= pixelatedThreshold ? ('pixelated' as const) : ('auto' as const);
  const mirrorCls = applyVisualMirror && isMirrored ? '-scale-x-100' : '';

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
          imageWidth={imageWidth}
          imageHeight={imageHeight}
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

            {isSplitActive && (
              <SplitCompareOverlay
                containerRef={innerStageRef}
                splitPercent={splitPercent}
                leftLabel="Source"
                rightLabel={splitRightLabel}
                onSplitChange={onSplitChange}
              />
            )}

            {!hasOutput && compareMode !== 'source' && (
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

        {statusSlot}
      </div>
    </section>
  );
};
