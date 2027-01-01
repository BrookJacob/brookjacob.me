/**
 * usePanZoom Hook
 *
 * Reusable pan & zoom engine supporting:
 * - Mouse wheel & trackpad pinch zooming (native non-passive listener, zooms toward cursor)
 * - Two-finger mobile pinch-to-zoom & simultaneous two-finger pan (zooms toward pinch midpoint)
 * - Single-finger touch pan & mouse click-drag pan when zoomed in
 * - Bounded panning so the artwork cannot be dragged completely out of view
 * - Works seamlessly with both inline containers and conditionally mounted portals (via callback ref)
 */

import { useState, useRef, useEffect, useCallback } from 'react';

export interface UsePanZoomOptions {
  minScale?: number;
  maxScale?: number;
  buttonStep?: number;
}

export interface Point {
  x: number;
  y: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const getTouchDistance = (t1: Touch, t2: Touch) =>
  Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

const getTouchMidpoint = (t1: Touch, t2: Touch): Point => ({
  x: (t1.clientX + t2.clientX) / 2,
  y: (t1.clientY + t2.clientY) / 2,
});

export function usePanZoom(options: UsePanZoomOptions = {}) {
  const { minScale = 1, maxScale = 4, buttonStep = 0.5 } = options;

  const [scale, setScale] = useState<number>(minScale);
  const [position, setPosition] = useState<Point>({ x: 0, y: 0 });
  const [isInteracting, setIsInteracting] = useState<boolean>(false);
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);

  // Refs mirror state so native event listeners always read fresh values without re-binding
  const scaleRef = useRef<number>(minScale);
  const positionRef = useRef<Point>({ x: 0, y: 0 });
  const containerElRef = useRef<HTMLDivElement | null>(null);

  // Active gesture tracking refs
  const isMouseDraggingRef = useRef<boolean>(false);
  const isTouchDraggingRef = useRef<boolean>(false);
  const isPinchingRef = useRef<boolean>(false);
  const dragStartRef = useRef<Point>({ x: 0, y: 0 });
  const lastPinchDistRef = useRef<number>(0);
  const lastPinchMidRef = useRef<Point>({ x: 0, y: 0 });
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const containerRef = useCallback((node: HTMLDivElement | null) => {
    containerElRef.current = node;
    setContainerEl(node);
  }, []);

  const clampPosition = useCallback((pos: Point, targetScale: number): Point => {
    if (targetScale <= minScale) {
      return { x: 0, y: 0 };
    }
    const el = containerElRef.current;
    if (!el) return pos;

    const maxX = (el.clientWidth * (targetScale - 1)) / 2;
    const maxY = (el.clientHeight * (targetScale - 1)) / 2;
    return {
      x: clamp(pos.x, -maxX, maxX),
      y: clamp(pos.y, -maxY, maxY),
    };
  }, [minScale]);

  const flushTransformState = useCallback(() => {
    rafIdRef.current = null;
    setScale(scaleRef.current);
    setPosition(positionRef.current);
  }, []);

  const applyTransform = useCallback(
    (nextScale: number, nextPos: Point, immediate = false) => {
      const clampedScale = clamp(nextScale, minScale, maxScale);
      const clampedPos = clampPosition(nextPos, clampedScale);
      scaleRef.current = clampedScale;
      positionRef.current = clampedPos;

      if (immediate) {
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        setScale(clampedScale);
        setPosition(clampedPos);
      } else if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(flushTransformState);
      }
    },
    [minScale, maxScale, clampPosition, flushTransformState]
  );

  const resetZoom = useCallback(() => {
    isMouseDraggingRef.current = false;
    isTouchDraggingRef.current = false;
    isPinchingRef.current = false;
    lastPinchDistRef.current = 0;
    setIsInteracting(false);
    applyTransform(minScale, { x: 0, y: 0 }, true);
  }, [minScale, applyTransform]);

  const handleZoomIn = useCallback(() => {
    const currentScale = scaleRef.current;
    const nextScale = clamp(currentScale + buttonStep, minScale, maxScale);
    if (nextScale === currentScale) return;
    const ratio = nextScale / currentScale;
    applyTransform(
      nextScale,
      {
        x: positionRef.current.x * ratio,
        y: positionRef.current.y * ratio,
      },
      true
    );
  }, [buttonStep, minScale, maxScale, applyTransform]);

  const handleZoomOut = useCallback(() => {
    const currentScale = scaleRef.current;
    const nextScale = clamp(currentScale - buttonStep, minScale, maxScale);
    if (nextScale === currentScale) return;
    const ratio = nextScale / currentScale;
    applyTransform(
      nextScale,
      {
        x: positionRef.current.x * ratio,
        y: positionRef.current.y * ratio,
      },
      true
    );
  }, [buttonStep, minScale, maxScale, applyTransform]);

  // Native non-passive wheel, touch, and Safari gesture listeners
  useEffect(() => {
    if (!containerEl) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();

      // Normalize delta across pixel, line, and page scroll modes
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 16;
      else if (e.deltaMode === 2) delta *= 400;

      // Trackpad pinch gestures set ctrlKey=true with smaller deltas
      const sensitivity = e.ctrlKey ? 0.01 : 0.0022;
      const clampedDelta = clamp(delta, -300, 300);
      const factor = Math.exp(-clampedDelta * sensitivity);

      const currentScale = scaleRef.current;
      const rawNextScale = clamp(currentScale * factor, minScale, maxScale);
      const nextScale = rawNextScale < minScale + 0.01 ? minScale : rawNextScale;

      if (nextScale === currentScale) return;

      // Zoom toward the pointer position relative to container center
      const rect = containerEl.getBoundingClientRect();
      const fx = e.clientX - (rect.left + rect.width / 2);
      const fy = e.clientY - (rect.top + rect.height / 2);
      const ratio = nextScale / currentScale;

      const nextPos =
        nextScale <= minScale
          ? { x: 0, y: 0 }
          : {
              x: fx - (fx - positionRef.current.x) * ratio,
              y: fy - (fy - positionRef.current.y) * ratio,
            };

      applyTransform(nextScale, nextPos);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        isPinchingRef.current = true;
        isTouchDraggingRef.current = false;
        setIsInteracting(true);
        lastPinchDistRef.current = getTouchDistance(e.touches[0], e.touches[1]);
        lastPinchMidRef.current = getTouchMidpoint(e.touches[0], e.touches[1]);
      } else if (e.touches.length === 1 && scaleRef.current > minScale) {
        isTouchDraggingRef.current = true;
        isPinchingRef.current = false;
        setIsInteracting(true);
        dragStartRef.current = {
          x: e.touches[0].clientX - positionRef.current.x,
          y: e.touches[0].clientY - positionRef.current.y,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const dist = getTouchDistance(e.touches[0], e.touches[1]);
        const mid = getTouchMidpoint(e.touches[0], e.touches[1]);

        if (!isPinchingRef.current || lastPinchDistRef.current <= 0) {
          isPinchingRef.current = true;
          isTouchDraggingRef.current = false;
          setIsInteracting(true);
          lastPinchDistRef.current = dist;
          lastPinchMidRef.current = mid;
          return;
        }

        const currentScale = scaleRef.current;
        const distRatio = dist / lastPinchDistRef.current;
        const nextScale = clamp(currentScale * distRatio, minScale, maxScale);

        const rect = containerEl.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;

        const fx0 = lastPinchMidRef.current.x - centerX;
        const fy0 = lastPinchMidRef.current.y - centerY;
        const fx1 = mid.x - centerX;
        const fy1 = mid.y - centerY;

        const scaleRatio = nextScale / currentScale;
        const nextPos =
          nextScale <= minScale
            ? { x: 0, y: 0 }
            : {
                x: fx1 - (fx0 - positionRef.current.x) * scaleRatio,
                y: fy1 - (fy0 - positionRef.current.y) * scaleRatio,
              };

        applyTransform(nextScale, nextPos);
        lastPinchDistRef.current = dist;
        lastPinchMidRef.current = mid;
      } else if (e.touches.length === 1 && isTouchDraggingRef.current && scaleRef.current > minScale) {
        e.preventDefault();
        const nextPos = {
          x: e.touches[0].clientX - dragStartRef.current.x,
          y: e.touches[0].clientY - dragStartRef.current.y,
        };
        applyTransform(scaleRef.current, nextPos);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        // Seamlessly hand off from 2-finger pinch to 1-finger pan
        isPinchingRef.current = false;
        lastPinchDistRef.current = 0;
        if (scaleRef.current > minScale) {
          isTouchDraggingRef.current = true;
          dragStartRef.current = {
            x: e.touches[0].clientX - positionRef.current.x,
            y: e.touches[0].clientY - positionRef.current.y,
          };
        } else {
          isTouchDraggingRef.current = false;
          setIsInteracting(false);
        }
      } else if (e.touches.length === 0) {
        isPinchingRef.current = false;
        isTouchDraggingRef.current = false;
        lastPinchDistRef.current = 0;
        setIsInteracting(false);
        // Snap near-1x scale cleanly back to 1x
        if (scaleRef.current < minScale + 0.02) {
          applyTransform(minScale, { x: 0, y: 0 }, true);
        } else if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          flushTransformState();
        }
      }
    };

    // Prevent iOS Safari native pinch-zoom gesture from hijacking the viewport
    const onGesture = (e: Event) => {
      e.preventDefault();
    };

    containerEl.addEventListener('wheel', onWheel, { passive: false });
    containerEl.addEventListener('touchstart', onTouchStart, { passive: false });
    containerEl.addEventListener('touchmove', onTouchMove, { passive: false });
    containerEl.addEventListener('touchend', onTouchEnd);
    containerEl.addEventListener('touchcancel', onTouchEnd);
    containerEl.addEventListener('gesturestart', onGesture, { passive: false } as AddEventListenerOptions);
    containerEl.addEventListener('gesturechange', onGesture, { passive: false } as AddEventListenerOptions);

    return () => {
      containerEl.removeEventListener('wheel', onWheel);
      containerEl.removeEventListener('touchstart', onTouchStart);
      containerEl.removeEventListener('touchmove', onTouchMove);
      containerEl.removeEventListener('touchend', onTouchEnd);
      containerEl.removeEventListener('touchcancel', onTouchEnd);
      containerEl.removeEventListener('gesturestart', onGesture);
      containerEl.removeEventListener('gesturechange', onGesture);
    };
  }, [containerEl, minScale, maxScale, applyTransform, flushTransformState]);

  // Mouse drag handlers for desktop panning
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0 || scaleRef.current <= minScale) return;
      isMouseDraggingRef.current = true;
      setIsInteracting(true);
      dragStartRef.current = {
        x: e.clientX - positionRef.current.x,
        y: e.clientY - positionRef.current.y,
      };
    },
    [minScale]
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!isMouseDraggingRef.current || scaleRef.current <= minScale) return;
      applyTransform(scaleRef.current, {
        x: e.clientX - dragStartRef.current.x,
        y: e.clientY - dragStartRef.current.y,
      });
    },
    [minScale, applyTransform]
  );

  const handleMouseUp = useCallback(() => {
    if (!isMouseDraggingRef.current) return;
    isMouseDraggingRef.current = false;
    setIsInteracting(false);
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      flushTransformState();
    }
  }, [flushTransformState]);

  return {
    containerRef,
    scale,
    position,
    isInteracting,
    resetZoom,
    handleZoomIn,
    handleZoomOut,
    mouseHandlers: {
      onMouseDown: handleMouseDown,
      onMouseMove: handleMouseMove,
      onMouseUp: handleMouseUp,
      onMouseLeave: handleMouseUp,
    },
  };
}
