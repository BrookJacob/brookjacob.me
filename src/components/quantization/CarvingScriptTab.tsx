import type { FC } from 'react';
import type { ColorSwatch } from '../../lib/colorMath';
import {
  REACH_ERROR_WARNING_DELTA_E,
  type OverprintPlan,
} from '../../lib/overprint';

export interface CarvingScriptTabProps {
  id: string;
  labelledBy: string;
  isActive: boolean;
  swatches: ColorSwatch[];
  overprintPlan: OverprintPlan | null;
}

export const CarvingScriptTab: FC<CarvingScriptTabProps> = ({
  id,
  labelledBy,
  isActive,
  swatches,
  overprintPlan,
}) => {
  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={!isActive}
      className={
        isActive
          ? 'bg-paper-bg dark:bg-carbon-bg p-4 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-mono leading-relaxed space-y-3 min-w-0 overflow-x-auto'
          : 'hidden'
      }
    >
      <div className="text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wider">
        --- AUTOMATED REDUCTION CARVING INSTRUCTIONS ---
      </div>
      <div>Organized by CIELAB Lightness L* (Lightest to Darkest).</div>

      <div className="p-2 bg-yellow-500/10 border border-yellow-500/30 rounded text-yellow-800 dark:text-yellow-200">
        <strong>Step 0 (Initial Highlight Carve):</strong>
        <br />
        Carve away all paper highlight areas ({overprintPlan?.paper.hex.toUpperCase() ?? '#FAF8F5'}) on the un-inked linoleum block before printing Pass 1.
      </div>

      {swatches.map((swatch, idx) => {
        const inkHex = (overprintPlan?.inks[idx]?.hex ?? swatch.inkHex ?? swatch.hex).toUpperCase();
        const simHex = (overprintPlan?.stack[idx]?.hex ?? swatch.hex).toUpperCase();
        const targetHex = swatch.hex.toUpperCase();
        const reachErr = overprintPlan?.reachError[idx] ?? 0;
        const isOverprintAdjusted = inkHex !== targetHex;

        return (
          <div
            key={`${swatch.inkPass}-${swatch.hex}`}
            className="p-2.5 border border-paper-border dark:border-carbon-border rounded flex items-center justify-between min-w-0 gap-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <strong>
                  Step {idx + 1}: Print Ink Pass {swatch.inkPass} ({inkHex})
                  {swatch.isPinned ? ' [Pinned Target]' : ''}
                </strong>
                {reachErr >= REACH_ERROR_WARNING_DELTA_E && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-600/15 text-red-700 dark:text-red-300 border border-red-500/30">
                    Clamped ΔE {reachErr.toFixed(1)}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-paper-muted dark:text-carbon-muted font-sans mt-0.5">
                {idx < swatches.length - 1
                  ? `After printing ink ${inkHex}, carve away all regions that should remain ${simHex} on paper.`
                  : `Final pass completed! Lock in final dark outlines and detail cuts (ink ${inkHex}).`}
                {isOverprintAdjusted && (
                  <span className="block text-[10px] mt-0.5 opacity-85">
                    Target {targetHex} → Overprint result {simHex}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <div
                className="w-6 h-6 rounded border border-black/20"
                style={{ backgroundColor: inkHex }}
                title={`Mix ink: ${inkHex}`}
              />
              {isOverprintAdjusted && (
                <div
                  className="w-6 h-6 rounded border border-black/20"
                  style={{ backgroundColor: simHex }}
                  title={`Simulated overprint: ${simHex}`}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
