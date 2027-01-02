/**
 * Standardized Tabbed Inspector, Collapsible Section & Mobile BottomSheet Shell
 *
 * Unified right-hand details pane across all interactive studios:
 *   - Pro mode: sticky 3-4 tab Radix Tabs bar with optional count badges & warning dots
 *   - Simple mode: tab-free focused layout (source + inline Quick Recipes + essentials)
 *   - Mobile/Compact (`isCompact`): Procreate-style BottomSheet with quick-jump tab pills
 *     directly in the peek bar + automatic collapse to `peek` when selecting a canvas tool
 */
import { useEffect, useRef, useState, type FC, type ReactNode } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as Tabs from '@radix-ui/react-tabs';
import { BottomSheet, type SheetSnap } from './BottomSheet';
import type { BoilerplateStudioMode } from './StudioHeader';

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

export interface StudioInspectorTab {
  id: string;
  label: string;
  /** Optional concise label for compact mobile BottomSheet peek pills. */
  shortLabel?: string;
  /** Optional monospace count or badge shown beside tab title. */
  badge?: string | number;
  /** Optional warning/error indicator dot. */
  dotTone?: 'warn' | 'error';
  content: ReactNode;
}

export interface StudioInspectorProps {
  isCompact: boolean;
  ariaLabel: string;
  mobileSummaryTitle?: string;
  mobileSummaryMeta?: string;
  /** Active complexity mode; when 'simple' and `simpleContent` is provided, renders tab-free Simple panel. */
  studioMode?: BoilerplateStudioMode;
  simpleContent?: ReactNode;
  /** Standardized 3-5 sticky tabs for Pro mode (and mobile peek quick-jump pills). */
  tabs?: ReadonlyArray<StudioInspectorTab>;
  defaultTab?: string;
  activeTab?: string;
  onActiveTabChange?: (tabId: string) => void;
  /** Active canvas tool ID — auto-collapses mobile BottomSheet to 'peek' when picking a brush/drawing tool. */
  activeRailTool?: string;
  /** Optional legacy fallback children when tabs are not supplied. */
  children?: ReactNode;
}

export const StudioInspector: FC<StudioInspectorProps> = ({
  isCompact,
  ariaLabel,
  mobileSummaryTitle = 'Inspector',
  mobileSummaryMeta,
  studioMode = 'pro',
  simpleContent,
  tabs,
  defaultTab,
  activeTab: controlledTab,
  onActiveTabChange,
  activeRailTool,
  children,
}) => {
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
  const [uncontrolledTab, setUncontrolledTab] = useState<string>(
    () => (defaultTab && tabs?.some((t) => t.id === defaultTab) ? defaultTab : tabs?.[0]?.id ?? '')
  );
  const prevToolRef = useRef<string | undefined>(activeRailTool);

  const hasTabs = Boolean(tabs && tabs.length > 0);
  const isDenseTabs = (tabs?.length ?? 0) >= 5;
  const resolvedTab = controlledTab ?? (tabs?.some((t) => t.id === uncontrolledTab) ? uncontrolledTab : tabs?.[0]?.id ?? '');

  const handleTabChange = (nextId: string) => {
    setUncontrolledTab(nextId);
    onActiveTabChange?.(nextId);
  };

  // Auto-collapse mobile BottomSheet to peek whenever a non-navigation canvas tool is chosen
  useEffect(() => {
    const prev = prevToolRef.current;
    prevToolRef.current = activeRailTool;
    if (!isCompact || !activeRailTool || prev === activeRailTool) return;
    if (activeRailTool !== 'pan' && activeRailTool !== 'zoom') {
      setSheetSnap('peek');
    }
  }, [isCompact, activeRailTool]);

  const isSimple = studioMode === 'simple' && Boolean(simpleContent);

  const renderedBody = isSimple ? (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4">
      {simpleContent}
    </div>
  ) : hasTabs && tabs ? (
    <Tabs.Root
      value={resolvedTab}
      onValueChange={handleTabChange}
      className="flex flex-col flex-1 min-h-0 min-w-0"
    >
      <Tabs.List
        aria-label={`${ariaLabel} sections`}
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
        className={`grid border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 shrink-0 font-semibold ${
          isDenseTabs ? 'text-[11px]' : 'text-xs'
        }`}
      >
        {tabs.map((tab) => (
          <Tabs.Trigger
            key={tab.id}
            value={tab.id}
            className={`min-h-[36px] pointer-coarse:min-h-[42px] ${
              isDenseTabs ? 'px-1' : 'px-1.5'
            } py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer inline-flex items-center justify-center gap-1 min-w-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent`}
          >
            <span className="truncate">{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== '' && (
              <span
                className={`text-[10px] font-mono text-paper-muted dark:text-carbon-muted shrink-0 ${
                  isDenseTabs ? 'hidden @3xl/studio:inline' : ''
                }`}
              >
                {tab.badge}
              </span>
            )}
            {tab.dotTone && (
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  tab.dotTone === 'error' ? 'bg-red-500' : 'bg-amber-500'
                }`}
              />
            )}
          </Tabs.Trigger>
        ))}
      </Tabs.List>

      {tabs.map((tab) => (
        <Tabs.Content
          key={tab.id}
          value={tab.id}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[max(0.75rem,env(safe-area-inset-bottom))] focus:outline-none data-[state=inactive]:hidden"
        >
          {tab.content}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  ) : (
    children
  );

  if (isCompact) {
    const quickActions =
      !isSimple && hasTabs && tabs ? (
        <div
          role="group"
          aria-label="Quick open inspector tab"
          className="flex items-center gap-1 overflow-x-auto max-w-full"
        >
          {tabs.map((tab) => {
            const isActiveOpen = sheetSnap !== 'peek' && resolvedTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (isActiveOpen) {
                    setSheetSnap('peek');
                  } else {
                    handleTabChange(tab.id);
                    setSheetSnap((prev) => (prev === 'peek' ? 'half' : prev));
                  }
                }}
                className={`min-h-[30px] ${
                  isDenseTabs ? 'px-1.5 text-[10px]' : 'px-2 text-[11px]'
                } py-1 rounded-lg font-semibold cursor-pointer transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  isActiveOpen
                    ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg'
                    : 'bg-paper-border/25 dark:bg-carbon-border/30 text-paper-text dark:text-carbon-text hover:bg-paper-border/40'
                }`}
              >
                <span>{tab.shortLabel ?? tab.label}</span>
                {tab.dotTone && (
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      tab.dotTone === 'error' ? 'bg-red-500' : 'bg-amber-500'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setSheetSnap((prev) => (prev === 'peek' ? 'half' : 'peek'))}
          className="min-h-[30px] px-2.5 py-1 rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 text-[11px] font-semibold text-paper-text dark:text-carbon-text cursor-pointer"
        >
          {sheetSnap === 'peek' ? 'Adjust' : 'Done'}
        </button>
      );

    return (
      <BottomSheet
        snap={sheetSnap}
        onSnapChange={setSheetSnap}
        summary={
          <>
            <span className="truncate">{mobileSummaryTitle}</span>
            {mobileSummaryMeta && (
              <span className="hidden @sm/studio:inline font-mono text-[10px] font-normal text-paper-muted dark:text-carbon-muted truncate">
                {mobileSummaryMeta}
              </span>
            )}
          </>
        }
        quickActions={quickActions}
      >
        <aside aria-label={ariaLabel} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {renderedBody}
        </aside>
      </BottomSheet>
    );
  }

  return (
    <aside
      aria-label={ariaLabel}
      className="flex flex-col shrink-0 min-h-0 min-w-0 h-full w-[288px] @3xl/studio:w-[312px] @5xl/studio:w-[348px] border-l border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden"
    >
      {renderedBody}
    </aside>
  );
};
