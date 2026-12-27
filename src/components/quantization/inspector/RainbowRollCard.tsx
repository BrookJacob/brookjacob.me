/**
 * RainbowRollCard
 *
 * Inline control card inside LayersTab for an active split-fountain / rainbow
 * roll gradient. Adjusts angle, direction reversal, interpolation space,
 * spatial bounds, and stop spacing in the fast render tier (instant repaint,
 * undoable via StudioSnapshot).
 */
import { useRef, useState, type FC, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  buildCssGradientPreview,
  buildCssGradientPreviewFromStops,
  DEFAULT_BLEND_SOFTNESS,
  formatPassRangeLabel,
  MIN_BAND_WIDTH_SHARE,
  type CompiledRainbowRoll,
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
  compiled?: CompiledRainbowRoll;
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
  {
    value: 'bands',
    label: 'Bands',
    title: 'Represent each color band’s measured length along the gradient (with draggable seams)',
  },
  { value: 'auto', label: 'Auto', title: 'Place color stops at each layer’s centroid' },
  { value: 'even', label: 'Even', title: 'Distribute color stops uniformly' },
];

export const RainbowRollCard: FC<RainbowRollCardProps> = ({
  roll,
  rollNumber,
  members,
  compiled,
  isExpanded,
  onToggleExpand,
  onUpdate,
  onAutoDetectAngle,
  onRemove,
  onRecolorMember,
}) => {
  const rampRef = useRef<HTMLDivElement>(null);
  const [draggingSeamIdx, setDraggingSeamIdx] = useState<number | null>(null);

  const passIndices = members.map((m) => m.index);
  const rangeLabel = formatPassRangeLabel(passIndices);
  const hasCompiledStops = Boolean(compiled && compiled.stops.length > 0);

  const directionalCss = hasCompiledStops
    ? buildCssGradientPreviewFromStops(compiled!.stops, roll.angle, roll.colorSpace)
    : buildCssGradientPreview(members, roll.angle, roll.reversed, roll.colorSpace);
  const horizontalCss = hasCompiledStops
    ? buildCssGradientPreviewFromStops(compiled!.stops, 90, roll.colorSpace)
    : buildCssGradientPreview(members, 90, roll.reversed, roll.colorSpace);

  const memberById = new Map<string, RainbowRollMember>();
  for (const m of members) memberById.set(m.inkId, m);

  const resolvedBands = compiled?.bands ?? [];
  const isBandsMode = roll.stopSpacing === 'bands';
  const blendSoftness = roll.blendSoftness ?? DEFAULT_BLEND_SOFTNESS;
  const hasManualBandWeights = Boolean(roll.bandWeights && Object.keys(roll.bandWeights).length > 0);

  // Visual stop chip order matches compiled band order when available
  const orderedChips: Array<{ member: RainbowRollMember; widthPct: number | null }> =
    resolvedBands.length === members.length
      ? resolvedBands
          .map((band) => {
            const member = memberById.get(band.inkId);
            if (!member) return null;
            return {
              member,
              widthPct: isBandsMode ? Math.round(band.widthShare * 100) : null,
            };
          })
          .filter((item): item is { member: RainbowRollMember; widthPct: number | null } => item !== null)
      : (roll.reversed ? [...members].reverse() : members).map((member) => ({
          member,
          widthPct: null,
        }));

  const hexSummary = orderedChips.map((c) => c.member.hex.toUpperCase()).join(' → ');

  const commitSeamPosition = (seamIdx: number, nextPos: number) => {
    if (resolvedBands.length < 2 || seamIdx < 0 || seamIdx >= resolvedBands.length - 1) return;
    const leftBand = resolvedBands[seamIdx];
    const rightBand = resolvedBands[seamIdx + 1];
    const minPos = leftBand.start + MIN_BAND_WIDTH_SHARE;
    const maxPos = rightBand.end - MIN_BAND_WIDTH_SHARE;
    if (maxPos <= minPos) return;

    const clamped = Math.max(minPos, Math.min(maxPos, nextPos));
    const nextWeights: Record<string, number> = {};
    for (let i = 0; i < resolvedBands.length; i++) {
      const band = resolvedBands[i];
      let share = band.widthShare;
      if (i === seamIdx) {
        share = clamped - band.start;
      } else if (i === seamIdx + 1) {
        share = band.end - clamped;
      }
      nextWeights[band.inkId] = Math.round(Math.max(MIN_BAND_WIDTH_SHARE, share) * 10000) / 10000;
    }

    onUpdate({ bandWeights: nextWeights }, `RAINBOW_ROLL_BANDS_${roll.id}`);
  };

  const updateSeamFromClientX = (seamIdx: number, clientX: number) => {
    const el = rampRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    commitSeamPosition(seamIdx, ratio);
  };

  const handleSeamPointerDown = (seamIdx: number, e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingSeamIdx(seamIdx);
    updateSeamFromClientX(seamIdx, e.clientX);
  };

  const handleSeamPointerMove = (seamIdx: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingSeamIdx !== seamIdx) return;
    e.stopPropagation();
    updateSeamFromClientX(seamIdx, e.clientX);
  };

  const handleSeamPointerUp = (seamIdx: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingSeamIdx !== seamIdx) return;
    e.stopPropagation();
    setDraggingSeamIdx(null);
  };

  const handleSeamKeyDown = (seamIdx: number, e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (seamIdx < 0 || seamIdx >= resolvedBands.length - 1) return;
    const step = e.shiftKey ? 0.05 : 0.01;
    const curPos = resolvedBands[seamIdx].end;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      commitSeamPosition(seamIdx, curPos - step);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      commitSeamPosition(seamIdx, curPos + step);
    }
  };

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
          {/* Horizontal Ramp Preview Strip (with draggable seam handles in Bands mode) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                <span>Rainbow Roll Ramp</span>
                <HelpTip topic="rainbowRoll" />
              </span>
              <div className="inline-flex items-center gap-1">
                {isBandsMode && hasManualBandWeights && (
                  <button
                    type="button"
                    onClick={() => onUpdate({ bandWeights: undefined })}
                    title="Reset band widths back to auto-measured sky lengths"
                    className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border text-[10px] font-semibold text-paper-accent dark:text-carbon-accent hover:bg-paper-accent/10 cursor-pointer transition-colors"
                  >
                    Auto widths
                  </button>
                )}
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
            </div>
            <div className="relative py-1">
              <div
                ref={rampRef}
                role="img"
                aria-label={`Gradient stops: ${hexSummary}`}
                className="relative h-4 w-full rounded-md border border-black/25 shadow-2xs select-none"
                style={{ background: horizontalCss, forcedColorAdjust: 'none' }}
              >
                {isBandsMode &&
                  resolvedBands.length >= 2 &&
                  resolvedBands.slice(0, -1).map((band, seamIdx) => {
                    const nextBand = resolvedBands[seamIdx + 1];
                    const posPct = band.end * 100;
                    const minPct = Math.round((band.start + MIN_BAND_WIDTH_SHARE) * 100);
                    const maxPct = Math.round((nextBand.end - MIN_BAND_WIDTH_SHARE) * 100);
                    const active = draggingSeamIdx === seamIdx;
                    return (
                      <div
                        key={`${band.inkId}-${nextBand.inkId}`}
                        role="slider"
                        tabIndex={0}
                        aria-label={`Band seam between Pass ${band.passIndex + 1} and Pass ${nextBand.passIndex + 1}`}
                        aria-valuemin={minPct}
                        aria-valuemax={maxPct}
                        aria-valuenow={Math.round(posPct)}
                        title={`Drag to adjust Pass ${band.passIndex + 1} / Pass ${nextBand.passIndex + 1} width (${Math.round(posPct)}%)`}
                        onPointerDown={(e) => handleSeamPointerDown(seamIdx, e)}
                        onPointerMove={(e) => handleSeamPointerMove(seamIdx, e)}
                        onPointerUp={(e) => handleSeamPointerUp(seamIdx, e)}
                        onPointerCancel={() => setDraggingSeamIdx(null)}
                        onKeyDown={(e) => handleSeamKeyDown(seamIdx, e)}
                        style={{ left: `${posPct}%` }}
                        className="absolute -inset-y-1.5 -ml-2 w-4 flex items-center justify-center cursor-ew-resize touch-none group focus:outline-none z-10"
                      >
                        <span
                          aria-hidden="true"
                          className={`w-1.5 h-5 rounded-full border border-black/60 bg-white shadow-sm transition-transform ${
                            active
                              ? 'scale-125 ring-2 ring-paper-accent dark:ring-carbon-accent'
                              : 'group-hover:scale-110 group-focus-visible:ring-2 group-focus-visible:ring-paper-accent dark:group-focus-visible:ring-carbon-accent'
                          }`}
                        />
                      </div>
                    );
                  })}
              </div>
            </div>
            {isBandsMode && resolvedBands.length >= 2 && (
              <p className="text-[10px] text-paper-muted dark:text-carbon-muted m-0 leading-tight">
                Drag handles on the ramp to adjust color band lengths.
              </p>
            )}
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
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-paper-muted dark:text-carbon-muted">
                Fit
              </span>
              <div role="group" aria-label="Gradient spatial bounds" className="inline-flex rounded-md border border-paper-border dark:border-carbon-border overflow-hidden">
                {BOUNDS_OPTIONS.map((opt) => {
                  const active = roll.boundsMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      title={opt.title}
                      onClick={() => onUpdate({ boundsMode: opt.value })}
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

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-paper-muted dark:text-carbon-muted">
                Stops
              </span>
              <div role="group" aria-label="Gradient stop spacing" className="inline-flex rounded-md border border-paper-border dark:border-carbon-border overflow-hidden">
                {SPACING_OPTIONS.map((opt) => {
                  const active = roll.stopSpacing === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      title={opt.title}
                      onClick={() => onUpdate({ stopSpacing: opt.value })}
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

            {isBandsMode && (
              <SliderField
                label="Seam Blend"
                value={blendSoftness}
                min={0}
                max={100}
                valueDisplay={`${blendSoftness}%`}
                onChange={(nextSoftness) =>
                  onUpdate({ blendSoftness: nextSoftness }, `RAINBOW_ROLL_BLEND_${roll.id}`)
                }
              />
            )}
          </div>

          {/* Clickable Stop Chips (jump to recolor any stop ink; shows band % in Bands mode) */}
          <div className="flex items-center gap-1 flex-wrap pt-0.5">
            {orderedChips.map(({ member: m, widthPct }) => (
              <button
                key={m.inkId}
                type="button"
                onClick={() => onRecolorMember(m.inkId)}
                title={`Click to recolor Pass ${m.index + 1} (${m.hex.toUpperCase()})${
                  widthPct !== null ? ` · ${widthPct}% of roll length` : ''
                }`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:border-paper-accent dark:hover:border-carbon-accent text-[10px] font-mono text-paper-text dark:text-carbon-text cursor-pointer"
              >
                <span
                  className="w-2.5 h-2.5 rounded-xs border border-black/25 shrink-0"
                  style={{ backgroundColor: m.hex, forcedColorAdjust: 'none' }}
                />
                <span>P{m.index + 1}</span>
                {widthPct !== null && (
                  <span className="text-paper-muted dark:text-carbon-muted">{widthPct}%</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
