import { useState, useRef, useEffect, useId, type FC } from 'react';
import { HELP_TEXT, type HelpTopicId } from '../../lib/helpText';

export interface HelpTipProps {
  topic: HelpTopicId;
  className?: string;
}

/**
 * Accessible contextual help toggletip.
 * - Keyboard focusable button with `aria-describedby` and `aria-expanded`
 * - Tap-friendly on touch, click toggles open, Esc or outside click dismisses
 * - Respects `prefers-reduced-motion`
 */
export const HelpTip: FC<HelpTipProps> = ({ topic, className = '' }) => {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const containerRef = useRef<HTMLSpanElement>(null);
  const entry = HELP_TEXT[topic];

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  if (!entry) return null;

  return (
    <span ref={containerRef} className={`relative inline-flex items-center ${className}`}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`Help: ${entry.label}`}
        aria-expanded={open}
        aria-describedby={tipId}
        className="w-4 h-4 rounded-full border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-bold leading-none text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:border-blue-500 inline-flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 transition-colors motion-reduce:transition-none shrink-0"
      >
        ?
      </button>

      <span
        id={tipId}
        role="tooltip"
        className={`absolute z-50 left-1/2 -translate-x-1/2 bottom-full mb-1.5 w-60 max-w-[80vw] p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-lg text-[11px] font-normal leading-snug text-left pointer-events-auto transition-opacity motion-reduce:transition-none ${
          open ? 'opacity-100 visible' : 'opacity-0 invisible pointer-events-none'
        }`}
      >
        <span className="block font-semibold text-paper-text dark:text-carbon-text mb-0.5">
          {entry.label}
        </span>
        <span className="block text-paper-muted dark:text-carbon-muted">{entry.body}</span>
      </span>
    </span>
  );
};
