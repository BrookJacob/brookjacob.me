import { memo, type FC } from 'react';
import type { LayerDiminishingReturnsAnalysis } from '../../lib/pastelTypesAndComposite';

export interface LayerDiminishingReturnsChartProps {
  analysis: LayerDiminishingReturnsAnalysis;
  currentLayers: number;
  isToothFillView: boolean;
  onSelectLayers: (layers: number) => void;
  onToggleToothFillView: () => void;
}

const CHART_W = 280;
const CHART_H = 110;
const PAD_L = 24;
const PAD_R = 24;
const PAD_T = 16;
const PAD_B = 22;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;

export const LayerDiminishingReturnsChart: FC<LayerDiminishingReturnsChartProps> = memo(
  ({ analysis, currentLayers, isToothFillView, onSelectLayers, onToggleToothFillView }) => {
    const { points, capacity, recommendedLayers, recommendationReason, washAppliedAfterLayer } =
      analysis;
    if (points.length === 0) return null;

    const count = points.length;
    const colW = PLOT_W / count;
    const barW = Math.max(8, Math.min(20, colW * 0.56));
    const maxGain = Math.max(
      2,
      ...points.map((pt) => Math.max(0, pt.marginalDeltaEGain))
    );
    // Reserve ~14% below baseline when any layer turns negative (muddying)
    const hasNegative = points.some((pt) => pt.marginalDeltaEGain < -0.05);
    const baselineY = hasNegative ? PAD_T + PLOT_H * 0.86 : PAD_T + PLOT_H;
    const gainPlotH = baselineY - PAD_T;

    const maxFillScale = Math.max(120, ...points.map((pt) => pt.meanToothFillPct + 8));
    const fillToY = (fillPct: number): number =>
      PAD_T + PLOT_H - (Math.min(maxFillScale, Math.max(0, fillPct)) / maxFillScale) * PLOT_H;
    const capLineY = fillToY(100);

    const colCenterX = (idx: number): number => PAD_L + (idx + 0.5) * colW;

    // Sweet-spot band in plot coordinates
    const sweetStartIdx = Math.max(0, capacity.sweetSpotRange[0] - 1);
    const sweetEndIdx = Math.min(count - 1, capacity.sweetSpotRange[1] - 1);
    const sweetX = PAD_L + sweetStartIdx * colW;
    const sweetW = Math.max(0, (sweetEndIdx - sweetStartIdx + 1) * colW);

    // X coordinate right after the underpainting wash layer (between washLayer and washLayer + 1)
    const washDividerX =
      washAppliedAfterLayer !== null && washAppliedAfterLayer >= 1 && washAppliedAfterLayer <= count
        ? PAD_L + washAppliedAfterLayer * colW
        : null;

    const fillPolyline = points
      .map((pt, idx) => `${colCenterX(idx).toFixed(1)},${fillToY(pt.meanToothFillPct).toFixed(1)}`)
      .join(' ');

    const activePoint =
      points.find((pt) => pt.layer === currentLayers) ?? points[points.length - 1];
    const isOverCapacity =
      currentLayers > Math.ceil(capacity.effectiveLayers) ||
      (activePoint?.cloggedAreaPct ?? 0) >= 30;

    return (
      <div className="p-2.5 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 dark:bg-carbon-border/10 space-y-2 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold leading-tight truncate">
              Diminishing Returns Curve
            </div>
            <div className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted truncate">
              {capacity.substrateLabel} · {capacity.sweetSpotRange[0]}–{capacity.sweetSpotRange[1]} layer sweet spot
            </div>
          </div>
          {currentLayers !== recommendedLayers && (
            <button
              type="button"
              onClick={() => onSelectLayers(recommendedLayers)}
              className="px-2 py-0.5 rounded border border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-semibold hover:bg-emerald-500/20 shrink-0 cursor-pointer"
              title={`Jump to recommended ${recommendedLayers} layers`}
            >
              Use L{recommendedLayers}
            </button>
          )}
        </div>

        <svg
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          role="img"
          aria-label={`Diminishing returns across ${count} pastel layers on ${capacity.substrateLabel}. Recommended stopping point: layer ${recommendedLayers}. Current layer: ${currentLayers}.`}
          className="w-full h-auto block select-none overflow-visible"
        >
          {/* Substrate healthy sweet-spot band */}
          {sweetW > 0 && (
            <rect
              x={sweetX}
              y={PAD_T}
              width={sweetW}
              height={PLOT_H}
              rx={3}
              className="fill-emerald-500/10 dark:fill-emerald-400/10"
            />
          )}

          {/* 100% tooth capacity ceiling */}
          <line
            x1={PAD_L}
            x2={CHART_W - PAD_R}
            y1={capLineY}
            y2={capLineY}
            strokeDasharray="3 2.5"
            className="stroke-amber-500/75 dark:stroke-amber-400/75"
            strokeWidth={1}
          />
          <text
            x={CHART_W - PAD_R + 2}
            y={capLineY + 3}
            className="fill-amber-600 dark:fill-amber-400 font-mono text-[7.5px]"
          >
            Full
          </text>

          {/* Zero baseline */}
          <line
            x1={PAD_L}
            x2={CHART_W - PAD_R}
            y1={baselineY}
            y2={baselineY}
            className="stroke-paper-border dark:stroke-carbon-border"
            strokeWidth={1}
          />

          {/* Y-axis tiny labels */}
          <text
            x={PAD_L - 3}
            y={PAD_T + 4}
            textAnchor="end"
            className="fill-paper-muted dark:fill-carbon-muted font-mono text-[7.5px]"
          >
            +ΔE
          </text>
          <text
            x={PAD_L - 3}
            y={baselineY + 3}
            textAnchor="end"
            className="fill-paper-muted dark:fill-carbon-muted font-mono text-[7.5px]"
          >
            0
          </text>

          {/* Per-layer marginal gain bars */}
          {points.map((pt, idx) => {
            const cx = colCenterX(idx);
            const isSelected = pt.layer === currentLayers;
            const isRec = pt.layer === recommendedLayers;
            const gain = pt.marginalDeltaEGain;
            const barH =
              gain >= 0
                ? Math.max(1.5, (gain / maxGain) * gainPlotH)
                : Math.min(PAD_T + PLOT_H - baselineY, (Math.abs(gain) / maxGain) * gainPlotH);
            const barY = gain >= 0 ? baselineY - barH : baselineY;
            const barFillClass =
              gain < 0
                ? 'fill-rose-500/80 dark:fill-rose-400/80'
                : pt.layer <= recommendedLayers
                  ? isSelected
                    ? 'fill-blue-600 dark:fill-blue-400'
                    : 'fill-blue-500/65 dark:fill-blue-400/60'
                  : isSelected
                    ? 'fill-slate-500 dark:fill-slate-400'
                    : 'fill-slate-400/45 dark:fill-slate-500/45';

            return (
              <g
                key={pt.layer}
                onClick={() => onSelectLayers(pt.layer)}
                className="cursor-pointer"
              >
                <title>
                  {`Layer ${pt.layer} (${pt.label}): ${gain >= 0 ? '+' : ''}${gain.toFixed(2)} ΔE gain · ${pt.fidelityPct.toFixed(0)}% match · ${pt.meanToothFillPct.toFixed(0)}% tooth fill (${pt.cloggedAreaPct.toFixed(0)}% clogged)`}
                </title>
                {/* Invisible full-column click target + active highlight */}
                <rect
                  x={PAD_L + idx * colW + 1}
                  y={PAD_T - 2}
                  width={Math.max(4, colW - 2)}
                  height={PLOT_H + 4}
                  rx={3}
                  className={
                    isSelected
                      ? 'fill-blue-500/12 dark:fill-blue-400/15 stroke-blue-500/50 dark:stroke-blue-400/50'
                      : 'fill-transparent hover:fill-paper-border/25 dark:hover:fill-carbon-border/25'
                  }
                  strokeWidth={isSelected ? 1 : 0}
                />
                <rect
                  x={cx - barW / 2}
                  y={barY}
                  width={barW}
                  height={barH}
                  rx={2}
                  className={barFillClass}
                />
                {isRec && (
                  <circle
                    cx={cx}
                    cy={PAD_T - 6}
                    r={2.8}
                    className="fill-emerald-600 dark:fill-emerald-400"
                  />
                )}
                <text
                  x={cx}
                  y={CHART_H - 5}
                  textAnchor="middle"
                  className={`font-mono text-[8.5px] ${
                    isSelected
                      ? 'fill-paper-text dark:fill-carbon-text font-bold'
                      : 'fill-paper-muted dark:fill-carbon-muted'
                  }`}
                >
                  {pt.layer}
                </text>
              </g>
            );
          })}

          {/* Early wet underpainting wash marker */}
          {washDividerX !== null && (
            <g pointerEvents="none">
              <line
                x1={washDividerX}
                x2={washDividerX}
                y1={PAD_T - 3}
                y2={PAD_T + PLOT_H}
                strokeDasharray="2.5 2"
                className="stroke-sky-500/85 dark:stroke-sky-400/85"
                strokeWidth={1.25}
              />
              <text
                x={washDividerX}
                y={PAD_T - 5.5}
                textAnchor="middle"
                className="fill-sky-600 dark:fill-sky-400 font-mono text-[7px] font-semibold"
              >
                Wash
              </text>
            </g>
          )}

          {/* Overlaid Tooth Fill % polyline */}
          <polyline
            fill="none"
            points={fillPolyline}
            className="stroke-amber-600 dark:stroke-amber-400"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {points.map((pt, idx) => {
            const cx = colCenterX(idx);
            const cy = fillToY(pt.meanToothFillPct);
            const isSelected = pt.layer === currentLayers;
            const isClogged = pt.meanToothFillPct >= 95 || pt.cloggedAreaPct >= 30;
            return (
              <circle
                key={`dot-${pt.layer}`}
                cx={cx}
                cy={cy}
                r={isSelected ? 3.2 : 2.1}
                className={
                  isClogged
                    ? 'fill-rose-500 stroke-paper-bg dark:stroke-carbon-bg'
                    : 'fill-amber-500 stroke-paper-bg dark:stroke-carbon-bg'
                }
                strokeWidth={1}
                pointerEvents="none"
              />
            );
          })}
        </svg>

        {/* Legend */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[9.5px] font-mono text-paper-muted dark:text-carbon-muted">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-blue-500/75 inline-block" />
            Gain (+ΔE)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-amber-500 inline-block" />
            Tooth Fill %
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
            Rec (L{recommendedLayers})
          </span>
          {washAppliedAfterLayer !== null && (
            <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
              <span className="w-0.5 h-2.5 bg-sky-500 inline-block" />
              Wash @L{washAppliedAfterLayer}
            </span>
          )}
        </div>

        {/* Active layer numeric readout */}
        {activePoint && (
          <div
            className={`px-2 py-1.5 rounded border text-[10px] font-mono space-y-0.5 ${
              isOverCapacity
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'border-paper-border/70 dark:border-carbon-border/70 bg-paper-bg/60 dark:bg-carbon-bg/60 text-paper-text dark:text-carbon-text'
            }`}
          >
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span>
                L{activePoint.layer} · {activePoint.label}
              </span>
              <span>
                {activePoint.marginalDeltaEGain >= 0 ? '+' : ''}
                {activePoint.marginalDeltaEGain.toFixed(1)} ΔE ({activePoint.fidelityPct.toFixed(0)}% match)
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-paper-muted dark:text-carbon-muted">
              <span>
                Tooth fill: {activePoint.meanToothFillPct.toFixed(0)}% · Grip: {activePoint.avgGripPct.toFixed(0)}%
              </span>
              <span>{activePoint.cloggedAreaPct.toFixed(0)}% clogged</span>
            </div>
          </div>
        )}

        <p className="text-[10px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
          {recommendationReason}
        </p>

        {/* Keyboard-accessible quick layer & heatmap toggle bar */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-0.5" role="group" aria-label="Select layer count">
            {points.slice(0, 8).map((pt) => (
              <button
                key={pt.layer}
                type="button"
                aria-pressed={pt.layer === currentLayers}
                onClick={() => onSelectLayers(pt.layer)}
                className={`w-5 h-5 rounded text-[9.5px] font-mono cursor-pointer transition-colors ${
                  pt.layer === currentLayers
                    ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-bold'
                    : pt.layer === recommendedLayers
                      ? 'border border-emerald-500/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                      : 'text-paper-muted dark:text-carbon-muted hover:bg-paper-border/30 dark:hover:bg-carbon-border/30'
                }`}
              >
                {pt.layer}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onToggleToothFillView}
            className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer transition-colors shrink-0 ${
              isToothFillView
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                : 'border-paper-border dark:border-carbon-border hover:bg-paper-border/20 dark:hover:bg-carbon-border/20'
            }`}
          >
            {isToothFillView ? 'Hide Heatmap' : 'Tooth Fill Map'}
          </button>
        </div>
      </div>
    );
  }
);
