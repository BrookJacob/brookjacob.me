/**
 * Reusable collapsible Accordion Section & responsive Inspector/BottomSheet shell.
 */
import { useState, type FC, type ReactNode } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import { BottomSheet, type SheetSnap } from './BottomSheet';

export interface StudioSectionProps {
  value: string;
  title: string;
  badge?: string;
  children: ReactNode;
}

export const StudioSection: FC<StudioSectionProps> = ({ value, title, badge, children }) => (
  <Accordion.Item
    value={value}
    className="border-b border-paper-border/70 dark:border-carbon-border/70"
  >
    <Accordion.Header className="m-0">
      <Accordion.Trigger className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/15 dark:hover:bg-carbon-border/20 cursor-pointer group focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent">
        <span>{title}</span>
        <span className="inline-flex items-center gap-1.5">
          {badge && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-paper-border/30 dark:bg-carbon-border/30 text-paper-muted dark:text-carbon-muted font-normal">
              {badge}
            </span>
          )}
          <span
            aria-hidden="true"
            className="text-[10px] text-paper-muted dark:text-carbon-muted transition-transform motion-reduce:transition-none group-data-[state=open]:rotate-180"
          >
            ▾
          </span>
        </span>
      </Accordion.Trigger>
    </Accordion.Header>
    <Accordion.Content className="px-3 pb-3.5 pt-1 space-y-3">{children}</Accordion.Content>
  </Accordion.Item>
);

export interface StudioInspectorProps {
  isCompact: boolean;
  ariaLabel: string;
  mobileSummaryTitle?: string;
  mobileSummaryMeta?: string;
  children: ReactNode;
}

export const StudioInspector: FC<StudioInspectorProps> = ({
  isCompact,
  ariaLabel,
  mobileSummaryTitle = 'Inspector',
  mobileSummaryMeta,
  children,
}) => {
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');

  if (isCompact) {
    return (
      <BottomSheet
        snap={sheetSnap}
        onSnapChange={setSheetSnap}
        summary={
          <>
            <span>{mobileSummaryTitle}</span>
            {mobileSummaryMeta && (
              <span className="font-mono text-[10px] font-normal text-paper-muted dark:text-carbon-muted truncate">
                {mobileSummaryMeta}
              </span>
            )}
          </>
        }
        quickActions={
          <button
            type="button"
            onClick={() => setSheetSnap((prev) => (prev === 'peek' ? 'half' : 'peek'))}
            className="min-h-[30px] px-2.5 py-1 rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 text-[11px] font-semibold text-paper-text dark:text-carbon-text cursor-pointer"
          >
            {sheetSnap === 'peek' ? 'Adjust' : 'Done'}
          </button>
        }
      >
        <aside aria-label={ariaLabel} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {children}
        </aside>
      </BottomSheet>
    );
  }

  return (
    <aside
      aria-label={ariaLabel}
      className="flex flex-col shrink-0 min-h-0 min-w-0 h-full w-[288px] @3xl/studio:w-[312px] @5xl/studio:w-[348px] border-l border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden"
    >
      {children}
    </aside>
  );
};
