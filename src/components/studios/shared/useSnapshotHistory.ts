/**
 * Generic Snapshot Undo/Redo Hook
 *
 * Matches Quantization Studio's `useStudioHistory` semantics:
 *   - 50-step bounded past/future stacks
 *   - 600ms coalescing window for continuous slider drags sharing the same coalesceKey
 *   - No-op equality check so unchanged updates never pollute history
 *   - Ready to power any future boilerplate studio
 */
import { useCallback, useMemo, useReducer, useRef } from 'react';

export const DEFAULT_MAX_HISTORY = 50;
export const DEFAULT_COALESCE_WINDOW_MS = 600;

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  lastCoalesceKey: string | null;
  lastTimestamp: number;
}

type HistoryAction<T> =
  | {
      type: 'APPLY';
      updater: (prev: T) => T;
      coalesceKey: string | null;
      timestamp: number;
    }
  | { type: 'REPLACE'; present: T }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'CLEAR_FUTURE' };

export interface UseSnapshotHistoryOptions<T> {
  maxHistory?: number;
  coalesceWindowMs?: number;
  isEqual?: (a: T, b: T) => boolean;
}

export function createSnapshotHistoryReducer<T>(options: UseSnapshotHistoryOptions<T> = {}) {
  const maxHistory = options.maxHistory ?? DEFAULT_MAX_HISTORY;
  const coalesceWindowMs = options.coalesceWindowMs ?? DEFAULT_COALESCE_WINDOW_MS;
  const isEqual = options.isEqual ?? ((a: T, b: T) => Object.is(a, b));

  return function historyReducer(state: HistoryState<T>, action: HistoryAction<T>): HistoryState<T> {
    switch (action.type) {
      case 'APPLY': {
        const next = action.updater(state.present);
        if (isEqual(state.present, next)) return state;

        const shouldCoalesce =
          action.coalesceKey !== null &&
          state.lastCoalesceKey === action.coalesceKey &&
          action.timestamp - state.lastTimestamp <= coalesceWindowMs &&
          state.past.length > 0;

        const nextPast = shouldCoalesce
          ? state.past
          : [...state.past.slice(-(maxHistory - 1)), state.present];

        return {
          past: nextPast,
          present: next,
          future: [],
          lastCoalesceKey: action.coalesceKey,
          lastTimestamp: action.timestamp,
        };
      }

      case 'REPLACE': {
        return {
          past: [],
          present: action.present,
          future: [],
          lastCoalesceKey: null,
          lastTimestamp: 0,
        };
      }

      case 'UNDO': {
        if (state.past.length === 0) return state;
        const previous = state.past[state.past.length - 1];
        return {
          past: state.past.slice(0, -1),
          present: previous,
          future: [state.present, ...state.future.slice(0, maxHistory - 1)],
          lastCoalesceKey: null,
          lastTimestamp: 0,
        };
      }

      case 'REDO': {
        if (state.future.length === 0) return state;
        const next = state.future[0];
        return {
          past: [...state.past.slice(-(maxHistory - 1)), state.present],
          present: next,
          future: state.future.slice(1),
          lastCoalesceKey: null,
          lastTimestamp: 0,
        };
      }

      case 'CLEAR_FUTURE': {
        if (state.future.length === 0) return state;
        return {
          ...state,
          future: [],
          lastCoalesceKey: null,
          lastTimestamp: 0,
        };
      }

      default:
        return state;
    }
  };
}

export function useSnapshotHistory<T>(
  initialPresent: T,
  options: UseSnapshotHistoryOptions<T> = {}
) {
  const reducerRef = useRef<ReturnType<typeof createSnapshotHistoryReducer<T>> | null>(null);
  if (!reducerRef.current) {
    reducerRef.current = createSnapshotHistoryReducer(options);
  }

  const [history, dispatch] = useReducer(reducerRef.current, {
    past: [],
    present: initialPresent,
    future: [],
    lastCoalesceKey: null,
    lastTimestamp: 0,
  });

  const presentRef = useRef(history.present);
  presentRef.current = history.present;

  const update = useCallback(
    (updater: (prev: T) => T, coalesceKey: string | null = null) => {
      dispatch({
        type: 'APPLY',
        updater,
        coalesceKey,
        timestamp: Date.now(),
      });
    },
    []
  );

  const replace = useCallback((present: T) => {
    dispatch({ type: 'REPLACE', present });
  }, []);

  const undo = useCallback(() => dispatch({ type: 'UNDO' }), []);
  const redo = useCallback(() => dispatch({ type: 'REDO' }), []);
  const clearFuture = useCallback(() => dispatch({ type: 'CLEAR_FUTURE' }), []);

  const pastLength = history.past.length;
  const futureLength = history.future.length;

  return useMemo(
    () => ({
      state: history.present,
      presentRef,
      pastLength,
      futureLength,
      canUndo: pastLength > 0,
      canRedo: futureLength > 0,
      update,
      replace,
      undo,
      redo,
      clearFuture,
    }),
    [history.present, pastLength, futureLength, update, replace, undo, redo, clearFuture]
  );
}
