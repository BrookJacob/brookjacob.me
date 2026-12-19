/**
 * PassTransport
 *
 * Compact Prev / Play-Pause / Next transport buttons matching the original
 * PassScrubber playback behavior (850ms per pass, loops back to Pass 1).
 */
import type { FC } from 'react';
import { useStudio } from '../state/useStudio';
import { IconPause, IconPlay, IconStepBack, IconStepForward } from '../../studios/shared/StudioIcons';

export interface PassTransportProps {
  showLabel?: boolean;
}

export const PassTransport: FC<PassTransportProps> = ({ showLabel = false }) => {
  const { passes } = useStudio();
  const { currentStep, totalPasses, isPlayingPasses, togglePlayPasses, stopPlayPasses, setCurrentStep } =
    passes;

  const canPlay = totalPasses > 1;

  const handlePrev = () => {
    stopPlayPasses();
    setCurrentStep(Math.max(1, currentStep - 1));
  };

  const handleNext = () => {
    stopPlayPasses();
    setCurrentStep(Math.min(totalPasses, currentStep + 1));
  };

  return (
    <div
      role="group"
      aria-label="Reduction pass playback"
      className="inline-flex items-center gap-1 shrink-0"
    >
      <button
        type="button"
        onClick={handlePrev}
        disabled={currentStep <= 1}
        aria-label="Previous pass"
        title="Previous pass"
        className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
      >
        <IconStepBack className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        onClick={togglePlayPasses}
        disabled={!canPlay}
        aria-pressed={isPlayingPasses}
        aria-label={isPlayingPasses ? 'Pause pass playback' : 'Play through passes'}
        title={isPlayingPasses ? 'Pause' : 'Play through passes'}
        className={`h-7 inline-flex items-center justify-center gap-1 rounded-md border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
          showLabel ? 'px-2.5 text-[11px] font-semibold' : 'w-7'
        } ${
          isPlayingPasses
            ? 'bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg border-paper-accent dark:border-carbon-accent'
            : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
        }`}
      >
        {isPlayingPasses ? (
          <IconPause className="w-3.5 h-3.5" />
        ) : (
          <IconPlay className="w-3.5 h-3.5" />
        )}
        {showLabel && <span>{isPlayingPasses ? 'Pause' : 'Play'}</span>}
      </button>

      <button
        type="button"
        onClick={handleNext}
        disabled={currentStep >= totalPasses}
        aria-label="Next pass"
        title="Next pass"
        className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
      >
        <IconStepForward className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
