/**
 * Generic one-time dismissible Quick-Start CoachMarks card.
 * Persists dismissal per `storageKey` in localStorage (SSR-safe).
 */
import { useEffect, useState, type FC } from 'react';
import { IconClose } from './StudioIcons';

export interface CoachMarkStep {
  title: string;
  body: string;
}

export interface StudioCoachMarksProps {
  storageKey: string;
  steps: ReadonlyArray<CoachMarkStep>;
  isCompact?: boolean;
}

export const StudioCoachMarks: FC<StudioCoachMarksProps> = ({
  storageKey,
  steps,
  isCompact = false,
}) => {
  const [visible, setVisible] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(storageKey) !== '1') {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, [storageKey]);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(storageKey, '1');
    } catch {
      // Ignore storage quota or private-browsing errors
    }
  };

  if (!visible || steps.length === 0) return null;

  const step = steps[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;

  return (
    <div
      role="region"
      aria-label={`Quick start guide, step ${stepIndex + 1} of ${steps.length}`}
      className={`pointer-events-auto z-[15] absolute w-[min(17.5rem,calc(100%-1.5rem))] rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg/95 dark:bg-carbon-bg/95 backdrop-blur-sm shadow-lg p-3 space-y-2 text-xs text-paper-text dark:text-carbon-text ${
        isCompact ? 'left-3 bottom-[7.25rem]' : 'left-14 bottom-10'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="text-[10px] font-mono uppercase tracking-wider text-paper-accent dark:text-carbon-accent font-semibold">
            Quick start · {stepIndex + 1}/{steps.length}
          </span>
          <h3 className="font-serif text-sm font-bold leading-snug mt-0.5 m-0">{step.title}</h3>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss quick start guide"
          title="Dismiss"
          className="w-6 h-6 rounded-md flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 shrink-0 cursor-pointer"
        >
          <IconClose className="w-3.5 h-3.5" />
        </button>
      </div>

      <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-relaxed m-0">
        {step.body}
      </p>

      <div className="flex items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1" aria-hidden="true">
          {steps.map((s, i) => (
            <span
              key={s.title}
              className={`h-1.5 rounded-full transition-all motion-reduce:transition-none ${
                i === stepIndex
                  ? 'w-4 bg-paper-accent dark:bg-carbon-accent'
                  : 'w-1.5 bg-paper-border dark:bg-carbon-border'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {!isFirst && (
            <button
              type="button"
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
              className="px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border text-[11px] font-semibold hover:bg-paper-border/25 cursor-pointer"
            >
              Back
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isLast) dismiss();
              else setStepIndex((i) => Math.min(steps.length - 1, i + 1));
            }}
            className="px-2.5 py-1 rounded-md bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-[11px] font-semibold hover:opacity-90 cursor-pointer"
          >
            {isLast ? 'Got it' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
};
