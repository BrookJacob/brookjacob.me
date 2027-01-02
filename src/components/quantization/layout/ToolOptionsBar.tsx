/**
 * ToolOptionsBar
 *
 * Contextual options bar attached below ViewHeader in Pro mode whenever a
 * paint/edit tool is active (or manual edits exist). Replaces BrushToolbar.
 *
 * Uses Radix Popover (active ink swatch picker), Radix Slider (brush diameter),
 * and Radix Toggle (edge-aware + edited pixel highlight).
 */
import type { FC } from 'react';
import * as Popover from '@radix-ui/react-popover';
import * as Slider from '@radix-ui/react-slider';
import * as Toggle from '@radix-ui/react-toggle';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { getInkDisplayColor } from '../../../lib/color';
import { useStudio } from '../state/useStudio';
import type { CarveMode, PaintTool } from '../state/types';
import { HelpTip } from '../HelpTip';
import { IconClose } from '../../studios/shared/StudioIcons';
import { StudioToolOptionsBar } from '../../studios/shared/StudioToolOptionsBar';

const TOOL_LABELS: Record<PaintTool, string> = {
  none: 'Edits',
  brush: 'Brush',
  fill: 'Fill bucket',
  lasso: 'Lasso',
  carve: 'Carve back',
  sample: 'Sample ink',
  restore: 'Restore',
};

export interface ToolOptionsBarProps {
  isCompact?: boolean;
}

export const ToolOptionsBar: FC<ToolOptionsBarProps> = ({ isCompact = false }) => {
  const { snapshot, history, view, ui, worker, paint } = useStudio();
  const { inks } = worker;
  const activeTool = paint.paintTool;

  // Visible in Pro mode only, when a paint tool is active or manual edits exist
  if (ui.studioMode !== 'pro') return null;
  if (activeTool === 'none' && history.editedPixelCount === 0) return null;

  const isBrushLike =
    activeTool === 'brush' ||
    activeTool === 'restore' ||
    (activeTool === 'carve' && paint.carveMode === 'brush');
  const showInkPicker =
    activeTool === 'brush' || activeTool === 'fill' || activeTool === 'lasso' || activeTool === 'sample';

  // Photoshop-style order (last pass on top) inside the ink picker popover
  const stackedIndices = Array.from({ length: inks.length }, (_, i) => inks.length - 1 - i);

  return (
    <StudioToolOptionsBar
      isCompact={isCompact}
      position="inline"
      ariaLabel="Active tool options"
      compactSummary={
        <>
          {showInkPicker && inks.length > 0 && (
            <span
              className="w-3 h-3 rounded-xs border border-black/25 shrink-0"
              style={{ backgroundColor: paint.activeInkColor }}
            />
          )}
          <span className="truncate font-semibold">
            {TOOL_LABELS[activeTool]}
            {isBrushLike ? ` · ${paint.brushSize}px` : ''}
            {activeTool === 'none' && history.editedPixelCount > 0
              ? ` (${history.editedPixelCount.toLocaleString()})`
              : ''}
          </span>
        </>
      }
      compactTrailing={
        activeTool !== 'none' ? (
          <button
            type="button"
            onClick={() => ui.selectRailTool('pan')}
            aria-label="Exit paint tool and return to Pan (V)"
            title="Done (V)"
            className="min-w-[28px] min-h-[28px] rounded-lg flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/30 cursor-pointer"
          >
            <IconClose className="w-3.5 h-3.5" />
          </button>
        ) : undefined
      }
    >
        {/* Tool Label + Help */}
        <span className="inline-flex items-center gap-1 font-semibold text-paper-text dark:text-carbon-text shrink-0">
          <span>{TOOL_LABELS[activeTool]}</span>
          {activeTool === 'brush' && <HelpTip topic="brush" />}
          {activeTool === 'fill' && <HelpTip topic="regionFill" />}
          {activeTool === 'carve' && <HelpTip topic="carve" />}
        </span>

        {/* Carve Back Mode Selector */}
        {activeTool === 'carve' && (
          <>
            <ToggleGroup.Root
              type="single"
              value={paint.carveMode}
              onValueChange={(next) => {
                if (next === 'region' || next === 'brush' || next === 'lasso') {
                  paint.cancelActiveStroke();
                  paint.setCarveMode(next as CarveMode);
                }
              }}
              aria-label="Carve back mode"
              className="inline-flex items-center rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 p-0.5 shrink-0"
            >
              {(
                [
                  { id: 'region', label: 'Region' },
                  { id: 'brush', label: 'Brush' },
                  { id: 'lasso', label: 'Lasso' },
                ] as const
              ).map((mode) => (
                <ToggleGroup.Item
                  key={mode.id}
                  value={mode.id}
                  className="min-h-[24px] px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
                >
                  {mode.label}
                </ToggleGroup.Item>
              ))}
            </ToggleGroup.Root>
            <span className="hidden @md/studio:inline font-mono text-[10px] text-paper-muted dark:text-carbon-muted shrink-0">
              → Prev pass / Paper
            </span>
          </>
        )}

        {/* Active Ink Swatch Picker */}
        {showInkPicker && inks.length > 0 && (
          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label={`Active paint ink: Pass ${paint.activeInkIndex + 1} (${paint.activeInkColor.toUpperCase()})`}
                className="min-h-[26px] inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 font-mono text-[10px] cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
              >
                <span
                  className="w-3.5 h-3.5 rounded-xs border border-black/25 shrink-0"
                  style={{ backgroundColor: paint.activeInkColor }}
                />
                <span>P{paint.activeInkIndex + 1}</span>
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                side="bottom"
                align="center"
                sideOffset={6}
                collisionPadding={12}
                className="z-[100] w-48 max-h-64 overflow-y-auto rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-1.5 space-y-0.5 text-xs"
              >
                <div className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                  Paint Ink (last on top)
                </div>
                {stackedIndices.map((idx) => {
                  const ink = inks[idx];
                  const hex = getInkDisplayColor(ink, snapshot.globalAdjustments).hex;
                  const active = idx === paint.activeInkIndex;
                  return (
                    <Popover.Close asChild key={ink.id}>
                      <button
                        type="button"
                        onClick={() => paint.setActiveInkIndex(idx)}
                        className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left cursor-pointer ${
                          active
                            ? 'bg-paper-accent/15 dark:bg-carbon-accent/20 font-semibold'
                            : 'hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
                        }`}
                      >
                        <span
                          className="w-4 h-4 rounded-xs border border-black/25 shrink-0"
                          style={{ backgroundColor: hex }}
                        />
                        <span className="font-mono text-[11px]">
                          Pass {idx + 1}
                        </span>
                        <span className="font-mono text-[10px] text-paper-muted dark:text-carbon-muted ml-auto">
                          {hex.toUpperCase()}
                        </span>
                      </button>
                    </Popover.Close>
                  );
                })}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}

        {/* Brush Size Slider */}
        {isBrushLike && (
          <div className="inline-flex items-center gap-2 shrink-0">
            <span className="text-paper-muted dark:text-carbon-muted font-medium">Size</span>
            <Slider.Root
              value={[paint.brushSize]}
              min={2}
              max={120}
              step={1}
              onValueChange={([next]) => {
                if (typeof next === 'number') paint.setBrushSize(next);
              }}
              className="relative flex items-center select-none touch-none w-24 h-5 cursor-pointer"
            >
              <Slider.Track className="relative grow h-1.5 rounded-full bg-paper-border dark:bg-carbon-border overflow-hidden">
                <Slider.Range className="absolute h-full rounded-full bg-paper-accent dark:bg-carbon-accent" />
              </Slider.Track>
              <Slider.Thumb
                aria-label="Brush diameter in image pixels"
                className="block w-3.5 h-3.5 rounded-full bg-paper-bg dark:bg-carbon-bg border-2 border-paper-accent dark:border-carbon-accent shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent pointer-coarse:w-5 pointer-coarse:h-5"
              />
            </Slider.Root>
            <span className="font-mono text-[10px] text-paper-muted dark:text-carbon-muted w-8">
              {paint.brushSize}px
            </span>
          </div>
        )}

        {/* Edge-aware Toggle (Brush only) */}
        {activeTool === 'brush' && (
          <Toggle.Root
            pressed={paint.edgeAware}
            onPressedChange={paint.setEdgeAware}
            title="Only reassign pixels whose source color is close to where the stroke started"
            className="min-h-[26px] px-2 py-0.5 rounded-lg border border-paper-border dark:border-carbon-border font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Edge-aware
          </Toggle.Root>
        )}

        {/* Sample ink mode toggle (preserves BrushToolbar's ink sampler) */}
        {showInkPicker && (
          <Toggle.Root
            pressed={activeTool === 'sample'}
            onPressedChange={(pressed) => paint.handleSelectPaintTool(pressed ? 'sample' : 'brush')}
            title="Sample active ink from the canvas (or Alt-click)"
            className="min-h-[26px] px-2 py-0.5 rounded-lg border border-paper-border dark:border-carbon-border font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-text data-[state=on]:text-paper-bg dark:data-[state=on]:bg-carbon-text dark:data-[state=on]:text-carbon-bg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Sample ink
          </Toggle.Root>
        )}

        {/* Edited Overlay + Clear */}
        <Toggle.Root
          pressed={view.showEditedOverlay}
          onPressedChange={view.setShowEditedOverlay}
          title="Highlight manually painted pixels in cyan"
          className="min-h-[26px] px-2 py-0.5 rounded-lg border border-paper-border dark:border-carbon-border font-semibold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-sky-600 data-[state=on]:text-white data-[state=on]:border-sky-600 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
        >
          Edited{history.editedPixelCount > 0 ? ` (${history.editedPixelCount.toLocaleString()})` : ''}
        </Toggle.Root>

        {history.editedPixelCount > 0 && (
          <button
            type="button"
            onClick={paint.handleClearAllEdits}
            className="min-h-[26px] px-2 py-0.5 rounded-lg border border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 font-semibold hover:bg-red-500/20 cursor-pointer"
          >
            Clear
          </button>
        )}

        {/* Done / Exit paint tool */}
        {activeTool !== 'none' && (
          <button
            type="button"
            onClick={() => ui.selectRailTool('pan')}
            aria-label="Exit paint tool and return to Pan (V)"
            title="Done (V)"
            className="min-w-[26px] min-h-[26px] rounded-lg flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/30 cursor-pointer"
          >
            <IconClose className="w-3.5 h-3.5" />
          </button>
        )}
    </StudioToolOptionsBar>
  );
};
