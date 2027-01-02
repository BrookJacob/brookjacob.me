/**
 * BlockTransferStudio Component
 *
 * Built on shared StudioShell, useStudioWorkspace, StudioArtworkSourcePanel,
 * StudioCanvasStage, StudioInspector, StudioExportDialog, and decodeProjectZipBundle.
 */
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ChangeEvent, type FC } from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  DEFAULT_BLOCK_TRANSFER_CONFIG,
  TRANSFER_SHEET_LIST,
  TRANSFER_SHEETS,
  buildRegistrationJigSvg,
  buildTiledTransferPdfBlobCompressed,
  buildTransferRgba,
  computePassCoverage,
  computePosterTileLayout,
  pickInitialPassIndex,
  type BlockTransferConfig,
  type RegistrationJigMode,
  type SheetOrientation,
  type TransferRenderMode,
  type TransferSheetId,
} from '../lib/blockTransfer';
import { drawRgbaToCanvas, rgbaToPngBlob } from '../lib/imageLoader';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  validateImageTransforms,
  type ImageTransforms,
} from '../lib/imageTransforms';
import { encode1BitGrayscalePngFromRgbaRect } from '../lib/pngExport';
import { decodeProjectZipBundle, type LinocutProjectManifest } from '../lib/projectExport';
import { consumeStudioHandoff } from '../lib/studioHandoff';
import { buildZipArchive, type ZipEntry } from '../lib/zipExport';
import { useHiddenTabTrim } from '../hooks/useHiddenTabTrim';
import {
  GooglePhotosExportButton,
  IconExport,
  IconUpload,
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
  type StudioRecipeItem,
  type StudioShortcutItem,
} from './studios/shared';

const ImageEditorDialog = lazy(() =>
  import('./studios/shared/ImageEditorDialog').then((m) => ({ default: m.ImageEditorDialog }))
);

type TransferConfigState = Omit<BlockTransferConfig, 'srcWidth' | 'srcHeight'>;
type TransferViewMode = 'tiled-map' | 'transfer-only';

interface BlockTransferSnapshot {
  config: TransferConfigState;
  unit: 'in' | 'mm';
}

interface BlockTransferDraft extends BlockTransferSnapshot {
  imageTransforms: ImageTransforms;
  maxDimension: number;
  studioMode: BoilerplateStudioMode;
  viewMode: TransferViewMode;
  compareMode: BoilerplateCompareMode;
}

interface LoadedBundleOverlay {
  name: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  labels?: Uint8Array;
  manifest: LinocutProjectManifest;
}

const DRAFT_KEY = 'block-transfer-studio:draft:v1';
const PHOTO_DRAFT_KEY = 'block-transfer';
const COACH_KEY = 'block-transfer-studio:coach-dismissed:v1';

const INITIAL_SNAPSHOT: BlockTransferSnapshot = {
  config: DEFAULT_BLOCK_TRANSFER_CONFIG,
  unit: 'in',
};

const COACH_STEPS: ReadonlyArray<CoachMarkStep> = [
  {
    title: 'Load artwork or a Quantization ZIP',
    body: 'Pick a sample study, upload an image, import from Google Photos, paste from clipboard (Ctrl+V), or load a linocut-project-v1 ZIP bundle.',
  },
  {
    title: 'Set block size & registration jig',
    body: 'Choose your physical block width, printer paper (Letter/A4/Tabloid/13×19"), carving outline mode, and Japanese kento or Ternes-Burton jig.',
  },
  {
    title: 'Export exact-scale transfer PDF',
    body: 'Download a multi-page 100% scale PDF with a 100 mm printer ruler, tiled 1-bit PNGs, standalone Jig SVG, or save directly to Google Photos.',
  },
];

const RECIPES: ReadonlyArray<StudioRecipeItem<Partial<TransferConfigState>>> = [
  {
    id: 'letter-kento-outline',
    label: '10" Block · Letter + Kento',
    badge: 'Toner Saver',
    description: 'Mirrored carving outlines with carve-away hatching and Japanese kento notches.',
    payload: { artworkWidthMm: 254, sheetId: 'letter', orientation: 'auto', mirrorHorizontal: true, renderMode: 'carving-outlines', hatchCarvedAreas: true, jigMode: 'kento', overlapMm: 12 },
  },
  {
    id: 'large-poster-ternes',
    label: '16" Poster · Letter Tiled',
    badge: 'Multi-Sheet',
    description: 'Tiled across Letter sheets with 15 mm tape overlap and Ternes-Burton pin bar.',
    payload: { artworkWidthMm: 406.4, sheetId: 'letter', orientation: 'auto', mirrorHorizontal: true, renderMode: 'carving-outlines', hatchCarvedAreas: true, jigMode: 'ternes-burton', overlapMm: 15 },
  },
  {
    id: 'ghost-carbon-trace',
    label: 'Carbon / Saral Ghost Trace',
    badge: 'Hand Trace',
    description: 'Pale ghost underlay + crisp edges for hand-tracing onto wood or linoleum.',
    payload: { artworkWidthMm: 203.2, sheetId: 'letter', orientation: 'auto', mirrorHorizontal: true, renderMode: 'ghost-trace', jigMode: 'corner-crosshairs', overlapMm: 10 },
  },
  {
    id: 'tabloid-full-toner',
    label: 'Tabloid Acetone Transfer',
    badge: '11×17"',
    description: 'Mirrored full-tone transfer sized for Tabloid laser/toner prints.',
    payload: { artworkWidthMm: 254, sheetId: 'tabloid', orientation: 'auto', mirrorHorizontal: true, renderMode: 'full-tone', jigMode: 'ternes-burton', overlapMm: 12 },
  },
];

const SHORTCUTS: ReadonlyArray<StudioShortcutItem> = [
  { keys: 'Ctrl / Cmd + Z', action: 'Undo last change' },
  { keys: 'Ctrl / Cmd + Y', action: 'Redo change (also Shift+Ctrl+Z)' },
  { keys: 'Ctrl / Cmd + V', action: 'Paste image from clipboard' },
  { keys: 'V / Z', action: 'Switch Pan / Zoom tool' },
  { keys: 'M', action: 'Toggle Horizontal Mirror' },
  { keys: '+ / − / 0', action: 'Zoom in, zoom out, fit to screen' },
  { keys: '?', action: 'Toggle keyboard shortcuts' },
  { keys: 'Esc', action: 'Exit full screen' },
];

function snapshotsEqual(a: BlockTransferSnapshot, b: BlockTransferSnapshot): boolean {
  return a === b || (a.unit === b.unit && JSON.stringify(a.config) === JSON.stringify(b.config));
}

function validateSnapshot(raw: unknown): BlockTransferSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawCfg = obj.config && typeof obj.config === 'object' ? (obj.config as Record<string, unknown>) : obj;
  const merged: TransferConfigState = { ...DEFAULT_BLOCK_TRANSFER_CONFIG, ...(rawCfg as Partial<TransferConfigState>) };
  if (!(merged.sheetId in TRANSFER_SHEETS)) merged.sheetId = 'letter';
  return { config: merged, unit: obj.unit === 'mm' ? 'mm' : 'in' };
}

function validateDraft(raw: unknown): BlockTransferDraft | null {
  const snap = validateSnapshot(raw);
  if (!snap) return null;
  const obj = raw as Record<string, unknown>;
  return {
    ...snap,
    imageTransforms: validateImageTransforms(obj.imageTransforms),
    maxDimension: clampWorkingResolution(obj.maxDimension, STUDIO_WORKING_RES_DEFAULT),
    studioMode: obj.studioMode === 'simple' || obj.studioMode === 'pro' ? obj.studioMode : 'pro',
    viewMode: obj.viewMode === 'transfer-only' ? 'transfer-only' : 'tiled-map',
    compareMode: obj.compareMode === 'output' || obj.compareMode === 'source' || obj.compareMode === 'split' ? obj.compareMode : 'output',
  };
}

export const BlockTransferStudio: FC<{ initialImageSrc?: string }> = ({ initialImageSrc }) => {
  const history = useSnapshotHistory<BlockTransferSnapshot>(INITIAL_SNAPSHOT, { isEqual: snapshotsEqual });
  const { config, unit } = history.state;

  const [activeRecipeId, setActiveRecipeId] = useState<string | null>('letter-kento-outline');
  const [viewMode, setViewMode] = useState<TransferViewMode>('tiled-map');
  const [maxDimension, setMaxDimension] = useState<number>(STUDIO_WORKING_RES_DEFAULT);
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [bundle, setBundle] = useState<LoadedBundleOverlay | null>(null);
  const [activePassIndex, setActivePassIndex] = useState<number>(0);
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [handoffPending, setHandoffPending] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('handoff') === '1'
  );
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number }>({ width: 800, height: 600 });

  const maxDimensionRef = useRef<number>(maxDimension);
  maxDimensionRef.current = maxDimension;
  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  const updateConfig = useCallback(
    (patch: Partial<TransferConfigState>, coalesceKey: string | null = null) => {
      setActiveRecipeId(null);
      history.update((prev) => ({ ...prev, config: { ...prev.config, ...patch } }), coalesceKey);
    },
    [history.update]
  );

  const handleExtraKey = useCallback(
    (key: string) => {
      if (key === 'm') updateConfig({ mirrorHorizontal: !config.mirrorHorizontal });
    },
    [config.mirrorHorizontal, updateConfig]
  );

  const ws = useStudioWorkspace({
    onUndo: history.undo,
    onRedo: history.redo,
    onExtraKey: handleExtraKey,
  });

  useEffect(() => {
    const saved = loadDraft(DRAFT_KEY, validateDraft);
    if (saved) {
      const savedSnap: BlockTransferSnapshot = { config: saved.config, unit: saved.unit };
      if (!snapshotsEqual(savedSnap, INITIAL_SNAPSHOT)) history.replace(savedSnap);
      ws.setImageTransforms(saved.imageTransforms);
      maxDimensionRef.current = saved.maxDimension;
      setMaxDimension(saved.maxDimension);
      ws.setStudioMode(saved.studioMode);
      setViewMode(saved.viewMode);
      ws.setCompareMode(saved.compareMode);
    }
    setDraftHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draftPayload = useMemo<BlockTransferDraft>(
    () => ({ ...history.state, imageTransforms: ws.imageTransforms, maxDimension, studioMode: ws.studioMode, viewMode, compareMode: ws.compareMode }),
    [history.state, ws.imageTransforms, maxDimension, ws.studioMode, viewMode, ws.compareMode]
  );
  useDraftAutoSave(DRAFT_KEY, draftPayload, draftHydrated);

  const [outputRenderVersion, setOutputRenderVersion] = useState(0);
  const previewRestore = useStudioPreviewRestore({
    studioKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    disableRestore: Boolean(initialImageSrc) || handoffPending,
    forceWake: draftHydrated && ws.compareMode !== 'output',
  });
  const lazyWakeKey = previewRestore.shouldDeferCompute
    ? JSON.stringify({
        state: history.state,
        maxDimension,
        imageTransforms: ws.imageTransforms,
        viewMode,
        compareMode: ws.compareMode,
        isExportOpen: ws.isExportOpen,
        isImageEditorOpen: ws.isImageEditorOpen,
        selectedTileId,
        activePassIndex,
        hasBundle: Boolean(bundle),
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
    setBundle(null);
    setSelectedTileId(null);
    clearPreviewRef.current();
  }, [ws.setImageTransforms]);

  const image = useStudioImageSource({
    initialImageSrc,
    draftStorageKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    deferInitialLoad: handoffPending || !draftHydrated || previewRestore.shouldDeferCompute,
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

  const loadProjectZipBytes = useCallback(
    async (
      bytes: Uint8Array,
      fallbackName = 'linocut-project',
      options?: {
        fromHandoff?: boolean;
        physicalWidthIn?: number;
      }
    ) => {
      const decoded = await decodeProjectZipBundle(bytes, {
        maxDimension: maxDimensionRef.current,
        requireReference: true,
      });
      const bundleName = decoded.manifest.name || fallbackName;
      ws.setImageTransforms(DEFAULT_IMAGE_TRANSFORMS);
      clearPreviewRef.current();

      if (decoded.referencePngBytes && decoded.referencePngBytes.byteLength > 0) {
        const refCopy = new Uint8Array(decoded.referencePngBytes.byteLength);
        refCopy.set(decoded.referencePngBytes);
        image.handleFile(
          new File([refCopy], `${getFilenameStem(bundleName)}.png`, { type: 'image/png' }),
          { notifySourceReplaced: false }
        );
      } else if (decoded.referenceRgba) {
        const refBlob = await rgbaToPngBlob(decoded.referenceRgba, decoded.width, decoded.height);
        image.handleFile(
          new File([refBlob], `${getFilenameStem(bundleName)}.png`, { type: 'image/png' }),
          { notifySourceReplaced: false }
        );
      }

      if (sourceCanvasRef.current && decoded.referenceRgba) {
        drawRgbaToCanvas(
          sourceCanvasRef.current,
          decoded.referenceRgba,
          decoded.width,
          decoded.height
        );
      }

      const initialPass = pickInitialPassIndex(decoded.labels, decoded.manifest.passes.length);
      setBundle({
        name: bundleName,
        width: decoded.width,
        height: decoded.height,
        rgba: decoded.referenceRgba!,
        labels: decoded.labels,
        manifest: decoded.manifest,
      });
      setActivePassIndex(initialPass);
      setSelectedTileId(null);

      if (options?.fromHandoff) {
        history.update(
          (prev) => ({
            ...prev,
            config: {
              ...prev.config,
              renderMode:
                prev.config.renderMode === 'full-tone'
                  ? 'carving-outlines'
                  : prev.config.renderMode,
              mirrorHorizontal: decoded.manifest.isMirrored,
              artworkWidthMm:
                typeof options.physicalWidthIn === 'number' && options.physicalWidthIn > 0
                  ? Math.round(options.physicalWidthIn * 25.4)
                  : prev.config.artworkWidthMm,
            },
          }),
          null
        );
        ws.notify(
          `Loaded "${bundleName}" (${decoded.manifest.passes.length} light-to-dark passes${decoded.manifest.isMirrored ? ', mirrored' : ''}).`
        );
      } else {
        ws.notify(
          `Loaded project bundle "${bundleName}" (${decoded.manifest.passes.length} passes).`
        );
      }
    },
    [history.update, image.handleFile, ws.notify, ws.setImageTransforms]
  );

  useEffect(() => {
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('handoff') !== '1') {
      setHandoffPending(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const payload = await consumeStudioHandoff('block-transfer');
        const url = new URL(window.location.href);
        if (url.searchParams.has('handoff')) {
          url.searchParams.delete('handoff');
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
        }
        if (!payload || cancelled) return;
        if (payload.kind === 'linocut-project-zip') {
          await loadProjectZipBytes(payload.bytes, payload.name, {
            fromHandoff: true,
            physicalWidthIn: payload.physicalWidthIn,
          });
        } else {
          const copy = new Uint8Array(payload.bytes.byteLength);
          copy.set(payload.bytes);
          image.handleFile(new File([copy], `${payload.name || 'transferred-plate'}.png`, { type: 'image/png' }));
          history.update(
            (prev) => ({
              ...prev,
              config: {
                ...prev.config,
                renderMode:
                  payload.sourceStudio === 'engraving-hatching' ||
                  payload.sourceStudio === 'rgb-dot-matrix' ||
                  payload.sourceStudio === 'aquatint-mezzotint' ||
                  payload.sourceStudio === 'pastel-chalk'
                    ? 'full-tone'
                    : prev.config.renderMode,
                artworkWidthMm:
                  typeof payload.physicalWidthIn === 'number' && payload.physicalWidthIn > 0
                    ? Math.round(payload.physicalWidthIn * 25.4)
                    : prev.config.artworkWidthMm,
              },
            }),
            null
          );
          ws.notify(`Loaded "${payload.name}" from ${payload.sourceStudio} studio.`);
        }
      } catch (err) {
        ws.notify(err instanceof Error ? err.message : 'Could not load studio handoff.', 'error');
      } finally {
        if (!cancelled) setHandoffPending(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeArtwork = useMemo<{
    name: string;
    width: number;
    height: number;
    rgba: Uint8ClampedArray;
    labels?: Uint8Array;
    manifest?: LinocutProjectManifest;
  } | null>(() => {
    if (bundle) return bundle;
    if (image.imageVersion <= 0) return null;
    const canvas = sourceCanvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return null;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    return {
      name: image.selectedPresetLabel,
      width: canvas.width,
      height: canvas.height,
      rgba: new Uint8ClampedArray(ctx.getImageData(0, 0, canvas.width, canvas.height).data),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle, image.imageVersion, image.selectedPresetLabel]);

  const fullConfig: BlockTransferConfig = useMemo(
    () => ({ ...config, srcWidth: activeArtwork?.width ?? 800, srcHeight: activeArtwork?.height ?? 600 }),
    [config, activeArtwork?.width, activeArtwork?.height]
  );

  const layout = useMemo(() => computePosterTileLayout(fullConfig), [fullConfig]);

  const deferredEdgeThreshold = useDeferredValue(config.edgeThreshold);

  const transferRgba = useMemo(() => {
    if (!activeArtwork) return null;
    return buildTransferRgba({
      sourceRgba: activeArtwork.rgba,
      width: activeArtwork.width,
      height: activeArtwork.height,
      mode: config.renderMode,
      mirrorHorizontal: config.mirrorHorizontal,
      edgeThreshold: deferredEdgeThreshold,
      hatchCarvedAreas: config.hatchCarvedAreas,
      labels: activeArtwork.labels,
      activePassIndex,
    });
  }, [activeArtwork, config.renderMode, config.mirrorHorizontal, deferredEdgeThreshold, config.hatchCarvedAreas, activePassIndex]);

  const artCanvasCacheRef = useRef<{
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
    canvas: HTMLCanvasElement;
  } | null>(null);

  useHiddenTabTrim(() => {
    if (artCanvasCacheRef.current) {
      artCanvasCacheRef.current.canvas.width = 0;
      artCanvasCacheRef.current.canvas.height = 0;
      artCanvasCacheRef.current = null;
    }
  });

  useEffect(() => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !activeArtwork || !transferRgba) return;
    if (viewMode === 'transfer-only') {
      drawRgbaToCanvas(canvas, transferRgba, activeArtwork.width, activeArtwork.height);
      setCanvasDims({ width: activeArtwork.width, height: activeArtwork.height });
      setOutputRenderVersion((v) => v + 1);
      return;
    }

    const scalePxPerMm = Math.min(3.2, 1000 / Math.max(40, layout.totalWidthMm));
    const canvasW = Math.max(240, Math.round(layout.totalWidthMm * scalePxPerMm));
    const canvasH = Math.max(180, Math.round(layout.totalHeightMm * scalePxPerMm));
    canvas.width = canvasW;
    canvas.height = canvasH;
    setCanvasDims({ width: canvasW, height: canvasH });
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasW, canvasH);

    let cached = artCanvasCacheRef.current;
    if (
      !cached ||
      cached.rgba !== transferRgba ||
      cached.width !== activeArtwork.width ||
      cached.height !== activeArtwork.height
    ) {
      const artCanvas = cached?.canvas ?? document.createElement('canvas');
      artCanvas.width = activeArtwork.width;
      artCanvas.height = activeArtwork.height;
      drawRgbaToCanvas(artCanvas, transferRgba, activeArtwork.width, activeArtwork.height);
      cached = {
        rgba: transferRgba,
        width: activeArtwork.width,
        height: activeArtwork.height,
        canvas: artCanvas,
      };
      artCanvasCacheRef.current = cached;
    }
    const artCanvas = cached.canvas;

    const ax = layout.jigMarginMm * scalePxPerMm;
    const ay = layout.jigMarginMm * scalePxPerMm;
    const aw = layout.artworkWidthMm * scalePxPerMm;
    const ah = layout.artworkHeightMm * scalePxPerMm;
    ctx.drawImage(artCanvas, ax, ay, aw, ah);

    ctx.save();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(ax, ay, aw, ah);
    ctx.restore();

    for (const tile of layout.tiles) {
      const tx0 = Math.max(0, tile.worldX0Mm) * scalePxPerMm;
      const ty0 = Math.max(0, tile.worldY0Mm) * scalePxPerMm;
      const tx1 = Math.min(layout.totalWidthMm, tile.worldX1Mm) * scalePxPerMm;
      const ty1 = Math.min(layout.totalHeightMm, tile.worldY1Mm) * scalePxPerMm;
      const isSelected = selectedTileId === tile.id;
      ctx.save();
      if (isSelected) {
        ctx.fillStyle = 'rgba(37, 99, 235, 0.12)';
        ctx.fillRect(tx0, ty0, tx1 - tx0, ty1 - ty0);
      }
      ctx.strokeStyle = isSelected ? '#1d4ed8' : 'rgba(37, 99, 235, 0.72)';
      ctx.lineWidth = isSelected ? 2 : 1.25;
      ctx.setLineDash(isSelected ? [] : [5, 4]);
      ctx.strokeRect(tx0, ty0, tx1 - tx0, ty1 - ty0);
      ctx.fillStyle = isSelected ? '#1d4ed8' : 'rgba(37, 99, 235, 0.85)';
      ctx.font = 'bold 12px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(tile.id, tx0 + 6, ty0 + 16);
      ctx.restore();
    }

    const m = layout.jigMarginMm;
    if (config.jigMode === 'ternes-burton') {
      const pinSpan = Math.min(152.4, Math.max(40, layout.artworkWidthMm * 0.65));
      const cxMm = m + layout.artworkWidthMm * 0.5;
      const pinYMm = m - Math.min(10, m * 0.55);
      const pins = [cxMm - pinSpan * 0.5, cxMm + pinSpan * 0.5];
      ctx.save();
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 1.5;
      for (const pxMm of pins) {
        ctx.beginPath();
        ctx.arc(pxMm * scalePxPerMm, pinYMm * scalePxPerMm, 3.175 * scalePxPerMm, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo((pins[0] - 10) * scalePxPerMm, pinYMm * scalePxPerMm);
      ctx.lineTo((pins[1] + 10) * scalePxPerMm, pinYMm * scalePxPerMm);
      ctx.stroke();
      ctx.restore();
    } else if (config.jigMode === 'kento') {
      const kentoOut = Math.min(10, m * 0.55);
      const arm = 18 * scalePxPerMm;
      const kx = (m + layout.artworkWidthMm + kentoOut) * scalePxPerMm;
      const ky = (m + layout.artworkHeightMm + kentoOut) * scalePxPerMm;
      const hx = (m + Math.min(35, layout.artworkWidthMm * 0.22)) * scalePxPerMm;
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(kx - arm, ky);
      ctx.lineTo(kx, ky);
      ctx.lineTo(kx, ky - arm);
      ctx.moveTo(hx - arm * 0.6, ky);
      ctx.lineTo(hx + arm * 0.6, ky);
      ctx.stroke();
      ctx.restore();
    } else if (config.jigMode === 'corner-crosshairs') {
      const off = Math.min(8, m * 0.5);
      const pts: Array<[number, number]> = [
        [m - off, m - off],
        [m + layout.artworkWidthMm + off, m - off],
        [m - off, m + layout.artworkHeightMm + off],
        [m + layout.artworkWidthMm + off, m + layout.artworkHeightMm + off],
      ];
      ctx.save();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.25;
      for (const [pxMm, pyMm] of pts) {
        const px = pxMm * scalePxPerMm;
        const py = pyMm * scalePxPerMm;
        ctx.beginPath();
        ctx.arc(px, py, 2.8 * scalePxPerMm, 0, Math.PI * 2);
        ctx.moveTo(px - 5 * scalePxPerMm, py);
        ctx.lineTo(px + 5 * scalePxPerMm, py);
        ctx.moveTo(px, py - 5 * scalePxPerMm);
        ctx.lineTo(px, py + 5 * scalePxPerMm);
        ctx.stroke();
      }
      ctx.restore();
    }
    setOutputRenderVersion((v) => v + 1);
  }, [activeArtwork, transferRgba, layout, config.jigMode, selectedTileId, viewMode]);

  const previewCache = useStudioPreviewCache({
    studioKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    outputCanvasRef,
    hasLiveOutput: Boolean(activeArtwork && transferRgba),
    renderToken: outputRenderVersion,
    restore: previewRestore,
  });
  clearPreviewRef.current = previewCache.clearPreview;

  const handleUploadProjectZip = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await loadProjectZipBytes(new Uint8Array(await file.arrayBuffer()), file.name);
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'Invalid project ZIP.', 'error');
    }
  };

  const handleExportPdf = async () => {
    if (!activeArtwork || !transferRgba) return;
    try {
      const passSuffix = activeArtwork.manifest ? ` (Pass ${activePassIndex + 1})` : '';
      const pdfBlob = await buildTiledTransferPdfBlobCompressed({
        title: `${activeArtwork.name}${passSuffix}`,
        transferRgba,
        width: activeArtwork.width,
        height: activeArtwork.height,
        config: fullConfig,
        layout,
      });
      downloadBlob(
        pdfBlob,
        `${getFilenameStem(activeArtwork.name)}-transfer-${layout.cols}x${layout.rows}-${config.sheetId}.pdf`
      );
      ws.notify(`Exported ${layout.pageCount}-page exact-scale PDF with 100 mm calibration ruler.`);
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'PDF export failed.', 'error');
    }
  };

  const handleExportTileZip = async () => {
    if (!activeArtwork || !transferRgba) return;
    try {
      const activeTiles = layout.tiles.filter((tile) => tile.hasArtwork);
      const entries: ZipEntry[] = await Promise.all(
        activeTiles.map(async (tile) => {
          const x0 = Math.max(0, Math.floor(tile.u0 * activeArtwork.width));
          const y0 = Math.max(0, Math.floor(tile.v0 * activeArtwork.height));
          const x1 = Math.max(x0 + 1, Math.min(activeArtwork.width, Math.ceil(tile.u1 * activeArtwork.width)));
          const y1 = Math.max(y0 + 1, Math.min(activeArtwork.height, Math.ceil(tile.v1 * activeArtwork.height)));
          const tw = x1 - x0;
          const th = y1 - y0;
          return {
            name: `tile-${tile.id}.png`,
            data: await encode1BitGrayscalePngFromRgbaRect(
              transferRgba,
              activeArtwork.width,
              x0,
              y0,
              tw,
              th,
              300,
              200
            ),
          };
        })
      );
      const zipBytes = buildZipArchive(entries);
      downloadBlob(
        bytesToBlob(zipBytes, 'application/zip'),
        `${getFilenameStem(activeArtwork.name)}-tiles-${layout.cols}x${layout.rows}.zip`
      );
      ws.notify(`Exported ${entries.length} tile PNGs (1-bit 300 DPI) in ZIP archive.`);
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'ZIP export failed.', 'error');
    }
  };

  const handleExportJigSvg = () => {
    if (!activeArtwork) return;
    const svg = buildRegistrationJigSvg(layout, config.jigMode, activeArtwork.name);
    downloadBlob(
      new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
      `${getFilenameStem(activeArtwork.name)}-${config.jigMode}-jig-${Math.round(layout.artworkWidthMm)}mm.svg`
    );
    ws.notify('Exported exact-mm vector registration jig SVG.');
  };

  const buildOutputPngPayload = useCallback(async () => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !activeArtwork) return null;
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) return null;
    return {
      blob,
      fileName: `${getFilenameStem(activeArtwork.name)}-${viewMode}-${layout.cols}x${layout.rows}.png`,
      description: `Block Transfer Studio · ${activeArtwork.name} · ${layout.artworkWidthMm}×${layout.artworkHeightMm}mm · ${layout.cols}×${layout.rows} ${TRANSFER_SHEETS[config.sheetId].shortLabel}`,
    };
  }, [activeArtwork, viewMode, layout, config.sheetId]);

  const displayWidth = unit === 'in' ? `${(layout.artworkWidthMm / 25.4).toFixed(2)} in` : `${layout.artworkWidthMm.toFixed(1)} mm`;
  const displayHeight = unit === 'in' ? `${(layout.artworkHeightMm / 25.4).toFixed(2)} in` : `${layout.artworkHeightMm.toFixed(1)} mm`;
  const hasOutput = Boolean(activeArtwork && transferRgba);

  const preflightMetrics: PreflightMetric[] = [
    { label: 'Block Size', value: `${displayWidth} × ${displayHeight}` },
    { label: 'Tile Grid', value: `${layout.cols}×${layout.rows} (${layout.tiles.length} ${TRANSFER_SHEETS[config.sheetId].shortLabel} ${layout.resolvedOrientation})` },
    { label: 'PDF Pages', value: `${layout.pageCount} (incl. 100 mm ruler)` },
    { label: 'Registration Jig', value: config.jigMode },
  ];

  const notesText = useMemo(
    () =>
      [
        `--- ${(activeArtwork?.name ?? 'BLOCK TRANSFER').toUpperCase()} — TRANSFER & TILING SPEC ---`,
        `Block Size: ${layout.artworkWidthMm} × ${layout.artworkHeightMm} mm (${(layout.artworkWidthMm / 25.4).toFixed(2)} × ${(layout.artworkHeightMm / 25.4).toFixed(2)} in)`,
        `Sheet Format: ${TRANSFER_SHEETS[config.sheetId].label} (${layout.resolvedOrientation})`,
        `Tiling Grid: ${layout.cols}×${layout.rows} (${layout.tiles.length} tiles, ${layout.overlapMm.toFixed(0)} mm overlap, ${layout.printerMarginMm} mm margin)`,
        `Transfer Style: ${config.renderMode} | ${config.mirrorHorizontal ? 'MIRRORED FOR TRANSFER' : 'Right-Reading'}`,
        `Registration Jig: ${config.jigMode} (border ${layout.jigMarginMm} mm)`,
        `Print at Actual Size / 100% scale (disable Fit-to-Page) and verify the 100 mm bar with a physical ruler.`,
      ].join('\n'),
    [activeArtwork?.name, layout, config]
  );

  const activePassCoverage = useMemo(
    () => (bundle ? computePassCoverage(bundle.labels, activePassIndex) : null),
    [bundle, activePassIndex]
  );

  const artworkSourcePanel = (
    <StudioArtworkSourcePanel
      selectedPreset={image.selectedPreset}
      customOptionLabel={bundle ? `Bundle: ${bundle.name}` : undefined}
      hasInitialImage={Boolean(initialImageSrc)}
      onPresetChange={(p) => { setBundle(null); image.handlePresetChange(p); }}
      onUploadClick={() => fileInputRef.current?.click()}
      onSelectFile={(file) => {
        setBundle(null);
        image.handleFile(file);
        ws.notify(`Imported "${file.name}" from Google Photos.`);
      }}
      onImportError={(msg) => ws.notify(msg, 'error')}
      showCropButton={!bundle}
      imageTransformsSummary={ws.imageTransformsSummary}
      onOpenImageEditor={() => ws.setIsImageEditorOpen(true)}
      onResetImageTransforms={ws.handleResetImageTransforms}
      extraAction={
        <button
          type="button"
          onClick={() => zipInputRef.current?.click()}
          className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/25 text-xs font-semibold cursor-pointer"
        >
          <IconUpload className="w-3.5 h-3.5" />
          <span>Project (.zip)</span>
        </button>
      }
      footer={
        bundle && (() => {
          const currentPass = bundle.manifest.passes[activePassIndex];
          return (
            <div className="p-2.5 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-mono font-semibold truncate">{bundle.name}</span>
                <button type="button" onClick={() => setBundle(null)} className="text-[10px] underline text-paper-muted hover:text-paper-text cursor-pointer">
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {bundle.manifest.passes.map((p, idx) => (
                  <button
                    key={`${p.pass}-${p.id}`}
                    type="button"
                    title={`Pass ${p.pass}: ${p.id} (${p.coveragePercent}% layer)`}
                    onClick={() => setActivePassIndex(idx)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer ${
                      activePassIndex === idx
                        ? 'border-blue-600 bg-blue-500/10 text-paper-text dark:text-carbon-text'
                        : 'border-paper-border dark:border-carbon-border text-paper-muted'
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full border border-black/20" style={{ backgroundColor: p.targetHex }} />
                    <span>P{p.pass}</span>
                  </button>
                ))}
              </div>
              {currentPass && activePassCoverage && (
                <p className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted m-0">
                  P{currentPass.pass} · {currentPass.id} · {activePassCoverage.keptPercent}% inked / {activePassCoverage.carvedPercent}% carved
                </p>
              )}
              {activePassCoverage?.isUncarvedBase && (
                <p className="text-[10px] text-amber-700 dark:text-amber-300 m-0">
                  Pass 1 prints the full uncarved base (no bare-paper cutouts). Select P2+ to inspect carved passes.
                </p>
              )}
            </div>
          );
        })()
      }
    />
  );

  const handleApplyRecipe = useCallback(
    (r: StudioRecipeItem<Partial<TransferConfigState>>) => {
      setActiveRecipeId(r.id);
      history.update((prev) => ({ ...prev, config: { ...prev.config, ...r.payload } }), null);
      ws.notify(`Applied "${r.label}" setup.`);
    },
    [history, ws]
  );

  return (
    <StudioShell
      studioTitle="Block Transfer & Tiling Studio"
      isFullscreen={ws.isFullscreen}
      returnFocusRef={ws.fullscreenButtonRef}
      onElementChange={ws.setShellEl}
      liveAnnouncement={ws.liveAnnouncement}
      notices={ws.notices}
      onDismissNotice={ws.dismissNotice}
      onImageFile={(file) => {
        setBundle(null);
        image.handleFile(file);
        ws.notify(`Loaded ${file.name || 'pasted image'}.`);
      }}
      shortcuts={SHORTCUTS}
      isShortcutsOpen={ws.isShortcutsOpen}
      onShortcutsOpenChange={ws.setIsShortcutsOpen}
      header={
        <StudioHeader
          title="Block Transfer & Tiling Studio"
          shortTitle="Block Transfer"
          studioMode={ws.studioMode}
          onStudioModeChange={ws.setStudioMode}
          recipesSlot={
            ws.studioMode === 'pro' ? (
              <StudioRecipeDropdown
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={handleApplyRecipe}
                title="Transfer & Tiling Recipes"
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
            setActiveRecipeId('letter-kento-outline');
            ws.notify('Reset block transfer parameters to defaults.');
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
          ariaLabel="Block transfer canvas stage"
          isCompact={ws.isCompact}
          compareMode={ws.compareMode}
          allowSplit={viewMode === 'transfer-only'}
          isMirrored={config.mirrorHorizontal}
          applyVisualMirror={false}
          isPixelatedZoom={ws.isPixelatedZoom}
          zoom={ws.viewportZoom}
          activeRailTool={ws.activeRailTool}
          imageWidth={canvasDims.width}
          imageHeight={canvasDims.height}
          hasOutput={hasOutput}
          cachedPreview={previewCache.cachedPreview}
          isLazySuspended={previewCache.isLazySuspended}
          onWakeLazyPreview={previewCache.wake}
          loadingLabel="Building transfer layout…"
          outputAriaLabel="Block transfer sheet preview"
          splitRightLabel={config.renderMode.toUpperCase()}
          splitPercent={ws.splitPercent}
          sourceCanvasRef={sourceCanvasRef}
          outputCanvasRef={outputCanvasRef}
          innerStageRef={ws.innerStageRef}
          viewportApiRef={ws.viewportApiRef}
          onCompareModeChange={ws.setCompareMode}
          onMirroredChange={(m) => updateConfig({ mirrorHorizontal: m })}
          onPixelatedZoomChange={ws.setIsPixelatedZoom}
          onZoomChange={ws.setViewportZoom}
          onSplitChange={ws.setSplitPercent}
          viewSlot={
            <StudioViewModeDropdown
              ariaLabel="Transfer preview mode"
              value={viewMode}
              options={[
                { value: 'tiled-map', label: 'Tiled Sheet Map', shortLabel: 'Tiled Map' },
                { value: 'transfer-only', label: 'Transfer Artwork', shortLabel: 'Transfer' },
              ]}
              onChange={(next) => {
                const m = next as TransferViewMode;
                setViewMode(m);
                if (m === 'tiled-map' && ws.compareMode === 'split') ws.setCompareMode('output');
              }}
            />
          }
          statusSlot={
            <div className="absolute bottom-2.5 left-2.5 right-2.5 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
              <div className="px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                {displayWidth} × {displayHeight} · {layout.cols}×{layout.rows} {TRANSFER_SHEETS[config.sheetId].shortLabel} · {config.mirrorHorizontal ? 'MIRRORED' : 'Normal'}
              </div>
              {viewMode === 'tiled-map' && layout.tiles.length > 1 && (
                <div className="pointer-events-auto flex flex-wrap items-center gap-1 px-1.5 py-0.5 rounded-md bg-paper-bg/90 dark:bg-carbon-bg/90 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono">
                  <button type="button" onClick={() => setSelectedTileId(null)} className={`px-1.5 py-0.5 rounded cursor-pointer ${selectedTileId === null ? 'bg-blue-600 text-white' : 'text-paper-muted hover:text-paper-text'}`}>All</button>
                  {layout.tiles.map((t) => (
                    <button key={t.id} type="button" onClick={() => setSelectedTileId(t.id)} className={`px-1.5 py-0.5 rounded cursor-pointer ${selectedTileId === t.id ? 'bg-blue-600 text-white' : 'text-paper-muted hover:text-paper-text'}`}>
                      {t.id}
                    </button>
                  ))}
                </div>
              )}
            </div>
          }
        />
      }
      inspector={
        <StudioInspector
          isCompact={ws.isCompact}
          ariaLabel="Block transfer and tiling controls"
          mobileSummaryTitle={ws.studioMode === 'simple' ? 'Controls' : 'Inspector'}
          mobileSummaryMeta={`${displayWidth} · ${layout.cols}×${layout.rows} ${TRANSFER_SHEETS[config.sheetId].shortLabel}`}
          studioMode={ws.studioMode}
          activeRailTool={ws.activeRailTool}
          defaultTab="tiling"
          simpleContent={
            <>
              <div className="space-y-2">
                <span className="text-xs font-medium block">Artwork / Project</span>
                {artworkSourcePanel}
              </div>
              <StudioRecipePicker recipes={RECIPES} activeRecipeId={activeRecipeId} onSelect={handleApplyRecipe} label="Transfer Setups" />
              <SliderField label="Target Block Width" value={unit === 'in' ? Math.max(3, Math.min(36, Math.round((config.artworkWidthMm / 25.4) * 2) / 2)) : Math.max(75, Math.min(920, Math.round(config.artworkWidthMm)))} min={unit === 'in' ? 3 : 75} max={unit === 'in' ? 36 : 920} step={unit === 'in' ? 0.5 : 10} valueDisplay={displayWidth} onChange={(v) => updateConfig({ artworkWidthMm: unit === 'in' ? v * 25.4 : v }, 'width')} />
              <StudioPreflightCard metrics={preflightMetrics.slice(0, 3)} />
              <button type="button" onClick={() => ws.setIsExportOpen(true)} className="w-full min-h-[38px] rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer">
                Export Tiled PDF / Jig SVG &rarr;
              </button>
            </>
          }
          tabs={[
            {
              id: 'image',
              label: 'Image',
              content: (
                <Accordion.Root type="multiple" defaultValue={['source']}>
                  <StudioSection value="source" title="Artwork & Project" badge={bundle ? `ZIP (${bundle.manifest.passes.length}P)` : ws.imageTransformsSummary ?? image.selectedPresetLabel}>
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
              id: 'tiling',
              label: 'Tiling',
              badge: `${layout.cols}×${layout.rows}`,
              content: (
                <Accordion.Root type="multiple" defaultValue={['tiling']}>
                  <StudioSection value="tiling" title="Physical Size & Tiling" badge={`${layout.cols}×${layout.rows} ${TRANSFER_SHEETS[config.sheetId].shortLabel}`}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">Display Units</span>
                  <div className="inline-flex rounded-md border border-paper-border dark:border-carbon-border text-[11px] font-mono overflow-hidden">
                    {(['in', 'mm'] as const).map((u) => (
                      <button key={u} type="button" onClick={() => history.update((prev) => ({ ...prev, unit: u }), null)} className={`px-2 py-0.5 cursor-pointer ${unit === u ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg' : 'text-paper-muted'}`}>
                        {u}
                      </button>
                    ))}
                  </div>
                </div>
                <SliderField label="Target Block Width" value={unit === 'in' ? Math.max(3, Math.min(36, Math.round((config.artworkWidthMm / 25.4) * 2) / 2)) : Math.max(75, Math.min(920, Math.round(config.artworkWidthMm)))} min={unit === 'in' ? 3 : 75} max={unit === 'in' ? 36 : 920} step={unit === 'in' ? 0.5 : 10} valueDisplay={displayWidth} onChange={(v) => updateConfig({ artworkWidthMm: unit === 'in' ? v * 25.4 : v }, 'width')} />
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="space-y-1">
                    <span className="font-medium">Printer Sheet</span>
                    <select value={config.sheetId} onChange={(e) => updateConfig({ sheetId: e.target.value as TransferSheetId })} className={STUDIO_SELECT_CLS}>
                      {TRANSFER_SHEET_LIST.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium">Orientation</span>
                    <select value={config.orientation} onChange={(e) => updateConfig({ orientation: e.target.value as SheetOrientation })} className={STUDIO_SELECT_CLS}>
                      <option value="auto">Auto</option>
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </label>
                </div>
                <SliderField label="Tile Tape Overlap" value={config.overlapMm} min={0} max={30} step={2} valueDisplay={`${config.overlapMm} mm`} onChange={(v) => updateConfig({ overlapMm: v }, 'overlap')} />
                <SliderField label="Printer Edge Margin" value={config.printerMarginMm} min={6} max={25} step={1} valueDisplay={`${config.printerMarginMm} mm`} onChange={(v) => updateConfig({ printerMarginMm: v }, 'margin')} />
                <StudioPreflightCard metrics={preflightMetrics} />
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'transfer',
              label: 'Transfer',
              content: (
                <Accordion.Root type="multiple" defaultValue={['transfer']}>
                  <StudioSection value="transfer" title="Transfer Preprocessing" badge={config.renderMode}>
                <label className="block space-y-1 text-xs">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <span>Output Style</span>
                    <StudioHelpTip label="Toner-Saving Transfer Modes" body="Carving Outlines traces crisp edges so toner doesn't smear; Ghost Trace prints a faint underlay for carbon/Saral hand-tracing." />
                  </span>
                  <select value={config.renderMode} onChange={(e) => updateConfig({ renderMode: e.target.value as TransferRenderMode })} className={STUDIO_SELECT_CLS}>
                    <option value="carving-outlines">Carving Outlines (Toner Saver)</option>
                    <option value="ghost-trace">Ghost Trace Underlay + Outlines</option>
                    <option value="full-tone">Solid / Full-Tone Transfer</option>
                  </select>
                </label>
                {!activeArtwork?.labels && config.renderMode !== 'full-tone' && (
                  <SliderField label="Outline Edge Threshold" value={config.edgeThreshold} min={10} max={110} step={2} valueDisplay={`${config.edgeThreshold}`} onChange={(v) => updateConfig({ edgeThreshold: v }, 'edge')} />
                )}
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Mirror Horizontally (Block Transfer)</span>
                  <input type="checkbox" checked={config.mirrorHorizontal} onChange={(e) => updateConfig({ mirrorHorizontal: e.target.checked })} className="accent-paper-accent cursor-pointer" />
                </label>
                {config.renderMode === 'carving-outlines' && (
                  <label className="flex items-center justify-between text-xs cursor-pointer">
                    <span>Hatch Carve-Away Regions</span>
                    <input type="checkbox" checked={config.hatchCarvedAreas} onChange={(e) => updateConfig({ hatchCarvedAreas: e.target.checked })} className="accent-paper-accent cursor-pointer" />
                  </label>
                )}
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'jig',
              label: 'Jig',
              content: (
                <Accordion.Root type="multiple" defaultValue={['jig']}>
                  <StudioSection value="jig" title="Registration Jig & Ruler" badge={config.jigMode}>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">Jig Template</span>
                  <select value={config.jigMode} onChange={(e) => updateConfig({ jigMode: e.target.value as RegistrationJigMode })} className={STUDIO_SELECT_CLS}>
                    <option value="kento">Japanese Kento (Kagi + Hikitsuke)</option>
                    <option value="ternes-burton">Ternes-Burton Pin Bar (Top Margin)</option>
                    <option value="corner-crosshairs">4-Corner Printmaker Crosshairs</option>
                    <option value="none">None (Artwork Only)</option>
                  </select>
                </label>
                {config.jigMode !== 'none' && (
                  <SliderField label="Jig Paper Border" value={config.jigMarginMm} min={10} max={45} step={2} valueDisplay={`${config.jigMarginMm} mm`} onChange={(v) => updateConfig({ jigMarginMm: v }, 'jigMargin')} />
                )}
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Include Overview Page &amp; 100 mm Ruler</span>
                  <input type="checkbox" checked={config.includeOverviewPage} onChange={(e) => updateConfig({ includeOverviewPage: e.target.checked })} className="accent-paper-accent cursor-pointer" />
                </label>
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
          <input ref={zipInputRef} type="file" accept=".zip,application/zip" onChange={(e) => void handleUploadProjectZip(e)} aria-label="Import Quantization project ZIP" className="hidden" />
          <StudioCoachMarks storageKey={COACH_KEY} steps={COACH_STEPS} isCompact={ws.isCompact} />
          {ws.isExportOpen && (
          <StudioExportDialog
            open={ws.isExportOpen}
            onOpenChange={ws.setIsExportOpen}
            title="Export Transfer Sheets & Jigs"
            description="Exact-scale multi-page PDF with 100 mm ruler, tiled 1-bit PNGs, Jig SVG, or Google Photos."
            tabs={[
              {
                id: 'sheets',
                label: 'PDF, Tiles & Jigs',
                content: (
                  <>
                    <StudioPreflightCard metrics={preflightMetrics} />
                    <button type="button" disabled={!hasOutput} onClick={() => void handleExportPdf()} className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer">
                      <IconExport className="w-4 h-4" /> <span>Download Exact-Scale Tiled PDF ({layout.pageCount} pages)</span>
                    </button>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button type="button" disabled={!hasOutput} onClick={() => void handleExportTileZip()} className="min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer">
                        <IconExport className="w-3.5 h-3.5" /> <span>1-Bit Tile PNGs (.zip)</span>
                      </button>
                      <button type="button" disabled={!hasOutput} onClick={handleExportJigSvg} className="min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer">
                        <IconExport className="w-3.5 h-3.5" /> <span>Registration Jig SVG</span>
                      </button>
                    </div>
                    <GooglePhotosExportButton
                      disabled={!hasOutput}
                      label="Save Preview to Google Photos"
                      getExportPayload={buildOutputPngPayload}
                      onSuccess={(res) => ws.notify(`Saved ${res.fileName} to Google Photos (${res.albumTitle}).`)}
                      onError={(msg) => ws.notify(msg, 'error')}
                    />
                  </>
                ),
              },
              {
                id: 'recipe',
                label: 'Settings & Notes',
                content: (
                  <StudioRecipeNotesTab
                    studioId="block-transfer"
                    fileStem={getFilenameStem(activeArtwork?.name ?? 'block-transfer')}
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
