/**
 * Inspector
 *
 * Right sidebar on desktop/inline-desktop (@2xl/studio+), stacked below the
 * canvas on narrow containers (upgraded to swipe-up BottomSheet in Phase 5).
 *
 * Simple mode renders SimplePanel (no tabs).
 * Pro mode renders Radix Tabs: Adjust | Layers | Carve.
 */
import type { FC } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { NEAR_DUPLICATE_DELTA_E } from '../../../lib/colorMath';
import { useStudio } from '../state/useStudio';
import type { InspectorTab } from '../state/types';
import { SimplePanel } from '../inspector/SimplePanel';
import { AdjustTab } from '../inspector/AdjustTab';
import { LayersTab } from '../inspector/LayersTab';
import { CarveTab } from '../inspector/CarveTab';

export const Inspector: FC = () => {
  const { ui, worker, analysis } = useStudio();
  const { swatches, nearDuplicatePairs } = worker;
  const warningCount = analysis.contrastResult.flaggedPairs.length;

  return (
    <aside
      aria-label="Studio inspector"
      className="flex flex-col shrink-0 min-h-0 min-w-0 max-h-[44%] @2xl/studio:max-h-none @2xl/studio:h-full @2xl/studio:w-[272px] @3xl/studio:w-[296px] @5xl/studio:w-[320px] border-t @2xl/studio:border-t-0 @2xl/studio:border-l border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden"
    >
      {ui.studioMode === 'simple' ? (
        <SimplePanel />
      ) : (
        <Tabs.Root
          value={ui.inspectorTab}
          onValueChange={(next) => {
            if (next === 'adjust' || next === 'layers' || next === 'carve') {
              ui.setInspectorTab(next as InspectorTab);
            }
          }}
          className="flex flex-col flex-1 min-h-0 min-w-0"
        >
          <Tabs.List
            aria-label="Inspector sections"
            className="grid grid-cols-3 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 shrink-0 text-xs font-semibold"
          >
            <Tabs.Trigger
              value="adjust"
              className="min-h-[36px] px-2 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              Adjust
            </Tabs.Trigger>
            <Tabs.Trigger
              value="layers"
              className="min-h-[36px] px-2 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer inline-flex items-center justify-center gap-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <span>Layers</span>
              <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                {swatches.length}
              </span>
              {nearDuplicatePairs.length > 0 && (
                <span
                  aria-label={`${nearDuplicatePairs.length} near-duplicate ink pair${nearDuplicatePairs.length === 1 ? '' : 's'}`}
                  title={`${nearDuplicatePairs.length} near-duplicate ink pair(s) (ΔE < ${NEAR_DUPLICATE_DELTA_E})`}
                  className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                />
              )}
            </Tabs.Trigger>
            <Tabs.Trigger
              value="carve"
              className="min-h-[36px] px-2 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer inline-flex items-center justify-center gap-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <span>Carve</span>
              {warningCount > 0 && (
                <span
                  aria-label={`${warningCount} contrast warning${warningCount === 1 ? '' : 's'}`}
                  className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none font-semibold ${
                    analysis.contrastResult.flaggedPairs.some((p) => p.severity === 'error')
                      ? 'bg-red-500/20 text-red-700 dark:text-red-300'
                      : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {warningCount}
                </span>
              )}
            </Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="adjust" className="flex-1 min-h-0 overflow-y-auto focus:outline-none">
            <AdjustTab />
          </Tabs.Content>

          <Tabs.Content
            value="layers"
            className="flex-1 min-h-0 flex flex-col overflow-hidden focus:outline-none data-[state=inactive]:hidden"
          >
            <LayersTab />
          </Tabs.Content>

          <Tabs.Content
            value="carve"
            className="flex-1 min-h-0 flex flex-col overflow-hidden focus:outline-none data-[state=inactive]:hidden"
          >
            <CarveTab />
          </Tabs.Content>
        </Tabs.Root>
      )}
    </aside>
  );
};
