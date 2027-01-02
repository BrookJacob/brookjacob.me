/**
 * Composable Boilerplate StudioShell
 *
 * Wraps any interactive studio with:
 * - FullscreenShell (80dvh inline / fixed viewport fullscreen + inert siblings + focus return)
 * - Radix Toast.Provider + StudioToastHost + aria-live polite status region
 * - Drag-and-drop image upload overlay
 * - Clipboard image paste (Ctrl/Cmd+V)
 * - Keyboard shortcut cheat-sheet dialog (? key)
 * - Optional one-time CoachMarks slot
 */
import {
  useEffect,
  useState,
  type DragEvent,
  type FC,
  type ReactNode,
  type RefObject,
} from 'react';
import * as Toast from '@radix-ui/react-toast';
import { FullscreenShell } from './FullscreenShell';
import { StudioToastHost, type StudioNotice } from './StudioToastHost';
import { StudioShortcutsDialog, type StudioShortcutItem } from './StudioShortcutsDialog';
import { StudioToolRail, type StudioToolRailConfig } from './StudioToolRail';

export interface StudioShellProps {
  studioTitle: string;
  isFullscreen: boolean;
  returnFocusRef: RefObject<HTMLButtonElement>;
  onElementChange?: (el: HTMLDivElement | null) => void;
  liveAnnouncement: string;
  notices: ReadonlyArray<StudioNotice>;
  onDismissNotice: (id: number) => void;
  /** Optional drag-and-drop & clipboard paste handler receiving an image File. */
  onImageFile?: (file: File) => void;
  /** Keyboard shortcuts dialog state & list (`?` key). */
  shortcuts?: ReadonlyArray<StudioShortcutItem>;
  isShortcutsOpen?: boolean;
  onShortcutsOpenChange?: (open: boolean) => void;
  header: ReactNode;
  /** Standardized responsive tool rail config (renders desktop left rail + mobile bottom rail automatically). */
  toolRail?: StudioToolRailConfig;
  /** Optional custom desktop tool rail override (legacy). */
  toolRailDesktop?: ReactNode;
  /** Optional custom mobile tool rail override (legacy). */
  toolRailMobile?: ReactNode;
  stage: ReactNode;
  inspector: ReactNode;
  overlays?: ReactNode;
}

export const StudioShell: FC<StudioShellProps> = ({
  studioTitle,
  isFullscreen,
  returnFocusRef,
  onElementChange,
  liveAnnouncement,
  notices,
  onDismissNotice,
  onImageFile,
  shortcuts = [],
  isShortcutsOpen = false,
  onShortcutsOpenChange,
  header,
  toolRail,
  toolRailDesktop,
  toolRailMobile,
  stage,
  inspector,
  overlays,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);

  // Clipboard image paste (Ctrl/Cmd+V)
  useEffect(() => {
    if (!onImageFile) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            onImageFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onImageFile]);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!onImageFile) return;
    if (Array.from(e.dataTransfer.types).includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!onImageFile) return;
    e.preventDefault();
    setIsDragOver(false);
    const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
    if (file) {
      onImageFile(file);
    }
  };

  return (
    <Toast.Provider swipeDirection="right" duration={5000}>
      <FullscreenShell
        isFullscreen={isFullscreen}
        studioTitle={studioTitle}
        returnFocusRef={returnFocusRef}
        onElementChange={onElementChange}
      >
        <p role="status" aria-live="polite" className="sr-only">
          {liveAnnouncement}
        </p>

        {header}
        {overlays}

        {onShortcutsOpenChange && shortcuts.length > 0 && (
          <StudioShortcutsDialog
            open={isShortcutsOpen}
            onOpenChange={onShortcutsOpenChange}
            studioTitle={studioTitle}
            shortcuts={shortcuts}
          />
        )}

        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className="relative flex-1 min-h-0 flex flex-col @2xl/studio:flex-row overflow-hidden min-w-0"
        >
          {toolRail ? <StudioToolRail orientation="vertical" {...toolRail} /> : toolRailDesktop}
          {stage}
          {inspector}

          {isDragOver && (
            <div className="pointer-events-none absolute inset-2 z-40 rounded-xl border-2 border-dashed border-paper-accent dark:border-carbon-accent bg-paper-bg/85 dark:bg-carbon-bg/85 backdrop-blur-xs flex items-center justify-center">
              <div className="text-center space-y-1">
                <p className="font-serif text-lg font-bold text-paper-text dark:text-carbon-text m-0">
                  Drop image to load
                </p>
                <p className="text-xs font-mono text-paper-muted dark:text-carbon-muted m-0">
                  PNG, JPEG, WebP, GIF, or BMP
                </p>
              </div>
            </div>
          )}
        </div>

        {toolRail ? <StudioToolRail orientation="horizontal" {...toolRail} /> : toolRailMobile}
        <StudioToastHost notices={notices} onDismiss={onDismissNotice} />
      </FullscreenShell>
    </Toast.Provider>
  );
};
