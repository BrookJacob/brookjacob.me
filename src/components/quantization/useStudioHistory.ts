import { useReducer, useCallback, useRef } from 'react';
import {
  DEFAULT_STUDIO_SETTINGS,
  studioSettingsReducer,
  type StudioSettings,
  type StudioSettingsAction,
} from './studioSettings';
import {
  DEFAULT_GLOBAL_ADJUSTMENTS,
  type GlobalColorAdjustments,
} from '../../lib/color';
import { rainbowRollsEqual, type RainbowRoll } from '../../lib/rainbowRoll';

export interface StudioSnapshot {
  settings: StudioSettings;
  pinnedColors: string[];
  isCumulativeMode: boolean;
  isMirrored: boolean;
  globalAdjustments: GlobalColorAdjustments;
  inkOverrides: Record<string, string>;
  rainbowRolls: RainbowRoll[];
}

interface HistoryState {
  past: StudioSnapshot[];
  present: StudioSnapshot;
  future: StudioSnapshot[];
  lastCoalesceKey: string | null;
  lastTimestamp: number;
}

const MAX_HISTORY = 50;
const COALESCE_WINDOW_MS = 600;

type HistoryAction =
  | {
      type: 'APPLY';
      updater: (prev: StudioSnapshot) => StudioSnapshot;
      coalesceKey: string | null;
      timestamp: number;
    }
  | { type: 'REPLACE'; present: StudioSnapshot }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'CLEAR_FUTURE' };

const overridesEqual = (
  a: Record<string, string>,
  b: Record<string, string>
): boolean => {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
};

const snapshotsEqual = (a: StudioSnapshot, b: StudioSnapshot): boolean => {
  if (a === b) return true;
  if (a.isCumulativeMode !== b.isCumulativeMode || a.isMirrored !== b.isMirrored) return false;
  if (a.pinnedColors.length !== b.pinnedColors.length) return false;
  for (let i = 0; i < a.pinnedColors.length; i++) {
    if (a.pinnedColors[i] !== b.pinnedColors[i]) return false;
  }
  const ga = a.globalAdjustments;
  const gb = b.globalAdjustments;
  if (
    ga.hueShift !== gb.hueShift ||
    ga.saturation !== gb.saturation ||
    ga.lightness !== gb.lightness ||
    ga.warmth !== gb.warmth
  ) {
    return false;
  }
  if (!overridesEqual(a.inkOverrides, b.inkOverrides)) return false;
  if (!rainbowRollsEqual(a.rainbowRolls, b.rainbowRolls)) return false;

  const sa = a.settings;
  const sb = b.settings;
  return (
    sa.paletteSize === sb.paletteSize &&
    sa.preFilterMode === sb.preFilterMode &&
    sa.preFilterRadius === sb.preFilterRadius &&
    sa.shapeSmoothing === sb.shapeSmoothing &&
    sa.minIslandArea === sb.minIslandArea &&
    sa.protectDarkestInk === sb.protectDarkestInk &&
    sa.motherMix === sb.motherMix &&
    sa.motherHex === sb.motherHex &&
    sa.colorSpace === sb.colorSpace &&
    sa.samplingMethod === sb.samplingMethod &&
    sa.overprintMode === sb.overprintMode &&
    sa.inkOpacity === sb.inkOpacity &&
    sa.paperHex === sb.paperHex &&
    sa.maxDimension === sb.maxDimension
  );
};

function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case 'APPLY': {
      const next = action.updater(state.present);
      if (snapshotsEqual(state.present, next)) return state;

      const shouldCoalesce =
        action.coalesceKey !== null &&
        state.lastCoalesceKey === action.coalesceKey &&
        action.timestamp - state.lastTimestamp <= COALESCE_WINDOW_MS &&
        state.past.length > 0;

      const nextPast = shouldCoalesce
        ? state.past
        : [...state.past.slice(-(MAX_HISTORY - 1)), state.present];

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
        future: [state.present, ...state.future.slice(0, MAX_HISTORY - 1)],
        lastCoalesceKey: null,
        lastTimestamp: 0,
      };
    }

    case 'REDO': {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        past: [...state.past.slice(-(MAX_HISTORY - 1)), state.present],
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
}

const SLIDER_ACTIONS = new Set<StudioSettingsAction['type']>([
  'SET_PALETTE_SIZE',
  'SET_PRE_FILTER_RADIUS',
  'SET_SHAPE_SMOOTHING',
  'SET_MIN_ISLAND_AREA',
  'SET_MOTHER_MIX',
  'SET_INK_OPACITY',
  'SET_MAX_DIMENSION',
]);

export const useStudioHistory = () => {
  const [history, dispatch] = useReducer(historyReducer, {
    past: [],
    present: {
      settings: DEFAULT_STUDIO_SETTINGS,
      pinnedColors: [],
      isCumulativeMode: true,
      isMirrored: false,
      globalAdjustments: DEFAULT_GLOBAL_ADJUSTMENTS,
      inkOverrides: {},
      rainbowRolls: [],
    },
    future: [],
    lastCoalesceKey: null,
    lastTimestamp: 0,
  });

  const presentRef = useRef(history.present);
  presentRef.current = history.present;

  const dispatchSettings = useCallback((action: StudioSettingsAction) => {
    dispatch({
      type: 'APPLY',
      updater: (prev) => ({
        ...prev,
        settings: studioSettingsReducer(prev.settings, action),
      }),
      coalesceKey: SLIDER_ACTIONS.has(action.type) ? action.type : null,
      timestamp: Date.now(),
    });
  }, []);

  const updateSnapshot = useCallback(
    (updater: (prev: StudioSnapshot) => StudioSnapshot, coalesceKey: string | null = null) => {
      dispatch({
        type: 'APPLY',
        updater,
        coalesceKey,
        timestamp: Date.now(),
      });
    },
    []
  );

  const replaceSnapshot = useCallback((present: StudioSnapshot) => {
    dispatch({ type: 'REPLACE', present });
  }, []);

  const undo = useCallback(() => dispatch({ type: 'UNDO' }), []);
  const redo = useCallback(() => dispatch({ type: 'REDO' }), []);
  const clearFuture = useCallback(() => dispatch({ type: 'CLEAR_FUTURE' }), []);

  return {
    state: history.present,
    presentRef,
    pastLength: history.past.length,
    futureLength: history.future.length,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    dispatchSettings,
    updateSnapshot,
    replaceSnapshot,
    undo,
    redo,
    clearFuture,
  };
};
