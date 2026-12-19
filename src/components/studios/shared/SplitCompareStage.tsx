/**
 * Reusable draggable Source / Output split-wipe handle with keyboard arrow support.
 */
import { useState, type FC, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

export interface SplitCompareOverlayProps {
  containerRef: RefObject<HTMLDivElement>;
  splitPercent: number;
  leftLabel?: string;
  rightLabel?: string;
  onSplitChange: (pct: number) => void;
}

export const SplitCompareOverlay: FC<SplitCompareOverlayProps> = ({
  containerRef,
  splitPercent,
  leftLabel = 'Source',
  rightLabel = 'Output',
  onSplitChange,
}) => {
  const [isDragging, setIsDragging] = useState(false);

  const updateFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    onSplitChange(Math.max(5, Math.min(95, ((clientX - rect.left) / rect.width) * 100)));
  };

  const handleDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    updateFromClientX(e.clientX);
  };

  const handleMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    e.stopPropagation();
    updateFromClientX(e.clientX);
  };

  const handleUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    e.stopPropagation();
    setIsDragging(false);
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
        role="slider"
        tabIndex={0}
        aria-label="Split comparison divider"
        aria-valuemin={5}
        aria-valuemax={95}
        aria-valuenow={Math.round(splitPercent)}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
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
