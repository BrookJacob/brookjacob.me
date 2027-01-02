/**
 * Reusable Radix Toolbar + Tooltip rail for interactive studios.
 * Ships with Pan (V) and Zoom (Z) by default (customizable via `baseTools`)
 * plus optional studio-specific `extraTools`.
 *
 * When `responsive` is true (default), vertical rails automatically show only
 * at `@2xl/studio`+ (`hidden @2xl/studio:flex`) and horizontal rails show only
 * below `@2xl/studio` (`flex @2xl/studio:hidden`), preventing desktop/mobile
 * rail mismatches across studios.
 */
import type { FC, ReactNode } from 'react';
import * as Toolbar from '@radix-ui/react-toolbar';
import * as Tooltip from '@radix-ui/react-tooltip';
import { IconPan, IconZoom } from './StudioIcons';

export interface StudioToolItem {
  id: string;
  label: string;
  hotkey: string;
  icon: ReactNode;
}

export const DEFAULT_NAV_TOOLS: ReadonlyArray<StudioToolItem> = [
  { id: 'pan', label: 'Move / Pan', hotkey: 'V', icon: <IconPan /> },
  { id: 'zoom', label: 'Zoom (Alt-click out)', hotkey: 'Z', icon: <IconZoom /> },
];

export interface StudioToolRailConfig {
  activeTool: string;
  onSelectTool: (toolId: string) => void;
  /** Optional callback fired when clicking an already-active tool attempts to toggle it off. */
  onDeselectTool?: (currentToolId: string) => void;
  /** Override base navigation tools (defaults to Pan + Zoom). */
  baseTools?: ReadonlyArray<StudioToolItem>;
  /** Studio-specific tools rendered after a divider. */
  extraTools?: ReadonlyArray<StudioToolItem>;
  /** Accessible label for the inner ToggleGroup. */
  groupAriaLabel?: string;
}

export interface StudioToolRailProps extends StudioToolRailConfig {
  orientation: 'vertical' | 'horizontal';
  /** Automatically apply `@2xl/studio` responsive visibility matching `orientation` (default: true). */
  responsive?: boolean;
  className?: string;
}

export const StudioToolRail: FC<StudioToolRailProps> = ({
  orientation,
  activeTool,
  onSelectTool,
  onDeselectTool,
  baseTools = DEFAULT_NAV_TOOLS,
  extraTools = [],
  groupAriaLabel = 'Studio navigation and tools',
  responsive = true,
  className = '',
}) => {
  const isVertical = orientation === 'vertical';
  const visibilityCls = responsive
    ? isVertical
      ? 'hidden @2xl/studio:flex'
      : 'flex @2xl/studio:hidden'
    : 'flex';

  const renderTool = (tool: StudioToolItem) => (
    <Tooltip.Root key={tool.id}>
      <Tooltip.Trigger asChild>
        <Toolbar.ToggleItem
          value={tool.id}
          aria-label={`${tool.label} (${tool.hotkey})`}
          className="min-w-[36px] min-h-[36px] pointer-coarse:min-w-[44px] pointer-coarse:min-h-[44px] flex items-center justify-center rounded-lg border border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/35 data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg data-[state=on]:border-paper-text dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg dark:data-[state=on]:border-carbon-text transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
        >
          {tool.icon}
        </Toolbar.ToggleItem>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={isVertical ? 'right' : 'top'}
          sideOffset={8}
          collisionPadding={8}
          className="z-[100] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg text-[11px] font-medium shadow-lg pointer-events-none"
        >
          <span>{tool.label}</span>
          <kbd className="font-mono text-[10px] opacity-75 px-1 rounded bg-paper-bg/15 dark:bg-carbon-bg/15">
            {tool.hotkey}
          </kbd>
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );

  return (
    <Tooltip.Provider delayDuration={250} skipDelayDuration={100}>
      <Toolbar.Root
        orientation={orientation}
        loop
        aria-label="Studio tools"
        className={`${visibilityCls} shrink-0 z-30 bg-paper-bg dark:bg-carbon-bg ${
          isVertical
            ? 'flex-col items-center gap-1 py-2 px-1.5 border-r border-paper-border dark:border-carbon-border'
            : 'flex-row items-center gap-1 px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] border-t border-paper-border dark:border-carbon-border overflow-x-auto'
        } ${className}`}
      >
        <Toolbar.ToggleGroup
          type="single"
          aria-label={groupAriaLabel}
          value={activeTool}
          onValueChange={(next) => {
            if (next) {
              onSelectTool(next);
            } else if (onDeselectTool) {
              onDeselectTool(activeTool);
            }
          }}
          className={`flex ${
            isVertical
              ? 'flex-col items-center gap-1'
              : 'flex-row items-center gap-1 mx-auto min-w-max'
          }`}
        >
          {baseTools.map(renderTool)}
          {extraTools.length > 0 && (
            <Toolbar.Separator
              className={
                isVertical
                  ? 'w-6 h-px my-1 border-t border-paper-border dark:border-carbon-border'
                  : 'h-6 w-px mx-1 border-l border-paper-border dark:border-carbon-border'
              }
            />
          )}
          {extraTools.map(renderTool)}
        </Toolbar.ToggleGroup>
      </Toolbar.Root>
    </Tooltip.Provider>
  );
};
