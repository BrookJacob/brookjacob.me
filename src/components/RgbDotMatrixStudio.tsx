/**
 * RgbDotMatrixStudio Component
 *
 * Composes the shared boilerplate StudioShell (Header, ToolRail, ViewHeader,
 * CanvasViewport with wheel/pinch/gesture/double-tap, SplitCompareOverlay,
 * StudioInspector/BottomSheet, CoachMarks, ShortcutsDialog, ToastHost,
 * drag-and-drop + clipboard paste, Undo/Redo, and localStorage draft auto-save).
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  CHANNEL_META,
  clampRadiusParams,
  getChannelOrder,
  renderCompositeToCanvas,
  renderPlatesContactSheetToCanvas,
  renderSingleChannelToCanvas,
  renderTacHeatmapToCanvas,
  type ChannelKey,
  type DotMatrixResult,
  type DotViewMode,
  type HalftoneParams,
  type PlatePolarity,
} from '../lib/rgbDotMatrix';
import { useRgbDotMatrixWorker } from '../hooks/useRgbDotMatrixWorker';
import { putRgbaToCanvas } from '../lib/canvasUtils';
import {
  DEFAULT_IMAGE_TRANSFORMS,
} from '../lib/imageTransforms';
import {
  STUDIO_VIEW_TAB_CLS,
  STUDIO_WORKING_RES_DEFAULT,
  StudioCanvasStage,
  StudioCoachMarks,
  StudioHeader,
  StudioShell,
  StudioToolRail,
  clearDraft,
  loadDraft,
  useDraftAutoSave,
  useLazyWakeOnChange,
  useSnapshotHistory,
  useStudioImageSource,
  useStudioPreviewCache,
  useStudioPreviewRestore,
  useStudioWorkspace,
  type StudioRecipeItem,
} from './studios/shared';
import { DotMatrixInspector } from './rgb-dot-matrix/DotMatrixInspector';

const DotMatrixExportDialog = lazy(() =>
  import('./rgb-dot-matrix/DotMatrixExportDialog').then((m) => ({ default: m.DotMatrixExportDialog }))
);
const ImageEditorDialog = lazy(() =>
  import('./studios/shared/ImageEditorDialog').then((m) => ({ default: m.ImageEditorDialog }))
);
import {
  DOT_MATRIX_COACH_KEY,
  DOT_MATRIX_COACH_STEPS,
  DOT_MATRIX_DRAFT_KEY,
  DOT_MATRIX_PHOTO_DRAFT_KEY,
  DOT_MATRIX_SHORTCUTS,
  INITIAL_DOT_MATRIX_SNAPSHOT,
  validateDotMatrixDraft,
  type DotMatrixDraft,
  type DotMatrixSnapshot,
} from './rgb-dot-matrix/dotMatrixRecipes';

export interface RgbDotMatrixStudioProps {
  initialImageSrc?: string;
}

const PIXELATED_THRESHOLD = 2.5;

const COALESCE_PARAM_KEYS = new Set<keyof HalftoneParams>([
  'gridSpacing',
  'scaleFactor',
  'minRadius',
  'maxRadius',
  'gamma',
  'dotGainPercent',
  'jitterPercent',
  'gcrAmount',
  'tacLimitPercent',
  'underbaseChokeMm',
  'trapChokeMm',
  'opacityPercent',
  'inkThickness',
  'printWidthIn',
  'substrateHex',
  'inkColors',
  'angles',
]);

function snapshotsEqual(a: DotMatrixSnapshot, b: DotMatrixSnapshot): boolean {
  if (a === b) return true;
  if (a.platePolarity !== b.platePolarity || a.isMirrored !== b.isMirrored) return false;
  return JSON.stringify(a.params) === JSON.stringify(b.params);
}

export const RgbDotMatrixStudio: FC<RgbDotMatrixStudioProps> = ({ initialImageSrc }) => {
  const history = useSnapshotHistory<DotMatrixSnapshot>(INITIAL_DOT_MATRIX_SNAPSHOT, {
    isEqual: snapshotsEqual,
  });
  const { params, platePolarity, isMirrored } = history.state;

  const [activeRecipeId, setActiveRecipeId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DotViewMode>('composite');
  const [maxDimension, setMaxDimension] = useState<number>(STUDIO_WORKING_RES_DEFAULT);
  const [hasOutput, setHasOutput] = useState(false);
  const [draftHydrated, setDraftHydrated] = useState(false);

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const layerPoolRef = useRef<Partial<Record<ChannelKey, HTMLCanvasElement>>>({});

  const handleUndo = useCallback(() => {
    if (!history.canUndo) return;
    history.undo();
  }, [history]);

  const handleRedo = useCallback(() => {
    if (!history.canRedo) return;
    history.redo();
  }, [history]);

  const ws = useStudioWorkspace({ onUndo: handleUndo, onRedo: handleRedo });

  // Restore saved localStorage draft client-side only (prevents SSR hydration mismatch)
  useEffect(() => {
    const saved = loadDraft(DOT_MATRIX_DRAFT_KEY, validateDotMatrixDraft);
    if (saved) {
      const savedSnapshot: DotMatrixSnapshot = {
        params: saved.params,
        platePolarity: saved.platePolarity,
        isMirrored: saved.isMirrored,
      };
      if (!snapshotsEqual(savedSnapshot, INITIAL_DOT_MATRIX_SNAPSHOT)) {
        history.replace(savedSnapshot);
      }
      ws.setImageTransforms(saved.imageTransforms);
      setMaxDimension(saved.maxDimension);
      ws.setStudioMode(saved.studioMode);
      setViewMode(saved.viewMode);
      ws.setCompareMode(saved.compareMode);
    }
    setDraftHydrated(true);
  }, []);

  const draftPayload = useMemo<DotMatrixDraft>(
    () => ({
      ...history.state,
      imageTransforms: ws.imageTransforms,
      maxDimension,
      studioMode: ws.studioMode,
      viewMode,
      compareMode: ws.compareMode,
    }),
    [history.state, ws.imageTransforms, maxDimension, ws.studioMode, viewMode, ws.compareMode]
  );

  useDraftAutoSave(DOT_MATRIX_DRAFT_KEY, draftPayload, draftHydrated);

  const [outputRenderVersion, setOutputRenderVersion] = useState(0);
  const previewRestore = useStudioPreviewRestore({
    studioKey: initialImageSrc ? undefined : DOT_MATRIX_PHOTO_DRAFT_KEY,
    disableRestore: Boolean(initialImageSrc),
    forceWake:
      draftHydrated &&
      (ws.compareMode !== 'output' || viewMode === 'tac-heatmap' || viewMode === 'plates'),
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
    draftStorageKey: initialImageSrc ? undefined : DOT_MATRIX_PHOTO_DRAFT_KEY,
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

  const channelOrder = useMemo(
    () => getChannelOrder(params.colorModel, params.whiteUnderbase, params.spotCount ?? 2),
    [params.colorModel, params.whiteUnderbase, params.spotCount]
  );

  useEffect(() => {
    if (
      viewMode !== 'composite' &&
      viewMode !== 'plates' &&
      viewMode !== 'tac-heatmap' &&
      !channelOrder.includes(viewMode)
    ) {
      setViewMode('composite');
    }
  }, [channelOrder, viewMode]);

  const geometryParams = useMemo(
    () => ({
      colorModel: params.colorModel,
      gridSpacing: params.gridSpacing,
      scaleFactor: params.scaleFactor,
      minRadius: params.minRadius,
      maxRadius: params.maxRadius,
      allowOverlap: params.allowOverlap,
      gamma: params.gamma,
      halftoneCurve: params.halftoneCurve,
      dotGainPercent: params.dotGainPercent,
      dotShape: params.dotShape,
      samplingMode: params.samplingMode,
      placementMode: params.placementMode,
      jitterPercent: params.jitterPercent,
      angles: params.angles,
      gcrAmount: params.gcrAmount,
      tacLimitPercent: params.tacLimitPercent,
      spotCount: params.spotCount,
      inkColors: params.colorModel === 'spot' ? params.inkColors : undefined,
      whiteUnderbase: params.whiteUnderbase,
      underbaseChokeMm: params.underbaseChokeMm,
      trapChokeMm: params.trapChokeMm,
      meshCount: params.meshCount,
      printWidthIn: params.printWidthIn,
      minDotPolicy: params.minDotPolicy,
    }),
    [params]
  );

  const { result, isProcessing, generateForExport, compositeSpectralAsync } = useRgbDotMatrixWorker({
    sourceCanvasRef,
    imageVersion: image.imageVersion,
    geometryParams,
  });

  useEffect(() => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result) return;
    let cancelled = false;

    if (viewMode === 'composite' && params.blendMode === 'spectral-km') {
      void compositeSpectralAsync({
        result,
        substrateHex: params.substrateHex,
        inkColors: params.inkColors,
        inkThickness: params.inkThickness,
        alphaEnabled: params.alphaEnabled,
        opacityPercent: params.opacityPercent,
      }).then((composited) => {
        if (cancelled) return;
        const targetCanvas = outputCanvasRef.current;
        if (!targetCanvas) return;
        if (composited && composited.width > 0 && composited.height > 0) {
          putRgbaToCanvas(targetCanvas, composited.rgba, composited.width, composited.height);
        } else {
          renderCompositeToCanvas(targetCanvas, result, {
            blendMode: params.blendMode,
            substrateHex: params.substrateHex,
            inkColors: params.inkColors,
            inkThickness: params.inkThickness,
            alphaEnabled: params.alphaEnabled,
            opacityPercent: params.opacityPercent,
            layerPool: layerPoolRef.current,
          });
        }
        setHasOutput(true);
        setOutputRenderVersion((v) => v + 1);
      });
      return () => {
        cancelled = true;
      };
    }

    if (viewMode === 'composite') {
      renderCompositeToCanvas(canvas, result, {
        blendMode: params.blendMode,
        substrateHex: params.substrateHex,
        inkColors: params.inkColors,
        inkThickness: params.inkThickness,
        alphaEnabled: params.alphaEnabled,
        opacityPercent: params.opacityPercent,
        layerPool: layerPoolRef.current,
      });
    } else if (viewMode === 'plates') {
      renderPlatesContactSheetToCanvas(canvas, result, platePolarity);
    } else if (viewMode === 'tac-heatmap') {
      renderTacHeatmapToCanvas(canvas, result, params.tacLimitPercent ?? 280, layerPoolRef.current);
    } else {
      renderSingleChannelToCanvas(canvas, result, viewMode, params.inkColors[viewMode], params.substrateHex);
    }
    setHasOutput(true);
    setOutputRenderVersion((v) => v + 1);
    return () => {
      cancelled = true;
    };
  }, [result, viewMode, platePolarity, params.blendMode, params.substrateHex, params.inkColors, params.inkThickness, params.alphaEnabled, params.opacityPercent, params.tacLimitPercent, compositeSpectralAsync]);

  const previewCache = useStudioPreviewCache({
    studioKey: initialImageSrc ? undefined : DOT_MATRIX_PHOTO_DRAFT_KEY,
    outputCanvasRef,
    hasLiveOutput: hasOutput,
    isProcessing,
    renderToken: outputRenderVersion,
    skipEncoding: viewMode === 'tac-heatmap' || viewMode === 'plates',
    restore: previewRestore,
  });
  clearPreviewRef.current = previewCache.clearPreview;

  const handleParamsChange = useCallback(
    (patch: Partial<HalftoneParams>) => {
      setActiveRecipeId(null);
      const keys = Object.keys(patch) as Array<keyof HalftoneParams>;
      const coalesceKey =
        keys.length === 1 && COALESCE_PARAM_KEYS.has(keys[0]) ? `param:${keys[0]}` : null;

      history.update((prev) => {
        const next = { ...prev.params, ...patch };
        const clamped = clampRadiusParams(next.gridSpacing, next.minRadius, next.maxRadius, next.allowOverlap);
        return { ...prev, params: { ...next, minRadius: clamped.minRadius, maxRadius: clamped.maxRadius } };
      }, coalesceKey);
    },
    [history.update]
  );

  const handleApplyRecipe = useCallback(
    (recipe: StudioRecipeItem<Partial<HalftoneParams>>) => {
      setActiveRecipeId(recipe.id);
      history.update((prev) => {
        const next = { ...prev.params, ...recipe.payload };
        const clamped = clampRadiusParams(next.gridSpacing, next.minRadius, next.maxRadius, next.allowOverlap);
        return { ...prev, params: { ...next, minRadius: clamped.minRadius, maxRadius: clamped.maxRadius } };
      }, null);
      ws.notify(`Applied "${recipe.label}" recipe.`, 'info', {
        label: 'Undo',
        onAction: handleUndo,
      });
    },
    [history.update, ws.notify, handleUndo]
  );

  const handlePlatePolarityChange = useCallback(
    (polarity: PlatePolarity) => history.update((prev) => ({ ...prev, platePolarity: polarity }), null),
    [history.update]
  );

  const handleMirroredChange = useCallback(
    (mirrored: boolean) => history.update((prev) => ({ ...prev, isMirrored: mirrored }), null),
    [history.update]
  );

  const handleImportSnapshot = useCallback(
    (imported: DotMatrixSnapshot) => {
      setActiveRecipeId(null);
      history.update(() => imported, null);
    },
    [history.update]
  );

  const handleReset = useCallback(() => {
    setActiveRecipeId(null);
    clearDraft(DOT_MATRIX_DRAFT_KEY);
    previewCache.clearPreview();
    history.update(() => INITIAL_DOT_MATRIX_SNAPSHOT, null);
    ws.notify('Reset halftone parameters to defaults.', 'info', {
      label: 'Undo',
      onAction: handleUndo,
    });
  }, [history.update, ws.notify, handleUndo, previewCache.clearPreview]);

  const handleResolveExportResult = useCallback(
    async (useNative: boolean): Promise<DotMatrixResult | null> => {
      if (!useNative) return result;
      const native = image.readNativePixels();
      if (!native) return result;
      return generateForExport(native.pixels, native.width, native.height, geometryParams);
    },
    [result, image.readNativePixels, generateForExport, geometryParams]
  );

  const isDefault = snapshotsEqual(history.state, INITIAL_DOT_MATRIX_SNAPSHOT);
  const channelTabs: ChannelKey[] = channelOrder.includes('c')
    ? ['c', 'm', 'y', 'k']
    : channelOrder.includes('s1')
    ? (params.spotCount ?? 2) === 3
      ? ['s1', 's2', 's3']
      : ['s1', 's2']
    : channelOrder.includes('w')
    ? ['r', 'g', 'b', 'w']
    : ['r', 'g', 'b'];

  let viewportWidth = image.workingSize.width;
  let viewportHeight = image.workingSize.height;
  if (viewMode === 'plates' && result) {
    const count = result.channelOrder.length;
    const cols = count === 4 ? 2 : count;
    const rows = Math.ceil(count / cols);
    const gap = Math.max(12, Math.round(result.width * 0.03));
    const headerH = Math.max(24, Math.round(result.height * 0.07));
    viewportWidth = result.width * cols + gap * (cols + 1);
    viewportHeight = (result.height + headerH) * rows + gap * (rows + 1);
  }

  return (
    <StudioShell
      studioTitle="RGB Dot Matrix Studio"
      isFullscreen={ws.isFullscreen}
      returnFocusRef={ws.fullscreenButtonRef}
      onElementChange={ws.setShellEl}
      liveAnnouncement={ws.liveAnnouncement}
      notices={ws.notices}
      onDismissNotice={ws.dismissNotice}
      onImageFile={(file) => {
        image.handleFile(file);
        ws.notify(`Loaded ${file.name || 'pasted image'}.`, 'info');
      }}
      shortcuts={DOT_MATRIX_SHORTCUTS}
      isShortcutsOpen={ws.isShortcutsOpen}
      onShortcutsOpenChange={ws.setIsShortcutsOpen}
      header={
        <StudioHeader
          title="RGB Dot Matrix Studio"
          shortTitle="Dot Matrix"
          isProcessing={isProcessing}
          processingLabel="Separating…"
          studioMode={ws.studioMode}
          onStudioModeChange={ws.setStudioMode}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          isDefaultState={isDefault}
          isFullscreen={ws.isFullscreen}
          isExportOpen={ws.isExportOpen}
          fullscreenButtonRef={ws.fullscreenButtonRef}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onReset={handleReset}
          onOpenShortcuts={() => ws.setIsShortcutsOpen(true)}
          onFullscreenChange={ws.setIsFullscreen}
          onOpenExport={() => ws.setIsExportOpen(true)}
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
          <StudioCoachMarks
            storageKey={DOT_MATRIX_COACH_KEY}
            steps={DOT_MATRIX_COACH_STEPS}
            isCompact={ws.isCompact}
          />
          {ws.isExportOpen && (
            <Suspense fallback={null}>
              <DotMatrixExportDialog
                open={ws.isExportOpen}
                onOpenChange={ws.setIsExportOpen}
                defaultBaseName={image.sourceFilenameStem}
                snapshot={history.state}
                params={params}
                platePolarity={platePolarity}
                onPlatePolarityChange={handlePlatePolarityChange}
                onPrintWidthInChange={(printWidthIn) => handleParamsChange({ printWidthIn })}
                onImportSnapshot={handleImportSnapshot}
                result={result}
                nativeSize={image.nativeSize}
                isDownscaled={image.isDownscaled}
                onResolveExportResult={handleResolveExportResult}
                onNotify={ws.notify}
              />
            </Suspense>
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
          ariaLabel="Halftone canvas stage"
          isCompact={ws.isCompact}
          compareMode={ws.compareMode}
          allowSplit={viewMode !== 'plates'}
          isMirrored={isMirrored}
          isPixelatedZoom={ws.isPixelatedZoom}
          pixelatedThreshold={PIXELATED_THRESHOLD}
          zoom={ws.viewportZoom}
          activeRailTool={ws.activeRailTool}
          imageWidth={viewportWidth}
          imageHeight={viewportHeight}
          hasOutput={hasOutput}
          cachedPreview={previewCache.cachedPreview}
          isLazySuspended={previewCache.isLazySuspended}
          onWakeLazyPreview={previewCache.wake}
          loadingLabel="Separating halftone plates…"
          outputAriaLabel={`Halftone output — ${viewMode} view`}
          splitRightLabel={viewMode === 'composite' ? params.colorModel.toUpperCase() : viewMode.toUpperCase()}
          splitPercent={ws.splitPercent}
          sourceCanvasRef={sourceCanvasRef}
          outputCanvasRef={outputCanvasRef}
          innerStageRef={ws.innerStageRef}
          viewportApiRef={ws.viewportApiRef}
          onCompareModeChange={ws.setCompareMode}
          onMirroredChange={handleMirroredChange}
          onPixelatedZoomChange={ws.setIsPixelatedZoom}
          onZoomChange={ws.setViewportZoom}
          onSplitChange={ws.setSplitPercent}
          viewSlot={
            <ToggleGroup.Root
              type="single"
              value={viewMode}
              onValueChange={(next) => {
                if (!next) return;
                const mode = next as DotViewMode;
                setViewMode(mode);
                if (mode === 'plates' && ws.compareMode === 'split') ws.setCompareMode('output');
                else if (ws.compareMode === 'source') ws.setCompareMode('output');
              }}
              aria-label="Layer preview mode"
              className="inline-flex items-center rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 p-0.5 shrink-0"
            >
              <ToggleGroup.Item value="composite" className={STUDIO_VIEW_TAB_CLS}>
                <span className="@lg/studio:hidden">Mix</span>
                <span className="hidden @lg/studio:inline">Composite</span>
              </ToggleGroup.Item>
              {channelTabs.map((ch) => (
                <ToggleGroup.Item key={ch} value={ch} title={`Preview ${CHANNEL_META[ch].label} plate`} className={STUDIO_VIEW_TAB_CLS}>
                  {CHANNEL_META[ch].shortLabel}
                </ToggleGroup.Item>
              ))}
              <ToggleGroup.Item value="plates" className={STUDIO_VIEW_TAB_CLS}>Plates</ToggleGroup.Item>
              <ToggleGroup.Item value="tac-heatmap" title="Spatial Total Ink Coverage (TAC) heatmap" className={STUDIO_VIEW_TAB_CLS}>TAC</ToggleGroup.Item>
            </ToggleGroup.Root>
          }
          statusSlot={
            result && (
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                {params.colorModel.toUpperCase()}
                {params.whiteUnderbase && params.colorModel === 'rgb' ? '+W' : ''} ·{' '}
                {result.preflight.effectiveLpi.toFixed(0)} LPI ·{' '}
                {result.activeDotCount.toLocaleString()} dots
              </div>
            )
          }
        />
      }
      inspector={
        <DotMatrixInspector
          isCompact={ws.isCompact}
          studioMode={ws.studioMode}
          params={params}
          activeRecipeId={activeRecipeId}
          platePolarity={platePolarity}
          selectedPreset={image.selectedPreset}
          selectedPresetLabel={image.selectedPresetLabel}
          imageTransformsSummary={ws.imageTransformsSummary}
          maxDimension={maxDimension}
          nativeSize={image.nativeSize}
          workingSize={image.workingSize}
          preflight={result?.preflight ?? null}
          activeDotCount={result?.activeDotCount ?? 0}
          onParamsChange={handleParamsChange}
          onApplyRecipe={handleApplyRecipe}
          onPlatePolarityChange={handlePlatePolarityChange}
          onPresetChange={image.handlePresetChange}
          onMaxDimensionChange={setMaxDimension}
          onUploadClick={() => fileInputRef.current?.click()}
          onSelectFile={image.handleFile}
          onOpenImageEditor={() => ws.setIsImageEditorOpen(true)}
          onResetImageTransforms={ws.handleResetImageTransforms}
          onImportError={(msg) => ws.notify(msg, 'error')}
          onOpenExport={() => ws.setIsExportOpen(true)}
        />
      }
    />
  );
};
