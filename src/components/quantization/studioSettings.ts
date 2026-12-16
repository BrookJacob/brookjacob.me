import type { ColorSpaceMode } from '../../lib/colorMath';
import { DEFAULT_PAPER_HEX, type OverprintMode } from '../../lib/overprint';

export interface StudioSettings {
  paletteSize: number;
  speckleCleanup: number;
  motherMix: number;
  motherHex: string;
  colorSpace: ColorSpaceMode;
  overprintMode: OverprintMode;
  inkOpacity: number;
  paperHex: string;
  maxDimension: number;
}

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  paletteSize: 6,
  speckleCleanup: 0,
  motherMix: 0,
  motherHex: '#80828C',
  colorSpace: 'lab',
  overprintMode: 'opaque',
  inkOpacity: 100,
  paperHex: DEFAULT_PAPER_HEX,
  maxDimension: 800,
};

export type StudioSettingsAction =
  | { type: 'SET_PALETTE_SIZE'; value: number }
  | { type: 'SET_SPECKLE_CLEANUP'; value: number }
  | { type: 'SET_MOTHER_MIX'; value: number }
  | { type: 'SET_MOTHER_HEX'; value: string }
  | { type: 'SET_COLOR_SPACE'; value: ColorSpaceMode }
  | { type: 'SET_OVERPRINT_MODE'; value: OverprintMode }
  | { type: 'SET_INK_OPACITY'; value: number }
  | { type: 'SET_PAPER_HEX'; value: string }
  | { type: 'SET_MAX_DIMENSION'; value: number }
  | { type: 'LOAD_SETTINGS'; settings: Partial<StudioSettings> }
  | { type: 'RESET_SETTINGS' };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const isValidHex = (v: unknown): v is string =>
  typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

export function studioSettingsReducer(
  state: StudioSettings,
  action: StudioSettingsAction
): StudioSettings {
  switch (action.type) {
    case 'SET_PALETTE_SIZE':
      return { ...state, paletteSize: clamp(Math.round(action.value), 3, 30) };
    case 'SET_SPECKLE_CLEANUP':
      return { ...state, speckleCleanup: clamp(Math.round(action.value), 0, 25) };
    case 'SET_MOTHER_MIX':
      return { ...state, motherMix: clamp(Math.round(action.value), 0, 30) };
    case 'SET_MOTHER_HEX':
      return isValidHex(action.value) ? { ...state, motherHex: action.value } : state;
    case 'SET_COLOR_SPACE':
      return { ...state, colorSpace: action.value };
    case 'SET_OVERPRINT_MODE':
      return { ...state, overprintMode: action.value };
    case 'SET_INK_OPACITY':
      return { ...state, inkOpacity: clamp(Math.round(action.value), 0, 100) };
    case 'SET_PAPER_HEX':
      return isValidHex(action.value) ? { ...state, paperHex: action.value } : state;
    case 'SET_MAX_DIMENSION':
      return { ...state, maxDimension: clamp(Math.round(action.value), 200, 4068) };
    case 'LOAD_SETTINGS': {
      const s = action.settings;
      return {
        paletteSize:
          typeof s.paletteSize === 'number' && !Number.isNaN(s.paletteSize)
            ? clamp(Math.round(s.paletteSize), 3, 30)
            : state.paletteSize,
        speckleCleanup:
          typeof s.speckleCleanup === 'number' && !Number.isNaN(s.speckleCleanup)
            ? clamp(Math.round(s.speckleCleanup), 0, 25)
            : state.speckleCleanup,
        motherMix:
          typeof s.motherMix === 'number' && !Number.isNaN(s.motherMix)
            ? clamp(Math.round(s.motherMix), 0, 30)
            : state.motherMix,
        motherHex: isValidHex(s.motherHex) ? s.motherHex : state.motherHex,
        colorSpace:
          s.colorSpace === 'lab' || s.colorSpace === 'false-lab' || s.colorSpace === 'rgb'
            ? s.colorSpace
            : state.colorSpace,
        overprintMode:
          s.overprintMode === 'opaque' ||
          s.overprintMode === 'lerp' ||
          s.overprintMode === 'multiply'
            ? s.overprintMode
            : state.overprintMode,
        inkOpacity:
          typeof s.inkOpacity === 'number' && !Number.isNaN(s.inkOpacity)
            ? clamp(Math.round(s.inkOpacity), 0, 100)
            : state.inkOpacity,
        paperHex: isValidHex(s.paperHex) ? s.paperHex : state.paperHex,
        maxDimension:
          typeof s.maxDimension === 'number' && !Number.isNaN(s.maxDimension)
            ? clamp(Math.round(s.maxDimension), 200, 4068)
            : state.maxDimension,
      };
    }
    case 'RESET_SETTINGS':
      return { ...DEFAULT_STUDIO_SETTINGS };
    default:
      return state;
  }
}
