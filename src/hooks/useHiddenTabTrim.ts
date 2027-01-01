/**
 * Schedules a one-shot memory trim callback after the browser tab stays hidden
 * for `delayMs` (default 20s). Releasing rebuildable worker scratch caches
 * while backgrounded reduces idle RAM so browser Memory Saver / Sleeping Tabs
 * are far less likely to discard studio tabs—while keeping live main-thread
 * results intact so returning to a live tab triggers zero recalculation.
 */
import { useEffect, useRef } from 'react';

export const DEFAULT_HIDDEN_TAB_TRIM_DELAY_MS = 20_000;

export function useHiddenTabTrim(
  onTrim: () => void,
  delayMs: number = DEFAULT_HIDDEN_TAB_TRIM_DELAY_MS
): void {
  const onTrimRef = useRef(onTrim);
  onTrimRef.current = onTrim;

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    let timer: number | null = null;

    const cancelTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleTrim = () => {
      cancelTimer();
      timer = window.setTimeout(() => {
        timer = null;
        if (document.visibilityState === 'hidden') {
          onTrimRef.current();
        }
      }, delayMs);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        scheduleTrim();
      } else {
        cancelTimer();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      cancelTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [delayMs]);
}
