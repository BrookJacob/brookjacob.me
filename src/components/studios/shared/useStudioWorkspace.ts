/**
 * Shared Studio Workspace State & Keyboard Shortcut Hook
 *
 * Consolidates the identical shell state (Simple/Pro mode, Compare mode,
 * active tool rail, fullscreen, dialogs, zoom/split, image transforms, toast
 * notices, and global keyboard shortcuts) across all StudioShell studios.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  isDefaultImageTransforms,
  summarizeImageTransforms,
  type ImageTransforms,
} from '../../../lib/imageTransforms';
import type { CanvasViewportHandle } from './types';
import type { BoilerplateStudioMode } from './StudioHeader';
import type { StudioNotice } from './StudioToastHost';
import type { BoilerplateCompareMode } from './StudioViewHeader';
import { useContainerCompact } from './useContainerCompact';

export interface UseStudioWorkspaceOptions {
  initialStudioMode?: BoilerplateStudioMode;
  onUndo: () => void;
  onRedo: () => void;
  /** Optional handler for extra studio-specific single-key shortcuts (e.g. 'm', 'f'). */
  onExtraKey?: (key: string, e: KeyboardEvent) => void;
}

export function useStudioWorkspace({
  initialStudioMode = 'pro',
  onUndo,
  onRedo,
  onExtraKey,
}: UseStudioWorkspaceOptions) {
  const [studioMode, setStudioMode] = useState<BoilerplateStudioMode>(initialStudioMode);
  const [compareMode, setCompareMode] = useState<BoilerplateCompareMode>('output');
  const [activeRailTool, setActiveRailTool] = useState<string>('pan');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isImageEditorOpen, setIsImageEditorOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isPixelatedZoom, setIsPixelatedZoom] = useState(false);
  const [viewportZoom, setViewportZoom] = useState(1);
  const [splitPercent, setSplitPercent] = useState(50);
  const [shellEl, setShellEl] = useState<HTMLDivElement | null>(null);
  const [notices, setNotices] = useState<StudioNotice[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [imageTransforms, setImageTransforms] = useState<ImageTransforms>(DEFAULT_IMAGE_TRANSFORMS);

  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const viewportApiRef = useRef<CanvasViewportHandle | null>(null);
  const innerStageRef = useRef<HTMLDivElement>(null);
  const noticeIdRef = useRef(1);

  const isCompact = useContainerCompact(shellEl);

  const notify = useCallback(
    (
      message: string,
      variant: StudioNotice['variant'] = 'info',
      action?: { label: string; onAction: () => void }
    ) => {
      const id = noticeIdRef.current++;
      setNotices((prev) => [
        ...prev.slice(-2),
        { id, message, variant, actionLabel: action?.label, onAction: action?.onAction },
      ]);
      setLiveAnnouncement(message);
    },
    []
  );

  const dismissNotice = useCallback((id: number) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const imageTransformsSummary = useMemo(
    () => summarizeImageTransforms(imageTransforms),
    [imageTransforms]
  );

  const handleApplyImageTransforms = useCallback(
    (next: ImageTransforms) => {
      setImageTransforms(next);
      viewportApiRef.current?.resetZoom();
      const summary = summarizeImageTransforms(next);
      notify(summary ? `Applied image edits: ${summary}.` : 'Restored original uncropped image.', 'info');
    },
    [notify]
  );

  const imageTransformsRef = useRef(imageTransforms);
  imageTransformsRef.current = imageTransforms;

  const handleResetImageTransforms = useCallback(() => {
    if (isDefaultImageTransforms(imageTransformsRef.current)) return;
    setImageTransforms(DEFAULT_IMAGE_TRANSFORMS);
    viewportApiRef.current?.resetZoom();
    notify('Reset image crop and edits.', 'info');
  }, [notify]);

  // Keep mutable shortcut handlers & modal flags in a ref so the global keydown listener attaches once
  const shortcutStateRef = useRef({
    isFullscreen,
    isExportOpen,
    isImageEditorOpen,
    isShortcutsOpen,
    onUndo,
    onRedo,
    onExtraKey,
  });
  shortcutStateRef.current = {
    isFullscreen,
    isExportOpen,
    isImageEditorOpen,
    isShortcutsOpen,
    onUndo,
    onRedo,
    onExtraKey,
  };

  // Unified global keyboard shortcuts (Undo/Redo, V, Z, +, -, 0, ?, Esc, plus studio extras)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = shortcutStateRef.current;
      if (s.isExportOpen || s.isImageEditorOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          s.onUndo();
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          s.onRedo();
          return;
        }
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((v) => !v);
      } else if (e.key === 'Escape') {
        if (s.isShortcutsOpen) setIsShortcutsOpen(false);
        else if (s.isFullscreen) setIsFullscreen(false);
      } else if (key === 'v') {
        setActiveRailTool('pan');
      } else if (key === 'z') {
        setActiveRailTool('zoom');
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        viewportApiRef.current?.zoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        viewportApiRef.current?.zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        viewportApiRef.current?.resetZoom();
      } else {
        s.onExtraKey?.(key, e);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return useMemo(
    () => ({
      studioMode,
      setStudioMode,
      compareMode,
      setCompareMode,
      activeRailTool,
      setActiveRailTool,
      isFullscreen,
      setIsFullscreen,
      isExportOpen,
      setIsExportOpen,
      isImageEditorOpen,
      setIsImageEditorOpen,
      isShortcutsOpen,
      setIsShortcutsOpen,
      isPixelatedZoom,
      setIsPixelatedZoom,
      viewportZoom,
      setViewportZoom,
      splitPercent,
      setSplitPercent,
      shellEl,
      setShellEl,
      isCompact,
      notices,
      notify,
      dismissNotice,
      liveAnnouncement,
      setLiveAnnouncement,
      imageTransforms,
      setImageTransforms,
      imageTransformsSummary,
      handleApplyImageTransforms,
      handleResetImageTransforms,
      fullscreenButtonRef,
      viewportApiRef,
      innerStageRef,
    }),
    [
      studioMode,
      compareMode,
      activeRailTool,
      isFullscreen,
      isExportOpen,
      isImageEditorOpen,
      isShortcutsOpen,
      isPixelatedZoom,
      viewportZoom,
      splitPercent,
      shellEl,
      isCompact,
      notices,
      notify,
      dismissNotice,
      liveAnnouncement,
      imageTransforms,
      imageTransformsSummary,
      handleApplyImageTransforms,
      handleResetImageTransforms,
    ]
  );
}
