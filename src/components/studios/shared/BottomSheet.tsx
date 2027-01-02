/**
 * BottomSheet
 *
 * Procreate/Lightroom-style swipe-up inspector sheet for compact containers
 * (< @2xl/studio). Supports three snap detents (`peek`, `half`, `full`), smooth
 * pointer drag with velocity snapping, tap-to-cycle handle with keyboard arrow
 * control, and click-outside scrim when expanded to `full`.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

export type SheetSnap = 'peek' | 'half' | 'full';

export const SHEET_PEEK_PX = 56;
const HALF_FRACTION = 0.52;
const FULL_FRACTION = 0.92;
const VELOCITY_THRESHOLD = 0.45; // px/ms flick threshold

export interface BottomSheetProps {
  snap: SheetSnap;
  onSnapChange: (snap: SheetSnap) => void;
  summary: ReactNode;
  quickActions?: ReactNode;
  children: ReactNode;
}

const getDetentHeight = (snap: SheetSnap, containerHeight: number): number => {
  const safeH = Math.max(containerHeight, 260);
  if (snap === 'peek') return SHEET_PEEK_PX;
  if (snap === 'half') return Math.max(SHEET_PEEK_PX + 100, Math.round(safeH * HALF_FRACTION));
  return Math.max(SHEET_PEEK_PX + 160, Math.round(safeH * FULL_FRACTION));
};

const cycleSnap = (snap: SheetSnap): SheetSnap =>
  snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'peek';

export const BottomSheet: FC<BottomSheetProps> = ({
  snap,
  onSnapChange,
  summary,
  quickActions,
  children,
}) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const handledByPointerRef = useRef<boolean>(false);
  const [parentHeight, setParentHeight] = useState<number>(480);
  const [dragHeight, setDragHeight] = useState<number | null>(null);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startY: number;
    startHeight: number;
    lastY: number;
    lastTime: number;
    velocity: number;
  } | null>(null);

  // Measure the workspace container height so half/full detents scale accurately
  useEffect(() => {
    const parent = sheetRef.current?.parentElement;
    if (!parent) return;

    const update = () => {
      if (parent.clientHeight > 0) {
        setParentHeight(parent.clientHeight);
      }
    };
    update();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(parent);
      return () => ro.disconnect();
    }
  }, []);

  const targetHeight = getDetentHeight(snap, parentHeight);
  const maxH = getDetentHeight('full', parentHeight);
  const currentHeight = dragHeight ?? targetHeight;
  const isDragging = dragHeight !== null;
  const isOpen = snap !== 'peek';

  // Keep collapsed peek content truly inert so hidden controls cannot receive Tab focus
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    el.inert = !isOpen;
  }, [isOpen]);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      const now = performance.now();
      dragRef.current = {
        active: true,
        moved: false,
        pointerId: e.pointerId,
        startY: e.clientY,
        startHeight: targetHeight,
        lastY: e.clientY,
        lastTime: now,
        velocity: 0,
      };
    },
    [targetHeight]
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag || !drag.active || drag.pointerId !== e.pointerId) return;

      const deltaY = drag.startY - e.clientY;
      if (Math.abs(deltaY) > 4) drag.moved = true;

      const now = performance.now();
      const dt = Math.max(1, now - drag.lastTime);
      drag.velocity = (drag.lastY - e.clientY) / dt; // positive = dragging upward
      drag.lastY = e.clientY;
      drag.lastTime = now;

      const clamped = Math.max(SHEET_PEEK_PX, Math.min(maxH, drag.startHeight + deltaY));
      setDragHeight(clamped);
    },
    [maxH]
  );

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag || !drag.active || drag.pointerId !== e.pointerId) return;
      dragRef.current = null;

      if (!drag.moved) {
        handledByPointerRef.current = true;
        setDragHeight(null);
        onSnapChange(cycleSnap(snap));
        return;
      }

      const finalH = dragHeight ?? targetHeight;
      const v = drag.velocity;
      setDragHeight(null);

      // Flick gesture wins over distance snapping
      if (v > VELOCITY_THRESHOLD) {
        onSnapChange(snap === 'peek' ? 'half' : 'full');
        return;
      }
      if (v < -VELOCITY_THRESHOLD) {
        onSnapChange(snap === 'full' ? 'half' : 'peek');
        return;
      }

      const detents: SheetSnap[] = ['peek', 'half', 'full'];
      let best: SheetSnap = 'peek';
      let bestDist = Infinity;
      for (const d of detents) {
        const dist = Math.abs(finalH - getDetentHeight(d, parentHeight));
        if (dist < bestDist) {
          bestDist = dist;
          best = d;
        }
      }
      onSnapChange(best);
    },
    [dragHeight, onSnapChange, parentHeight, snap, targetHeight]
  );

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      onSnapChange(snap === 'peek' ? 'half' : 'full');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onSnapChange(snap === 'full' ? 'half' : 'peek');
    } else if (e.key === 'Home') {
      e.preventDefault();
      onSnapChange('peek');
    } else if (e.key === 'End') {
      e.preventDefault();
      onSnapChange('full');
    }
  };

  return (
    <>
      {/* Subtle scrim only when sheet is at full detent so tapping outside collapses */}
      {snap === 'full' && (
        <div
          aria-hidden="true"
          onClick={() => onSnapChange('peek')}
          className="absolute inset-0 z-10 bg-black/25 transition-opacity motion-reduce:transition-none"
        />
      )}

      <div
        ref={sheetRef}
        style={{ height: `${currentHeight}px` }}
        className={`absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-2xl border-t border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-[0_-8px_24px_-8px_rgba(0,0,0,0.2)] overflow-hidden ${
          isDragging ? '' : 'transition-[height] duration-200 ease-out motion-reduce:transition-none'
        }`}
      >
        {/* Drag handle + summary row */}
        <div className="flex items-center justify-between gap-2 px-3 min-h-[56px] shrink-0 border-b border-paper-border/60 dark:border-carbon-border/60">
          <button
            type="button"
            aria-expanded={isOpen}
            aria-label={`Inspector sheet (${snap}). Tap or drag up/down to resize.`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onClick={() => {
              if (handledByPointerRef.current) {
                handledByPointerRef.current = false;
                return;
              }
              onSnapChange(cycleSnap(snap));
            }}
            onKeyDown={handleKeyDown}
            style={{ touchAction: 'none' }}
            className="flex-1 min-w-0 flex flex-col items-start justify-center gap-1 py-2 text-left cursor-ns-resize select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent rounded-md"
          >
            <span
              aria-hidden="true"
              className="self-center sm:self-start w-9 h-1 rounded-full bg-paper-muted/45 dark:bg-carbon-muted/45"
            />
            <span className="w-full flex items-center gap-2 text-xs font-semibold text-paper-text dark:text-carbon-text truncate">
              {summary}
            </span>
          </button>

          {quickActions && (
            <div className="flex items-center gap-1 min-w-0 max-w-[70%] shrink-0">
              {quickActions}
            </div>
          )}
        </div>

        {/* Sheet scrollable content (stays mounted so state/scroll never reset) */}
        <div
          ref={contentRef}
          aria-hidden={!isOpen}
          className={`flex-1 min-h-0 flex flex-col overflow-hidden ${
            isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
          } transition-opacity duration-150 motion-reduce:transition-none`}
        >
          {children}
        </div>
      </div>
    </>
  );
};
