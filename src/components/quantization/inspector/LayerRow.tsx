/**
 * LayerRow
 *
 * Single reduction pass row inside LayersTab (Photoshop-style layer list,
 * last pass on top). Supports pass scrubbing, active paint ink selection,
 * visibility toggle (eye), solo toggle (S), Radix Popover recolor editor,
 * near-duplicate merge indicator, and pixel replacement menu.
 */
import { useEffect, useState, type FC } from 'react';
import * as Popover from '@radix-ui/react-popover';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { isValidHexColor, type Ink } from '../../../lib/color';
import type { NearDuplicatePair } from '../../../lib/colorMath';
import { IconEye, IconEyeOff, IconMore, IconWarn } from '../../studios/shared/StudioIcons';

export interface LayerRowProps {
  ink: Ink;
  index: number;
  totalCount: number;
  isCompact?: boolean;
  displayHex: string;
  inkHex: string;
  coveragePct: number;
  isSelected: boolean;
  isRangeSelected: boolean;
  hasAnyRangeSelection: boolean;
  rainbowRollBadge?: { label: string; gradientCss: string } | null;
  isAboveStep: boolean;
  isHidden: boolean;
  isSolo: boolean;
  isDimmedBySolo: boolean;
  reachError: number;
  similarPairs: NearDuplicatePair[];
  isPopoverOpen: boolean;
  onPopoverOpenChange: (open: boolean) => void;
  onSelect: (shiftKey: boolean) => void;
  onToggleRangeSelect: (shiftKey: boolean) => void;
  onToggleHidden: () => void;
  onToggleSolo: () => void;
  onSetOverride: (hex: string | null) => void;
  onMergeWith: (otherIndex: number) => void;
  onReplaceInto: (toIndex: number) => void;
  otherLayers: { index: number; label: string; hex: string }[];
}

export const LayerRow: FC<LayerRowProps> = ({
  ink,
  index,
  isCompact = false,
  displayHex,
  inkHex,
  coveragePct,
  isSelected,
  isRangeSelected,
  hasAnyRangeSelection,
  rainbowRollBadge = null,
  isAboveStep,
  isHidden,
  isSolo,
  isDimmedBySolo,
  reachError,
  similarPairs,
  isPopoverOpen,
  onPopoverOpenChange,
  onSelect,
  onToggleRangeSelect,
  onToggleHidden,
  onToggleSolo,
  onSetOverride,
  onMergeWith,
  onReplaceInto,
  otherLayers,
}) => {
  const [hexDraft, setHexDraft] = useState(displayHex.toUpperCase());

  useEffect(() => {
    setHexDraft(displayHex.toUpperCase());
  }, [displayHex, isPopoverOpen]);

  const isOverprintAdjusted = inkHex.toUpperCase() !== displayHex.toUpperCase();
  const isUnused = coveragePct <= 0;
  const isOverridden = Boolean(ink.overrideColor);
  const visuallyDimmed = isHidden || isDimmedBySolo || isAboveStep;

  return (
    <div
      role="listitem"
      className={`group flex items-center gap-1 px-1.5 py-1.5 rounded-lg border transition-colors ${
        isRangeSelected
          ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/15 dark:bg-carbon-accent/20'
          : isSelected
          ? 'border-paper-accent/70 dark:border-carbon-accent/70 bg-paper-accent/10 dark:bg-carbon-accent/15'
          : 'border-transparent hover:border-paper-border dark:hover:border-carbon-border hover:bg-paper-border/15 dark:hover:bg-carbon-border/20'
      } ${visuallyDimmed ? 'opacity-55' : ''}`}
    >
      {/* Range Selection Checkbox (for creating rainbow roll gradients) */}
      <input
        type="checkbox"
        checked={isRangeSelected}
        onChange={() => {}}
        onClick={(e) => {
          e.stopPropagation();
          onToggleRangeSelect(e.shiftKey);
        }}
        aria-label={`Select Pass ${index + 1} for gradient range`}
        title="Select pass for gradient (Shift-click to select range)"
        className={`w-3.5 h-3.5 accent-paper-accent dark:accent-carbon-accent rounded cursor-pointer shrink-0 transition-opacity focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
          hasAnyRangeSelection || isRangeSelected
            ? 'opacity-100'
            : 'opacity-45 group-hover:opacity-100'
        }`}
      />

      {/* Visibility (Eye) Toggle */}
      <button
        type="button"
        onClick={onToggleHidden}
        aria-pressed={isHidden}
        aria-label={isHidden ? `Show Pass ${index + 1}` : `Hide Pass ${index + 1}`}
        title={isHidden ? 'Show layer' : 'Hide layer'}
        className={`w-6 h-6 rounded flex items-center justify-center shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
          isHidden
            ? 'text-paper-muted/70 dark:text-carbon-muted/70 bg-paper-border/30 dark:bg-carbon-border/30'
            : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/30'
        }`}
      >
        {isHidden ? <IconEyeOff className="w-3.5 h-3.5" /> : <IconEye className="w-3.5 h-3.5" />}
      </button>

      {/* Swatch + Recolor Popover */}
      <Popover.Root open={isPopoverOpen} onOpenChange={onPopoverOpenChange}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`Recolor Pass ${index + 1} (${displayHex.toUpperCase()})`}
            title={`Click to recolor Pass ${index + 1}${isOverridden ? ' (custom override)' : ''}`}
            className="relative w-7 h-7 rounded-md border border-black/25 shadow-2xs shrink-0 overflow-hidden cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            style={{ backgroundColor: displayHex, forcedColorAdjust: 'none' }}
          >
            {isOverprintAdjusted && (
              <span
                aria-hidden="true"
                className="absolute bottom-0 right-0 w-3 h-3 border-t border-l border-black/30"
                style={{ backgroundColor: inkHex }}
                title={`Mixed ink: ${inkHex.toUpperCase()}`}
              />
            )}
            {isOverridden && (
              <span
                aria-hidden="true"
                className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-white ring-1 ring-black/40"
              />
            )}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side={isCompact ? 'bottom' : 'left'}
            align="center"
            sideOffset={10}
            collisionPadding={12}
            className="z-[100] w-56 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-3 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-paper-text dark:text-carbon-text">
                Recolor Pass {index + 1}
              </span>
              {isOverridden && (
                <button
                  type="button"
                  onClick={() => onSetOverride(null)}
                  className="text-[11px] font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="color"
                value={isValidHexColor(displayHex) ? displayHex : '#888888'}
                aria-label={`Color picker for Pass ${index + 1}`}
                onChange={(e) => onSetOverride(e.target.value)}
                className="w-9 h-8 rounded border border-paper-border dark:border-carbon-border bg-transparent cursor-pointer shrink-0 p-0.5"
              />
              <input
                type="text"
                value={hexDraft}
                maxLength={7}
                aria-label={`Hex code for Pass ${index + 1}`}
                onChange={(e) => {
                  const val = e.target.value;
                  setHexDraft(val);
                  if (isValidHexColor(val)) onSetOverride(val);
                }}
                onBlur={() => {
                  if (isValidHexColor(hexDraft)) onSetOverride(hexDraft);
                  else setHexDraft(displayHex.toUpperCase());
                }}
                className="w-full px-2 py-1.5 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono text-xs text-paper-text dark:text-carbon-text focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent"
              />
            </div>

            {isOverprintAdjusted && (
              <p className="text-[10px] text-paper-muted dark:text-carbon-muted m-0 font-mono">
                Target {displayHex.toUpperCase()} · Ink {inkHex.toUpperCase()}
              </p>
            )}
            <p className="text-[10px] text-paper-muted dark:text-carbon-muted m-0 leading-snug">
              Repaints instantly without re-clustering.
            </p>
            <Popover.Arrow className="fill-paper-border dark:fill-carbon-border" />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {/* Main row button: selects active paint ink + scrubs to this pass (Shift-click selects range) */}
      <button
        type="button"
        onClick={(e) => onSelect(e.shiftKey)}
        className="flex-1 min-w-0 text-left px-1 py-0.5 rounded cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs font-semibold text-paper-text dark:text-carbon-text truncate">
            Pass {index + 1}
          </span>
          {rainbowRollBadge && (
            <span
              className="inline-flex items-center gap-1 text-[9px] font-mono uppercase px-1 py-0.25 rounded border border-paper-accent/40 dark:border-carbon-accent/40 bg-paper-accent/10 dark:bg-carbon-accent/15 text-paper-text dark:text-carbon-text shrink-0"
              title={`Part of ${rainbowRollBadge.label}`}
            >
              <span
                aria-hidden="true"
                className="w-2.5 h-1.5 rounded-[2px] border border-black/20"
                style={{ background: rainbowRollBadge.gradientCss, forcedColorAdjust: 'none' }}
              />
              <span>Roll</span>
            </span>
          )}
          {ink.isPinned && (
            <span
              className="text-[9px] font-mono uppercase px-1 rounded bg-paper-border/40 dark:bg-carbon-border/40 text-paper-muted dark:text-carbon-muted shrink-0"
              title="Pinned target color"
            >
              Pin
            </span>
          )}
          {similarPairs.length > 0 && (
            <span
              className="inline-flex items-center text-amber-600 dark:text-amber-400 shrink-0"
              title={`Similar to ${similarPairs.length} other ink${similarPairs.length === 1 ? '' : 's'} — open menu to merge`}
            >
              <IconWarn className="w-3 h-3" />
            </span>
          )}
          {reachError >= 4 && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0"
              title={`Overprint reach error ΔE ${reachError.toFixed(1)}`}
            />
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
          <span>{displayHex.toUpperCase()}</span>
          <span>·</span>
          <span className={isUnused ? 'text-amber-700 dark:text-amber-400 font-semibold' : ''}>
            {isUnused ? '0%' : `${coveragePct.toFixed(1)}%`}
          </span>
        </div>
      </button>

      {/* Solo Toggle */}
      <button
        type="button"
        onClick={onToggleSolo}
        aria-pressed={isSolo}
        aria-label={isSolo ? `Exit solo Pass ${index + 1}` : `Solo Pass ${index + 1}`}
        title={isSolo ? 'Exit solo' : 'Solo this pass on paper'}
        className={`w-6 h-6 rounded text-[10px] font-mono font-bold flex items-center justify-center shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
          isSolo
            ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg'
            : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/30'
        }`}
      >
        S
      </button>

      {/* Overflow Actions Menu */}
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={`Actions for Pass ${index + 1}`}
            title="More layer actions"
            className="w-6 h-6 rounded flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/30 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            <IconMore className="w-3.5 h-3.5" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            collisionPadding={12}
            className="z-[100] w-52 max-h-72 overflow-y-auto rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-1 text-xs"
          >
            <DropdownMenu.Item
              onSelect={() => onPopoverOpenChange(true)}
              className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none"
            >
              Recolor ink…
            </DropdownMenu.Item>
            {isOverridden && (
              <DropdownMenu.Item
                onSelect={() => onSetOverride(null)}
                className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none"
              >
                Reset custom color
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item
              onSelect={onToggleHidden}
              className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none"
            >
              {isHidden ? 'Show layer' : 'Hide layer'}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={onToggleSolo}
              className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none"
            >
              {isSolo ? 'Exit solo' : 'Solo layer'}
            </DropdownMenu.Item>

            {similarPairs.length > 0 && (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />
                {similarPairs.map((pair) => {
                  const otherIdx = pair.indexA === index ? pair.indexB : pair.indexA;
                  return (
                    <DropdownMenu.Item
                      key={`${pair.indexA}-${pair.indexB}`}
                      onSelect={() => onMergeWith(otherIdx)}
                      className="px-2.5 py-1.5 rounded-lg cursor-pointer text-amber-800 dark:text-amber-300 hover:bg-amber-500/15 focus:bg-amber-500/15 focus:outline-none"
                    >
                      Merge with Pass {otherIdx + 1} (ΔE {pair.deltaE.toFixed(1)})
                    </DropdownMenu.Item>
                  );
                })}
              </>
            )}

            {otherLayers.length > 0 && (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />
                <DropdownMenu.Label className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                  Reassign pixels to…
                </DropdownMenu.Label>
                {otherLayers.slice(0, 8).map((target) => (
                  <DropdownMenu.Item
                    key={target.index}
                    onSelect={() => onReplaceInto(target.index)}
                    className="px-2.5 py-1.5 rounded-lg cursor-pointer text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 focus:outline-none flex items-center gap-2"
                  >
                    <span
                      className="w-3 h-3 rounded-xs border border-black/20 shrink-0"
                      style={{ backgroundColor: target.hex }}
                    />
                    <span>{target.label}</span>
                  </DropdownMenu.Item>
                ))}
              </>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
};
