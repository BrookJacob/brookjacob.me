import { useRef, useState, type ChangeEvent, type FC } from 'react';
import {
  computeWetDryShift,
  createCranfieldCaligoProcessInks,
  createUncalibratedInk,
  getInkPreviewHex,
  type InkOpacityType,
  type InkRecord,
} from '../../lib/inkLibrary';
import { downloadBlob, IconClose, IconExport, IconUpload, StudioConfirmDialog } from '../studios/shared';

export interface InkLibraryPanelProps {
  inks: InkRecord[];
  loading: boolean;
  error: string | null;
  paperHex: string;
  onSaveInk: (ink: InkRecord) => Promise<InkRecord>;
  onDeleteInk: (id: string) => Promise<void>;
  onExportJson: () => Promise<string>;
  onImportJson: (json: string, mode: 'merge' | 'replace') => Promise<{
    inksImported: number;
    recipesImported: number;
    warnings: string[];
  }>;
  onNotify: (msg: string, variant?: 'info' | 'error') => void;
}

const INPUT_CLS =
  'w-full px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs text-paper-text dark:text-carbon-text focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent';

export const InkLibraryPanel: FC<InkLibraryPanelProps> = ({
  inks,
  loading,
  error,
  paperHex,
  onSaveInk,
  onDeleteInk,
  onExportJson,
  onImportJson,
  onNotify,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const fileRef = useRef<HTMLInputElement>(null);

  // Add/Edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [type, setType] = useState<InkOpacityType>('semi-transparent');
  const [nominalHex, setNominalHex] = useState('#2b6cb0');
  const [isExtender, setIsExtender] = useState(false);
  const [densityGPerMl, setDensityGPerMl] = useState('1.15');
  const [tintStrength, setTintStrength] = useState('1.0');
  const [notes, setNotes] = useState('');
  const [wetSwatchHex, setWetSwatchHex] = useState('#2b6cb0');
  const [drySwatchHex, setDrySwatchHex] = useState('#225588');
  const [wetDryNotes, setWetDryNotes] = useState('');
  const [pendingDeleteInk, setPendingDeleteInk] = useState<InkRecord | null>(null);
  const [deletingInk, setDeletingInk] = useState(false);

  const filtered = inks.filter((ink) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      ink.name.toLowerCase().includes(q) ||
      ink.brand.toLowerCase().includes(q) ||
      ink.type.toLowerCase().includes(q)
    );
  });

  const selectedInk = inks.find((i) => i.id === selectedId) ?? null;

  const openNewForm = () => {
    setEditingId(null);
    setName('');
    setBrand('');
    setType('semi-transparent');
    setNominalHex('#2b6cb0');
    setIsExtender(false);
    setDensityGPerMl('1.15');
    setTintStrength('1.0');
    setNotes('');
    setFormOpen(true);
  };

  const openEditForm = (ink: InkRecord) => {
    setEditingId(ink.id);
    setName(ink.name);
    setBrand(ink.brand);
    setType(ink.type);
    setNominalHex(ink.nominalHex);
    setIsExtender(Boolean(ink.isExtender));
    setDensityGPerMl(String(ink.densityGPerMl ?? 1.15));
    setTintStrength(String(ink.tintStrength ?? 1.0));
    setNotes(ink.notes ?? '');
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onNotify('Please enter an ink name.', 'error');
      return;
    }
    try {
      const existing = editingId ? inks.find((i) => i.id === editingId) : undefined;
      if (existing) {
        const normalizedHex = nominalHex.toLowerCase();
        const opticsChanged =
          normalizedHex !== existing.nominalHex.toLowerCase() ||
          type !== existing.type ||
          Boolean(isExtender) !== Boolean(existing.isExtender);
        const freshSpectra = opticsChanged
          ? createUncalibratedInk({
              name: name.trim(),
              brand: brand.trim(),
              type,
              nominalHex: normalizedHex,
              isExtender,
            })
          : null;
        const updated: InkRecord = {
          ...existing,
          ...(freshSpectra
            ? {
                kSpectrum: freshSpectra.kSpectrum,
                sSpectrum: freshSpectra.sSpectrum,
                opacityEstimate: freshSpectra.opacityEstimate,
                calibrated: false,
              }
            : {}),
          name: name.trim(),
          brand: brand.trim(),
          type,
          nominalHex: normalizedHex,
          isExtender: isExtender || undefined,
          densityGPerMl: Math.max(0.5, parseFloat(densityGPerMl) || 1.15),
          tintStrength: Math.max(0.05, parseFloat(tintStrength) || 1.0),
          notes: notes.trim() || undefined,
        };
        await onSaveInk(updated);
        onNotify(
          opticsChanged
            ? `Updated "${updated.name}" and recomputed spectral K/S from new color/type.`
            : `Updated "${updated.name}".`
        );
      } else {
        const created = createUncalibratedInk({
          name: name.trim(),
          brand: brand.trim(),
          type,
          nominalHex,
          isExtender,
          densityGPerMl: Math.max(0.5, parseFloat(densityGPerMl) || 1.15),
          tintStrength: Math.max(0.05, parseFloat(tintStrength) || 1.0),
          notes,
        });
        await onSaveInk(created);
        setSelectedId(created.id);
        onNotify(`Added "${created.name}" to your local library.`);
      }
      setFormOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save ink.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteInk) return;
    const target = pendingDeleteInk;
    setDeletingInk(true);
    try {
      await onDeleteInk(target.id);
      if (selectedId === target.id) {
        setSelectedId(null);
      }
      setPendingDeleteInk(null);
      onNotify(`Deleted "${target.name}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `Failed to delete "${target.name}".`, 'error');
    } finally {
      setDeletingInk(false);
    }
  };

  const handleLoadCaligoProcessSet = async () => {
    const existingIds = new Set(inks.map((i) => i.id));
    const caligoSet = createCranfieldCaligoProcessInks();
    const missing = caligoSet.filter((ink) => !existingIds.has(ink.id));
    if (missing.length === 0) {
      onNotify('All 6 Cranfield Caligo Safe Wash Process Set inks are already in your library.');
      return;
    }
    try {
      for (const ink of missing) {
        await onSaveInk(ink);
      }
      onNotify(
        `Added ${missing.length} Cranfield Caligo Safe Wash Process Set ink${missing.length === 1 ? '' : 's'} to your library.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Caligo Process Set.', 'error');
    }
  };

  const handleExport = async () => {
    try {
      const json = await onExportJson();
      downloadBlob(
        new Blob([json], { type: 'application/json;charset=utf-8' }),
        `ink-library-${new Date().toISOString().slice(0, 10)}.json`
      );
      onNotify('Exported full Ink Library JSON (inks + saved recipes).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  };

  const handleImportFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => onNotify('Could not read JSON file.', 'error');
    reader.onload = async (ev) => {
      try {
        const res = await onImportJson(String(ev.target?.result ?? ''), importMode);
        const warnSuffix = res.warnings.length > 0 ? ` (${res.warnings.length} migration note${res.warnings.length === 1 ? '' : 's'})` : '';
        onNotify(`Imported ${res.inksImported} inks and ${res.recipesImported} recipes${warnSuffix}.`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Invalid library JSON.', 'error');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Ink list + actions */}
      <div className="lg:col-span-7 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-[180px]">
            <label htmlFor="ink-search" className="sr-only">
              Search inks
            </label>
            <input
              id="ink-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search inks by name, brand, or opacity…"
              className={INPUT_CLS}
            />
          </div>
          <button
            type="button"
            onClick={() => void handleLoadCaligoProcessSet()}
            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/20 cursor-pointer whitespace-nowrap"
          >
            + Caligo Process Set
          </button>
          <button
            type="button"
            onClick={openNewForm}
            className="min-h-[34px] px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap"
          >
            + Add Ink
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15">
          <button
            type="button"
            onClick={() => void handleExport()}
            className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/20 cursor-pointer"
          >
            <IconExport className="w-3.5 h-3.5" />
            Export Library JSON
          </button>

          <select
            aria-label="Import mode"
            value={importMode}
            onChange={(e) => setImportMode(e.target.value as 'merge' | 'replace')}
            className="min-h-[32px] px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs"
          >
            <option value="merge">Merge import</option>
            <option value="replace">Replace import</option>
          </select>

          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/20 cursor-pointer"
          >
            <IconUpload className="w-3.5 h-3.5" />
            Import JSON
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" onChange={handleImportFile} className="hidden" />
          <span className="ml-auto text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
            {inks.length} stored locally (IndexedDB)
          </span>
        </div>

        {loading && (
          <div className="p-6 text-center text-xs font-mono text-paper-muted dark:text-carbon-muted border border-paper-border dark:border-carbon-border rounded-xl">
            Loading local Ink Library…
          </div>
        )}

        {error && (
          <div role="alert" className="p-3 rounded-xl border border-red-500/40 bg-red-500/10 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {!loading && filtered.length === 0 && (
          <div className="p-8 text-center rounded-xl border border-dashed border-paper-border dark:border-carbon-border text-xs text-paper-muted dark:text-carbon-muted">
            No matching inks yet. Add an ink or import a library JSON file.
          </div>
        )}

        <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
          {filtered.map((ink) => {
            const isSelected = ink.id === selectedId;
            const previewHex = getInkPreviewHex(ink, paperHex);
            const lastCal = ink.calibrationHistory[ink.calibrationHistory.length - 1];
            return (
              <button
                key={ink.id}
                type="button"
                onClick={() => setSelectedId(ink.id)}
                className={`w-full text-left flex items-center gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/5 dark:bg-carbon-accent/10'
                    : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:border-paper-accent/50'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-10 h-10 rounded-lg border border-black/15 shrink-0"
                  style={{
                    backgroundColor: previewHex,
                    backgroundImage: ink.isExtender
                      ? 'linear-gradient(45deg, #e5e5e5 25%, transparent 25%), linear-gradient(-45deg, #e5e5e5 25%, transparent 25%)'
                      : undefined,
                    backgroundSize: ink.isExtender ? '8px 8px' : undefined,
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-paper-text dark:text-carbon-text truncate">
                      {ink.name}
                    </span>
                    {ink.isExtender && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-700 dark:text-purple-300">
                        EXTENDER
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-paper-muted dark:text-carbon-muted flex flex-wrap gap-x-2 gap-y-0.5 mt-0.5">
                    <span>{ink.brand || 'Unbranded'}</span>
                    <span>·</span>
                    <span className="capitalize">{ink.type}</span>
                    <span>·</span>
                    <span className="font-mono">Hiding {(ink.opacityEstimate * 100).toFixed(0)}%</span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {lastCal ? (
                    <span className="inline-block text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      Cal ΔE {lastCal.meanDeltaE.toFixed(1)}
                    </span>
                  ) : (
                    <span className="inline-block text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300">
                      Uncalibrated
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Add/Edit form OR selected ink inspector */}
      <div className="lg:col-span-5">
        {formOpen ? (
          <form
            onSubmit={handleSubmit}
            className="p-4 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-base font-bold m-0">
                {editingId ? 'Edit Ink' : 'Add New Ink'}
              </h3>
              <button
                type="button"
                aria-label="Close form"
                onClick={() => setFormOpen(false)}
                className="p-1 rounded hover:bg-paper-border/25 cursor-pointer"
              >
                <IconClose className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="block text-xs space-y-1">
                <span className="font-semibold">Name *</span>
                <input required value={name} onChange={(e) => setName(e.target.value)} className={INPUT_CLS} placeholder="e.g. Prussian Blue" />
              </label>
              <label className="block text-xs space-y-1">
                <span className="font-semibold">Brand</span>
                <input value={brand} onChange={(e) => setBrand(e.target.value)} className={INPUT_CLS} placeholder="e.g. Cranfield Caligo" />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="block text-xs space-y-1">
                <span className="font-semibold">Nominal Swatch Color</span>
                <div className="flex items-center gap-2">
                  <input type="color" value={nominalHex} onChange={(e) => setNominalHex(e.target.value)} className="w-9 h-8 rounded border border-paper-border cursor-pointer" />
                  <input value={nominalHex} onChange={(e) => setNominalHex(e.target.value)} className={`${INPUT_CLS} font-mono`} />
                </div>
              </label>
              <label className="block text-xs space-y-1">
                <span className="font-semibold">Opacity Type</span>
                <select value={type} onChange={(e) => setType(e.target.value as InkOpacityType)} className={INPUT_CLS}>
                  <option value="transparent">Transparent</option>
                  <option value="semi-transparent">Semi-transparent</option>
                  <option value="opaque">Opaque</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block text-xs space-y-1">
                <span className="font-semibold">Density (g/mL)</span>
                <input type="number" step="0.01" min="0.5" max="3" value={densityGPerMl} onChange={(e) => setDensityGPerMl(e.target.value)} className={`${INPUT_CLS} font-mono`} />
              </label>
              <label className="block text-xs space-y-1">
                <span className="font-semibold">Tint Strength</span>
                <input type="number" step="0.05" min="0.1" max="4" value={tintStrength} onChange={(e) => setTintStrength(e.target.value)} className={`${INPUT_CLS} font-mono`} />
              </label>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={isExtender} onChange={(e) => setIsExtender(e.target.checked)} />
              <span>This is a transparent base / extender</span>
            </label>

            <label className="block text-xs space-y-1">
              <span className="font-semibold">Notes</span>
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={INPUT_CLS} placeholder="Pigment code, drying notes, modifier added…" />
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[34px] px-4 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold cursor-pointer"
              >
                Save Ink
              </button>
            </div>
          </form>
        ) : selectedInk ? (
          <div className="p-4 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-3">
                <span
                  className="w-12 h-12 rounded-xl border border-black/15 shrink-0"
                  style={{ backgroundColor: getInkPreviewHex(selectedInk, paperHex) }}
                />
                <div>
                  <h3 className="font-serif text-lg font-bold m-0 leading-tight">{selectedInk.name}</h3>
                  <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                    {selectedInk.brand || 'Unbranded'} · <span className="capitalize">{selectedInk.type}</span>
                  </p>
                </div>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => openEditForm(selectedInk)}
                  className="px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold hover:bg-paper-border/20 cursor-pointer"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => setPendingDeleteInk(selectedInk)}
                  className="px-2.5 py-1 rounded-lg border border-red-500/40 text-red-700 dark:text-red-300 text-xs font-semibold hover:bg-red-500/10 cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </div>

            {selectedInk.notes && (
              <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">{selectedInk.notes}</p>
            )}

            <dl className="grid grid-cols-3 gap-2 text-xs m-0 p-3 rounded-lg bg-paper-border/10 dark:bg-carbon-border/15 border border-paper-border/60 dark:border-carbon-border/60">
              <div>
                <dt className="text-[10px] font-mono uppercase text-paper-muted dark:text-carbon-muted">Opacity</dt>
                <dd className="font-mono font-semibold m-0 mt-0.5">{(selectedInk.opacityEstimate * 100).toFixed(1)}%</dd>
              </div>
              <div>
                <dt className="text-[10px] font-mono uppercase text-paper-muted dark:text-carbon-muted">Tint Str.</dt>
                <dd className="font-mono font-semibold m-0 mt-0.5">{selectedInk.tintStrength.toFixed(2)}×</dd>
              </div>
              <div>
                <dt className="text-[10px] font-mono uppercase text-paper-muted dark:text-carbon-muted">Density</dt>
                <dd className="font-mono font-semibold m-0 mt-0.5">{(selectedInk.densityGPerMl ?? 1.15).toFixed(2)} g/mL</dd>
              </div>
            </dl>

            {/* Compact 16-band K/S sparkline */}
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                <span>16-Band K (red) &amp; S (blue) Spectra</span>
                <span>400–700 nm</span>
              </div>
              <svg viewBox="0 0 260 64" className="w-full h-16 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15" aria-label="Kubelka-Munk K and S spectral curves">
                {(() => {
                  const maxVal = Math.max(0.5, ...selectedInk.kSpectrum, ...selectedInk.sSpectrum);
                  const toPts = (arr: number[]) =>
                    arr.map((v, i) => `${(i / 15) * 244 + 8},${56 - (v / maxVal) * 48}`).join(' ');
                  return (
                    <>
                      <polyline fill="none" stroke="#c85a32" strokeWidth="2" points={toPts(selectedInk.kSpectrum)} />
                      <polyline fill="none" stroke="#3b82f6" strokeWidth="2" strokeDasharray="4 2" points={toPts(selectedInk.sSpectrum)} />
                    </>
                  );
                })()}
              </svg>
            </div>

            {/* Wet vs Dry Curing Shift Tracker */}
            <div className="p-3 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 dark:bg-carbon-border/15 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
                  Wet vs. Dry Curing Shift
                </h4>
                {selectedInk.wetDryShift && (
                  <span className="text-[11px] font-mono font-semibold text-paper-text dark:text-carbon-text">
                    ΔE {selectedInk.wetDryShift.deltaE.toFixed(2)} · ΔL*{' '}
                    {selectedInk.wetDryShift.deltaL >= 0 ? '+' : ''}
                    {selectedInk.wetDryShift.deltaL.toFixed(1)}
                  </span>
                )}
              </div>
              {selectedInk.wetDryShift ? (
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  <span
                    className="w-5 h-5 rounded border border-black/20"
                    style={{ backgroundColor: selectedInk.wetDryShift.wetHex }}
                    title="Wet proof swatch"
                  />
                  <span>Wet {selectedInk.wetDryShift.wetHex.toUpperCase()}</span>
                  <span>→</span>
                  <span
                    className="w-5 h-5 rounded border border-black/20"
                    style={{ backgroundColor: selectedInk.wetDryShift.dryHex }}
                    title="Cured dry swatch"
                  />
                  <span>Dry {selectedInk.wetDryShift.dryHex.toUpperCase()}</span>
                </div>
              ) : (
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
                  Log a wet proof swatch vs. cured dry swatch to track dry-down darkening or dulling.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <label className="inline-flex items-center gap-1">
                  <span>Wet</span>
                  <input
                    type="color"
                    value={wetSwatchHex}
                    onChange={(e) => setWetSwatchHex(e.target.value)}
                    className="w-6 h-5 border-0 bg-transparent cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-1">
                  <span>Dry</span>
                  <input
                    type="color"
                    value={drySwatchHex}
                    onChange={(e) => setDrySwatchHex(e.target.value)}
                    className="w-6 h-5 border-0 bg-transparent cursor-pointer"
                  />
                </label>
                <input
                  type="text"
                  value={wetDryNotes}
                  onChange={(e) => setWetDryNotes(e.target.value)}
                  placeholder="Optional dry-down note…"
                  className="flex-1 min-w-[110px] px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const shift = computeWetDryShift(wetSwatchHex, drySwatchHex, wetDryNotes);
                    await onSaveInk({ ...selectedInk, wetDryShift: shift });
                    onNotify(
                      `Logged wet→dry shift for "${selectedInk.name}" (ΔE ${shift.deltaE.toFixed(2)}, ΔL* ${shift.deltaL.toFixed(1)}).`
                    );
                  }}
                  className="px-2.5 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-semibold hover:bg-paper-border/20 cursor-pointer"
                >
                  Log Shift
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
                Calibration History ({selectedInk.calibrationHistory.length})
              </h4>
              {selectedInk.calibrationHistory.length === 0 ? (
                <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                  Not calibrated yet. Print a test card and run Scan &amp; Fit to replace the initial estimate.
                </p>
              ) : (
                <ul className="space-y-1.5 m-0 p-0 list-none max-h-40 overflow-y-auto">
                  {selectedInk.calibrationHistory.toReversed().map((h) => (
                    <li
                      key={h.id}
                      className="text-[11px] font-mono p-2 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 flex justify-between gap-2"
                    >
                      <span>
                        {new Date(h.date).toLocaleDateString()} · {h.source} ({h.patchCount} patches)
                      </span>
                      <span className="font-semibold">
                        ΔE {h.meanDeltaE.toFixed(2)} (max {h.maxDeltaE.toFixed(2)})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="p-8 text-center rounded-xl border border-dashed border-paper-border dark:border-carbon-border text-xs text-paper-muted dark:text-carbon-muted">
            Select an ink on the left to inspect its 16-band Kubelka-Munk K/S spectra, hiding power, and calibration history.
          </div>
        )}
      </div>

      <StudioConfirmDialog
        open={pendingDeleteInk !== null}
        onOpenChange={(open) => {
          if (!open && !deletingInk) {
            setPendingDeleteInk(null);
          }
        }}
        variant="danger"
        title="Delete Ink from Library?"
        description={
          pendingDeleteInk
            ? `Delete "${pendingDeleteInk.name}" from your local Ink Library? This permanently removes the ink and its calibration history from this browser.`
            : ''
        }
        confirmLabel={deletingInk ? 'Deleting…' : 'Delete Ink'}
        cancelLabel="Cancel"
        busy={deletingInk}
        onConfirm={handleConfirmDelete}
      >
        {pendingDeleteInk && (
          <div className="flex items-center gap-3 p-2.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15">
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-lg border border-black/15 shrink-0"
              style={{ backgroundColor: getInkPreviewHex(pendingDeleteInk, paperHex) }}
            />
            <div className="min-w-0">
              <div className="font-semibold text-paper-text dark:text-carbon-text truncate">
                {pendingDeleteInk.name}
              </div>
              <div className="text-[11px] text-paper-muted dark:text-carbon-muted truncate">
                {pendingDeleteInk.brand || 'Unbranded'} · <span className="capitalize">{pendingDeleteInk.type}</span>
              </div>
            </div>
          </div>
        )}
      </StudioConfirmDialog>
    </div>
  );
};
