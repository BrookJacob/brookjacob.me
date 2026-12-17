import type { FC, ReactNode } from 'react';
import type {
  AdjacencyContrastResult,
  AdjacentContrastPair,
} from '../../lib/labels';

export interface ContrastPanelProps {
  result: AdjacencyContrastResult;
  showContrastOverlay: boolean;
  onToggleContrastOverlay: () => void;
  highlightedPairKey: string | null;
  onHighlightPair: (pair: AdjacentContrastPair | null) => void;
  onMergeBIntoA: (inkA: number, inkB: number) => void;
  onRecolorInk: (inkIndex: number) => void;
  helpSlot?: ReactNode;
}

export const getPairKey = (inkA: number, inkB: number): string =>
  inkA < inkB ? `${inkA}-${inkB}` : `${inkB}-${inkA}`;

export const ContrastPanel: FC<ContrastPanelProps> = ({
  result,
  showContrastOverlay,
  onToggleContrastOverlay,
  highlightedPairKey,
  onHighlightPair,
  onMergeBIntoA,
  onRecolorInk,
  helpSlot,
}) => {
  return (
    <section
      aria-label="Adjacent-Region Contrast Check"
      className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/10 space-y-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <h3 className="font-semibold text-paper-text dark:text-carbon-text">
            Adjacent-Region Contrast
          </h3>
          {helpSlot}
          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold ${
              result.flaggedPairs.some((p) => p.severity === 'error')
                ? 'bg-red-500/15 text-red-800 dark:text-red-300 border border-red-500/30'
                : result.flaggedPairs.length > 0
                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                : 'bg-green-500/15 text-green-800 dark:text-green-300 border border-green-500/30'
            }`}
          >
            {result.summaryText}
          </span>
        </div>

        <button
          type="button"
          aria-pressed={showContrastOverlay}
          onClick={onToggleContrastOverlay}
          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
            showContrastOverlay
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/20'
          }`}
        >
          {showContrastOverlay ? 'Hide boundary overlay' : 'Show weak boundaries on canvas'}
        </button>
      </div>

      {result.flaggedPairs.length === 0 ? (
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
          All adjacent ink pairs with ≥ 0.5% shared boundary have strong perceptual (ΔE2000 ≥ 12) and value (ΔL* ≥ 8) separation.
        </p>
      ) : (
        <div className="space-y-2">
          {result.flaggedPairs.map((pair) => {
            const key = getPairKey(pair.inkA, pair.inkB);
            const isHighlighted = highlightedPairKey === key;
            const isSevere = pair.severity === 'error';

            return (
              <div
                key={key}
                className={`p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2.5 transition-colors ${
                  isHighlighted
                    ? 'ring-2 ring-blue-500 border-blue-500 bg-blue-500/5'
                    : isSevere
                    ? 'border-red-500/40 bg-red-500/5'
                    : 'border-amber-500/40 bg-amber-500/5'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  {/* Two Swatches */}
                  <div className="inline-flex items-center gap-1 shrink-0">
                    <span
                      className="w-5 h-5 rounded border border-black/25 inline-block"
                      style={{ backgroundColor: pair.colorA.hex }}
                      title={`Pass ${pair.inkA + 1}: ${pair.colorA.hex.toUpperCase()}`}
                    />
                    <span className="font-mono text-[11px] font-semibold">
                      P{pair.inkA + 1}
                    </span>
                    <span className="text-paper-muted dark:text-carbon-muted mx-0.5">/</span>
                    <span
                      className="w-5 h-5 rounded border border-black/25 inline-block"
                      style={{ backgroundColor: pair.colorB.hex }}
                      title={`Pass ${pair.inkB + 1}: ${pair.colorB.hex.toUpperCase()}`}
                    />
                    <span className="font-mono text-[11px] font-semibold">
                      P{pair.inkB + 1}
                    </span>
                  </div>

                  {/* Metrics */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono font-semibold ${
                        isSevere
                          ? 'bg-red-600/20 text-red-800 dark:text-red-200'
                          : 'bg-amber-600/20 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      ΔE {pair.deltaE.toFixed(1)}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-paper-border/30 dark:bg-carbon-border/30 font-mono">
                      ΔL* {pair.deltaL.toFixed(1)}
                    </span>
                    <span className="font-mono text-paper-muted dark:text-carbon-muted">
                      {(pair.boundaryShare * 100).toFixed(1)}% edge
                    </span>
                    <span className="text-paper-muted dark:text-carbon-muted">
                      — {pair.reason}
                    </span>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-pressed={isHighlighted}
                    onClick={() => onHighlightPair(isHighlighted ? null : pair)}
                    className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                      isHighlighted
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/20'
                    }`}
                  >
                    {isHighlighted ? 'Highlighting' : 'Highlight'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMergeBIntoA(pair.inkA, pair.inkB)}
                    className="px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-semibold hover:bg-paper-border/20 cursor-pointer"
                    title={`Reassign all Pass ${pair.inkB + 1} pixels to Pass ${pair.inkA + 1} as an undoable edit`}
                  >
                    Merge P{pair.inkB + 1} → P{pair.inkA + 1}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRecolorInk(pair.inkB)}
                    className="px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-semibold hover:bg-paper-border/20 cursor-pointer"
                    title={`Open recolor editor for Pass ${pair.inkB + 1}`}
                  >
                    Recolor
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
