import type { FC, MouseEvent, RefObject } from 'react';

export interface CanvasViewTabProps {
  id: string;
  labelledBy: string;
  isActive: boolean;
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  outputCanvasRef: RefObject<HTMLCanvasElement>;
  isEyedropperActive: boolean;
  isMirrored: boolean;
  currentStep: number;
  totalPasses: number;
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
  isEyedropperActive,
  isMirrored,
  currentStep,
  totalPasses,
  isProcessing,
  hasOutput,
  saveFeedback,
  onSourceClick,
  onOutputClick,
  onSaveImage,
}) => {
  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={!isActive}
      className={isActive ? 'grid grid-cols-1 md:grid-cols-2 gap-6 items-start min-w-0' : 'hidden'}
    >
      {/* Source Image Canvas */}
      <div className="flex flex-col items-center min-w-0 w-full">
        <div className="flex items-center justify-between w-full min-h-[38px] mb-2">
          <span className="text-xs font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
            Continuous Tone Input
          </span>
          {isEyedropperActive ? (
            <span className="text-xs text-red-500 font-semibold animate-pulse">
              Click image to sample
            </span>
          ) : (
            <span className="text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
              Original Input
            </span>
          )}
        </div>
        <div
          onClick={onSourceClick}
          className={`w-full max-w-full overflow-hidden rounded-xl border border-paper-border dark:border-carbon-border bg-black/5 flex items-center justify-center p-2 min-w-0 transition-all ${
            isEyedropperActive ? 'cursor-crosshair ring-2 ring-red-500 shadow-md' : ''
          }`}
        >
          <canvas
            ref={originalCanvasRef}
            className={`max-w-full w-full h-auto rounded-lg shadow-sm transition-transform duration-300 block ${
              isMirrored ? '-scale-x-100' : ''
            }`}
          />
        </div>
      </div>

      {/* Quantized & Cumulative Reduction Output Canvas */}
      <div className="flex flex-col items-center min-w-0 w-full">
        <div className="flex items-center justify-between w-full min-h-[38px] mb-2 flex-wrap gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted truncate">
              Reduction Layer Output (Pass 1–{currentStep})
            </span>
            {isProcessing && (
              <span className="text-xs text-blue-500 animate-pulse font-medium shrink-0">Calculating...</span>
            )}
          </div>

          {/* The Singular Save Image Button */}
          <button
            type="button"
            onClick={onSaveImage}
            disabled={!hasOutput || isProcessing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg shadow-sm transition-all bg-blue-600 hover:bg-blue-700 active:scale-95 text-white disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
            title="Save quantized reduction image to your device"
          >
            {saveFeedback ? (
              <>
                <span className="font-bold">✓</span>
                <span>Saved!</span>
              </>
            ) : (
              <span>Save Image</span>
            )}
          </button>
        </div>

        <div
          onClick={onOutputClick}
          className={`w-full max-w-full overflow-hidden rounded-xl border border-paper-border dark:border-carbon-border bg-black/5 flex flex-col items-center justify-center p-2 min-w-0 relative group transition-all ${
            isEyedropperActive ? 'cursor-crosshair ring-2 ring-red-500 shadow-md' : ''
          }`}
        >
          {/* Rendered directly on canvas for instant scrubbing & CSS mirroring; PNG Blob encoded only on Save */}
          <canvas
            ref={outputCanvasRef}
            aria-label={`Quantized Reduction Layer Output - Pass ${currentStep} of ${totalPasses}${
              isMirrored ? ' (Mirrored for Block Transfer)' : ''
            }`}
            className={`max-w-full w-full h-auto rounded-lg shadow-sm transition-transform duration-300 ${
              isMirrored ? '-scale-x-100' : ''
            } ${hasOutput ? 'block' : 'hidden'}`}
          />

          {!hasOutput && (
            <div className="py-20 text-xs text-paper-muted dark:text-carbon-muted flex flex-col items-center gap-2">
              <span className="inline-block w-4 h-4 rounded-full border-2 border-paper-muted/30 dark:border-carbon-muted/30 border-t-blue-600 dark:border-t-blue-400 animate-spin" aria-hidden="true" />
              <span>Rendering preview...</span>
            </div>
          )}
        </div>

        {/* Clean helper caption without duplicate buttons */}
        <div className="w-full mt-2 text-xs">
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted text-center sm:text-left">
            Right-click on desktop to copy/save, or click Save Image to export PNG.
          </p>
        </div>
      </div>
    </div>
  );
};
