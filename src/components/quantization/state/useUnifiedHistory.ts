/**
 * Interleaves studio snapshot history (settings/inks) with pixel edit history
 * so Undo/Redo walks both stacks in chronological order.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { EditHistory, type EditDiff } from '../../../lib/history';

type TimelineKind = 'edit' | 'studio';

export interface UseUnifiedHistoryParams {
  studioPastLength: number;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  clearStudioFuture: () => void;
  imageVersion: number;
  /** Shared flag (owned by the caller) set before programmatic snapshot updates that must not create an undo step. */
  isUndoingRedoingRef: MutableRefObject<boolean>;
  ensureEditLayer: () => Uint8Array | null;
  triggerFastRepaint: () => void;
  commitEditStats: () => void;
  announce: (msg: string) => void;
}

export interface UnifiedHistory {
  editHistoryRef: MutableRefObject<EditHistory>;
  editHistoryVersion: number;
  pushEditDiff: (diff: EditDiff) => void;
  handleUnifiedUndo: () => void;
  handleUnifiedRedo: () => void;
  effectiveCanUndo: boolean;
  effectiveCanRedo: boolean;
}

export const useUnifiedHistory = ({
  studioPastLength,
  canUndo,
  canRedo,
  undo,
  redo,
  clearStudioFuture,
  imageVersion,
  isUndoingRedoingRef,
  ensureEditLayer,
  triggerFastRepaint,
  commitEditStats,
  announce,
}: UseUnifiedHistoryParams): UnifiedHistory => {
  const [editHistoryVersion, setEditHistoryVersion] = useState<number>(0);
  const editHistoryRef = useRef<EditHistory>(new EditHistory());
  const undoTimelineRef = useRef<TimelineKind[]>([]);
  const redoTimelineRef = useRef<TimelineKind[]>([]);
  const prevStudioPastLenRef = useRef<number>(0);

  // Track chronological studio snapshot pushes so Undo/Redo interleaves edits & settings accurately
  useEffect(() => {
    const prevLen = prevStudioPastLenRef.current;
    prevStudioPastLenRef.current = studioPastLength;

    if (isUndoingRedoingRef.current) {
      isUndoingRedoingRef.current = false;
      return;
    }

    if (studioPastLength > prevLen) {
      undoTimelineRef.current.push('studio');
      redoTimelineRef.current = [];
      editHistoryRef.current.clearRedo();
      setEditHistoryVersion((v) => v + 1);
    }
  }, [studioPastLength]);

  // Reset pixel edit history when a new image is loaded
  useEffect(() => {
    editHistoryRef.current.clear();
    undoTimelineRef.current = undoTimelineRef.current.filter((k) => k !== 'edit');
    redoTimelineRef.current = redoTimelineRef.current.filter((k) => k !== 'edit');
    setEditHistoryVersion((v) => v + 1);
  }, [imageVersion]);

  const pushEditDiff = useCallback(
    (diff: EditDiff) => {
      if (diff.indices.length === 0) return;
      editHistoryRef.current.push(diff);
      undoTimelineRef.current.push('edit');
      redoTimelineRef.current = [];
      clearStudioFuture();
      setEditHistoryVersion((v) => v + 1);
    },
    [clearStudioFuture]
  );

  /** Apply one edit undo/redo step; returns true if it succeeded. */
  const stepEdit = useCallback(
    (direction: 'undo' | 'redo'): boolean => {
      const layer = ensureEditLayer();
      if (!layer) return false;
      if (direction === 'undo') {
        editHistoryRef.current.undo(layer);
        redoTimelineRef.current.push('edit');
      } else {
        editHistoryRef.current.redo(layer);
        undoTimelineRef.current.push('edit');
      }
      setEditHistoryVersion((v) => v + 1);
      triggerFastRepaint();
      commitEditStats();
      announce(direction === 'undo' ? 'Undid paint edit' : 'Redid paint edit');
      return true;
    },
    [announce, commitEditStats, ensureEditLayer, triggerFastRepaint]
  );

  const handleUnifiedUndo = useCallback(() => {
    const timeline = undoTimelineRef.current;
    while (timeline.length > 0) {
      const kind = timeline.pop()!;
      if (kind === 'edit' && editHistoryRef.current.canUndo && stepEdit('undo')) return;
      if (kind === 'studio' && canUndo) {
        isUndoingRedoingRef.current = true;
        redoTimelineRef.current.push('studio');
        undo();
        announce('Undid studio change');
        return;
      }
    }

    // Fallback if either stack still has entries
    if (editHistoryRef.current.canUndo && stepEdit('undo')) return;
    if (canUndo) {
      isUndoingRedoingRef.current = true;
      redoTimelineRef.current.push('studio');
      undo();
      announce('Undid studio change');
    }
  }, [announce, canUndo, stepEdit, undo]);

  const handleUnifiedRedo = useCallback(() => {
    const timeline = redoTimelineRef.current;
    while (timeline.length > 0) {
      const kind = timeline.pop()!;
      if (kind === 'edit' && editHistoryRef.current.canRedo && stepEdit('redo')) return;
      if (kind === 'studio' && canRedo) {
        isUndoingRedoingRef.current = true;
        undoTimelineRef.current.push('studio');
        redo();
        announce('Redid studio change');
        return;
      }
    }

    // Fallback if either stack still has entries
    if (editHistoryRef.current.canRedo && stepEdit('redo')) return;
    if (canRedo) {
      isUndoingRedoingRef.current = true;
      undoTimelineRef.current.push('studio');
      redo();
      announce('Redid studio change');
    }
  }, [announce, canRedo, redo, stepEdit]);

  return {
    editHistoryRef,
    editHistoryVersion,
    pushEditDiff,
    handleUnifiedUndo,
    handleUnifiedRedo,
    effectiveCanUndo: editHistoryRef.current.canUndo || canUndo,
    effectiveCanRedo: editHistoryRef.current.canRedo || canRedo,
  };
};
