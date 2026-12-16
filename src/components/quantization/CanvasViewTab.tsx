import { useState, useRef, type FC, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import type { ColorSwatch } from '../../lib/colorMath';
import type { OverprintPlan } from '../../lib/overprint';
import { PassScrubber } from './PassScrubber';

export type CanvasViewMode = 'source' | 'output' | 'split';
export type SplitCompareBase = 'source' | 'raw';

export interface CanvasViewTabProps {
  id: string;
  labelledBy: string;
  isActive: boolean;
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  outputCanvasRef: RefObject<HTMLCanvasElement>;
  rawOutputCanvasRef: RefObject<HTMLCanvasElement>;
  splitCompareBase: SplitCompareBase;
  onSplitCompareBaseChange: (base: SplitCompareBase) => void;
  onViewModeChange?: (mode: CanvasViewMode) => void;
  swatches: ColorSwatch[];
  overprintPlan: OverprintPlan | null;
  isEyedropperActive: boolean;
  onCancelEyedropper: () => void;
  isMirrored: boolean;
  currentStep: number;
  totalPasses: number;
  onStepChange: (step: number) => void;
  isProcessing: boolean;
  hasOutput: boolean;
  saveFeedback: boolean;
  onSourceClick: (e: MouseEvent<HTMLElement>) => void;
  onOutputClick: (e: MouseEvent<HTMLElement>) => void;
  onSaveImage: () => void;
}

export const CanvasViewTab: FC<CanvasViewTabProps> = ({
  id,
  labelledBy,
  isActive,
  originalCanvasRef,
  outputCanvasRef,
  rawOutputCanvasRef,
  splitCompareBase,
  onSplitCompareBaseChange,
  onViewModeChange,
  swatches,
  overprintPlan,
  isEyedropperActive,
  onCancelEyedropper,
  isMirrored,
  currentStep,
  totalPasses,
  onStepChange,
  isProcessing,
  hasOutput,
  saveFeedback,
  onSourceClick,
  onOutputClick,
  onSaveImage,
}) => {
  const [viewMode, setViewMode] = useState<CanvasViewMode>('output');
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState<boolean>(false);
  const stageRef = useRef<HTMLDivElement>(null);

  const updateSplitFromClientX = (clientX: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.max(5, Math.min(95, pct)));
  };

  const handleDividerPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (isEyedropperActive) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingSplit(true);
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    e.stopPropagation();
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    e.stopPropagation();
    setIsDraggingSplit(false);
  };

  const handleStageClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!isEyedropperActive) return;

    if (viewMode === 'source') {
      onSourceClick(e);
      return;
    }

    if (viewMode === 'output') {
      onOutputClick(e);
      return;
    }

    // Split mode: left of divider samples Source, right samples Output
    const stage = stageRef.current;
    if (!stage) {
      onOutputClick(e);
      return;
    }
    const rect = stage.getBoundingClientRect();
    const clickPct = ((e.clientX - rect.left) / rect.width) * 100;
    if (clickPct < splitPercent) {
      onSourceClick(e);
    } else {
      onOutputClick(e);
    }
  };

  const handleViewMode = (mode: CanvasViewMode) => {
    setViewMode(mode);
    onViewModeChange?.(mode);
  };

  const modes: { id: CanvasViewMode; label: string }[] = [
    { id: 'source', label: 'Source' },
    { id: 'output', label: 'Output' },
    { id: 'split', label: 'Split' },
  ];

  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={!isActive}
      className={isActive ? 'min-w-0' : 'hidden'}
    >
      {/* Mobile sticky canvas region so users see live updates while adjusting panel sliders below */}
      <div className="sticky top-0 z-20 md:static bg-paper-bg dark:bg-carbon-bg pb-2 md:pb-0">
        {/* Canvas Header: Segmented View Control + Status + Quick-Save Icon */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div
              role="group"
              aria-label="Canvas View Mode"
              className="inline-flex rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/15 dark:bg-carbon-border/15 p-0.5 text-xs"
            >
              {modes.map((m) => {
                const active = viewMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleViewMode(m.id)}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer ${
                      active
                        ? 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xs'
                        : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            {viewMode === 'split' && (
              <div
                role="group"
                aria-label="Split Wipe Comparison Source"
                className="inline-flex rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/15 dark:bg-carbon-border/15 p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={splitCompareBase === 'source'}
                  onClick={() => onSplitCompareBaseChange('source')}
                  className={`px-2 py-0.5 rounded-md font-semibold transition-all cursor-pointer ${
                    splitCompareBase === 'source'
                      ? 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xs'
                      : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                  }`}
                >
                  Source
                </button>
                <button
                  type="button"
                  aria-pressed={splitCompareBase === 'raw'}
                  onClick={() => onSplitCompareBaseChange('raw')}
                  className={`px-2 py-0.5 rounded-md font-semibold transition-all cursor-pointer ${
                    splitCompareBase === 'raw'
                      ? 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xs'
                      : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                  }`}
                >
                  Raw Labels
                </button>
              </div>
            )}

            {isProcessing && (
              <span className="text-xs text-blue-600 dark:text-blue-400 animate-pulse font-medium shrink-0">
                Calculating…
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-mono text-paper-muted dark:text-carbon-muted hidden sm:inline">
              {viewMode === 'source'
                ? 'Original Input'
                : viewMode === 'split'
                ? `Source / Pass 1–${currentStep}`
                : `Pass 1–${currentStep} of ${totalPasses}`}
            </span>

            {/* Quick-Save Icon Button */}
            <button
              type="button"
              onClick={onSaveImage}
              disabled={!hasOutput || isProcessing}
              aria-label={saveFeedback ? 'Image saved' : 'Quick-save current pass PNG'}
              title={saveFeedback ? 'Saved PNG!' : 'Quick-save current pass PNG'}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/20 dark:hover:bg-carbon-border/20 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer shrink-0"
            >
              {saveFeedback ? (
                <>
                  <span className="text-green-600 dark:text-green-400 font-bold" aria-hidden="true">
                    ✓
                  </span>
                  <span className="text-[11px]">Saved</span>
                </>
              ) : (
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              )}
            </button>
          </div>
        </div>

        {/* Single Canvas Stage (both canvases stay mounted so worker always has source ImageData) */}
        <div
          ref={stageRef}
          onClick={handleStageClick}
          className={`relative w-full max-w-full overflow-hidden rounded-xl border border-paper-border dark:border-carbon-border bg-black/5 flex items-center justify-center p-2 min-w-0 transition-all select-none ${
            isEyedropperActive ? 'cursor-crosshair ring-2 ring-red-500 shadow-md' : ''
          }`}
        >
          {/* Eyedropper Overlay Hint */}
          {isEyedropperActive && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 inset-x-3 z-30 px-3 py-2 rounded-lg bg-red-600/95 text-white text-xs font-medium shadow-md flex items-center justify-between gap-2"
            >
              <span>Click or tap the image to pin that target color into your palette.</span>
              <button
                type="button"
                onClick={onCancelEyedropper}
                className="px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-[11px] font-semibold shrink-0 cursor-pointer"
              >
                Cancel (Esc)
              </button>
            </div>
          )}

          {/* Inner aspect-matched wrapper */}
          <div className="relative w-full max-w-full flex items-center justify-center">
            {/* Source Canvas: visible in 'source' and as base layer in 'split' (when comparing Source) */}
            <canvas
              ref={originalCanvasRef}
              className={`max-w-full w-full h-auto rounded-lg shadow-sm transition-transform duration-300 ${
                isMirrored ? '-scale-x-100' : ''
              } ${
                viewMode === 'source' || (viewMode === 'split' && splitCompareBase === 'source')
                  ? 'block'
                  : 'hidden'
              }`}
            />

            {/* Raw Unsmoothed Labels Canvas: visible as base layer in 'split' when comparing Raw <-> Smoothed */}
            <canvas
              ref={rawOutputCanvasRef}
              aria-label="Raw unsmoothed quantized labels"
              className={`max-w-full w-full h-auto rounded-lg shadow-sm transition-transform duration-300 ${
                isMirrored ? '-scale-x-100' : ''
              } ${viewMode === 'split' && splitCompareBase === 'raw' ? 'block' : 'hidden'}`}
            />

            {/* Output Canvas: visible in 'output', or clipped overlay in 'split' */}
            <div
              className={
                viewMode === 'split'
                  ? 'absolute inset-0 w-full h-full pointer-events-none'
                  : viewMode === 'output' && hasOutput
                  ? 'w-full'
                  : 'hidden'
              }
              style={
                viewMode === 'split'
                  ? { clipPath: `inset(0 0 0 ${splitPercent}%)` }
                  : undefined
              }
            >
              <canvas
                ref={outputCanvasRef}
                aria-label={`Quantized Reduction Layer Output - Pass ${currentStep} of ${totalPasses}${
                  isMirrored ? ' (Mirrored for Block Transfer)' : ''
                }`}
                className={`max-w-full w-full h-auto rounded-lg shadow-sm transition-transform duration-300 ${
                  isMirrored ? '-scale-x-100' : ''
                } ${hasOutput ? 'block' : 'hidden'}`}
              />
            </div>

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

            {/* Loading placeholder when output isn't ready yet in Output mode */}
            {!hasOutput && viewMode === 'output' && (
              <div className="w-full py-20 text-xs text-paper-muted dark:text-carbon-muted flex flex-col items-center justify-center text-center gap-2">
                <span
                  className="inline-block w-4 h-4 rounded-full border-2 border-paper-muted/30 dark:border-carbon-muted/30 border-t-blue-600 dark:border-t-blue-400 animate-spin"
                  aria-hidden="true"
                />
                <span>Rendering preview…</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Pass Scrubber — always visible directly under the canvas */}
      <PassScrubber
        swatches={swatches}
        overprintPlan={overprintPlan}
        currentStep={currentStep}
        totalPasses={totalPasses}
        onStepChange={onStepChange}
      />
    </div>
  );
};
