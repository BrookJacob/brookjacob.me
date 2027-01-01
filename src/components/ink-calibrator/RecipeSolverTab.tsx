import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FC, type MouseEvent as ReactMouseEvent } from 'react';
import {
  generateInkId,
  serializeRecipesCsv,
  type InkRecord,
  type SavedRecipe,
} from '../../lib/inkLibrary';
import { loadScanFile, drawRgbaToCanvas } from '../../lib/imageLoader';
import { rgbToHex } from '../../lib/colorMath';
import { parsePaletteText } from '../../lib/paletteIO';
import { parseProjectManifest, readStoreZipArchive } from '../../lib/projectExport';
import { computePassBatchGrams } from '../../lib/quantizationPreflight';
import {
  computeBatchQuantities,
  solveInkRecipes,
  solveProjectPassRecipes,
  type OpacityPreference,
  type ProjectPassRecipe,
  type RecipeCandidate,
  type RecipeSolverConstraints,
} from '../../lib/recipeSolver';
import type {
  InkStudioWorkerRequest,
  InkStudioWorkerResponse,
} from '../../workers/inkFitting.worker';
import { BoundedNumberInput, downloadBlob, GooglePhotosImportButton, IconExport, IconUpload } from '../studios/shared';

export interface RecipeSolverTabProps {
  inks: InkRecord[];
  pigmentInks: InkRecord[];
  inksById: Map<string, InkRecord>;
  recipes: SavedRecipe[];
  paperHex: string;
  incomingProjectZip?: { bytes: Uint8Array; name: string } | null;
  onProjectZipLoaded?: (zip: { bytes: Uint8Array; name: string }) => void;
  onSaveRecipe: (recipe: SavedRecipe) => Promise<SavedRecipe>;
  onDeleteRecipe: (id: string) => Promise<void>;
  onNotify: (msg: string, variant?: 'info' | 'error') => void;
}

const INPUT_CLS =
  'w-full px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs text-paper-text dark:text-carbon-text focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent';

export const RecipeSolverTab: FC<RecipeSolverTabProps> = ({
  inks,
  pigmentInks,
  inksById,
  recipes,
  paperHex,
  incomingProjectZip,
  onProjectZipLoaded,
  onSaveRecipe,
  onDeleteRecipe,
  onNotify,
}) => {
  const [targetHex, setTargetHex] = useState('#2d7a47');
  const [substrateHex, setSubstrateHex] = useState(paperHex);
  const [maxInks, setMaxInks] = useState<1 | 2 | 3>(3);
  const [allowExtender, setAllowExtender] = useState(true);
  const [opacityPref, setOpacityPref] = useState<OpacityPreference>('any');
  const [allowedIds, setAllowedIds] = useState<string[]>([]);
  const [batchSize, setBatchSize] = useState(15);
  const [batchBasis, setBatchBasis] = useState<'weight' | 'volume'>('weight');

  // Optional eyedropper image for sampling target or substrate
  const [sampleImg, setSampleImg] = useState<{ rgba: Uint8ClampedArray; w: number; h: number } | null>(null);
  const [sampleTarget, setSampleTarget] = useState<'target' | 'substrate'>('target');
  const sampleCanvasRef = useRef<HTMLCanvasElement>(null);
  const sampleFileRef = useRef<HTMLInputElement>(null);

  // Results & Save form
  const [results, setResults] = useState<RecipeCandidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<RecipeCandidate | null>(null);
  const [saveName, setSaveName] = useState('');
  const [saveEdition, setSaveEdition] = useState('');
  const [savePass, setSavePass] = useState('1');
  const [saveNotes, setSaveNotes] = useState('');
  const [recipeSearch, setRecipeSearch] = useState('');

  // Per-project sequential pass planner & edition batch sheet
  const [projectPasses, setProjectPasses] = useState<
    Array<{ pass: number; hex: string; coveragePercent?: number }>
  >([]);
  const [projectPaper, setProjectPaper] = useState(paperHex);
  const [projectName, setProjectName] = useState('Edition Project');
  const [projectAspect, setProjectAspect] = useState(0.75);
  const [editionCount, setEditionCount] = useState(25);
  const [editionWidthIn, setEditionWidthIn] = useState(8);
  const [wastePerPassG, setWastePerPassG] = useState(4);
  const [projectPlan, setProjectPlan] = useState<ProjectPassRecipe[]>([]);
  const projectFileRef = useRef<HTMLInputElement>(null);

  // Offload spectral recipe solving & multi-pass project planning to inkFitting.worker.ts
  const solverWorkerRef = useRef<Worker | null>(null);
  const solverReqIdRef = useRef<number>(1);
  const latestRecipeReqIdRef = useRef<number>(0);
  const latestProjectReqIdRef = useRef<number>(0);
  const pendingRecipeNotifyRef = useRef<boolean>(false);
  const pendingProjectMsgRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(
      new URL('../../workers/inkFitting.worker.ts', import.meta.url),
      { type: 'module' }
    );
    worker.onmessage = (event: MessageEvent<InkStudioWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'recipesSolved' && msg.requestId === latestRecipeReqIdRef.current) {
        setResults(msg.recipes);
        setSelectedCandidate(msg.recipes[0] ?? null);
        if (pendingRecipeNotifyRef.current && msg.recipes.length === 0) {
          onNotify('No inks allowed or available to solve a recipe.', 'error');
        }
        pendingRecipeNotifyRef.current = false;
        return;
      }
      if (msg.type === 'projectSolved' && msg.requestId === latestProjectReqIdRef.current) {
        setProjectPlan(msg.plan);
        const note = pendingProjectMsgRef.current;
        pendingProjectMsgRef.current = null;
        if (note) {
          onNotify(note.replace('{count}', String(msg.plan.length)));
        }
        return;
      }
      if (msg.type === 'error') {
        onNotify(msg.message, 'error');
      }
    };
    solverWorkerRef.current = worker;
    return () => {
      worker.terminate();
      solverWorkerRef.current = null;
    };
  }, [onNotify]);

  const dispatchSolveRecipes = useCallback(
    (
      tHex: string,
      sHex: string,
      constraints: RecipeSolverConstraints,
      notifyOnEmpty: boolean
    ) => {
      const worker = solverWorkerRef.current;
      const reqId = solverReqIdRef.current++;
      latestRecipeReqIdRef.current = reqId;
      pendingRecipeNotifyRef.current = notifyOnEmpty;
      if (worker) {
        worker.postMessage({
          type: 'solveRecipes',
          requestId: reqId,
          targetHex: tHex,
          substrateHex: sHex,
          inks,
          constraints,
        } satisfies InkStudioWorkerRequest);
        return;
      }
      const solved = solveInkRecipes(tHex, sHex, inks, constraints);
      setResults(solved);
      setSelectedCandidate(solved[0] ?? null);
      if (notifyOnEmpty && solved.length === 0) {
        onNotify('No inks allowed or available to solve a recipe.', 'error');
      }
    },
    [inks, onNotify]
  );

  const dispatchSolveProject = useCallback(
    (
      passTargets: Array<{ pass: number; hex: string }>,
      pHex: string,
      constraints: RecipeSolverConstraints,
      notifyTemplate: string
    ) => {
      const worker = solverWorkerRef.current;
      const reqId = solverReqIdRef.current++;
      latestProjectReqIdRef.current = reqId;
      pendingProjectMsgRef.current = notifyTemplate;
      if (worker) {
        worker.postMessage({
          type: 'solveProject',
          requestId: reqId,
          passTargets,
          paperHex: pHex,
          inks,
          constraints,
        } satisfies InkStudioWorkerRequest);
        return;
      }
      const plan = solveProjectPassRecipes(passTargets, pHex, inks, constraints);
      setProjectPlan(plan);
      onNotify(notifyTemplate.replace('{count}', String(plan.length)));
    },
    [inks, onNotify]
  );

  const ingestProjectZipBytes = (
    bytes: Uint8Array,
    fallbackName = 'Edition Project',
    notifyTemplate = 'Planned {count} edition passes.'
  ) => {
    const entries = readStoreZipArchive(bytes);
    const manifestBytes = entries.get('project.json');
    if (!manifestBytes) throw new Error('ZIP missing project.json manifest.');
    const manifest = parseProjectManifest(new TextDecoder().decode(manifestBytes));
    const pHex = manifest.paperHex || paperHex;
    const passTargets = manifest.passes.map((p) => ({
      pass: p.pass,
      hex: p.targetHex,
      coveragePercent: p.coveragePercent,
    }));
    setProjectName(manifest.name || fallbackName);
    setProjectAspect(manifest.width > 0 ? manifest.height / manifest.width : 0.75);
    setProjectPaper(pHex);
    setProjectPasses(passTargets);
    dispatchSolveProject(
      passTargets,
      pHex,
      {
        allowedInkIds: allowedIds.length > 0 ? allowedIds : undefined,
        maxInks,
        allowExtender,
        opacityPreference: opacityPref,
        topK: 3,
      },
      notifyTemplate
    );
    return passTargets.length;
  };

  useEffect(() => {
    if (!incomingProjectZip || inks.length === 0) return;
    try {
      ingestProjectZipBytes(
        incomingProjectZip.bytes,
        incomingProjectZip.name,
        `Planned {count} edition passes from "${incomingProjectZip.name}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to parse handed-off project ZIP.', 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingProjectZip, inks.length]);

  useEffect(() => {
    setAllowedIds((prev) => (prev.length === 0 ? pigmentInks.map((i) => i.id) : prev));
  }, [pigmentInks]);

  useEffect(() => {
    if (sampleImg && sampleCanvasRef.current) {
      drawRgbaToCanvas(sampleCanvasRef.current, sampleImg.rgba, sampleImg.w, sampleImg.h);
    }
  }, [sampleImg]);

  const handleSolve = () => {
    dispatchSolveRecipes(
      targetHex,
      substrateHex,
      {
        allowedInkIds: allowedIds.length > 0 ? allowedIds : undefined,
        maxInks,
        allowExtender,
        opacityPreference: opacityPref,
        topK: 8,
      },
      true
    );
  };

  useEffect(() => {
    if (pigmentInks.length > 0 && results.length === 0) {
      dispatchSolveRecipes(
        targetHex,
        substrateHex,
        {
          maxInks,
          allowExtender,
          opacityPreference: opacityPref,
          topK: 6,
        },
        false
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pigmentInks.length]);

  const ingestSampleFile = async (file: File) => {
    try {
      const decoded = await loadScanFile(file, 640);
      setSampleImg({ rgba: decoded.previewRgba, w: decoded.previewWidth, h: decoded.previewHeight });
      decoded.dispose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not decode image.', 'error');
    }
  };

  const handleSampleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await ingestSampleFile(file);
  };

  const handleSampleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!sampleImg) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(sampleImg.w - 1, Math.floor(((e.clientX - rect.left) / rect.width) * sampleImg.w)));
    const y = Math.max(0, Math.min(sampleImg.h - 1, Math.floor(((e.clientY - rect.top) / rect.height) * sampleImg.h)));
    const i = (y * sampleImg.w + x) * 4;
    const hex = rgbToHex(sampleImg.rgba[i], sampleImg.rgba[i + 1], sampleImg.rgba[i + 2]);
    if (sampleTarget === 'target') setTargetHex(hex);
    else setSubstrateHex(hex);
    onNotify(`Sampled ${hex.toUpperCase()} as ${sampleTarget}.`);
  };

  const handleSaveSelected = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCandidate) return;
    const now = new Date().toISOString();
    await onSaveRecipe({
      id: generateInkId('rec'),
      name: saveName.trim() || `Mix for ${targetHex.toUpperCase()}`,
      edition: saveEdition.trim() || undefined,
      passNumber: Math.max(1, parseInt(savePass, 10) || 1),
      substrateHex,
      targetHex,
      predictedHex: selectedCandidate.predictedHex,
      deltaE: selectedCandidate.deltaE,
      ingredients: selectedCandidate.ingredients,
      notes: saveNotes.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    });
    setSaveName('');
    setSaveNotes('');
    onNotify('Saved recipe to local Ink Library.');
  };

  const handleProjectFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      let passTargets: Array<{ pass: number; hex: string }> = [];
      let pHex = paperHex;

      if (file.name.toLowerCase().endsWith('.zip')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        ingestProjectZipBytes(
          bytes,
          file.name,
          'Generated sequential recipes & batch weights for {count} passes (also synced to Proof Comparator tab).'
        );
        onProjectZipLoaded?.({ bytes, name: file.name });
        return;
      } else {
        const text = await file.text();
        try {
          const parsed = JSON.parse(text) as Record<string, unknown>;
          if (typeof parsed.paperHex === 'string') pHex = parsed.paperHex;
        } catch {
          // ignore
        }
        const hexes = parsePaletteText(text);
        if (hexes.length === 0) throw new Error('No valid pass colors found in file.');
        passTargets = hexes.map((hex, i) => ({ pass: i + 1, hex }));
      }

      setProjectPaper(pHex);
      setProjectPasses(passTargets);
      dispatchSolveProject(
        passTargets,
        pHex,
        {
          allowedInkIds: allowedIds.length > 0 ? allowedIds : undefined,
          maxInks,
          allowExtender,
          opacityPreference: opacityPref,
          topK: 3,
        },
        'Generated sequential recipes for {count} passes.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not import project/palette.', 'error');
    }
  };

  const filteredRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    if (!q) return recipes;
    return recipes.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.edition ?? '').toLowerCase().includes(q) ||
        (r.notes ?? '').toLowerCase().includes(q)
    );
  }, [recipes, recipeSearch]);

  const handleExportRecipes = (format: 'json' | 'csv') => {
    if (recipes.length === 0) return;
    if (format === 'csv') {
      downloadBlob(
        new Blob([serializeRecipesCsv(recipes)], { type: 'text/csv;charset=utf-8' }),
        'ink-recipes.csv'
      );
    } else {
      downloadBlob(
        new Blob([JSON.stringify(recipes, null, 2)], { type: 'application/json;charset=utf-8' }),
        'ink-recipes.json'
      );
    }
    onNotify(`Exported ${recipes.length} saved recipes as .${format}.`);
  };

  const toggleAllowed = (id: string) => {
    setAllowedIds((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id]
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Solver Inputs */}
        <section className="xl:col-span-5 p-4 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg space-y-3">
          <h3 className="font-serif text-base font-bold m-0">Recipe Solver</h3>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs space-y-1">
              <span className="font-semibold">Target Color</span>
              <div className="flex items-center gap-2">
                <input type="color" value={targetHex} onChange={(e) => setTargetHex(e.target.value)} className="w-9 h-8 rounded border border-paper-border cursor-pointer" />
                <input value={targetHex} onChange={(e) => setTargetHex(e.target.value)} className={`${INPUT_CLS} font-mono`} />
              </div>
            </label>
            <label className="block text-xs space-y-1">
              <span className="font-semibold">Substrate (Paper / Under)</span>
              <div className="flex items-center gap-2">
                <input type="color" value={substrateHex} onChange={(e) => setSubstrateHex(e.target.value)} className="w-9 h-8 rounded border border-paper-border cursor-pointer" />
                <input value={substrateHex} onChange={(e) => setSubstrateHex(e.target.value)} className={`${INPUT_CLS} font-mono`} />
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => sampleFileRef.current?.click()}
              className="px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 cursor-pointer"
            >
              Sample from image…
            </button>
            <input ref={sampleFileRef} type="file" accept="image/*" onChange={(e) => void handleSampleImageUpload(e)} className="hidden" />
            <GooglePhotosImportButton
              variant="compact"
              label="From Google Photos…"
              maxDim={2048}
              onSelectFile={ingestSampleFile}
              onError={(msg) => onNotify(msg, 'error')}
            />
            {sampleImg && (
              <select
                value={sampleTarget}
                onChange={(e) => setSampleTarget(e.target.value as 'target' | 'substrate')}
                className="px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg text-xs"
              >
                <option value="target">Click sets Target</option>
                <option value="substrate">Click sets Substrate</option>
              </select>
            )}
          </div>
          {sampleImg && (
            <canvas
              ref={sampleCanvasRef}
              onClick={handleSampleClick}
              className="w-full max-h-40 object-contain rounded-lg border border-paper-border cursor-crosshair"
              aria-label="Click image to sample target or substrate color"
            />
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-xs space-y-1">
              <span className="font-semibold">Max Inks per Mix</span>
              <select value={maxInks} onChange={(e) => setMaxInks(Number(e.target.value) as 1 | 2 | 3)} className={INPUT_CLS}>
                <option value={1}>1 ink</option>
                <option value={2}>Up to 2 inks</option>
                <option value={3}>Up to 3 inks</option>
              </select>
            </label>
            <label className="block text-xs space-y-1">
              <span className="font-semibold">Opacity Preference</span>
              <select value={opacityPref} onChange={(e) => setOpacityPref(e.target.value as OpacityPreference)} className={INPUT_CLS}>
                <option value="any">Any</option>
                <option value="transparent">Transparent</option>
                <option value="semi-transparent">Semi-transparent</option>
                <option value="opaque">Opaque</option>
              </select>
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={allowExtender} onChange={(e) => setAllowExtender(e.target.checked)} />
            <span>Allow transparent extender / base dilution</span>
          </label>

          <div className="space-y-1.5">
            <span className="text-xs font-semibold block">Allowed Library Inks</span>
            <div className="flex flex-wrap gap-1.5">
              {pigmentInks.map((ink) => {
                const active = allowedIds.includes(ink.id);
                return (
                  <button
                    key={ink.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleAllowed(ink.id)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] cursor-pointer ${
                      active ? 'border-paper-accent bg-paper-accent/10 font-semibold' : 'border-paper-border opacity-55'
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-xs border border-black/20" style={{ backgroundColor: ink.nominalHex }} />
                    {ink.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <label className="block text-xs space-y-1">
              <span className="font-semibold">Batch Size ({batchBasis === 'weight' ? 'g' : 'mL'})</span>
              <BoundedNumberInput
                min={1}
                max={1000}
                step={1}
                value={batchSize}
                onChange={setBatchSize}
                className={`${INPUT_CLS} font-mono`}
              />
            </label>
            <label className="block text-xs space-y-1">
              <span className="font-semibold">Measure By</span>
              <select value={batchBasis} onChange={(e) => setBatchBasis(e.target.value as 'weight' | 'volume')} className={INPUT_CLS}>
                <option value="weight">Weight (grams)</option>
                <option value="volume">Volume (mL)</option>
              </select>
            </label>
          </div>

          <button
            type="button"
            onClick={handleSolve}
            className="w-full min-h-[38px] rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            Solve Ranked Recipes
          </button>
        </section>

        {/* Ranked Results & Batch Breakdown */}
        <section className="xl:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-serif text-base font-bold m-0">Ranked Formulas</h3>
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <span className="inline-flex items-center gap-1">
                <span className="w-4 h-4 rounded border border-black/20" style={{ backgroundColor: targetHex }} /> Target
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-4 h-4 rounded border border-black/20" style={{ backgroundColor: substrateHex }} /> Substrate
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
            {results.map((r) => {
              const active = selectedCandidate?.rank === r.rank;
              return (
                <button
                  key={r.rank}
                  type="button"
                  onClick={() => setSelectedCandidate(r)}
                  className={`text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                    active
                      ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/5'
                      : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:border-paper-accent/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-6 w-12 rounded overflow-hidden border border-black/15">
                        <div className="w-1/2" style={{ backgroundColor: targetHex }} />
                        <div className="w-1/2" style={{ backgroundColor: r.predictedHex }} />
                      </div>
                      <span className="font-mono text-xs font-bold">#{r.rank}</span>
                    </div>
                    <span className={`font-mono text-xs font-semibold ${r.deltaE <= 3 ? 'text-emerald-600' : r.deltaE <= 6 ? 'text-amber-600' : 'text-red-600'}`}>
                      ΔE {r.deltaE.toFixed(2)}
                    </span>
                  </div>
                  <p className="text-[11px] m-0 text-paper-text dark:text-carbon-text">
                    {r.ingredients.map((i) => `${i.inkName} ${(i.ratio * 100).toFixed(0)}%`).join(' + ')}
                  </p>
                  <p className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted m-0">
                    Pred {r.predictedHex.toUpperCase()} · Opacity {(r.opacityEstimate * 100).toFixed(0)}%
                  </p>
                </button>
              );
            })}
          </div>

          {selectedCandidate && (
            <form onSubmit={handleSaveSelected} className="p-4 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg space-y-3">
              <div className="flex justify-between items-center">
                <h4 className="font-serif text-sm font-bold m-0">
                  Batch Mix ({batchSize} {batchBasis === 'weight' ? 'g' : 'mL'}) &amp; Save Recipe
                </h4>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                  Uses per-ink density (g/mL)
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono border-collapse">
                  <thead>
                    <tr className="border-b border-paper-border dark:border-carbon-border text-left text-[10px] uppercase text-paper-muted dark:text-carbon-muted">
                      <th className="py-1 pr-2">Ink</th>
                      <th className="py-1 px-2 text-right">Parts</th>
                      <th className="py-1 px-2 text-right">%</th>
                      <th className="py-1 px-2 text-right">Grams</th>
                      <th className="py-1 pl-2 text-right">mL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {computeBatchQuantities(selectedCandidate.ingredients, inksById, batchSize, batchBasis).map((row) => (
                      <tr key={row.inkId} className="border-b border-paper-border/40 dark:border-carbon-border/40">
                        <td className="py-1.5 pr-2 font-sans font-medium">{row.inkName}</td>
                        <td className="py-1.5 px-2 text-right">{row.parts.toFixed(1)}</td>
                        <td className="py-1.5 px-2 text-right">{row.percent.toFixed(1)}%</td>
                        <td className="py-1.5 px-2 text-right font-semibold">{row.grams.toFixed(2)} g</td>
                        <td className="py-1.5 pl-2 text-right">{row.ml.toFixed(2)} mL</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Recipe name (e.g. Dusk Sky)" className={INPUT_CLS} />
                <input value={saveEdition} onChange={(e) => setSaveEdition(e.target.value)} placeholder="Edition / project" className={INPUT_CLS} />
                <input type="number" min="1" value={savePass} onChange={(e) => setSavePass(e.target.value)} placeholder="Pass #" className={INPUT_CLS} />
              </div>
              <div className="flex gap-2">
                <input value={saveNotes} onChange={(e) => setSaveNotes(e.target.value)} placeholder="Optional notes (paper, modifier, temperature…)" className={INPUT_CLS} />
                <button type="submit" className="min-h-[34px] px-4 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer whitespace-nowrap">
                  Save Recipe
                </button>
              </div>
            </form>
          )}
        </section>
      </div>

      {/* Per-Project Mode */}
      <section className="p-4 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-serif text-base font-bold m-0">Per-Project Pass Planner</h3>
            <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
              Load a Quantization Studio palette JSON (<code>linocut-palette-v1</code>) or project ZIP (<code>linocut-project-v1</code>) to solve every pass in order, chaining each pass’s predicted result as the next substrate.
            </p>
          </div>
          <button
            type="button"
            onClick={() => projectFileRef.current?.click()}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold hover:bg-paper-border/20 cursor-pointer"
          >
            <IconUpload className="w-3.5 h-3.5" />
            Load Quantization Export
          </button>
          <input ref={projectFileRef} type="file" accept=".json,.zip,.gpl,.txt" onChange={(e) => void handleProjectFile(e)} className="hidden" />
        </div>

        {projectPasses.length > 0 && projectPlan.length > 0 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/10 dark:bg-carbon-border/15 text-[11px] font-mono">
              <div>
                <strong>{projectName}</strong> · Paper:{' '}
                <span
                  className="inline-block w-3 h-3 rounded-xs border border-black/20 align-middle mx-1"
                  style={{ backgroundColor: projectPaper }}
                />
                {projectPaper.toUpperCase()}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1">
                  <span>Edition:</span>
                  <BoundedNumberInput
                    min={1}
                    max={500}
                    integer
                    value={editionCount}
                    onChange={setEditionCount}
                    className="w-14 px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
                  />
                </label>
                <label className="inline-flex items-center gap-1">
                  <span>Width (in):</span>
                  <BoundedNumberInput
                    min={2}
                    max={36}
                    step={0.5}
                    value={editionWidthIn}
                    onChange={setEditionWidthIn}
                    className="w-14 px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
                  />
                </label>
                <label className="inline-flex items-center gap-1">
                  <span>Slab Waste (g):</span>
                  <BoundedNumberInput
                    min={0}
                    max={25}
                    step={0.5}
                    value={wastePerPassG}
                    onChange={setWastePerPassG}
                    className="w-14 px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const totalAreaCm2 = editionWidthIn * 2.54 * (editionWidthIn * projectAspect * 2.54);
                    const rows = ['Pass,TargetHex,Coverage%,BatchGrams,Formula(Grams)'];
                    projectPlan.forEach((step, idx) => {
                      const covPct =
                        projectPasses
                          .slice(idx)
                          .reduce((acc, p) => acc + (p.coveragePercent ?? 100 / projectPlan.length), 0);
                      const batchG = computePassBatchGrams({
                        totalAreaCm2,
                        coveragePct: covPct,
                        editionSize: editionCount,
                        wasteAllowanceGrams: wastePerPassG,
                      });
                      const formula = step.best
                        ? computeBatchQuantities(step.best.ingredients, inksById, batchG, 'weight')
                            .map((q) => `${q.inkName} ${q.grams.toFixed(1)}g`)
                            .join(' + ')
                        : 'No formula';
                      rows.push(
                        `${step.pass},${step.targetHex.toUpperCase()},${Math.min(100, covPct).toFixed(1)},${batchG},"${formula}"`
                      );
                    });
                    downloadBlob(
                      new Blob([rows.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' }),
                      `batch-mixing-sheet-${editionCount}ed.csv`
                    );
                    onNotify(`Exported edition batch mixing sheet (.csv) for ${editionCount} prints.`);
                  }}
                  className="px-2.5 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-semibold hover:bg-paper-border/20 cursor-pointer"
                >
                  Export Batch CSV
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {projectPlan.map((step, idx) => {
                const totalAreaCm2 = editionWidthIn * 2.54 * (editionWidthIn * projectAspect * 2.54);
                const covPct = Math.min(
                  100,
                  projectPasses
                    .slice(idx)
                    .reduce((acc, p) => acc + (p.coveragePercent ?? 100 / projectPlan.length), 0)
                );
                const batchG = computePassBatchGrams({
                  totalAreaCm2,
                  coveragePct: covPct,
                  editionSize: editionCount,
                  wasteAllowanceGrams: wastePerPassG,
                });
                const batchRows = step.best
                  ? computeBatchQuantities(step.best.ingredients, inksById, batchG, 'weight')
                  : [];

                return (
                  <div key={step.pass} className="p-3 rounded-lg border border-paper-border dark:border-carbon-border space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold">
                        Pass {step.pass} · {batchG.toFixed(1)} g
                      </span>
                      <span className="font-mono text-[11px]">ΔE {step.deltaE.toFixed(2)}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                      <span className="w-5 h-5 rounded border border-black/15" style={{ backgroundColor: step.substrateHex }} title="Substrate" />
                      <span>→</span>
                      <span className="w-5 h-5 rounded border border-black/15" style={{ backgroundColor: step.predictedResultHex }} title="Predicted" />
                      <span className="ml-1">(Target {step.targetHex.toUpperCase()})</span>
                      <span className="w-4 h-4 rounded border border-black/15" style={{ backgroundColor: step.targetHex }} />
                    </div>
                    <p className="text-[11px] m-0">
                      {batchRows.length > 0
                        ? batchRows.map((q) => `${q.inkName} ${q.grams.toFixed(1)}g (${q.percent.toFixed(0)}%)`).join(' + ')
                        : 'No formula found'}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Saved Recipes Searchable List */}
      <section className="p-4 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-serif text-base font-bold m-0">Saved Recipes ({recipes.length})</h3>
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={recipeSearch}
              onChange={(e) => setRecipeSearch(e.target.value)}
              placeholder="Search recipes or editions…"
              className="px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg text-xs"
            />
            <button
              type="button"
              disabled={recipes.length === 0}
              onClick={() => handleExportRecipes('csv')}
              className="px-2.5 py-1 rounded-lg border border-paper-border text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <IconExport className="w-3 h-3" /> CSV
            </button>
            <button
              type="button"
              disabled={recipes.length === 0}
              onClick={() => handleExportRecipes('json')}
              className="px-2.5 py-1 rounded-lg border border-paper-border text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <IconExport className="w-3 h-3" /> JSON
            </button>
          </div>
        </div>

        {filteredRecipes.length === 0 ? (
          <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
            No saved recipes yet. Solve a formula above and click Save Recipe to build repeatable edition records.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-60 overflow-y-auto">
            {filteredRecipes.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-6 w-10 rounded overflow-hidden border border-black/15 shrink-0">
                    <div className="w-1/2" style={{ backgroundColor: r.targetHex }} />
                    <div className="w-1/2" style={{ backgroundColor: r.predictedHex }} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {r.name}
                      {r.edition ? ` · ${r.edition}` : ''}
                      {r.passNumber ? ` (Pass ${r.passNumber})` : ''}
                    </div>
                    <div className="text-[11px] text-paper-muted dark:text-carbon-muted truncate">
                      {r.ingredients.map((i) => `${i.inkName} ${(i.ratio * 100).toFixed(0)}%`).join(' + ')}
                      {r.notes ? ` — ${r.notes}` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px]">ΔE {r.deltaE.toFixed(1)}</span>
                  <button
                    type="button"
                    onClick={() => void onDeleteRecipe(r.id)}
                    className="px-2 py-0.5 rounded border border-red-500/40 text-red-700 dark:text-red-300 text-[11px] cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
