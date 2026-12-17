import type { StrokeRecorder } from './labels';

export interface EditDiff {
  indices: Uint32Array;
  oldValues: Uint8Array;
  newValues: Uint8Array;
  byteSize: number;
  label?: string;
}

export const DEFAULT_MAX_HISTORY_BYTES = 20 * 1024 * 1024; // ~20 MB

export const createEditDiff = (
  indices: Uint32Array,
  oldValues: Uint8Array,
  newValues: Uint8Array,
  label?: string
): EditDiff => ({
  indices,
  oldValues,
  newValues,
  byteSize: indices.byteLength + oldValues.byteLength + newValues.byteLength,
  label,
});

export const finalizeStrokeDiff = (
  recorder: StrokeRecorder,
  editLayer: Uint8Array,
  label?: string
): EditDiff | null => {
  const count = recorder.originalValues.size;
  if (count === 0) return null;

  const indices = new Uint32Array(count);
  const oldValues = new Uint8Array(count);
  const newValues = new Uint8Array(count);

  let i = 0;
  for (const [p, oldVal] of recorder.originalValues.entries()) {
    indices[i] = p;
    oldValues[i] = oldVal;
    newValues[i] = editLayer[p];
    i++;
  }

  return createEditDiff(indices, oldValues, newValues, label);
};

export const applyEditDiff = (editLayer: Uint8Array, diff: EditDiff): void => {
  const { indices, newValues } = diff;
  for (let i = 0; i < indices.length; i++) {
    const p = indices[i];
    if (p < editLayer.length) {
      editLayer[p] = newValues[i];
    }
  }
};

export const revertEditDiff = (editLayer: Uint8Array, diff: EditDiff): void => {
  const { indices, oldValues } = diff;
  for (let i = 0; i < indices.length; i++) {
    const p = indices[i];
    if (p < editLayer.length) {
      editLayer[p] = oldValues[i];
    }
  }
};

/**
 * Memory-bounded sparse-diff undo/redo stack for pixel edits.
 */
export class EditHistory {
  private past: EditDiff[] = [];
  private future: EditDiff[] = [];
  private totalBytes = 0;
  private readonly maxBytes: number;

  constructor(maxBytes: number = DEFAULT_MAX_HISTORY_BYTES) {
    this.maxBytes = maxBytes;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }

  get byteUsage(): number {
    return this.totalBytes;
  }

  push(diff: EditDiff): void {
    if (diff.indices.length === 0) return;

    // Clear redo stack and reclaim its byte accounting
    for (const f of this.future) {
      this.totalBytes -= f.byteSize;
    }
    this.future = [];

    this.past.push(diff);
    this.totalBytes += diff.byteSize;

    // Evict oldest entries while over memory cap (always keep at least the latest entry)
    while (this.totalBytes > this.maxBytes && this.past.length > 1) {
      const evicted = this.past.shift()!;
      this.totalBytes -= evicted.byteSize;
    }
  }

  undo(editLayer: Uint8Array): EditDiff | null {
    const diff = this.past.pop();
    if (!diff) return null;
    revertEditDiff(editLayer, diff);
    this.future.push(diff);
    return diff;
  }

  redo(editLayer: Uint8Array): EditDiff | null {
    const diff = this.future.pop();
    if (!diff) return null;
    applyEditDiff(editLayer, diff);
    this.past.push(diff);
    return diff;
  }

  clearRedo(): void {
    for (const f of this.future) {
      this.totalBytes -= f.byteSize;
    }
    this.future = [];
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.totalBytes = 0;
  }
}
