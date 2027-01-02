/**
 * Reusable floating ViewHeader pill bar for boilerplate studios.
 * Provides a custom `viewSlot` (e.g. channel tabs), Source/Split toggle, Mirror,
 * Pixels toggle (with configurable threshold label), zoom controls, Fit, and compact menu.
 */
import type { FC, ReactNode } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as Toggle from '@radix-ui/react-toggle';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { IconCheck, IconChevronDown, IconFit, IconMirror } from './StudioIcons';

export interface StudioViewModeOption {
  value: string;
  label: string;
  shortLabel?: string;
  description?: string;
}

export interface StudioViewModeDropdownProps {
  ariaLabel?: string;
  value: string;
  options: ReadonlyArray<StudioViewModeOption>;
  onChange: (value: string) => void;
  /** Optional compact prefix shown on wider containers (e.g. 'View'). */
  prefix?: string;
  /** Optional inline trailing element (e.g. Aquatint's active Bath stage selector). */
  trailingSlot?: ReactNode;
}

/**
 * Compact floating-toolbar dropdown for studio view-type options.
 * Prevents view buttons from stacking or overflowing on narrow screens across all studios.
 */
export const StudioViewModeDropdown: FC<StudioViewModeDropdownProps> = ({
  ariaLabel = 'Select view mode',
  value,
  options,
  onChange,
  prefix = 'View',
  trailingSlot,
}) => {
  const active = options.find((opt) => opt.value === value) ?? options[0];
  const triggerLabel = active?.label ?? value;
  const triggerShort = active?.shortLabel ?? triggerLabel;

  return (
    <div className="inline-flex items-center gap-1 shrink-0">
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={`${ariaLabel}: ${triggerLabel}`}
            title={`${ariaLabel}: ${triggerLabel}`}
            className="min-h-[26px] inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 hover:bg-paper-border/40 dark:hover:bg-carbon-border/45 text-paper-text dark:text-carbon-text font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            {prefix && (
              <span className="hidden @md/studio:inline text-[10px] font-mono uppercase tracking-wide text-paper-muted dark:text-carbon-muted">
                {prefix}:
              </span>
            )}
            <span className="@sm/studio:hidden max-w-[110px] truncate">{triggerShort}</span>
            <span className="hidden @sm/studio:inline max-w-[160px] truncate">{triggerLabel}</span>
            <IconChevronDown className="w-3 h-3 text-paper-muted dark:text-carbon-muted shrink-0" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className="z-[100] min-w-[196px] max-w-[260px] max-h-[70vh] overflow-y-auto rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-1.5 text-xs flex flex-col gap-0.5"
          >
            <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
              {options.map((opt) => (
                <DropdownMenu.RadioItem
                  key={opt.value}
                  value={opt.value}
                  className="px-2.5 py-1.5 rounded-lg flex items-start justify-between gap-2 cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[state=checked]:bg-paper-border/30 dark:data-[state=checked]:bg-carbon-border/35"
                >
                  <div className="min-w-0">
                    <div className="font-semibold leading-snug">{opt.label}</div>
                    {opt.description && (
                      <div className="text-[10px] text-paper-muted dark:text-carbon-muted leading-tight mt-0.5">
                        {opt.description}
                      </div>
                    )}
                  </div>
                  <DropdownMenu.ItemIndicator className="shrink-0 mt-0.5 text-paper-accent dark:text-carbon-accent">
                    <IconCheck className="w-3.5 h-3.5" />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {trailingSlot}
    </div>
  );
};

export type BoilerplateCompareMode = 'output' | 'source' | 'split';

export interface StudioViewHeaderProps {
  viewSlot?: ReactNode;
  compareMode: BoilerplateCompareMode;
  allowSplit?: boolean;
  isMirrored: boolean;
  isPixelatedZoom: boolean;
  pixelatedThresholdLabel?: string;
  zoom: number;
  onCompareModeChange: (mode: BoilerplateCompareMode) => void;
  onMirroredChange: (mirrored: boolean) => void;
  onPixelatedZoomChange: (enabled: boolean) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
}

const ITEM_CLS =
  'min-h-[26px] px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs';

export const StudioViewHeader: FC<StudioViewHeaderProps> = ({
  viewSlot,
  compareMode,
  allowSplit = true,
  isMirrored,
  isPixelatedZoom,
  pixelatedThresholdLabel = '≥250%',
  zoom,
  onCompareModeChange,
  onMirroredChange,
  onPixelatedZoomChange,
  onZoomIn,
  onZoomOut,
  onResetZoom,
}) => {
  const zoomPct = Math.round(zoom * 100);

  return (
    <div className="px-2 @sm/studio:px-2.5 pt-2 @sm/studio:pt-2.5 pb-1 flex items-center justify-center shrink-0 min-w-0">
      <div
        role="toolbar"
        aria-label="Canvas view controls"
        className="max-w-full flex items-center gap-1 @sm/studio:gap-1.5 px-1.5 @sm/studio:px-2 py-1 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg/90 dark:bg-carbon-bg/90 backdrop-blur-sm shadow-xs text-[11px] overflow-x-auto"
      >
        {viewSlot}

        <ToggleGroup.Root
          type="single"
          value={compareMode === 'output' ? '' : compareMode}
          onValueChange={(next) => {
            if (next === 'source' || next === 'split') onCompareModeChange(next);
            else onCompareModeChange('output');
          }}
          aria-label="Source comparison mode"
          className="inline-flex items-center rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 p-0.5 shrink-0"
        >
          <ToggleGroup.Item value="source" className={ITEM_CLS}>
            Source
          </ToggleGroup.Item>
          {allowSplit && (
            <ToggleGroup.Item value="split" className={ITEM_CLS}>
              Split
            </ToggleGroup.Item>
          )}
        </ToggleGroup.Root>

        <span
          role="separator"
          aria-orientation="vertical"
          className="hidden @lg/studio:inline-block w-px h-4 border-l border-paper-border dark:border-carbon-border shrink-0"
        />

        <div className="hidden @lg/studio:inline-flex items-center gap-1 shrink-0">
          <Toggle.Root
            pressed={isMirrored}
            onPressedChange={onMirroredChange}
            aria-label="Mirror canvas preview horizontally"
            title="Mirror preview horizontally"
            className="min-h-[26px] inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-transparent font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text hover:bg-paper-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg"
          >
            <IconMirror className="w-3.5 h-3.5" />
            <span className="hidden @xl/studio:inline">Mirror</span>
          </Toggle.Root>

          <Toggle.Root
            pressed={isPixelatedZoom}
            onPressedChange={onPixelatedZoomChange}
            aria-label={`Nearest-neighbor pixel zoom (${pixelatedThresholdLabel})`}
            title={`Toggle crisp pixel sampling at ${pixelatedThresholdLabel} zoom`}
            className="min-h-[26px] px-2 py-0.5 rounded-lg border border-transparent font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text hover:bg-paper-border/25 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg"
          >
            Pixels
          </Toggle.Root>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="w-px h-4 border-l border-paper-border dark:border-carbon-border shrink-0"
        />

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
            className="hidden @sm/studio:flex min-w-[26px] min-h-[26px] items-center justify-center font-semibold hover:bg-paper-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            −
          </button>
          <button
            type="button"
            onClick={onResetZoom}
            aria-label={`Fit to screen (current zoom ${zoomPct}%)`}
            title="Fit to screen (0)"
            className="min-h-[26px] px-1.5 font-mono text-[10px] font-semibold hover:bg-paper-border/25 cursor-pointer min-w-[2.85rem] @sm/studio:min-w-[3.1rem]"
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            onClick={onZoomIn}
            disabled={zoom >= 8}
            aria-label="Zoom in"
            title="Zoom in (+)"
            className="hidden @sm/studio:flex min-w-[26px] min-h-[26px] items-center justify-center font-semibold hover:bg-paper-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            +
          </button>
        </div>

        <button
          type="button"
          onClick={onResetZoom}
          aria-label="Fit image to canvas"
          title="Fit image to canvas (0)"
          className="hidden @sm/studio:inline-flex min-w-[26px] min-h-[26px] items-center justify-center rounded-lg text-paper-muted hover:text-paper-text hover:bg-paper-border/25 cursor-pointer shrink-0"
        >
          <IconFit className="w-3.5 h-3.5" />
        </button>

        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="More view options"
              className="@lg/studio:hidden min-w-[26px] min-h-[26px] flex items-center justify-center rounded-lg font-bold text-paper-muted hover:text-paper-text hover:bg-paper-border/25 cursor-pointer shrink-0"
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
                className="px-2.5 py-2 rounded-lg flex items-center justify-between cursor-pointer hover:bg-paper-border/25 focus:outline-none"
              >
                <span>Mirror preview</span>
                <span aria-hidden="true">{isMirrored ? '✓' : ''}</span>
              </DropdownMenu.CheckboxItem>
              <DropdownMenu.CheckboxItem
                checked={isPixelatedZoom}
                onCheckedChange={(checked) => onPixelatedZoomChange(Boolean(checked))}
                className="px-2.5 py-2 rounded-lg flex items-center justify-between cursor-pointer hover:bg-paper-border/25 focus:outline-none"
              >
                <span>Crisp pixels ({pixelatedThresholdLabel})</span>
                <span aria-hidden="true">{isPixelatedZoom ? '✓' : ''}</span>
              </DropdownMenu.CheckboxItem>
              <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />
              <DropdownMenu.Item
                disabled={zoom >= 8}
                onSelect={onZoomIn}
                className="@sm/studio:hidden px-2.5 py-2 rounded-lg cursor-pointer hover:bg-paper-border/25 focus:outline-none data-[disabled]:opacity-40"
              >
                Zoom in
              </DropdownMenu.Item>
              <DropdownMenu.Item
                disabled={zoom <= 1}
                onSelect={onZoomOut}
                className="@sm/studio:hidden px-2.5 py-2 rounded-lg cursor-pointer hover:bg-paper-border/25 focus:outline-none data-[disabled]:opacity-40"
              >
                Zoom out
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={onResetZoom}
                className="px-2.5 py-2 rounded-lg cursor-pointer hover:bg-paper-border/25 focus:outline-none"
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
