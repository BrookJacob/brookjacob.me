/**
 * Draft persistence schema & validation for Quantization Studio.
 *
 * Persists studio settings, color adjustments, ink overrides, rainbow rolls,
 * and UI workspace state (`studioMode`, `inspectorTab`, `canvasViewMode`, etc.)
 * in localStorage, paired with IndexedDB photo persistence via `QUANTIZATION_PHOTO_DRAFT_KEY`.
 */
import {
  DEFAULT_GLOBAL_ADJUSTMENTS,
  type GlobalColorAdjustments,
} from '../../../lib/color';
import {
  validateImageTransforms,
  type ImageTransforms,
} from '../../../lib/imageTransforms';
import {
  DEFAULT_BLEND_SOFTNESS,
  normalizeAngle,
  type GradientBoundsMode,
  type GradientColorSpace,
  type GradientStopSpacing,
  type RainbowRoll,
} from '../../../lib/rainbowRoll';
import {
  clampKeyBlockLineWidth,
  DEFAULT_KEY_BLOCK_LINE_WIDTH_PX,
} from '../../../lib/keyBlock';
import {
  DEFAULT_STUDIO_SETTINGS,
  studioSettingsReducer,
  type StudioSettings,
} from '../studioSettings';
import type { StudioSnapshot } from '../useStudioHistory';
import type {
  CanvasViewMode,
  InspectorTab,
  SplitCompareBase,
  StudioMode,
} from './types';

export const QUANTIZATION_DRAFT_KEY = 'quantization-studio:draft:v1';
export const QUANTIZATION_PHOTO_DRAFT_KEY = 'quantization';

export interface QuantizationStudioDraft {
  snapshot: StudioSnapshot;
  imageTransforms: ImageTransforms;
  studioMode: StudioMode;
  inspectorTab: InspectorTab;
  canvasViewMode: CanvasViewMode;
  splitCompareBase: SplitCompareBase;
  keyBlockLineWidth: number;
  currentStep: number;
  showChangedOverlay: boolean;
  showEditedOverlay: boolean;
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

const clampNum = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

function validateGlobalAdjustments(raw: unknown): GlobalColorAdjustments {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_GLOBAL_ADJUSTMENTS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    hueShift: Math.round(clampNum(obj.hueShift, -180, 180, DEFAULT_GLOBAL_ADJUSTMENTS.hueShift)),
    saturation: Math.round(clampNum(obj.saturation, 0, 200, DEFAULT_GLOBAL_ADJUSTMENTS.saturation)),
    lightness: Math.round(clampNum(obj.lightness, -30, 30, DEFAULT_GLOBAL_ADJUSTMENTS.lightness)),
    warmth: Math.round(clampNum(obj.warmth, -30, 30, DEFAULT_GLOBAL_ADJUSTMENTS.warmth)),
  };
}

function validateInkOverrides(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === 'string' && key.length > 0 && typeof value === 'string' && HEX_RE.test(value)) {
      result[key] = value.toLowerCase();
    }
  }
  return result;
}

function validateRainbowRolls(raw: unknown): RainbowRoll[] {
  if (!Array.isArray(raw)) return [];
  const valid: RainbowRoll[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || obj.id.length === 0) continue;
    if (!Array.isArray(obj.inkIds)) continue;
    const inkIds = Array.from(
      new Set(obj.inkIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
    );
    if (inkIds.length < 2) continue;

    const colorSpace: GradientColorSpace =
      obj.colorSpace === 'oklab' || obj.colorSpace === 'lab' || obj.colorSpace === 'srgb'
        ? obj.colorSpace
        : 'oklab';
    const boundsMode: GradientBoundsMode =
      obj.boundsMode === 'region' || obj.boundsMode === 'canvas' ? obj.boundsMode : 'region';
    const stopSpacing: GradientStopSpacing =
      obj.stopSpacing === 'bands' || obj.stopSpacing === 'auto' || obj.stopSpacing === 'even'
        ? obj.stopSpacing
        : 'bands';
    const angle =
      typeof obj.angle === 'number' && Number.isFinite(obj.angle) ? normalizeAngle(obj.angle) : 180;
    const reversed = typeof obj.reversed === 'boolean' ? obj.reversed : false;
    const blendSoftness =
      typeof obj.blendSoftness === 'number' && Number.isFinite(obj.blendSoftness)
        ? Math.round(clampNum(obj.blendSoftness, 0, 100, DEFAULT_BLEND_SOFTNESS))
        : DEFAULT_BLEND_SOFTNESS;

    let bandWeights: Record<string, number> | undefined;
    if (obj.bandWeights && typeof obj.bandWeights === 'object' && !Array.isArray(obj.bandWeights)) {
      const cleaned: Record<string, number> = {};
      for (const [k, v] of Object.entries(obj.bandWeights as Record<string, unknown>)) {
        if (inkIds.includes(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
          cleaned[k] = v;
        }
      }
      if (Object.keys(cleaned).length > 0) {
        bandWeights = cleaned;
      }
    }

    valid.push({
      id: obj.id,
      inkIds,
      angle,
      colorSpace,
      boundsMode,
      stopSpacing,
      reversed,
      blendSoftness,
      ...(bandWeights ? { bandWeights } : {}),
    });
  }
  return valid;
}

export function validateQuantizationDraft(raw: unknown): QuantizationStudioDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawSnap =
    obj.snapshot && typeof obj.snapshot === 'object' && !Array.isArray(obj.snapshot)
      ? (obj.snapshot as Record<string, unknown>)
      : obj;

  const rawSettings =
    rawSnap.settings && typeof rawSnap.settings === 'object' && !Array.isArray(rawSnap.settings)
      ? (rawSnap.settings as Partial<StudioSettings>)
      : null;

  if (!rawSettings) return null;

  const settings = studioSettingsReducer(DEFAULT_STUDIO_SETTINGS, {
    type: 'LOAD_SETTINGS',
    settings: rawSettings,
  });

  const pinnedColors = Array.isArray(rawSnap.pinnedColors)
    ? Array.from(
        new Set(
          rawSnap.pinnedColors
            .filter((c): c is string => typeof c === 'string' && HEX_RE.test(c))
            .map((c) => c.toLowerCase())
        )
      ).slice(0, 30)
    : [];

  const isCumulativeMode =
    typeof rawSnap.isCumulativeMode === 'boolean' ? rawSnap.isCumulativeMode : true;
  const isMirrored = typeof rawSnap.isMirrored === 'boolean' ? rawSnap.isMirrored : false;
  const globalAdjustments = validateGlobalAdjustments(rawSnap.globalAdjustments);
  const inkOverrides = validateInkOverrides(rawSnap.inkOverrides);
  const rainbowRolls = validateRainbowRolls(rawSnap.rainbowRolls);

  const studioMode: StudioMode =
    obj.studioMode === 'simple' || obj.studioMode === 'pro' ? obj.studioMode : 'simple';
  const inspectorTab: InspectorTab =
    obj.inspectorTab === 'image' ||
    obj.inspectorTab === 'adjust' ||
    obj.inspectorTab === 'layers' ||
    obj.inspectorTab === 'carve'
      ? obj.inspectorTab
      : 'adjust';
  const canvasViewMode: CanvasViewMode =
    obj.canvasViewMode === 'source' ||
    obj.canvasViewMode === 'output' ||
    obj.canvasViewMode === 'key-block' ||
    obj.canvasViewMode === 'split'
      ? obj.canvasViewMode
      : 'output';
  const splitCompareBase: SplitCompareBase =
    obj.splitCompareBase === 'source' || obj.splitCompareBase === 'raw'
      ? obj.splitCompareBase
      : 'source';
  const keyBlockLineWidth =
    typeof obj.keyBlockLineWidth === 'number' && Number.isFinite(obj.keyBlockLineWidth)
      ? clampKeyBlockLineWidth(obj.keyBlockLineWidth)
      : DEFAULT_KEY_BLOCK_LINE_WIDTH_PX;
  const currentStep = Math.round(
    clampNum(obj.currentStep, 1, settings.paletteSize, settings.paletteSize)
  );
  const showChangedOverlay =
    typeof obj.showChangedOverlay === 'boolean' ? obj.showChangedOverlay : false;
  const showEditedOverlay =
    typeof obj.showEditedOverlay === 'boolean' ? obj.showEditedOverlay : false;
  const imageTransforms = validateImageTransforms(obj.imageTransforms);

  return {
    snapshot: {
      settings,
      pinnedColors,
      isCumulativeMode,
      isMirrored,
      globalAdjustments,
      inkOverrides,
      rainbowRolls,
    },
    imageTransforms,
    studioMode,
    inspectorTab,
    canvasViewMode,
    splitCompareBase,
    keyBlockLineWidth,
    currentStep,
    showChangedOverlay,
    showEditedOverlay,
  };
}
