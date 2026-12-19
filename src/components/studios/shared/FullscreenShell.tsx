/**
 * FullscreenShell
 *
 * Keeps a studio workspace (and its live <canvas> pixel buffers) mounted in a
 * single DOM subtree. Inline mode locks the studio to 80dvh inside the page;
 * fullscreen mode expands the same node to cover the viewport, saves/restores
 * scroll position, marks ancestor siblings inert so focus/screen-readers stay
 * inside the overlay, and returns focus to the fullscreen toggle on exit.
 */
import { useEffect, useRef, type FC, type ReactNode, type RefObject } from 'react';

export interface FullscreenShellProps {
  isFullscreen: boolean;
  /** Accessible title used for inline and fullscreen dialog aria-label attributes. */
  studioTitle?: string;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  onElementChange?: (el: HTMLDivElement | null) => void;
  children: ReactNode;
}

export const FullscreenShell: FC<FullscreenShellProps> = ({
  isFullscreen,
  studioTitle = 'Quantization Studio',
  returnFocusRef,
  onElementChange,
  children,
}) => {
  const shellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onElementChange?.(shellRef.current);
    return () => onElementChange?.(null);
  }, [onElementChange]);
  const savedScrollRef = useRef<number | null>(null);
  const wasFullscreenRef = useRef<boolean>(false);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;

    if (isFullscreen) {
      wasFullscreenRef.current = true;
      savedScrollRef.current = window.scrollY;

      // Mark every sibling outside the shell path up to <body> as inert so
      // Tab navigation and screen readers remain scoped to the fullscreen dialog.
      const modified: HTMLElement[] = [];
      let current: HTMLElement | null = shell;
      while (current && current.parentElement && current !== document.body) {
        const parentEl: HTMLElement = current.parentElement;
        for (const child of Array.from(parentEl.children)) {
          if (child === current || !(child instanceof HTMLElement)) continue;
          if (!child.inert) {
            child.inert = true;
            modified.push(child);
          }
        }
        current = parentEl;
      }

      // Move focus to the fullscreen toggle inside the shell if focus is outside
      const active = document.activeElement;
      if (!active || !shell.contains(active)) {
        window.requestAnimationFrame(() => returnFocusRef?.current?.focus());
      }

      return () => {
        for (const el of modified) {
          el.inert = false;
        }
      };
    }

    if (wasFullscreenRef.current) {
      wasFullscreenRef.current = false;
      const savedY = savedScrollRef.current;
      savedScrollRef.current = null;
      if (savedY !== null) {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, behavior: 'auto' });
          returnFocusRef?.current?.focus({ preventScroll: true });
        });
      }
    }
  }, [isFullscreen, returnFocusRef]);

  return (
    <div
      ref={shellRef}
      role={isFullscreen ? 'dialog' : undefined}
      aria-modal={isFullscreen ? true : undefined}
      aria-label={isFullscreen ? `${studioTitle} (Full Screen)` : studioTitle}
      style={isFullscreen ? { overscrollBehavior: 'contain' } : undefined}
      className={`@container/studio flex flex-col bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-sans overflow-hidden min-w-0 ${
        isFullscreen
          ? 'fixed inset-0 z-50 h-dvh w-dvw rounded-none border-0 m-0'
          : 'relative w-full max-w-full h-[80dvh] min-h-[480px] max-h-[80dvh] border border-paper-border dark:border-carbon-border rounded-xl shadow-md my-6'
      }`}
    >
      {children}
    </div>
  );
};
