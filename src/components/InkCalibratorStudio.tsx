/**
 * InkCalibratorStudio Component
 *
 * Unifies the shared local Ink Library (IndexedDB), printable Calibration Card
 * generator (PDF / SVG / DPI PNG), perspective-corrected Scan Ingestion & 16-band
 * Kubelka-Munk Fitting (Web Worker), and Spectral Recipe Solver + Per-Project Planner.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import * as Toast from '@radix-ui/react-toast';
import {
  buildCalibrationCardLayout,
  type CardPaperSizeId,
} from '../lib/calibrationCard';
import { PAPER_STOCK_PRESETS, type InkRecord } from '../lib/inkLibrary';
import { DEFAULT_PAPER_HEX } from '../lib/overprint';
import { consumeStudioHandoff } from '../lib/studioHandoff';
import { useInkLibrary } from '../hooks/useInkLibrary';
import { StudioToastHost, type StudioNotice } from './studios/shared';
import { CalibrationCardTab } from './ink-calibrator/CalibrationCardTab';
import type { ScanSourceBuffer } from './ink-calibrator/ScanFitTab';

const InkLibraryPanel = lazy(() =>
  import('./ink-calibrator/InkLibraryPanel').then((m) => ({ default: m.InkLibraryPanel }))
);
const ScanFitTab = lazy(() =>
  import('./ink-calibrator/ScanFitTab').then((m) => ({ default: m.ScanFitTab }))
);
const RecipeSolverTab = lazy(() =>
  import('./ink-calibrator/RecipeSolverTab').then((m) => ({ default: m.RecipeSolverTab }))
);
const ProofComparatorStudio = lazy(() =>
  import('./ProofComparatorStudio').then((m) => ({ default: m.ProofComparatorStudio }))
);

const TAB_FALLBACK = (
  <div className="py-10 text-center text-xs font-mono text-paper-muted dark:text-carbon-muted">
    Loading studio tab…
  </div>
);

export type InkProofLabTab = 'library' | 'card' | 'scan' | 'recipes' | 'proof';

export interface InkCalibratorStudioProps {
  initialTab?: InkProofLabTab;
}

const TAB_TRIGGER_CLS =
  'min-h-[40px] px-3.5 py-2 text-xs font-semibold border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent';

export const InkCalibratorStudio: FC<InkCalibratorStudioProps> = ({ initialTab = 'card' }) => {
  const lib = useInkLibrary();
  const [activeTab, setActiveTab] = useState<InkProofLabTab>(initialTab);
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
  const [incomingProjectZip, setIncomingProjectZip] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [selectedPaperPresetId, setSelectedPaperPresetId] = useState<string>(PAPER_STOCK_PRESETS[0].id);
  const [notices, setNotices] = useState<StudioNotice[]>([]);
  const nextNoticeIdRef = useRef(1);

  const notify = useCallback((message: string, variant: 'info' | 'error' = 'info') => {
    const id = nextNoticeIdRef.current++;
    setNotices((prev) => [...prev.slice(-3), { id, message, variant }]);
  }, []);

  // Support ?tab=proof|recipes|library|card|scan and incoming cross-studio handoffs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const tabParam = sp.get('tab');
    if (
      tabParam === 'library' ||
      tabParam === 'card' ||
      tabParam === 'scan' ||
      tabParam === 'recipes' ||
      tabParam === 'proof'
    ) {
      setActiveTab(tabParam);
    }
    if (sp.get('handoff') !== '1') return;
    let cancelled = false;
    void (async () => {
      const proofPayload = await consumeStudioHandoff('proof-comparator');
      const inkPayload = proofPayload ?? (await consumeStudioHandoff('ink-calibrator'));
      if (!inkPayload || cancelled) return;
      if (inkPayload.kind === 'linocut-project-zip') {
        setIncomingProjectZip({ bytes: inkPayload.bytes, name: inkPayload.name });
        const destTab: InkProofLabTab =
          tabParam === 'proof' || proofPayload ? 'proof' : 'recipes';
        setActiveTab(destTab);
        notify(
          `Loaded "${inkPayload.name}" from ${inkPayload.sourceStudio} — ready in both Recipes & Proof Comparator.`
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [notify]);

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
      await lib.saveInksBatch(updated);
    },
    [lib.saveInksBatch]
  );

  return (
    <Toast.Provider swipeDirection="right" duration={5000}>
      <div className="rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-sm overflow-hidden">
        {/* Status, Paper Stock Library & Color Management Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
          <span>
            Local-only · IndexedDB ({lib.inks.length} inks, {lib.recipes.length} recipes)
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5">
              <span>Paper Stock:</span>
              <select
                value={selectedPaperPresetId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedPaperPresetId(id);
                  const found = PAPER_STOCK_PRESETS.find((p) => p.id === id);
                  if (found) {
                    setPaperHex(found.hex);
                    notify(`Paper stock set to ${found.name} (est. dot gain ~${found.dotGainBiasPct}%).`);
                  }
                }}
                className="px-2 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] text-paper-text dark:text-carbon-text"
              >
                {PAPER_STOCK_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.hex.toUpperCase()})
                  </option>
                ))}
              </select>
            </label>
            <span className="hidden sm:inline">· sRGB → CIELAB D65 · ΔE2000</span>
          </div>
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
              4. Recipes &amp; Batch
            </Tabs.Trigger>
            <Tabs.Trigger value="proof" className={TAB_TRIGGER_CLS}>
              5. Proof Comparator
            </Tabs.Trigger>
          </Tabs.List>

          <div className="p-4 sm:p-5">
            <Tabs.Content value="library" className="focus:outline-none">
              <Suspense fallback={TAB_FALLBACK}>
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
              </Suspense>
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
              <Suspense fallback={TAB_FALLBACK}>
                <ScanFitTab
                  layout={cardLayout}
                  inks={lib.inks}
                  extenderInk={lib.extenderInk}
                  incomingScan={incomingScan}
                  onSaveFittedInks={handleSaveFittedInks}
                  onNotify={notify}
                />
              </Suspense>
            </Tabs.Content>

            <Tabs.Content value="recipes" className="focus:outline-none">
              <Suspense fallback={TAB_FALLBACK}>
                <RecipeSolverTab
                  inks={lib.inks}
                  pigmentInks={lib.pigmentInks}
                  inksById={lib.inksById}
                  recipes={lib.recipes}
                  paperHex={paperHex}
                  incomingProjectZip={incomingProjectZip}
                  onProjectZipLoaded={setIncomingProjectZip}
                  onSaveRecipe={lib.saveRecipe}
                  onDeleteRecipe={lib.deleteRecipe}
                  onNotify={notify}
                />
              </Suspense>
            </Tabs.Content>

            <Tabs.Content value="proof" className="focus:outline-none">
              <Suspense fallback={TAB_FALLBACK}>
                <ProofComparatorStudio
                  embedded
                  library={lib}
                  incomingProjectZip={incomingProjectZip}
                  onProjectZipLoaded={setIncomingProjectZip}
                  onLibraryMutated={() => void lib.reload()}
                  onNotify={notify}
                />
              </Suspense>
            </Tabs.Content>
          </div>
        </Tabs.Root>

        <StudioToastHost notices={notices} onDismiss={dismissNotice} />
      </div>
    </Toast.Provider>
  );
};
