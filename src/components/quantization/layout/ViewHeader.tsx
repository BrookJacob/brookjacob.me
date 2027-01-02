/**
 * ViewHeader
 *
 * Floating pill bar over the canvas stage containing view mode
 * (Source / Output / Split), split compare base, Cumulative toggle, Mirror
 * toggle, zoom %, and Fit-to-screen. Uses Radix ToggleGroup, Toggle, and
 * DropdownMenu for accessible controls that adapt via container queries.
 */
import type { FC } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as Toggle from '@radix-ui/react-toggle';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useStudio } from '../state/useStudio';
import type { CanvasViewMode, SplitCompareBase } from '../state/types';
import { IconFit, IconMirror } from '../../studios/shared/StudioIcons';
import { StudioViewModeDropdown } from '../../studios/shared/StudioViewHeader';

export const ViewHeader: FC = () => {
  const { refs, snapshot, view } = useStudio();
  const zoomPct = Math.round(view.viewportZoom * 100);

  return (
    <div className="px-2 @sm/studio:px-2.5 pt-2 @sm/studio:pt-2.5 pb-1 flex items-center justify-center shrink-0 min-w-0">
      <div
        role="toolbar"
        aria-label="Canvas view controls"
        className="max-w-full flex items-center gap-1 @sm/studio:gap-1.5 px-1.5 @sm/studio:px-2 py-1 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg/90 dark:bg-carbon-bg/90 backdrop-blur-sm shadow-xs text-[11px] overflow-x-auto"
      >
        {/* Source | Output | Key Block | Split dropdown */}
        <StudioViewModeDropdown
          ariaLabel="Canvas view mode"
          value={view.canvasViewMode}
          options={[
            { value: 'output', label: 'Output', description: 'Quantized reduction print preview' },
            { value: 'source', label: 'Source', description: 'Original source image' },
            { value: 'key-block', label: 'Key Block', description: 'Dark key-block carving guide' },
            { value: 'split', label: 'Split Compare', shortLabel: 'Split', description: 'Interactive before/after divider' },
          ]}
          onChange={(next) => {
            if (
              next === 'source' ||
              next === 'output' ||
              next === 'key-block' ||
              next === 'split'
            ) {
              view.setCanvasViewMode(next as CanvasViewMode);
            }
          }}
        />

        {/* Split compare source (only shown in Split mode) */}
        {view.canvasViewMode === 'split' && (
          <ToggleGroup.Root
            type="single"
            value={view.splitCompareBase}
            onValueChange={(next) => {
              if (next === 'source' || next === 'raw') {
                view.setSplitCompareBase(next as SplitCompareBase);
              }
            }}
            aria-label="Split comparison base"
            className="hidden @md/studio:inline-flex items-center rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 p-0.5 shrink-0"
          >
            <ToggleGroup.Item
              value="source"
              className="min-h-[26px] px-1.5 py-0.5 rounded-md font-semibold cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs"
            >
              Orig
            </ToggleGroup.Item>
            <ToggleGroup.Item
              value="raw"
              className="min-h-[26px] px-1.5 py-0.5 rounded-md font-semibold cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs"
            >
              Raw
            </ToggleGroup.Item>
          </ToggleGroup.Root>
        )}

        <span
          role="separator"
          aria-orientation="vertical"
          className="hidden @lg/studio:inline-block w-px h-4 border-l border-paper-border dark:border-carbon-border shrink-0"
        />

        {/* Cumulative + Mirror inline on wider containers */}
        <div className="hidden @lg/studio:inline-flex items-center gap-1 shrink-0">
          <Toggle.Root
            pressed={snapshot.isCumulativeMode}
            onPressedChange={() => snapshot.toggleCumulative()}
            title="Toggle cumulative reduction transfer mode"
            className="min-h-[26px] px-2 py-0.5 rounded-lg border border-transparent font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Cumulative
          </Toggle.Root>

          <Toggle.Root
            pressed={snapshot.isMirrored}
            onPressedChange={() => snapshot.toggleMirror()}
            aria-label="Mirror canvas horizontally for block transfer"
            title="Mirror canvas horizontally for block transfer"
            className="min-h-[26px] inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-transparent font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            <IconMirror className="w-3.5 h-3.5" />
            <span className="hidden @xl/studio:inline">Mirror</span>
          </Toggle.Root>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="w-px h-4 border-l border-paper-border dark:border-carbon-border shrink-0"
        />

        {/* Zoom Controls + Fit to Screen */}
        <div
          role="group"
          aria-label="Zoom controls"
          className="inline-flex items-center rounded-lg border border-paper-border/80 dark:border-carbon-border/80 overflow-hidden shrink-0"
        >
          <button
            type="button"
            onClick={() => refs.viewportApiRef.current?.zoomOut()}
            disabled={view.viewportZoom <= 1}
            aria-label="Zoom out"
            title="Zoom out (-)"
            className="hidden @sm/studio:flex min-w-[26px] min-h-[26px] items-center justify-center font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => refs.viewportApiRef.current?.resetZoom()}
            aria-label={`Fit to screen (current zoom ${zoomPct}%)`}
            title="Fit to screen (0)"
            className="min-h-[26px] px-1.5 inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer min-w-[2.85rem] @sm/studio:min-w-[3.1rem] justify-center"
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            onClick={() => refs.viewportApiRef.current?.zoomIn()}
            disabled={view.viewportZoom >= 8}
            aria-label="Zoom in"
            title="Zoom in (+)"
            className="hidden @sm/studio:flex min-w-[26px] min-h-[26px] items-center justify-center font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            +
          </button>
        </div>

        <button
          type="button"
          onClick={() => refs.viewportApiRef.current?.resetZoom()}
          aria-label="Fit image to canvas"
          title="Fit image to canvas (0)"
          className="hidden @sm/studio:inline-flex min-w-[26px] min-h-[26px] items-center justify-center rounded-lg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
        >
          <IconFit className="w-3.5 h-3.5" />
        </button>

        {/* Compact overflow menu on narrow containers (< @lg/studio) */}
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="More view options"
              title="More view options"
              className="@lg/studio:hidden min-w-[26px] min-h-[26px] flex items-center justify-center rounded-lg font-bold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer shrink-0"
            >
              ⋯
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              collisionPadding={12}
              className="z-[100] w-48 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-1.5 text-xs flex flex-col gap-0.5"
            >
              <DropdownMenu.CheckboxItem
                checked={snapshot.isCumulativeMode}
                onCheckedChange={() => snapshot.toggleCumulative()}
                className="px-2.5 py-2 rounded-lg flex items-center justify-between cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none"
              >
                <span>Cumulative mode</span>
                <span aria-hidden="true">{snapshot.isCumulativeMode ? '✓' : ''}</span>
              </DropdownMenu.CheckboxItem>
              <DropdownMenu.CheckboxItem
                checked={snapshot.isMirrored}
                onCheckedChange={() => snapshot.toggleMirror()}
                className="px-2.5 py-2 rounded-lg flex items-center justify-between cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none"
              >
                <span>Mirror (block flip)</span>
                <span aria-hidden="true">{snapshot.isMirrored ? '✓' : ''}</span>
              </DropdownMenu.CheckboxItem>
              {view.canvasViewMode === 'split' && (
                <>
                  <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />
                  <DropdownMenu.CheckboxItem
                    checked={view.splitCompareBase === 'raw'}
                    onCheckedChange={(checked) =>
                      view.setSplitCompareBase(checked ? 'raw' : 'source')
                    }
                    className="px-2.5 py-2 rounded-lg flex items-center justify-between cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none"
                  >
                    <span>Compare vs. raw labels</span>
                    <span aria-hidden="true">{view.splitCompareBase === 'raw' ? '✓' : ''}</span>
                  </DropdownMenu.CheckboxItem>
                </>
              )}
              <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />
              <DropdownMenu.Item
                disabled={view.viewportZoom >= 8}
                onSelect={() => refs.viewportApiRef.current?.zoomIn()}
                className="@sm/studio:hidden px-2.5 py-2 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none data-[disabled]:opacity-40"
              >
                Zoom in
              </DropdownMenu.Item>
              <DropdownMenu.Item
                disabled={view.viewportZoom <= 1}
                onSelect={() => refs.viewportApiRef.current?.zoomOut()}
                className="@sm/studio:hidden px-2.5 py-2 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none data-[disabled]:opacity-40"
              >
                Zoom out
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={() => refs.viewportApiRef.current?.resetZoom()}
                className="px-2.5 py-2 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none"
              >
                Fit to screen
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  );
};
