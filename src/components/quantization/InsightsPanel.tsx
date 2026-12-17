import type { FC } from 'react';
import type { Insight, InsightActionId } from '../../lib/insights';

export interface InsightsPanelProps {
  insights: Insight[];
  onAction: (actionId: InsightActionId) => void;
  showSpeckOverlay: boolean;
}

export const InsightsPanel: FC<InsightsPanelProps> = ({
  insights,
  onAction,
  showSpeckOverlay,
}) => {
  return (
    <section
      aria-label="Explain This Result"
      className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/10 space-y-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-paper-text dark:text-carbon-text">
            Explain This Result
          </h3>
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
            Deterministic carving and printing notes computed from your current label map and settings.
          </p>
        </div>
      </div>

      {insights.length === 0 ? (
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
          Load or cluster an image to generate printmaking insights.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {insights.map((card) => {
            const borderClass =
              card.severity === 'warn'
                ? 'border-amber-500/50 bg-amber-500/5'
                : card.severity === 'tip'
                ? 'border-blue-500/40 bg-blue-500/5'
                : 'border-paper-border/70 dark:border-carbon-border/70 bg-paper-bg/70 dark:bg-carbon-bg/70';

            const badgeClass =
              card.severity === 'warn'
                ? 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                : card.severity === 'tip'
                ? 'bg-blue-500/20 text-blue-900 dark:text-blue-200'
                : 'bg-paper-border/30 dark:bg-carbon-border/30 text-paper-muted dark:text-carbon-muted';

            const isSpeckActive =
              card.action?.id === 'highlight-specks' && showSpeckOverlay;

            return (
              <article
                key={card.id}
                className={`p-3 rounded-lg border flex flex-col justify-between gap-2 ${borderClass}`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-semibold text-paper-text dark:text-carbon-text leading-snug">
                      {card.title}
                    </h4>
                    <span
                      className={`text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${badgeClass}`}
                    >
                      {card.severity}
                    </span>
                  </div>
                  <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug">
                    {card.body}
                  </p>
                </div>

                {card.action && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => onAction(card.action!.id)}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors motion-reduce:transition-none ${
                        isSpeckActive
                          ? 'bg-fuchsia-600 text-white border-fuchsia-600'
                          : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/20'
                      }`}
                    >
                      {isSpeckActive ? 'Hide speck highlight' : card.action.label}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
