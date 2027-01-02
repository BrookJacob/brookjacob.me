/**
 * Reusable boilerplate studio header bar.
 * Supports opt-in Simple | Pro toggle, Undo/Redo, Reset, Shortcuts (?), Full Screen, and Export.
 */
import type { FC, ReactNode, RefObject } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as Toggle from '@radix-ui/react-toggle';
import { IconCollapse, IconExpand, IconExport, IconRedo, IconReset, IconUndo } from './StudioIcons';

export type BoilerplateStudioMode = 'simple' | 'pro';

export interface StudioHeaderProps {
  title: string;
  shortTitle?: string;
  isProcessing?: boolean;
  processingLabel?: string;
  /** Opt-in Simple | Pro toggle: pass both value and setter to display. */
  studioMode?: BoilerplateStudioMode;
  onStudioModeChange?: (mode: BoilerplateStudioMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  isDefaultState?: boolean;
  isFullscreen: boolean;
  isExportOpen: boolean;
  fullscreenButtonRef: RefObject<HTMLButtonElement>;
  onUndo: () => void;
  onRedo: () => void;
  onReset?: () => void;
  onOpenShortcuts?: () => void;
  onFullscreenChange: (pressed: boolean) => void;
  onOpenExport: () => void;
  /** Standardized Recipes dropdown slot rendered beside Simple | Pro. */
  recipesSlot?: ReactNode;
  /** Optional studio-specific compact action buttons rendered before Full screen. */
  extraActions?: ReactNode;
}

export const StudioHeader: FC<StudioHeaderProps> = ({
  title,
  shortTitle,
  isProcessing = false,
  processingLabel = 'Rendering…',
  studioMode,
  onStudioModeChange,
  canUndo,
  canRedo,
  isDefaultState = false,
  isFullscreen,
  isExportOpen,
  fullscreenButtonRef,
  onUndo,
  onRedo,
  onReset,
  onOpenShortcuts,
  onFullscreenChange,
  onOpenExport,
  recipesSlot,
  extraActions,
}) => (
  <header className="flex items-center justify-between gap-2 px-3 py-2 border-b border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shrink-0 min-w-0">
    <div className="flex items-center gap-2 min-w-0">
      <h2 className="font-serif text-base @xl/studio:text-lg font-bold tracking-tight text-paper-text dark:text-carbon-text truncate m-0">
        {shortTitle ? (
          <>
            <span className="@sm/studio:hidden">{shortTitle}</span>
            <span className="hidden @sm/studio:inline">{title}</span>
          </>
        ) : (
          title
        )}
      </h2>
      {isProcessing && (
        <span
          role="status"
          aria-label={processingLabel}
          className="hidden @lg/studio:inline-flex items-center gap-1.5 text-[11px] font-medium text-paper-accent dark:text-carbon-accent shrink-0"
        >
          <span
            className="w-2 h-2 rounded-full border border-current border-t-transparent animate-spin"
            aria-hidden="true"
          />
          <span>{processingLabel}</span>
        </span>
      )}
    </div>

    <div className="flex items-center gap-1.5 shrink-0">
      {/* Standardized Recipes dropdown (Pro mode / header access) */}
      {recipesSlot}

      {/* Opt-in Simple | Pro toggle */}
      {studioMode && onStudioModeChange && (
        <ToggleGroup.Root
          type="single"
          value={studioMode}
          onValueChange={(next) => {
            if (next === 'simple' || next === 'pro') {
              onStudioModeChange(next);
            }
          }}
          aria-label="Studio complexity mode"
          className="inline-flex items-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 text-[11px]"
        >
          <ToggleGroup.Item
            value="simple"
            className="min-h-[28px] px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs"
          >
            Simple
          </ToggleGroup.Item>
          <ToggleGroup.Item
            value="pro"
            className="min-h-[28px] px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs"
          >
            Pro
          </ToggleGroup.Item>
        </ToggleGroup.Root>
      )}

      {/* Undo / Redo */}
      <div
        role="group"
        aria-label="History"
        className="inline-flex items-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden shrink-0"
      >
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo (Ctrl+Z)"
          title="Undo (Ctrl+Z)"
          className="min-w-[32px] min-h-[32px] flex items-center justify-center text-paper-text dark:text-carbon-text hover:bg-paper-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <IconUndo className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-4 bg-paper-border/70 dark:bg-carbon-border/70" aria-hidden="true" />
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo (Ctrl+Y)"
          title="Redo (Ctrl+Y)"
          className="min-w-[32px] min-h-[32px] flex items-center justify-center text-paper-text dark:text-carbon-text hover:bg-paper-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <IconRedo className="w-3.5 h-3.5" />
        </button>
      </div>

      {onReset && (
        <button
          type="button"
          onClick={onReset}
          disabled={isDefaultState}
          aria-label="Reset parameters to defaults"
          title="Reset parameters to defaults"
          className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <IconReset className="w-3.5 h-3.5" />
          <span className="hidden @2xl/studio:inline">Reset</span>
        </button>
      )}

      {onOpenShortcuts && (
        <button
          type="button"
          onClick={onOpenShortcuts}
          aria-label="Keyboard shortcuts (?)"
          title="Keyboard shortcuts (?)"
          className="hidden @lg/studio:inline-flex min-w-[32px] min-h-[32px] items-center justify-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono text-xs font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 cursor-pointer"
        >
          ?
        </button>
      )}

      {extraActions}

      <Toggle.Root
        ref={fullscreenButtonRef}
        pressed={isFullscreen}
        onPressedChange={onFullscreenChange}
        aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
        title={isFullscreen ? 'Exit full screen (Esc)' : 'Enter full screen'}
        className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg cursor-pointer"
      >
        {isFullscreen ? <IconCollapse className="w-3.5 h-3.5" /> : <IconExpand className="w-3.5 h-3.5" />}
        <span className="hidden @2xl/studio:inline">{isFullscreen ? 'Exit' : 'Full screen'}</span>
      </Toggle.Root>

      <button
        type="button"
        onClick={onOpenExport}
        aria-haspopup="dialog"
        aria-expanded={isExportOpen}
        className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer shrink-0"
      >
        <IconExport className="w-3.5 h-3.5" />
        <span className="hidden @sm/studio:inline">Export</span>
      </button>
    </div>
  </header>
);
