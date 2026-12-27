/**
 * RgbDotMatrixStudio Component
 *
 * Composes the shared boilerplate StudioShell (Header, ToolRail, ViewHeader,
 * CanvasViewport with wheel/pinch/gesture/double-tap, SplitCompareOverlay,
 * StudioInspector/BottomSheet, CoachMarks, ShortcutsDialog, ToastHost,
 * drag-and-drop + clipboard paste, Undo/Redo, and localStorage draft auto-save).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  CHANNEL_META,
  clampRadiusParams,
  getChannelOrder,
  renderCompositeToCanvas,
  renderPlatesContactSheetToCanvas,
  renderSingleChannelToCanvas,
  type ChannelKey,
  type DotMatrixResult,
  type DotViewMode,
  type HalftoneParams,
  type PlatePolarity,
} from '../lib/rgbDotMatrix';
import { useRgbDotMatrixWorker } from '../hooks/useRgbDotMatrixWorker';
import {
  CanvasViewport,
  SplitCompareOverlay,
  StudioCoachMarks,
  StudioHeader,
  StudioShell,
  StudioToolRail,
  StudioViewHeader,
  clearDraft,
  loadDraft,
  useContainerCompact,
  useDraftAutoSave,
  useSnapshotHistory,
  useStudioImageSource,
  type BoilerplateCompareMode,
  type BoilerplateStudioMode,
  type CanvasViewportHandle,
  type StudioNotice,
  type StudioRecipeItem,
} from './studios/shared';
import { DotMatrixInspector } from './rgb-dot-matrix/DotMatrixInspector';
import { DotMatrixExportDialog } from './rgb-dot-matrix/DotMatrixExportDialog';
import {
  DOT_MATRIX_COACH_KEY,
  DOT_MATRIX_COACH_STEPS,
  DOT_MATRIX_DRAFT_KEY,
  DOT_MATRIX_SHORTCUTS,
  INITIAL_DOT_MATRIX_SNAPSHOT,
  validateDotMatrixSnapshot,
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

const VIEW_TAB_CLS =
  'min-h-[26px] px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=on]:bg-paper-bg dark:data-[state=on]:bg-carbon-bg data-[state=on]:text-paper-text dark:data-[state=on]:text-carbon-text data-[state=on]:shadow-2xs';

export const RgbDotMatrixStudio: FC<RgbDotMatrixStudioProps> = ({ initialImageSrc }) => {
  const history = useSnapshotHistory<DotMatrixSnapshot>(INITIAL_DOT_MATRIX_SNAPSHOT, {
    isEqual: snapshotsEqual,
  });
  const { params, platePolarity, isMirrored } = history.state;

  const [studioMode, setStudioMode] = useState<BoilerplateStudioMode>('pro');
  const [activeRecipeId, setActiveRecipeId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DotViewMode>('composite');
  const [compareMode, setCompareMode] = useState<BoilerplateCompareMode>('output');
  const [activeRailTool, setActiveRailTool] = useState<string>('pan');
  const [maxDimension, setMaxDimension] = useState<number>(800);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isPixelatedZoom, setIsPixelatedZoom] = useState(false);
  const [viewportZoom, setViewportZoom] = useState(1);
  const [splitPercent, setSplitPercent] = useState(50);
  const [shellEl, setShellEl] = useState<HTMLDivElement | null>(null);
  const [notices, setNotices] = useState<StudioNotice[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [hasOutput, setHasOutput] = useState(false);
  const [draftHydrated, setDraftHydrated] = useState(false);

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const viewportApiRef = useRef<CanvasViewportHandle | null>(null);
  const innerStageRef = useRef<HTMLDivElement>(null);
  const noticeIdRef = useRef(1);
  const layerPoolRef = useRef<Partial<Record<ChannelKey, HTMLCanvasElement>>>({});

  const isCompact = useContainerCompact(shellEl);

  const notify = useCallback(
    (message: string, variant: StudioNotice['variant'] = 'info', action?: { label: string; onAction: () => void }) => {
      const id = noticeIdRef.current++;
      setNotices((prev) => [
        ...prev.slice(-2),
        { id, message, variant, actionLabel: action?.label, onAction: action?.onAction },
      ]);
      setLiveAnnouncement(message);
    },
    []
  );

  const dismissNotice = useCallback((id: number) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  // Restore saved localStorage draft client-side only (prevents SSR hydration mismatch)
  useEffect(() => {
    const saved = loadDraft(DOT_MATRIX_DRAFT_KEY, validateDotMatrixSnapshot);
    if (saved && !snapshotsEqual(saved, INITIAL_DOT_MATRIX_SNAPSHOT)) {
      history.update(() => saved, null);
    }
    setDraftHydrated(true);
  }, []);

  useDraftAutoSave(DOT_MATRIX_DRAFT_KEY, history.state, draftHydrated);

  const image = useStudioImageSource({
    initialImageSrc,
    sourceCanvasRef,
    maxDimension,
  });

  useEffect(() => {
    if (image.loadError) {
      notify(image.loadError, 'error');
      image.setLoadError(null);
    }
  }, [image.loadError, image.setLoadError, notify]);

  const channelOrder = useMemo(
    () => getChannelOrder(params.colorModel, params.whiteUnderbase),
    [params.colorModel, params.whiteUnderbase]
  );

  useEffect(() => {
    if (viewMode !== 'composite' && viewMode !== 'plates' && !channelOrder.includes(viewMode)) {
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
      whiteUnderbase: params.whiteUnderbase,
      underbaseChokeMm: params.underbaseChokeMm,
      trapChokeMm: params.trapChokeMm,
      meshCount: params.meshCount,
      printWidthIn: params.printWidthIn,
      minDotPolicy: params.minDotPolicy,
    }),
    [params]
  );

  const { result, isProcessing, generateForExport } = useRgbDotMatrixWorker({
    sourceCanvasRef,
    imageVersion: image.imageVersion,
    geometryParams,
  });

  useEffect(() => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result) return;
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
    } else {
      renderSingleChannelToCanvas(canvas, result, viewMode, params.inkColors[viewMode], params.substrateHex);
    }
    setHasOutput(true);
  }, [result, viewMode, platePolarity, params.blendMode, params.substrateHex, params.inkColors, params.inkThickness, params.alphaEnabled, params.opacityPercent]);

  const handleUndo = useCallback(() => {
    if (!history.canUndo) return;
    history.undo();
    setLiveAnnouncement('Undid studio change.');
  }, [history]);

  const handleRedo = useCallback(() => {
    if (!history.canRedo) return;
    history.redo();
    setLiveAnnouncement('Redid studio change.');
  }, [history]);

  // Unified keyboard shortcuts (Ctrl/Cmd+Z, Ctrl/Cmd+Y, Shift+Ctrl/Cmd+Z, V, Z, +, -, 0, ?, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isExportOpen) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }

      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((v) => !v);
      } else if (e.key === 'Escape') {
        if (isShortcutsOpen) setIsShortcutsOpen(false);
        else if (isFullscreen) setIsFullscreen(false);
      } else if (key === 'v') {
        setActiveRailTool('pan');
      } else if (key === 'z') {
        setActiveRailTool('zoom');
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        viewportApiRef.current?.zoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        viewportApiRef.current?.zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        viewportApiRef.current?.resetZoom();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, isExportOpen, isShortcutsOpen, handleUndo, handleRedo]);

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
      notify(`Applied "${recipe.label}" recipe.`, 'info', {
        label: 'Undo',
        onAction: handleUndo,
      });
    },
    [history.update, notify, handleUndo]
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
    history.update(() => INITIAL_DOT_MATRIX_SNAPSHOT, null);
    notify('Reset halftone parameters to defaults.', 'info', {
      label: 'Undo',
      onAction: handleUndo,
    });
  }, [history.update, notify, handleUndo]);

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

  const isSourceVisible = compareMode === 'source' || (compareMode === 'split' && viewMode !== 'plates');
  const isOutputVisible = compareMode === 'output' || (compareMode === 'split' && viewMode !== 'plates');
  const isSplitActive = compareMode === 'split' && viewMode !== 'plates' && hasOutput;
  const imageRendering = isPixelatedZoom && viewportZoom >= PIXELATED_THRESHOLD ? ('pixelated' as const) : ('auto' as const);

  return (
    <StudioShell
      studioTitle="RGB Dot Matrix Studio"
      isFullscreen={isFullscreen}
      returnFocusRef={fullscreenButtonRef}
      onElementChange={setShellEl}
      liveAnnouncement={liveAnnouncement}
      notices={notices}
      onDismissNotice={dismissNotice}
      onImageFile={(file) => {
        image.handleFile(file);
        notify(`Loaded ${file.name || 'pasted image'}.`, 'info');
      }}
      shortcuts={DOT_MATRIX_SHORTCUTS}
      isShortcutsOpen={isShortcutsOpen}
      onShortcutsOpenChange={setIsShortcutsOpen}
      header={
        <StudioHeader
          title="RGB Dot Matrix Studio"
          shortTitle="Dot Matrix"
          isProcessing={isProcessing}
          processingLabel="Separating…"
          studioMode={studioMode}
          onStudioModeChange={setStudioMode}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          isDefaultState={isDefault}
          isFullscreen={isFullscreen}
          isExportOpen={isExportOpen}
          fullscreenButtonRef={fullscreenButtonRef}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onReset={handleReset}
          onOpenShortcuts={() => setIsShortcutsOpen(true)}
          onFullscreenChange={setIsFullscreen}
          onOpenExport={() => setIsExportOpen(true)}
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
            isCompact={isCompact}
          />
          <DotMatrixExportDialog
            open={isExportOpen}
            onOpenChange={setIsExportOpen}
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
            onNotify={notify}
          />
        </>
      }
      toolRailDesktop={
        <StudioToolRail
          orientation="vertical"
          activeTool={activeRailTool}
          onSelectTool={setActiveRailTool}
          className="hidden @2xl/studio:flex"
        />
      }
      toolRailMobile={
        <StudioToolRail
          orientation="horizontal"
          activeTool={activeRailTool}
          onSelectTool={setActiveRailTool}
          className="flex @2xl/studio:hidden"
        />
      }
      stage={
        <section
          aria-label="Halftone canvas stage"
          className={`relative flex flex-col flex-1 min-w-0 min-h-[200px] h-full bg-paper-border/20 dark:bg-carbon-border/25 overflow-hidden ${
            isCompact ? 'pb-[56px]' : ''
          }`}
        >
          <StudioViewHeader
            viewSlot={
              <ToggleGroup.Root
                type="single"
                value={viewMode}
                onValueChange={(next) => {
                  if (!next) return;
                  const mode = next as DotViewMode;
                  setViewMode(mode);
                  if (mode === 'plates' && compareMode === 'split') setCompareMode('output');
                  else if (compareMode === 'source') setCompareMode('output');
                }}
                aria-label="Layer preview mode"
                className="inline-flex items-center rounded-lg bg-paper-border/25 dark:bg-carbon-border/30 p-0.5 shrink-0"
              >
                <ToggleGroup.Item value="composite" className={VIEW_TAB_CLS}>
                  <span className="@lg/studio:hidden">Mix</span>
                  <span className="hidden @lg/studio:inline">Composite</span>
                </ToggleGroup.Item>
                {channelTabs.map((ch) => (
                  <ToggleGroup.Item
                    key={ch}
                    value={ch}
                    title={`Preview ${CHANNEL_META[ch].label} plate`}
                    className={VIEW_TAB_CLS}
                  >
                    {CHANNEL_META[ch].shortLabel}
                  </ToggleGroup.Item>
                ))}
                <ToggleGroup.Item value="plates" className={VIEW_TAB_CLS}>
                  Plates
                </ToggleGroup.Item>
              </ToggleGroup.Root>
            }
            compareMode={compareMode}
            allowSplit={viewMode !== 'plates'}
            isMirrored={isMirrored}
            isPixelatedZoom={isPixelatedZoom}
            pixelatedThresholdLabel="≥250%"
            zoom={viewportZoom}
            onCompareModeChange={setCompareMode}
            onMirroredChange={handleMirroredChange}
            onPixelatedZoomChange={setIsPixelatedZoom}
            onZoomIn={() => viewportApiRef.current?.zoomIn()}
            onZoomOut={() => viewportApiRef.current?.zoomOut()}
            onResetZoom={() => viewportApiRef.current?.resetZoom()}
          />

          <div className="relative flex-1 min-h-0 min-w-0 flex flex-col">
            <CanvasViewport
              imageWidth={viewportWidth}
              imageHeight={viewportHeight}
              isMirrored={isMirrored}
              isToolInteractive={false}
              isZoomToolActive={activeRailTool === 'zoom'}
              fitToStage
              hideHeader
              pixelatedZoom={isPixelatedZoom}
              pixelatedThreshold={PIXELATED_THRESHOLD}
              apiRef={viewportApiRef}
              onZoomChange={setViewportZoom}
            >
              <div ref={innerStageRef} className="relative w-full h-full flex items-center justify-center">
                <canvas
                  ref={sourceCanvasRef}
                  style={{ imageRendering }}
                  aria-label="Source image"
                  className={`w-full h-full rounded-md shadow-sm ${isMirrored ? '-scale-x-100' : ''} ${
                    isSourceVisible ? 'block' : 'hidden'
                  }`}
                />
                <div
                  className={
                    isSplitActive
                      ? 'absolute inset-0 w-full h-full pointer-events-none'
                      : isOutputVisible && hasOutput
                      ? 'w-full h-full'
                      : 'hidden'
                  }
                  style={isSplitActive ? { clipPath: `inset(0 0 0 ${splitPercent}%)` } : undefined}
                >
                  <canvas
                    ref={outputCanvasRef}
                    style={{ imageRendering }}
                    aria-label={`Halftone output — ${viewMode} view`}
                    className={`w-full h-full rounded-md shadow-sm ${isMirrored ? '-scale-x-100' : ''} ${
                      hasOutput ? 'block' : 'hidden'
                    }`}
                  />
                </div>

                {isSplitActive && (
                  <SplitCompareOverlay
                    containerRef={innerStageRef}
                    splitPercent={splitPercent}
                    leftLabel="Source"
                    rightLabel={viewMode === 'composite' ? params.colorModel.toUpperCase() : viewMode.toUpperCase()}
                    onSplitChange={setSplitPercent}
                  />
                )}

                {!hasOutput && compareMode !== 'source' && (
                  <div className="absolute inset-0 text-xs text-paper-muted flex flex-col items-center justify-center gap-2">
                    <span className="inline-block w-4 h-4 rounded-full border-2 border-paper-muted/30 border-t-paper-accent animate-spin" aria-hidden="true" />
                    <span>Separating halftone plates…</span>
                  </div>
                )}
              </div>
            </CanvasViewport>

            {result && (
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                {params.colorModel.toUpperCase()}
                {params.whiteUnderbase && params.colorModel === 'rgb' ? '+W' : ''} ·{' '}
                {result.preflight.effectiveLpi.toFixed(0)} LPI ·{' '}
                {result.activeDotCount.toLocaleString()} dots
              </div>
            )}
          </div>
        </section>
      }
      inspector={
        <DotMatrixInspector
          isCompact={isCompact}
          studioMode={studioMode}
          params={params}
          activeRecipeId={activeRecipeId}
          platePolarity={platePolarity}
          selectedPreset={image.selectedPreset}
          selectedPresetLabel={image.selectedPresetLabel}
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
          onImportError={(msg) => notify(msg, 'error')}
          onOpenExport={() => setIsExportOpen(true)}
        />
      }
    />
  );
};
