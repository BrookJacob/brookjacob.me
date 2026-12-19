/**
 * DotMatrixViewBar
 *
 * Floating pill toolbar styled to match Quantization Studio's ViewHeader:
 * dynamic channel tabs (CMYK or RGB[+W]), Source/Split compare, Mirror toggle,
 * Pixels (nearest-neighbor at 2.5x) toggle, zoom controls (-, %, +, Fit), and
 * compact overflow DropdownMenu on narrow containers.
 */
import type { FC } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as Toggle from '@radix-ui/react-toggle';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  CHANNEL_META,
  type ChannelKey,
  type DotViewMode,
} from '../../lib/rgbDotMatrix';
import { IconFit, IconMirror } from '../studios/shared/StudioIcons';

export type StageCompareMode = 'output' | 'source' | 'split';

export interface DotMatrixViewBarProps {
  channelOrder: ChannelKey[];
  viewMode: DotViewMode;
  compareMode: StageCompareMode;
  isMirrored: boolean;
  isPixelatedZoom: boolean;
  zoom: number;
  onViewModeChange: (mode: DotViewMode) => void;
  onCompareModeChange: (mode: StageCompareMode) => void;
  onMirroredChange: (mirrored: boolean) => void;
  onPixelatedZoomChange: (enabled: boolean) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
}

const TOGGLE_ITEM_CLS =
  'min-h-[26px] px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent';

export const DotMatrixViewBar: FC<DotMatrixViewBarProps> = ({
  channelOrder,
  viewMode,
  compareMode,
  isMirrored,
  isPixelatedZoom,
  zoom,
  onViewModeChange,
  onCompareModeChange,
  onMirroredChange,
  onPixelatedZoomChange,
  onZoomIn,
  onZoomOut,
  onResetZoom,
}) => {
  const zoomPct = Math.round(zoom * 100);
  const canSplit = viewMode !== 'plates';

  // Display top-down print channel labels neatly (C, M, Y, K or R, G, B[, W])
  const channelTabs: ChannelKey[] =
    channelOrder.includes('c') ? ['c', 'm', 'y', 'k'] : channelOrder.includes('w') ? ['r', 'g', 'b', 'w'] : ['r', 'g', 'b'];

  return (
    <div className="px-2.5 pt-2.5 pb-1 flex items-center justify-center shrink-0 min-w-0">
      <div
        role="toolbar"
        aria-label="Canvas view controls"
        className="max-w-full flex items-center gap-1.5 px-2 py-1 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg/90 dark:bg-carbon-bg/90 backdrop-blur-sm shadow-xs text-[11px] overflow-x-auto"
      >
        {/* Composite | Channel Plates | Contact Sheet */}
        <ToggleGroup.Root
          type="single"
          value={viewMode}
          onValueChange={(next) => {
            if (!next) return;
            const mode = next as DotViewMode;
            onViewModeChange(mode);
            if (mode === 'plates' && compareMode === 'split') {
              onCompareModeChange('output');
            } else if (compareMode === 'source') {
              onCompareModeChange('output');
            }
          }}
          aria-label="Layer preview mode"
          className="inline-flex items-center rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 p-0.5 shrink-0"
        >
          <ToggleGroup.Item value="composite" className={TOGGLE_ITEM_CLS}>
            <span className="@lg/studio:hidden">Mix</span>
            <span className="hidden @lg/studio:inline">Composite</span>
          </ToggleGroup.Item>
          {channelTabs.map((ch) => (
            <ToggleGroup.Item
              key={ch}
              value={ch}
              title={`Preview ${CHANNEL_META[ch].label} plate`}
              className={TOGGLE_ITEM_CLS}
            >
              {CHANNEL_META[ch].shortLabel}
            </ToggleGroup.Item>
          ))}
          <ToggleGroup.Item value="plates" className={TOGGLE_ITEM_CLS}>
            Plates
          </ToggleGroup.Item>
        </ToggleGroup.Root>

        {/* Source | Split */}
        <ToggleGroup.Root
          type="single"
          value={compareMode === 'output' ? '' : compareMode}
          onValueChange={(next) => {
            if (next === 'source' || next === 'split') {
              onCompareModeChange(next);
            } else {
              onCompareModeChange('output');
            }
          }}
          aria-label="Source comparison mode"
          className="inline-flex items-center rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 p-0.5 shrink-0"
        >
          <ToggleGroup.Item value="source" className={TOGGLE_ITEM_CLS}>
            Source
          </ToggleGroup.Item>
          {canSplit && (
            <ToggleGroup.Item value="split" className={TOGGLE_ITEM_CLS}>
              Split
            </ToggleGroup.Item>
          )}
        </ToggleGroup.Root>

        <span
          role="separator"
          aria-orientation="vertical"
          className="hidden @lg/studio:inline-block w-px h-4 border-l border-paper-border dark:border-carbon-border shrink-0"
        />

        {/* Mirror + Pixels inline on wider containers */}
        <div className="hidden @lg/studio:inline-flex items-center gap-1 shrink-0">
          <Toggle.Root
            pressed={isMirrored}
            onPressedChange={onMirroredChange}
            aria-label="Mirror canvas preview horizontally"
            title="Mirror preview horizontally (for exposure check)"
            className="min-h-[26px] inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-transparent font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            <IconMirror className="w-3.5 h-3.5" />
            <span className="hidden @xl/studio:inline">Mirror</span>
          </Toggle.Root>

          <Toggle.Root
            pressed={isPixelatedZoom}
            onPressedChange={onPixelatedZoomChange}
            aria-label="Nearest-neighbor pixel zoom at 250%+"
            title="Switch to crisp nearest-neighbor pixel sampling at ≥ 250% zoom"
            className="min-h-[26px] px-2 py-0.5 rounded-lg border border-transparent font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Pixels
          </Toggle.Root>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="w-px h-4 border-l border-paper-border dark:border-carbon-border shrink-0"
        />

        {/* Zoom Controls + Fit */}
        <div
          role="group"
          aria-label="Zoom controls"
          className="inline-flex items-center rounded-lg border border-paper-border/80 dark:border-carbon-border/80 overflow-hidden shrink-0"
        >
          <button
            type="button"
            onClick={onZoomOut}
            disabled={zoom <= 1}
            aria-label="Zoom out"
            title="Zoom out (-)"
            className="min-w-[26px] min-h-[26px] flex items-center justify-center font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            −
          </button>
          <button
            type="button"
            onClick={onResetZoom}
            aria-label={`Fit to screen (current zoom ${zoomPct}%)`}
            title="Fit to screen (0)"
            className="min-h-[26px] px-1.5 inline-flex items-center justify-center font-mono text-[10px] font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer min-w-[3.1rem]"
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            onClick={onZoomIn}
            disabled={zoom >= 8}
            aria-label="Zoom in"
            title="Zoom in (+)"
            className="min-w-[26px] min-h-[26px] flex items-center justify-center font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            +
          </button>
        </div>

        <button
          type="button"
          onClick={onResetZoom}
          aria-label="Fit image to canvas"
          title="Fit image to canvas (0)"
          className="hidden @sm/studio:inline-flex min-w-[26px] min-h-[26px] items-center justify-center rounded-lg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer shrink-0"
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
                checked={isMirrored}
                onCheckedChange={(checked) => onMirroredChange(Boolean(checked))}
                className="px-2.5 py-2 rounded-lg flex items-center justify-between cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none"
              >
                <span>Mirror preview</span>
                <span aria-hidden="true">{isMirrored ? '✓' : ''}</span>
              </DropdownMenu.CheckboxItem>
              <DropdownMenu.CheckboxItem
                checked={isPixelatedZoom}
                onCheckedChange={(checked) => onPixelatedZoomChange(Boolean(checked))}
                className="px-2.5 py-2 rounded-lg flex items-center justify-between cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none"
              >
                <span>Crisp pixels (≥250%)</span>
                <span aria-hidden="true">{isPixelatedZoom ? '✓' : ''}</span>
              </DropdownMenu.CheckboxItem>
              <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />
              <DropdownMenu.Item
                onSelect={onResetZoom}
                className="px-2.5 py-2 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 focus:bg-paper-border/25 focus:outline-none"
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
