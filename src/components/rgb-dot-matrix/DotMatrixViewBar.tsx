/**
 * DotMatrixViewBar
 *
 * Floating toolbar above the canvas stage providing:
 * - View mode selector (Composite | R | G | B | Plates)
 * - Source / Split comparison toggles
 * - Crisp pixel vs smooth zoom toggle (for sub-pixel dot inspection)
 * - Cursor-anchored zoom controls (-, %, +, Fit)
 */
import type { FC } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as Toggle from '@radix-ui/react-toggle';
import type { DotViewMode } from '../../lib/rgbDotMatrix';
import { IconFit } from '../studios/shared/StudioIcons';

export type StageCompareMode = 'output' | 'source' | 'split';

export interface DotMatrixViewBarProps {
  viewMode: DotViewMode;
  compareMode: StageCompareMode;
  isPixelatedZoom: boolean;
  zoom: number;
  onViewModeChange: (mode: DotViewMode) => void;
  onCompareModeChange: (mode: StageCompareMode) => void;
  onPixelatedZoomChange: (enabled: boolean) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
}

const VIEW_MODES: Array<{ value: DotViewMode; label: string; shortLabel: string }> = [
  { value: 'composite', label: 'Composite', shortLabel: 'RGB' },
  { value: 'r', label: 'R', shortLabel: 'R' },
  { value: 'g', label: 'G', shortLabel: 'G' },
  { value: 'b', label: 'B', shortLabel: 'B' },
  { value: 'plates', label: 'Plates', shortLabel: 'Plates' },
];

const TOGGLE_ITEM_CLS =
  'min-h-[26px] px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent';

export const DotMatrixViewBar: FC<DotMatrixViewBarProps> = ({
  viewMode,
  compareMode,
  isPixelatedZoom,
  zoom,
  onViewModeChange,
  onCompareModeChange,
  onPixelatedZoomChange,
  onZoomIn,
  onZoomOut,
  onResetZoom,
}) => {
  const zoomPct = Math.round(zoom * 100);
  const canSplit = viewMode !== 'plates';

  return (
    <div className="px-2.5 pt-2.5 pb-1 flex items-center justify-center shrink-0 min-w-0">
      <div
        role="toolbar"
        aria-label="Canvas view controls"
        className="flex flex-wrap items-center justify-center gap-1.5 px-2 py-1 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg/95 dark:bg-carbon-bg/95 shadow-xs text-[11px] max-w-full"
      >
        {/* View mode: Composite | R | G | B | Plates */}
        <ToggleGroup.Root
          type="single"
          value={viewMode}
          onValueChange={(next) => {
            if (next) {
              const mode = next as DotViewMode;
              onViewModeChange(mode);
              if (mode === 'plates' && compareMode === 'split') {
                onCompareModeChange('output');
              } else if (compareMode === 'source') {
                onCompareModeChange('output');
              }
            }
          }}
          aria-label="Layer preview mode"
          className="inline-flex items-center rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/20 dark:bg-carbon-border/25 p-0.5"
        >
          {VIEW_MODES.map((m) => (
            <ToggleGroup.Item key={m.value} value={m.value} className={TOGGLE_ITEM_CLS}>
              <span className="@lg/studio:hidden">{m.shortLabel}</span>
              <span className="hidden @lg/studio:inline">{m.label}</span>
            </ToggleGroup.Item>
          ))}
        </ToggleGroup.Root>

        {/* Source / Split Comparison */}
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
          className="inline-flex items-center rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/20 dark:bg-carbon-border/25 p-0.5"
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

        {/* Pixelated vs Smooth zoom inspection */}
        <Toggle.Root
          pressed={isPixelatedZoom}
          onPressedChange={onPixelatedZoomChange}
          aria-label="Nearest-neighbor pixel zoom"
          title="Toggle crisp pixel zoom vs smooth antialiased scaling"
          className="hidden @xl/studio:inline-flex items-center min-h-[28px] px-2 py-0.5 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 text-[11px] font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg cursor-pointer transition-colors"
        >
          Pixels
        </Toggle.Root>

        {/* Zoom Controls */}
        <div
          role="group"
          aria-label="Zoom controls"
          className="inline-flex items-center rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-bg dark:bg-carbon-bg overflow-hidden"
        >
          <button
            type="button"
            onClick={onZoomOut}
            disabled={zoom <= 1}
            aria-label="Zoom out"
            className="min-w-[26px] min-h-[26px] px-1.5 font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            −
          </button>
          <button
            type="button"
            onClick={onResetZoom}
            disabled={zoom === 1}
            aria-label={`Reset zoom (${zoomPct}%)`}
            className="min-h-[26px] px-1.5 font-mono text-[10px] font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-70 cursor-pointer min-w-[3rem] text-center"
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            onClick={onZoomIn}
            disabled={zoom >= 8}
            aria-label="Zoom in"
            className="min-w-[26px] min-h-[26px] px-1.5 font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            +
          </button>
          <span className="w-px h-3.5 bg-paper-border/70 dark:bg-carbon-border/70" aria-hidden="true" />
          <button
            type="button"
            onClick={onResetZoom}
            aria-label="Fit image to stage"
            title="Fit to stage"
            className="min-w-[26px] min-h-[26px] px-1.5 flex items-center justify-center text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer"
          >
            <IconFit className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
