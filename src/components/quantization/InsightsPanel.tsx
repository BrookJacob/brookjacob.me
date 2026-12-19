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
    <section aria-label="Explain This Result" className="space-y-2.5 text-xs min-w-0">
      <div>
        <h3 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
          Insights
        </h3>
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted mt-0.5 mb-0 leading-snug">
          Carving and printing notes from your current layers.
        </p>
      </div>

      {insights.length === 0 ? (
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
          Load or cluster an image to generate printmaking insights.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {insights.map((card) => {
            const borderClass =
              card.severity === 'warn'
                ? 'border-amber-500/45 bg-amber-500/5'
                : card.severity === 'tip'
                ? 'border-paper-accent/40 dark:border-carbon-accent/40 bg-paper-accent/5 dark:bg-carbon-accent/10'
                : 'border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15';

            const badgeClass =
              card.severity === 'warn'
                ? 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                : card.severity === 'tip'
                ? 'bg-paper-accent/15 dark:bg-carbon-accent/20 text-paper-accent dark:text-carbon-accent'
                : 'bg-paper-border/40 dark:bg-carbon-border/40 text-paper-muted dark:text-carbon-muted';

            const isSpeckActive =
              card.action?.id === 'highlight-specks' && showSpeckOverlay;

            return (
              <article
                key={card.id}
                className={`p-2.5 rounded-lg border space-y-1.5 min-w-0 ${borderClass}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-semibold text-xs text-paper-text dark:text-carbon-text leading-snug m-0">
                    {card.title}
                  </h4>
                  <span
                    className={`text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${badgeClass}`}
                  >
                    {card.severity}
                  </span>
                </div>
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-relaxed m-0">
                  {card.body}
                </p>

                {card.action && (
                  <button
                    type="button"
                    onClick={() => onAction(card.action!.id)}
                    className={`w-full min-h-[30px] px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors motion-reduce:transition-none ${
                      isSpeckActive
                        ? 'bg-fuchsia-600 text-white border-fuchsia-600'
                        : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
                    }`}
                  >
                    {isSpeckActive ? 'Hide speck highlight' : card.action.label}
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
