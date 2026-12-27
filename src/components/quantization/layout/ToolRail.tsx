/**
 * ToolRail
 *
 * Uses Radix Toolbar (single tab stop + roving arrow-key navigation) and Radix
 * Tooltip for icon labels. Vertical left rail on wider containers (@2xl/studio+),
 * horizontal bottom tool bar on compact/mobile containers.
 *
 * Simple mode shows Pan, Zoom, and Eyedropper only.
 * Pro mode unlocks Brush, Fill, Lasso (and Restore).
 */
import type { FC, ReactNode } from 'react';
import * as Toolbar from '@radix-ui/react-toolbar';
import * as Tooltip from '@radix-ui/react-tooltip';
import { useStudio } from '../state/useStudio';
import type { RailTool } from '../state/types';
import {
  IconBrush,
  IconCarve,
  IconEyedropper,
  IconFill,
  IconLasso,
  IconPan,
  IconRestore,
  IconZoom,
} from '../../studios/shared/StudioIcons';

interface ToolDef {
  id: RailTool;
  label: string;
  hotkey: string;
  icon: ReactNode;
  proOnly?: boolean;
}

const TOOL_DEFS: ToolDef[] = [
  { id: 'pan', label: 'Move / Pan', hotkey: 'V', icon: <IconPan /> },
  { id: 'zoom', label: 'Zoom', hotkey: 'Z', icon: <IconZoom /> },
  { id: 'eyedropper', label: 'Eyedropper', hotkey: 'I', icon: <IconEyedropper /> },
  { id: 'brush', label: 'Brush', hotkey: 'B', icon: <IconBrush />, proOnly: true },
  { id: 'fill', label: 'Fill bucket', hotkey: 'G', icon: <IconFill />, proOnly: true },
  { id: 'lasso', label: 'Lasso', hotkey: 'L', icon: <IconLasso />, proOnly: true },
  { id: 'carve', label: 'Carve back', hotkey: 'E', icon: <IconCarve />, proOnly: true },
  { id: 'restore', label: 'Restore', hotkey: 'R', icon: <IconRestore />, proOnly: true },
];

export interface ToolRailProps {
  /** 'vertical' renders the desktop left rail; 'horizontal' renders the mobile bottom bar. */
  orientation: 'vertical' | 'horizontal';
  className?: string;
}

export const ToolRail: FC<ToolRailProps> = ({ orientation, className = '' }) => {
  const { ui } = useStudio();
  const isVertical = orientation === 'vertical';

  const baseTools = TOOL_DEFS.filter((t) => !t.proOnly);
  const proTools = ui.studioMode === 'pro' ? TOOL_DEFS.filter((t) => t.proOnly) : [];

  const renderTool = (tool: ToolDef) => (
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
        className={`flex shrink-0 z-30 bg-paper-bg dark:bg-carbon-bg ${
          isVertical
            ? 'flex-col items-center gap-1 py-2 px-1.5 border-r border-paper-border dark:border-carbon-border'
            : 'flex-row items-center justify-start @sm/studio:justify-center gap-1 px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] border-t border-paper-border dark:border-carbon-border overflow-x-auto'
        } ${className}`}
      >
        <Toolbar.ToggleGroup
          type="single"
          aria-label={ui.studioMode === 'pro' ? 'Navigation and paint tools' : 'Navigation tools'}
          value={ui.activeRailTool}
          onValueChange={(next) => {
            if (!next) {
              // Clicking active eyedropper toggles it off; other tools stay active or return to pan
              if (ui.activeRailTool === 'eyedropper') ui.selectRailTool('eyedropper');
              return;
            }
            ui.selectRailTool(next as RailTool);
          }}
          className={`flex ${isVertical ? 'flex-col items-center gap-1' : 'flex-row items-center gap-1'}`}
        >
          {baseTools.map(renderTool)}
          {proTools.length > 0 && (
            <Toolbar.Separator
              className={
                isVertical
                  ? 'w-6 h-px my-1 border-t border-paper-border dark:border-carbon-border'
                  : 'h-6 w-px mx-1 border-l border-paper-border dark:border-carbon-border'
              }
            />
          )}
          {proTools.map(renderTool)}
        </Toolbar.ToggleGroup>
      </Toolbar.Root>
    </Tooltip.Provider>
  );
};
