import { describe, it, expect } from 'vitest';
import {
  createEditDiff,
  EditHistory,
  finalizeStrokeDiff,
} from '../history';
import { stampBrushSegment, type StrokeRecorder } from '../labels';

describe('EditHistory (sparse diff undo/redo & memory cap)', () => {
  it('restores exact editLayer arrays across multiple undo/redo round trips', () => {
    const w = 30;
    const h = 30;
    const editLayer = new Uint8Array(w * h);
    const history = new EditHistory();

    const snapshot0 = new Uint8Array(editLayer);

    // Stroke 1
    const rec1: StrokeRecorder = { originalValues: new Map(), newValue: 2 };
    stampBrushSegment(editLayer, w, h, 4, 4, 14, 14, 6, 2, rec1);
    const diff1 = finalizeStrokeDiff(rec1, editLayer, 'stroke 1')!;
    history.push(diff1);
    const snapshot1 = new Uint8Array(editLayer);

    // Stroke 2 overlapping Stroke 1
    const rec2: StrokeRecorder = { originalValues: new Map(), newValue: 4 };
    stampBrushSegment(editLayer, w, h, 8, 8, 22, 10, 8, 4, rec2);
    const diff2 = finalizeStrokeDiff(rec2, editLayer, 'stroke 2')!;
    history.push(diff2);
    const snapshot2 = new Uint8Array(editLayer);

    // Undo stroke 2 -> matches snapshot1 exactly
    history.undo(editLayer);
    expect(editLayer).toEqual(snapshot1);

    // Undo stroke 1 -> matches snapshot0 exactly
    history.undo(editLayer);
    expect(editLayer).toEqual(snapshot0);
    expect(history.canUndo).toBe(false);

    // Redo stroke 1 -> matches snapshot1
    history.redo(editLayer);
    expect(editLayer).toEqual(snapshot1);

    // Redo stroke 2 -> matches snapshot2
    history.redo(editLayer);
    expect(editLayer).toEqual(snapshot2);
    expect(history.canRedo).toBe(false);
  });

  it('evicts oldest entries when exceeding maxBytes', () => {
    // 100 pixels = 100 * (4 + 1 + 1) = 600 bytes per diff
    const history = new EditHistory(1300);
    for (let k = 0; k < 5; k++) {
      const idx = new Uint32Array(100);
      const oldV = new Uint8Array(100);
      const newV = new Uint8Array(100).fill(k + 1);
      history.push(createEditDiff(idx, oldV, newV));
    }
    expect(history.byteUsage).toBeLessThanOrEqual(1300);
    expect(history.undoCount).toBe(2);
  });
});
