import {
  useState,
  useRef,
  useEffect,
  useCallback,
  type FC,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type MutableRefObject,
  type RefObject,
} from 'react';
import { clampPan, clientToImageCoords, type ImageCoord } from '../../lib/viewport';
import type { CanvasViewportHandle } from './state/types';

export interface CanvasViewportProps {
  /** Base image pixel dimensions (1x label map dimensions) */
  imageWidth: number;
  imageHeight: number;
  isMirrored: boolean;
  /** Whether an interactive pointer tool (brush/fill/lasso/eyedropper) owns primary pointer drag */
  isToolInteractive: boolean;
  /** Whether the Zoom tool owns primary click (click zooms in, Alt-click zooms out) */
  isZoomToolActive?: boolean;
  /** Fit image proportionally within the available stage box (for fixed-height layouts) */
  fitToStage?: boolean;
  /** Hide the built-in zoom header row when an external floating ViewHeader controls zoom */
  hideHeader?: boolean;
  /** Optional imperative handle exposing zoomIn / zoomOut / resetZoom */
  apiRef?: MutableRefObject<CanvasViewportHandle | null>;
  /** Optional cursor class override when a tool is active */
  toolCursorClass?: string;
  /** Show circular brush outline when hovering in brush/restore mode */
  brushCursor?: {
    diameterPx: number;
    colorHex: string;
    visible: boolean;
  };
  /** Called on primary pointer down when not panning */
  onToolPointerDown?: (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => void;
  onToolPointerMove?: (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => void;
  onToolPointerUp?: (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => void;
  onToolPointerCancel?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  /** Ref to the inner canvas-sized wrapper for measuring base CSS dimensions */
  contentWrapperRef?: RefObject<HTMLDivElement>;
  /** Extra top-right controls inside the viewport header bar (e.g. zoom controls) */
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
  /** Optional callback fired when zoom level changes (e.g. to switch canvas sampler) */
  onZoomChange?: (zoom: number) => void;
  children: ReactNode;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
export const PIXELATED_ZOOM_THRESHOLD = 1.5;

const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

export const CanvasViewport: FC<CanvasViewportProps> = ({
  imageWidth,
  imageHeight,
  isMirrored,
  isToolInteractive,
  isZoomToolActive = false,
  fitToStage = false,
  hideHeader = false,
  apiRef,
  toolCursorClass,
  brushCursor,
  onToolPointerDown,
  onToolPointerMove,
  onToolPointerUp,
  onToolPointerCancel,
  headerLeft,
  headerRight,
  onZoomChange,
  children,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isSpaceHeld, setIsSpaceHeld] = useState<boolean>(false);
  const [isAltHeld, setIsAltHeld] = useState<boolean>(false);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [hoverClient, setHoverClient] = useState<{ x: number; y: number } | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 600,
    height: 400,
  });
  const [baseCssSize, setBaseCssSize] = useState<{ width: number; height: number }>({
    width: 600,
    height: 400,
  });

  const stageRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const isSpaceHeldRef = useRef(isSpaceHeld);
  isSpaceHeldRef.current = isSpaceHeld;

  const panDragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    originPanX: 0,
    originPanY: 0,
  });

  const pinchRef = useRef<{
    active: boolean;
    lastDist: number;
    lastMidX: number;
    lastMidY: number;
  }>({
    active: false,
    lastDist: 0,
    lastMidX: 0,
    lastMidY: 0,
  });

  // Track untransformed CSS size of the canvas content wrapper
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const update = () => {
      if (el.offsetWidth > 0 && el.offsetHeight > 0) {
        setBaseCssSize({ width: el.offsetWidth, height: el.offsetHeight });
      }
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [imageWidth, imageHeight, fitToStage]);

  // Track stage interior size so fitToStage shrinks oversized images proportionally and pan stays clamped
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateStage = () => {
      const cs = window.getComputedStyle(el);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const innerW = Math.max(0, el.clientWidth - padX);
      const innerH = Math.max(0, el.clientHeight - padY);
      if (innerW > 0 && innerH > 0) {
        setStageSize((prev) =>
          prev.width === innerW && prev.height === innerH ? prev : { width: innerW, height: innerH }
        );
      }
      const clampedP = clampPan(panRef.current.x, panRef.current.y, zoomRef.current, el.clientWidth, el.clientHeight);
      if (clampedP.panX !== panRef.current.x || clampedP.panY !== panRef.current.y) {
        panRef.current = { x: clampedP.panX, y: clampedP.panY };
        setPan(panRef.current);
      }
    };
    updateStage();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateStage);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, []);

  // Track Space key for space-drag panning and Alt key for zoom-out cursor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        setIsAltHeld(true);
      }
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!isSpaceHeldRef.current) {
        e.preventDefault();
        setIsSpaceHeld(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpaceHeld(false);
      }
      if (e.key === 'Alt') {
        setIsAltHeld(false);
      }
    };
    const onBlur = () => {
      setIsSpaceHeld(false);
      setIsAltHeld(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  const applyTransform = useCallback((nextZoom: number, nextPanX: number, nextPanY: number) => {
    const clampedZ = clampZoom(nextZoom);
    const stage = stageRef.current;
    const sw = stage?.clientWidth ?? 600;
    const sh = stage?.clientHeight ?? 400;
    const clampedP = clampPan(nextPanX, nextPanY, clampedZ, sw, sh);
    zoomRef.current = clampedZ;
    panRef.current = { x: clampedP.panX, y: clampedP.panY };
    setZoom(clampedZ);
    setPan({ x: clampedP.panX, y: clampedP.panY });
    onZoomChangeRef.current?.(clampedZ);
  }, []);

  const handleZoomIn = useCallback(() => {
    const cur = zoomRef.current;
    const next = clampZoom(cur < 2 ? cur + 0.5 : cur + 1);
    const ratio = next / cur;
    applyTransform(next, panRef.current.x * ratio, panRef.current.y * ratio);
  }, [applyTransform]);

  const handleZoomOut = useCallback(() => {
    const cur = zoomRef.current;
    const next = clampZoom(cur <= 2 ? cur - 0.5 : cur - 1);
    const ratio = next / cur;
    applyTransform(next, panRef.current.x * ratio, panRef.current.y * ratio);
  }, [applyTransform]);

  const handleResetZoom = useCallback(() => {
    applyTransform(1, 0, 0);
  }, [applyTransform]);

  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      zoomIn: handleZoomIn,
      zoomOut: handleZoomOut,
      resetZoom: handleResetZoom,
    };
    return () => {
      apiRef.current = null;
    };
  }, [apiRef, handleResetZoom, handleZoomIn, handleZoomOut]);

  // Native non-passive wheel & two-finger touch pinch/pan listeners
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      // Allow normal page scroll unless zoomed in or ctrl/meta pinch or wheel over canvas
      e.preventDefault();
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 16;
      else if (e.deltaMode === 2) delta *= 400;

      const sensitivity = e.ctrlKey ? 0.01 : 0.0025;
      const clampedDelta = Math.max(-300, Math.min(300, delta));
      const factor = Math.exp(-clampedDelta * sensitivity);

      const cur = zoomRef.current;
      const rawNext = clampZoom(cur * factor);
      const next = rawNext < 1.02 ? 1 : rawNext;
      if (next === cur) return;

      const rect = el.getBoundingClientRect();
      const fx = e.clientX - (rect.left + rect.width / 2);
      const fy = e.clientY - (rect.top + rect.height / 2);
      const ratio = next / cur;

      const nextPanX = next <= 1 ? 0 : fx - (fx - panRef.current.x) * ratio;
      const nextPanY = next <= 1 ? 0 : fy - (fy - panRef.current.y) * ratio;
      applyTransform(next, nextPanX, nextPanY);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pinchRef.current = {
          active: true,
          lastDist: Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY),
          lastMidX: (t0.clientX + t1.clientX) / 2,
          lastMidY: (t0.clientY + t1.clientY) / 2,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current.active) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;

        if (pinchRef.current.lastDist > 0) {
          const cur = zoomRef.current;
          const next = clampZoom(cur * (dist / pinchRef.current.lastDist));
          const rect = el.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const fx0 = pinchRef.current.lastMidX - cx;
          const fy0 = pinchRef.current.lastMidY - cy;
          const fx1 = midX - cx;
          const fy1 = midY - cy;
          const ratio = next / cur;
          const nextPanX = next <= 1 ? 0 : fx1 - (fx0 - panRef.current.x) * ratio;
          const nextPanY = next <= 1 ? 0 : fy1 - (fy0 - panRef.current.y) * ratio;
          applyTransform(next, nextPanX, nextPanY);
        }

        pinchRef.current.lastDist = dist;
        pinchRef.current.lastMidX = midX;
        pinchRef.current.lastMidY = midY;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchRef.current.active = false;
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [applyTransform]);

  const resolveCoord = useCallback(
    (clientX: number, clientY: number): ImageCoord => {
      const stage = stageRef.current;
      const content = contentRef.current;
      if (!stage || !content) {
        return { x: 0, y: 0, rawX: 0, rawY: 0, inBounds: false };
      }
      const stageRect = stage.getBoundingClientRect();
      const baseW = content.offsetWidth || baseCssSize.width;
      const baseH = content.offsetHeight || baseCssSize.height;

      return clientToImageCoords({
        clientX,
        clientY,
        stageRect,
        baseWidth: baseW,
        baseHeight: baseH,
        imageWidth,
        imageHeight,
        zoom: zoomRef.current,
        panX: panRef.current.x,
        panY: panRef.current.y,
        isMirrored,
      });
    },
    [baseCssSize.height, baseCssSize.width, imageHeight, imageWidth, isMirrored]
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pinchRef.current.active) return;

    const wantsPan =
      e.button === 1 ||
      (e.button === 0 && isSpaceHeldRef.current) ||
      (e.button === 0 && !isToolInteractive && !isZoomToolActive && zoomRef.current > 1);

    if (wantsPan) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      panDragRef.current = {
        active: true,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originPanX: panRef.current.x,
        originPanY: panRef.current.y,
      };
      setIsPanning(true);
      return;
    }

    if (e.button === 0 && isZoomToolActive) {
      e.preventDefault();
      const stage = stageRef.current;
      const cur = zoomRef.current;
      const zoomOut = e.altKey;
      const next = zoomOut
        ? clampZoom(cur <= 2 ? cur - 0.5 : cur - 1)
        : clampZoom(cur < 2 ? cur + 0.5 : cur + 1);
      if (next !== cur && stage) {
        const rect = stage.getBoundingClientRect();
        const fx = e.clientX - (rect.left + rect.width / 2);
        const fy = e.clientY - (rect.top + rect.height / 2);
        const ratio = next / cur;
        const nextPanX = next <= 1 ? 0 : fx - (fx - panRef.current.x) * ratio;
        const nextPanY = next <= 1 ? 0 : fy - (fy - panRef.current.y) * ratio;
        applyTransform(next, nextPanX, nextPanY);
      }
      return;
    }

    if (e.button === 0 && isToolInteractive && onToolPointerDown) {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      const coord = resolveCoord(e.clientX, e.clientY);
      onToolPointerDown(coord, e);
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (stage) {
      const rect = stage.getBoundingClientRect();
      setHoverClient({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }

    if (panDragRef.current.active && panDragRef.current.pointerId === e.pointerId) {
      e.preventDefault();
      const dx = e.clientX - panDragRef.current.startX;
      const dy = e.clientY - panDragRef.current.startY;
      applyTransform(
        zoomRef.current,
        panDragRef.current.originPanX + dx,
        panDragRef.current.originPanY + dy
      );
      return;
    }

    if (isToolInteractive && onToolPointerMove) {
      // Process coalesced events when available for smooth gap-free brush strokes
      const nativeEvent = e.nativeEvent as PointerEvent;
      const coalesced =
        typeof nativeEvent.getCoalescedEvents === 'function'
          ? nativeEvent.getCoalescedEvents()
          : null;
      if (coalesced && coalesced.length > 1) {
        for (const ce of coalesced) {
          onToolPointerMove(resolveCoord(ce.clientX, ce.clientY), e);
        }
      } else {
        onToolPointerMove(resolveCoord(e.clientX, e.clientY), e);
      }
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (panDragRef.current.active && panDragRef.current.pointerId === e.pointerId) {
      panDragRef.current.active = false;
      setIsPanning(false);
      return;
    }
    if (isToolInteractive && onToolPointerUp) {
      onToolPointerUp(resolveCoord(e.clientX, e.clientY), e);
    }
  };

  const handlePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (panDragRef.current.active) {
      panDragRef.current.active = false;
      setIsPanning(false);
      return;
    }
    if (onToolPointerCancel) {
      onToolPointerCancel(e);
    }
  };

  // Compute CSS pixel diameter of the brush cursor from image-pixel brush size
  const brushScreenDiameter =
    brushCursor && imageWidth > 0 && baseCssSize.width > 0
      ? Math.max(4, (brushCursor.diameterPx / imageWidth) * baseCssSize.width * zoom)
      : 0;

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : isSpaceHeld
    ? 'cursor-grab'
    : isZoomToolActive
    ? isAltHeld
      ? 'cursor-zoom-out'
      : 'cursor-zoom-in'
    : !isToolInteractive && zoom > 1
    ? 'cursor-grab'
    : toolCursorClass ?? '';

  // Compute exact fitted content box preserving aspect ratio inside stage bounds
  const safeImgW = imageWidth > 0 ? imageWidth : 600;
  const safeImgH = imageHeight > 0 ? imageHeight : 400;
  const fitScale = fitToStage
    ? Math.min(stageSize.width / safeImgW, stageSize.height / safeImgH)
    : 1;
  const fittedStyle = fitToStage
    ? {
        width: `${Math.max(1, Math.floor(safeImgW * fitScale))}px`,
        height: `${Math.max(1, Math.floor(safeImgH * fitScale))}px`,
      }
    : undefined;

  return (
    <div className={fitToStage ? 'flex flex-col flex-1 min-h-0 min-w-0 h-full' : 'min-w-0'}>
      {/* Viewport Header Row */}
      {!hideHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">{headerLeft}</div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Zoom Controls (1x - 8x) */}
            <div
              role="group"
              aria-label="Canvas Zoom Controls"
              className="inline-flex items-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden text-xs"
            >
              <button
                type="button"
                onClick={handleZoomOut}
                disabled={zoom <= MIN_ZOOM}
                aria-label="Zoom out"
                title="Zoom out"
                className="px-2 py-1 font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                −
              </button>
              <button
                type="button"
                onClick={handleResetZoom}
                disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
                aria-label={`Reset zoom (current ${Math.round(zoom * 100)}%)`}
                title={
                  zoom >= PIXELATED_ZOOM_THRESHOLD
                    ? 'Reset zoom to 100% (Nearest-neighbor crisp pixel sampling active)'
                    : 'Reset zoom to 100%'
                }
                className="px-1.5 py-1 font-mono text-[11px] font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-70 cursor-pointer min-w-[3.4rem] text-center"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= MAX_ZOOM}
                aria-label="Zoom in"
                title="Zoom in"
                className="px-2 py-1 font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                +
              </button>
            </div>

            {headerRight}
          </div>
        </div>
      )}

      {/* Interactive Zoom/Pan Stage */}
      <div
        ref={stageRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={() => setHoverClient(null)}
        style={{ touchAction: isToolInteractive || isZoomToolActive || zoom > 1 ? 'none' : 'pan-y' }}
        className={`relative w-full max-w-full overflow-hidden flex items-center justify-center min-w-0 select-none ${
          fitToStage
            ? 'flex-1 min-h-0 h-full p-3 bg-transparent'
            : 'rounded-xl border border-paper-border dark:border-carbon-border bg-black/5 p-2'
        } ${cursorClass}`}
      >
        {/* Transformed Content Wrapper (2D transform without will-change so nearest-neighbor sampling stays crisp) */}
        <div
          ref={contentRef}
          style={{
            ...fittedStyle,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
            imageRendering: zoom >= PIXELATED_ZOOM_THRESHOLD ? 'pixelated' : 'auto',
          }}
          className={`relative flex items-center justify-center ${
            fitToStage ? 'shrink-0' : 'w-full max-w-full'
          }`}
        >
          {children}
        </div>

        {/* Circular Brush Cursor Outline */}
        {brushCursor?.visible && hoverClient && !isSpaceHeld && !isPanning && (
          <div
            aria-hidden="true"
            style={{
              width: `${brushScreenDiameter}px`,
              height: `${brushScreenDiameter}px`,
              left: `${hoverClient.x}px`,
              top: `${hoverClient.y}px`,
              transform: 'translate(-50%, -50%)',
              borderColor: brushCursor.colorHex,
            }}
            className="pointer-events-none absolute z-30 rounded-full border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.65),inset_0_0_0_1px_rgba(255,255,255,0.65)]"
          />
        )}
      </div>
    </div>
  );
};
