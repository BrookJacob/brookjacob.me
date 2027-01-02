/**
 * ToolRail
 *
 * Delegates to the standardized `StudioToolRail` component so Quantization Studio
 * shares the exact same responsive visibility, touch targets, and overflow-safe
 * mobile horizontal scrolling as all other interactive studios.
 *
 * Simple mode shows Pan, Zoom, and Eyedropper only.
 * Pro mode unlocks Brush, Fill, Lasso, Carve back, and Restore.
 */
import type { FC } from 'react';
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
import { StudioToolRail, type StudioToolItem } from '../../studios/shared/StudioToolRail';

const BASE_TOOLS: ReadonlyArray<StudioToolItem> = [
  { id: 'pan', label: 'Move / Pan', hotkey: 'V', icon: <IconPan /> },
  { id: 'zoom', label: 'Zoom', hotkey: 'Z', icon: <IconZoom /> },
  { id: 'eyedropper', label: 'Eyedropper', hotkey: 'I', icon: <IconEyedropper /> },
];

const PRO_TOOLS: ReadonlyArray<StudioToolItem> = [
  { id: 'brush', label: 'Brush', hotkey: 'B', icon: <IconBrush /> },
  { id: 'fill', label: 'Fill bucket', hotkey: 'G', icon: <IconFill /> },
  { id: 'lasso', label: 'Lasso', hotkey: 'L', icon: <IconLasso /> },
  { id: 'carve', label: 'Carve back', hotkey: 'E', icon: <IconCarve /> },
  { id: 'restore', label: 'Restore', hotkey: 'R', icon: <IconRestore /> },
];

export interface ToolRailProps {
  /** 'vertical' renders the desktop left rail; 'horizontal' renders the mobile bottom bar. */
  orientation: 'vertical' | 'horizontal';
  className?: string;
}

export const ToolRail: FC<ToolRailProps> = ({ orientation, className = '' }) => {
  const { ui } = useStudio();

  return (
    <StudioToolRail
      orientation={orientation}
      activeTool={ui.activeRailTool}
      baseTools={BASE_TOOLS}
      extraTools={ui.studioMode === 'pro' ? PRO_TOOLS : []}
      groupAriaLabel={ui.studioMode === 'pro' ? 'Navigation and paint tools' : 'Navigation tools'}
      onSelectTool={(next) => ui.selectRailTool(next as RailTool)}
      onDeselectTool={(current) => {
        if (current === 'eyedropper') ui.selectRailTool('eyedropper');
      }}
      className={className}
    />
  );
};
