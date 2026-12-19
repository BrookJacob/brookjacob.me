/**
 * RgbDotMatrixStudio Component
 *
 * Interactive browser studio replacing `RGB Dot Matrix/main.py` with zero
 * module-level globals, an O(1) integral-image Web Worker, sub-pixel float
 * dot geometry, spacing-aware overlap guards, optimal 3-quadrant sub-sample
 * placement, additive preview blending, GPU cursor-anchored zoom, and
 * press-ready DPI/1-bit/SVG plate export with registration marks.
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
  DEFAULT_RGB_DOT_MATRIX_PARAMS,
  clampRadiusParams,
  renderCompositeToCanvas,
  renderPlatesContactSheetToCanvas,
  renderSingleChannelToCanvas,
  type DotMatrixResult,
  type DotViewMode,
  type PlatePolarity,
  type RgbDotMatrixParams,
} from '../lib/rgbDotMatrix';
import { useRgbDotMatrixWorker } from '../hooks/useRgbDotMatrixWorker';
import { FullscreenShell } from './studios/shared/FullscreenShell';
import { CanvasViewport } from './studios/shared/CanvasViewport';
import { useContainerCompact } from './studios/shared/useContainerCompact';
import { useStudioImageSource } from './studios/shared/useStudioImageSource';
import { IconClose } from './studios/shared/StudioIcons';
import type { CanvasViewportHandle } from './studios/shared/types';
import { DotMatrixHeader } from './rgb-dot-matrix/DotMatrixHeader';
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

function areParamsDefault(p: RgbDotMatrixParams): boolean {
  const d = DEFAULT_RGB_DOT_MATRIX_PARAMS;
  return (
    p.gridSpacing === d.gridSpacing &&
    p.scaleFactor === d.scaleFactor &&
    p.minRadius === d.minRadius &&
    p.maxRadius === d.maxRadius &&
    p.allowOverlap === d.allowOverlap &&
    p.gamma === d.gamma &&
    p.dotShape === d.dotShape &&
    p.samplingMode === d.samplingMode &&
    p.subsampleEnabled === d.subsampleEnabled &&
    p.alphaEnabled === d.alphaEnabled &&
    p.opacityPercent === d.opacityPercent &&
    p.blendMode === d.blendMode
  );
}

export const RgbDotMatrixStudio: FC<RgbDotMatrixStudioProps> = ({ initialImageSrc }) => {
  const [params, setParams] = useState<RgbDotMatrixParams>(DEFAULT_RGB_DOT_MATRIX_PARAMS);
  const [viewMode, setViewMode] = useState<DotViewMode>('composite');
  const [compareMode, setCompareMode] = useState<StageCompareMode>('output');
  const [platePolarity, setPlatePolarity] = useState<PlatePolarity>('positive');
  const [maxDimension, setMaxDimension] = useState<number>(1000);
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

  // Per-instance reusable offscreen channel layer pool (zero module-level globals)
  const layerPoolRef = useRef<{
    r: HTMLCanvasElement;
    g: HTMLCanvasElement;
    b: HTMLCanvasElement;
  } | null>(null);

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

  const geometryParams = useMemo(
    () => ({
      gridSpacing: params.gridSpacing,
      scaleFactor: params.scaleFactor,
      minRadius: params.minRadius,
      maxRadius: params.maxRadius,
      allowOverlap: params.allowOverlap,
      gamma: params.gamma,
      dotShape: params.dotShape,
      samplingMode: params.samplingMode,
      subsampleEnabled: params.subsampleEnabled,
    }),
    [
      params.gridSpacing,
      params.scaleFactor,
      params.minRadius,
      params.maxRadius,
      params.allowOverlap,
      params.gamma,
      params.dotShape,
      params.samplingMode,
      params.subsampleEnabled,
    ]
  );

  const { result, isProcessing, generateForExport } = useRgbDotMatrixWorker({
    sourceCanvasRef,
    imageVersion: image.imageVersion,
    geometryParams,
  });

  // Fast-tier repaint: reuses cached Float32Array geometry with zero re-sampling
  useEffect(() => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result) return;

    if (viewMode === 'composite') {
      if (!layerPoolRef.current) {
        layerPoolRef.current = {
          r: document.createElement('canvas'),
          g: document.createElement('canvas'),
          b: document.createElement('canvas'),
        };
      }
      renderCompositeToCanvas(canvas, result, {
        alphaEnabled: params.alphaEnabled,
        opacityPercent: params.opacityPercent,
        blendMode: params.blendMode,
        layerPool: layerPoolRef.current,
      });
    } else if (viewMode === 'plates') {
      renderPlatesContactSheetToCanvas(canvas, result, platePolarity);
    } else {
      renderSingleChannelToCanvas(canvas, result, viewMode);
    }
    setHasOutput(true);
  }, [result, viewMode, platePolarity, params.alphaEnabled, params.opacityPercent, params.blendMode]);

  // Escape exits fullscreen when export dialog isn't open
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExportOpen) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, isExportOpen]);

  const handleParamsChange = useCallback((patch: Partial<RgbDotMatrixParams>) => {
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
    setParams(DEFAULT_RGB_DOT_MATRIX_PARAMS);
    setPlatePolarity('positive');
    setLiveAnnouncement('Reset dot matrix parameters to defaults.');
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

  // Match viewport fitted aspect ratio to the active output (contact sheet is ~3x wide)
  const viewportWidth =
    viewMode === 'plates' && result ? result.width * 3 + Math.max(12, Math.round(result.width * 0.03)) * 4 : image.workingSize.width;
  const viewportHeight =
    viewMode === 'plates' && result
      ? result.height + Math.max(24, Math.round(result.height * 0.07)) + Math.max(12, Math.round(result.width * 0.03)) * 2
      : image.workingSize.height;

  const isSourceVisible =
    compareMode === 'source' || (compareMode === 'split' && viewMode !== 'plates');
  const isOutputVisible = compareMode === 'output' || (compareMode === 'split' && viewMode !== 'plates');
  const isSplitActive = compareMode === 'split' && viewMode !== 'plates' && hasOutput;
  const imageRendering = isPixelatedZoom && viewportZoom >= 1.5 ? ('pixelated' as const) : ('auto' as const);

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
          isDefaultParams={areParamsDefault(params) && platePolarity === 'positive'}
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
          result={result}
          nativeSize={image.nativeSize}
          isDownscaled={image.isDownscaled}
          onResolveExportResult={handleResolveExportResult}
          onNotify={notify}
        />

        <div className="relative flex-1 min-h-0 flex flex-col @2xl/studio:flex-row overflow-hidden min-w-0">
          {/* Canvas Stage */}
          <section
            aria-label="RGB dot matrix canvas"
            className={`relative flex flex-col flex-1 min-w-0 min-h-[200px] h-full bg-paper-border/20 dark:bg-carbon-border/25 overflow-hidden ${
              isCompact ? 'pb-[56px]' : ''
            }`}
          >
            <DotMatrixViewBar
              viewMode={viewMode}
              compareMode={compareMode}
              isPixelatedZoom={isPixelatedZoom}
              zoom={viewportZoom}
              onViewModeChange={setViewMode}
              onCompareModeChange={setCompareMode}
              onPixelatedZoomChange={setIsPixelatedZoom}
              onZoomIn={() => viewportApiRef.current?.zoomIn()}
              onZoomOut={() => viewportApiRef.current?.zoomOut()}
              onResetZoom={() => viewportApiRef.current?.resetZoom()}
            />

            <div className="relative flex-1 min-h-0 min-w-0 flex flex-col">
              <CanvasViewport
                imageWidth={viewportWidth}
                imageHeight={viewportHeight}
                isMirrored={false}
                isToolInteractive={false}
                fitToStage
                hideHeader
                pixelatedZoom={isPixelatedZoom}
                apiRef={viewportApiRef}
                onZoomChange={setViewportZoom}
              >
                <div ref={innerStageRef} className="relative w-full h-full flex items-center justify-center">
                  {/* Source canvas (always kept mounted for pixel sampling) */}
                  <canvas
                    ref={sourceCanvasRef}
                    style={{ imageRendering }}
                    aria-label="Source image"
                    className={`w-full h-full rounded-md shadow-sm ${
                      isSourceVisible ? 'block' : 'hidden'
                    }`}
                  />

                  {/* Output canvas */}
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
                      aria-label={`RGB Dot Matrix output — ${viewMode} view`}
                      className={`w-full h-full rounded-md shadow-sm ${hasOutput ? 'block' : 'hidden'}`}
                    />
                  </div>

                  {/* Split divider */}
                  {isSplitActive && (
                    <>
                      <span className="absolute bottom-2 left-2 z-10 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono uppercase pointer-events-none">
                        Source
                      </span>
                      <span className="absolute bottom-2 right-2 z-10 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono uppercase pointer-events-none">
                        {viewMode === 'composite' ? 'Dot Matrix' : `${viewMode.toUpperCase()} Channel`}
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
                      <span>Generating dot matrix…</span>
                    </div>
                  )}
                </div>
              </CanvasViewport>

              {/* Subtle bottom-left metrics pill */}
              {result && (
                <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                  {result.width}×{result.height} · {result.cellCount.toLocaleString()} cells ·{' '}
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
            maxDimension={maxDimension}
            nativeSize={image.nativeSize}
            workingSize={image.workingSize}
            cellCount={result?.cellCount ?? 0}
            activeDotCount={result?.activeDotCount ?? 0}
            onParamsChange={handleParamsChange}
            onPlatePolarityChange={setPlatePolarity}
            onPresetChange={image.handlePresetChange}
            onMaxDimensionChange={setMaxDimension}
            onUploadClick={() => fileInputRef.current?.click()}
          />
        </div>

        {/* Floating Radix Toasts */}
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
