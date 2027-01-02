/**
 * StudioToolOptionsBar
 *
 * Standardized contextual options bar for active brush/drawing tools across studios.
 * - On larger containers (`!isCompact`, `@2xl/studio`+): renders the full inline or
 *   floating horizontal bar unchanged.
 * - On compact containers (`isCompact`, `< @2xl/studio`): collapses into a single-line
 *   summary pill with an "Options" Radix Popover so multi-control brush bars never
 *   cover half the canvas on smaller screens.
 */
import type { FC, ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { IconChevronDown, IconSliders } from './StudioIcons';

export interface StudioToolOptionsBarProps {
  /** True when the studio container is below `@2xl/studio` (672px). */
  isCompact: boolean;
  ariaLabel?: string;
  /** Layout placement: 'overlay' floats over the canvas top; 'inline' sits in flex flow above the canvas. */
  position?: 'overlay' | 'inline';
  /** Concise single-line label/summary shown in the compact pill (e.g. swatch + tool name + size). */
  compactSummary: ReactNode;
  /** Optional quick action(s) kept outside the popover on compact screens (e.g. Clear / Done button). */
  compactTrailing?: ReactNode;
  /** Set false when the active tool has no adjustable options to hide the Options popover button on mobile. */
  hasOptions?: boolean;
  /** Full desktop tool controls (also rendered inside the compact Popover when expanded). */
  children: ReactNode;
}

export const StudioToolOptionsBar: FC<StudioToolOptionsBarProps> = ({
  isCompact,
  ariaLabel = 'Active tool options',
  position = 'overlay',
  compactSummary,
  compactTrailing,
  hasOptions = true,
  children,
}) => {
  if (!isCompact) {
    if (position === 'inline') {
      return (
        <div
          role="toolbar"
          aria-label={ariaLabel}
          className="px-2.5 pb-1 flex items-center justify-center shrink-0 min-w-0"
        >
          <div className="max-w-full flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg/92 dark:bg-carbon-bg/92 backdrop-blur-sm shadow-xs text-[11px]">
            {children}
          </div>
        </div>
      );
    }

    return (
      <div
        role="toolbar"
        aria-label={ariaLabel}
        className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 max-w-[94%] flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-paper-bg/92 dark:bg-carbon-bg/92 border border-paper-border dark:border-carbon-border backdrop-blur-xs shadow-md text-[11px]"
      >
        {children}
      </div>
    );
  }

  const pillContent = (
    <div className="max-w-full flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg/94 dark:bg-carbon-bg/94 backdrop-blur-sm shadow-md text-[11px] min-w-0">
      <div className="flex items-center gap-1.5 min-w-0 truncate font-medium text-paper-text dark:text-carbon-text">
        {compactSummary}
      </div>

      {hasOptions && (
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              aria-label={`Adjust ${ariaLabel.toLowerCase()}`}
              className="min-h-[28px] inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 hover:bg-paper-border/35 dark:hover:bg-carbon-border/35 text-paper-text dark:text-carbon-text font-semibold whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <IconSliders className="w-3 h-3 shrink-0" />
              <span>Options</span>
              <IconChevronDown className="w-3 h-3 opacity-75 shrink-0" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="center"
              sideOffset={8}
              collisionPadding={12}
              className="z-[95] w-[min(21rem,calc(100vw-1.5rem))] max-h-[60dvh] overflow-y-auto overscroll-contain rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-xl p-3 text-xs focus:outline-none"
            >
              <div className="flex flex-wrap items-center gap-2.5">{children}</div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}

      {compactTrailing && (
        <div className="flex items-center gap-1 shrink-0">{compactTrailing}</div>
      )}
    </div>
  );

  if (position === 'inline') {
    return (
      <div
        role="toolbar"
        aria-label={ariaLabel}
        className="px-2.5 pb-1 flex items-center justify-center shrink-0 min-w-0"
      >
        {pillContent}
      </div>
    );
  }

  return (
    <div
      role="toolbar"
      aria-label={ariaLabel}
      className="absolute top-2 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-1rem)] flex items-center justify-center"
    >
      {pillContent}
    </div>
  );
};
