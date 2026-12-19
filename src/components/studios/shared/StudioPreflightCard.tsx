/**
 * Standardized Preflight & Warnings Card for boilerplate studios.
 * Renders key-value monospace metrics plus severity-styled alert rows.
 */
import type { FC } from 'react';
import { IconWarn } from './StudioIcons';

export interface PreflightMetric {
  label: string;
  value: string;
  tone?: 'default' | 'warn' | 'error';
}

export interface PreflightWarning {
  id: string;
  message: string;
  severity: 'warn' | 'error' | 'info';
}

export interface StudioPreflightCardProps {
  metrics: ReadonlyArray<PreflightMetric>;
  warnings?: ReadonlyArray<PreflightWarning>;
}

export const StudioPreflightCard: FC<StudioPreflightCardProps> = ({
  metrics,
  warnings = [],
}) => (
  <div className="space-y-2">
    {metrics.length > 0 && (
      <div className="p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/15 dark:bg-carbon-border/20 text-[11px] font-mono space-y-1">
        {metrics.map((m) => (
          <div key={m.label} className="flex justify-between gap-2">
            <span className="text-paper-muted dark:text-carbon-muted">{m.label}</span>
            <span
              className={
                m.tone === 'error'
                  ? 'text-red-600 dark:text-red-400 font-bold'
                  : m.tone === 'warn'
                  ? 'text-amber-600 dark:text-amber-400 font-bold'
                  : 'font-semibold text-paper-text dark:text-carbon-text'
              }
            >
              {m.value}
            </span>
          </div>
        ))}
      </div>
    )}

    {warnings.map((w) => (
      <div
        key={w.id}
        role="status"
        className={`flex items-start gap-2 px-2.5 py-2 rounded-lg border text-[11px] leading-snug ${
          w.severity === 'error'
            ? 'border-red-500/45 bg-red-500/10 text-red-900 dark:text-red-200'
            : w.severity === 'warn'
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            : 'border-blue-500/35 bg-blue-500/10 text-blue-900 dark:text-blue-200'
        }`}
      >
        <IconWarn className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>{w.message}</span>
      </div>
    ))}
  </div>
);
