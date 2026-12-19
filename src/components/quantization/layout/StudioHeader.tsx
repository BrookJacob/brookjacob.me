/**
 * StudioHeader
 *
 * Single top chrome row replacing the legacy Title + Toolbar + StatusStrip:
 * short title, Simple | Pro mode toggle (Radix ToggleGroup), Undo/Redo,
 * Full screen toggle (Radix Toggle), and Export menu (upgraded to a Radix
 * Dialog in Phase 4).
 */
import type { FC } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as Toggle from '@radix-ui/react-toggle';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useStudio } from '../state/useStudio';
import type { StudioMode } from '../state/types';
import { IconCollapse, IconExpand, IconExport, IconRedo, IconUndo } from './StudioIcons';

export const StudioHeader: FC = () => {
  const { refs, history, ui, worker, io } = useStudio();
  const { hasOutput, isProcessing } = worker;

  return (
    <header className="flex items-center justify-between gap-2 px-3 py-2 border-b border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shrink-0 min-w-0">
      {/* Left: Short title */}
      <div className="flex items-center gap-2 min-w-0">
        <h2 className="font-serif text-base @xl/studio:text-lg font-bold tracking-tight text-paper-text dark:text-carbon-text truncate m-0">
          Quantization Studio
        </h2>
        {isProcessing && (
          <span
            role="status"
            aria-label="Calculating quantization"
            className="hidden @lg/studio:inline-flex items-center gap-1.5 text-[11px] font-medium text-paper-accent dark:text-carbon-accent shrink-0"
          >
            <span
              className="w-2 h-2 rounded-full border border-current border-t-transparent animate-spin"
              aria-hidden="true"
            />
            <span>Calculating…</span>
          </span>
        )}
      </div>

      {/* Right: Simple | Pro + Undo/Redo + Full screen + Export */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Simple | Pro ToggleGroup */}
        <ToggleGroup.Root
          type="single"
          value={ui.studioMode}
          onValueChange={(next) => {
            if (next === 'simple' || next === 'pro') {
              ui.setStudioMode(next as StudioMode);
            }
          }}
          aria-label="Studio complexity mode"
          className="inline-flex items-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 p-0.5 text-[11px]"
        >
          <ToggleGroup.Item
            value="simple"
            className="min-h-[28px] px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Simple
          </ToggleGroup.Item>
          <ToggleGroup.Item
            value="pro"
            className="min-h-[28px] px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Pro
          </ToggleGroup.Item>
        </ToggleGroup.Root>

        {/* Undo / Redo */}
        <div
          role="group"
          aria-label="History"
          className="inline-flex items-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden shrink-0"
        >
          <button
            type="button"
            onClick={history.undo}
            disabled={!history.canUndo}
            aria-label="Undo (Ctrl+Z)"
            title="Undo (Ctrl+Z)"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            <IconUndo className="w-3.5 h-3.5" />
          </button>
          <span className="w-px h-4 bg-paper-border/70 dark:bg-carbon-border/70" aria-hidden="true" />
          <button
            type="button"
            onClick={history.redo}
            disabled={!history.canRedo}
            aria-label="Redo (Ctrl+Y)"
            title="Redo (Ctrl+Y)"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            <IconRedo className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Full Screen Toggle */}
        <Toggle.Root
          ref={refs.fullscreenButtonRef}
          pressed={ui.isFullscreen}
          onPressedChange={(pressed) => ui.setIsFullscreen(pressed)}
          aria-label={ui.isFullscreen ? 'Exit full screen' : 'Enter full screen'}
          title={ui.isFullscreen ? 'Exit full screen (Esc)' : 'Enter full screen'}
          className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg data-[state=on]:border-paper-text dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg dark:data-[state=on]:border-carbon-text transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
        >
          {ui.isFullscreen ? (
            <IconCollapse className="w-3.5 h-3.5" />
          ) : (
            <IconExpand className="w-3.5 h-3.5" />
          )}
          <span className="hidden @2xl/studio:inline">
            {ui.isFullscreen ? 'Exit' : 'Full screen'}
          </span>
        </Toggle.Root>

        {/* Export Menu (temporary DropdownMenu; upgraded to Radix Dialog in Phase 4) */}
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <IconExport className="w-3.5 h-3.5" />
              <span className="hidden @sm/studio:inline">Export</span>
            </button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              collisionPadding={12}
              aria-label="Export and Import Actions"
              className="z-[100] w-60 max-w-[90vw] rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-1.5 flex flex-col gap-0.5 text-xs"
            >
              <DropdownMenu.Item
                disabled={!hasOutput || isProcessing}
                onSelect={() => void io.handleSaveImage()}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{io.saveFeedback ? '✓ Saved PNG!' : 'Save Current Pass (PNG)'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.png</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                disabled={!hasOutput}
                onSelect={() => io.handleDownloadPalette('json')}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Download Palette (JSON)</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                disabled={!hasOutput}
                onSelect={() => io.handleDownloadPalette('gpl')}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Download Palette (GIMP)</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.gpl</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onSelect={() => refs.paletteImportInputRef.current?.click()}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Upload Palette</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json/.gpl</span>
              </DropdownMenu.Item>

              <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />

              <DropdownMenu.Item
                onSelect={io.handleExportSettingsJson}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Export Settings (JSON)</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onSelect={() => refs.settingsImportInputRef.current?.click()}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{io.importFeedback ? '✓ Settings Imported!' : 'Import Settings (JSON)'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                disabled={!hasOutput}
                onSelect={() => void io.handleCopyCarvingScript()}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{io.scriptCopyFeedback ? '✓ Script Copied!' : 'Copy Carving Script'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">txt</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
};
