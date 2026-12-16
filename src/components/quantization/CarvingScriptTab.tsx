import type { FC } from 'react';
import type { ColorSwatch } from '../../lib/colorMath';

export interface CarvingScriptTabProps {
  id: string;
  labelledBy: string;
  isActive: boolean;
  swatches: ColorSwatch[];
}

export const CarvingScriptTab: FC<CarvingScriptTabProps> = ({ id, labelledBy, isActive, swatches }) => {
  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={!isActive}
      className={isActive ? 'bg-paper-bg dark:bg-carbon-bg p-4 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-mono leading-relaxed space-y-3 min-w-0 overflow-x-auto' : 'hidden'}
    >
      <div className="text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wider">
        --- AUTOMATED REDUCTION CARVING INSTRUCTIONS ---
      </div>
      <div>Organized by CIELAB Lightness L* (Lightest to Darkest).</div>

      <div className="p-2 bg-yellow-500/10 border border-yellow-500/30 rounded text-yellow-800 dark:text-yellow-200">
        <strong>Step 0 (Initial Highlight Carve):</strong><br />
        Carve away all paper-white highlight areas on the un-inked linoleum block before printing Pass 1.
      </div>

      {swatches.map((swatch, idx) => (
        <div key={swatch.hex} className="p-2 border border-paper-border dark:border-carbon-border rounded flex items-center justify-between min-w-0 gap-2">
          <div className="min-w-0">
            <strong>Step {idx + 1}: Print Ink Pass {swatch.inkPass} ({swatch.hex}){swatch.isPinned ? ' [Pinned Ink]' : ''}</strong>
            <div className="text-[11px] text-paper-muted dark:text-carbon-muted font-sans mt-0.5">
              {idx < swatches.length - 1
                ? `After printing, carve away all regions that should remain ${swatch.hex} on paper.`
                : 'Final pass completed! Lock in final dark outlines and detail cuts.'}
            </div>
          </div>
          <div className="w-6 h-6 rounded border shrink-0" style={{ backgroundColor: swatch.hex }} />
        </div>
      ))}
    </div>
  );
};
