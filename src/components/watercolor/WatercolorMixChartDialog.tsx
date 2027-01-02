/**
 * Interactive Pigment Mixing Chart (Wet-on-Wet) & Glazing Grid (Wet-on-Dry) Dialog
 *
 * Implements Days 5–8 of `docs/Watercolor Crash Course.md`:
 *   - Mixing Chart: N×N subtractive K-M matrix across enabled pigments
 *   - Glazing Grid: Directional dry-glaze order showing staining stability vs. lift risk
 *   - Click any cell to inspect notes or load that exact 2-pigment mix into the Wash Brush
 *   - Download high-DPI printable studio reference cards
 */
import { useMemo, useState, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import type { WatercolorPigmentDef } from '../../lib/watercolorCatalog';
import {
  buildPigmentGlazingGrid,
  buildPigmentMixingChart,
  type GlazingGridCell,
  type MixingChartCell,
} from '../../lib/watercolorMixing';
import {
  PAINT_CONSISTENCY_SPECS,
  type PaintConsistency,
} from '../../lib/watercolorTypesAndComposite';
import { renderWatercolorChartCardCanvas } from '../../lib/watercolorExport';
import { injectPngDpi } from '../../lib/pngExport';
import {
  IconClose,
  IconExport,
  STUDIO_TAB_TRIGGER_CLS,
  bytesToBlob,
  downloadBlob,
} from '../studios/shared';

export interface WatercolorMixChartDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pigments: ReadonlyArray<WatercolorPigmentDef>;
  paperHex: string;
  initialConsistency?: PaintConsistency;
  onLoadMixToBrush?: (
    primaryId: string,
    secondaryId: string | undefined,
    secondaryRatio: number,
    consistency: PaintConsistency
  ) => void;
  onNotify?: (msg: string, variant?: 'info' | 'error') => void;
}

export const WatercolorMixChartDialog: FC<WatercolorMixChartDialogProps> = ({
  open,
  onOpenChange,
  pigments,
  paperHex,
  initialConsistency = 'milk',
  onLoadMixToBrush,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'mixing' | 'glazing'>('mixing');
  const [consistency, setConsistency] = useState<PaintConsistency>(initialConsistency);
  const [selectedMix, setSelectedMix] = useState<MixingChartCell | null>(null);
  const [selectedGlaze, setSelectedGlaze] = useState<GlazingGridCell | null>(null);

  const visiblePigments = useMemo(() => pigments.slice(0, 14), [pigments]);

  const mixingChart = useMemo(
    () => (open ? buildPigmentMixingChart(visiblePigments, paperHex, consistency) : []),
    [open, visiblePigments, paperHex, consistency]
  );

  const glazingGrid = useMemo(
    () => (open ? buildPigmentGlazingGrid(visiblePigments, paperHex, consistency) : []),
    [open, visiblePigments, paperHex, consistency]
  );

  const handleDownloadCard = async (mode: 'mixing' | 'glazing') => {
    try {
      const canvas = renderWatercolorChartCardCanvas(visiblePigments, mode, paperHex, consistency);
      const rawBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      if (!rawBlob) throw new Error('Could not render chart PNG.');
      const dpiBytes = injectPngDpi(new Uint8Array(await rawBlob.arrayBuffer()), 300);
      downloadBlob(bytesToBlob(dpiBytes, 'image/png'), `watercolor-${mode}-chart-${consistency}.png`);
      onNotify?.(`Downloaded 300 DPI ${mode === 'mixing' ? 'Mixing Chart' : 'Glazing Grid'} card.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Chart export failed.', 'error');
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-xs" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[100] w-[min(56rem,calc(100vw-1.5rem))] max-h-[88dvh] -translate-x-1/2 -translate-y-1/2 flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden focus:outline-none">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-paper-border dark:border-carbon-border shrink-0">
            <div>
              <Dialog.Title className="font-serif text-lg font-bold m-0 leading-tight">
                Pigment Mixing Chart &amp; Glazing Grid
              </Dialog.Title>
              <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 mb-0">
                Crash Course Days 5–8: cross every pigment in your active palette using 16-band Kubelka–Munk optics.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close mixing chart dialog"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-paper-muted hover:text-paper-text hover:bg-paper-border/30 cursor-pointer shrink-0"
            >
              <IconClose className="w-4 h-4" />
            </Dialog.Close>
          </div>

          <Tabs.Root
            value={activeTab}
            onValueChange={(v) => setActiveTab(v === 'glazing' ? 'glazing' : 'mixing')}
            className="flex flex-col flex-1 min-h-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 shrink-0">
              <Tabs.List className="flex items-center gap-1" aria-label="Chart views">
                <Tabs.Trigger value="mixing" className={STUDIO_TAB_TRIGGER_CLS}>
                  Mixing Chart (Wet-on-Wet)
                </Tabs.Trigger>
                <Tabs.Trigger value="glazing" className={STUDIO_TAB_TRIGGER_CLS}>
                  Glazing Grid (Wet-on-Dry)
                </Tabs.Trigger>
              </Tabs.List>

              <div className="flex items-center gap-2 text-[11px]">
                <span className="font-mono text-paper-muted dark:text-carbon-muted">Mix:</span>
                <select
                  aria-label="Chart consistency"
                  value={consistency}
                  onChange={(e) => setConsistency(e.target.value as PaintConsistency)}
                  className="px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold cursor-pointer"
                >
                  {PAINT_CONSISTENCY_SPECS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({c.waterPct}% water)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleDownloadCard(activeTab)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/25 font-semibold cursor-pointer"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  <span>Print Card PNG</span>
                </button>
              </div>
            </div>

            <Tabs.Content value="mixing" className="p-4 overflow-auto flex-1 min-h-0 space-y-3 focus:outline-none">
              <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                Click any swatch to inspect its subtractive pairing or load that 2-pigment mix directly into your Wash Brush. Diagonal = 100% pure pigment; off-diagonal = 65% row + 35% column.
              </p>

              <div className="overflow-x-auto pb-1">
                <table className="border-collapse text-[10px]">
                  <thead>
                    <tr>
                      <th className="p-1.5 text-left font-mono text-paper-muted dark:text-carbon-muted">
                        Row 65% \ Col 35%
                      </th>
                      {visiblePigments.map((p) => (
                        <th key={p.id} className="p-1 text-center font-mono font-semibold max-w-[54px]">
                          <div className="truncate" title={`${p.name} (${p.pigmentCode})`}>
                            {p.pigmentCode}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {mixingChart.map((row, rIdx) => {
                      const rowP = visiblePigments[rIdx];
                      return (
                        <tr key={rowP.id}>
                          <th className="p-1.5 text-left whitespace-nowrap font-normal">
                            <span className="font-mono font-semibold mr-1">{rowP.pigmentCode}</span>
                            <span className="text-paper-muted dark:text-carbon-muted">{rowP.name}</span>
                          </th>
                          {row.map((cell) => {
                            const isSel =
                              selectedMix?.rowId === cell.rowId && selectedMix?.colId === cell.colId;
                            return (
                              <td key={cell.colId} className="p-0.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedMix(cell)}
                                  title={`${cell.rowName} + ${cell.colName} → ${cell.hex}${cell.callout ? ` (${cell.callout.label})` : ''}`}
                                  style={{ backgroundColor: cell.hex }}
                                  className={`w-10 h-8 rounded border transition-transform hover:scale-105 cursor-pointer relative ${
                                    isSel
                                      ? 'ring-2 ring-paper-accent dark:ring-carbon-accent border-white'
                                      : cell.isDiagonal
                                        ? 'border-paper-text/70 dark:border-carbon-text/70'
                                        : 'border-black/15 dark:border-white/15'
                                  }`}
                                >
                                  {cell.callout && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-white/90 shadow-xs"
                                    />
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {selectedMix && (
                <div className="p-3 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-10 h-10 rounded-lg border border-black/15 shrink-0"
                      style={{ backgroundColor: selectedMix.hex }}
                    />
                    <div className="min-w-0">
                      <div className="font-semibold">
                        {selectedMix.isDiagonal
                          ? `${selectedMix.rowName} (${selectedMix.rowCode}) — Pure`
                          : `65% ${selectedMix.rowName} (${selectedMix.rowCode}) + 35% ${selectedMix.colName} (${selectedMix.colCode})`}
                        {selectedMix.callout && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-mono text-[10px]">
                            {selectedMix.callout.label}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 mt-0.5">
                        {selectedMix.note} · Predicted swatch <span className="font-mono">{selectedMix.hex}</span>
                      </p>
                    </div>
                  </div>
                  {onLoadMixToBrush && (
                    <button
                      type="button"
                      onClick={() => {
                        onLoadMixToBrush(
                          selectedMix.rowId,
                          selectedMix.isDiagonal ? undefined : selectedMix.colId,
                          selectedMix.isDiagonal ? 0 : 0.35,
                          consistency
                        );
                        onOpenChange(false);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold cursor-pointer shrink-0"
                    >
                      Load into Wash Brush
                    </button>
                  )}
                </div>
              )}
            </Tabs.Content>

            <Tabs.Content value="glazing" className="p-4 overflow-auto flex-1 min-h-0 space-y-3 focus:outline-none">
              <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                Each cell shows the <strong>Row pigment</strong> glazed transparently over a bone-dry wash of the <strong>Column pigment</strong>. A warm <span className="font-mono font-bold text-amber-600 dark:text-amber-400">!</span> marks granulating / low-staining underlayers that can lift if scrubbed.
              </p>

              <div className="overflow-x-auto pb-1">
                <table className="border-collapse text-[10px]">
                  <thead>
                    <tr>
                      <th className="p-1.5 text-left font-mono text-paper-muted dark:text-carbon-muted">
                        Top Glaze \ Dry Base
                      </th>
                      {visiblePigments.map((p) => (
                        <th key={p.id} className="p-1 text-center font-mono font-semibold max-w-[54px]">
                          <div className="truncate" title={`Dry base: ${p.name} (${p.pigmentCode})`}>
                            {p.pigmentCode}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {glazingGrid.map((row, rIdx) => {
                      const topP = visiblePigments[rIdx];
                      return (
                        <tr key={topP.id}>
                          <th className="p-1.5 text-left whitespace-nowrap font-normal">
                            <span className="font-mono font-semibold mr-1">{topP.pigmentCode}</span>
                            <span className="text-paper-muted dark:text-carbon-muted">{topP.name}</span>
                          </th>
                          {row.map((cell) => {
                            const isSel =
                              selectedGlaze?.topId === cell.topId &&
                              selectedGlaze?.bottomId === cell.bottomId;
                            return (
                              <td key={cell.bottomId} className="p-0.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedGlaze(cell)}
                                  title={`${cell.topName} glazed over dry ${cell.bottomName} (${cell.disturbanceRisk} lift risk)`}
                                  style={{ backgroundColor: cell.hex }}
                                  className={`w-10 h-8 rounded border transition-transform hover:scale-105 cursor-pointer relative ${
                                    isSel
                                      ? 'ring-2 ring-paper-accent dark:ring-carbon-accent border-white'
                                      : 'border-black/15 dark:border-white/15'
                                  }`}
                                >
                                  {cell.disturbanceRisk === 'high' && cell.topId !== cell.bottomId && (
                                    <span
                                      aria-label="High underlayer lift risk"
                                      className="absolute top-0.5 right-0.5 px-1 rounded bg-white/90 text-amber-700 font-mono font-bold text-[9px] leading-tight"
                                    >
                                      !
                                    </span>
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {selectedGlaze && (
                <div className="p-3 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 flex items-center gap-3 text-xs">
                  <span
                    className="w-10 h-10 rounded-lg border border-black/15 shrink-0"
                    style={{ backgroundColor: selectedGlaze.hex }}
                  />
                  <div className="min-w-0">
                    <div className="font-semibold">
                      {selectedGlaze.topName} ({selectedGlaze.topCode}) over dry {selectedGlaze.bottomName} ({selectedGlaze.bottomCode})
                      <span
                        className={`ml-2 px-1.5 py-0.5 rounded font-mono text-[10px] ${
                          selectedGlaze.disturbanceRisk === 'low'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : selectedGlaze.disturbanceRisk === 'moderate'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {selectedGlaze.disturbanceRisk === 'low'
                          ? 'Stays Put'
                          : selectedGlaze.disturbanceRisk === 'moderate'
                            ? 'Light Touch'
                            : 'Lifts Easily'}
                      </span>
                    </div>
                    <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 mt-0.5">
                      {selectedGlaze.note} · Optical glaze <span className="font-mono">{selectedGlaze.hex}</span>
                    </p>
                  </div>
                </div>
              )}
            </Tabs.Content>
          </Tabs.Root>

          <div className="px-5 py-3 border-t border-paper-border dark:border-carbon-border flex items-center justify-between text-[11px] text-paper-muted shrink-0">
            <span>Limit mixes to 2 pigments (3 max) to keep washes luminous and prevent mud.</span>
            <Dialog.Close asChild>
              <button
                type="button"
                className="px-3 py-1 rounded-lg border border-paper-border font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 cursor-pointer"
              >
                Done
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
