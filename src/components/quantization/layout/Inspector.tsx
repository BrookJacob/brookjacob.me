/**
 * Inspector
 *
 * Right sidebar on desktop/inline-desktop (@2xl/studio+), stacked below the
 * canvas on narrow containers (upgraded to swipe-up BottomSheet in Phase 5).
 *
 * Simple mode renders SimplePanel (no tabs).
 * Pro mode renders Radix Tabs: Adjust | Layers | Carve.
 */
import { useEffect, useRef, useState, type FC } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { NEAR_DUPLICATE_DELTA_E } from '../../../lib/colorMath';
import { useStudio } from '../state/useStudio';
import type { InspectorTab } from '../state/types';
import { SimplePanel } from '../inspector/SimplePanel';
import { AdjustTab, ImageTab } from '../inspector/AdjustTab';
import { LayersTab } from '../inspector/LayersTab';
import { CarveTab } from '../inspector/CarveTab';
import { BottomSheet, type SheetSnap } from '../../studios/shared/BottomSheet';

export interface InspectorProps {
  isCompact?: boolean;
}

export const Inspector: FC<InspectorProps> = ({ isCompact = false }) => {
  const { passes, ui, worker, analysis } = useStudio();
  const { swatches, nearDuplicatePairs } = worker;
  const warningCount = analysis.contrastResult.flaggedPairs.length;
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
  const prevToolRef = useRef(ui.activeRailTool);

  // Auto-collapse bottom sheet to peek when choosing a canvas drawing/sampling tool on mobile
  useEffect(() => {
    const prevTool = prevToolRef.current;
    prevToolRef.current = ui.activeRailTool;
    if (!isCompact) return;
    if (
      prevTool !== ui.activeRailTool &&
      ui.activeRailTool !== 'pan' &&
      ui.activeRailTool !== 'zoom'
    ) {
      setSheetSnap('peek');
    }
  }, [isCompact, ui.activeRailTool]);

  const panelBody =
    ui.studioMode === 'simple' ? (
      <SimplePanel />
    ) : (
      <Tabs.Root
        value={ui.inspectorTab}
        onValueChange={(next) => {
          if (next === 'image' || next === 'adjust' || next === 'layers' || next === 'carve') {
            ui.setInspectorTab(next as InspectorTab);
          }
        }}
        className="flex flex-col flex-1 min-h-0 min-w-0"
      >
        <Tabs.List
          aria-label="Inspector sections"
          className="grid grid-cols-4 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 shrink-0 text-xs font-semibold"
        >
          <Tabs.Trigger
            value="image"
            className="min-h-[36px] pointer-coarse:min-h-[42px] px-1.5 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Image
          </Tabs.Trigger>
          <Tabs.Trigger
            value="adjust"
            className="min-h-[36px] pointer-coarse:min-h-[42px] px-1.5 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Adjust
          </Tabs.Trigger>
          <Tabs.Trigger
            value="layers"
            className="min-h-[36px] pointer-coarse:min-h-[42px] px-1.5 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer inline-flex items-center justify-center gap-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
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
            className="min-h-[36px] pointer-coarse:min-h-[42px] px-1.5 py-2 border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer inline-flex items-center justify-center gap-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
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

        <Tabs.Content value="image" className="flex-1 min-h-0 overflow-y-auto focus:outline-none data-[state=inactive]:hidden">
          <ImageTab />
        </Tabs.Content>

        <Tabs.Content value="adjust" className="flex-1 min-h-0 overflow-y-auto focus:outline-none data-[state=inactive]:hidden">
          <AdjustTab />
        </Tabs.Content>

        <Tabs.Content
          value="layers"
          className="flex-1 min-h-0 flex flex-col overflow-hidden focus:outline-none data-[state=inactive]:hidden"
        >
          <LayersTab isCompact={isCompact} />
        </Tabs.Content>

        <Tabs.Content
          value="carve"
          className="flex-1 min-h-0 flex flex-col overflow-hidden focus:outline-none data-[state=inactive]:hidden"
        >
          <CarveTab />
        </Tabs.Content>
      </Tabs.Root>
    );

  if (isCompact) {
    const quickTabs =
      ui.studioMode === 'pro' ? (
        <div
          role="group"
          aria-label="Quick open inspector tab"
          className="flex items-center gap-1 overflow-x-auto max-w-full"
        >
          {(['image', 'adjust', 'layers', 'carve'] as const).map((tab) => {
            const active = sheetSnap !== 'peek' && ui.inspectorTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  ui.setInspectorTab(tab);
                  setSheetSnap((prev) => (prev === 'peek' ? 'half' : prev));
                }}
                className={`min-h-[30px] px-2 py-1 rounded-lg text-[11px] font-semibold capitalize cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg'
                    : 'bg-paper-border/25 dark:bg-carbon-border/30 text-paper-text dark:text-carbon-text hover:bg-paper-border/40'
                }`}
              >
                {tab}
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
            <span className="truncate">{ui.studioMode === 'simple' ? 'Controls' : 'Inspector'}</span>
            <span className="hidden @sm/studio:inline font-mono text-[10px] font-normal text-paper-muted dark:text-carbon-muted truncate">
              {swatches.length} inks · {passes.currentStep}/{passes.totalPasses}
            </span>
          </>
        }
        quickActions={quickTabs}
      >
        <aside aria-label="Studio inspector" className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {panelBody}
        </aside>
      </BottomSheet>
    );
  }

  return (
    <aside
      aria-label="Studio inspector"
      className="flex flex-col shrink-0 min-h-0 min-w-0 h-full w-[280px] @3xl/studio:w-[304px] @5xl/studio:w-[344px] border-l border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden"
    >
      {panelBody}
    </aside>
  );
};
