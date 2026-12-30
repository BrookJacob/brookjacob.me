/**
 * PastelChalkStudio Component
 *
 * Interactive Soft/Chalk Pastel and Oil Pastel studio built on shared StudioShell,
 * useStudioWorkspace, StudioCanvasStage, StudioInspector, and StudioExportDialog.
 * Emulates dry chalk catching Ingres laid & sanded paper tooth with directional
 * chamois smudging, plus thick buttery oil-pastel impasto with raking-light relief.
 */
import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState, type FC } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  DEFAULT_PASTEL_PARAMS,
  NEOCOLOR_II_30_SET,
  PAPER_TYPE_OPTIONS,
  PASTEL_PAPER_PRESETS,
  buildPastelRecipeNotes,
  renderPastelViewRgba,
  type PastelChalkParams,
  type PastelMedium,
  type PastelPaperType,
  type PastelViewMode,
} from '../lib/pastelChalk';
import { usePastelChalkWorker } from '../hooks/usePastelChalkWorker';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  validateImageTransforms,
  type ImageTransforms,
} from '../lib/imageTransforms';
import { injectPngDpi } from '../lib/pngExport';
import {
  buildHandoffUrl,
  canvasToPngBytes,
  consumeStudioHandoff,
  saveStudioHandoff,
} from '../lib/studioHandoff';
import { getStudioUrl } from '../lib/urls';
import {
  GooglePhotosExportButton,
  IconExport,
  STUDIO_SEG_ITEM_CLS,
  STUDIO_SELECT_CLS,
  SliderField,
  StudioArtworkSourcePanel,
  StudioCanvasStage,
  StudioCoachMarks,
  StudioExportDialog,
  StudioHeader,
  StudioHelpTip,
  StudioInspector,
  StudioPreflightCard,
  StudioRecipeNotesTab,
  StudioRecipePicker,
  StudioSection,
  StudioShell,
  StudioToolRail,
  clearDraft,
  downloadBlob,
  getFilenameStem,
  loadDraft,
  useDraftAutoSave,
  useSnapshotHistory,
  useStudioImageSource,
  useStudioWorkspace,
  type BoilerplateCompareMode,
  type BoilerplateStudioMode,
  type CoachMarkStep,
  type PreflightMetric,
  type PreflightWarning,
  type StudioRecipeItem,
  type StudioShortcutItem,
} from './studios/shared';

const ImageEditorDialog = lazy(() =>
  import('./studios/shared/ImageEditorDialog').then((m) => ({ default: m.ImageEditorDialog }))
);
const StudioTransferTileTab = lazy(() =>
  import('./studios/shared/StudioTransferTileTab').then((m) => ({ default: m.StudioTransferTileTab }))
);

interface PastelSnapshot {
  params: PastelChalkParams;
  isMirrored: boolean;
}

interface PastelDraft extends PastelSnapshot {
  imageTransforms: ImageTransforms;
  maxDimension: number;
  studioMode: BoilerplateStudioMode;
  compareMode: BoilerplateCompareMode;
}

const DRAFT_KEY = 'pastel-chalk-studio:draft:v1';
const PHOTO_DRAFT_KEY = 'pastel-chalk';
const COACH_KEY = 'pastel-chalk-studio:coach-dismissed:v1';

const INITIAL_SNAPSHOT: PastelSnapshot = {
  params: DEFAULT_PASTEL_PARAMS,
  isMirrored: false,
};

const COACH_STEPS: ReadonlyArray<CoachMarkStep> = [
  {
    title: 'Load artwork',
    body: 'Choose a sample study, upload a photo, import from Google Photos, drag & drop, or paste from your clipboard (Ctrl+V).',
  },
  {
    title: 'Choose Soft/Chalk or Oil Pastel',
    body: 'Switch between dry powdery chalk catching laid/sanded paper tooth and buttery oil-pastel impasto with raking-light ridge relief.',
  },
  {
    title: 'Pull sticks from the Neocolor II 30-tin',
    body: 'Every stroke uses only colors from the Caran d’Ache Neocolor II Box of 30. Toggle sticks in the tin, pick toned paper, and export a 300 DPI proof or Neocolor II reference card.',
  },
];

const RECIPES: ReadonlyArray<StudioRecipeItem<Partial<PastelChalkParams>>> = [
  {
    id: 'degas-ingres',
    label: 'Degas Ingres Soft Pastel',
    badge: 'Soft',
    description: 'Dry Neocolor II strokes catching ribbed Mi-Teintes Sand laid paper with gentle chamois smudge.',
    payload: {
      medium: 'soft-pastel',
      paperType: 'laid',
      paperHex: '#e7dbc6',
      paperScale: 1.0,
      toothStrength: 0.72,
      strokeWidth: 7,
      strokeLength: 22,
      pressure: 0.7,
      contourFollow: 0.8,
      smudgeAmount: 0.36,
      chalkiness: 0.34,
      vibrancy: 1.1,
      stickCount: 30,
      disabledStickCodes: [],
    },
  },
  {
    id: 'neocolor-wax-impasto',
    label: 'Neocolor II Wax Impasto',
    badge: 'Oil/Wax',
    description: 'Thick buttery Neocolor II wax-pastel strokes on woven linen with rich raking-light ridge relief.',
    payload: {
      medium: 'oil-pastel',
      paperType: 'canvas',
      paperHex: '#f1ece1',
      paperScale: 1.05,
      toothStrength: 0.48,
      strokeWidth: 8,
      strokeLength: 24,
      pressure: 0.84,
      contourFollow: 0.85,
      impastoRelief: 0.72,
      vibrancy: 1.24,
      stickCount: 30,
      disabledStickCodes: [],
    },
  },
  {
    id: 'uart-sanded-landscape',
    label: 'Sanded Board Pastel',
    badge: 'Grit',
    description: 'Vibrant multi-layer Neocolor II pastels packed tightly into UArt mineral-sanded ochre board.',
    payload: {
      medium: 'soft-pastel',
      paperType: 'sanded',
      paperHex: '#d8c5a3',
      paperScale: 0.9,
      toothStrength: 0.65,
      strokeWidth: 6,
      strokeLength: 18,
      pressure: 0.82,
      contourFollow: 0.75,
      smudgeAmount: 0.2,
      chalkiness: 0.24,
      vibrancy: 1.22,
      stickCount: 24,
      disabledStickCodes: [],
    },
  },
  {
    id: 'slate-nocturne-chalk',
    label: 'Nocturne Chalk on Slate',
    badge: '12-Stick',
    description: 'Focused 12-stick Neocolor II pull lifted off deep charcoal-slate laid paper.',
    payload: {
      medium: 'soft-pastel',
      paperType: 'laid',
      paperHex: '#3f454d',
      paperScale: 1.15,
      toothStrength: 0.8,
      strokeWidth: 7,
      strokeLength: 20,
      pressure: 0.64,
      contourFollow: 0.72,
      smudgeAmount: 0.3,
      chalkiness: 0.42,
      vibrancy: 1.14,
      stickCount: 12,
      disabledStickCodes: [],
    },
  },
  {
    id: 'terracotta-oil-sgraffito',
    label: 'Terracotta Wax Sgraffito',
    badge: '16-Stick',
    description: 'Expressive broad Neocolor II drags over warm terracotta cold-press cotton rag.',
    payload: {
      medium: 'oil-pastel',
      paperType: 'cold-press',
      paperHex: '#b87654',
      paperScale: 1.25,
      toothStrength: 0.64,
      strokeWidth: 10,
      strokeLength: 28,
      pressure: 0.72,
      contourFollow: 0.82,
      impastoRelief: 0.82,
      vibrancy: 1.3,
      stickCount: 16,
      disabledStickCodes: [],
    },
  },
  {
    id: 'velvet-portrait-smudge',
    label: 'Water-Blend Portrait',
    badge: 'Wash',
    description: 'Softly blended Neocolor II wash/smudge portrait on Ingres warm grey with velvety transitions.',
    payload: {
      medium: 'soft-pastel',
      paperType: 'laid',
      paperHex: '#cdc7bc',
      paperScale: 0.95,
      toothStrength: 0.58,
      strokeWidth: 6,
      strokeLength: 20,
      pressure: 0.78,
      contourFollow: 0.9,
      smudgeAmount: 0.68,
      chalkiness: 0.3,
      vibrancy: 1.06,
      stickCount: 30,
      disabledStickCodes: [],
    },
  },
];

const SHORTCUTS: ReadonlyArray<StudioShortcutItem> = [
  { keys: 'Ctrl / Cmd + Z', action: 'Undo last change' },
  { keys: 'Ctrl / Cmd + Y', action: 'Redo change (also Shift+Ctrl+Z)' },
  { keys: 'Ctrl / Cmd + V', action: 'Paste image from clipboard' },
  { keys: 'V / Z', action: 'Switch Pan / Zoom tool' },
  { keys: 'M', action: 'Toggle Mirror' },
  { keys: '1 – 4', action: 'Switch Pastel / Tooth / Flow / Stick Map view' },
  { keys: '+ / − / 0', action: 'Zoom in, zoom out, fit to screen' },
  { keys: '?', action: 'Toggle keyboard shortcuts' },
  { keys: 'Esc', action: 'Exit full screen' },
];

const VIEW_MODES: Array<{ id: PastelViewMode; label: string }> = [
  { id: 'composite', label: 'Pastel' },
  { id: 'paper-tooth', label: 'Paper Tooth' },
  { id: 'stroke-flow', label: 'Flow' },
  { id: 'stick-map', label: 'Stick Map' },
];

function snapshotsEqual(a: PastelSnapshot, b: PastelSnapshot): boolean {
  return (
    a === b ||
    (a.isMirrored === b.isMirrored && JSON.stringify(a.params) === JSON.stringify(b.params))
  );
}

function validateSnapshot(raw: unknown): PastelSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawParams =
    obj.params && typeof obj.params === 'object' ? (obj.params as Record<string, unknown>) : obj;
  const merged: PastelChalkParams = {
    ...DEFAULT_PASTEL_PARAMS,
    ...(rawParams as Partial<PastelChalkParams>),
  };
  if (merged.medium !== 'soft-pastel' && merged.medium !== 'oil-pastel') {
    merged.medium = 'soft-pastel';
  }
  if (!PAPER_TYPE_OPTIONS.some((p) => p.id === merged.paperType)) {
    merged.paperType = 'laid';
  }
  const validCodes = new Set(NEOCOLOR_II_30_SET.map((s) => s.code));
  merged.trueStickColor = Boolean(merged.trueStickColor);
  merged.stickCount = Math.min(30, Math.max(4, Math.round(Number(merged.stickCount) || 30)));
  merged.disabledStickCodes = Array.isArray(merged.disabledStickCodes)
    ? merged.disabledStickCodes.filter((c): c is string => typeof c === 'string' && validCodes.has(c))
    : [];
  return {
    params: merged,
    isMirrored: typeof obj.isMirrored === 'boolean' ? obj.isMirrored : false,
  };
}

function validateDraft(raw: unknown): PastelDraft | null {
  const snap = validateSnapshot(raw);
  if (!snap) return null;
  const obj = raw as Record<string, unknown>;
  return {
    ...snap,
    imageTransforms: validateImageTransforms(obj.imageTransforms),
    maxDimension:
      typeof obj.maxDimension === 'number' && Number.isFinite(obj.maxDimension)
        ? Math.min(1200, Math.max(320, Math.round(obj.maxDimension)))
        : 640,
    studioMode: obj.studioMode === 'simple' || obj.studioMode === 'pro' ? obj.studioMode : 'pro',
    compareMode:
      obj.compareMode === 'output' || obj.compareMode === 'source' || obj.compareMode === 'split'
        ? obj.compareMode
        : 'output',
  };
}

export const PastelChalkStudio: FC<{ initialImageSrc?: string }> = ({ initialImageSrc }) => {
  const history = useSnapshotHistory<PastelSnapshot>(INITIAL_SNAPSHOT, {
    isEqual: snapshotsEqual,
  });
  const { params, isMirrored } = history.state;

  const [activeRecipeId, setActiveRecipeId] = useState<string | null>('degas-ingres');
  const [maxDimension, setMaxDimension] = useState<number>(640);
  const [viewMode, setViewMode] = useState<PastelViewMode>('composite');
  const [exportDpi, setExportDpi] = useState<number>(300);
  const [draftHydrated, setDraftHydrated] = useState(false);
  const trueStickColorId = useId();

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateParams = useCallback(
    (patch: Partial<PastelChalkParams>, coalesceKey: string | null = null) => {
      setActiveRecipeId(null);
      history.update((prev) => ({ ...prev, params: { ...prev.params, ...patch } }), coalesceKey);
    },
    [history.update]
  );

  const handleExtraKey = useCallback(
    (key: string) => {
      if (key === 'm') {
        history.update((prev) => ({ ...prev, isMirrored: !prev.isMirrored }), null);
      } else if (key === '1') {
        setViewMode('composite');
      } else if (key === '2') {
        setViewMode('paper-tooth');
      } else if (key === '3') {
        setViewMode('stroke-flow');
      } else if (key === '4') {
        setViewMode('stick-map');
      }
    },
    [history]
  );

  const ws = useStudioWorkspace({
    onUndo: history.undo,
    onRedo: history.redo,
    onExtraKey: handleExtraKey,
  });

  useEffect(() => {
    const saved = loadDraft(DRAFT_KEY, validateDraft);
    if (saved) {
      const savedSnap: PastelSnapshot = { params: saved.params, isMirrored: saved.isMirrored };
      if (!snapshotsEqual(savedSnap, INITIAL_SNAPSHOT)) history.replace(savedSnap);
      ws.setImageTransforms(saved.imageTransforms);
      setMaxDimension(saved.maxDimension);
      ws.setStudioMode(saved.studioMode);
      ws.setCompareMode(saved.compareMode);
    }
    setDraftHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draftPayload = useMemo<PastelDraft>(
    () => ({
      ...history.state,
      imageTransforms: ws.imageTransforms,
      maxDimension,
      studioMode: ws.studioMode,
      compareMode: ws.compareMode,
    }),
    [history.state, ws.imageTransforms, maxDimension, ws.studioMode, ws.compareMode]
  );
  useDraftAutoSave(DRAFT_KEY, draftPayload, draftHydrated);

  const handleSourceReplaced = useCallback(
    () => ws.setImageTransforms(DEFAULT_IMAGE_TRANSFORMS),
    [ws.setImageTransforms]
  );
  const image = useStudioImageSource({
    initialImageSrc,
    draftStorageKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    sourceCanvasRef,
    maxDimension,
    transforms: ws.imageTransforms,
    onSourceReplaced: handleSourceReplaced,
  });

  useEffect(() => {
    if (image.loadError) {
      ws.notify(image.loadError, 'error');
      image.setLoadError(null);
    }
  }, [image.loadError, image.setLoadError, ws.notify]);

  // Auto-load incoming cross-studio handoff when opened with ?handoff=1
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      new URLSearchParams(window.location.search).get('handoff') !== '1'
    ) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const payload = await consumeStudioHandoff('pastel-chalk');
      if (!payload || cancelled || payload.kind !== 'image') return;
      const copy = new Uint8Array(payload.bytes.byteLength);
      copy.set(payload.bytes);
      image.handleFile(new File([copy], `${payload.name || 'handoff'}.png`, { type: 'image/png' }));
      if (typeof payload.physicalWidthIn === 'number' && payload.physicalWidthIn > 0) {
        history.update(
          (prev) => ({
            ...prev,
            params: { ...prev.params, drawingWidthIn: payload.physicalWidthIn! },
          }),
          null
        );
      }
      ws.notify(`Loaded "${payload.name}" from ${payload.sourceStudio} studio.`);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { result: rawResult, isProcessing, error: workerError } = usePastelChalkWorker(
    sourceCanvasRef,
    image.imageVersion,
    params
  );

  // Overlay live physical sheet dimensions without re-running the stroke worker
  const result = useMemo(() => {
    if (!rawResult || rawResult.width === 0) return rawResult;
    const physicalWidthMm = Math.round(Math.max(20, params.drawingWidthIn * 25.4) * 10) / 10;
    const physicalHeightMm = Math.round(physicalWidthMm * (rawResult.height / rawResult.width) * 10) / 10;
    if (
      rawResult.preflight.physicalWidthMm === physicalWidthMm &&
      rawResult.preflight.physicalHeightMm === physicalHeightMm
    ) {
      return rawResult;
    }
    return {
      ...rawResult,
      preflight: {
        ...rawResult.preflight,
        physicalWidthMm,
        physicalHeightMm,
      },
    };
  }, [rawResult, params.drawingWidthIn]);

  useEffect(() => {
    if (workerError) ws.notify(workerError, 'error');
  }, [workerError, ws.notify]);

  useEffect(() => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result || result.width === 0 || result.height === 0) return;
    canvas.width = result.width;
    canvas.height = result.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rgba = renderPastelViewRgba(result, viewMode, params.paperHex, {
      toothStrength: params.toothStrength,
      impastoRelief: params.impastoRelief,
    });
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), result.width, result.height), 0, 0);
  }, [result, viewMode, params.paperHex, params.toothStrength, params.impastoRelief]);

  const handleApplyRecipe = useCallback(
    (recipe: StudioRecipeItem<Partial<PastelChalkParams>>) => {
      setActiveRecipeId(recipe.id);
      history.update((prev) => ({ ...prev, params: { ...prev.params, ...recipe.payload } }), null);
      ws.notify(`Applied "${recipe.label}" recipe.`, 'info', {
        label: 'Undo',
        onAction: history.undo,
      });
    },
    [history, ws.notify]
  );

  const renderCompositeCanvas = useCallback((): HTMLCanvasElement | null => {
    if (!result || result.width === 0 || result.height === 0) return null;
    const c = document.createElement('canvas');
    c.width = result.width;
    c.height = result.height;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const rgba = renderPastelViewRgba(result, 'composite', params.paperHex, {
      toothStrength: params.toothStrength,
      impastoRelief: params.impastoRelief,
    });
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(rgba), result.width, result.height),
      0,
      0
    );
    if (!isMirrored) return c;
    const m = document.createElement('canvas');
    m.width = c.width;
    m.height = c.height;
    const mCtx = m.getContext('2d');
    if (!mCtx) return c;
    mCtx.translate(c.width, 0);
    mCtx.scale(-1, 1);
    mCtx.drawImage(c, 0, 0);
    return m;
  }, [result, isMirrored, params.paperHex, params.toothStrength, params.impastoRelief]);

  const handleDownloadProofPng = useCallback(async () => {
    const canvas = renderCompositeCanvas();
    if (!canvas) return;
    const rawBytes = await canvasToPngBytes(canvas);
    const dpiBytes = injectPngDpi(rawBytes, exportDpi);
    const copy = new Uint8Array(dpiBytes.byteLength);
    copy.set(dpiBytes);
    downloadBlob(
      new Blob([copy], { type: 'image/png' }),
      `${getFilenameStem(image.sourceFilenameStem)}-${params.medium}-${exportDpi}dpi${isMirrored ? '-mirrored' : ''}.png`
    );
    ws.notify(`Exported ${exportDpi} DPI pastel PNG.`);
  }, [renderCompositeCanvas, exportDpi, image.sourceFilenameStem, params.medium, isMirrored, ws.notify]);

  const handleDownloadStickCardPng = useCallback(async () => {
    if (!result || result.sticks.length === 0) return;
    const sticks = result.sticks;
    const cols = Math.min(5, sticks.length);
    const rows = Math.ceil(sticks.length / cols);
    const cellW = 190;
    const cellH = 122;
    const pad = 28;
    const headerH = 70;
    const cardW = pad * 2 + cols * cellW;
    const cardH = pad * 2 + headerH + rows * cellH;

    const canvas = document.createElement('canvas');
    canvas.width = cardW;
    canvas.height = cardH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#faf7f0';
    ctx.fillRect(0, 0, cardW, cardH);

    ctx.fillStyle = '#18181b';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.fillText(
      `${image.sourceFilenameStem} — Caran d'Ache Neocolor II (Box of 30)`,
      pad,
      pad + 22
    );
    ctx.fillStyle = '#6b6760';
    ctx.font = '12px monospace';
    ctx.fillText(
      `Ref. 7500.330 · ${sticks.length} Sticks Used · ${params.medium === 'oil-pastel' ? 'Wax/Oil Impasto' : 'Dry/Soft Pastel'} · Paper: ${params.paperType} (${params.paperHex.toUpperCase()})`,
      pad,
      pad + 44
    );

    sticks.forEach((st, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * cellW;
      const y = pad + headerH + row * cellH;

      // Stick swatch bar
      ctx.fillStyle = st.hex;
      ctx.fillRect(x + 4, y + 4, cellW - 16, 54);
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 4, y + 4, cellW - 16, 54);

      ctx.fillStyle = '#18181b';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(`${st.code} ${st.name}`, x + 4, y + 76);
      ctx.fillStyle = '#6b6760';
      ctx.font = '11px monospace';
      ctx.fillText(`${st.hex.toUpperCase()} · ${st.coveragePct.toFixed(1)}% area`, x + 4, y + 94);
    });

    const bytes = injectPngDpi(await canvasToPngBytes(canvas), 300);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    downloadBlob(
      new Blob([copy], { type: 'image/png' }),
      `${getFilenameStem(image.sourceFilenameStem)}-neocolor-ii-sticks-${sticks.length}.png`
    );
    ws.notify(`Exported Caran d'Ache Neocolor II (${sticks.length} sticks) Reference Card PNG.`);
  }, [result, image.sourceFilenameStem, params.medium, params.paperType, params.paperHex, ws.notify]);

  const handleSendToBlockTransfer = useCallback(async () => {
    const canvas = renderCompositeCanvas();
    if (!canvas || !result) return;
    try {
      await saveStudioHandoff({
        sourceStudio: 'pastel-chalk',
        targetStudio: 'block-transfer',
        kind: 'image',
        name: `${image.sourceFilenameStem}-${params.medium}`,
        bytes: await canvasToPngBytes(canvas),
        width: result.width,
        height: result.height,
        physicalWidthIn: params.drawingWidthIn,
      });
      window.location.href = buildHandoffUrl(getStudioUrl('block-transfer'));
    } catch (err) {
      ws.notify(
        err instanceof Error ? err.message : 'Failed to hand off to Block Transfer.',
        'error'
      );
    }
  }, [renderCompositeCanvas, result, image.sourceFilenameStem, params.medium, params.drawingWidthIn, ws.notify]);

  const buildOutputPngPayload = useCallback(async () => {
    const canvas = renderCompositeCanvas();
    if (!canvas || !result) return null;
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) return null;
    return {
      blob,
      fileName: `${getFilenameStem(image.sourceFilenameStem)}-${params.medium}${isMirrored ? '-mirrored' : ''}.png`,
      description: `Pastel & Chalk Studio · ${params.medium} on ${params.paperType} paper`,
    };
  }, [renderCompositeCanvas, result, image.sourceFilenameStem, params.medium, params.paperType, isMirrored]);

  const preflightMetrics = useMemo<PreflightMetric[]>(() => {
    if (!result) return [];
    const pf = result.preflight;
    return [
      { label: 'Sheet Size', value: `${pf.physicalWidthMm} × ${pf.physicalHeightMm} mm` },
      { label: 'Pigment Load', value: `${pf.pigmentCoveragePct.toFixed(1)}% · ${pf.strokeCount.toLocaleString()} strokes` },
      { label: 'Paper Breathing', value: `${pf.paperShowThroughPct.toFixed(1)}% bare tooth` },
      {
        label: 'Neocolor II Tin',
        value: `${result.sticks.length} / ${30 - params.disabledStickCodes.length} sticks used`,
      },
    ];
  }, [result, params.disabledStickCodes.length]);

  const preflightWarnings = useMemo<PreflightWarning[]>(() => {
    if (!result || result.preflight.warnings.length === 0) return [];
    return result.preflight.warnings.map((message, idx) => ({
      id: `pastel-warn-${idx}`,
      severity: 'warn',
      message,
    }));
  }, [result]);

  const notesText = useMemo(() => {
    if (!result) return '';
    return buildPastelRecipeNotes(image.sourceFilenameStem, params, result);
  }, [image.sourceFilenameStem, params, result]);

  const artworkSourcePanel = (
    <StudioArtworkSourcePanel
      selectedPreset={image.selectedPreset}
      hasInitialImage={Boolean(initialImageSrc)}
      onPresetChange={image.handlePresetChange}
      onUploadClick={() => fileInputRef.current?.click()}
      onSelectFile={(file) => {
        image.handleFile(file);
        ws.notify(`Imported "${file.name}" from Google Photos.`);
      }}
      onImportError={(msg) => ws.notify(msg, 'error')}
      imageTransformsSummary={ws.imageTransformsSummary}
      onOpenImageEditor={() => ws.setIsImageEditorOpen(true)}
      onResetImageTransforms={ws.handleResetImageTransforms}
    />
  );

  const viewLabel =
    viewMode === 'paper-tooth'
      ? 'PAPER TOOTH'
      : viewMode === 'stroke-flow'
        ? 'STROKE FLOW'
        : viewMode === 'stick-map'
          ? 'STICK MAP'
          : params.medium === 'oil-pastel'
            ? 'OIL PASTEL'
            : 'SOFT PASTEL';

  return (
    <StudioShell
      studioTitle="Pastel & Chalk Studio"
      isFullscreen={ws.isFullscreen}
      returnFocusRef={ws.fullscreenButtonRef}
      onElementChange={ws.setShellEl}
      liveAnnouncement={ws.liveAnnouncement}
      notices={ws.notices}
      onDismissNotice={ws.dismissNotice}
      onImageFile={(file) => {
        image.handleFile(file);
        ws.notify(`Loaded ${file.name || 'pasted image'}.`);
      }}
      shortcuts={SHORTCUTS}
      isShortcutsOpen={ws.isShortcutsOpen}
      onShortcutsOpenChange={ws.setIsShortcutsOpen}
      header={
        <StudioHeader
          title="Pastel & Chalk Studio"
          shortTitle="Pastel"
          isProcessing={isProcessing}
          processingLabel="Layering pastel…"
          studioMode={ws.studioMode}
          onStudioModeChange={ws.setStudioMode}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          isDefaultState={snapshotsEqual(history.state, INITIAL_SNAPSHOT)}
          isFullscreen={ws.isFullscreen}
          isExportOpen={ws.isExportOpen}
          fullscreenButtonRef={ws.fullscreenButtonRef}
          onUndo={history.undo}
          onRedo={history.redo}
          onReset={() => {
            clearDraft(DRAFT_KEY);
            history.update(() => INITIAL_SNAPSHOT, null);
            setActiveRecipeId('degas-ingres');
            setViewMode('composite');
            ws.notify('Reset pastel studio parameters to defaults.');
          }}
          onOpenShortcuts={() => ws.setIsShortcutsOpen(true)}
          onFullscreenChange={ws.setIsFullscreen}
          onOpenExport={() => ws.setIsExportOpen(true)}
        />
      }
      toolRailDesktop={
        <StudioToolRail
          orientation="vertical"
          activeTool={ws.activeRailTool}
          onSelectTool={ws.setActiveRailTool}
          className="hidden @2xl/studio:flex"
        />
      }
      toolRailMobile={
        <StudioToolRail
          orientation="horizontal"
          activeTool={ws.activeRailTool}
          onSelectTool={ws.setActiveRailTool}
          className="flex @2xl/studio:hidden"
        />
      }
      stage={
        <StudioCanvasStage
          ariaLabel="Pastel and chalk canvas stage"
          isCompact={ws.isCompact}
          compareMode={ws.compareMode}
          isMirrored={isMirrored}
          isPixelatedZoom={ws.isPixelatedZoom}
          zoom={ws.viewportZoom}
          activeRailTool={ws.activeRailTool}
          imageWidth={image.workingSize.width}
          imageHeight={image.workingSize.height}
          hasOutput={Boolean(result && result.width > 0)}
          loadingLabel="Scumbling pastel strokes…"
          outputAriaLabel={`Pastel output — ${viewLabel}`}
          splitRightLabel={viewLabel}
          splitPercent={ws.splitPercent}
          sourceCanvasRef={sourceCanvasRef}
          outputCanvasRef={outputCanvasRef}
          innerStageRef={ws.innerStageRef}
          viewportApiRef={ws.viewportApiRef}
          onCompareModeChange={ws.setCompareMode}
          onMirroredChange={(m) => history.update((prev) => ({ ...prev, isMirrored: m }), null)}
          onPixelatedZoomChange={ws.setIsPixelatedZoom}
          onZoomChange={ws.setViewportZoom}
          onSplitChange={ws.setSplitPercent}
          viewSlot={
            <div className="flex items-center gap-1 flex-wrap">
              {VIEW_MODES.map((vm) => (
                <button
                  key={vm.id}
                  type="button"
                  onClick={() => setViewMode(vm.id)}
                  className={`min-h-[26px] px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    viewMode === vm.id
                      ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg'
                      : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                  }`}
                >
                  {vm.label}
                </button>
              ))}
            </div>
          }
          statusSlot={
            result && (
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                {viewLabel} · {params.paperType} · {result.preflight.strokeCount.toLocaleString()} strokes · Neocolor II ({result.sticks.length}/30)
              </div>
            )
          }
        />
      }
      inspector={
        <StudioInspector
          isCompact={ws.isCompact}
          ariaLabel="Pastel and chalk controls"
          mobileSummaryTitle={ws.studioMode === 'simple' ? 'Controls' : 'Inspector'}
          mobileSummaryMeta={
            result ? `${params.medium === 'oil-pastel' ? 'Oil' : 'Soft'} · ${params.paperType}` : undefined
          }
        >
          {ws.studioMode === 'simple' ? (
            <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-5">
              <div className="space-y-2">
                <span className="text-xs font-medium block">Artwork</span>
                {artworkSourcePanel}
              </div>
              <ToggleGroup.Root
                type="single"
                value={params.medium}
                onValueChange={(v) => {
                  if (v === 'soft-pastel' || v === 'oil-pastel') {
                    updateParams({ medium: v });
                  }
                }}
                aria-label="Pastel medium"
                className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
              >
                <ToggleGroup.Item value="soft-pastel" className={STUDIO_SEG_ITEM_CLS}>
                  Soft / Chalk Pastel
                </ToggleGroup.Item>
                <ToggleGroup.Item value="oil-pastel" className={STUDIO_SEG_ITEM_CLS}>
                  Oil Pastel
                </ToggleGroup.Item>
              </ToggleGroup.Root>
              <StudioRecipePicker
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={handleApplyRecipe}
                label="Pastel Recipes"
              />
              <SliderField
                label="Stick Width"
                value={params.strokeWidth}
                min={3}
                max={16}
                step={1}
                valueDisplay={`${params.strokeWidth} px`}
                onChange={(v) => updateParams({ strokeWidth: v }, 'strokeWidth')}
              />
              <SliderField
                label="Hand Pressure"
                value={Math.round(params.pressure * 100)}
                min={25}
                max={100}
                step={5}
                valueDisplay={`${Math.round(params.pressure * 100)}%`}
                onChange={(v) => updateParams({ pressure: v / 100 }, 'pressure')}
              />
              {params.medium === 'soft-pastel' ? (
                <SliderField
                  label="Chamois Smudge"
                  value={Math.round(params.smudgeAmount * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.smudgeAmount * 100)}%`}
                  onChange={(v) => updateParams({ smudgeAmount: v / 100 }, 'smudgeAmount')}
                />
              ) : (
                <SliderField
                  label="Impasto Relief"
                  value={Math.round(params.impastoRelief * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.impastoRelief * 100)}%`}
                  onChange={(v) => updateParams({ impastoRelief: v / 100 }, 'impastoRelief')}
                />
              )}
              <button
                type="button"
                onClick={() => ws.setIsExportOpen(true)}
                className="w-full min-h-[38px] rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                Export Pastel PNG / Stick Card &rarr;
              </button>
            </div>
          ) : (
            <Accordion.Root
              type="multiple"
              defaultValue={['source', 'recipes', 'medium', 'paper', 'palette']}
              className="flex-1 min-h-0 overflow-y-auto"
            >
              <StudioSection
                value="source"
                title="Image"
                badge={ws.imageTransformsSummary ?? image.selectedPresetLabel}
              >
                {artworkSourcePanel}
                <SliderField
                  label="Working Resolution"
                  value={maxDimension}
                  min={320}
                  max={1200}
                  step={80}
                  valueDisplay={`${maxDimension} px`}
                  hint={`Working ${image.workingSize.width}×${image.workingSize.height} (native ${image.nativeSize.width}×${image.nativeSize.height}).`}
                  onChange={setMaxDimension}
                />
              </StudioSection>

              <StudioSection value="recipes" title="Recipes" badge={`${RECIPES.length} presets`}>
                <StudioRecipePicker
                  recipes={RECIPES}
                  activeRecipeId={activeRecipeId}
                  onSelect={handleApplyRecipe}
                  label="One-click pastel setups"
                />
              </StudioSection>

              <StudioSection
                value="medium"
                title="Medium & Strokes"
                badge={params.medium === 'oil-pastel' ? 'Oil' : 'Soft'}
              >
                <ToggleGroup.Root
                  type="single"
                  value={params.medium}
                  onValueChange={(v) => {
                    if (v === 'soft-pastel' || v === 'oil-pastel') {
                      updateParams({ medium: v as PastelMedium });
                    }
                  }}
                  aria-label="Pastel medium"
                  className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
                >
                  <ToggleGroup.Item value="soft-pastel" className={STUDIO_SEG_ITEM_CLS}>
                    Soft / Chalk
                  </ToggleGroup.Item>
                  <ToggleGroup.Item value="oil-pastel" className={STUDIO_SEG_ITEM_CLS}>
                    Oil Pastel
                  </ToggleGroup.Item>
                </ToggleGroup.Root>

                <SliderField
                  label="Stick Width"
                  value={params.strokeWidth}
                  min={3}
                  max={18}
                  step={1}
                  valueDisplay={`${params.strokeWidth} px`}
                  onChange={(v) => updateParams({ strokeWidth: v }, 'strokeWidth')}
                />
                <SliderField
                  label="Stroke Length"
                  value={params.strokeLength}
                  min={8}
                  max={44}
                  step={2}
                  valueDisplay={`${params.strokeLength} px`}
                  onChange={(v) => updateParams({ strokeLength: v }, 'strokeLength')}
                />
                <SliderField
                  label="Hand Pressure"
                  helpSlot={
                    <StudioHelpTip
                      label="Stick Pressure & Tooth Fill"
                      body="Light pressure skims pigment over raised paper peaks (dry scumble); heavy pressure packs pigment deep into valleys."
                    />
                  }
                  value={Math.round(params.pressure * 100)}
                  min={20}
                  max={100}
                  step={2}
                  valueDisplay={`${Math.round(params.pressure * 100)}%`}
                  onChange={(v) => updateParams({ pressure: v / 100 }, 'pressure')}
                />
                <SliderField
                  label="Contour Alignment"
                  helpSlot={
                    <StudioHelpTip
                      label="Structure-Tensor Flow"
                      body="100% aligns strokes along local object contours; 0% lays down uniform diagonal chalk hatching."
                    />
                  }
                  value={Math.round(params.contourFollow * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.contourFollow * 100)}%`}
                  onChange={(v) => updateParams({ contourFollow: v / 100 }, 'contourFollow')}
                />
                {params.contourFollow < 0.95 && (
                  <SliderField
                    label="Base Hatch Angle"
                    value={params.strokeAngleDeg}
                    min={0}
                    max={180}
                    step={5}
                    valueDisplay={`${params.strokeAngleDeg}°`}
                    onChange={(v) => updateParams({ strokeAngleDeg: v }, 'strokeAngleDeg')}
                  />
                )}

                {params.medium === 'soft-pastel' ? (
                  <>
                    <SliderField
                      label="Chamois / Finger Smudge"
                      helpSlot={
                        <StudioHelpTip
                          label="Directional Soft-Pastel Smudge"
                          body="Blends dry powdery chalk along contour tangents while preserving contrast edges and surface dust."
                        />
                      }
                      value={Math.round(params.smudgeAmount * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.smudgeAmount * 100)}%`}
                      onChange={(v) => updateParams({ smudgeAmount: v / 100 }, 'smudgeAmount')}
                    />
                    <SliderField
                      label="Matte Chalkiness"
                      value={Math.round(params.chalkiness * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.chalkiness * 100)}%`}
                      onChange={(v) => updateParams({ chalkiness: v / 100 }, 'chalkiness')}
                    />
                  </>
                ) : (
                  <SliderField
                    label="Impasto Ridge Relief"
                    helpSlot={
                      <StudioHelpTip
                        label="Raking-Light Waxy Impasto"
                        body="Shades raised oil-pastel stroke beads and internal wax striations under raking studio light."
                      />
                    }
                    value={Math.round(params.impastoRelief * 100)}
                    min={0}
                    max={100}
                    step={5}
                    valueDisplay={`${Math.round(params.impastoRelief * 100)}%`}
                    onChange={(v) => updateParams({ impastoRelief: v / 100 }, 'impastoRelief')}
                  />
                )}

                <SliderField
                  label="Pigment Vibrancy"
                  value={Math.round(params.vibrancy * 100)}
                  min={60}
                  max={160}
                  step={5}
                  valueDisplay={`${Math.round(params.vibrancy * 100)}%`}
                  onChange={(v) => updateParams({ vibrancy: v / 100 }, 'vibrancy')}
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => updateParams({ seed: (params.seed + 29) % 9973 })}
                    className="px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border text-[11px] font-mono hover:bg-paper-border/20 cursor-pointer"
                  >
                    Re-seed Strokes (#{params.seed})
                  </button>
                </div>
              </StudioSection>

              <StudioSection value="paper" title="Paper & Substrate" badge={params.paperType}>
                <div className="flex flex-wrap gap-1.5">
                  {PASTEL_PAPER_PRESETS.map((preset) => {
                    const active =
                      params.paperType === preset.paperType &&
                      params.paperHex.toLowerCase() === preset.paperHex.toLowerCase();
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.notes}
                        onClick={() =>
                          updateParams({
                            paperType: preset.paperType,
                            paperHex: preset.paperHex,
                          })
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] cursor-pointer transition-colors ${
                          active
                            ? 'border-blue-500/60 bg-blue-500/10 font-semibold'
                            : 'border-paper-border dark:border-carbon-border hover:border-blue-500/40'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-black/20 shrink-0"
                          style={{ backgroundColor: preset.paperHex }}
                        />
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                </div>

                <label className="block space-y-1 text-xs pt-1">
                  <span className="font-medium">Substrate Grain</span>
                  <select
                    value={params.paperType}
                    onChange={(e) => updateParams({ paperType: e.target.value as PastelPaperType })}
                    className={STUDIO_SELECT_CLS}
                  >
                    {PAPER_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs cursor-pointer">
                  <span>Toned Paper Color</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-paper-muted dark:text-carbon-muted">
                      {params.paperHex.toUpperCase()}
                    </span>
                    <input
                      type="color"
                      value={params.paperHex}
                      onChange={(e) => updateParams({ paperHex: e.target.value }, 'paperHex')}
                      className="w-6 h-5 cursor-pointer bg-transparent border-0"
                    />
                  </div>
                </label>

                <SliderField
                  label="Tooth Bite Strength"
                  value={Math.round(params.toothStrength * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.toothStrength * 100)}%`}
                  onChange={(v) => updateParams({ toothStrength: v / 100 }, 'toothStrength')}
                />
                <SliderField
                  label="Paper Grain Scale"
                  value={params.paperScale}
                  min={0.6}
                  max={2.2}
                  step={0.1}
                  valueDisplay={`${params.paperScale.toFixed(1)}×`}
                  onChange={(v) => updateParams({ paperScale: v }, 'paperScale')}
                />
                <SliderField
                  label="Physical Sheet Width"
                  value={params.drawingWidthIn}
                  min={4}
                  max={30}
                  step={0.5}
                  valueDisplay={`${params.drawingWidthIn.toFixed(1)} in (${Math.round(params.drawingWidthIn * 25.4)} mm)`}
                  hint="Sets physical mm dimensions for preflight & transfer PDF exports."
                  onChange={(v) => updateParams({ drawingWidthIn: v }, 'drawingWidthIn')}
                />
              </StudioSection>

              <StudioSection
                value="palette"
                title="Neocolor II · Box of 30"
                badge={`${result?.sticks.length ?? params.stickCount}/30`}
              >
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
                  {params.trueStickColor ? 'Strictly matched' : 'Matched'} in CIELAB to the{' '}
                  <a
                    href="https://www.carandache.com/us/en/pastels-box-of-30-neocolor-ii-pastels-p-10601.htm"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-paper-text dark:hover:text-carbon-text"
                  >
                    Caran d&apos;Ache Neocolor II Box of 30 (7500.330)
                  </a>
                  . Click any stick in the tin to toggle it on or off.
                </p>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <label htmlFor={trueStickColorId} className="font-medium cursor-pointer">
                      True Stick Color
                    </label>
                    <StudioHelpTip
                      label="Exact Neocolor II Hex Rendering"
                      body="Renders strokes at the exact listed Neocolor II hex values without vibrancy, chalkiness, or oil-mode pigment shifts. Sliders still guide which sticks are matched."
                    />
                  </div>
                  <input
                    id={trueStickColorId}
                    type="checkbox"
                    checked={params.trueStickColor}
                    onChange={(e) => updateParams({ trueStickColor: e.target.checked })}
                    className="accent-paper-accent cursor-pointer"
                  />
                </div>
                <SliderField
                  label="Max Sticks Pulled"
                  helpSlot={
                    <StudioHelpTip
                      label="Optimal Neocolor II Subset"
                      body="Pulls the best N real sticks from the 30-color tin via CIELAB error minimization, layering pairs optically for intermediate hues."
                    />
                  }
                  value={params.stickCount}
                  min={4}
                  max={30}
                  step={1}
                  valueDisplay={`Up to ${params.stickCount} sticks`}
                  onChange={(v) => updateParams({ stickCount: v }, 'stickCount')}
                />

                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                    <span>30-STICK TIN (CLICK TO TOGGLE)</span>
                    <div className="flex items-center gap-2">
                      {params.disabledStickCodes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => updateParams({ disabledStickCodes: [] })}
                          className="underline hover:text-paper-text dark:hover:text-carbon-text cursor-pointer"
                        >
                          Enable all 30
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setViewMode((prev) => (prev === 'stick-map' ? 'composite' : 'stick-map'))
                        }
                        className="underline hover:text-paper-text dark:hover:text-carbon-text cursor-pointer"
                      >
                        {viewMode === 'stick-map' ? 'Show Pastel' : 'Map'}
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-6 gap-1">
                    {NEOCOLOR_II_30_SET.map((def) => {
                      const disabled = params.disabledStickCodes.includes(def.code);
                      const usedStick = result?.sticks.find((s) => s.code === def.code);
                      const isLight = def.lab[0] > 68;
                      return (
                        <button
                          key={def.code}
                          type="button"
                          onClick={() => {
                            const next = disabled
                              ? params.disabledStickCodes.filter((c) => c !== def.code)
                              : [...params.disabledStickCodes, def.code];
                            if (next.length >= NEOCOLOR_II_30_SET.length) return;
                            updateParams({ disabledStickCodes: next });
                          }}
                          title={
                            disabled
                              ? `${def.code} ${def.name} (excluded — click to enable)`
                              : usedStick
                                ? `${def.code} ${def.name} (${def.hex}) — ${usedStick.coveragePct.toFixed(1)}% used`
                                : `${def.code} ${def.name} (${def.hex}) — unused in this image`
                          }
                          className={`relative h-7 rounded border text-[9px] font-mono font-bold flex items-center justify-center transition-all cursor-pointer ${
                            disabled
                              ? 'opacity-25 grayscale border-dashed border-paper-border dark:border-carbon-border line-through'
                              : usedStick
                                ? 'ring-1 ring-blue-500 border-black/25 dark:border-white/30'
                                : 'opacity-65 hover:opacity-100 border-black/15 dark:border-white/15'
                          }`}
                          style={{
                            backgroundColor: def.hex,
                            color: isLight ? '#18181b' : '#fafaf9',
                          }}
                        >
                          {def.code}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {result && result.sticks.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[11px] font-mono text-paper-muted dark:text-carbon-muted block">
                      USED STICKS ({result.sticks.length}) · TOP COVERAGE
                    </span>
                    <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                      {[...result.sticks]
                        .sort((a, b) => b.coveragePct - a.coveragePct)
                        .map((st) => (
                          <div
                            key={st.code}
                            className="flex items-center justify-between gap-2 text-[11px] font-mono px-1.5 py-0.5 rounded bg-paper-border/15 dark:bg-carbon-border/15"
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <span
                                className="w-3 h-3 rounded-xs border border-black/20 shrink-0"
                                style={{ backgroundColor: st.hex }}
                              />
                              <span className="font-semibold">{st.code}</span>
                              <span className="truncate text-paper-muted dark:text-carbon-muted">
                                {st.name}
                              </span>
                            </span>
                            <span className="shrink-0">{st.coveragePct.toFixed(1)}%</span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                <StudioPreflightCard metrics={preflightMetrics} warnings={preflightWarnings} />

                <button
                  type="button"
                  disabled={!result}
                  onClick={() => void handleSendToBlockTransfer()}
                  className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer"
                >
                  Send Drawing to Block Transfer &amp; Tiling &rarr;
                </button>
              </StudioSection>
            </Accordion.Root>
          )}
        </StudioInspector>
      }
      overlays={
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            onChange={image.handleFileUpload}
            aria-label="Upload source image"
            className="hidden"
          />
          <StudioCoachMarks storageKey={COACH_KEY} steps={COACH_STEPS} isCompact={ws.isCompact} />
          <StudioExportDialog
            open={ws.isExportOpen}
            onOpenChange={ws.setIsExportOpen}
            title="Export Pastel Artwork & Stick Box"
            description="High-DPI proof PNG, printable pastel stick reference swatch card, Google Photos, or tiled transfer PDF."
            tabs={[
              {
                id: 'artwork',
                label: 'Artwork & Swatches',
                content: (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="text-paper-muted dark:text-carbon-muted font-medium">
                          Export DPI
                        </span>
                        <select
                          value={exportDpi}
                          onChange={(e) => setExportDpi(Number(e.target.value))}
                          className={STUDIO_SELECT_CLS}
                        >
                          <option value={150}>150 DPI</option>
                          <option value={300}>300 DPI (Fine Print)</option>
                          <option value={600}>600 DPI (Archival)</option>
                        </select>
                      </label>
                      <div className="pt-5 text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                        {params.medium === 'oil-pastel' ? 'Oil Pastel' : 'Soft / Chalk'} · {params.paperType}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={!result}
                        onClick={() => void handleDownloadProofPng()}
                        className="min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
                      >
                        <IconExport className="w-4 h-4" />
                        <span>Pastel PNG ({exportDpi} DPI)</span>
                      </button>
                      <button
                        type="button"
                        disabled={!result || result.sticks.length === 0}
                        onClick={() => void handleDownloadStickCardPng()}
                        className="min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-paper-border dark:border-carbon-border font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
                      >
                        <IconExport className="w-4 h-4" />
                        <span>Stick Box Card PNG</span>
                      </button>
                    </div>

                    <GooglePhotosExportButton
                      disabled={!result || isProcessing}
                      label="Save Pastel Study to Google Photos"
                      getExportPayload={buildOutputPngPayload}
                      onSuccess={(res) =>
                        ws.notify(`Saved ${res.fileName} to Google Photos (${res.albumTitle}).`)
                      }
                      onError={(msg) => ws.notify(msg, 'error')}
                    />
                  </>
                ),
              },
              {
                id: 'transfer',
                label: 'Transfer & Tile PDF',
                content: (
                  <Suspense
                    fallback={
                      <div className="py-6 text-center text-xs font-mono text-paper-muted dark:text-carbon-muted">
                        Loading transfer &amp; tiling controls…
                      </div>
                    }
                  >
                    <StudioTransferTileTab
                      disabled={!result || isProcessing}
                      sourceWidth={result?.width ?? image.workingSize.width}
                      sourceHeight={result?.height ?? image.workingSize.height}
                      defaultWidthIn={params.drawingWidthIn}
                      defaultMirrored={isMirrored}
                      defaultRenderMode="full-tone"
                      resolveSource={() => {
                        const canvas = outputCanvasRef.current;
                        if (!canvas || !result) return null;
                        const ctx = canvas.getContext('2d', { willReadFrequently: true });
                        if (!ctx) return null;
                        return {
                          title: `${image.sourceFilenameStem}-${params.medium}`,
                          width: canvas.width,
                          height: canvas.height,
                          rgba: new Uint8ClampedArray(
                            ctx.getImageData(0, 0, canvas.width, canvas.height).data
                          ),
                        };
                      }}
                      onNotify={ws.notify}
                      onOpenFullStudio={handleSendToBlockTransfer}
                    />
                  </Suspense>
                ),
              },
              {
                id: 'recipe',
                label: 'Sticks & Recipe',
                content: (
                  <StudioRecipeNotesTab
                    studioId="pastel-chalk"
                    fileStem={getFilenameStem(image.sourceFilenameStem)}
                    snapshot={history.state}
                    notesText={notesText}
                    validate={validateSnapshot}
                    onImport={(imported) => {
                      history.update(() => imported, null);
                      setActiveRecipeId(null);
                    }}
                    onNotify={ws.notify}
                  />
                ),
              },
            ]}
          />
          {ws.isImageEditorOpen && (
            <Suspense fallback={null}>
              <ImageEditorDialog
                open={ws.isImageEditorOpen}
                onOpenChange={ws.setIsImageEditorOpen}
                getRawSource={image.getRawSource}
                transforms={ws.imageTransforms}
                maxDimension={maxDimension}
                onApply={ws.handleApplyImageTransforms}
              />
            </Suspense>
          )}
        </>
      }
    />
  );
};
