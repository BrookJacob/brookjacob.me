import { useState, useEffect, type FC } from 'react';
import type { ColorSwatch } from '../../lib/colorMath';
import type { OverprintPlan } from '../../lib/overprint';

export interface PassScrubberProps {
  swatches: ColorSwatch[];
  overprintPlan: OverprintPlan | null;
  currentStep: number;
  totalPasses: number;
  onStepChange: (step: number) => void;
}

export const PassScrubber: FC<PassScrubberProps> = ({
  swatches,
  overprintPlan,
  currentStep,
  totalPasses,
  onStepChange,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (!isPlaying || totalPasses <= 1) {
      setIsPlaying(false);
      return;
    }

    const timer = window.setInterval(() => {
      onStepChange(currentStep >= totalPasses ? 1 : currentStep + 1);
    }, 850);

    return () => window.clearInterval(timer);
  }, [isPlaying, currentStep, totalPasses, onStepChange]);

  const handlePrev = () => {
    setIsPlaying(false);
    onStepChange(Math.max(1, currentStep - 1));
  };

  const handleNext = () => {
    setIsPlaying(false);
    onStepChange(Math.min(totalPasses, currentStep + 1));
  };

  const handleJump = (pass: number) => {
    setIsPlaying(false);
    onStepChange(pass);
  };

  return (
    <div
      aria-label="Reduction Pass Scrubber"
      className="mt-3 p-2.5 rounded-xl border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/15 dark:bg-carbon-border/15 flex flex-wrap items-center justify-between gap-2.5 text-xs min-w-0"
    >
      {/* Transport Controls & Readout */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handlePrev}
          disabled={currentStep <= 1}
          aria-label="Previous pass"
          title="Previous pass"
          className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          ◀
        </button>

        <button
          type="button"
          onClick={() => setIsPlaying((p) => !p)}
          disabled={totalPasses <= 1}
          aria-label={isPlaying ? 'Pause pass animation' : 'Play pass animation'}
          title={isPlaying ? 'Pause' : 'Play through passes'}
          className={`w-7 h-7 inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            isPlaying
              ? 'bg-blue-600 text-white border-blue-600'
              : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
          }`}
        >
          {isPlaying ? '❚❚' : '▶'}
        </button>

        <button
          type="button"
          onClick={handleNext}
          disabled={currentStep >= totalPasses}
          aria-label="Next pass"
          title="Next pass"
          className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          ▶
        </button>

        <span className="ml-1 font-mono font-bold text-paper-text dark:text-carbon-text whitespace-nowrap">
          Pass {currentStep} of {totalPasses}
        </span>
      </div>

      {/* Ink Chips Strip */}
      <div
        role="group"
        aria-label="Jump to print pass"
        className="flex flex-wrap items-center gap-1.5 min-w-0"
      >
        {swatches.map((swatch, idx) => {
          const passNum = swatch.inkPass;
          const isCurrent = passNum === currentStep;
          const isPrinted = passNum <= currentStep;
          const displayHex = overprintPlan?.stack[idx]?.hex ?? swatch.hex;
          const inkHex = overprintPlan?.inks[idx]?.hex ?? swatch.hex;

          return (
            <button
              key={`${passNum}-${swatch.hex}`}
              type="button"
              onClick={() => handleJump(passNum)}
              aria-label={`Jump to Pass ${passNum} (${displayHex.toUpperCase()})`}
              aria-current={isCurrent ? 'step' : undefined}
              title={`Pass ${passNum} • Simulated ${displayHex.toUpperCase()}${
                inkHex.toLowerCase() !== displayHex.toLowerCase()
                  ? ` (Mix Ink ${inkHex.toUpperCase()})`
                  : ''
              }`}
              className={`relative w-6 h-6 rounded-md border transition-all cursor-pointer shrink-0 flex items-center justify-center ${
                isCurrent
                  ? 'ring-2 ring-blue-600 dark:ring-blue-400 ring-offset-1 ring-offset-paper-bg dark:ring-offset-carbon-bg border-black/40 scale-110 z-10'
                  : isPrinted
                  ? 'border-black/25 hover:scale-105'
                  : 'border-dashed border-gray-400/80 opacity-45 hover:opacity-80'
              }`}
              style={{ backgroundColor: displayHex }}
            >
              <span
                className={`text-[9px] font-mono font-bold leading-none px-0.5 rounded ${
                  swatch.lightness > 58 ? 'text-black/80' : 'text-white/90'
                }`}
              >
                {passNum}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
