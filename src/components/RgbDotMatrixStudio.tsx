/**
 * RgbDotMatrixStudio Component
 *
 * Interactive screen-printing halftone studio matching Quantization Studio's
 * shell, toolbar, floating ViewHeader, responsive BottomSheet, GPU wheel/pinch
 * zoom, and keyboard shortcuts.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import * as Toast from '@radix-ui/react-toast';
import {
  DEFAULT_HALFTONE_PARAMS,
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
import { FullscreenShell } from './studios/shared/FullscreenShell';
import { CanvasViewport } from './studios/shared/CanvasViewport';
import { useContainerCompact } from './studios/shared/useContainerCompact';
import { useStudioImageSource } from './studios/shared/useStudioImageSource';
import { IconClose } from './studios/shared/StudioIcons';
import type { CanvasViewportHandle } from './studios/shared/types';
import { DotMatrixHeader } from './rgb-dot-matrix/DotMatrixHeader';
import { DotMatrixToolRail, type DotMatrixRailTool } from './rgb-dot-matrix/DotMatrixToolRail';
import { DotMatrixViewBar, type StageCompareMode } from './rgb-dot-matrix/DotMatrixViewBar';
import { DotMatrixInspector } from './rgb-dot-matrix/DotMatrixInspector';
import { DotMatrixExportDialog } from './rgb-dot-matrix/DotMatrixExportDialog';

export interface RgbDotMatrixStudioProps {
  initialImageSrc?: string;
}

interface StudioNotice {
  id: number;
  message: string;
  variant: 'info' | 'error';
}

const PIXELATED_THRESHOLD = 2.5;

export const RgbDotMatrixStudio: FC<RgbDotMatrixStudioProps> = ({ initialImageSrc }) => {
  const [params, setParams] = useState<HalftoneParams>(DEFAULT_HALFTONE_PARAMS);
  const [viewMode, setViewMode] = useState<DotViewMode>('composite');
  const [compareMode, setCompareMode] = useState<StageCompareMode>('output');
  const [activeRailTool, setActiveRailTool] = useState<DotMatrixRailTool>('pan');
  const [isMirrored, setIsMirrored] = useState<boolean>(false);
  const [platePolarity, setPlatePolarity] = useState<PlatePolarity>('positive');
  const [maxDimension, setMaxDimension] = useState<number>(800);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [isPixelatedZoom, setIsPixelatedZoom] = useState<boolean>(false);
  const [viewportZoom, setViewportZoom] = useState<number>(1);
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState<boolean>(false);
  const [shellEl, setShellEl] = useState<HTMLDivElement | null>(null);
  const [notices, setNotices] = useState<StudioNotice[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const [hasOutput, setHasOutput] = useState<boolean>(false);

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const viewportApiRef = useRef<CanvasViewportHandle | null>(null);
  const innerStageRef = useRef<HTMLDivElement>(null);
  const noticeIdRef = useRef<number>(1);
  const layerPoolRef = useRef<Partial<Record<ChannelKey, HTMLCanvasElement>>>({});

  const isCompact = useContainerCompact(shellEl);

  const notify = useCallback((message: string, variant: 'info' | 'error' = 'info') => {
    const id = noticeIdRef.current++;
    setNotices((prev) => [...prev.slice(-2), { id, message, variant }]);
    setLiveAnnouncement(message);
  }, []);

  const dismissNotice = useCallback((id: number) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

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

  // Reset single-channel view to composite if that channel no longer exists after model switch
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
    [
      params.colorModel,
      params.gridSpacing,
      params.scaleFactor,
      params.minRadius,
      params.maxRadius,
      params.allowOverlap,
      params.gamma,
      params.halftoneCurve,
      params.dotGainPercent,
      params.dotShape,
      params.samplingMode,
      params.placementMode,
      params.jitterPercent,
      params.angles,
      params.gcrAmount,
      params.whiteUnderbase,
      params.underbaseChokeMm,
      params.trapChokeMm,
      params.meshCount,
      params.printWidthIn,
      params.minDotPolicy,
    ]
  );

  const { result, isProcessing, generateForExport } = useRgbDotMatrixWorker({
    sourceCanvasRef,
    imageVersion: image.imageVersion,
    geometryParams,
  });

  // Fast-tier repaint reusing cached Float32Array geometry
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
      renderSingleChannelToCanvas(
        canvas,
        result,
        viewMode,
        params.inkColors[viewMode],
        params.substrateHex
      );
    }
    setHasOutput(true);
  }, [
    result,
    viewMode,
    platePolarity,
    params.blendMode,
    params.substrateHex,
    params.inkColors,
    params.inkThickness,
    params.alphaEnabled,
    params.opacityPercent,
  ]);

  // Keyboard shortcuts matching Quantization Studio (V, Z, +, -, 0, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isExportOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
      } else if (e.key === 'v' || e.key === 'V') {
        setActiveRailTool('pan');
      } else if (e.key === 'z' || e.key === 'Z') {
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
  }, [isFullscreen, isExportOpen]);

  const handleParamsChange = useCallback((patch: Partial<HalftoneParams>) => {
    setParams((prev) => {
      const next = { ...prev, ...patch };
      const clamped = clampRadiusParams(
        next.gridSpacing,
        next.minRadius,
        next.maxRadius,
        next.allowOverlap
      );
      return {
        ...next,
        minRadius: clamped.minRadius,
        maxRadius: clamped.maxRadius,
      };
    });
  }, []);

  const handleReset = useCallback(() => {
    setParams(DEFAULT_HALFTONE_PARAMS);
    setPlatePolarity('positive');
    setIsMirrored(false);
    setLiveAnnouncement('Reset halftone parameters to defaults.');
  }, []);

  const handleResolveExportResult = useCallback(
    async (useNative: boolean): Promise<DotMatrixResult | null> => {
      if (!useNative) return result;
      const native = image.readNativePixels();
      if (!native) return result;
      return generateForExport(native.pixels, native.width, native.height, geometryParams);
    },
    [result, image.readNativePixels, generateForExport, geometryParams]
  );

  const updateSplitFromClientX = (clientX: number) => {
    const stage = innerStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.max(5, Math.min(95, pct)));
  };

  const handleDividerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingSplit(true);
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    e.stopPropagation();
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    e.stopPropagation();
    setIsDraggingSplit(false);
  };

  const isDefault = JSON.stringify(params) === JSON.stringify(DEFAULT_HALFTONE_PARAMS) && platePolarity === 'positive';

  // Match viewport fitted box to contact sheet dimensions when in Plates view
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

  const isSourceVisible =
    compareMode === 'source' || (compareMode === 'split' && viewMode !== 'plates');
  const isOutputVisible = compareMode === 'output' || (compareMode === 'split' && viewMode !== 'plates');
  const isSplitActive = compareMode === 'split' && viewMode !== 'plates' && hasOutput;
  const imageRendering =
    isPixelatedZoom && viewportZoom >= PIXELATED_THRESHOLD ? ('pixelated' as const) : ('auto' as const);

  return (
    <Toast.Provider swipeDirection="right" duration={5000}>
      <FullscreenShell
        isFullscreen={isFullscreen}
        studioTitle="RGB Dot Matrix Studio"
        returnFocusRef={fullscreenButtonRef}
        onElementChange={setShellEl}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
          onChange={image.handleFileUpload}
          aria-label="Upload source image"
          className="hidden"
        />

        <p role="status" aria-live="polite" className="sr-only">
          {liveAnnouncement}
        </p>

        <DotMatrixHeader
          isProcessing={isProcessing}
          isDefaultParams={isDefault}
          isFullscreen={isFullscreen}
          isExportOpen={isExportOpen}
          fullscreenButtonRef={fullscreenButtonRef}
          onReset={handleReset}
          onFullscreenChange={setIsFullscreen}
          onOpenExport={() => setIsExportOpen(true)}
        />

        <DotMatrixExportDialog
          open={isExportOpen}
          onOpenChange={setIsExportOpen}
          defaultBaseName={image.sourceFilenameStem}
          params={params}
          platePolarity={platePolarity}
          onPlatePolarityChange={setPlatePolarity}
          onPrintWidthInChange={(printWidthIn) => handleParamsChange({ printWidthIn })}
          result={result}
          nativeSize={image.nativeSize}
          isDownscaled={image.isDownscaled}
          onResolveExportResult={handleResolveExportResult}
          onNotify={notify}
        />

        {/* Main Workspace: Tool Rail + Canvas Stage + Inspector (BottomSheet when compact) */}
        <div className="relative flex-1 min-h-0 flex flex-col @2xl/studio:flex-row overflow-hidden min-w-0">
          <DotMatrixToolRail
            orientation="vertical"
            activeTool={activeRailTool}
            onSelectTool={setActiveRailTool}
            className="hidden @2xl/studio:flex"
          />

          <section
            aria-label="Halftone canvas stage"
            className={`relative flex flex-col flex-1 min-w-0 min-h-[200px] h-full bg-paper-border/20 dark:bg-carbon-border/25 overflow-hidden ${
              isCompact ? 'pb-[56px]' : ''
            }`}
          >
            <DotMatrixViewBar
              channelOrder={channelOrder}
              viewMode={viewMode}
              compareMode={compareMode}
              isMirrored={isMirrored}
              isPixelatedZoom={isPixelatedZoom}
              zoom={viewportZoom}
              onViewModeChange={setViewMode}
              onCompareModeChange={setCompareMode}
              onMirroredChange={setIsMirrored}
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
                    className={`w-full h-full rounded-md shadow-sm ${
                      isMirrored ? '-scale-x-100' : ''
                    } ${isSourceVisible ? 'block' : 'hidden'}`}
                  />

                  <div
                    className={
                      isSplitActive
                        ? 'absolute inset-0 w-full h-full pointer-events-none'
                        : isOutputVisible && hasOutput
                        ? 'w-full h-full'
                        : 'hidden'
                    }
                    style={
                      isSplitActive
                        ? { clipPath: `inset(0 0 0 ${splitPercent}%)` }
                        : undefined
                    }
                  >
                    <canvas
                      ref={outputCanvasRef}
                      style={{ imageRendering }}
                      aria-label={`Halftone output — ${viewMode} view`}
                      className={`w-full h-full rounded-md shadow-sm ${
                        isMirrored ? '-scale-x-100' : ''
                      } ${hasOutput ? 'block' : 'hidden'}`}
                    />
                  </div>

                  {isSplitActive && (
                    <>
                      <span className="absolute bottom-2 left-2 z-10 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono uppercase pointer-events-none">
                        Source
                      </span>
                      <span className="absolute bottom-2 right-2 z-10 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono uppercase pointer-events-none">
                        {viewMode === 'composite' ? params.colorModel.toUpperCase() : viewMode.toUpperCase()}
                      </span>
                      <div
                        role="slider"
                        tabIndex={0}
                        aria-label="Split comparison divider"
                        aria-valuemin={5}
                        aria-valuemax={95}
                        aria-valuenow={Math.round(splitPercent)}
                        onPointerDown={handleDividerPointerDown}
                        onPointerMove={handleDividerPointerMove}
                        onPointerUp={handleDividerPointerUp}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowLeft') {
                            e.preventDefault();
                            setSplitPercent((p) => Math.max(5, p - 5));
                          } else if (e.key === 'ArrowRight') {
                            e.preventDefault();
                            setSplitPercent((p) => Math.min(95, p + 5));
                          }
                        }}
                        style={{ left: `${splitPercent}%` }}
                        className="absolute inset-y-0 z-20 -ml-3 w-6 flex items-center justify-center cursor-ew-resize touch-none focus:outline-none group"
                      >
                        <div className="w-0.5 h-full bg-white shadow-[0_0_4px_rgba(0,0,0,0.65)]" />
                        <div className="absolute w-6 h-6 rounded-full bg-white text-gray-800 border border-black/25 shadow-md flex items-center justify-center text-[10px] font-bold group-focus-visible:ring-2 group-focus-visible:ring-blue-500">
                          ⇔
                        </div>
                      </div>
                    </>
                  )}

                  {!hasOutput && compareMode !== 'source' && (
                    <div className="absolute inset-0 text-xs text-paper-muted dark:text-carbon-muted flex flex-col items-center justify-center text-center gap-2">
                      <span
                        className="inline-block w-4 h-4 rounded-full border-2 border-paper-muted/30 dark:border-carbon-muted/30 border-t-paper-accent dark:border-t-carbon-accent animate-spin"
                        aria-hidden="true"
                      />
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

          <DotMatrixInspector
            isCompact={isCompact}
            params={params}
            platePolarity={platePolarity}
            selectedPreset={image.selectedPreset}
            selectedPresetLabel={image.selectedPresetLabel}
            maxDimension={maxDimension}
            nativeSize={image.nativeSize}
            workingSize={image.workingSize}
            channelOrder={channelOrder}
            preflight={result?.preflight ?? null}
            activeDotCount={result?.activeDotCount ?? 0}
            onParamsChange={handleParamsChange}
            onPlatePolarityChange={setPlatePolarity}
            onPresetChange={image.handlePresetChange}
            onMaxDimensionChange={setMaxDimension}
            onUploadClick={() => fileInputRef.current?.click()}
          />
        </div>

        {/* Mobile / Narrow Bottom Tool Bar */}
        <DotMatrixToolRail
          orientation="horizontal"
          activeTool={activeRailTool}
          onSelectTool={setActiveRailTool}
          className="flex @2xl/studio:hidden"
        />

        {notices.map((notice) => (
          <Toast.Root
            key={notice.id}
            open
            onOpenChange={(open) => {
              if (!open) dismissNotice(notice.id);
            }}
            duration={notice.variant === 'error' ? 2_147_483_647 : 4500}
            type={notice.variant === 'error' ? 'foreground' : 'background'}
            className={`pointer-events-auto flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-xl border shadow-lg text-xs ${
              notice.variant === 'error'
                ? 'border-red-500/50 bg-paper-bg dark:bg-carbon-bg text-red-900 dark:text-red-200'
                : 'border-paper-accent/50 dark:border-carbon-accent/50 bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text'
            }`}
          >
            <Toast.Description className="m-0 leading-snug">{notice.message}</Toast.Description>
            <Toast.Close
              aria-label="Dismiss notification"
              className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            >
              <IconClose className="w-3.5 h-3.5" />
            </Toast.Close>
          </Toast.Root>
        ))}

        <Toast.Viewport className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[min(340px,calc(100vw-2rem))] max-w-full list-none m-0 p-0 outline-none pointer-events-none" />
      </FullscreenShell>
    </Toast.Provider>
  );
};
