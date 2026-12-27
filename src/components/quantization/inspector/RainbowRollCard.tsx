/**
 * RainbowRollCard
 *
 * Inline control card inside LayersTab for an active split-fountain / rainbow
 * roll gradient. Adjusts angle, direction reversal, interpolation space,
 * spatial bounds, and stop spacing in the fast render tier (instant repaint,
 * undoable via StudioSnapshot).
 */
import type { FC } from 'react';
import {
  buildCssGradientPreview,
  formatPassRangeLabel,
  type GradientBoundsMode,
  type GradientColorSpace,
  type GradientStopSpacing,
  type RainbowRoll,
} from '../../../lib/rainbowRoll';
import { SliderField } from '../../studios/shared/SliderField';
import { HelpTip } from '../HelpTip';
import { IconClose, IconSwap } from '../../studios/shared/StudioIcons';

export interface RainbowRollMember {
  inkId: string;
  index: number;
  hex: string;
}

export interface RainbowRollCardProps {
  roll: RainbowRoll;
  rollNumber: number;
  members: RainbowRollMember[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onUpdate: (patch: Partial<Omit<RainbowRoll, 'id'>>, coalesceKey?: string | null) => void;
  onAutoDetectAngle: () => void;
  onRemove: () => void;
  onRecolorMember: (inkId: string) => void;
}

const ANGLE_PRESETS: Array<{ label: string; angle: number; title: string }> = [
  { label: '↓', angle: 180, title: 'Top to bottom (180°)' },
  { label: '↑', angle: 0, title: 'Bottom to top (0°)' },
  { label: '→', angle: 90, title: 'Left to right (90°)' },
  { label: '←', angle: 270, title: 'Right to left (270°)' },
  { label: '↘', angle: 135, title: 'Diagonal top-left to bottom-right (135°)' },
];

const COLOR_SPACE_OPTIONS: Array<{ value: GradientColorSpace; label: string }> = [
  { value: 'oklab', label: 'OKLab' },
  { value: 'lab', label: 'CIELAB' },
  { value: 'srgb', label: 'sRGB' },
];

const BOUNDS_OPTIONS: Array<{ value: GradientBoundsMode; label: string; title: string }> = [
  { value: 'region', label: 'Region', title: 'Fit gradient cleanly to the selected layers’ pixels' },
  { value: 'canvas', label: 'Full block', title: 'Span gradient edge-to-edge across the entire print' },
];

const SPACING_OPTIONS: Array<{ value: GradientStopSpacing; label: string; title: string }> = [
  { value: 'auto', label: 'Auto', title: 'Place color stops at each layer’s natural centroid' },
  { value: 'even', label: 'Even', title: 'Distribute color stops uniformly' },
];

export const RainbowRollCard: FC<RainbowRollCardProps> = ({
  roll,
  rollNumber,
  members,
  isExpanded,
  onToggleExpand,
  onUpdate,
  onAutoDetectAngle,
  onRemove,
  onRecolorMember,
}) => {
  const passIndices = members.map((m) => m.index);
  const rangeLabel = formatPassRangeLabel(passIndices);
  const directionalCss = buildCssGradientPreview(
    members,
    roll.angle,
    roll.reversed,
    roll.colorSpace
  );
  const horizontalCss = buildCssGradientPreview(members, 90, roll.reversed, roll.colorSpace);

  const orderedMembers = roll.reversed ? [...members].reverse() : members;
  const hexSummary = orderedMembers.map((m) => m.hex.toUpperCase()).join(' → ');

  return (
    <div
      role="region"
      aria-label={`Rainbow Roll ${rollNumber}: ${rangeLabel}`}
      className="rounded-xl border border-paper-accent/45 dark:border-carbon-accent/45 bg-paper-accent/[0.04] dark:bg-carbon-accent/[0.06] overflow-hidden"
    >
      {/* Header Row */}
      <div className="flex items-center gap-2 px-2.5 py-2">
        {/* Live directional square swatch */}
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-md border border-black/25 shadow-2xs shrink-0"
          style={{ background: directionalCss, forcedColorAdjust: 'none' }}
          title={`Direction ${roll.angle}° · ${hexSummary}`}
        />

        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={isExpanded}
          className="flex-1 min-w-0 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent rounded"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] font-semibold text-paper-text dark:text-carbon-text truncate">
              Gradient · {rangeLabel}
            </span>
            <span
              aria-hidden="true"
              className={`text-[10px] text-paper-muted dark:text-carbon-muted transition-transform motion-reduce:transition-none shrink-0 ${
                isExpanded ? 'rotate-180' : ''
              }`}
            >
              ▾
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
            <span>{roll.angle}°</span>
            <span>·</span>
            <span className="uppercase">{roll.colorSpace}</span>
            <span>·</span>
            <span>{roll.boundsMode === 'region' ? 'Region' : 'Block'}</span>
          </div>
        </button>

        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove rainbow roll for ${rangeLabel}`}
          title="Dissolve gradient back to solid passes"
          className="w-6 h-6 rounded flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
        >
          <IconClose className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Expanded Controls */}
      {isExpanded && (
        <div className="px-2.5 pb-2.5 pt-1.5 border-t border-paper-border/60 dark:border-carbon-border/60 space-y-2.5 text-xs">
          {/* Horizontal Ramp Preview Strip */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                <span>Rainbow Roll Ramp</span>
                <HelpTip topic="rainbowRoll" />
              </span>
              <button
                type="button"
                onClick={() => onUpdate({ reversed: !roll.reversed })}
                aria-pressed={roll.reversed}
                title="Reverse gradient color order"
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
                  roll.reversed
                    ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/15 text-paper-accent dark:text-carbon-accent'
                    : 'border-paper-border dark:border-carbon-border text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                }`}
              >
                <IconSwap className="w-3 h-3" />
                <span>Reverse</span>
              </button>
            </div>
            <div
              role="img"
              aria-label={`Gradient stops: ${hexSummary}`}
              className="h-3.5 w-full rounded-md border border-black/25 shadow-2xs"
              style={{ background: horizontalCss, forcedColorAdjust: 'none' }}
            />
          </div>

          {/* Direction / Angle Slider + Quick Presets */}
          <div className="space-y-1.5">
            <SliderField
              label="Direction"
              value={roll.angle}
              min={0}
              max={360}
              valueDisplay={`${roll.angle}°`}
              onChange={(angle) => onUpdate({ angle }, `RAINBOW_ROLL_ANGLE_${roll.id}`)}
            />
            <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Angle presets">
              <button
                type="button"
                onClick={onAutoDetectAngle}
                title="Auto-detect direction from selected layers' pixel positions"
                className="px-2 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer"
              >
                Auto
              </button>
              {ANGLE_PRESETS.map((preset) => {
                const active = roll.angle === preset.angle;
                return (
                  <button
                    key={preset.angle}
                    type="button"
                    onClick={() => onUpdate({ angle: preset.angle })}
                    aria-pressed={active}
                    title={preset.title}
                    className={`min-w-[24px] px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'border-paper-text dark:border-carbon-text bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg'
                        : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Blend Space */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-paper-muted dark:text-carbon-muted">
              Blend
            </span>
            <div role="group" aria-label="Gradient interpolation space" className="inline-flex rounded-md border border-paper-border dark:border-carbon-border overflow-hidden">
              {COLOR_SPACE_OPTIONS.map((opt) => {
                const active = roll.colorSpace === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdate({ colorSpace: opt.value })}
                    className={`px-2 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg'
                        : 'bg-paper-bg dark:bg-carbon-bg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Fit + Stop Spacing */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <span className="block text-[10px] font-medium text-paper-muted dark:text-carbon-muted">
                Fit
              </span>
              <div role="group" aria-label="Gradient spatial bounds" className="grid grid-cols-2 rounded-md border border-paper-border dark:border-carbon-border overflow-hidden">
                {BOUNDS_OPTIONS.map((opt) => {
                  const active = roll.boundsMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      title={opt.title}
                      onClick={() => onUpdate({ boundsMode: opt.value })}
                      className={`px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors truncate ${
                        active
                          ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg'
                          : 'bg-paper-bg dark:bg-carbon-bg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <span className="block text-[10px] font-medium text-paper-muted dark:text-carbon-muted">
                Stops
              </span>
              <div role="group" aria-label="Gradient stop spacing" className="grid grid-cols-2 rounded-md border border-paper-border dark:border-carbon-border overflow-hidden">
                {SPACING_OPTIONS.map((opt) => {
                  const active = roll.stopSpacing === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      title={opt.title}
                      onClick={() => onUpdate({ stopSpacing: opt.value })}
                      className={`px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors truncate ${
                        active
                          ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg'
                          : 'bg-paper-bg dark:bg-carbon-bg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Clickable Stop Chips (jump to recolor any stop ink) */}
          <div className="flex items-center gap-1 flex-wrap pt-0.5">
            {orderedMembers.map((m) => (
              <button
                key={m.inkId}
                type="button"
                onClick={() => onRecolorMember(m.inkId)}
                title={`Click to recolor Pass ${m.index + 1} (${m.hex.toUpperCase()})`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:border-paper-accent dark:hover:border-carbon-accent text-[10px] font-mono text-paper-text dark:text-carbon-text cursor-pointer"
              >
                <span
                  className="w-2.5 h-2.5 rounded-xs border border-black/25 shrink-0"
                  style={{ backgroundColor: m.hex, forcedColorAdjust: 'none' }}
                />
                <span>P{m.index + 1}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
