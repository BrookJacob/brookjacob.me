import { describe, it, expect } from 'vitest';
import { createSnapshotHistoryReducer, type HistoryState } from '../useSnapshotHistory';

describe('createSnapshotHistoryReducer', () => {
  type Sample = { count: number; mode: string };
  const reducer = createSnapshotHistoryReducer<Sample>({
    maxHistory: 3,
    coalesceWindowMs: 600,
    isEqual: (a, b) => a.count === b.count && a.mode === b.mode,
  });

  const base: HistoryState<Sample> = {
    past: [],
    present: { count: 0, mode: 'a' },
    future: [],
    lastCoalesceKey: null,
    lastTimestamp: 0,
  };

  it('supports undo, redo, and clears future on new change', () => {
    const s1 = reducer(base, {
      type: 'APPLY',
      updater: (p) => ({ ...p, count: 1 }),
      coalesceKey: null,
      timestamp: 1000,
    });
    const s2 = reducer(s1, {
      type: 'APPLY',
      updater: (p) => ({ ...p, count: 2 }),
      coalesceKey: null,
      timestamp: 2000,
    });
    expect(s2.past).toHaveLength(2);
    expect(s2.present.count).toBe(2);

    const undone = reducer(s2, { type: 'UNDO' });
    expect(undone.present.count).toBe(1);
    expect(undone.future).toHaveLength(1);

    const redone = reducer(undone, { type: 'REDO' });
    expect(redone.present.count).toBe(2);
    expect(redone.future).toHaveLength(0);

    const branched = reducer(undone, {
      type: 'APPLY',
      updater: (p) => ({ ...p, mode: 'b' }),
      coalesceKey: null,
      timestamp: 3000,
    });
    expect(branched.future).toHaveLength(0);
    expect(branched.present).toEqual({ count: 1, mode: 'b' });
  });

  it('coalesces rapid slider changes within 600ms and skips no-op updates', () => {
    const s1 = reducer(base, {
      type: 'APPLY',
      updater: (p) => ({ ...p, count: 1 }),
      coalesceKey: 'param:count',
      timestamp: 1000,
    });
    const s2 = reducer(s1, {
      type: 'APPLY',
      updater: (p) => ({ ...p, count: 2 }),
      coalesceKey: 'param:count',
      timestamp: 1300,
    });
    // Coalesced into single undo step back to 0!
    expect(s2.past).toHaveLength(1);
    expect(s2.past[0].count).toBe(0);
    expect(s2.present.count).toBe(2);

    // After > 600ms, pushes a fresh step
    const s3 = reducer(s2, {
      type: 'APPLY',
      updater: (p) => ({ ...p, count: 3 }),
      coalesceKey: 'param:count',
      timestamp: 2100,
    });
    expect(s3.past).toHaveLength(2);

    // Equal snapshot is ignored
    const noop = reducer(s3, {
      type: 'APPLY',
      updater: (p) => ({ ...p }),
      coalesceKey: null,
      timestamp: 2200,
    });
    expect(noop).toBe(s3);
  });

  it('bounds past stack to maxHistory', () => {
    let state = base;
    for (let i = 1; i <= 5; i++) {
      state = reducer(state, {
        type: 'APPLY',
        updater: (p) => ({ ...p, count: i }),
        coalesceKey: null,
        timestamp: i * 1000,
      });
    }
    expect(state.past).toHaveLength(3);
    expect(state.past.map((p) => p.count)).toEqual([2, 3, 4]);
  });
});
