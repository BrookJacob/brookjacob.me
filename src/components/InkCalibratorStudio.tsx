/**
 * InkCalibratorStudio Component
 *
 * Unifies the shared local Ink Library (IndexedDB), printable Calibration Card
 * generator (PDF / SVG / DPI PNG), perspective-corrected Scan Ingestion & 16-band
 * Kubelka-Munk Fitting (Web Worker), and Spectral Recipe Solver + Per-Project Planner.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import * as Toast from '@radix-ui/react-toast';
import {
  buildCalibrationCardLayout,
  type CardPaperSizeId,
} from '../lib/calibrationCard';
import type { InkRecord } from '../lib/inkLibrary';
import { DEFAULT_PAPER_HEX } from '../lib/overprint';
import { useInkLibrary } from '../hooks/useInkLibrary';
import { StudioToastHost, type StudioNotice } from './studios/shared';
import { InkLibraryPanel } from './ink-calibrator/InkLibraryPanel';
import { CalibrationCardTab } from './ink-calibrator/CalibrationCardTab';
import { ScanFitTab, type ScanSourceBuffer } from './ink-calibrator/ScanFitTab';
import { RecipeSolverTab } from './ink-calibrator/RecipeSolverTab';

const TAB_TRIGGER_CLS =
  'min-h-[40px] px-3.5 py-2 text-xs font-semibold border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent';

export const InkCalibratorStudio: FC = () => {
  const lib = useInkLibrary();
  const [activeTab, setActiveTab] = useState<'library' | 'card' | 'scan' | 'recipes'>('card');
  const [paperHex, setPaperHex] = useState(DEFAULT_PAPER_HEX);

  // Calibration Card configuration shared between Test Card and Scan & Fit tabs
  const [paperSize, setPaperSize] = useState<CardPaperSizeId>('letter');
  const [selectedInkIds, setSelectedInkIds] = useState<string[]>([]);
  const [tintSteps, setTintSteps] = useState(2);
  const [patchSizeMm, setPatchSizeMm] = useState(18);
  const [gapMm, setGapMm] = useState(4);
  const [includeGrayRef, setIncludeGrayRef] = useState(true);
  const [mirrored, setMirrored] = useState(false);
  const [carveFriendly, setCarveFriendly] = useState(false);

  const [incomingScan, setIncomingScan] = useState<ScanSourceBuffer | null>(null);
  const [notices, setNotices] = useState<StudioNotice[]>([]);
  const nextNoticeIdRef = useRef(1);

  const notify = useCallback((message: string, variant: 'info' | 'error' = 'info') => {
    const id = nextNoticeIdRef.current++;
    setNotices((prev) => [...prev.slice(-3), { id, message, variant }]);
  }, []);

  const dismissNotice = useCallback((id: number) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  // Initialize default card inks once library loads
  useEffect(() => {
    if (lib.pigmentInks.length > 0 && selectedInkIds.length === 0) {
      setSelectedInkIds(lib.pigmentInks.slice(0, 3).map((i) => i.id));
    }
  }, [lib.pigmentInks, selectedInkIds.length]);

  const cardInks = useMemo(() => {
    const chosen = lib.pigmentInks.filter((i) => selectedInkIds.includes(i.id));
    return chosen.length > 0 ? chosen : lib.pigmentInks.slice(0, 3);
  }, [lib.pigmentInks, selectedInkIds]);

  const cardLayout = useMemo(
    () =>
      buildCalibrationCardLayout({
        paperSize,
        inks: cardInks,
        extender: lib.extenderInk,
        tintSteps,
        patchSizeMm,
        gapMm,
        includeGrayRef,
        mirrored,
        carveFriendly,
        paperHex,
      }),
    [paperSize, cardInks, lib.extenderInk, tintSteps, patchSizeMm, gapMm, includeGrayRef, mirrored, carveFriendly, paperHex]
  );

  const handleSaveFittedInks = useCallback(
    async (updated: InkRecord[]) => {
      for (const ink of updated) {
        await lib.saveInk(ink);
      }
    },
    [lib]
  );

  return (
    <Toast.Provider swipeDirection="right" duration={5000}>
      <div className="rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-sm overflow-hidden">
        {/* Status & Color Management Assumptions Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
          <span>
            Local-only · IndexedDB ({lib.inks.length} inks, {lib.recipes.length} recipes) · No uploads leave this device
          </span>
          <span>Color space: sRGB → CIELAB (D65 2°) · ΔE CIEDE2000</span>
        </div>

        <Tabs.Root value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
          <Tabs.List
            aria-label="Ink Calibrator & Recipe Studio sections"
            className="flex items-center gap-1 px-3 border-b border-paper-border dark:border-carbon-border overflow-x-auto"
          >
            <Tabs.Trigger value="library" className={TAB_TRIGGER_CLS}>
              1. Ink Library ({lib.inks.length})
            </Tabs.Trigger>
            <Tabs.Trigger value="card" className={TAB_TRIGGER_CLS}>
              2. Test Card
            </Tabs.Trigger>
            <Tabs.Trigger value="scan" className={TAB_TRIGGER_CLS}>
              3. Scan &amp; Fit
            </Tabs.Trigger>
            <Tabs.Trigger value="recipes" className={TAB_TRIGGER_CLS}>
              4. Recipes &amp; Projects
            </Tabs.Trigger>
          </Tabs.List>

          <div className="p-4 sm:p-5">
            <Tabs.Content value="library" className="focus:outline-none">
              <InkLibraryPanel
                inks={lib.inks}
                loading={lib.loading}
                error={lib.error}
                paperHex={paperHex}
                onSaveInk={lib.saveInk}
                onDeleteInk={lib.deleteInk}
                onExportJson={lib.exportLibraryJson}
                onImportJson={lib.importLibraryJson}
                onNotify={notify}
              />
            </Tabs.Content>

            <Tabs.Content value="card" className="focus:outline-none">
              <CalibrationCardTab
                pigmentInks={lib.pigmentInks}
                extenderInk={lib.extenderInk}
                paperHex={paperHex}
                onPaperHexChange={setPaperHex}
                layout={cardLayout}
                selectedInkIds={selectedInkIds}
                onSelectedInkIdsChange={setSelectedInkIds}
                paperSize={paperSize}
                onPaperSizeChange={setPaperSize}
                tintSteps={tintSteps}
                onTintStepsChange={setTintSteps}
                patchSizeMm={patchSizeMm}
                onPatchSizeMmChange={setPatchSizeMm}
                gapMm={gapMm}
                onGapMmChange={setGapMm}
                includeGrayRef={includeGrayRef}
                onIncludeGrayRefChange={setIncludeGrayRef}
                mirrored={mirrored}
                onMirroredChange={setMirrored}
                carveFriendly={carveFriendly}
                onCarveFriendlyChange={setCarveFriendly}
                onSendSyntheticScan={(rgba, width, height, fileName) => {
                  setIncomingScan({ rgba, width, height, fileName });
                  setActiveTab('scan');
                  notify(`Generated synthetic scan (${width}×${height}px) — running detection & sampling.`);
                }}
                onNotify={notify}
              />
            </Tabs.Content>

            <Tabs.Content value="scan" className="focus:outline-none">
              <ScanFitTab
                layout={cardLayout}
                inks={lib.inks}
                extenderInk={lib.extenderInk}
                incomingScan={incomingScan}
                onSaveFittedInks={handleSaveFittedInks}
                onNotify={notify}
              />
            </Tabs.Content>

            <Tabs.Content value="recipes" className="focus:outline-none">
              <RecipeSolverTab
                inks={lib.inks}
                pigmentInks={lib.pigmentInks}
                inksById={lib.inksById}
                recipes={lib.recipes}
                paperHex={paperHex}
                onSaveRecipe={lib.saveRecipe}
                onDeleteRecipe={lib.deleteRecipe}
                onNotify={notify}
              />
            </Tabs.Content>
          </div>
        </Tabs.Root>

        <StudioToastHost notices={notices} onDismiss={dismissNotice} />
      </div>
    </Toast.Provider>
  );
};
