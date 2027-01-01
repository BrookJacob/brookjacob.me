/**
 * Reusable draggable Source / Output split-wipe handle with keyboard arrow support.
 *
 * When `clipTargetRefs` are supplied, pointer drags mutate DOM `clipPath` and handle
 * `style.left` directly at 60–120 Hz and commit `onSplitChange` only on pointer release
 * so dragging the split bar never triggers studio-wide React re-renders.
 */
import {
  useRef,
  type FC,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

export interface SplitCompareOverlayProps {
  containerRef: RefObject<HTMLDivElement>;
  /** Optional clip-path target wrappers updated directly via DOM refs during active drags. */
  clipTargetRefs?: ReadonlyArray<RefObject<HTMLDivElement | null>>;
  splitPercent: number;
  leftLabel?: string;
  rightLabel?: string;
  onSplitChange: (pct: number) => void;
}

export const SplitCompareOverlay: FC<SplitCompareOverlayProps> = ({
  containerRef,
  clipTargetRefs,
  splitPercent,
  leftLabel = 'Source',
  rightLabel = 'Output',
  onSplitChange,
}) => {
  const handleRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const livePctRef = useRef(splitPercent);
  const cachedRectRef = useRef<DOMRect | null>(null);

  if (!draggingRef.current) {
    livePctRef.current = splitPercent;
  }

  const applyLivePct = (pct: number) => {
    livePctRef.current = pct;
    if (clipTargetRefs && clipTargetRefs.length > 0) {
      const clip = `inset(0 0 0 ${pct}%)`;
      for (let i = 0; i < clipTargetRefs.length; i++) {
        const node = clipTargetRefs[i].current;
        if (node) node.style.clipPath = clip;
      }
      const handle = handleRef.current;
      if (handle) {
        handle.style.left = `${pct}%`;
        handle.setAttribute('aria-valuenow', String(Math.round(pct)));
      }
    } else {
      onSplitChange(pct);
    }
  };

  const updateFromClientX = (clientX: number) => {
    const rect = cachedRectRef.current ?? containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = Math.max(5, Math.min(95, ((clientX - rect.left) / rect.width) * 100));
    applyLivePct(pct);
  };

  const handleDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    cachedRectRef.current = containerRef.current?.getBoundingClientRect() ?? null;
    updateFromClientX(e.clientX);
  };

  const handleMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    updateFromClientX(e.clientX);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    draggingRef.current = false;
    cachedRectRef.current = null;
    if (clipTargetRefs && clipTargetRefs.length > 0) {
      onSplitChange(livePctRef.current);
    }
  };

  return (
    <>
      <span className="absolute bottom-2 left-2 z-10 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono uppercase pointer-events-none">
        {leftLabel}
      </span>
      <span className="absolute bottom-2 right-2 z-10 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono uppercase pointer-events-none">
        {rightLabel}
      </span>
      <div
        ref={handleRef}
        role="slider"
        tabIndex={0}
        aria-label="Split comparison divider"
        aria-valuemin={5}
        aria-valuemax={95}
        aria-valuenow={Math.round(splitPercent)}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onSplitChange(Math.max(5, splitPercent - 5));
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            onSplitChange(Math.min(95, splitPercent + 5));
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
  );
};
