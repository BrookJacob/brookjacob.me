/**
 * EngravingHatchingStudio Component
 *
 * Built on shared StudioShell, useStudioWorkspace, StudioArtworkSourcePanel,
 * StudioCanvasStage, StudioInspector, and StudioExportDialog primitives.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  CARVING_MEDIUM_OPTIONS,
  CARVING_MEDIUM_PRESETS,
  DEFAULT_ENGRAVING_PARAMS,
  renderEngravingPreviewRgba,
  type CarvingMediumId,
  type EngravingParams,
  type EngravingPattern,
  type GuillocheStyle,
} from '../lib/engravingHatching';
import { useEngravingHatchingWorker } from '../hooks/useEngravingHatchingWorker';
import { getReusableImageData } from '../lib/canvasUtils';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  validateImageTransforms,
  type ImageTransforms,
} from '../lib/imageTransforms';
import { encode1BitGrayscalePngFromPredicate } from '../lib/pngExport';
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

interface EngravingSnapshot {
  params: EngravingParams;
  isMirrored: boolean;
}

interface EngravingDraft extends EngravingSnapshot {
  imageTransforms: ImageTransforms;
  maxDimension: number;
  studioMode: BoilerplateStudioMode;
  compareMode: BoilerplateCompareMode;
}

const DRAFT_KEY = 'engraving-hatching-studio:draft:v1';
const PHOTO_DRAFT_KEY = 'engraving-hatching';
const COACH_KEY = 'engraving-hatching-studio:coach-dismissed:v1';

const INITIAL_SNAPSHOT: EngravingSnapshot = {
  params: DEFAULT_ENGRAVING_PARAMS,
  isMirrored: false,
};

const COACH_STEPS: ReadonlyArray<CoachMarkStep> = [
  {
    title: 'Load artwork',
    body: 'Pick a sample study, upload a local image, import from Google Photos, drag & drop, or paste from your clipboard (Ctrl+V).',
  },
  {
    title: 'Choose a carving style',
    body: 'Start in Simple mode with Contour Woodcut, White-Line Linocut, Cross-Hatch, Spiral, or Stipple recipes, then switch to Pro for fine geometry.',
  },
  {
    title: 'Check thin ridges & export',
    body: 'Set your physical print width and block medium to flag fragile ridges in mm, then export 1-bit DPI PNG, lossless mm SVG, or save to Google Photos.',
  },
];

const RECIPES: ReadonlyArray<StudioRecipeItem<Partial<EngravingParams>>> = [
  {
    id: 'contour-woodcut',
    label: 'Contour Woodcut',
    badge: 'Flow',
    description: 'Flow-field gouge lines bending naturally along edges + deep shadow cross-hatch.',
    payload: { pattern: 'flow-hatch', lineSpacing: 8, minWidthRatio: 0, maxWidthRatio: 0.85, crossHatchThreshold: 0.62, enableSecondaryPass: true, flowSmoothRadius: 3, invertTone: false },
  },
  {
    id: 'white-line-lino',
    label: 'White-Line Linocut',
    badge: 'Inverted',
    description: 'Inverted high-contrast carving strokes on solid dark ink block.',
    payload: { pattern: 'flow-hatch', lineSpacing: 9, minWidthRatio: 0.05, maxWidthRatio: 0.88, enableSecondaryPass: false, invertTone: true, contrast: 1.3 },
  },
  {
    id: 'classic-engraving',
    label: 'Copperplate Cross-Hatch',
    badge: '3-Pass',
    description: '3-angle parallel burin engraving with crisp shadow build-up.',
    payload: { pattern: 'crosshatch', lineSpacing: 7, angleDeg: 35, waveAmplitude: 0, crossHatchThreshold: 0.55, enableSecondaryPass: true, invertTone: false },
  },
  {
    id: 'wave-poster',
    label: 'Wavy Woodblock',
    badge: 'Wave',
    description: 'Sinusoidal horizontal woodgrain-style variable-width lines.',
    payload: { pattern: 'parallel', lineSpacing: 10, angleDeg: 0, waveAmplitude: 5, waveFrequency: 4, maxWidthRatio: 0.9, invertTone: false },
  },
  {
    id: 'spiral-medal',
    label: 'Spiral Engraving',
    badge: 'Spiral',
    description: 'Continuous Archimedean spiral radiating from focal point.',
    payload: { pattern: 'concentric', lineSpacing: 8, spiralMode: true, maxWidthRatio: 0.85, invertTone: false },
  },
  {
    id: 'banknote-guilloche',
    label: 'Banknote Guilloché',
    badge: 'Weave',
    description: 'Interlaced 3-strand harmonic currency wave lattice with tonal phase sculpting.',
    payload: {
      pattern: 'guilloche',
      guillocheStyle: 'ribbon',
      guillocheStrands: 3,
      guillochePhaseMod: 0.3,
      lineSpacing: 7,
      waveAmplitude: 6,
      waveFrequency: 4,
      angleDeg: 0,
      minWidthRatio: 0,
      maxWidthRatio: 0.85,
      enableSecondaryPass: true,
      crossHatchThreshold: 0.65,
      invertTone: false,
    },
  },
  {
    id: 'rosette-medallion',
    label: 'Rosette Guilloché',
    badge: 'Lathe',
    description: 'Rose-engine concentric lobed basketweave centered on focal medallion.',
    payload: {
      pattern: 'guilloche',
      guillocheStyle: 'rosette',
      guillocheStrands: 3,
      guillocheLobes: 12,
      guillochePhaseMod: 0.2,
      lineSpacing: 7,
      waveAmplitude: 5,
      minWidthRatio: 0,
      maxWidthRatio: 0.85,
      invertTone: false,
    },
  },
  {
    id: 'voronoi-stipple',
    label: 'Voronoi Stipple',
    badge: 'Voronoi',
    description: 'Weighted Voronoi (Lloyd-relaxed) organic stipple engraving with zero grid aliasing.',
    payload: {
      pattern: 'stipple',
      lineSpacing: 7,
      voronoiIterations: 8,
      minWidthRatio: 0,
      maxWidthRatio: 0.88,
      invertTone: false,
    },
  },
];

const SHORTCUTS: ReadonlyArray<StudioShortcutItem> = [
  { keys: 'Ctrl / Cmd + Z', action: 'Undo last change' },
  { keys: 'Ctrl / Cmd + Y', action: 'Redo change (also Shift+Ctrl+Z)' },
  { keys: 'Ctrl / Cmd + V', action: 'Paste image from clipboard' },
  { keys: 'V / Z', action: 'Switch Pan / Zoom tool' },
  { keys: 'M', action: 'Toggle Mirror (block transfer)' },
  { keys: 'F', action: 'Toggle Fragility mm overlay' },
  { keys: '+ / − / 0', action: 'Zoom in, zoom out, fit to screen' },
  { keys: '?', action: 'Toggle keyboard shortcuts' },
  { keys: 'Esc', action: 'Exit full screen' },
];

const PATTERNS: Array<{ id: EngravingPattern; label: string }> = [
  { id: 'flow-hatch', label: 'Flow' },
  { id: 'parallel', label: 'Parallel' },
  { id: 'crosshatch', label: 'Cross' },
  { id: 'concentric', label: 'Spiral' },
  { id: 'guilloche', label: 'Guilloché' },
  { id: 'stipple', label: 'Voronoi' },
];

function snapshotsEqual(a: EngravingSnapshot, b: EngravingSnapshot): boolean {
  return a === b || (a.isMirrored === b.isMirrored && JSON.stringify(a.params) === JSON.stringify(b.params));
}

function validateSnapshot(raw: unknown): EngravingSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawParams = obj.params && typeof obj.params === 'object' ? (obj.params as Record<string, unknown>) : obj;
  const merged: EngravingParams = { ...DEFAULT_ENGRAVING_PARAMS, ...(rawParams as Partial<EngravingParams>) };
  if (!(merged.medium in CARVING_MEDIUM_PRESETS)) merged.medium = 'battleship-lino';
  if (!PATTERNS.some((p) => p.id === merged.pattern)) merged.pattern = 'flow-hatch';
  if (merged.guillocheStyle !== 'ribbon' && merged.guillocheStyle !== 'rosette') {
    merged.guillocheStyle = 'ribbon';
  }
  return { params: merged, isMirrored: typeof obj.isMirrored === 'boolean' ? obj.isMirrored : false };
}

function validateDraft(raw: unknown): EngravingDraft | null {
  const snap = validateSnapshot(raw);
  if (!snap) return null;
  const obj = raw as Record<string, unknown>;
  return {
    ...snap,
    imageTransforms: validateImageTransforms(obj.imageTransforms),
    maxDimension: clampWorkingResolution(obj.maxDimension, STUDIO_WORKING_RES_DEFAULT),
    studioMode: obj.studioMode === 'simple' || obj.studioMode === 'pro' ? obj.studioMode : 'pro',
    compareMode: obj.compareMode === 'output' || obj.compareMode === 'source' || obj.compareMode === 'split' ? obj.compareMode : 'output',
  };
}

export const EngravingHatchingStudio: FC<{ initialImageSrc?: string }> = ({ initialImageSrc }) => {
  const history = useSnapshotHistory<EngravingSnapshot>(INITIAL_SNAPSHOT, { isEqual: snapshotsEqual });
  const { params, isMirrored } = history.state;

  const [activeRecipeId, setActiveRecipeId] = useState<string | null>('contour-woodcut');
  const [maxDimension, setMaxDimension] = useState<number>(STUDIO_WORKING_RES_DEFAULT);
  const [exportDpi, setExportDpi] = useState(300);
  const [includeSvgBg, setIncludeSvgBg] = useState(true);
  const [draftHydrated, setDraftHydrated] = useState(false);

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateParams = useCallback(
    (patch: Partial<EngravingParams>, coalesceKey: string | null = null) => {
      setActiveRecipeId(null);
      history.update((prev) => ({ ...prev, params: { ...prev.params, ...patch } }), coalesceKey);
    },
    [history.update]
  );

  const handleExtraKey = useCallback(
    (key: string) => {
      if (key === 'm') history.update((prev) => ({ ...prev, isMirrored: !prev.isMirrored }), null);
      else if (key === 'f') updateParams({ showFragilityOverlay: !params.showFragilityOverlay });
    },
    [history, params.showFragilityOverlay, updateParams]
  );

  const ws = useStudioWorkspace({
    onUndo: history.undo,
    onRedo: history.redo,
    onExtraKey: handleExtraKey,
  });

  useEffect(() => {
    const saved = loadDraft(DRAFT_KEY, validateDraft);
    if (saved) {
      const savedSnap: EngravingSnapshot = { params: saved.params, isMirrored: saved.isMirrored };
      if (!snapshotsEqual(savedSnap, INITIAL_SNAPSHOT)) history.replace(savedSnap);
      ws.setImageTransforms(saved.imageTransforms);
      setMaxDimension(saved.maxDimension);
      ws.setStudioMode(saved.studioMode);
      ws.setCompareMode(saved.compareMode);
    }
    setDraftHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draftPayload = useMemo<EngravingDraft>(
    () => ({ ...history.state, imageTransforms: ws.imageTransforms, maxDimension, studioMode: ws.studioMode, compareMode: ws.compareMode }),
    [history.state, ws.imageTransforms, maxDimension, ws.studioMode, ws.compareMode]
  );
  useDraftAutoSave(DRAFT_KEY, draftPayload, draftHydrated);

  const [outputRenderVersion, setOutputRenderVersion] = useState(0);
  const previewRestore = useStudioPreviewRestore({
    studioKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    disableRestore: Boolean(initialImageSrc),
    forceWake: draftHydrated && (ws.compareMode !== 'output' || params.showFragilityOverlay),
  });
  const lazyWakeKey = previewRestore.shouldDeferCompute
    ? JSON.stringify({
        state: history.state,
        maxDimension,
        imageTransforms: ws.imageTransforms,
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
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('handoff') !== '1') return;
    let cancelled = false;
    void (async () => {
      const payload = await consumeStudioHandoff('engraving-hatching');
      if (!payload || cancelled || payload.kind !== 'image') return;
      const copy = new Uint8Array(payload.bytes.byteLength);
      copy.set(payload.bytes);
      image.handleFile(new File([copy], `${payload.name || 'handoff'}.png`, { type: 'image/png' }));
      if (typeof payload.physicalWidthIn === 'number' && payload.physicalWidthIn > 0) {
        history.update((prev) => ({ ...prev, params: { ...prev.params, printWidthIn: payload.physicalWidthIn! } }), null);
      }
      ws.notify(`Loaded "${payload.name}" from ${payload.sourceStudio} studio.`);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const {
    result,
    progress: liveProgress,
    isProcessing,
    error: workerError,
    exportSvgAsync,
  } = useEngravingHatchingWorker(sourceCanvasRef, image.imageVersion, params);

  useEffect(() => {
    if (workerError) ws.notify(workerError, 'error');
  }, [workerError, ws.notify]);

  useEffect(() => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result || result.width === 0 || result.height === 0) return;
    if (canvas.width !== result.width) canvas.width = result.width;
    if (canvas.height !== result.height) canvas.height = result.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const imgData = getReusableImageData(canvas, ctx, result.width, result.height);
    renderEngravingPreviewRgba(
      result,
      params.inkHex,
      params.paperHex,
      params.showFragilityOverlay,
      imgData.data
    );
    ctx.putImageData(imgData, 0, 0);
    setOutputRenderVersion((v) => v + 1);
  }, [result, params.inkHex, params.paperHex, params.showFragilityOverlay]);

  const previewCache = useStudioPreviewCache({
    studioKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    outputCanvasRef,
    hasLiveOutput: Boolean(result && result.width > 0),
    isProcessing,
    renderToken: outputRenderVersion,
    skipEncoding: params.showFragilityOverlay,
    restore: previewRestore,
  });
  clearPreviewRef.current = previewCache.clearPreview;

  const handleApplyRecipe = useCallback(
    (recipe: StudioRecipeItem<Partial<EngravingParams>>) => {
      setActiveRecipeId(recipe.id);
      history.update((prev) => ({ ...prev, params: { ...prev.params, ...recipe.payload } }), null);
      ws.notify(`Applied "${recipe.label}" recipe.`, 'info', { label: 'Undo', onAction: history.undo });
    },
    [history, ws.notify]
  );

  const handleDownload1BitPng = useCallback(async () => {
    if (!result) return;
    const { width, height, inkMask } = result;
    const pngBytes = await encode1BitGrayscalePngFromPredicate(
      width,
      height,
      exportDpi,
      (x, y) => inkMask[y * width + (isMirrored ? width - 1 - x : x)] <= 127
    );
    downloadBlob(
      bytesToBlob(pngBytes, 'image/png'),
      `${getFilenameStem(image.sourceFilenameStem)}-${params.pattern}-${exportDpi}dpi${isMirrored ? '-mirrored' : ''}.png`
    );
    ws.notify(`Exported 1-bit ${exportDpi} DPI PNG plate.`);
  }, [result, isMirrored, exportDpi, image.sourceFilenameStem, params.pattern, ws.notify]);

  const handleDownloadSvg = useCallback(async () => {
    if (!result) return;
    try {
      const svg = await exportSvgAsync(result, {
        inkHex: params.inkHex,
        paperHex: params.paperHex,
        includeBackground: includeSvgBg,
        mirrored: isMirrored,
        physicalWidthMm: params.printWidthIn * 25.4,
      });
      downloadBlob(
        new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
        `${getFilenameStem(image.sourceFilenameStem)}-${params.pattern}-${Math.round(params.printWidthIn * 25.4)}mm${isMirrored ? '-mirrored' : ''}.svg`
      );
      ws.notify('Exported lossless physical-mm vector SVG.');
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'Failed to export SVG.', 'error');
    }
  }, [result, exportSvgAsync, params.inkHex, params.paperHex, params.pattern, params.printWidthIn, includeSvgBg, isMirrored, image.sourceFilenameStem, ws.notify]);

  const handleSendToBlockTransfer = useCallback(async () => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result) return;
    try {
      await saveStudioHandoff({
        sourceStudio: 'engraving-hatching',
        targetStudio: 'block-transfer',
        kind: 'image',
        name: `${image.sourceFilenameStem}-${params.pattern}`,
        bytes: await canvasToPngBytes(canvas),
        width: result.width,
        height: result.height,
        physicalWidthIn: params.printWidthIn,
      });
      window.location.href = buildHandoffUrl(getStudioUrl('block-transfer'));
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'Failed to hand off to Block Transfer.', 'error');
    }
  }, [result, image.sourceFilenameStem, params.pattern, params.printWidthIn, ws.notify]);

  const buildOutputPngPayload = useCallback(async () => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result) return null;
    let exportCanvas: HTMLCanvasElement = canvas;
    if (isMirrored) {
      const m = document.createElement('canvas');
      m.width = canvas.width;
      m.height = canvas.height;
      const mCtx = m.getContext('2d');
      if (mCtx) {
        mCtx.translate(canvas.width, 0);
        mCtx.scale(-1, 1);
        mCtx.drawImage(canvas, 0, 0);
        exportCanvas = m;
      }
    }
    const blob = await new Promise<Blob | null>((res) => exportCanvas.toBlob(res, 'image/png'));
    if (!blob) return null;
    return {
      blob,
      fileName: `${getFilenameStem(image.sourceFilenameStem)}-${params.pattern}${isMirrored ? '-mirrored' : ''}.png`,
      description: `Engraving & Hatching Studio · ${params.pattern} · ${params.printWidthIn.toFixed(1)}" wide`,
    };
  }, [result, isMirrored, image.sourceFilenameStem, params.pattern, params.printWidthIn]);

  const preflightMetrics = useMemo<PreflightMetric[]>(() => {
    if (!result) return [];
    const pf = result.preflight;
    return [
      { label: 'Physical Size', value: `${pf.physicalWidthMm} × ${pf.physicalHeightMm} mm` },
      { label: 'Medium Min Ridge', value: `≥ ${pf.minBridgeMm.toFixed(1)} mm (${pf.minBridgePx.toFixed(1)} px)` },
      { label: 'Ink Coverage', value: `${pf.inkCoveragePct.toFixed(1)}% · ${result.strokeCount.toLocaleString()} strokes` },
      {
        label: 'Fragile Ridges',
        value: pf.fragilePixelCount > 0 ? `${pf.fragileSharePct.toFixed(1)}% (~${pf.estimatedMinFeatureMm} mm)` : 'None detected',
        tone: pf.status === 'fragile' ? 'error' : pf.status === 'caution' ? 'warn' : 'default',
      },
    ];
  }, [result]);

  const preflightWarnings = useMemo<PreflightWarning[]>(() => {
    if (!result || result.preflight.status === 'safe') return [];
    const pf = result.preflight;
    return [
      {
        id: 'fragile-ridges',
        severity: pf.status === 'fragile' ? 'error' : 'warn',
        message:
          pf.status === 'fragile'
            ? `${pf.fragileSharePct.toFixed(1)}% of raised ridges fall below ${pf.minBridgeMm} mm for ${CARVING_MEDIUM_PRESETS[pf.medium].label}. Increase line pitch, raise min floor, or widen print.`
            : `Some fine tapered tips (${pf.fragileSharePct.toFixed(1)}%) are narrower than ${pf.minBridgeMm} mm. Toggle Fragility (F) to inspect.`,
      },
    ];
  }, [result]);

  const notesText = useMemo(() => {
    const med = CARVING_MEDIUM_PRESETS[params.medium];
    const extraLine =
      params.pattern === 'stipple'
        ? `Voronoi Relaxation: ${params.voronoiIterations} Lloyd passes`
        : params.pattern === 'guilloche'
          ? `Guilloché: ${params.guillocheStyle} · ${params.guillocheStrands} strands${
              params.guillocheStyle === 'rosette' ? ` · ${params.guillocheLobes} lobes` : ` · ${params.waveFrequency}× cycles`
            } · Phase Relief ${Math.round(params.guillochePhaseMod * 100)}%`
          : `Angle: ${params.angleDeg}° | Cross-Hatch: ${params.enableSecondaryPass ? `On (${Math.round(params.crossHatchThreshold * 100)}%)` : 'Off'}`;
    return [
      `--- ${image.sourceFilenameStem.toUpperCase()} — ENGRAVING & WOODCUT RECIPE ---`,
      `Pattern: ${params.pattern} | Pitch: ${params.lineSpacing} px | Widths: ${Math.round(params.minWidthRatio * 100)}–${Math.round(params.maxWidthRatio * 100)}%`,
      extraLine,
      `Tone: Contrast ${params.contrast.toFixed(2)}× | Gamma ${params.gamma.toFixed(2)} | ${params.invertTone ? 'White-Line' : 'Black-Line'}`,
      `Physical Width: ${params.printWidthIn.toFixed(1)} in (${Math.round(params.printWidthIn * 25.4)} mm) | ${isMirrored ? 'Mirrored' : 'Normal'}`,
      `Medium: ${med.label} (≥ ${med.minBridgeMm} mm) | Ink ${params.inkHex} on ${params.paperHex}`,
    ].join('\n');
  }, [image.sourceFilenameStem, params, isMirrored]);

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

  return (
    <StudioShell
      studioTitle="Engraving & Hatching Studio"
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
          title="Engraving & Hatching Studio"
          shortTitle="Engraving"
          isProcessing={isProcessing}
          processingLabel="Engraving…"
          studioMode={ws.studioMode}
          onStudioModeChange={ws.setStudioMode}
          recipesSlot={
            ws.studioMode === 'pro' ? (
              <StudioRecipeDropdown
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={handleApplyRecipe}
                title="Carving Recipes"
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
            setActiveRecipeId('contour-woodcut');
            ws.notify('Reset engraving parameters to defaults.');
          }}
          onOpenShortcuts={() => ws.setIsShortcutsOpen(true)}
          onFullscreenChange={ws.setIsFullscreen}
          onOpenExport={() => ws.setIsExportOpen(true)}
        />
      }
      toolRailDesktop={
        <StudioToolRail orientation="vertical" activeTool={ws.activeRailTool} onSelectTool={ws.setActiveRailTool} className="hidden @2xl/studio:flex" />
      }
      toolRailMobile={
        <StudioToolRail orientation="horizontal" activeTool={ws.activeRailTool} onSelectTool={ws.setActiveRailTool} className="flex @2xl/studio:hidden" />
      }
      stage={
        <StudioCanvasStage
          ariaLabel="Engraving canvas stage"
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
          progressivePreview={liveProgress}
          loadingLabel="Engraving strokes…"
          outputAriaLabel={`Engraving output — ${params.pattern}`}
          splitRightLabel={params.pattern.toUpperCase()}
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
              ariaLabel="Engraving preview overlay"
              value={params.showFragilityOverlay ? 'fragility' : 'output'}
              options={[
                { value: 'output', label: 'Engraving Proof', shortLabel: 'Proof' },
                {
                  value: 'fragility',
                  label: 'Thin-Ridge Fragility',
                  shortLabel: 'Fragility',
                  description: 'Highlight fragile carving bridges in red',
                },
              ]}
              onChange={(next) => updateParams({ showFragilityOverlay: next === 'fragility' })}
            />
          }
          statusSlot={
            result && (
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                {params.pattern.toUpperCase()} · {result.preflight.physicalWidthMm}×{result.preflight.physicalHeightMm}mm · {result.strokeCount.toLocaleString()} strokes
              </div>
            )
          }
        />
      }
      inspector={
        <StudioInspector
          isCompact={ws.isCompact}
          ariaLabel="Engraving and hatching controls"
          mobileSummaryTitle={ws.studioMode === 'simple' ? 'Controls' : 'Inspector'}
          mobileSummaryMeta={result ? `${result.preflight.physicalWidthMm}mm · ${params.pattern}` : undefined}
          studioMode={ws.studioMode}
          activeRailTool={ws.activeRailTool}
          defaultTab="pattern"
          simpleContent={
            <>
              <div className="space-y-2">
                <span className="text-xs font-medium block">Artwork</span>
                {artworkSourcePanel}
              </div>
              <StudioRecipePicker recipes={RECIPES} activeRecipeId={activeRecipeId} onSelect={handleApplyRecipe} label="Carving Recipes" />
              <SliderField label="Line / Cell Pitch" value={params.lineSpacing} min={3} max={28} step={1} showNumberInput numberSuffix="px" onChange={(v) => updateParams({ lineSpacing: v }, 'lineSpacing')} />
              <SliderField label="Physical Print Width" value={params.printWidthIn} min={2} max={24} step={0.5} valueDisplay={`${params.printWidthIn.toFixed(1)} in (${Math.round(params.printWidthIn * 25.4)} mm)`} onChange={(v) => updateParams({ printWidthIn: v }, 'printWidthIn')} />
              {result && <StudioPreflightCard metrics={preflightMetrics.slice(0, 2)} warnings={preflightWarnings} />}
              <button type="button" onClick={() => ws.setIsExportOpen(true)} className="w-full min-h-[38px] rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer">
                Export 1-Bit PNG / Vector SVG &rarr;
              </button>
            </>
          }
          tabs={[
            {
              id: 'image',
              label: 'Image',
              content: (
                <Accordion.Root type="multiple" defaultValue={['source']}>
                  <StudioSection value="source" title="Image" badge={ws.imageTransformsSummary ?? image.selectedPresetLabel}>
                    {artworkSourcePanel}
                    <SliderField label="Working Resolution" value={maxDimension} min={STUDIO_WORKING_RES_MIN} max={STUDIO_WORKING_RES_MAX} step={50} showNumberInput numberSuffix="px" hint={`Working ${image.workingSize.width}×${image.workingSize.height} (native ${image.nativeSize.width}×${image.nativeSize.height}).`} onChange={setMaxDimension} />
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'pattern',
              label: 'Pattern',
              content: (
                <Accordion.Root type="multiple" defaultValue={['pattern']}>
                  <StudioSection value="pattern" title="Pattern & Gouge Geometry" badge={params.pattern}>
                <ToggleGroup.Root type="single" value={params.pattern} onValueChange={(v) => { if (v) updateParams({ pattern: v as EngravingPattern }); }} aria-label="Engraving pattern" className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full">
                  {PATTERNS.map((opt) => <ToggleGroup.Item key={opt.id} value={opt.id} className={STUDIO_SEG_ITEM_CLS}>{opt.label}</ToggleGroup.Item>)}
                </ToggleGroup.Root>
                <SliderField label="Line / Cell Pitch" value={params.lineSpacing} min={3} max={28} step={1} showNumberInput numberSuffix="px" onChange={(v) => updateParams({ lineSpacing: v }, 'lineSpacing')} />
                <SliderField label="Max Stroke Weight" value={Math.round(params.maxWidthRatio * 100)} min={25} max={100} step={5} valueDisplay={`${Math.round(params.maxWidthRatio * 100)}%`} onChange={(v) => updateParams({ maxWidthRatio: v / 100 }, 'maxWidthRatio')} />
                <SliderField label="Min Stroke Floor" value={Math.round(params.minWidthRatio * 100)} min={0} max={35} step={5} valueDisplay={`${Math.round(params.minWidthRatio * 100)}%`} onChange={(v) => updateParams({ minWidthRatio: v / 100 }, 'minWidthRatio')} />
                {(params.pattern === 'parallel' || params.pattern === 'crosshatch' || params.pattern === 'flow-hatch' || (params.pattern === 'guilloche' && params.guillocheStyle === 'ribbon')) && (
                  <SliderField label={params.pattern === 'flow-hatch' ? 'Base Grain Angle' : 'Line Angle'} value={params.angleDeg} min={0} max={180} step={5} valueDisplay={`${params.angleDeg}°`} onChange={(v) => updateParams({ angleDeg: v }, 'angleDeg')} />
                )}
                {params.pattern === 'flow-hatch' && (
                  <SliderField label="Contour Smoothness" helpSlot={<StudioHelpTip label="Structure-Tensor Smoothing" body="Higher smoothness produces sweeping woodcut curves; lower values hug fine edges tightly." />} value={params.flowSmoothRadius} min={1} max={6} step={1} valueDisplay={`${params.flowSmoothRadius} px`} onChange={(v) => updateParams({ flowSmoothRadius: v }, 'flowSmoothRadius')} />
                )}
                {(params.pattern === 'parallel' || params.pattern === 'crosshatch') && (
                  <>
                    <SliderField label="Wave Modulation" value={params.waveAmplitude} min={0} max={14} step={0.5} valueDisplay={`${params.waveAmplitude} px`} onChange={(v) => updateParams({ waveAmplitude: v }, 'waveAmplitude')} />
                    {params.waveAmplitude > 0 && <SliderField label="Wave Cycles" value={params.waveFrequency} min={1} max={10} step={0.5} valueDisplay={`${params.waveFrequency}×`} onChange={(v) => updateParams({ waveFrequency: v }, 'waveFrequency')} />}
                  </>
                )}
                {params.pattern === 'guilloche' && (
                  <>
                    <ToggleGroup.Root
                      type="single"
                      value={params.guillocheStyle}
                      onValueChange={(v) => { if (v) updateParams({ guillocheStyle: v as GuillocheStyle }); }}
                      aria-label="Guilloché style"
                      className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
                    >
                      <ToggleGroup.Item value="ribbon" className={STUDIO_SEG_ITEM_CLS}>Banknote Ribbon</ToggleGroup.Item>
                      <ToggleGroup.Item value="rosette" className={STUDIO_SEG_ITEM_CLS}>Rose-Engine Rosette</ToggleGroup.Item>
                    </ToggleGroup.Root>
                    <SliderField
                      label="Braided Strands"
                      helpSlot={<StudioHelpTip label="Interlaced Guilloché Strands" body="Number of phase-shifted harmonic waves woven together per band to form the security mesh." />}
                      value={params.guillocheStrands}
                      min={2}
                      max={5}
                      step={1}
                      valueDisplay={`${params.guillocheStrands} strands`}
                      onChange={(v) => updateParams({ guillocheStrands: v }, 'guillocheStrands')}
                    />
                    <SliderField
                      label="Wave Amplitude"
                      value={params.waveAmplitude > 0 ? params.waveAmplitude : Math.round(params.lineSpacing * 0.78)}
                      min={2}
                      max={18}
                      step={0.5}
                      valueDisplay={`${(params.waveAmplitude > 0 ? params.waveAmplitude : Math.round(params.lineSpacing * 0.78)).toFixed(1)} px`}
                      onChange={(v) => updateParams({ waveAmplitude: v }, 'waveAmplitude')}
                    />
                    {params.guillocheStyle === 'ribbon' ? (
                      <SliderField
                        label="Wave Cycles"
                        value={params.waveFrequency}
                        min={1}
                        max={10}
                        step={0.5}
                        valueDisplay={`${params.waveFrequency}×`}
                        onChange={(v) => updateParams({ waveFrequency: v }, 'waveFrequency')}
                      />
                    ) : (
                      <>
                        <SliderField
                          label="Rosette Lobes"
                          value={params.guillocheLobes}
                          min={4}
                          max={24}
                          step={1}
                          valueDisplay={`${params.guillocheLobes} lobes`}
                          onChange={(v) => updateParams({ guillocheLobes: v }, 'guillocheLobes')}
                        />
                        <SliderField label="Focal Center X" value={Math.round(params.focusX * 100)} min={0} max={100} step={2} valueDisplay={`${Math.round(params.focusX * 100)}%`} onChange={(v) => updateParams({ focusX: v / 100 }, 'focusX')} />
                        <SliderField label="Focal Center Y" value={Math.round(params.focusY * 100)} min={0} max={100} step={2} valueDisplay={`${Math.round(params.focusY * 100)}%`} onChange={(v) => updateParams({ focusY: v / 100 }, 'focusY')} />
                      </>
                    )}
                    <SliderField
                      label="Tonal Phase Relief"
                      helpSlot={<StudioHelpTip label="Tonal Phase Deflection" body="Subtly bends the guilloché wave phase with image darkness so portraits and contours sculpt through the weave." />}
                      value={Math.round(params.guillochePhaseMod * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.guillochePhaseMod * 100)}%`}
                      onChange={(v) => updateParams({ guillochePhaseMod: v / 100 }, 'guillochePhaseMod')}
                    />
                  </>
                )}
                {params.pattern === 'stipple' && (
                  <SliderField
                    label="Voronoi Relaxation"
                    helpSlot={<StudioHelpTip label="Weighted Voronoi (Lloyd) Passes" body="Iteratively moves each stipple to the darkness-weighted centroid of its exact 2D Voronoi cell for even, organic intaglio grain without grid artifacts." />}
                    value={params.voronoiIterations}
                    min={1}
                    max={15}
                    step={1}
                    valueDisplay={`${params.voronoiIterations} passes`}
                    onChange={(v) => updateParams({ voronoiIterations: v }, 'voronoiIterations')}
                  />
                )}
                {(params.pattern === 'flow-hatch' || params.pattern === 'crosshatch' || (params.pattern === 'guilloche' && params.guillocheStyle === 'ribbon')) && (
                  <>
                    <label className="flex items-center justify-between text-xs cursor-pointer">
                      <span>{params.pattern === 'guilloche' ? 'Shadow Cross-Weave Pass' : 'Shadow Cross-Hatch Pass'}</span>
                      <input type="checkbox" checked={params.enableSecondaryPass} onChange={(e) => updateParams({ enableSecondaryPass: e.target.checked })} className="accent-paper-accent cursor-pointer" />
                    </label>
                    {params.enableSecondaryPass && (
                      <SliderField label="Cross-Hatch Threshold" value={Math.round(params.crossHatchThreshold * 100)} min={25} max={90} step={5} valueDisplay={`${Math.round(params.crossHatchThreshold * 100)}%`} onChange={(v) => updateParams({ crossHatchThreshold: v / 100 }, 'crossThresh')} />
                    )}
                  </>
                )}
                {params.pattern === 'concentric' && (
                  <>
                    <label className="flex items-center justify-between text-xs cursor-pointer">
                      <span>Continuous Archimedean Spiral</span>
                      <input type="checkbox" checked={params.spiralMode} onChange={(e) => updateParams({ spiralMode: e.target.checked })} className="accent-paper-accent cursor-pointer" />
                    </label>
                    <SliderField label="Focal Center X" value={Math.round(params.focusX * 100)} min={0} max={100} step={2} valueDisplay={`${Math.round(params.focusX * 100)}%`} onChange={(v) => updateParams({ focusX: v / 100 }, 'focusX')} />
                    <SliderField label="Focal Center Y" value={Math.round(params.focusY * 100)} min={0} max={100} step={2} valueDisplay={`${Math.round(params.focusY * 100)}%`} onChange={(v) => updateParams({ focusY: v / 100 }, 'focusY')} />
                  </>
                )}
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'tone',
              label: 'Tone',
              content: (
                <Accordion.Root type="multiple" defaultValue={['tone']}>
                  <StudioSection value="tone" title="Tone & Ink Preview">
                <SliderField label="Contrast" value={params.contrast} min={0.5} max={2.2} step={0.05} valueDisplay={`${params.contrast.toFixed(2)}×`} onChange={(v) => updateParams({ contrast: v }, 'contrast')} />
                <SliderField label="Tone Gamma" value={params.gamma} min={0.4} max={2.4} step={0.05} valueDisplay={params.gamma.toFixed(2)} onChange={(v) => updateParams({ gamma: v }, 'gamma')} />
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Invert (White-Line Woodcut)</span>
                  <input type="checkbox" checked={params.invertTone} onChange={(e) => updateParams({ invertTone: e.target.checked })} className="accent-paper-accent cursor-pointer" />
                </label>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-[11px] cursor-pointer">
                    <span>Ink</span>
                    <input type="color" value={params.inkHex} onChange={(e) => updateParams({ inkHex: e.target.value }, 'inkHex')} className="w-6 h-5 cursor-pointer bg-transparent border-0" />
                  </label>
                  <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-[11px] cursor-pointer">
                    <span>Paper</span>
                    <input type="color" value={params.paperHex} onChange={(e) => updateParams({ paperHex: e.target.value }, 'paperHex')} className="w-6 h-5 cursor-pointer bg-transparent border-0" />
                  </label>
                </div>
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
                <Accordion.Root type="multiple" defaultValue={['preflight']}>
                  <StudioSection value="preflight" title="Carving Preflight (mm)" badge={result?.preflight.status.toUpperCase()}>
                <SliderField label="Physical Print Width" value={params.printWidthIn} min={2} max={24} step={0.5} valueDisplay={`${params.printWidthIn.toFixed(1)} in (${Math.round(params.printWidthIn * 25.4)} mm)`} onChange={(v) => updateParams({ printWidthIn: v }, 'printWidthIn')} />
                <label className="block space-y-1 text-xs">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <span>Carving Medium Tolerance</span>
                    <StudioHelpTip label="Euclidean Thin-Ridge Check" body="Runs a morphological opening at your medium's minimum wall thickness in millimeters to highlight ridges that may snap under press pressure." />
                  </span>
                  <select value={params.medium} onChange={(e) => updateParams({ medium: e.target.value as CarvingMediumId })} className={STUDIO_SELECT_CLS}>
                    {CARVING_MEDIUM_OPTIONS.map((m) => <option key={m.id} value={m.id}>{m.label} (≥ {m.minBridgeMm} mm)</option>)}
                  </select>
                </label>
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Highlight Fragile Ridges (Red)</span>
                  <input type="checkbox" checked={params.showFragilityOverlay} onChange={(e) => updateParams({ showFragilityOverlay: e.target.checked })} className="accent-rose-600 cursor-pointer" />
                </label>
                <StudioPreflightCard metrics={preflightMetrics} warnings={preflightWarnings} />
                <button type="button" disabled={!result} onClick={() => void handleSendToBlockTransfer()} className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer">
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
          <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" onChange={image.handleFileUpload} aria-label="Upload source image" className="hidden" />
          <StudioCoachMarks storageKey={COACH_KEY} steps={COACH_STEPS} isCompact={ws.isCompact} />
          {ws.isExportOpen && (
          <StudioExportDialog
            open={ws.isExportOpen}
            onOpenChange={ws.setIsExportOpen}
            title="Export & Print Notes"
            description="1-bit press-ready PNG, physical-mm vector SVG, Google Photos, or reusable recipe JSON."
            tabs={[
              {
                id: 'plate',
                label: 'Plate & Vector',
                content: (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="text-paper-muted dark:text-carbon-muted font-medium">PNG DPI</span>
                        <select value={exportDpi} onChange={(e) => setExportDpi(Number(e.target.value))} className={STUDIO_SELECT_CLS}>
                          <option value={150}>150 DPI</option>
                          <option value={300}>300 DPI (Standard)</option>
                          <option value={600}>600 DPI (Fine Film)</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-2 pt-5 cursor-pointer">
                        <input type="checkbox" checked={includeSvgBg} onChange={(e) => setIncludeSvgBg(e.target.checked)} className="accent-paper-accent cursor-pointer" />
                        <span>Include SVG paper rect</span>
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button type="button" disabled={!result} onClick={() => void handleDownload1BitPng()} className="min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer">
                        <IconExport className="w-4 h-4" /> <span>1-Bit PNG ({exportDpi} DPI)</span>
                      </button>
                      <button type="button" disabled={!result} onClick={() => void handleDownloadSvg()} className="min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-paper-border dark:border-carbon-border font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer">
                        <IconExport className="w-4 h-4" /> <span>Vector SVG (mm)</span>
                      </button>
                    </div>
                    <GooglePhotosExportButton
                      disabled={!result || isProcessing}
                      label="Save Engraving to Google Photos"
                      getExportPayload={buildOutputPngPayload}
                      onSuccess={(res) => ws.notify(`Saved ${res.fileName} to Google Photos (${res.albumTitle}).`)}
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
                      defaultWidthIn={params.printWidthIn}
                      defaultMirrored={isMirrored || true}
                      defaultRenderMode="full-tone"
                      resolveSource={() => {
                        const canvas = outputCanvasRef.current;
                        if (!canvas || !result) return null;
                        const ctx = canvas.getContext('2d', { willReadFrequently: true });
                        if (!ctx) return null;
                        return {
                          title: `${image.sourceFilenameStem}-${params.pattern}`,
                          width: canvas.width,
                          height: canvas.height,
                          rgba: new Uint8ClampedArray(ctx.getImageData(0, 0, canvas.width, canvas.height).data),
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
                label: 'Recipe & Notes',
                content: (
                  <StudioRecipeNotesTab
                    studioId="engraving-hatching"
                    fileStem={getFilenameStem(image.sourceFilenameStem)}
                    snapshot={history.state}
                    notesText={notesText}
                    validate={validateSnapshot}
                    onImport={(imported) => { history.update(() => imported, null); setActiveRecipeId(null); }}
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
