/**
 * DotMatrixHeader
 *
 * Single top chrome row matching Quantization Studio's header language:
 * short title, processing status, Reset Defaults, Full Screen toggle, and Export button.
 */
import type { FC, RefObject } from 'react';
import * as Toggle from '@radix-ui/react-toggle';
import { IconCollapse, IconExpand, IconExport, IconReset } from '../studios/shared/StudioIcons';

export interface DotMatrixHeaderProps {
  isProcessing: boolean;
  isDefaultParams: boolean;
  isFullscreen: boolean;
  isExportOpen: boolean;
  fullscreenButtonRef: RefObject<HTMLButtonElement>;
  onReset: () => void;
  onFullscreenChange: (pressed: boolean) => void;
  onOpenExport: () => void;
}

export const DotMatrixHeader: FC<DotMatrixHeaderProps> = ({
  isProcessing,
  isDefaultParams,
  isFullscreen,
  isExportOpen,
  fullscreenButtonRef,
  onReset,
  onFullscreenChange,
  onOpenExport,
}) => (
  <header className="flex items-center justify-between gap-2 px-3 py-2 border-b border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shrink-0 min-w-0">
    {/* Left: Short title & processing badge */}
    <div className="flex items-center gap-2 min-w-0">
      <h2 className="font-serif text-base @xl/studio:text-lg font-bold tracking-tight text-paper-text dark:text-carbon-text truncate m-0">
        <span className="@sm/studio:hidden">Dot Matrix</span>
        <span className="hidden @sm/studio:inline">RGB Dot Matrix Studio</span>
      </h2>
      {isProcessing && (
        <span
          role="status"
          aria-label="Generating dot matrix"
          className="hidden @lg/studio:inline-flex items-center gap-1.5 text-[11px] font-medium text-paper-accent dark:text-carbon-accent shrink-0"
        >
          <span
            className="w-2 h-2 rounded-full border border-current border-t-transparent animate-spin"
            aria-hidden="true"
          />
          <span>Rendering…</span>
        </span>
      )}
    </div>

    {/* Right: Reset + Full screen + Export */}
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={onReset}
        disabled={isDefaultParams}
        aria-label="Reset parameters to defaults"
        title="Reset parameters to defaults"
        className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
      >
        <IconReset className="w-3.5 h-3.5" />
        <span className="hidden @xl/studio:inline">Reset</span>
      </button>

      <Toggle.Root
        ref={fullscreenButtonRef}
        pressed={isFullscreen}
        onPressedChange={onFullscreenChange}
        aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
        title={isFullscreen ? 'Exit full screen (Esc)' : 'Enter full screen'}
        className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg data-[state=on]:border-paper-text dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg dark:data-[state=on]:border-carbon-text transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
      >
        {isFullscreen ? (
          <IconCollapse className="w-3.5 h-3.5" />
        ) : (
          <IconExpand className="w-3.5 h-3.5" />
        )}
        <span className="hidden @2xl/studio:inline">
          {isFullscreen ? 'Exit' : 'Full screen'}
        </span>
      </Toggle.Root>

      <button
        type="button"
        onClick={onOpenExport}
        aria-haspopup="dialog"
        aria-expanded={isExportOpen}
        className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
      >
        <IconExport className="w-3.5 h-3.5" />
        <span className="hidden @sm/studio:inline">Export</span>
      </button>
    </div>
  </header>
);
