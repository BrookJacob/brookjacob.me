/**
 * AquatintMezzotintStudio Component
 *
 * Interactive tonal intaglio printmaking studio built on shared StudioShell,
 * useStudioWorkspace, StudioCanvasStage, StudioInspector, and StudioExportDialog.
 * Simulates rosin aquatint (staged acid baths + stop-out masks), rocked copper
 * mezzotint (dark-to-light burnishing), and hybrid mixed-method intaglio.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  DEFAULT_AQUATINT_PARAMS,
  INTAGLIO_INK_PRESETS,
  MORDANT_OPTIONS,
  MORDANT_PRESETS,
  buildEtchingSchedule,
  buildEtchingScheduleNotes,
  type AquatintMezzotintParams,
  type IntaglioProcess,
  type IntaglioViewMode,
  type MordantPresetId,
} from '../lib/aquatintMezzotint';
import { useAquatintMezzotintWorker } from '../hooks/useAquatintMezzotintWorker';
import { putRgbaToCanvas } from '../lib/canvasUtils';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  validateImageTransforms,
  type ImageTransforms,
} from '../lib/imageTransforms';
import { encode1BitGrayscalePngFromPredicate, injectPngDpi } from '../lib/pngExport';
import { buildZipArchive, type ZipEntry } from '../lib/zipExport';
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
  STUDIO_WORKING_RES_DEFAULT,
  STUDIO_WORKING_RES_MAX,
  STUDIO_WORKING_RES_MIN,
  SliderField,
  StudioArtworkSourcePanel,
  StudioCanvasStage,
  StudioCoachMarks,
  StudioExportDialog,
  StudioHeader,
  StudioHelpTip,
  StudioInspector,
  StudioPreflightCard,
  StudioRecipeDropdown,
  StudioRecipeNotesTab,
  StudioRecipePicker,
  StudioSection,
  StudioShell,
  StudioToolRail,
  StudioViewModeDropdown,
  bytesToBlob,
  clampWorkingResolution,
  clearDraft,
  downloadBlob,
  getFilenameStem,
  loadDraft,
  useDraftAutoSave,
  useLazyWakeOnChange,
  useSnapshotHistory,
  useStudioImageSource,
  useStudioPreviewCache,
  useStudioPreviewRestore,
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

interface AquatintSnapshot {
  params: AquatintMezzotintParams;
  isMirrored: boolean;
}

interface AquatintDraft extends AquatintSnapshot {
  imageTransforms: ImageTransforms;
  maxDimension: number;
  studioMode: BoilerplateStudioMode;
  compareMode: BoilerplateCompareMode;
}

const DRAFT_KEY = 'aquatint-mezzotint-studio:draft:v1';
const PHOTO_DRAFT_KEY = 'aquatint-mezzotint';
const COACH_KEY = 'aquatint-mezzotint-studio:coach-dismissed:v1';

const INITIAL_SNAPSHOT: AquatintSnapshot = {
  params: DEFAULT_AQUATINT_PARAMS,
  isMirrored: false,
};

const COACH_STEPS: ReadonlyArray<CoachMarkStep> = [
  {
    title: 'Load artwork',
    body: 'Choose a study preset, upload a photo, import from Google Photos, drag & drop, or paste from your clipboard (Ctrl+V).',
  },
  {
    title: 'Pick an intaglio process',
    body: 'Switch between stepped Rosin Aquatint, dark-to-light Copper Mezzotint, or Hybrid mixed-method using recipes or fine plate controls.',
  },
  {
    title: 'Inspect stop-out stages & export',
    body: 'Preview individual acid-bath stop-out masks, check your mordant etching schedule, then export a DPI proof PNG, 1-bit UV film, or full Stop-Out Kit ZIP.',
  },
];

const RECIPES: ReadonlyArray<StudioRecipeItem<Partial<AquatintMezzotintParams>>> = [
  {
    id: 'goya-aquatint',
    label: 'Goya Stepped Aquatint',
    badge: '5-Bath',
    description: 'Crisp 5-stage ferric chloride copper aquatint with fine rosin tooth on BFK Rives.',
    payload: {
      process: 'aquatint',
      biteSteps: 5,
      stepSharpness: 0.88,
      grainSize: 2.6,
      rosinCoverage: 0.54,
      foulBite: 0.35,
      toneSmoothing: 1,
      contrast: 1.22,
      gamma: 1.05,
      mordant: 'ferric-copper',
      plateTone: 0.06,
      wipeStreakStrength: 0.35,
      showPlatemark: true,
      inkHex: '#151413',
      paperHex: '#f6f1e7',
    },
  },
  {
    id: 'velvet-mezzotint',
    label: 'Velvet Mezzotint',
    badge: '8-Pass',
    description: '8-pass rocked copper ground scraped and burnished from velvety black to luminous highlights.',
    payload: {
      process: 'mezzotint',
      rockerPasses: 8,
      rockerPitch: 3.0,
      burnishSoftness: 0.32,
      toneSmoothing: 0,
      contrast: 1.25,
      gamma: 1.12,
      plateTone: 0.05,
      wipeStreakStrength: 0.25,
      showPlatemark: true,
      inkHex: '#121110',
      paperHex: '#f5efe3',
    },
  },
  {
    id: 'spitbite-gravure',
    label: 'Spit-Bite Photogravure',
    badge: 'Smooth',
    description: 'Continuous-tone rosin dust aquatint with feathered edges in warm raw umber.',
    payload: {
      process: 'aquatint',
      biteSteps: 6,
      stepSharpness: 0.15,
      grainSize: 2.0,
      rosinCoverage: 0.56,
      foulBite: 0.22,
      toneSmoothing: 0,
      contrast: 1.1,
      gamma: 1.0,
      mordant: 'edinburgh-copper',
      plateTone: 0.08,
      wipeStreakStrength: 0.4,
      showPlatemark: true,
      inkHex: '#3c2618',
      paperHex: '#f4ead8',
    },
  },
  {
    id: 'turner-hybrid',
    label: 'Liber Studiorum Hybrid',
    badge: 'Mixed',
    description: 'Stepped aquatint skies & midtones reinforced with rocked mezzotint shadow burr in bistre.',
    payload: {
      process: 'hybrid',
      biteSteps: 5,
      stepSharpness: 0.72,
      grainSize: 2.8,
      rosinCoverage: 0.52,
      foulBite: 0.4,
      rockerPasses: 6,
      rockerPitch: 3.4,
      burnishSoftness: 0.3,
      contrast: 1.2,
      gamma: 1.08,
      mordant: 'ferric-copper',
      plateTone: 0.09,
      wipeStreakStrength: 0.45,
      showPlatemark: true,
      inkHex: '#2c231c',
      paperHex: '#ede0c8',
    },
  },
  {
    id: 'sanguine-aquatint',
    label: 'Sanguine Zinc Etch',
    badge: 'Zinc',
    description: 'Expressive nitric-zinc bite with open rosin grain and rich red-chalk sanguine ink.',
    payload: {
      process: 'aquatint',
      biteSteps: 4,
      stepSharpness: 0.85,
      grainSize: 3.5,
      rosinCoverage: 0.48,
      foulBite: 0.52,
      toneSmoothing: 1,
      contrast: 1.18,
      gamma: 0.98,
      mordant: 'nitric-zinc',
      plateTone: 0.05,
      wipeStreakStrength: 0.3,
      showPlatemark: true,
      inkHex: '#7d2d22',
      paperHex: '#f7efe2',
    },
  },
  {
    id: 'prussian-nocturne',
    label: 'Prussian Nocturne',
    badge: 'Deep',
    description: 'Dramatic 6-pass nocturne mezzotint printed in deep Prussian blue with heavy plate tone.',
    payload: {
      process: 'mezzotint',
      rockerPasses: 6,
      rockerPitch: 3.6,
      burnishSoftness: 0.24,
      contrast: 1.35,
      gamma: 1.18,
      plateTone: 0.14,
      wipeStreakStrength: 0.55,
      showPlatemark: true,
      inkHex: '#122b4a',
      paperHex: '#f4f6f4',
    },
  },
];

const SHORTCUTS: ReadonlyArray<StudioShortcutItem> = [
  { keys: 'Ctrl / Cmd + Z', action: 'Undo last change' },
  { keys: 'Ctrl / Cmd + Y', action: 'Redo change (also Shift+Ctrl+Z)' },
  { keys: 'Ctrl / Cmd + V', action: 'Paste image from clipboard' },
  { keys: 'V / Z', action: 'Switch Pan / Zoom tool' },
  { keys: 'M', action: 'Toggle Mirror (plate transfer)' },
  { keys: 'P', action: 'Toggle bevelled platemark' },
  { keys: '1 – 5', action: 'Switch Proof / Stages / Stop-Out / Depth / 1-Bit view' },
  { keys: '+ / − / 0', action: 'Zoom in, zoom out, fit to screen' },
  { keys: '?', action: 'Toggle keyboard shortcuts' },
  { keys: 'Esc', action: 'Exit full screen' },
];

const PROCESSES: Array<{ id: IntaglioProcess; label: string }> = [
  { id: 'aquatint', label: 'Aquatint' },
  { id: 'mezzotint', label: 'Mezzotint' },
  { id: 'hybrid', label: 'Hybrid' },
];

const VIEW_MODES: Array<{ id: IntaglioViewMode; label: string }> = [
  { id: 'composite', label: 'Proof' },
  { id: 'bite-stages', label: 'Stages' },
  { id: 'stopout-mask', label: 'Stop-Out' },
  { id: 'depth-map', label: 'Depth' },
  { id: 'film-1bit', label: '1-Bit' },
];

function snapshotsEqual(a: AquatintSnapshot, b: AquatintSnapshot): boolean {
  return (
    a === b ||
    (a.isMirrored === b.isMirrored && JSON.stringify(a.params) === JSON.stringify(b.params))
  );
}

function validateSnapshot(raw: unknown): AquatintSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawParams =
    obj.params && typeof obj.params === 'object' ? (obj.params as Record<string, unknown>) : obj;
  const merged: AquatintMezzotintParams = {
    ...DEFAULT_AQUATINT_PARAMS,
    ...(rawParams as Partial<AquatintMezzotintParams>),
  };
  if (!PROCESSES.some((p) => p.id === merged.process)) merged.process = 'aquatint';
  if (!(merged.mordant in MORDANT_PRESETS)) merged.mordant = 'ferric-copper';
  if (merged.rockerPasses !== 4 && merged.rockerPasses !== 6 && merged.rockerPasses !== 8) {
    merged.rockerPasses = 6;
  }
  return {
    params: merged,
    isMirrored: typeof obj.isMirrored === 'boolean' ? obj.isMirrored : false,
  };
}

function validateDraft(raw: unknown): AquatintDraft | null {
  const snap = validateSnapshot(raw);
  if (!snap) return null;
  const obj = raw as Record<string, unknown>;
  return {
    ...snap,
    imageTransforms: validateImageTransforms(obj.imageTransforms),
    maxDimension: clampWorkingResolution(obj.maxDimension, STUDIO_WORKING_RES_DEFAULT),
    studioMode: obj.studioMode === 'simple' || obj.studioMode === 'pro' ? obj.studioMode : 'pro',
    compareMode:
      obj.compareMode === 'output' || obj.compareMode === 'source' || obj.compareMode === 'split'
        ? obj.compareMode
        : 'output',
  };
}

export const AquatintMezzotintStudio: FC<{ initialImageSrc?: string }> = ({ initialImageSrc }) => {
  const history = useSnapshotHistory<AquatintSnapshot>(INITIAL_SNAPSHOT, {
    isEqual: snapshotsEqual,
  });
  const { params, isMirrored } = history.state;

  const [activeRecipeId, setActiveRecipeId] = useState<string | null>('goya-aquatint');
  const [maxDimension, setMaxDimension] = useState<number>(STUDIO_WORKING_RES_DEFAULT);
  const [viewMode, setViewMode] = useState<IntaglioViewMode>('composite');
  const [activeStage, setActiveStage] = useState<number>(1);
  const [exportDpi, setExportDpi] = useState<number>(300);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [draftHydrated, setDraftHydrated] = useState(false);

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateParams = useCallback(
    (patch: Partial<AquatintMezzotintParams>, coalesceKey: string | null = null) => {
      setActiveRecipeId(null);
      history.update((prev) => ({ ...prev, params: { ...prev.params, ...patch } }), coalesceKey);
    },
    [history.update]
  );

  // Keep activeStage within current biteSteps range
  useEffect(() => {
    setActiveStage((prev) => Math.max(1, Math.min(params.biteSteps, prev)));
  }, [params.biteSteps]);

  const handleExtraKey = useCallback(
    (key: string) => {
      if (key === 'm') {
        history.update((prev) => ({ ...prev, isMirrored: !prev.isMirrored }), null);
      } else if (key === 'p') {
        updateParams({ showPlatemark: !params.showPlatemark });
      } else if (key === '1') {
        setViewMode('composite');
      } else if (key === '2') {
        setViewMode('bite-stages');
      } else if (key === '3') {
        setViewMode('stopout-mask');
      } else if (key === '4') {
        setViewMode('depth-map');
      } else if (key === '5') {
        setViewMode('film-1bit');
      }
    },
    [history, params.showPlatemark, updateParams]
  );

  const ws = useStudioWorkspace({
    onUndo: history.undo,
    onRedo: history.redo,
    onExtraKey: handleExtraKey,
  });

  useEffect(() => {
    const saved = loadDraft(DRAFT_KEY, validateDraft);
    if (saved) {
      const savedSnap: AquatintSnapshot = { params: saved.params, isMirrored: saved.isMirrored };
      if (!snapshotsEqual(savedSnap, INITIAL_SNAPSHOT)) history.replace(savedSnap);
      ws.setImageTransforms(saved.imageTransforms);
      setMaxDimension(saved.maxDimension);
      ws.setStudioMode(saved.studioMode);
      ws.setCompareMode(saved.compareMode);
    }
    setDraftHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draftPayload = useMemo<AquatintDraft>(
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

  const [outputRenderVersion, setOutputRenderVersion] = useState(0);
  const previewRestore = useStudioPreviewRestore({
    studioKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    disableRestore: Boolean(initialImageSrc),
    forceWake: draftHydrated && (ws.compareMode !== 'output' || viewMode !== 'composite'),
  });
  const lazyWakeKey = previewRestore.shouldDeferCompute
    ? JSON.stringify({
        state: history.state,
        maxDimension,
        imageTransforms: ws.imageTransforms,
        viewMode,
        activeStage,
        compareMode: ws.compareMode,
        isExportOpen: ws.isExportOpen,
        isImageEditorOpen: ws.isImageEditorOpen,
      })
    : '';
  useLazyWakeOnChange(
    previewRestore.shouldDeferCompute,
    draftHydrated,
    lazyWakeKey,
    previewRestore.wake
  );

  const clearPreviewRef = useRef<() => void>(() => {});
  const handleSourceReplaced = useCallback(() => {
    ws.setImageTransforms(DEFAULT_IMAGE_TRANSFORMS);
    clearPreviewRef.current();
  }, [ws.setImageTransforms]);
  const image = useStudioImageSource({
    initialImageSrc,
    draftStorageKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    deferInitialLoad: !draftHydrated || previewRestore.shouldDeferCompute,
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
      const payload = await consumeStudioHandoff('aquatint-mezzotint');
      if (!payload || cancelled || payload.kind !== 'image') return;
      const copy = new Uint8Array(payload.bytes.byteLength);
      copy.set(payload.bytes);
      image.handleFile(new File([copy], `${payload.name || 'handoff'}.png`, { type: 'image/png' }));
      if (typeof payload.physicalWidthIn === 'number' && payload.physicalWidthIn > 0) {
        history.update(
          (prev) => ({
            ...prev,
            params: { ...prev.params, plateWidthIn: payload.physicalWidthIn! },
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

  const {
    result: rawResult,
    progress: liveProgress,
    isProcessing,
    error: workerError,
    renderPreviewAsync,
  } = useAquatintMezzotintWorker(sourceCanvasRef, image.imageVersion, params);

  const stageCounts = useMemo(() => {
    if (!rawResult || rawResult.width === 0) return null;
    // Reuse worker-computed stageCounts (avoids scanning 16.5M pixels on main thread)
    if (rawResult.stageCounts && rawResult.stageCounts.length === rawResult.biteSteps + 1) {
      return rawResult.stageCounts;
    }
    const counts = new Uint32Array(rawResult.biteSteps + 1);
    for (let p = 0; p < rawResult.stageMap.length; p++) {
      const s = rawResult.stageMap[p];
      if (s < counts.length) counts[s]++;
    }
    return counts;
  }, [rawResult]);

  // Recompute physical mm dimensions & mordant bath schedule instantaneously on the main thread
  const result = useMemo(() => {
    if (!rawResult || rawResult.width === 0 || !stageCounts) return rawResult;
    const schedule = buildEtchingSchedule(
      stageCounts,
      rawResult.width * rawResult.height,
      rawResult.biteSteps,
      params.mordant
    );
    const physicalWidthMm = Math.round(Math.max(10, params.plateWidthIn * 25.4) * 10) / 10;
    const physicalHeightMm = Math.round(physicalWidthMm * (rawResult.height / rawResult.width) * 10) / 10;
    const totalEtchMinutes =
      rawResult.process === 'mezzotint' ? 0 : schedule[schedule.length - 1]?.cumulativeMinutes ?? 0;

    return {
      ...rawResult,
      schedule,
      preflight: {
        ...rawResult.preflight,
        mordant: params.mordant,
        physicalWidthMm,
        physicalHeightMm,
        totalEtchMinutes,
      },
    };
  }, [rawResult, params.plateWidthIn, params.mordant]);

  useEffect(() => {
    if (workerError) ws.notify(workerError, 'error');
  }, [workerError, ws.notify]);

  // Off-thread Kubelka-Munk proofing render (keeps wipe/plate-tone/paper-tooth drags off the main thread)
  useEffect(() => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result || result.width === 0 || result.height === 0) return;
    let cancelled = false;
    void renderPreviewAsync(result, {
      viewMode,
      activeStage,
      inkHex: params.inkHex,
      paperHex: params.paperHex,
      plateTone: params.plateTone,
      wipeStreakStrength: params.wipeStreakStrength,
      wipeAngleDeg: params.wipeAngleDeg,
      paperTooth: params.paperTooth,
      showPlatemark: params.showPlatemark,
    }).then((frame) => {
      if (cancelled || !frame) return;
      const target = outputCanvasRef.current;
      if (!target) return;
      putRgbaToCanvas(target, frame.rgba, frame.width, frame.height);
      setOutputRenderVersion((v) => v + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [
    result,
    renderPreviewAsync,
    viewMode,
    activeStage,
    params.inkHex,
    params.paperHex,
    params.plateTone,
    params.wipeStreakStrength,
    params.wipeAngleDeg,
    params.paperTooth,
    params.showPlatemark,
  ]);

  const previewCache = useStudioPreviewCache({
    studioKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    outputCanvasRef,
    hasLiveOutput: Boolean(result && result.width > 0),
    isProcessing,
    renderToken: outputRenderVersion,
    skipEncoding: viewMode !== 'composite',
    restore: previewRestore,
  });
  clearPreviewRef.current = previewCache.clearPreview;

  const handleApplyRecipe = useCallback(
    (recipe: StudioRecipeItem<Partial<AquatintMezzotintParams>>) => {
      setActiveRecipeId(recipe.id);
      history.update(
        (prev) => ({ ...prev, params: { ...prev.params, ...recipe.payload } }),
        null
      );
      ws.notify(`Applied "${recipe.label}" recipe.`, 'info', {
        label: 'Undo',
        onAction: history.undo,
      });
    },
    [history, ws.notify]
  );

  const renderCompositeToCanvas = useCallback(async (): Promise<HTMLCanvasElement | null> => {
    if (!result || result.width === 0 || result.height === 0) return null;
    // Reuse already-rendered live output canvas when in composite view
    const live = outputCanvasRef.current;
    let baseCanvas: HTMLCanvasElement;
    if (live && viewMode === 'composite' && live.width === result.width && live.height === result.height) {
      baseCanvas = live;
    } else {
      const frame = await renderPreviewAsync(result, {
        viewMode: 'composite',
        activeStage,
        inkHex: params.inkHex,
        paperHex: params.paperHex,
        plateTone: params.plateTone,
        wipeStreakStrength: params.wipeStreakStrength,
        wipeAngleDeg: params.wipeAngleDeg,
        paperTooth: params.paperTooth,
        showPlatemark: params.showPlatemark,
      });
      if (!frame) return null;
      const c = document.createElement('canvas');
      putRgbaToCanvas(c, frame.rgba, frame.width, frame.height);
      baseCanvas = c;
    }
    if (!isMirrored) return baseCanvas;
    const m = document.createElement('canvas');
    m.width = baseCanvas.width;
    m.height = baseCanvas.height;
    const mCtx = m.getContext('2d');
    if (!mCtx) return baseCanvas;
    mCtx.translate(baseCanvas.width, 0);
    mCtx.scale(-1, 1);
    mCtx.drawImage(baseCanvas, 0, 0);
    return m;
  }, [result, viewMode, renderPreviewAsync, activeStage, params, isMirrored]);

  const handleDownloadProofPng = useCallback(async () => {
    const canvas = await renderCompositeToCanvas();
    if (!canvas) return;
    const rawBytes = await canvasToPngBytes(canvas);
    const dpiBytes = injectPngDpi(rawBytes, exportDpi);
    downloadBlob(
      bytesToBlob(dpiBytes, 'image/png'),
      `${getFilenameStem(image.sourceFilenameStem)}-${params.process}-proof-${exportDpi}dpi${isMirrored ? '-mirrored' : ''}.png`
    );
    ws.notify(`Exported ${exportDpi} DPI intaglio proof PNG.`);
  }, [renderCompositeToCanvas, exportDpi, image.sourceFilenameStem, params.process, isMirrored, ws.notify]);

  const handleDownload1BitFilm = useCallback(async () => {
    if (!result) return;
    const { width, height, binaryFilmMask } = result;
    const pngBytes = await encode1BitGrayscalePngFromPredicate(
      width,
      height,
      exportDpi,
      (x, y) => binaryFilmMask[y * width + (isMirrored ? width - 1 - x : x)] <= 127
    );
    downloadBlob(
      bytesToBlob(pngBytes, 'image/png'),
      `${getFilenameStem(image.sourceFilenameStem)}-${params.process}-1bit-film-${exportDpi}dpi${isMirrored ? '-mirrored' : ''}.png`
    );
    ws.notify(`Exported 1-bit ${exportDpi} DPI photogravure film PNG.`);
  }, [result, isMirrored, exportDpi, image.sourceFilenameStem, params.process, ws.notify]);

  const handleDownloadStopOutKitZip = useCallback(async () => {
    if (!result) return;
    setIsExportingZip(true);
    try {
      const entries: ZipEntry[] = [];
      const proofCanvas = await renderCompositeToCanvas();
      if (proofCanvas) {
        const proofBytes = injectPngDpi(await canvasToPngBytes(proofCanvas), exportDpi);
        entries.push({ name: '00-intaglio-proof.png', data: proofBytes });
      }

      const { width, height, stageMap, biteSteps } = result;
      const stageIndices = Array.from({ length: biteSteps }, (_, idx) => idx + 1);
      const stageEntries = await Promise.all(
        stageIndices.map(async (s) => {
          const png = await encode1BitGrayscalePngFromPredicate(
            width,
            height,
            exportDpi,
            (x, y) => stageMap[y * width + (isMirrored ? width - 1 - x : x)] < s
          );
          const stageInfo = result.schedule[s];
          const minTag = stageInfo ? `-${stageInfo.cumulativeMinutes}min` : '';
          return {
            name: `${String(s).padStart(2, '0')}-bath-stage-${s}${minTag}.png`,
            data: png,
          };
        })
      );
      entries.push(...stageEntries);

      const scheduleTxt = buildEtchingScheduleNotes(
        image.sourceFilenameStem,
        params,
        result,
        isMirrored
      );
      entries.push({
        name: 'etching-schedule.txt',
        data: new TextEncoder().encode(scheduleTxt),
      });

      const zipBytes = buildZipArchive(entries);
      downloadBlob(
        bytesToBlob(zipBytes, 'application/zip'),
        `${getFilenameStem(image.sourceFilenameStem)}-aquatint-stopout-kit.zip`
      );
      ws.notify(`Downloaded Stop-Out Kit ZIP (${result.biteSteps} bath masks + schedule).`);
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'Failed to build Stop-Out Kit ZIP.', 'error');
    } finally {
      setIsExportingZip(false);
    }
  }, [result, renderCompositeToCanvas, exportDpi, isMirrored, image.sourceFilenameStem, params, ws.notify]);

  const handleSendToBlockTransfer = useCallback(async () => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result) return;
    try {
      await saveStudioHandoff({
        sourceStudio: 'aquatint-mezzotint',
        targetStudio: 'block-transfer',
        kind: 'image',
        name: `${image.sourceFilenameStem}-${params.process}`,
        bytes: await canvasToPngBytes(canvas),
        width: result.width,
        height: result.height,
        physicalWidthIn: params.plateWidthIn,
      });
      window.location.href = buildHandoffUrl(getStudioUrl('block-transfer'));
    } catch (err) {
      ws.notify(
        err instanceof Error ? err.message : 'Failed to hand off to Block Transfer.',
        'error'
      );
    }
  }, [result, image.sourceFilenameStem, params.process, params.plateWidthIn, ws.notify]);

  const buildOutputPngPayload = useCallback(async () => {
    const canvas = await renderCompositeToCanvas();
    if (!canvas || !result) return null;
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) return null;
    return {
      blob,
      fileName: `${getFilenameStem(image.sourceFilenameStem)}-${params.process}${isMirrored ? '-mirrored' : ''}.png`,
      description: `Aquatint & Mezzotint Studio · ${params.process} · ${params.plateWidthIn.toFixed(1)}" plate`,
    };
  }, [renderCompositeToCanvas, result, image.sourceFilenameStem, params.process, params.plateWidthIn, isMirrored]);

  const preflightMetrics = useMemo<PreflightMetric[]>(() => {
    if (!result) return [];
    const pf = result.preflight;
    const base: PreflightMetric[] = [
      { label: 'Plate Size', value: `${pf.physicalWidthMm} × ${pf.physicalHeightMm} mm` },
      { label: 'Ink Retention', value: `${pf.inkCoveragePct.toFixed(1)}% avg` },
    ];
    if (params.process !== 'mezzotint') {
      base.push(
        { label: 'Total Etch Time', value: `${pf.totalEtchMinutes.toFixed(1)} min (${result.biteSteps} baths)` },
        {
          label: 'Rosin Resist',
          value: `${pf.rosinCoveragePct}% · Deep ${pf.deepBitePct.toFixed(1)}%`,
          tone: pf.status === 'risk' ? 'error' : pf.status === 'caution' ? 'warn' : 'default',
        }
      );
    } else {
      base.push(
        { label: 'Rocker Ground', value: `${params.rockerPasses}-pass · ${params.rockerPitch.toFixed(1)} px pitch` },
        {
          label: 'Deep Velvet',
          value: `${pf.deepBitePct.toFixed(1)}% unburnished`,
          tone: pf.status === 'caution' ? 'warn' : 'default',
        }
      );
    }
    return base;
  }, [result, params.process, params.rockerPasses, params.rockerPitch]);

  const preflightWarnings = useMemo<PreflightWarning[]>(() => {
    if (!result || result.preflight.warnings.length === 0) return [];
    const sev = result.preflight.status === 'risk' ? 'error' : 'warn';
    return result.preflight.warnings.map((message, idx) => ({
      id: `intaglio-warn-${idx}`,
      severity: sev,
      message,
    }));
  }, [result]);

  const notesText = useMemo(() => {
    if (!result) return '';
    return buildEtchingScheduleNotes(image.sourceFilenameStem, params, result, isMirrored);
  }, [image.sourceFilenameStem, params, result, isMirrored]);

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

  const stageLabel =
    viewMode === 'stopout-mask'
      ? `STAGE ${activeStage} MASK`
      : viewMode === 'bite-stages'
        ? 'BITE STAGES'
        : viewMode === 'depth-map'
          ? 'DEPTH MAP'
          : viewMode === 'film-1bit'
            ? '1-BIT FILM'
            : params.process.toUpperCase();

  return (
    <StudioShell
      studioTitle="Aquatint & Mezzotint Studio"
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
          title="Aquatint & Mezzotint Studio"
          shortTitle="Aquatint"
          isProcessing={isProcessing}
          processingLabel="Etching plate…"
          studioMode={ws.studioMode}
          onStudioModeChange={ws.setStudioMode}
          recipesSlot={
            ws.studioMode === 'pro' ? (
              <StudioRecipeDropdown
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={handleApplyRecipe}
                title="Intaglio Recipes"
              />
            ) : undefined
          }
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
            previewCache.clearPreview();
            history.update(() => INITIAL_SNAPSHOT, null);
            setActiveRecipeId('goya-aquatint');
            setViewMode('composite');
            ws.notify('Reset intaglio plate settings to defaults.');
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
          ariaLabel="Aquatint and mezzotint canvas stage"
          isCompact={ws.isCompact}
          compareMode={ws.compareMode}
          isMirrored={isMirrored}
          isPixelatedZoom={ws.isPixelatedZoom}
          zoom={ws.viewportZoom}
          activeRailTool={ws.activeRailTool}
          imageWidth={image.workingSize.width}
          imageHeight={image.workingSize.height}
          hasOutput={Boolean(result && result.width > 0)}
          cachedPreview={previewCache.cachedPreview}
          isLazySuspended={previewCache.isLazySuspended}
          onWakeLazyPreview={previewCache.wake}
          progressivePreview={viewMode === 'composite' ? liveProgress : null}
          loadingLabel="Etching copper plate…"
          outputAriaLabel={`Intaglio output — ${stageLabel}`}
          splitRightLabel={stageLabel}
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
            <StudioViewModeDropdown
              ariaLabel="Intaglio canvas view mode"
              value={viewMode}
              options={VIEW_MODES.map((vm) => ({ value: vm.id, label: vm.label }))}
              onChange={(next) => setViewMode(next as IntaglioViewMode)}
              trailingSlot={
                viewMode === 'stopout-mask' ? (
                  <select
                    aria-label="Active stop-out stage"
                    value={activeStage}
                    onChange={(e) => setActiveStage(Number(e.target.value))}
                    className="min-h-[26px] px-1.5 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-mono cursor-pointer shrink-0"
                  >
                    {Array.from({ length: params.biteSteps }, (_, idx) => idx + 1).map((s) => (
                      <option key={s} value={s}>
                        Bath {s}
                      </option>
                    ))}
                  </select>
                ) : undefined
              }
            />
          }
          statusSlot={
            result && (
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                {stageLabel} · {result.preflight.physicalWidthMm}×{result.preflight.physicalHeightMm}mm · {result.preflight.inkCoveragePct.toFixed(1)}% ink
                {params.process !== 'mezzotint' ? ` · ${result.preflight.totalEtchMinutes}m etch` : ''}
              </div>
            )
          }
        />
      }
      inspector={
        <StudioInspector
          isCompact={ws.isCompact}
          ariaLabel="Aquatint and mezzotint controls"
          mobileSummaryTitle={ws.studioMode === 'simple' ? 'Controls' : 'Inspector'}
          mobileSummaryMeta={
            result ? `${params.process} · ${result.preflight.physicalWidthMm}mm` : undefined
          }
          studioMode={ws.studioMode}
          activeRailTool={ws.activeRailTool}
          defaultTab="plate"
          simpleContent={
            <>
              <div className="space-y-2">
                <span className="text-xs font-medium block">Artwork</span>
                {artworkSourcePanel}
              </div>
              <StudioRecipePicker
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={handleApplyRecipe}
                label="Intaglio Recipes"
              />
              {params.process !== 'mezzotint' ? (
                <>
                  <SliderField
                    label="Acid-Bath Stages"
                    value={params.biteSteps}
                    min={2}
                    max={8}
                    step={1}
                    valueDisplay={`${params.biteSteps} baths`}
                    onChange={(v) => updateParams({ biteSteps: v }, 'biteSteps')}
                  />
                  <SliderField
                    label="Rosin Grain Scale"
                    value={params.grainSize}
                    min={1.4}
                    max={6.5}
                    step={0.2}
                    valueDisplay={`${params.grainSize.toFixed(1)} px`}
                    onChange={(v) => updateParams({ grainSize: v }, 'grainSize')}
                  />
                </>
              ) : (
                <SliderField
                  label="Burnish Softness"
                  value={Math.round(params.burnishSoftness * 100)}
                  min={8}
                  max={60}
                  step={2}
                  valueDisplay={`${Math.round(params.burnishSoftness * 100)}%`}
                  onChange={(v) => updateParams({ burnishSoftness: v / 100 }, 'burnishSoftness')}
                />
              )}
              <SliderField
                label="Plate Tone (Tarlatan Wipe)"
                value={Math.round(params.plateTone * 100)}
                min={0}
                max={30}
                step={1}
                valueDisplay={`${Math.round(params.plateTone * 100)}%`}
                onChange={(v) => updateParams({ plateTone: v / 100 }, 'plateTone')}
              />
              {result && (
                <StudioPreflightCard
                  metrics={preflightMetrics.slice(0, 2)}
                  warnings={preflightWarnings}
                />
              )}
              <button
                type="button"
                onClick={() => ws.setIsExportOpen(true)}
                className="w-full min-h-[38px] rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                Export Proof / Stop-Out Kit &rarr;
              </button>
            </>
          }
          tabs={[
            {
              id: 'image',
              label: 'Image',
              content: (
                <Accordion.Root type="multiple" defaultValue={['source']}>
                  <StudioSection
                    value="source"
                    title="Image"
                    badge={ws.imageTransformsSummary ?? image.selectedPresetLabel}
                  >
                    {artworkSourcePanel}
                    <SliderField
                      label="Working Resolution"
                      value={maxDimension}
                      min={STUDIO_WORKING_RES_MIN}
                      max={STUDIO_WORKING_RES_MAX}
                      step={50}
                      showNumberInput
                      numberSuffix="px"
                      hint={`Working ${image.workingSize.width}×${image.workingSize.height} (native ${image.nativeSize.width}×${image.nativeSize.height}).`}
                      onChange={setMaxDimension}
                    />
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'plate',
              label: 'Plate',
              content: (
                <Accordion.Root type="multiple" defaultValue={['plate']}>
                  <StudioSection value="plate" title="Plate & Ground" badge={params.process}>
                <ToggleGroup.Root
                  type="single"
                  value={params.process}
                  onValueChange={(v) => {
                    if (v) updateParams({ process: v as IntaglioProcess });
                  }}
                  aria-label="Intaglio process"
                  className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
                >
                  {PROCESSES.map((opt) => (
                    <ToggleGroup.Item key={opt.id} value={opt.id} className={STUDIO_SEG_ITEM_CLS}>
                      {opt.label}
                    </ToggleGroup.Item>
                  ))}
                </ToggleGroup.Root>

                {params.process !== 'mezzotint' && (
                  <>
                    <SliderField
                      label="Acid-Bath Stages"
                      helpSlot={
                        <StudioHelpTip
                          label="Stepped Aquatint Bites"
                          body="Number of discrete acid-bath dips between painted stop-out varnish passes."
                        />
                      }
                      value={params.biteSteps}
                      min={2}
                      max={8}
                      step={1}
                      valueDisplay={`${params.biteSteps} baths`}
                      onChange={(v) => updateParams({ biteSteps: v }, 'biteSteps')}
                    />
                    <SliderField
                      label="Stop-Out Edge Crispness"
                      helpSlot={
                        <StudioHelpTip
                          label="Stop-Out vs. Spit-Bite"
                          body="100% creates crisp stepped stop-out planes; lower values feather transitions like spit-bite or continuous photogravure."
                        />
                      }
                      value={Math.round(params.stepSharpness * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.stepSharpness * 100)}%`}
                      onChange={(v) => updateParams({ stepSharpness: v / 100 }, 'stepSharpness')}
                    />
                    <SliderField
                      label="Rosin Grain Size"
                      value={params.grainSize}
                      min={1.4}
                      max={7.0}
                      step={0.2}
                      valueDisplay={`${params.grainSize.toFixed(1)} px`}
                      onChange={(v) => updateParams({ grainSize: v }, 'grainSize')}
                    />
                    <SliderField
                      label="Rosin Box Coverage"
                      helpSlot={
                        <StudioHelpTip
                          label="Rosin Resist Density"
                          body="Percentage of metal shielded by melted rosin droplets. 45–65% holds crisp aquatint tooth; below 42% risks open foul-bite."
                        />
                      }
                      value={Math.round(params.rosinCoverage * 100)}
                      min={32}
                      max={76}
                      step={2}
                      valueDisplay={`${Math.round(params.rosinCoverage * 100)}%`}
                      onChange={(v) => updateParams({ rosinCoverage: v / 100 }, 'rosinCoverage')}
                    />
                    <SliderField
                      label="Undercut & Foul-Bite"
                      value={Math.round(params.foulBite * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.foulBite * 100)}%`}
                      onChange={(v) => updateParams({ foulBite: v / 100 }, 'foulBite')}
                    />
                  </>
                )}

                {(params.process === 'mezzotint' || params.process === 'hybrid') && (
                  <>
                    <div className="space-y-1">
                      <span className="text-xs font-medium text-paper-text dark:text-carbon-text inline-flex items-center gap-1">
                        <span>Rocker Grounding Passes</span>
                        <StudioHelpTip
                          label="Mezzotint Copper Rocking"
                          body="Number of overlapping directional passes rocked across the copper plate to build the dark velvet burr before burnishing."
                        />
                      </span>
                      <ToggleGroup.Root
                        type="single"
                        value={String(params.rockerPasses)}
                        onValueChange={(v) => {
                          if (v === '4' || v === '6' || v === '8') {
                            updateParams({ rockerPasses: Number(v) as 4 | 6 | 8 });
                          }
                        }}
                        aria-label="Rocker passes"
                        className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
                      >
                        <ToggleGroup.Item value="4" className={STUDIO_SEG_ITEM_CLS}>4-Pass</ToggleGroup.Item>
                        <ToggleGroup.Item value="6" className={STUDIO_SEG_ITEM_CLS}>6-Pass</ToggleGroup.Item>
                        <ToggleGroup.Item value="8" className={STUDIO_SEG_ITEM_CLS}>8-Pass</ToggleGroup.Item>
                      </ToggleGroup.Root>
                    </div>
                    <SliderField
                      label="Rocker Tooth Pitch"
                      value={params.rockerPitch}
                      min={2.0}
                      max={7.0}
                      step={0.2}
                      valueDisplay={`${params.rockerPitch.toFixed(1)} px`}
                      onChange={(v) => updateParams({ rockerPitch: v }, 'rockerPitch')}
                    />
                    <SliderField
                      label="Burnish Softness"
                      value={Math.round(params.burnishSoftness * 100)}
                      min={6}
                      max={62}
                      step={2}
                      valueDisplay={`${Math.round(params.burnishSoftness * 100)}%`}
                      onChange={(v) => updateParams({ burnishSoftness: v / 100 }, 'burnishSoftness')}
                    />
                  </>
                )}

                <SliderField
                  label="Tone Shape Smoothing"
                  value={params.toneSmoothing}
                  min={0}
                  max={3}
                  step={1}
                  valueDisplay={params.toneSmoothing === 0 ? 'Off' : `${params.toneSmoothing} px`}
                  onChange={(v) => updateParams({ toneSmoothing: v }, 'toneSmoothing')}
                />
                <SliderField
                  label="Contrast"
                  value={params.contrast}
                  min={0.5}
                  max={2.2}
                  step={0.05}
                  valueDisplay={`${params.contrast.toFixed(2)}×`}
                  onChange={(v) => updateParams({ contrast: v }, 'contrast')}
                />
                <SliderField
                  label="Tone Gamma"
                  value={params.gamma}
                  min={0.4}
                  max={2.4}
                  step={0.05}
                  valueDisplay={params.gamma.toFixed(2)}
                  onChange={(v) => updateParams({ gamma: v }, 'gamma')}
                />
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={params.invertTone}
                      onChange={(e) => updateParams({ invertTone: e.target.checked })}
                      className="accent-paper-accent cursor-pointer"
                    />
                    <span>Invert Tone</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => updateParams({ seed: (params.seed + 17) % 9973 })}
                    className="px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border text-[11px] font-mono hover:bg-paper-border/20 cursor-pointer"
                  >
                    Re-dust Grain (#{params.seed})
                  </button>
                </div>
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'ink',
              label: 'Ink & Paper',
              shortLabel: 'Ink',
              content: (
                <Accordion.Root type="multiple" defaultValue={['wiping']}>
                  <StudioSection value="wiping" title="Inking, Wiping & Paper">
                <div className="flex flex-wrap gap-1.5">
                  {INTAGLIO_INK_PRESETS.map((preset) => {
                    const active =
                      params.inkHex.toLowerCase() === preset.inkHex.toLowerCase() &&
                      params.paperHex.toLowerCase() === preset.paperHex.toLowerCase();
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          updateParams({ inkHex: preset.inkHex, paperHex: preset.paperHex })
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] cursor-pointer transition-colors ${
                          active
                            ? 'border-blue-500/60 bg-blue-500/10 font-semibold'
                            : 'border-paper-border dark:border-carbon-border hover:border-blue-500/40'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-black/20 shrink-0"
                          style={{ background: `linear-gradient(135deg, ${preset.inkHex} 50%, ${preset.paperHex} 50%)` }}
                        />
                        <span>{preset.label.split(' / ')[0]}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-[11px] cursor-pointer">
                    <span>Intaglio Ink</span>
                    <input
                      type="color"
                      value={params.inkHex}
                      onChange={(e) => updateParams({ inkHex: e.target.value }, 'inkHex')}
                      className="w-6 h-5 cursor-pointer bg-transparent border-0"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-[11px] cursor-pointer">
                    <span>Rag Paper</span>
                    <input
                      type="color"
                      value={params.paperHex}
                      onChange={(e) => updateParams({ paperHex: e.target.value }, 'paperHex')}
                      className="w-6 h-5 cursor-pointer bg-transparent border-0"
                    />
                  </label>
                </div>
                <SliderField
                  label="Plate Tone (Tarlatan Film)"
                  value={Math.round(params.plateTone * 100)}
                  min={0}
                  max={35}
                  step={1}
                  valueDisplay={`${Math.round(params.plateTone * 100)}%`}
                  onChange={(v) => updateParams({ plateTone: v / 100 }, 'plateTone')}
                />
                <SliderField
                  label="Wipe Streak Texture"
                  value={Math.round(params.wipeStreakStrength * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.wipeStreakStrength * 100)}%`}
                  onChange={(v) => updateParams({ wipeStreakStrength: v / 100 }, 'wipeStreakStrength')}
                />
                {params.wipeStreakStrength > 0 && (
                  <SliderField
                    label="Tarlatan Wipe Angle"
                    value={params.wipeAngleDeg}
                    min={0}
                    max={180}
                    step={5}
                    valueDisplay={`${params.wipeAngleDeg}°`}
                    onChange={(v) => updateParams({ wipeAngleDeg: v }, 'wipeAngleDeg')}
                  />
                )}
                <SliderField
                  label="Cotton Rag Tooth"
                  value={Math.round(params.paperTooth * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.paperTooth * 100)}%`}
                  onChange={(v) => updateParams({ paperTooth: v / 100 }, 'paperTooth')}
                />
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Bevelled Platemark Border (P)</span>
                  <input
                    type="checkbox"
                    checked={params.showPlatemark}
                    onChange={(e) => updateParams({ showPlatemark: e.target.checked })}
                    className="accent-paper-accent cursor-pointer"
                  />
                </label>
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'preflight',
              label: 'Preflight',
              dotTone:
                result?.preflight.status === 'caution'
                  ? 'warn'
                  : undefined,
              content: (
                <Accordion.Root type="multiple" defaultValue={['schedule']}>
                  <StudioSection
                    value="schedule"
                    title="Etching Schedule & Preflight"
                    badge={result?.preflight.status.toUpperCase()}
                  >
                <SliderField
                  label="Physical Plate Width"
                  value={params.plateWidthIn}
                  min={2}
                  max={24}
                  step={0.5}
                  valueDisplay={`${params.plateWidthIn.toFixed(1)} in (${Math.round(params.plateWidthIn * 25.4)} mm)`}
                  hint="Sets physical mm dimensions for schedule, preflight & transfer PDF."
                  onChange={(v) => updateParams({ plateWidthIn: v }, 'plateWidthIn')}
                />
                {params.process !== 'mezzotint' && (
                  <label className="block space-y-1 text-xs">
                    <span className="font-medium">Mordant Chemistry</span>
                    <select
                      value={params.mordant}
                      onChange={(e) => updateParams({ mordant: e.target.value as MordantPresetId })}
                      className={STUDIO_SELECT_CLS}
                    >
                      {MORDANT_OPTIONS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <StudioPreflightCard metrics={preflightMetrics} warnings={preflightWarnings} />

                {result && params.process !== 'mezzotint' && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                      <span>ACID BATH SCHEDULE (click to inspect)</span>
                      <span>TIME / OPEN</span>
                    </div>
                    <div className="space-y-1">
                      {result.schedule.map((row) => {
                        const isSelected = viewMode === 'stopout-mask' && activeStage === row.stage;
                        return (
                          <button
                            key={row.stage}
                            type="button"
                            disabled={row.stage === 0}
                            onClick={() => {
                              setActiveStage(row.stage);
                              setViewMode(isSelected ? 'composite' : 'stopout-mask');
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-[11px] font-mono text-left transition-colors ${
                              row.stage === 0
                                ? 'border-paper-border/50 dark:border-carbon-border/50 opacity-70 cursor-default'
                                : isSelected
                                  ? 'border-blue-500/60 bg-blue-500/10 text-blue-700 dark:text-blue-300 cursor-pointer'
                                  : 'border-paper-border dark:border-carbon-border hover:border-blue-500/40 cursor-pointer'
                            }`}
                          >
                            <span className="truncate">
                              {row.stage === 0 ? 'S0 · Highlight Stop-Out' : `S${row.stage} · +${row.bathMinutes}m (${row.cumulativeMinutes}m)`}
                            </span>
                            <span className="shrink-0 text-paper-muted dark:text-carbon-muted">
                              {row.stage === 0 ? `${row.areaPct.toFixed(0)}%` : `${row.exposedPct.toFixed(0)}%`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={!result}
                  onClick={() => void handleSendToBlockTransfer()}
                  className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer"
                >
                  Send Plate to Block Transfer &amp; Tiling &rarr;
                </button>
                  </StudioSection>
                </Accordion.Root>
              ),
            },
          ]}
        />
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
          {ws.isExportOpen && (
          <StudioExportDialog
            open={ws.isExportOpen}
            onOpenChange={ws.setIsExportOpen}
            title="Export Intaglio Plate & Stop-Out Kit"
            description="High-DPI proof PNG, 1-bit solarplate/photogravure film, staged stop-out ZIP kit, or tiled transfer PDF."
            tabs={[
              {
                id: 'plate',
                label: 'Proof & Stop-Out Kit',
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
                          <option value={300}>300 DPI (Standard)</option>
                          <option value={600}>600 DPI (Photogravure Film)</option>
                        </select>
                      </label>
                      <div className="pt-5 text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                        {isMirrored ? 'Mirrored for plate transfer' : 'Right-reading proof'}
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
                        <span>Proof PNG ({exportDpi} DPI)</span>
                      </button>
                      <button
                        type="button"
                        disabled={!result}
                        onClick={() => void handleDownload1BitFilm()}
                        className="min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-paper-border dark:border-carbon-border font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
                      >
                        <IconExport className="w-4 h-4" />
                        <span>1-Bit UV Film PNG</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={!result || isExportingZip}
                      onClick={() => void handleDownloadStopOutKitZip()}
                      className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer"
                    >
                      <IconExport className="w-4 h-4" />
                      <span>
                        {isExportingZip
                          ? 'Packaging Stop-Out Kit…'
                          : `Download Staged Stop-Out Kit ZIP (${params.biteSteps} Masks + Schedule)`}
                      </span>
                    </button>

                    <GooglePhotosExportButton
                      disabled={!result || isProcessing}
                      label="Save Intaglio Proof to Google Photos"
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
                      defaultWidthIn={params.plateWidthIn}
                      defaultMirrored={isMirrored || true}
                      defaultRenderMode="full-tone"
                      resolveSource={() => {
                        const canvas = outputCanvasRef.current;
                        if (!canvas || !result) return null;
                        const ctx = canvas.getContext('2d', { willReadFrequently: true });
                        if (!ctx) return null;
                        return {
                          title: `${image.sourceFilenameStem}-${params.process}`,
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
                label: 'Schedule & Recipe',
                content: (
                  <StudioRecipeNotesTab
                    studioId="aquatint-mezzotint"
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
          )}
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
