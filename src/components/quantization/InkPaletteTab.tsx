import { useMemo, type FC } from 'react';
import {
  NEAR_DUPLICATE_DELTA_E,
  type ColorSwatch,
  type NearDuplicatePair,
} from '../../lib/colorMath';

export interface InkPaletteTabProps {
  id: string;
  labelledBy: string;
  isActive: boolean;
  swatches: ColorSwatch[];
  currentStep: number;
  nearDuplicatePairs: NearDuplicatePair[];
  onMergeSwatches: (indexA: number, indexB: number) => void;
  onMergeAllNearDuplicates: () => void;
}

export const InkPaletteTab: FC<InkPaletteTabProps> = ({
  id,
  labelledBy,
  isActive,
  swatches,
  currentStep,
  nearDuplicatePairs,
  onMergeSwatches,
  onMergeAllNearDuplicates,
}) => {
  const nearDuplicateHexSet = useMemo(() => {
    const set = new Set<string>();
    for (const pair of nearDuplicatePairs) {
      set.add(pair.swatchA.hex);
      set.add(pair.swatchB.hex);
    }
    return set;
  }, [nearDuplicatePairs]);

  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={!isActive}
      className={isActive ? 'space-y-4 min-w-0' : 'hidden'}
    >
      {nearDuplicatePairs.length > 0 && (
        <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              Near-Duplicate Inks Detected ({nearDuplicatePairs.length} pair{nearDuplicatePairs.length === 1 ? '' : 's'} with ΔE &lt; {NEAR_DUPLICATE_DELTA_E})
            </div>
            {nearDuplicatePairs.length > 1 && swatches.length > 2 && (
              <button
                type="button"
                onClick={onMergeAllNearDuplicates}
                className="px-2.5 py-1 rounded text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer shrink-0"
              >
                Merge All Similar
              </button>
            )}
          </div>
          <p className="text-[11px] text-amber-900/80 dark:text-amber-200/80">
            Separating nearly identical inks wastes a reduction carve. Merge a pair to combine their regions into one pass:
          </p>
          <div className="flex flex-col gap-1.5">
            {nearDuplicatePairs.map((pair) => (
              <div
                key={`${pair.swatchA.hex}-${pair.swatchB.hex}`}
                className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-amber-500/30 bg-paper-bg/80 dark:bg-carbon-bg/80"
              >
                <div className="flex items-center gap-2 flex-wrap font-mono text-[11px]">
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-3.5 h-3.5 rounded border border-black/20 inline-block shrink-0"
                      style={{ backgroundColor: pair.swatchA.hex }}
                    />
                    <span>Pass {pair.swatchA.inkPass} ({pair.swatchA.hex.toUpperCase()})</span>
                  </span>
                  <span className="text-paper-muted dark:text-carbon-muted">+</span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-3.5 h-3.5 rounded border border-black/20 inline-block shrink-0"
                      style={{ backgroundColor: pair.swatchB.hex }}
                    />
                    <span>Pass {pair.swatchB.inkPass} ({pair.swatchB.hex.toUpperCase()})</span>
                  </span>
                  <span className="text-[10px] font-sans font-semibold text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded bg-amber-500/15">
                    ΔE {pair.deltaE.toFixed(1)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onMergeSwatches(pair.indexA, pair.indexB)}
                  disabled={swatches.length <= 2}
                  className="px-2.5 py-1 rounded text-[11px] font-semibold border border-amber-600/50 text-amber-900 dark:text-amber-200 hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                >
                  Merge
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 min-w-0">
        {swatches.map((swatch) => {
          const isNearDup = nearDuplicateHexSet.has(swatch.hex);
          return (
            <div
              key={swatch.hex}
              className={`p-3 rounded-lg border text-xs flex flex-col items-center transition-all min-w-0 ${
                swatch.inkPass <= currentStep
                  ? isNearDup
                    ? 'border-amber-500/70 bg-amber-500/5'
                    : 'border-paper-text/40 dark:border-carbon-text/40 bg-paper-border/10 dark:bg-carbon-border/10'
                  : 'opacity-40 border-dashed border-gray-400'
              }`}
            >
              <div
                className="w-full h-12 rounded border shadow-inner mb-2 relative flex items-center justify-center gap-1"
                style={{ backgroundColor: swatch.hex }}
              >
                {swatch.isPinned && (
                  <span className="text-[10px] font-mono uppercase tracking-wider bg-black/60 text-white rounded px-1.5 py-0.5" title="User Pinned Locked Ink">
                    Pinned
                  </span>
                )}
                {isNearDup && (
                  <span className="text-[10px] font-mono uppercase tracking-wider bg-amber-600/90 text-white rounded px-1.5 py-0.5" title={`Close to another ink (ΔE < ${NEAR_DUPLICATE_DELTA_E})`}>
                    Similar
                  </span>
                )}
              </div>
              <span className="font-mono font-bold uppercase flex items-center gap-1">
                {swatch.hex}
              </span>
              <span className="text-[10px] text-paper-muted dark:text-carbon-muted">
                Pass {swatch.inkPass} • L*: {Math.round(swatch.lightness)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
