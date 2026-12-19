/**
 * useContainerCompact
 *
 * Watches the studio shell container's inline width via ResizeObserver so JS
 * behaviors (BottomSheet detents, popover placement) match the exact CSS
 * `@2xl/studio` (42rem = 672px) container query breakpoint.
 */
import { useEffect, useState } from 'react';

export const COMPACT_BREAKPOINT_PX = 672;

export function useContainerCompact(element: HTMLElement | null): boolean {
  const [isCompact, setIsCompact] = useState<boolean>(false);

  useEffect(() => {
    if (!element) return;

    const check = () => {
      const w = element.clientWidth;
      if (w > 0) {
        setIsCompact(w < COMPACT_BREAKPOINT_PX);
      }
    };
    check();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(check);
      ro.observe(element);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [element]);

  return isCompact;
}
