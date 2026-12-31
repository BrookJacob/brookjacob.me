import type { ColorSpaceMode } from '../../lib/colorMath';
import { DEFAULT_PAPER_HEX, type OverprintMode } from '../../lib/overprint';
import type { PreFilterMode } from '../../lib/prefilter';
import { isSamplingMethod, type SamplingMethod } from '../../lib/quantization';
import {
  STUDIO_WORKING_RES_DEFAULT,
  STUDIO_WORKING_RES_MAX,
  STUDIO_WORKING_RES_MIN,
} from '../studios/shared/useStudioImageSource';

export interface StudioSettings {
  paletteSize: number;
  preFilterMode: PreFilterMode;
  preFilterRadius: number;
  shapeSmoothing: number;
  minIslandArea: number;
  protectDarkestInk: boolean;
  motherMix: number;
  motherHex: string;
  colorSpace: ColorSpaceMode;
  samplingMethod: SamplingMethod;
  overprintMode: OverprintMode;
  inkOpacity: number;
  paperHex: string;
  maxDimension: number;
}

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  paletteSize: 6,
  preFilterMode: 'off',
  preFilterRadius: 2,
  shapeSmoothing: 0,
  minIslandArea: 0,
  protectDarkestInk: false,
  motherMix: 0,
  motherHex: '#80828C',
  colorSpace: 'lab',
  samplingMethod: 'wu-kmeans',
  overprintMode: 'opaque',
  inkOpacity: 100,
  paperHex: DEFAULT_PAPER_HEX,
  maxDimension: STUDIO_WORKING_RES_DEFAULT,
};

export type StudioSettingsAction =
  | { type: 'SET_PALETTE_SIZE'; value: number }
  | { type: 'SET_PRE_FILTER_MODE'; value: PreFilterMode }
  | { type: 'SET_PRE_FILTER_RADIUS'; value: number }
  | { type: 'SET_SHAPE_SMOOTHING'; value: number }
  | { type: 'SET_MIN_ISLAND_AREA'; value: number }
  | { type: 'SET_PROTECT_DARKEST_INK'; value: boolean }
  | { type: 'SET_MOTHER_MIX'; value: number }
  | { type: 'SET_MOTHER_HEX'; value: string }
  | { type: 'SET_COLOR_SPACE'; value: ColorSpaceMode }
  | { type: 'SET_SAMPLING_METHOD'; value: SamplingMethod }
  | { type: 'SET_OVERPRINT_MODE'; value: OverprintMode }
  | { type: 'SET_INK_OPACITY'; value: number }
  | { type: 'SET_PAPER_HEX'; value: string }
  | { type: 'SET_MAX_DIMENSION'; value: number }
  | { type: 'LOAD_SETTINGS'; settings: Partial<StudioSettings> }
  | { type: 'RESET_SETTINGS' };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const isValidHex = (v: unknown): v is string =>
  typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

const isPreFilterMode = (v: unknown): v is PreFilterMode =>
  v === 'off' || v === 'gaussian' || v === 'median' || v === 'kuwahara';

export function studioSettingsReducer(
  state: StudioSettings,
  action: StudioSettingsAction
): StudioSettings {
  switch (action.type) {
    case 'SET_PALETTE_SIZE':
      return { ...state, paletteSize: clamp(Math.round(action.value), 2, 30) };
    case 'SET_PRE_FILTER_MODE':
      return { ...state, preFilterMode: action.value };
    case 'SET_PRE_FILTER_RADIUS':
      return { ...state, preFilterRadius: clamp(Math.round(action.value), 1, 60) };
    case 'SET_SHAPE_SMOOTHING':
      return { ...state, shapeSmoothing: clamp(Math.round(action.value), 0, 32) };
    case 'SET_MIN_ISLAND_AREA':
      return { ...state, minIslandArea: clamp(Math.round(action.value), 0, 5000) };
    case 'SET_PROTECT_DARKEST_INK':
      return { ...state, protectDarkestInk: action.value };
    case 'SET_MOTHER_MIX':
      return { ...state, motherMix: clamp(Math.round(action.value), 0, 30) };
    case 'SET_MOTHER_HEX':
      return isValidHex(action.value) ? { ...state, motherHex: action.value } : state;
    case 'SET_COLOR_SPACE':
      return { ...state, colorSpace: action.value };
    case 'SET_SAMPLING_METHOD':
      return { ...state, samplingMethod: action.value };
    case 'SET_OVERPRINT_MODE':
      return { ...state, overprintMode: action.value };
    case 'SET_INK_OPACITY':
      return { ...state, inkOpacity: clamp(Math.round(action.value), 0, 100) };
    case 'SET_PAPER_HEX':
      return isValidHex(action.value) ? { ...state, paperHex: action.value } : state;
    case 'SET_MAX_DIMENSION':
      return {
        ...state,
        maxDimension: clamp(Math.round(action.value), STUDIO_WORKING_RES_MIN, STUDIO_WORKING_RES_MAX),
      };
    case 'LOAD_SETTINGS': {
      const s = action.settings;
      return {
        paletteSize:
          typeof s.paletteSize === 'number' && !Number.isNaN(s.paletteSize)
            ? clamp(Math.round(s.paletteSize), 2, 30)
            : state.paletteSize,
        preFilterMode: isPreFilterMode(s.preFilterMode) ? s.preFilterMode : state.preFilterMode,
        preFilterRadius:
          typeof s.preFilterRadius === 'number' && !Number.isNaN(s.preFilterRadius)
            ? clamp(Math.round(s.preFilterRadius), 1, 60)
            : state.preFilterRadius,
        shapeSmoothing:
          typeof s.shapeSmoothing === 'number' && !Number.isNaN(s.shapeSmoothing)
            ? clamp(Math.round(s.shapeSmoothing), 0, 32)
            : state.shapeSmoothing,
        minIslandArea:
          typeof s.minIslandArea === 'number' && !Number.isNaN(s.minIslandArea)
            ? clamp(Math.round(s.minIslandArea), 0, 5000)
            : state.minIslandArea,
        protectDarkestInk:
          typeof s.protectDarkestInk === 'boolean'
            ? s.protectDarkestInk
            : state.protectDarkestInk,
        motherMix:
          typeof s.motherMix === 'number' && !Number.isNaN(s.motherMix)
            ? clamp(Math.round(s.motherMix), 0, 30)
            : state.motherMix,
        motherHex: isValidHex(s.motherHex) ? s.motherHex : state.motherHex,
        colorSpace:
          s.colorSpace === 'lab' || s.colorSpace === 'false-lab' || s.colorSpace === 'rgb'
            ? s.colorSpace
            : state.colorSpace,
        samplingMethod: isSamplingMethod(s.samplingMethod)
          ? s.samplingMethod
          : state.samplingMethod,
        overprintMode:
          s.overprintMode === 'opaque' ||
          s.overprintMode === 'lerp' ||
          s.overprintMode === 'multiply' ||
          s.overprintMode === 'spectral-km'
            ? s.overprintMode
            : state.overprintMode,
        inkOpacity:
          typeof s.inkOpacity === 'number' && !Number.isNaN(s.inkOpacity)
            ? clamp(Math.round(s.inkOpacity), 0, 100)
            : state.inkOpacity,
        paperHex: isValidHex(s.paperHex) ? s.paperHex : state.paperHex,
        maxDimension:
          typeof s.maxDimension === 'number' && !Number.isNaN(s.maxDimension)
            ? clamp(Math.round(s.maxDimension), STUDIO_WORKING_RES_MIN, STUDIO_WORKING_RES_MAX)
            : state.maxDimension,
      };
    }
    case 'RESET_SETTINGS':
      return { ...DEFAULT_STUDIO_SETTINGS };
    default:
      return state;
  }
}
