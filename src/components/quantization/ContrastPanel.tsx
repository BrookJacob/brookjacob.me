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
  const hasErrors = result.flaggedPairs.some((p) => p.severity === 'error');
  const hasWarnings = result.flaggedPairs.length > 0;

  return (
    <section
      aria-label="Adjacent-Region Contrast Check"
      className="space-y-2.5 text-xs min-w-0"
    >
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 min-w-0">
            <h3 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0 truncate">
              Edge Contrast
            </h3>
            {helpSlot}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold shrink-0 ${
              hasErrors
                ? 'bg-red-500/15 text-red-800 dark:text-red-300 border border-red-500/30'
                : hasWarnings
                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                : 'bg-green-500/15 text-green-800 dark:text-green-300 border border-green-500/30'
            }`}
          >
            {result.flaggedPairs.length === 0
              ? 'All clear'
              : `${result.flaggedPairs.length} weak (${(result.flaggedEdgeShare * 100).toFixed(1)}%)`}
          </span>
        </div>

        <button
          type="button"
          aria-pressed={showContrastOverlay}
          onClick={onToggleContrastOverlay}
          className={`w-full min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
            showContrastOverlay
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
          }`}
        >
          {showContrastOverlay ? 'Hide weak boundaries' : 'Show weak boundaries'}
        </button>
      </div>

      {result.flaggedPairs.length === 0 ? (
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-relaxed m-0">
          All adjacent pairs with ≥ 0.5% shared edge have strong separation (ΔE ≥ 12, ΔL* ≥ 8).
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {result.flaggedPairs.map((pair) => {
            const key = getPairKey(pair.inkA, pair.inkB);
            const isHighlighted = highlightedPairKey === key;
            const isSevere = pair.severity === 'error';

            return (
              <div
                key={key}
                className={`p-2.5 rounded-lg border space-y-2 transition-colors min-w-0 ${
                  isHighlighted
                    ? 'ring-2 ring-paper-accent dark:ring-carbon-accent border-paper-accent dark:border-carbon-accent bg-paper-accent/5 dark:bg-carbon-accent/10'
                    : isSevere
                    ? 'border-red-500/40 bg-red-500/5'
                    : 'border-amber-500/40 bg-amber-500/5'
                }`}
              >
                {/* Pair Header: Swatches + Delta Badges */}
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 shrink-0">
                    <span
                      className="w-4 h-4 rounded-xs border border-black/25 inline-block"
                      style={{ backgroundColor: pair.colorA.hex }}
                      title={`Pass ${pair.inkA + 1}: ${pair.colorA.hex.toUpperCase()}`}
                    />
                    <span className="font-mono text-[11px] font-semibold">P{pair.inkA + 1}</span>
                    <span className="text-paper-muted dark:text-carbon-muted">/</span>
                    <span
                      className="w-4 h-4 rounded-xs border border-black/25 inline-block"
                      style={{ backgroundColor: pair.colorB.hex }}
                      title={`Pass ${pair.inkB + 1}: ${pair.colorB.hex.toUpperCase()}`}
                    />
                    <span className="font-mono text-[11px] font-semibold">P{pair.inkB + 1}</span>
                  </div>

                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold shrink-0 ${
                      isSevere
                        ? 'bg-red-600/20 text-red-800 dark:text-red-200'
                        : 'bg-amber-600/20 text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    ΔE {pair.deltaE.toFixed(1)}
                  </span>
                </div>

                {/* Metrics & Reason */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                  <span>ΔL* {pair.deltaL.toFixed(1)}</span>
                  <span>·</span>
                  <span>{(pair.boundaryShare * 100).toFixed(1)}% edge</span>
                  <span className="font-sans text-[11px]">{pair.reason}</span>
                </div>

                {/* Actions Row */}
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    aria-pressed={isHighlighted}
                    onClick={() => onHighlightPair(isHighlighted ? null : pair)}
                    className={`min-h-[28px] px-1.5 py-1 rounded-md border text-[10px] font-semibold cursor-pointer truncate ${
                      isHighlighted
                        ? 'bg-paper-text text-paper-bg border-paper-text dark:bg-carbon-text dark:text-carbon-bg dark:border-carbon-text'
                        : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
                    }`}
                  >
                    {isHighlighted ? 'Active' : 'Find'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMergeBIntoA(pair.inkA, pair.inkB)}
                    className="min-h-[28px] px-1.5 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer truncate"
                    title={`Reassign all Pass ${pair.inkB + 1} pixels to Pass ${pair.inkA + 1}`}
                  >
                    Merge
                  </button>
                  <button
                    type="button"
                    onClick={() => onRecolorInk(pair.inkB)}
                    className="min-h-[28px] px-1.5 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer truncate"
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
