/**
 * PastelChalkStudio Component
 *
 * Interactive Caran d'Ache Neocolor II Water-Soluble Wax, Soft/Chalk Pastel, and
 * Oil Pastel physical simulator built on shared StudioShell, useStudioWorkspace,
 * StudioCanvasStage, StudioInspector, and StudioExportDialog.
 *
 * Features:
 *   - Native Neocolor II water-soluble wax medium alongside Soft/Chalk & Oil Pastel
 *   - Dual dry/wet pigment buffers with capillary valley pooling & drying edge darkening
 *   - Physical stick-size (Ø 8.65 mm) & paper-grain scaling derived from drawingWidthIn
 *   - Printable Dry & Wet swatch calibration card + local IndexedDB scan profiles
 *   - Light-to-dark Neocolor II reduction layer export to Block Transfer (with mirror toggle)
 *   - Box of 10 / 15 / 30 shopping assistant, open-stock singles list & lightfastness ratings
 *   - Interactive manual touch-up simulator (Paint Stick, Smudge, Wet Brush, Eyedropper + Undo/Redo)
 */
import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FC,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  DEFAULT_PASTEL_PARAMS,
  NEOCOLOR_II_30_SET,
  NEOCOLOR_II_BY_CODE,
  NEOCOLOR_II_DIAMETER_MM,
  PAPER_TYPE_OPTIONS,
  PASTEL_FORM_MODE_OPTIONS,
  PASTEL_LAYERS_MAX,
  PASTEL_LAYERS_MIN,
  PASTEL_PAPER_PRESETS,
  STICK_GRIP_WIDTH_MM,
  analyzeNeocolorShopping,
  buildPastelRecipeNotes,
  describeLightfastness,
  formatLightfastnessStars,
  getDisabledCodesForSetSize,
  getNonArchivalStickCodes,
  getPaperToothCapacity,
  getPastelFormModeLabel,
  isValidPastelFormMode,
  renderPastelViewRectRgba,
  renderPastelViewRgba,
  resolveEffectiveStickAngleDeg,
  resolvePhysicalStrokeMetrics,
  type NeocolorSetSize,
  type PastelChalkParams,
  type PastelFormMode,
  type PastelMedium,
  type PastelPaperType,
  type PastelStickSwatch,
  type PastelViewMode,
  type StickGripMode,
} from '../lib/pastelTypesAndComposite';
import {
  deleteCalibrationProfile,
  listCalibrationProfiles,
  saveCalibrationProfile,
} from '../lib/pastelCalibrationDb';
import type { NeocolorCalibrationProfile } from '../lib/pastelCalibration';
import {
  DEFAULT_TOUCHUP_HISTORY_MAX_BYTES,
  applyTouchUpSegment,
  applyWetBrushPointsBatch,
  buildTiledPatchFromCow,
  captureCowTilesForRect,
  captureTiledAfterPatch,
  cloneWorkingSurface,
  computeOpDirtyRect,
  createTiledCowSnapshot,
  replayTouchUpOpsTiled,
  resolvePaintStickSpec,
  restoreTiledSurfacePatch,
  surfaceToResultView,
  trimTiledHistoryStack,
  unionDirtyRects,
  type DirtyRect,
  type PastelTouchUpOp,
  type PastelTouchUpTool,
  type PastelWorkingSurface,
  type ResolvedPaintBrushSpec,
  type TiledCowSurfaceSnapshot,
  type TiledTouchUpHistoryEntry,
  type TouchUpPoint,
} from '../lib/pastelTouchUp';
import { createZeroCopyImageData, getReusableImageData } from '../lib/canvasUtils';
import { LIVE_AGITATION_PRESETS } from '../lib/liveWatercolorConfig';
import { usePastelChalkWorker } from '../hooks/usePastelChalkWorker';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  validateImageTransforms,
  type ImageTransforms,
} from '../lib/imageTransforms';
import { injectPngDpi } from '../lib/pngExport';
import {
  DEFAULT_EXPORT_QUALITY,
  EXPORT_IMAGE_FORMAT_OPTIONS,
  GOOGLE_PHOTOS_MAX_UPLOAD_BYTES,
  encodeCanvasToBlob,
  evaluateUploadBudget,
  formatByteSize,
  getExtensionForFormat,
  getFormatOption,
  type ExportImageFormat,
} from '../lib/imageExport';
import {
  buildHandoffUrl,
  canvasToPngBytes,
  consumeStudioHandoff,
  saveStudioHandoff,
} from '../lib/studioHandoff';
import { getStudioUrl } from '../lib/urls';
import { rgbToHex } from '../lib/colorMath';
import type { ActiveMixBrushSelection } from './pastel/PastelMixLab';
import { LayerDiminishingReturnsChart } from './pastel/LayerDiminishingReturnsChart';
import type { ImageCoord } from '../lib/viewport';
import {
  GooglePhotosExportButton,
  IconBrush,
  IconClose,
  IconExport,
  IconEyedropper,
  IconSmudge,
  IconWaterDrop,
  STUDIO_SEG_ITEM_CLS,
  STUDIO_SELECT_CLS,
  STUDIO_WORKING_RES_DEFAULT,
  STUDIO_WORKING_RES_MAX,
  STUDIO_WORKING_RES_MIN,
  SliderField,
  StudioArtworkSourcePanel,
  StudioCanvasStage,
  StudioCoachMarks,
  StudioExportDialog,
  StudioHeader,
  StudioHelpTip,
  StudioInspector,
  StudioPreflightCard,
  StudioRecipeDropdown,
  StudioRecipeNotesTab,
  StudioRecipePicker,
  StudioSection,
  StudioShell,
  StudioToolOptionsBar,
  StudioViewModeDropdown,
  bytesToBlob,
  clampWorkingResolution,
  clearDraft,
  downloadBlob,
  getFilenameStem,
  loadDraft,
  useDraftAutoSave,
  useLazyWakeOnChange,
  useSnapshotHistory,
  useStudioImageSource,
  useStudioPreviewCache,
  useStudioPreviewRestore,
  useStudioWorkspace,
  type BoilerplateCompareMode,
  type BoilerplateStudioMode,
  type CoachMarkStep,
  type PreflightMetric,
  type PreflightWarning,
  type StudioRecipeItem,
  type StudioShortcutItem,
  type StudioToolItem,
} from './studios/shared';

const ImageEditorDialog = lazy(() =>
  import('./studios/shared/ImageEditorDialog').then((m) => ({ default: m.ImageEditorDialog }))
);
const StudioTransferTileTab = lazy(() =>
  import('./studios/shared/StudioTransferTileTab').then((m) => ({
    default: m.StudioTransferTileTab,
  }))
);
const SwatchCalibrationDialog = lazy(() =>
  import('./pastel/SwatchCalibrationDialog').then((m) => ({ default: m.SwatchCalibrationDialog }))
);
const PastelMixLab = lazy(() =>
  import('./pastel/PastelMixLab').then((m) => ({ default: m.PastelMixLab }))
);

interface PastelSnapshot {
  params: PastelChalkParams;
  isMirrored: boolean;
}

interface PastelDraft extends PastelSnapshot {
  imageTransforms: ImageTransforms;
  maxDimension: number;
  studioMode: BoilerplateStudioMode;
  compareMode: BoilerplateCompareMode;
  activeCalibrationId?: string | null;
}

type TimelineKind = 'param' | 'touchup';

const DRAFT_KEY = 'pastel-chalk-studio:draft:v1';
const PHOTO_DRAFT_KEY = 'pastel-chalk';
const COACH_KEY = 'pastel-chalk-studio:coach-dismissed:v1';
const MAX_TOUCHUP_UNDO = 40;

const INITIAL_SNAPSHOT: PastelSnapshot = {
  params: DEFAULT_PASTEL_PARAMS,
  isMirrored: false,
};

const COACH_STEPS: ReadonlyArray<CoachMarkStep> = [
  {
    title: 'Load artwork & physical sheet size',
    body: 'Choose a study, upload a photo, or paste from your clipboard (Ctrl+V). Sheet width in inches automatically scales the real Ø 8.65 mm Neocolor II stick and paper grain.',
  },
  {
    title: 'Switch mediums & dissolve with water',
    body: 'Work in native Neocolor II water-soluble wax, Soft/Chalk pastel, or Oil pastel. Dissolve pigment into paper valleys globally or selectively with the Wet Brush (W).',
  },
  {
    title: 'Touch up, calibrate & export layers',
    body: 'Hand-paint (B), smudge (S), or wet (W) areas directly with full undo, calibrate your own swatched tin, check Box 10/15/30 coverage, or send light-to-dark layers to Block Transfer.',
  },
];

const RECIPES: ReadonlyArray<StudioRecipeItem<Partial<PastelChalkParams>>> = [
  {
    id: 'neocolor-water-wash',
    label: 'Neocolor II Water-Wash',
    badge: 'Aquarelle',
    description:
      'Native water-soluble Neocolor II wax strokes activated with water wash, pooling in 300gsm cold-press valleys with drying edge blooms.',
    payload: {
      medium: 'neocolor-ii',
      paperType: 'cold-press',
      paperHex: '#f5f1e8',
      paperScale: 1.0,
      toothStrength: 0.62,
      stickTipWidthMm: NEOCOLOR_II_DIAMETER_MM,
      strokeLengthMm: 28,
      pressure: 0.78,
      layers: 4,
      contourFollow: 0.82,
      smudgeAmount: 0.18,
      impastoRelief: 0.38,
      waterWash: 0.48,
      waterLoad: 0.65,
      washAfterLayer: 2,
      vibrancy: 1.1,
      stickCount: 30,
      disabledStickCodes: [],
    },
  },
  {
    id: 'neocolor-dry-sketch',
    label: 'Neocolor II Dry Wax',
    badge: 'Dry Stick',
    description:
      'Crisp, velvety dry Neocolor II strokes on warm sand Ingres paper — ready for selective hand-brushed wet accents.',
    payload: {
      medium: 'neocolor-ii',
      paperType: 'laid',
      paperHex: '#e7dbc6',
      paperScale: 1.0,
      toothStrength: 0.66,
      stickTipWidthMm: 5.5,
      strokeLengthMm: 20,
      pressure: 0.76,
      layers: 3,
      contourFollow: 0.8,
      smudgeAmount: 0.2,
      impastoRelief: 0.48,
      waterWash: 0,
      waterLoad: 0.55,
      vibrancy: 1.08,
      stickCount: 24,
      disabledStickCodes: [],
    },
  },
  {
    id: 'degas-ingres',
    label: 'Degas Ingres Soft Pastel',
    badge: 'Soft',
    description:
      'Dry chalk strokes catching ribbed Mi-Teintes Sand laid paper with gentle directional chamois smudge.',
    payload: {
      medium: 'soft-pastel',
      paperType: 'laid',
      paperHex: '#e7dbc6',
      paperScale: 1.0,
      toothStrength: 0.72,
      stickTipWidthMm: NEOCOLOR_II_DIAMETER_MM,
      strokeLengthMm: 26,
      pressure: 0.7,
      layers: 3,
      contourFollow: 0.8,
      smudgeAmount: 0.36,
      chalkiness: 0.34,
      waterWash: 0,
      vibrancy: 1.1,
      stickCount: 30,
      disabledStickCodes: [],
    },
  },
  {
    id: 'neocolor-wax-impasto',
    label: 'Buttery Oil Impasto',
    badge: 'Oil/Wax',
    description:
      'Thick opaque oil-pastel strokes on woven linen with rich raking-light ridge relief.',
    payload: {
      medium: 'oil-pastel',
      paperType: 'canvas',
      paperHex: '#f1ece1',
      paperScale: 1.05,
      toothStrength: 0.48,
      stickTipWidthMm: NEOCOLOR_II_DIAMETER_MM,
      strokeLengthMm: 30,
      pressure: 0.84,
      layers: 4,
      contourFollow: 0.85,
      impastoRelief: 0.72,
      waterWash: 0,
      vibrancy: 1.22,
      stickCount: 30,
      disabledStickCodes: [],
    },
  },
  {
    id: 'uart-sanded-landscape',
    label: 'UArt 400 Sanded Pastel',
    badge: '400 Grit',
    description:
      'Vibrant 5-layer build-up packed cleanly into UArt 400-grit mineral-sanded ochre board (4–6 layer sweet spot).',
    payload: {
      medium: 'neocolor-ii',
      paperType: 'sanded',
      paperHex: '#d8c5a3',
      paperScale: 0.95,
      toothStrength: 0.65,
      stickTipWidthMm: 6.0,
      strokeLengthMm: 22,
      pressure: 0.78,
      layers: 5,
      contourFollow: 0.75,
      smudgeAmount: 0.16,
      waterWash: 0.18,
      waterLoad: 0.45,
      washAfterLayer: 1,
      vibrancy: 1.16,
      stickCount: 15,
      disabledStickCodes: getDisabledCodesForSetSize(15),
    },
  },
  {
    id: 'slate-nocturne-chalk',
    label: 'Nocturne Chalk on Slate',
    badge: '10-Tin',
    description:
      'Focused Box-of-10 Neocolor II pull lifted off deep charcoal-slate laid paper.',
    payload: {
      medium: 'soft-pastel',
      paperType: 'laid',
      paperHex: '#3f454d',
      paperScale: 1.1,
      toothStrength: 0.8,
      stickTipWidthMm: 7.0,
      strokeLengthMm: 24,
      pressure: 0.64,
      layers: 3,
      contourFollow: 0.72,
      smudgeAmount: 0.3,
      chalkiness: 0.42,
      waterWash: 0,
      vibrancy: 1.14,
      stickCount: 10,
      disabledStickCodes: getDisabledCodesForSetSize(10),
    },
  },
];

const SHORTCUTS: ReadonlyArray<StudioShortcutItem> = [
  { keys: 'Ctrl / Cmd + Z', action: 'Undo last change or manual brush stroke' },
  { keys: 'Ctrl / Cmd + Y', action: 'Redo change or stroke (also Shift+Ctrl+Z)' },
  { keys: 'Ctrl / Cmd + V', action: 'Paste image from clipboard' },
  { keys: 'V / Z', action: 'Switch Pan / Zoom tool' },
  { keys: 'B / S / W / I', action: 'Pastel Stick / Smudge / Wet Brush / Pick Stick' },
  { keys: '[ / ]', action: 'Decrease / increase manual brush size' },
  { keys: 'M', action: 'Toggle Mirror' },
  { keys: '1 – 6', action: 'Pastel / Wet Wash / Paper Tooth / Tooth Fill / Flow / Stick Map' },
  { keys: '+ / − / 0', action: 'Zoom in, zoom out, fit to screen' },
  { keys: '?', action: 'Toggle keyboard shortcuts' },
  { keys: 'Esc', action: 'Exit full screen' },
];

const VIEW_MODES: Array<{ id: PastelViewMode; label: string }> = [
  { id: 'composite', label: 'Pastel' },
  { id: 'wet-wash', label: 'Wet Wash' },
  { id: 'paper-tooth', label: 'Tooth' },
  { id: 'tooth-fill', label: 'Tooth Fill' },
  { id: 'stroke-flow', label: 'Flow' },
  { id: 'stick-map', label: 'Stick Map' },
];

const TOUCHUP_RAIL_TOOLS: ReadonlyArray<StudioToolItem> = [
  { id: 'paint', label: 'Pastel Stick (Hand Paint)', hotkey: 'B', icon: <IconBrush /> },
  { id: 'smudge', label: 'Chamois / Finger Smudge', hotkey: 'S', icon: <IconSmudge /> },
  { id: 'wet', label: 'Wet Brush (Dissolve & Pool)', hotkey: 'W', icon: <IconWaterDrop /> },
  { id: 'eyedropper', label: 'Pick Stick from Canvas', hotkey: 'I', icon: <IconEyedropper /> },
];

const StickAngleInput: FC<{
  code: string;
  name: string;
  value?: number;
  autoAngleDeg: number;
  onChange: (code: string, next?: number) => void;
}> = memo(({ code, name, value, autoAngleDeg, onChange }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const isCustom = typeof value === 'number' && Number.isFinite(value);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      if (isCustom) onChange(code, undefined);
    } else {
      const parsed = parseFloat(trimmed);
      if (Number.isFinite(parsed)) {
        const clamped = Math.min(180, Math.max(0, Math.round(parsed)));
        if (clamped !== value) onChange(code, clamped);
      }
    }
    setDraft(null);
  };

  return (
    <span className="inline-flex items-center gap-0.5 shrink-0">
      <input
        type="number"
        min={0}
        max={180}
        step={5}
        value={draft ?? (isCustom ? String(Math.round(value)) : '')}
        placeholder={`${Math.round(autoAngleDeg)}°`}
        aria-label={`${code} ${name} stroke angle degrees`}
        title={
          isCustom
            ? `Custom angle ${Math.round(value)}° for ${code} ${name} (clear to follow overall angle)`
            : `Auto angle ~${Math.round(autoAngleDeg)}° — type 0–180° to lock ${code} ${name}`
        }
        onFocus={() => setDraft(isCustom ? String(Math.round(value)) : '')}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          if (raw.trim() === '') {
            if (isCustom) onChange(code, undefined);
            return;
          }
          const parsed = parseFloat(raw);
          if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 180) {
            onChange(code, Math.round(parsed));
          }
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit(e.currentTarget.value);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
        className={`w-11 px-1 py-0.5 text-[10px] text-center font-mono rounded border bg-paper-bg dark:bg-carbon-bg focus:outline-none focus-visible:ring-1 focus-visible:ring-paper-accent ${
          isCustom
            ? 'border-blue-500/60 text-blue-700 dark:text-blue-300 font-semibold'
            : 'border-paper-border/70 dark:border-carbon-border/70 text-paper-muted dark:text-carbon-muted'
        }`}
      />
      {isCustom && (
        <button
          type="button"
          onClick={() => onChange(code, undefined)}
          aria-label={`Reset ${code} ${name} angle to auto`}
          title="Reset to automatic angle"
          className="px-1 py-0.5 text-[10px] leading-none rounded text-paper-muted hover:text-paper-text dark:text-carbon-muted dark:hover:text-carbon-text cursor-pointer"
        >
          ×
        </button>
      )}
    </span>
  );
});

function stripCalibratedPalette(params: PastelChalkParams): PastelChalkParams {
  if (!params.calibratedPalette) return params;
  const { calibratedPalette: _omit, ...rest } = params;
  return rest;
}

function stringArraysEqual(a?: ReadonlyArray<string>, b?: ReadonlyArray<string>): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function numberRecordsEqual(
  a?: Record<string, number>,
  b?: Record<string, number>
): boolean {
  if (a === b) return true;
  const aKeys = a ? Object.keys(a) : [];
  const bKeys = b ? Object.keys(b) : [];
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    const k = aKeys[i];
    if (a?.[k] !== b?.[k]) return false;
  }
  return true;
}

function snapshotsEqual(a: PastelSnapshot, b: PastelSnapshot): boolean {
  if (a === b) return true;
  if (a.isMirrored !== b.isMirrored) return false;
  const p = a.params;
  const q = b.params;
  if (p === q) return true;
  return (
    p.medium === q.medium &&
    p.paperType === q.paperType &&
    p.paperHex === q.paperHex &&
    p.paperScale === q.paperScale &&
    p.toothStrength === q.toothStrength &&
    p.strokeWidth === q.strokeWidth &&
    p.strokeLength === q.strokeLength &&
    p.physicalScaleLock === q.physicalScaleLock &&
    p.stickTipWidthMm === q.stickTipWidthMm &&
    p.strokeLengthMm === q.strokeLengthMm &&
    p.pressure === q.pressure &&
    p.layers === q.layers &&
    p.contourFollow === q.contourFollow &&
    p.strokeAngleDeg === q.strokeAngleDeg &&
    (p.colorAngleSpreadDeg ?? 0) === (q.colorAngleSpreadDeg ?? 0) &&
    p.smudgeAmount === q.smudgeAmount &&
    p.chalkiness === q.chalkiness &&
    p.impastoRelief === q.impastoRelief &&
    p.waterWash === q.waterWash &&
    p.waterLoad === q.waterLoad &&
    (p.brushAgitation ?? 0.42) === (q.brushAgitation ?? 0.42) &&
    (p.boardTiltDeg ?? 0) === (q.boardTiltDeg ?? 0) &&
    (p.paperAbsorbency ?? 0.58) === (q.paperAbsorbency ?? 0.58) &&
    (p.dryingSpeed ?? 1.0) === (q.dryingSpeed ?? 1.0) &&
    (p.washAfterLayer ?? 1) === (q.washAfterLayer ?? 1) &&
    p.vibrancy === q.vibrancy &&
    p.trueStickColor === q.trueStickColor &&
    (p.subtractiveMixing !== false) === (q.subtractiveMixing !== false) &&
    (p.allowStickMixes !== false) === (q.allowStickMixes !== false) &&
    (p.mixBlendStrength ?? 0.6) === (q.mixBlendStrength ?? 0.6) &&
    p.stickCount === q.stickCount &&
    p.seed === q.seed &&
    p.drawingWidthIn === q.drawingWidthIn &&
    (p.formMode ?? 'classic-scatter') === (q.formMode ?? 'classic-scatter') &&
    (p.edgeLockStrength ?? 0.72) === (q.edgeLockStrength ?? 0.72) &&
    (p.ribbonCurvature ?? 0.72) === (q.ribbonCurvature ?? 0.72) &&
    (p.regionScale ?? 1.0) === (q.regionScale ?? 1.0) &&
    (p.facetAngleSpreadDeg ?? 45) === (q.facetAngleSpreadDeg ?? 45) &&
    (p.errorFocus ?? 0.68) === (q.errorFocus ?? 0.68) &&
    (p.contourLineStrength ?? 0.72) === (q.contourLineStrength ?? 0.72) &&
    (p.contourLineWidth ?? 0.75) === (q.contourLineWidth ?? 0.75) &&
    (p.planarOutlineStrength ?? 0) === (q.planarOutlineStrength ?? 0) &&
    (p.formSimplification ?? 0.55) === (q.formSimplification ?? 0.55) &&
    (p.markVariation ?? 0.35) === (q.markVariation ?? 0.35) &&
    stringArraysEqual(p.disabledStickCodes, q.disabledStickCodes) &&
    numberRecordsEqual(p.stickAngles, q.stickAngles)
  );
}

function validateSnapshot(raw: unknown): PastelSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawParams =
    obj.params && typeof obj.params === 'object' ? (obj.params as Record<string, unknown>) : obj;
  const merged: PastelChalkParams = {
    ...DEFAULT_PASTEL_PARAMS,
    ...(rawParams as Partial<PastelChalkParams>),
  };
  if (
    merged.medium !== 'soft-pastel' &&
    merged.medium !== 'neocolor-ii' &&
    merged.medium !== 'oil-pastel'
  ) {
    merged.medium = 'neocolor-ii';
  }
  if (!PAPER_TYPE_OPTIONS.some((p) => p.id === merged.paperType)) {
    merged.paperType = 'cold-press';
  }
  const validCodes = new Set(NEOCOLOR_II_30_SET.map((s) => s.code));
  merged.trueStickColor = Boolean(merged.trueStickColor);
  merged.physicalScaleLock =
    typeof rawParams.physicalScaleLock === 'boolean' ? rawParams.physicalScaleLock : true;
  merged.stickTipWidthMm = Math.min(
    18,
    Math.max(2.5, Number(merged.stickTipWidthMm) || NEOCOLOR_II_DIAMETER_MM)
  );
  merged.strokeLengthMm = Math.min(
    80,
    Math.max(4, Number(merged.strokeLengthMm) || DEFAULT_PASTEL_PARAMS.strokeLengthMm)
  );
  merged.strokeLength = Math.min(
    80,
    Math.max(6, Math.round(Number(merged.strokeLength) || DEFAULT_PASTEL_PARAMS.strokeLength))
  );
  merged.layers = Math.min(
    PASTEL_LAYERS_MAX,
    Math.max(
      PASTEL_LAYERS_MIN,
      Math.round(Number(merged.layers) || DEFAULT_PASTEL_PARAMS.layers)
    )
  );
  merged.strokeAngleDeg = Math.min(
    180,
    Math.max(0, Math.round(Number(merged.strokeAngleDeg ?? DEFAULT_PASTEL_PARAMS.strokeAngleDeg)))
  );
  merged.colorAngleSpreadDeg = Math.min(
    90,
    Math.max(0, Math.round(Number(merged.colorAngleSpreadDeg ?? 0)))
  );
  const rawStickAngles = rawParams.stickAngles;
  const cleanStickAngles: Record<string, number> = {};
  if (rawStickAngles && typeof rawStickAngles === 'object' && !Array.isArray(rawStickAngles)) {
    for (const [code, deg] of Object.entries(rawStickAngles as Record<string, unknown>)) {
      if (validCodes.has(code) && typeof deg === 'number' && Number.isFinite(deg)) {
        cleanStickAngles[code] = Math.min(180, Math.max(0, Math.round(deg)));
      }
    }
  }
  merged.stickAngles = cleanStickAngles;
  merged.waterWash = Math.min(1, Math.max(0, Number(merged.waterWash) || 0));
  merged.waterLoad = Math.min(1, Math.max(0.1, Number(merged.waterLoad) || 0.55));
  merged.washAfterLayer = rawParams.washAfterLayer === 2 ? 2 : 1;
  merged.subtractiveMixing =
    typeof rawParams.subtractiveMixing === 'boolean' ? rawParams.subtractiveMixing : true;
  merged.allowStickMixes =
    typeof rawParams.allowStickMixes === 'boolean' ? rawParams.allowStickMixes : true;
  merged.mixBlendStrength = Math.min(
    1,
    Math.max(
      0,
      typeof rawParams.mixBlendStrength === 'number' && Number.isFinite(rawParams.mixBlendStrength)
        ? rawParams.mixBlendStrength
        : DEFAULT_PASTEL_PARAMS.mixBlendStrength ?? 0.6
    )
  );
  merged.stickCount = Math.min(30, Math.max(4, Math.round(Number(merged.stickCount) || 30)));
  merged.disabledStickCodes = Array.isArray(merged.disabledStickCodes)
    ? merged.disabledStickCodes.filter((c): c is string => typeof c === 'string' && validCodes.has(c))
    : [];
  merged.formMode = isValidPastelFormMode(rawParams.formMode)
    ? rawParams.formMode
    : 'classic-scatter';
  merged.edgeLockStrength = Math.min(
    1,
    Math.max(
      0,
      typeof rawParams.edgeLockStrength === 'number' && Number.isFinite(rawParams.edgeLockStrength)
        ? rawParams.edgeLockStrength
        : DEFAULT_PASTEL_PARAMS.edgeLockStrength ?? 0.72
    )
  );
  merged.ribbonCurvature = Math.min(
    1,
    Math.max(
      0,
      typeof rawParams.ribbonCurvature === 'number' && Number.isFinite(rawParams.ribbonCurvature)
        ? rawParams.ribbonCurvature
        : DEFAULT_PASTEL_PARAMS.ribbonCurvature ?? 0.72
    )
  );
  merged.regionScale = Math.min(
    2.5,
    Math.max(
      0.25,
      typeof rawParams.regionScale === 'number' && Number.isFinite(rawParams.regionScale)
        ? rawParams.regionScale
        : DEFAULT_PASTEL_PARAMS.regionScale ?? 1.0
    )
  );
  merged.facetAngleSpreadDeg = Math.min(
    90,
    Math.max(
      0,
      typeof rawParams.facetAngleSpreadDeg === 'number' &&
        Number.isFinite(rawParams.facetAngleSpreadDeg)
        ? Math.round(rawParams.facetAngleSpreadDeg)
        : DEFAULT_PASTEL_PARAMS.facetAngleSpreadDeg ?? 45
    )
  );
  merged.errorFocus = Math.min(
    1,
    Math.max(
      0,
      typeof rawParams.errorFocus === 'number' && Number.isFinite(rawParams.errorFocus)
        ? rawParams.errorFocus
        : DEFAULT_PASTEL_PARAMS.errorFocus ?? 0.68
    )
  );
  merged.contourLineStrength = Math.min(
    1,
    Math.max(
      0,
      typeof rawParams.contourLineStrength === 'number' &&
        Number.isFinite(rawParams.contourLineStrength)
        ? rawParams.contourLineStrength
        : DEFAULT_PASTEL_PARAMS.contourLineStrength ?? 0.72
    )
  );
  merged.contourLineWidth = Math.min(
    1.6,
    Math.max(
      0.4,
      typeof rawParams.contourLineWidth === 'number' && Number.isFinite(rawParams.contourLineWidth)
        ? rawParams.contourLineWidth
        : DEFAULT_PASTEL_PARAMS.contourLineWidth ?? 0.75
    )
  );
  merged.planarOutlineStrength = Math.min(
    1,
    Math.max(
      0,
      typeof rawParams.planarOutlineStrength === 'number' &&
        Number.isFinite(rawParams.planarOutlineStrength)
        ? rawParams.planarOutlineStrength
        : DEFAULT_PASTEL_PARAMS.planarOutlineStrength ?? 0
    )
  );
  merged.formSimplification = Math.min(
    1,
    Math.max(
      0,
      typeof rawParams.formSimplification === 'number' &&
        Number.isFinite(rawParams.formSimplification)
        ? rawParams.formSimplification
        : DEFAULT_PASTEL_PARAMS.formSimplification ?? 0.55
    )
  );
  merged.markVariation = Math.min(
    1,
    Math.max(
      0,
      typeof rawParams.markVariation === 'number' &&
        Number.isFinite(rawParams.markVariation)
        ? rawParams.markVariation
        : DEFAULT_PASTEL_PARAMS.markVariation ?? 0.35
    )
  );
  delete merged.calibratedPalette;
  return {
    params: merged,
    isMirrored: typeof obj.isMirrored === 'boolean' ? obj.isMirrored : false,
  };
}

function validateDraft(raw: unknown): PastelDraft | null {
  const snap = validateSnapshot(raw);
  if (!snap) return null;
  const obj = raw as Record<string, unknown>;
  return {
    ...snap,
    imageTransforms: validateImageTransforms(obj.imageTransforms),
    maxDimension: clampWorkingResolution(obj.maxDimension, STUDIO_WORKING_RES_DEFAULT),
    studioMode: obj.studioMode === 'simple' || obj.studioMode === 'pro' ? obj.studioMode : 'pro',
    compareMode:
      obj.compareMode === 'output' || obj.compareMode === 'source' || obj.compareMode === 'split'
        ? obj.compareMode
        : 'output',
    activeCalibrationId:
      typeof obj.activeCalibrationId === 'string' ? obj.activeCalibrationId : null,
  };
}

export const PastelChalkStudio: FC<{ initialImageSrc?: string }> = ({ initialImageSrc }) => {
  const history = useSnapshotHistory<PastelSnapshot>(INITIAL_SNAPSHOT, {
    isEqual: snapshotsEqual,
  });
  const { params: baseParams, isMirrored } = history.state;

  const [activeRecipeId, setActiveRecipeId] = useState<string | null>('neocolor-water-wash');
  const [maxDimension, setMaxDimension] = useState<number>(STUDIO_WORKING_RES_DEFAULT);
  const [viewMode, setViewMode] = useState<PastelViewMode>('composite');
  const [exportDpi, setExportDpi] = useState<number>(300);
  const [exportFormat, setExportFormat] = useState<ExportImageFormat>('png');
  const [exportQuality, setExportQuality] = useState<number>(DEFAULT_EXPORT_QUALITY);
  const [exportPreviewBytes, setExportPreviewBytes] = useState<number | null>(null);
  const [isEstimatingExportSize, setIsEstimatingExportSize] = useState<boolean>(false);
  const [mirrorTransferLayers, setMirrorTransferLayers] = useState<boolean>(true);
  const [draftHydrated, setDraftHydrated] = useState(false);

  // Swatch calibration profiles (persisted locally in IndexedDB)
  const [calibrationProfiles, setCalibrationProfiles] = useState<NeocolorCalibrationProfile[]>([]);
  const [calibrationsHydrated, setCalibrationsHydrated] = useState(false);
  const [activeCalibrationId, setActiveCalibrationId] = useState<string | null>(null);
  const [isCalibrationOpen, setIsCalibrationOpen] = useState(false);

  // Manual touch-up tool state & dirty-rect undo/redo refs
  const [brushRadiusPx, setBrushRadiusPx] = useState<number>(14);
  const [brushStrength, setBrushStrength] = useState<number>(0.75);
  const [brushWaterLoad, setBrushWaterLoad] = useState<number>(0.6);
  const [activeStickCode, setActiveStickCode] = useState<string>('140');
  const [activeMixBrush, setActiveMixBrush] = useState<ActiveMixBrushSelection | null>(null);
  const [solverTargetHex, setSolverTargetHex] = useState<string>('#3f8b4a');
  const [inspectMixRequest, setInspectMixRequest] = useState<{
    nonce: number;
    primaryCode: string;
    secondaryCode: string;
    secondaryRatio: number;
  } | null>(null);
  const [touchUpCount, setTouchUpCount] = useState<number>(0);
  const [touchUpVersion, setTouchUpVersion] = useState<number>(0);
  const [canUndoTouchUp, setCanUndoTouchUp] = useState<boolean>(false);
  const [canRedoTouchUp, setCanRedoTouchUp] = useState<boolean>(false);
  const [isExportingLayers, setIsExportingLayers] = useState<boolean>(false);
  const [inspectorTab, setInspectorTab] = useState<string>('media');

  const workingSurfaceRef = useRef<PastelWorkingSurface | null>(null);
  const strokeCowSnapshotRef = useRef<TiledCowSurfaceSnapshot | null>(null);
  const strokeDirtyRectRef = useRef<DirtyRect | null>(null);
  const pendingPaintDirtyRectRef = useRef<DirtyRect | null>(null);
  const skipNextTouchUpPaintRef = useRef<boolean>(false);
  const outputImageDataRef = useRef<ImageData | null>(null);
  const strokePointsRef = useRef<TouchUpPoint[]>([]);
  const pendingStrokePointsRef = useRef<TouchUpPoint[]>([]);
  const activePaintBrushRef = useRef<ResolvedPaintBrushSpec | null>(null);
  const activeStrokeToolRef = useRef<PastelTouchUpTool | null>(null);
  const lastPointRef = useRef<TouchUpPoint | null>(null);
  const touchUpUndoRef = useRef<TiledTouchUpHistoryEntry[]>([]);
  const touchUpRedoRef = useRef<TiledTouchUpHistoryEntry[]>([]);
  const undoTimelineRef = useRef<TimelineKind[]>([]);
  const redoTimelineRef = useRef<TimelineKind[]>([]);
  const rafPaintRef = useRef<number | null>(null);
  const rafStrokeFlushRef = useRef<number | null>(null);

  const trueStickColorId = useId();
  const subtractiveMixingId = useId();
  const allowStickMixesId = useId();
  const physicalScaleId = useId();
  const mirrorTransferId = useId();

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeCalibrationProfile = useMemo(
    () => calibrationProfiles.find((p) => p.id === activeCalibrationId) ?? null,
    [calibrationProfiles, activeCalibrationId]
  );

  // Merge active scanned calibration palette into worker params without polluting localStorage draft
  const params = useMemo<PastelChalkParams>(() => {
    if (!activeCalibrationProfile) return baseParams;
    return {
      ...baseParams,
      calibratedPalette: activeCalibrationProfile.entries,
    };
  }, [baseParams, activeCalibrationProfile]);

  const disabledStickSet = useMemo(
    () => new Set(params.disabledStickCodes),
    [params.disabledStickCodes]
  );

  const enabledStickCodes = useMemo(() => {
    const list = NEOCOLOR_II_30_SET.filter((s) => !disabledStickSet.has(s.code)).map((s) => s.code);
    return list.length > 0 ? list : NEOCOLOR_II_30_SET.map((s) => s.code);
  }, [disabledStickSet]);

  const syncTouchUpFlags = useCallback(() => {
    setTouchUpCount(touchUpUndoRef.current.length);
    setCanUndoTouchUp(touchUpUndoRef.current.length > 0);
    setCanRedoTouchUp(touchUpRedoRef.current.length > 0);
  }, []);

  const historyUpdate = history.update;
  const historyUndo = history.undo;
  const historyRedo = history.redo;
  const historyCanUndoRef = useRef(history.canUndo);
  historyCanUndoRef.current = history.canUndo;
  const historyCanRedoRef = useRef(history.canRedo);
  historyCanRedoRef.current = history.canRedo;

  const updateParams = useCallback(
    (patch: Partial<PastelChalkParams>, coalesceKey: string | null = null) => {
      setActiveRecipeId(null);
      historyUpdate((prev) => ({ ...prev, params: { ...prev.params, ...patch } }), coalesceKey);
      const last = undoTimelineRef.current[undoTimelineRef.current.length - 1];
      if (!coalesceKey || last !== 'param') {
        undoTimelineRef.current.push('param');
      }
      redoTimelineRef.current = [];
    },
    [historyUpdate]
  );

  const handleSelectLayersFromChart = useCallback(
    (next: number) => updateParams({ layers: next }, 'layers'),
    [updateParams]
  );

  const handleToggleToothFillView = useCallback(() => {
    setViewMode((prev) => (prev === 'tooth-fill' ? 'composite' : 'tooth-fill'));
  }, []);

  const handleStickAngleChange = useCallback(
    (code: string, nextDeg?: number) => {
      setActiveRecipeId(null);
      historyUpdate((prev) => {
        const nextMap = { ...(prev.params.stickAngles ?? {}) };
        if (typeof nextDeg === 'number') {
          nextMap[code] = nextDeg;
        } else {
          delete nextMap[code];
        }
        return { ...prev, params: { ...prev.params, stickAngles: nextMap } };
      }, `stickAngle:${code}`);
      const last = undoTimelineRef.current[undoTimelineRef.current.length - 1];
      if (last !== 'param') undoTimelineRef.current.push('param');
      redoTimelineRef.current = [];
    },
    [historyUpdate]
  );

  // Unified chronological Undo / Redo across both parameter changes and manual touch-up strokes
  const handleUnifiedUndo = useCallback(() => {
    const top = undoTimelineRef.current[undoTimelineRef.current.length - 1];
    if (top === 'touchup' && touchUpUndoRef.current.length > 0 && workingSurfaceRef.current) {
      undoTimelineRef.current.pop();
      const entry = touchUpUndoRef.current.pop()!;
      const dirty = restoreTiledSurfacePatch(workingSurfaceRef.current, entry.before);
      pendingPaintDirtyRectRef.current = unionDirtyRects(pendingPaintDirtyRectRef.current, dirty);
      touchUpRedoRef.current.push(entry);
      redoTimelineRef.current.push('touchup');
      syncTouchUpFlags();
      setTouchUpVersion((v) => v + 1);
      return;
    }
    if (historyCanUndoRef.current) {
      if (top === 'param') {
        undoTimelineRef.current.pop();
        redoTimelineRef.current.push('param');
      }
      historyUndo();
      return;
    }
    if (touchUpUndoRef.current.length > 0 && workingSurfaceRef.current) {
      const entry = touchUpUndoRef.current.pop()!;
      const dirty = restoreTiledSurfacePatch(workingSurfaceRef.current, entry.before);
      pendingPaintDirtyRectRef.current = unionDirtyRects(pendingPaintDirtyRectRef.current, dirty);
      touchUpRedoRef.current.push(entry);
      syncTouchUpFlags();
      setTouchUpVersion((v) => v + 1);
    }
  }, [historyUndo, syncTouchUpFlags]);

  const handleUnifiedRedo = useCallback(() => {
    const top = redoTimelineRef.current[redoTimelineRef.current.length - 1];
    if (top === 'touchup' && touchUpRedoRef.current.length > 0 && workingSurfaceRef.current) {
      redoTimelineRef.current.pop();
      const entry = touchUpRedoRef.current.pop()!;
      const dirty = restoreTiledSurfacePatch(workingSurfaceRef.current, entry.after);
      pendingPaintDirtyRectRef.current = unionDirtyRects(pendingPaintDirtyRectRef.current, dirty);
      touchUpUndoRef.current.push(entry);
      undoTimelineRef.current.push('touchup');
      syncTouchUpFlags();
      setTouchUpVersion((v) => v + 1);
      return;
    }
    if (historyCanRedoRef.current) {
      if (top === 'param') {
        redoTimelineRef.current.pop();
        undoTimelineRef.current.push('param');
      }
      historyRedo();
      return;
    }
    if (touchUpRedoRef.current.length > 0 && workingSurfaceRef.current) {
      const entry = touchUpRedoRef.current.pop()!;
      const dirty = restoreTiledSurfacePatch(workingSurfaceRef.current, entry.after);
      pendingPaintDirtyRectRef.current = unionDirtyRects(pendingPaintDirtyRectRef.current, dirty);
      touchUpUndoRef.current.push(entry);
      syncTouchUpFlags();
      setTouchUpVersion((v) => v + 1);
    }
  }, [historyRedo, syncTouchUpFlags]);

  const wsRef = useRef<{ setActiveRailTool?: (tool: string) => void }>({});

  const handleExtraKey = useCallback(
    (key: string) => {
      if (key === 'm') {
        historyUpdate((prev) => ({ ...prev, isMirrored: !prev.isMirrored }), null);
        undoTimelineRef.current.push('param');
        redoTimelineRef.current = [];
      } else if (key === '1') {
        setViewMode('composite');
      } else if (key === '2') {
        setViewMode('wet-wash');
      } else if (key === '3') {
        setViewMode('paper-tooth');
      } else if (key === '4') {
        setViewMode('tooth-fill');
      } else if (key === '5') {
        setViewMode('stroke-flow');
      } else if (key === '6') {
        setViewMode('stick-map');
      } else if (key === 'b') {
        wsRef.current.setActiveRailTool?.('paint');
      } else if (key === 's') {
        wsRef.current.setActiveRailTool?.('smudge');
      } else if (key === 'w') {
        wsRef.current.setActiveRailTool?.('wet');
      } else if (key === 'i') {
        wsRef.current.setActiveRailTool?.('eyedropper');
      } else if (key === '[') {
        setBrushRadiusPx((r) => Math.max(4, r - 3));
      } else if (key === ']') {
        setBrushRadiusPx((r) => Math.min(60, r + 3));
      }
    },
    [historyUpdate]
  );

  const ws = useStudioWorkspace({
    onUndo: handleUnifiedUndo,
    onRedo: handleUnifiedRedo,
    onExtraKey: handleExtraKey,
  });
  wsRef.current.setActiveRailTool = ws.setActiveRailTool;

  // Hydrate saved draft + IndexedDB calibration profiles on mount
  useEffect(() => {
    const saved = loadDraft(DRAFT_KEY, validateDraft);
    if (saved) {
      const savedSnap: PastelSnapshot = { params: saved.params, isMirrored: saved.isMirrored };
      if (!snapshotsEqual(savedSnap, INITIAL_SNAPSHOT)) history.replace(savedSnap);
      ws.setImageTransforms(saved.imageTransforms);
      setMaxDimension(saved.maxDimension);
      ws.setStudioMode(saved.studioMode);
      ws.setCompareMode(saved.compareMode);
      if (saved.activeCalibrationId) setActiveCalibrationId(saved.activeCalibrationId);
    }
    setDraftHydrated(true);

    let cancelled = false;
    void listCalibrationProfiles()
      .then((list) => {
        if (!cancelled) setCalibrationProfiles(list);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCalibrationsHydrated(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draftPayload = useMemo<PastelDraft>(
    () => ({
      params: stripCalibratedPalette(history.state.params),
      isMirrored: history.state.isMirrored,
      imageTransforms: ws.imageTransforms,
      maxDimension,
      studioMode: ws.studioMode,
      compareMode: ws.compareMode,
      activeCalibrationId,
    }),
    [
      history.state,
      ws.imageTransforms,
      maxDimension,
      ws.studioMode,
      ws.compareMode,
      activeCalibrationId,
    ]
  );
  useDraftAutoSave(DRAFT_KEY, draftPayload, draftHydrated);

  const clearTouchUps = useCallback(
    (silent = false) => {
      touchUpUndoRef.current = [];
      touchUpRedoRef.current = [];
      undoTimelineRef.current = undoTimelineRef.current.filter((k) => k !== 'touchup');
      redoTimelineRef.current = redoTimelineRef.current.filter((k) => k !== 'touchup');
      syncTouchUpFlags();
      if (!silent) ws.notify('Cleared manual touch-up strokes.');
    },
    [syncTouchUpFlags, ws.notify]
  );

  const [outputRenderVersion, setOutputRenderVersion] = useState(0);
  const isReadyForInitialLoad = draftHydrated && (!activeCalibrationId || calibrationsHydrated);
  const previewRestore = useStudioPreviewRestore({
    studioKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    disableRestore: Boolean(initialImageSrc),
    forceWake: isReadyForInitialLoad && (ws.compareMode !== 'output' || viewMode !== 'composite'),
  });
  const lazyWakeKey = previewRestore.shouldDeferCompute
    ? JSON.stringify({
        state: history.state,
        maxDimension,
        imageTransforms: ws.imageTransforms,
        viewMode,
        compareMode: ws.compareMode,
        activeRailTool: ws.activeRailTool,
        isExportOpen: ws.isExportOpen,
        isImageEditorOpen: ws.isImageEditorOpen,
        isCalibrationOpen,
        activeCalibrationId,
      })
    : '';
  useLazyWakeOnChange(
    previewRestore.shouldDeferCompute,
    isReadyForInitialLoad,
    lazyWakeKey,
    previewRestore.wake
  );

  const clearPreviewRef = useRef<() => void>(() => {});
  const handleSourceReplaced = useCallback(() => {
    ws.setImageTransforms(DEFAULT_IMAGE_TRANSFORMS);
    clearTouchUps(true);
    clearPreviewRef.current();
  }, [ws.setImageTransforms, clearTouchUps]);

  const image = useStudioImageSource({
    initialImageSrc,
    draftStorageKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    deferInitialLoad: !isReadyForInitialLoad || previewRestore.shouldDeferCompute,
    sourceCanvasRef,
    maxDimension,
    transforms: ws.imageTransforms,
    onSourceReplaced: handleSourceReplaced,
  });

  useEffect(() => {
    if (image.loadError) {
      ws.notify(image.loadError, 'error');
      image.setLoadError(null);
    }
  }, [image.loadError, image.setLoadError, ws.notify]);

  // Auto-load incoming cross-studio handoff when opened with ?handoff=1
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      new URLSearchParams(window.location.search).get('handoff') !== '1'
    ) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const payload = await consumeStudioHandoff('pastel-chalk');
      if (!payload || cancelled || payload.kind !== 'image') return;
      const copy = new Uint8Array(payload.bytes.byteLength);
      copy.set(payload.bytes);
      image.handleFile(new File([copy], `${payload.name || 'handoff'}.png`, { type: 'image/png' }));
      if (typeof payload.physicalWidthIn === 'number' && payload.physicalWidthIn > 0) {
        history.update(
          (prev) => ({
            ...prev,
            params: { ...prev.params, drawingWidthIn: payload.physicalWidthIn! },
          }),
          null
        );
      }
      ws.notify(`Loaded "${payload.name}" from ${payload.sourceStudio} studio.`);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const {
    result: rawResult,
    progress: liveProgress,
    isProcessing,
    error: workerError,
    exportReductionBundle,
    replayTouchUpOpsAsync,
    calibrateSwatchScanAsync,
    runSyntheticCalibrationAsync,
  } = usePastelChalkWorker(sourceCanvasRef, image.imageVersion, params);

  // Sync mutable working surface lazily: avoid cloning ~500 MB until the user actually draws a touch-up.
  // When recorded touch-up strokes exist, replay them deterministically (offloading heavy replays to the worker).
  useEffect(() => {
    if (!rawResult || rawResult.width === 0) {
      workingSurfaceRef.current = null;
      outputImageDataRef.current = null;
      pendingPaintDirtyRectRef.current = null;
      return;
    }
    const existingOps = touchUpUndoRef.current.map((e) => e.op);
    if (existingOps.length === 0) {
      workingSurfaceRef.current = null;
      pendingPaintDirtyRectRef.current = null;
      // The rawResult repaint effect handles the single full paint; skip duplicate touchUpVersion repaint
      skipNextTouchUpPaintRef.current = true;
      setTouchUpVersion((v) => v + 1);
      return;
    }

    const offloadToWorker =
      existingOps.length > 2 || Math.max(rawResult.width, rawResult.height) > 1200;

    if (!offloadToWorker) {
      const replayed = replayTouchUpOpsTiled(rawResult, existingOps, params);
      trimTiledHistoryStack(replayed.history, MAX_TOUCHUP_UNDO, DEFAULT_TOUCHUP_HISTORY_MAX_BYTES);
      workingSurfaceRef.current = replayed.surface;
      touchUpUndoRef.current = replayed.history;
      touchUpRedoRef.current = [];
      syncTouchUpFlags();
      pendingPaintDirtyRectRef.current = null;
      // rawResult effect in this same commit paints the already-replayed workingSurfaceRef once
      skipNextTouchUpPaintRef.current = true;
      setTouchUpVersion((v) => v + 1);
      return;
    }

    let cancelled = false;
    workingSurfaceRef.current = null;
    void replayTouchUpOpsAsync(rawResult, existingOps, params)
      .then((replayed) => {
        if (cancelled) return;
        trimTiledHistoryStack(replayed.history, MAX_TOUCHUP_UNDO, DEFAULT_TOUCHUP_HISTORY_MAX_BYTES);
        workingSurfaceRef.current = replayed.surface;
        touchUpUndoRef.current = replayed.history;
        touchUpRedoRef.current = [];
        syncTouchUpFlags();
        pendingPaintDirtyRectRef.current = null;
        skipNextTouchUpPaintRef.current = false;
        setTouchUpVersion((v) => v + 1);
      })
      .catch(() => {
        if (cancelled) return;
        const replayed = replayTouchUpOpsTiled(rawResult, existingOps, params);
        trimTiledHistoryStack(replayed.history, MAX_TOUCHUP_UNDO, DEFAULT_TOUCHUP_HISTORY_MAX_BYTES);
        workingSurfaceRef.current = replayed.surface;
        touchUpUndoRef.current = replayed.history;
        touchUpRedoRef.current = [];
        syncTouchUpFlags();
        pendingPaintDirtyRectRef.current = null;
        skipNextTouchUpPaintRef.current = false;
        setTouchUpVersion((v) => v + 1);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawResult]);

  // Overlay live working surface (manual touch-ups) + physical sheet dimensions
  const result = useMemo(() => {
    if (!rawResult || rawResult.width === 0) return rawResult;
    const baseView =
      workingSurfaceRef.current &&
      workingSurfaceRef.current.width === rawResult.width &&
      workingSurfaceRef.current.height === rawResult.height
        ? surfaceToResultView(rawResult, workingSurfaceRef.current)
        : rawResult;

    const physicalWidthMm = Math.round(Math.max(20, params.drawingWidthIn * 25.4) * 10) / 10;
    const physicalHeightMm =
      Math.round(physicalWidthMm * (rawResult.height / rawResult.width) * 10) / 10;

    return {
      ...baseView,
      preflight: {
        ...baseView.preflight,
        physicalWidthMm,
        physicalHeightMm,
      },
    };
    // touchUpVersion intentionally triggers fresh view when mutable surface buffers update
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawResult, params.drawingWidthIn, touchUpVersion]);

  const shoppingReport = useMemo(
    () => analyzeNeocolorShopping(result?.sticks ?? []),
    [result?.sticks]
  );

  const usedStickByCode = useMemo(() => {
    const map = new Map<string, PastelStickSwatch>();
    if (result?.sticks) {
      for (const s of result.sticks) map.set(s.code, s);
    }
    return map;
  }, [result?.sticks]);

  const sortedUsedSticks = useMemo(
    () => (result?.sticks ? [...result.sticks].sort((a, b) => b.coveragePct - a.coveragePct) : []),
    [result?.sticks]
  );

  const physicalMetrics = useMemo(
    () =>
      resolvePhysicalStrokeMetrics(
        result?.width || image.workingSize.width || maxDimension,
        params
      ),
    [result?.width, image.workingSize.width, maxDimension, params]
  );

  useEffect(() => {
    if (workerError) ws.notify(workerError, 'error');
  }, [workerError, ws.notify]);

  const paintOutputCanvasNow = useCallback(
    (dirtyRect?: DirtyRect | null) => {
      if (rafPaintRef.current !== null) {
        window.cancelAnimationFrame(rafPaintRef.current);
        rafPaintRef.current = null;
      }
      const canvas = outputCanvasRef.current;
      if (!canvas || !rawResult || rawResult.width === 0 || rawResult.height === 0) return;
      const activeView =
        workingSurfaceRef.current &&
        workingSurfaceRef.current.width === rawResult.width &&
        workingSurfaceRef.current.height === rawResult.height
          ? surfaceToResultView(rawResult, workingSurfaceRef.current)
          : rawResult;
      const w = activeView.width;
      const h = activeView.height;
      const resized = canvas.width !== w || canvas.height !== h;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const existingImg = outputImageDataRef.current;
      if (
        dirtyRect &&
        !resized &&
        existingImg &&
        existingImg.width === w &&
        existingImg.height === h
      ) {
        const painted = renderPastelViewRectRgba(
          activeView,
          viewMode,
          params.paperHex,
          existingImg.data,
          dirtyRect,
          {
            toothStrength: params.toothStrength,
            impastoRelief: params.impastoRelief,
          }
        );
        ctx.putImageData(
          existingImg,
          0,
          0,
          painted.x0,
          painted.y0,
          painted.x1 - painted.x0 + 1,
          painted.y1 - painted.y0 + 1
        );
        return;
      }

      // Direct-write into reusable ImageData.data (zero 66 MB intermediate buffer allocation or memcpy)
      const reusable = getReusableImageData(canvas, ctx, w, h);
      renderPastelViewRgba(
        activeView,
        viewMode,
        params.paperHex,
        {
          toothStrength: params.toothStrength,
          impastoRelief: params.impastoRelief,
        },
        reusable.data
      );
      outputImageDataRef.current = reusable;
      ctx.putImageData(reusable, 0, 0);
    },
    [rawResult, viewMode, params.paperHex, params.toothStrength, params.impastoRelief]
  );

  // Full repaint when base result, view mode, or finish parameters change
  useEffect(() => {
    if (!rawResult || rawResult.width === 0 || rawResult.height === 0) return;
    pendingPaintDirtyRectRef.current = null;
    paintOutputCanvasNow(null);
    setOutputRenderVersion((v) => v + 1);
  }, [paintOutputCanvasNow, rawResult]);

  // Dirty-rect repaint when touch-up undo/redo/replay bumps touchUpVersion
  useEffect(() => {
    if (!rawResult || rawResult.width === 0 || rawResult.height === 0 || touchUpVersion === 0) return;
    if (skipNextTouchUpPaintRef.current) {
      skipNextTouchUpPaintRef.current = false;
      pendingPaintDirtyRectRef.current = null;
      return;
    }
    const dirty = pendingPaintDirtyRectRef.current;
    pendingPaintDirtyRectRef.current = null;
    if (dirty) {
      paintOutputCanvasNow(dirty);
    } else {
      paintOutputCanvasNow(null);
    }
    setOutputRenderVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [touchUpVersion]);

  const previewCache = useStudioPreviewCache({
    studioKey: initialImageSrc ? undefined : PHOTO_DRAFT_KEY,
    outputCanvasRef,
    hasLiveOutput: Boolean(result && result.width > 0),
    isProcessing,
    renderToken: outputRenderVersion,
    skipEncoding: viewMode !== 'composite',
    restore: previewRestore,
  });
  clearPreviewRef.current = previewCache.clearPreview;

  const scheduleCanvasRepaint = useCallback(
    (dirty?: DirtyRect | null) => {
      if (dirty) {
        pendingPaintDirtyRectRef.current = unionDirtyRects(pendingPaintDirtyRectRef.current, dirty);
      }
      if (rafPaintRef.current !== null) return;
      rafPaintRef.current = window.requestAnimationFrame(() => {
        rafPaintRef.current = null;
        const rect = pendingPaintDirtyRectRef.current;
        pendingPaintDirtyRectRef.current = null;
        // Guard against race where synchronous commit already flushed pending dirty rect
        if (!rect) return;
        paintOutputCanvasNow(rect);
      });
    },
    [paintOutputCanvasNow]
  );

  useEffect(() => {
    return () => {
      if (rafPaintRef.current !== null) window.cancelAnimationFrame(rafPaintRef.current);
      if (rafStrokeFlushRef.current !== null) window.cancelAnimationFrame(rafStrokeFlushRef.current);
    };
  }, []);

  // Manual touch-up pointer handlers routed through CanvasViewport
  const isInteractiveTouchTool =
    ws.activeRailTool === 'paint' ||
    ws.activeRailTool === 'smudge' ||
    ws.activeRailTool === 'wet' ||
    ws.activeRailTool === 'eyedropper';

  const activeRailToolRef = useRef(ws.activeRailTool);
  activeRailToolRef.current = ws.activeRailTool;
  const setActiveRailTool = ws.setActiveRailTool;
  const wsNotify = ws.notify;

  const flushPendingStrokePoints = useCallback(() => {
    if (rafStrokeFlushRef.current !== null) {
      window.cancelAnimationFrame(rafStrokeFlushRef.current);
      rafStrokeFlushRef.current = null;
    }
    const tool = activeStrokeToolRef.current;
    const surface = workingSurfaceRef.current;
    const cow = strokeCowSnapshotRef.current;
    const queued = pendingStrokePointsRef.current;
    if (!tool || !surface || !cow || queued.length === 0) return;

    pendingStrokePointsRef.current = [];
    const prev = lastPointRef.current ?? queued[0];
    const batchPts = [prev, ...queued];
    lastPointRef.current = queued[queued.length - 1];

    let batchDirty: DirtyRect | null = null;
    if (tool === 'wet') {
      const preRect = computeOpDirtyRect(
        { tool: 'wet', brushRadiusPx, waterLoad: brushWaterLoad, points: batchPts },
        surface.width,
        surface.height
      );
      if (preRect) captureCowTilesForRect(cow, surface, preRect);
      batchDirty = applyWetBrushPointsBatch(
        surface,
        batchPts,
        { brushRadiusPx, strength: brushStrength, waterLoad: brushWaterLoad },
        params
      );
    } else {
      const segOpts = {
        stickCode: activeMixBrush ? activeMixBrush.primaryCode : activeStickCode,
        mixStickCode: activeMixBrush?.secondaryCode,
        mixRatio: activeMixBrush?.secondaryRatio,
        brushRadiusPx,
        strength: brushStrength,
        waterLoad: brushWaterLoad,
        preResolvedBrush: activePaintBrushRef.current ?? undefined,
      };
      for (let i = 1; i < batchPts.length; i++) {
        const a = batchPts[i - 1];
        const b = batchPts[i];
        const preRect = computeOpDirtyRect(
          { tool, brushRadiusPx, waterLoad: brushWaterLoad, points: [a, b] },
          surface.width,
          surface.height
        );
        if (preRect) captureCowTilesForRect(cow, surface, preRect);
        const segDirty = applyTouchUpSegment(surface, a, b, tool, segOpts, params);
        batchDirty = unionDirtyRects(batchDirty, segDirty);
      }
    }

    if (batchDirty) {
      strokeDirtyRectRef.current = unionDirtyRects(strokeDirtyRectRef.current, batchDirty);
      pendingPaintDirtyRectRef.current = unionDirtyRects(pendingPaintDirtyRectRef.current, batchDirty);
      const rect = pendingPaintDirtyRectRef.current;
      pendingPaintDirtyRectRef.current = null;
      if (rect) paintOutputCanvasNow(rect);
    }
  }, [
    activeStickCode,
    activeMixBrush,
    brushRadiusPx,
    brushStrength,
    brushWaterLoad,
    params,
    paintOutputCanvasNow,
  ]);

  const handleToolPointerDown = useCallback(
    (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => {
      if (!rawResult || rawResult.width === 0) return;
      const activeTool = activeRailToolRef.current;
      const px = Math.max(0, Math.min(rawResult.width - 1, Math.round(coord.x)));
      const py = Math.max(0, Math.min(rawResult.height - 1, Math.round(coord.y)));

      if (activeTool === 'eyedropper' || e.altKey) {
        // Also sample exact source image RGB at (px, py) into the Mix Lab Target Solver
        let sampledHex: string | null = null;
        const srcCanvas = sourceCanvasRef.current;
        if (srcCanvas && px < srcCanvas.width && py < srcCanvas.height) {
          const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
          if (sCtx) {
            const d = sCtx.getImageData(px, py, 1, 1).data;
            sampledHex = rgbToHex(d[0], d[1], d[2]);
            setSolverTargetHex(sampledHex);
          }
        }
        const idx = rawResult.stickMap[py * rawResult.width + px];
        const picked = rawResult.sticks[idx];
        if (picked) {
          setActiveStickCode(picked.code);
          setActiveMixBrush(null);
          setActiveRailTool('paint');
          wsNotify(
            sampledHex
              ? `Picked ${picked.code} ${picked.name} · Target ${sampledHex.toUpperCase()} sent to Mix Lab Solver.`
              : `Picked ${picked.code} ${picked.name} (${picked.hex.toUpperCase()}).`
          );
        }
        return;
      }

      if (activeTool !== 'paint' && activeTool !== 'smudge' && activeTool !== 'wet') {
        return;
      }

      if (!workingSurfaceRef.current) {
        workingSurfaceRef.current = cloneWorkingSurface(rawResult);
      }

      const tool = activeTool as PastelTouchUpTool;
      activeStrokeToolRef.current = tool;
      // Pre-resolve paint stick K8 once per stroke instead of on every coalesced pointerMove
      activePaintBrushRef.current =
        tool === 'paint'
          ? resolvePaintStickSpec(
              activeMixBrush ? activeMixBrush.primaryCode : activeStickCode,
              activeMixBrush?.secondaryCode,
              activeMixBrush?.secondaryRatio,
              params
            )
          : null;
      // Tile-based Copy-on-Write snapshot: captures only touched 64×64 tiles (~120 KB) instead of cloning ~500 MB
      const cow = createTiledCowSnapshot(
        workingSurfaceRef.current.width,
        workingSurfaceRef.current.height
      );
      strokeCowSnapshotRef.current = cow;
      const pt: TouchUpPoint = { x: coord.x, y: coord.y, pressure: e.pressure > 0 ? e.pressure : 1 };
      strokePointsRef.current = [pt];
      pendingStrokePointsRef.current = [];
      lastPointRef.current = pt;

      const preRect = computeOpDirtyRect(
        { tool, brushRadiusPx, waterLoad: brushWaterLoad, points: [pt, pt] },
        workingSurfaceRef.current.width,
        workingSurfaceRef.current.height
      );
      if (preRect) captureCowTilesForRect(cow, workingSurfaceRef.current, preRect);

      const dirty = applyTouchUpSegment(
        workingSurfaceRef.current,
        pt,
        pt,
        tool,
        {
          stickCode: activeMixBrush ? activeMixBrush.primaryCode : activeStickCode,
          mixStickCode: activeMixBrush?.secondaryCode,
          mixRatio: activeMixBrush?.secondaryRatio,
          brushRadiusPx,
          strength: brushStrength,
          waterLoad: brushWaterLoad,
          preResolvedBrush: activePaintBrushRef.current ?? undefined,
        },
        params
      );
      strokeDirtyRectRef.current = dirty;
      scheduleCanvasRepaint(dirty);
    },
    [
      rawResult,
      setActiveRailTool,
      wsNotify,
      activeStickCode,
      activeMixBrush,
      brushRadiusPx,
      brushStrength,
      brushWaterLoad,
      params,
      scheduleCanvasRepaint,
    ]
  );

  const handleToolPointerMove = useCallback(
    (coord: ImageCoord, e: ReactPointerEvent<HTMLDivElement>) => {
      if (!activeStrokeToolRef.current || !workingSurfaceRef.current || !strokeCowSnapshotRef.current) {
        return;
      }
      const prev =
        pendingStrokePointsRef.current.length > 0
          ? pendingStrokePointsRef.current[pendingStrokePointsRef.current.length - 1]
          : lastPointRef.current;
      if (!prev) return;

      const next: TouchUpPoint = {
        x: coord.x,
        y: coord.y,
        pressure: e.pressure > 0 ? e.pressure : 1,
      };
      if (Math.hypot(next.x - prev.x, next.y - prev.y) < 0.75) return;

      strokePointsRef.current.push(next);
      pendingStrokePointsRef.current.push(next);

      if (rafStrokeFlushRef.current === null) {
        rafStrokeFlushRef.current = window.requestAnimationFrame(flushPendingStrokePoints);
      }
    },
    [flushPendingStrokePoints]
  );

  const finishManualStroke = useCallback(() => {
    flushPendingStrokePoints();

    const tool = activeStrokeToolRef.current;
    const surface = workingSurfaceRef.current;
    const cow = strokeCowSnapshotRef.current;
    const dirty = strokeDirtyRectRef.current;
    const points = strokePointsRef.current;

    activeStrokeToolRef.current = null;
    activePaintBrushRef.current = null;
    strokeCowSnapshotRef.current = null;
    strokeDirtyRectRef.current = null;
    lastPointRef.current = null;
    strokePointsRef.current = [];
    pendingStrokePointsRef.current = [];

    if (!tool || !surface || !cow || !dirty || points.length === 0) return;

    // Flush any unpainted dirty pixels once before committing the stroke
    if (pendingPaintDirtyRectRef.current) {
      const rem = pendingPaintDirtyRectRef.current;
      pendingPaintDirtyRectRef.current = null;
      paintOutputCanvasNow(rem);
    }

    const op: PastelTouchUpOp = {
      id: `tu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tool,
      stickCode: tool === 'paint' ? (activeMixBrush ? activeMixBrush.primaryCode : activeStickCode) : undefined,
      mixStickCode: tool === 'paint' ? activeMixBrush?.secondaryCode : undefined,
      mixRatio: tool === 'paint' ? activeMixBrush?.secondaryRatio : undefined,
      brushRadiusPx,
      strength: brushStrength,
      waterLoad: brushWaterLoad,
      points,
    };

    // Store sparse 64×64 COW tiles directly (~50× less RAM than dense bounding-box slices on diagonal strokes)
    const before = buildTiledPatchFromCow(cow, dirty);
    const after = captureTiledAfterPatch(surface, before);
    const entry: TiledTouchUpHistoryEntry = {
      op,
      before,
      after,
      byteLength: before.byteLength + after.byteLength,
    };

    touchUpUndoRef.current.push(entry);
    trimTiledHistoryStack(
      touchUpUndoRef.current,
      MAX_TOUCHUP_UNDO,
      DEFAULT_TOUCHUP_HISTORY_MAX_BYTES
    );
    touchUpRedoRef.current = [];
    undoTimelineRef.current.push('touchup');
    redoTimelineRef.current = [];
    syncTouchUpFlags();
    // Canvas is already painted up to the final point; skip redundant full-bbox repaint on pointerUp
    skipNextTouchUpPaintRef.current = true;
    setTouchUpVersion((v) => v + 1);
    setOutputRenderVersion((v) => v + 1);
  }, [
    flushPendingStrokePoints,
    paintOutputCanvasNow,
    activeStickCode,
    activeMixBrush,
    brushRadiusPx,
    brushStrength,
    brushWaterLoad,
    syncTouchUpFlags,
  ]);

  const handleApplyRecipe = useCallback(
    (recipe: StudioRecipeItem<Partial<PastelChalkParams>>) => {
      setActiveRecipeId(recipe.id);
      historyUpdate((prev) => ({ ...prev, params: { ...prev.params, ...recipe.payload } }), null);
      undoTimelineRef.current.push('param');
      redoTimelineRef.current = [];
      wsNotify(`Applied "${recipe.label}" recipe.`, 'info', {
        label: 'Undo',
        onAction: handleUnifiedUndo,
      });
    },
    [historyUpdate, wsNotify, handleUnifiedUndo]
  );

  const exportCanvasCacheRef = useRef<{
    key: string;
    canvas: HTMLCanvasElement;
  } | null>(null);
  const exportRawPngCacheRef = useRef<{
    canvasKey: string;
    rawBytes: Uint8Array;
  } | null>(null);
  const exportEncodedCacheRef = useRef<{
    canvasKey: string;
    format: ExportImageFormat;
    quality: number;
    dpi: number;
    blob: Blob;
  } | null>(null);

  const exportCanvasKey = result
    ? `${result.width}x${result.height}|${outputRenderVersion}|${touchUpVersion}|${isMirrored ? 1 : 0}|${params.paperHex}|${params.toothStrength}|${params.impastoRelief}`
    : '';

  const renderCompositeCanvas = useCallback((): HTMLCanvasElement | null => {
    if (!result || result.width === 0 || result.height === 0) return null;
    if (exportCanvasCacheRef.current?.key === exportCanvasKey) {
      return exportCanvasCacheRef.current.canvas;
    }

    // Reuse already-painted live output canvas when in composite view (avoids 66 MB offscreen canvas + re-composite)
    const liveCanvas = outputCanvasRef.current;
    const canReuseLive =
      Boolean(liveCanvas) &&
      Boolean(outputImageDataRef.current) &&
      !liveProgress &&
      viewMode === 'composite' &&
      liveCanvas!.width === result.width &&
      liveCanvas!.height === result.height;

    let baseCanvas: HTMLCanvasElement;
    if (canReuseLive) {
      baseCanvas = liveCanvas!;
    } else {
      const c = document.createElement('canvas');
      c.width = result.width;
      c.height = result.height;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      const rgba = renderPastelViewRgba(result, 'composite', params.paperHex, {
        toothStrength: params.toothStrength,
        impastoRelief: params.impastoRelief,
      });
      ctx.putImageData(
        createZeroCopyImageData(rgba, result.width, result.height),
        0,
        0
      );
      baseCanvas = c;
    }

    let finalCanvas = baseCanvas;
    if (isMirrored) {
      const m = document.createElement('canvas');
      m.width = baseCanvas.width;
      m.height = baseCanvas.height;
      const mCtx = m.getContext('2d');
      if (mCtx) {
        mCtx.translate(baseCanvas.width, 0);
        mCtx.scale(-1, 1);
        mCtx.drawImage(baseCanvas, 0, 0);
        finalCanvas = m;
      }
    }
    exportCanvasCacheRef.current = { key: exportCanvasKey, canvas: finalCanvas };
    return finalCanvas;
  }, [
    result,
    exportCanvasKey,
    isMirrored,
    liveProgress,
    viewMode,
    params.paperHex,
    params.toothStrength,
    params.impastoRelief,
  ]);

  const encodeActiveOutputBlob = useCallback(
    async (includePngDpi: boolean): Promise<Blob | null> => {
      const cached = exportEncodedCacheRef.current;
      if (
        cached &&
        cached.canvasKey === exportCanvasKey &&
        cached.format === exportFormat &&
        Math.abs(cached.quality - exportQuality) < 0.001 &&
        (!includePngDpi || cached.dpi === exportDpi)
      ) {
        return cached.blob;
      }

      let blob: Blob;
      if (exportFormat === 'png' && includePngDpi) {
        // Cache raw PNG bytes separately from pHYs DPI injection so toggling 300 <-> 600 DPI takes < 1 ms
        let rawBytes: Uint8Array;
        if (exportRawPngCacheRef.current?.canvasKey === exportCanvasKey) {
          rawBytes = exportRawPngCacheRef.current.rawBytes;
        } else {
          const canvas = renderCompositeCanvas();
          if (!canvas) return null;
          rawBytes = await canvasToPngBytes(canvas);
          exportRawPngCacheRef.current = { canvasKey: exportCanvasKey, rawBytes };
        }
        const dpiBytes = injectPngDpi(rawBytes, exportDpi);
        blob = bytesToBlob(dpiBytes, 'image/png');
      } else {
        const canvas = renderCompositeCanvas();
        if (!canvas) return null;
        blob = await encodeCanvasToBlob(canvas, {
          format: exportFormat,
          quality: exportQuality,
          jpegBackgroundHex: params.paperHex,
        });
      }

      exportEncodedCacheRef.current = {
        canvasKey: exportCanvasKey,
        format: exportFormat,
        quality: exportQuality,
        dpi: includePngDpi ? exportDpi : 0,
        blob,
      };
      return blob;
    },
    [exportCanvasKey, exportFormat, exportQuality, exportDpi, renderCompositeCanvas, params.paperHex]
  );

  // Measure live encoded file size whenever Export dialog is open or format/quality/image changes
  useEffect(() => {
    if (!ws.isExportOpen || !result || result.width === 0 || isProcessing) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setIsEstimatingExportSize(true);
        try {
          const blob = await encodeActiveOutputBlob(true);
          if (!cancelled) {
            setExportPreviewBytes(blob ? blob.size : null);
          }
        } catch {
          if (!cancelled) setExportPreviewBytes(null);
        } finally {
          if (!cancelled) setIsEstimatingExportSize(false);
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ws.isExportOpen, result, isProcessing, encodeActiveOutputBlob]);

  // Clear cached composite canvas & raw PNG bytes when dialog closes to free memory
  useEffect(() => {
    if (!ws.isExportOpen) {
      exportCanvasCacheRef.current = null;
      exportRawPngCacheRef.current = null;
      exportEncodedCacheRef.current = null;
      setExportPreviewBytes(null);
    }
  }, [ws.isExportOpen]);

  const handleDownloadProofPng = useCallback(async () => {
    const blob = await encodeActiveOutputBlob(true);
    if (!blob) return;
    const ext = getExtensionForFormat(exportFormat);
    const fmtInfo = getFormatOption(exportFormat);
    const suffix =
      exportFormat === 'png'
        ? `${exportDpi}dpi`
        : `q${Math.round(exportQuality * 100)}`;
    downloadBlob(
      blob,
      `${getFilenameStem(image.sourceFilenameStem)}-${params.medium}-${suffix}${isMirrored ? '-mirrored' : ''}.${ext}`
    );
    ws.notify(
      `Exported pastel ${fmtInfo.shortLabel} (${formatByteSize(blob.size)}${exportFormat === 'png' ? `, ${exportDpi} DPI` : `, ${Math.round(exportQuality * 100)}% quality`}).`
    );
  }, [
    encodeActiveOutputBlob,
    exportFormat,
    exportQuality,
    exportDpi,
    image.sourceFilenameStem,
    params.medium,
    isMirrored,
    ws.notify,
  ]);

  const handleDownloadStickCardPng = useCallback(async () => {
    if (!result || result.sticks.length === 0) return;
    const sticks = result.sticks;
    const mixRecipes = (result.mixRecipes ?? []).slice(0, 8);
    const cols = Math.min(5, sticks.length);
    const rows = Math.ceil(sticks.length / cols);
    const cellW = 196;
    const cellH = 128;
    const pad = 28;
    const headerH = 82;
    const mixCols = Math.min(2, Math.max(1, mixRecipes.length));
    const mixRows = mixRecipes.length > 0 ? Math.ceil(mixRecipes.length / mixCols) : 0;
    const mixSectionH = mixRecipes.length > 0 ? 38 + mixRows * 52 : 0;
    const cardW = Math.max(pad * 2 + cols * cellW, mixRecipes.length > 0 ? 640 : 0);
    const cardH = pad * 2 + headerH + rows * cellH + mixSectionH;

    const canvas = document.createElement('canvas');
    canvas.width = cardW;
    canvas.height = cardH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#faf7f0';
    ctx.fillRect(0, 0, cardW, cardH);

    ctx.fillStyle = '#18181b';
    ctx.font = 'bold 19px Georgia, serif';
    ctx.fillText(
      `${image.sourceFilenameStem} — Caran d'Ache Neocolor II (Box of 30)`,
      pad,
      pad + 22
    );
    ctx.fillStyle = '#6b6760';
    ctx.font = '11px monospace';
    ctx.fillText(
      `Ref. 7500.330 · ${sticks.length} Sticks · ${params.medium} · Paper: ${params.paperType} (${params.paperHex.toUpperCase()})`,
      pad,
      pad + 42
    );
    ctx.fillText(`Recommended: ${shoppingReport.recommended.summary}`, pad, pad + 60);

    sticks.forEach((st, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * cellW;
      const y = pad + headerH + row * cellH;

      // Split swatch bar: left = Dry, right = Wet
      const barW = cellW - 16;
      ctx.fillStyle = st.hex;
      ctx.fillRect(x + 4, y + 4, barW * 0.65, 54);
      ctx.fillStyle = `rgb(${st.wetR}, ${st.wetG}, ${st.wetB})`;
      ctx.fillRect(x + 4 + barW * 0.65, y + 4, barW * 0.35, 54);
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 4, y + 4, barW, 54);

      ctx.fillStyle = '#18181b';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(`${st.code} ${st.name}`, x + 4, y + 76);
      ctx.fillStyle = '#6b6760';
      ctx.font = '11px monospace';
      ctx.fillText(
        `${st.hex.toUpperCase()} · ${formatLightfastnessStars(st.lightfastness)} · Box ${st.minSetSize}`,
        x + 4,
        y + 94
      );
      ctx.fillText(
        `${st.coveragePct.toFixed(1)}% area${st.isCalibrated ? ' · Calibrated' : ''}`,
        x + 4,
        y + 110
      );
    });

    if (mixRecipes.length > 0) {
      const mixTop = pad + headerH + rows * cellH + 10;
      ctx.fillStyle = '#18181b';
      ctx.font = 'bold 13px Georgia, serif';
      ctx.fillText('2-Stick Kubelka-Munk Mix Recipes', pad, mixTop + 14);
      const mixCellW = Math.floor((cardW - pad * 2) / mixCols);
      mixRecipes.forEach((mx, idx) => {
        const col = idx % mixCols;
        const row = Math.floor(idx / mixCols);
        const x = pad + col * mixCellW;
        const y = mixTop + 26 + row * 50;
        const p1 = Math.round(mx.primaryRatio * 100);
        const p2 = Math.round(mx.secondaryRatio * 100);

        ctx.fillStyle = mx.primaryHex;
        ctx.fillRect(x, y, 18, 30);
        ctx.fillStyle = mx.secondaryHex;
        ctx.fillRect(x + 20, y, 18, 30);
        ctx.fillStyle = mx.mixedHex;
        ctx.fillRect(x + 44, y, 36, 30);
        ctx.strokeStyle = 'rgba(0,0,0,0.22)';
        ctx.strokeRect(x, y, 18, 30);
        ctx.strokeRect(x + 20, y, 18, 30);
        ctx.strokeRect(x + 44, y, 36, 30);

        ctx.fillStyle = '#18181b';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(
          `${mx.primaryCode} (${p1}%) + ${mx.secondaryCode} (${p2}%) -> ${mx.mixedHex.toUpperCase()}`,
          x + 88,
          y + 13
        );
        ctx.fillStyle = '#6b6760';
        ctx.font = '10px monospace';
        ctx.fillText(
          `${mx.primaryName} + ${mx.secondaryName} (${mx.coveragePct.toFixed(1)}% area)`,
          x + 88,
          y + 28
        );
      });
    }

    const bytes = injectPngDpi(await canvasToPngBytes(canvas), 300);
    downloadBlob(
      bytesToBlob(bytes, 'image/png'),
      `${getFilenameStem(image.sourceFilenameStem)}-neocolor-ii-sticks-${sticks.length}.png`
    );
    ws.notify(`Exported Caran d'Ache Neocolor II (${sticks.length} sticks) Reference Card PNG.`);
  }, [
    result,
    image.sourceFilenameStem,
    params.medium,
    params.paperType,
    params.paperHex,
    shoppingReport.recommended.summary,
    ws.notify,
  ]);

  const handleSendLayersToBlockTransfer = useCallback(async () => {
    if (!result || result.width === 0) return;
    setIsExportingLayers(true);
    try {
      const compositeRgba = renderPastelViewRgba(result, 'composite', params.paperHex, {
        toothStrength: params.toothStrength,
        impastoRelief: params.impastoRelief,
      });
      const bundle = await exportReductionBundle(
        {
          name: image.sourceFilenameStem,
          source: {
            width: result.width,
            height: result.height,
            sticks: result.sticks,
            stickMap: result.stickMap,
            compositeRgba,
            paperHex: params.paperHex,
          },
          mirrorForTransfer: mirrorTransferLayers,
        },
        { transferComposite: compositeRgba.buffer !== result.compositeRgba.buffer }
      );
      await saveStudioHandoff({
        sourceStudio: 'pastel-chalk',
        targetStudio: 'block-transfer',
        kind: 'linocut-project-zip',
        name: `${image.sourceFilenameStem}-neocolor-layers`,
        bytes: bundle.zipBytes,
        width: result.width,
        height: result.height,
        physicalWidthIn: params.drawingWidthIn,
      });
      window.location.href = buildHandoffUrl(getStudioUrl('block-transfer'));
    } catch (err) {
      ws.notify(
        err instanceof Error ? err.message : 'Failed to export stick layers to Block Transfer.',
        'error'
      );
    } finally {
      setIsExportingLayers(false);
    }
  }, [
    result,
    params.paperHex,
    params.toothStrength,
    params.impastoRelief,
    params.drawingWidthIn,
    image.sourceFilenameStem,
    mirrorTransferLayers,
    exportReductionBundle,
    ws.notify,
  ]);

  const handleSendToWatercolor = useCallback(async () => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !result) return;
    try {
      const bytes = await canvasToPngBytes(canvas);
      await saveStudioHandoff({
        sourceStudio: 'pastel-chalk',
        targetStudio: 'watercolor',
        kind: 'image',
        name: `${image.sourceFilenameStem}-pastel-study`,
        bytes,
        width: result.width,
        height: result.height,
        physicalWidthIn: params.drawingWidthIn,
      });
      window.location.href = buildHandoffUrl(getStudioUrl('watercolor'));
    } catch (err) {
      ws.notify(
        err instanceof Error ? err.message : 'Failed to hand off study to Watercolor Studio.',
        'error'
      );
    }
  }, [result, image.sourceFilenameStem, params.drawingWidthIn, ws.notify]);

  const handleDownloadReductionLayersZip = useCallback(async () => {
    if (!result || result.width === 0) return;
    setIsExportingLayers(true);
    try {
      const compositeRgba = renderPastelViewRgba(result, 'composite', params.paperHex, {
        toothStrength: params.toothStrength,
        impastoRelief: params.impastoRelief,
      });
      const bundle = await exportReductionBundle(
        {
          name: image.sourceFilenameStem,
          source: {
            width: result.width,
            height: result.height,
            sticks: result.sticks,
            stickMap: result.stickMap,
            compositeRgba,
            paperHex: params.paperHex,
          },
          mirrorForTransfer: mirrorTransferLayers,
        },
        { transferComposite: compositeRgba.buffer !== result.compositeRgba.buffer }
      );
      downloadBlob(
        bytesToBlob(bundle.zipBytes, 'application/zip'),
        `${getFilenameStem(image.sourceFilenameStem)}-neocolor-layers-${bundle.passCount}passes${mirrorTransferLayers ? '-mirrored' : ''}.zip`
      );
      ws.notify(
        `Exported ${bundle.passCount} light-to-dark Neocolor II layers ZIP${mirrorTransferLayers ? ' (mirrored)' : ''}.`
      );
    } catch (err) {
      ws.notify(
        err instanceof Error ? err.message : 'Failed to build reduction layers ZIP.',
        'error'
      );
    } finally {
      setIsExportingLayers(false);
    }
  }, [
    result,
    params.paperHex,
    params.toothStrength,
    params.impastoRelief,
    image.sourceFilenameStem,
    mirrorTransferLayers,
    exportReductionBundle,
    ws.notify,
  ]);

  const buildOutputPngPayload = useCallback(async () => {
    if (!result) return null;
    const blob = await encodeActiveOutputBlob(true);
    if (!blob) return null;
    const ext = getExtensionForFormat(exportFormat);
    return {
      blob,
      fileName: `${getFilenameStem(image.sourceFilenameStem)}-${params.medium}${isMirrored ? '-mirrored' : ''}.${ext}`,
      description: `Pastel & Chalk Studio · ${params.medium} on ${params.paperType} paper`,
    };
  }, [
    encodeActiveOutputBlob,
    exportFormat,
    result,
    image.sourceFilenameStem,
    params.medium,
    params.paperType,
    isMirrored,
  ]);

  const preflightMetrics = useMemo<PreflightMetric[]>(() => {
    if (!result) return [];
    const pf = result.preflight;
    return [
      { label: 'Sheet Size', value: `${pf.physicalWidthMm} × ${pf.physicalHeightMm} mm` },
      { label: 'Form Shaping', value: getPastelFormModeLabel(pf.formMode) },
      {
        label: 'Stick / Stroke',
        value: `${physicalMetrics.stickWidthMm.toFixed(1)}×${Math.round(physicalMetrics.strokeLengthMm)} mm (${physicalMetrics.effectiveStrokeWidthPx.toFixed(1)}×${physicalMetrics.effectiveStrokeLengthPx.toFixed(1)} px)`,
      },
      {
        label: 'Layers / Tooth',
        value: `${pf.layers}L (Rec ${pf.recommendedLayers}L) · ${pf.meanToothFillPct.toFixed(0)}% fill · ${pf.cloggedAreaPct.toFixed(0)}% clogged`,
      },
      {
        label: 'Pigment / Wash',
        value: `${pf.pigmentCoveragePct.toFixed(1)}% total · ${pf.wetWashCoveragePct.toFixed(1)}% wet`,
      },
      {
        label: 'Neocolor II Tin',
        value: `${result.sticks.length} / ${30 - params.disabledStickCodes.length} used · ${shoppingReport.lightfastnessCounts.star3}★★★`,
      },
    ];
  }, [result, physicalMetrics, params.disabledStickCodes.length, shoppingReport.lightfastnessCounts.star3]);

  const preflightWarnings = useMemo<PreflightWarning[]>(() => {
    if (!result || result.preflight.warnings.length === 0) return [];
    return result.preflight.warnings.map((message, idx) => ({
      id: `pastel-warn-${idx}`,
      severity: 'warn',
      message,
    }));
  }, [result]);

  const notesText = useMemo(() => {
    if (!result || !ws.isExportOpen) return '';
    return buildPastelRecipeNotes(image.sourceFilenameStem, params, result);
  }, [image.sourceFilenameStem, params, result, ws.isExportOpen]);

  const activeStickDef = NEOCOLOR_II_BY_CODE.get(activeStickCode) ?? NEOCOLOR_II_30_SET[0];

  const artworkSourcePanel = (
    <StudioArtworkSourcePanel
      selectedPreset={image.selectedPreset}
      hasInitialImage={Boolean(initialImageSrc)}
      onPresetChange={image.handlePresetChange}
      onUploadClick={() => fileInputRef.current?.click()}
      onSelectFile={(file) => {
        image.handleFile(file);
        ws.notify(`Imported "${file.name}" from Google Photos.`);
      }}
      onImportError={(msg) => ws.notify(msg, 'error')}
      imageTransformsSummary={ws.imageTransformsSummary}
      onOpenImageEditor={() => ws.setIsImageEditorOpen(true)}
      onResetImageTransforms={ws.handleResetImageTransforms}
    />
  );

  const viewLabel =
    viewMode === 'wet-wash'
      ? 'WET WASH'
      : viewMode === 'paper-tooth'
        ? 'PAPER TOOTH'
        : viewMode === 'tooth-fill'
          ? 'TOOTH FILL'
          : viewMode === 'stroke-flow'
            ? 'STROKE FLOW'
            : viewMode === 'stick-map'
              ? 'STICK MAP'
              : params.medium === 'oil-pastel'
                ? 'OIL PASTEL'
                : params.medium === 'neocolor-ii'
                  ? 'NEOCOLOR II'
                  : 'SOFT PASTEL';

  const paperCapacity = useMemo(
    () =>
      getPaperToothCapacity(
        params.paperType,
        params.medium,
        params.medium === 'oil-pastel' ? 0 : params.waterWash
      ),
    [params.paperType, params.medium, params.waterWash]
  );

  const mediumShortLabel =
    params.medium === 'oil-pastel'
      ? 'Oil'
      : params.medium === 'neocolor-ii'
        ? 'Neocolor II'
        : 'Soft';

  const activeFormMode: PastelFormMode = params.formMode ?? 'classic-scatter';
  const activeFormOption = useMemo(
    () =>
      PASTEL_FORM_MODE_OPTIONS.find((o) => o.id === activeFormMode) ??
      PASTEL_FORM_MODE_OPTIONS[0],
    [activeFormMode]
  );

  const formShapingPanel = (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-1" role="group" aria-label="Item form shaping mode">
        {PASTEL_FORM_MODE_OPTIONS.map((opt) => {
          const active = opt.id === activeFormMode;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              title={opt.description}
              onClick={() => updateParams({ formMode: opt.id })}
              className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-md border text-left text-[11px] cursor-pointer transition-colors ${
                active
                  ? 'border-blue-500/70 bg-blue-500/12 font-semibold text-paper-text dark:text-carbon-text'
                  : 'border-paper-border dark:border-carbon-border hover:border-blue-500/40 text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
              } ${opt.id === 'classic-scatter' ? 'col-span-2' : ''}`}
            >
              <span className="truncate">{opt.label}</span>
              <span className="text-[9px] font-mono uppercase opacity-75 shrink-0">
                {opt.badge}
              </span>
            </button>
          );
        })}
      </div>

      <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
        {activeFormOption.description}
      </p>

      <div className="space-y-2.5 pt-1 border-t border-paper-border/50 dark:border-carbon-border/50">
        <SliderField
          label="Non-Uniform Marks (Detail Fill)"
          helpSlot={
            <StudioHelpTip
              label="Varied Hand-Drawn Marks & Detail Accents"
              body="Breaks up uniform strokes into a lively mix of broad side-rubs, tapered wedges, and short corner-tip dabs/flicks that tuck into highlights, edges, and open pockets to fill in detail organically. Set to 0% for uniform classic strokes."
            />
          }
          value={Math.round((params.markVariation ?? 0.35) * 100)}
          min={0}
          max={100}
          step={5}
          valueDisplay={
            (params.markVariation ?? 0.35) > 0.01
              ? `${Math.round((params.markVariation ?? 0.35) * 100)}%`
              : 'Uniform'
          }
          hint="0% = uniform strokes; higher mixes broad sweeps, tapered flicks & corner-tip detail dabs."
          onChange={(v) => updateParams({ markVariation: v / 100 }, 'markVariation')}
        />
        {activeFormMode !== 'classic-scatter' && (
          <SliderField
            label="Detail Simplification"
            helpSlot={
              <StudioHelpTip
                label="Stick-Scale Form Simplification"
                body="Smooths away sub-stick photographic intricacy (individual tree leaves, twigs, thin skyline wires) before shaping forms so shapes and contours stay bold and physically paintable with a real Ø 8.65 mm stick."
              />
            }
            value={Math.round((params.formSimplification ?? 0.55) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.formSimplification ?? 0.55) * 100)}%`}
            hint="Higher groups intricate trees & skylines into bolder pastel masses."
            onChange={(v) => updateParams({ formSimplification: v / 100 }, 'formSimplification')}
          />
        )}
      </div>

      {activeFormMode === 'curved-ribbons' && (
        <div className="space-y-2.5 pt-1 border-t border-paper-border/50 dark:border-carbon-border/50">
          <SliderField
            label="Ribbon Curvature"
            helpSlot={
              <StudioHelpTip
                label="Flow-Field Streamline Curvature"
                body="Controls how tightly ribbons bend around local contour tangents and how far they sweep along curves."
              />
            }
            value={Math.round((params.ribbonCurvature ?? 0.72) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.ribbonCurvature ?? 0.72) * 100)}%`}
            onChange={(v) => updateParams({ ribbonCurvature: v / 100 }, 'ribbonCurvature')}
          />
          <SliderField
            label="Edge Stop Sensitivity"
            helpSlot={
              <StudioHelpTip
                label="Boundary-Stopping Streamlines"
                body="Higher values stop ribbons cleanly at object edges and color jumps; lower values let curves flow freely across transitions."
              />
            }
            value={Math.round((params.edgeLockStrength ?? 0.72) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.edgeLockStrength ?? 0.72) * 100)}%`}
            onChange={(v) => updateParams({ edgeLockStrength: v / 100 }, 'edgeLockStrength')}
          />
        </div>
      )}

      {activeFormMode === 'planar-regions' && (
        <div className="space-y-2.5 pt-1 border-t border-paper-border/50 dark:border-carbon-border/50">
          <SliderField
            label="Region Size"
            helpSlot={
              <StudioHelpTip
                label="Organic Color Shape Scale"
                body="Controls the size of segmented color regions before similar adjacent areas merge into bold planar shapes."
              />
            }
            value={params.regionScale ?? 1.0}
            min={0.3}
            max={2.5}
            step={0.1}
            valueDisplay={`${(params.regionScale ?? 1.0).toFixed(1)}×`}
            onChange={(v) => updateParams({ regionScale: v }, 'regionScale')}
          />
          <SliderField
            label="Edge Crispness"
            helpSlot={
              <StudioHelpTip
                label="Region Mask Clipping vs. Chalky Bleed"
                body="100% clips pastel strokes crisply inside each shape mask; lower values allow soft organic pastel bleed across shape seams."
              />
            }
            value={Math.round((params.edgeLockStrength ?? 0.72) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.edgeLockStrength ?? 0.72) * 100)}%`}
            onChange={(v) => updateParams({ edgeLockStrength: v / 100 }, 'edgeLockStrength')}
          />
          <SliderField
            label="Plane Angle Variation"
            value={params.facetAngleSpreadDeg ?? 45}
            min={0}
            max={90}
            step={5}
            valueDisplay={
              (params.facetAngleSpreadDeg ?? 45) > 0
                ? `${params.facetAngleSpreadDeg ?? 45}°`
                : 'Off'
            }
            onChange={(v) => updateParams({ facetAngleSpreadDeg: v }, 'facetAngleSpreadDeg')}
          />
          <SliderField
            label="Shape Perimeter Line"
            helpSlot={
              <StudioHelpTip
                label="Optional Tip-Drawn Shape Outlines"
                body="At 0%, shapes stay pure and borderless. Increase to trace crisp stick-tip accents along region boundaries."
              />
            }
            value={Math.round((params.planarOutlineStrength ?? 0) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={
              (params.planarOutlineStrength ?? 0) > 0.01
                ? `${Math.round((params.planarOutlineStrength ?? 0) * 100)}%`
                : 'Off'
            }
            onChange={(v) =>
              updateParams({ planarOutlineStrength: v / 100 }, 'planarOutlineStrength')
            }
          />
        </div>
      )}

      {activeFormMode === 'edge-locked' && (
        <div className="space-y-2.5 pt-1 border-t border-paper-border/50 dark:border-carbon-border/50">
          <SliderField
            label="Edge Lock Strength"
            helpSlot={
              <StudioHelpTip
                label="Bilateral Stroke Clipping"
                body="Attenuates pigment whenever a stroke crosses a color boundary or thin dark line, preserving loose interior texture with razor-clean silhouettes."
              />
            }
            value={Math.round((params.edgeLockStrength ?? 0.72) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.edgeLockStrength ?? 0.72) * 100)}%`}
            onChange={(v) => updateParams({ edgeLockStrength: v / 100 }, 'edgeLockStrength')}
          />
        </div>
      )}

      {activeFormMode === 'sculpted-facets' && (
        <div className="space-y-2.5 pt-1 border-t border-paper-border/50 dark:border-carbon-border/50">
          <SliderField
            label="Facet Size"
            helpSlot={
              <StudioHelpTip
                label="Polygonal Plane Scale"
                body="Smaller values create intricate faceted detail; larger values block forms into bold sculptural value planes."
              />
            }
            value={params.regionScale ?? 1.0}
            min={0.3}
            max={2.5}
            step={0.1}
            valueDisplay={`${(params.regionScale ?? 1.0).toFixed(1)}×`}
            onChange={(v) => updateParams({ regionScale: v }, 'regionScale')}
          />
          <SliderField
            label="Plane Angle Spread"
            helpSlot={
              <StudioHelpTip
                label="Directional Tilt Between Adjacent Facets"
                body="Rotates stroke direction across neighboring polygonal planes so light turns across flat faceted surfaces."
              />
            }
            value={params.facetAngleSpreadDeg ?? 45}
            min={0}
            max={90}
            step={5}
            valueDisplay={`${params.facetAngleSpreadDeg ?? 45}°`}
            onChange={(v) => updateParams({ facetAngleSpreadDeg: v }, 'facetAngleSpreadDeg')}
          />
          <SliderField
            label="Facet Edge Crispness"
            value={Math.round((params.edgeLockStrength ?? 0.72) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.edgeLockStrength ?? 0.72) * 100)}%`}
            onChange={(v) => updateParams({ edgeLockStrength: v / 100 }, 'edgeLockStrength')}
          />
        </div>
      )}

      {activeFormMode === 'error-guided' && (
        <div className="space-y-2.5 pt-1 border-t border-paper-border/50 dark:border-carbon-border/50">
          <SliderField
            label="Focal Error Focus"
            helpSlot={
              <StudioHelpTip
                label="Coarse-to-Fine Residual Focus"
                body="Higher values skip already-accurate quiet grounds on upper passes, saving paper tooth and focusing crisp strokes on edges and focal details."
              />
            }
            value={Math.round((params.errorFocus ?? 0.68) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.errorFocus ?? 0.68) * 100)}%`}
            onChange={(v) => updateParams({ errorFocus: v / 100 }, 'errorFocus')}
          />
          <SliderField
            label="Edge Lock Strength"
            value={Math.round((params.edgeLockStrength ?? 0.72) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.edgeLockStrength ?? 0.72) * 100)}%`}
            onChange={(v) => updateParams({ edgeLockStrength: v / 100 }, 'edgeLockStrength')}
          />
        </div>
      )}

      {activeFormMode === 'line-and-mass' && (
        <div className="space-y-2.5 pt-1 border-t border-paper-border/50 dark:border-carbon-border/50">
          <SliderField
            label="Contour Line Density"
            helpSlot={
              <StudioHelpTip
                label="Drawn Stick-Tip Contour & Crease Lines"
                body="Controls how many structural edge ridges are traced with crisp stick-tip strokes using the darkest local stick from your tin."
              />
            }
            value={Math.round((params.contourLineStrength ?? 0.72) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.contourLineStrength ?? 0.72) * 100)}%`}
            onChange={(v) =>
              updateParams({ contourLineStrength: v / 100 }, 'contourLineStrength')
            }
          />
          <SliderField
            label="Line Tip Weight"
            value={Math.round((params.contourLineWidth ?? 0.75) * 100)}
            min={40}
            max={160}
            step={5}
            valueDisplay={`${Math.round((params.contourLineWidth ?? 0.75) * 100)}%`}
            hint="Physical stick-tip thickness for drawn contour lines (never razor-thin hairlines)."
            onChange={(v) => updateParams({ contourLineWidth: v / 100 }, 'contourLineWidth')}
          />
          <SliderField
            label="Mass Edge Lock"
            value={Math.round((params.edgeLockStrength ?? 0.72) * 100)}
            min={0}
            max={100}
            step={5}
            valueDisplay={`${Math.round((params.edgeLockStrength ?? 0.72) * 100)}%`}
            onChange={(v) => updateParams({ edgeLockStrength: v / 100 }, 'edgeLockStrength')}
          />
        </div>
      )}
    </div>
  );

  const handleLoadMixBrush = useCallback(
    (mix: ActiveMixBrushSelection) => {
      setActiveStickCode(mix.primaryCode);
      setActiveMixBrush(mix);
      ws.setActiveRailTool('paint');
      ws.notify(
        `Loaded ${mix.primaryCode} (${Math.round((1 - mix.secondaryRatio) * 100)}%) + ${mix.secondaryCode} (${Math.round(mix.secondaryRatio * 100)}%) mix into Paint Brush (B).`
      );
    },
    [ws.setActiveRailTool, ws.notify]
  );

  const handlePickSingleStick = useCallback(
    (code: string) => {
      const def = NEOCOLOR_II_BY_CODE.get(code);
      setActiveMixBrush(null);
      setActiveStickCode(code);
      ws.setActiveRailTool('paint');
      if (def) ws.notify(`Selected ${def.code} ${def.name} for Paint Brush (B).`);
    },
    [ws.setActiveRailTool, ws.notify]
  );

  const handleEnableStickCode = useCallback(
    (code: string) => {
      const def = NEOCOLOR_II_BY_CODE.get(code);
      history.update(
        (prev) => ({
          ...prev,
          params: {
            ...prev.params,
            disabledStickCodes: prev.params.disabledStickCodes.filter((c) => c !== code),
          },
        }),
        null
      );
      setActiveRecipeId(null);
      undoTimelineRef.current.push('param');
      redoTimelineRef.current = [];
      if (def) ws.notify(`Enabled ${def.code} ${def.name} in your selected tin.`);
    },
    [history.update, ws.notify]
  );

  const handleActivateMixEyedropper = useCallback(() => {
    ws.setActiveRailTool('eyedropper');
    ws.notify('Click anywhere on the canvas to sample a target color into the solver.');
  }, [ws.setActiveRailTool, ws.notify]);

  const isDefaultState = useMemo(
    () => snapshotsEqual(history.state, INITIAL_SNAPSHOT) && touchUpCount === 0,
    [history.state, touchUpCount]
  );

  const brushCursor = useMemo(() => {
    if (
      ws.activeRailTool !== 'paint' &&
      ws.activeRailTool !== 'smudge' &&
      ws.activeRailTool !== 'wet'
    ) {
      return undefined;
    }
    return {
      diameterPx: brushRadiusPx * 2,
      colorHex:
        ws.activeRailTool === 'paint'
          ? activeStickDef.hex
          : ws.activeRailTool === 'wet'
            ? '#38bdf8'
            : '#a1a1aa',
      visible: true,
    };
  }, [ws.activeRailTool, brushRadiusPx, activeStickDef.hex]);

  return (
    <StudioShell
      studioTitle="Pastel & Chalk Studio"
      isFullscreen={ws.isFullscreen}
      returnFocusRef={ws.fullscreenButtonRef}
      onElementChange={ws.setShellEl}
      liveAnnouncement={ws.liveAnnouncement}
      notices={ws.notices}
      onDismissNotice={ws.dismissNotice}
      onImageFile={(file) => {
        image.handleFile(file);
        ws.notify(`Loaded ${file.name || 'pasted image'}.`);
      }}
      shortcuts={SHORTCUTS}
      isShortcutsOpen={ws.isShortcutsOpen}
      onShortcutsOpenChange={ws.setIsShortcutsOpen}
      header={
        <StudioHeader
          title="Pastel & Chalk Studio"
          shortTitle="Pastel"
          isProcessing={isProcessing}
          processingLabel={
            liveProgress
              ? `${liveProgress.stage} ${Math.round(liveProgress.percent)}%`
              : 'Layering Neocolor II…'
          }
          studioMode={ws.studioMode}
          onStudioModeChange={ws.setStudioMode}
          recipesSlot={
            ws.studioMode === 'pro' ? (
              <StudioRecipeDropdown
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={handleApplyRecipe}
                title="Pastel & Neocolor Recipes"
                warningNote={
                  touchUpCount > 0
                    ? `${touchUpCount} manual touch-up stroke${touchUpCount === 1 ? '' : 's'} will replay over the new recipe.`
                    : null
                }
              />
            ) : undefined
          }
          canUndo={history.canUndo || canUndoTouchUp}
          canRedo={history.canRedo || canRedoTouchUp}
          isDefaultState={isDefaultState}
          isFullscreen={ws.isFullscreen}
          isExportOpen={ws.isExportOpen}
          fullscreenButtonRef={ws.fullscreenButtonRef}
          onUndo={handleUnifiedUndo}
          onRedo={handleUnifiedRedo}
          onReset={() => {
            clearDraft(DRAFT_KEY);
            previewCache.clearPreview();
            clearTouchUps(true);
            history.update(() => INITIAL_SNAPSHOT, null);
            setActiveRecipeId('neocolor-water-wash');
            setViewMode('composite');
            ws.notify('Reset pastel studio parameters to defaults.');
          }}
          onOpenShortcuts={() => ws.setIsShortcutsOpen(true)}
          onFullscreenChange={ws.setIsFullscreen}
          onOpenExport={() => ws.setIsExportOpen(true)}
        />
      }
      toolRail={{
        activeTool: ws.activeRailTool,
        onSelectTool: ws.setActiveRailTool,
        extraTools: TOUCHUP_RAIL_TOOLS,
      }}
      stage={
        <StudioCanvasStage
          ariaLabel="Pastel and chalk canvas stage"
          isCompact={ws.isCompact}
          compareMode={ws.compareMode}
          isMirrored={isMirrored}
          isPixelatedZoom={ws.isPixelatedZoom}
          zoom={ws.viewportZoom}
          activeRailTool={ws.activeRailTool}
          imageWidth={image.workingSize.width}
          imageHeight={image.workingSize.height}
          hasOutput={Boolean(result && result.width > 0)}
          cachedPreview={previewCache.cachedPreview}
          isLazySuspended={previewCache.isLazySuspended}
          onWakeLazyPreview={previewCache.wake}
          progressivePreview={viewMode === 'composite' ? liveProgress : null}
          loadingLabel="Scumbling Neocolor II strokes…"
          outputAriaLabel={`Pastel output — ${viewLabel}`}
          splitRightLabel={viewLabel}
          splitPercent={ws.splitPercent}
          sourceCanvasRef={sourceCanvasRef}
          outputCanvasRef={outputCanvasRef}
          innerStageRef={ws.innerStageRef}
          viewportApiRef={ws.viewportApiRef}
          onCompareModeChange={ws.setCompareMode}
          onMirroredChange={(m) => {
            history.update((prev) => ({ ...prev, isMirrored: m }), null);
            undoTimelineRef.current.push('param');
            redoTimelineRef.current = [];
          }}
          onPixelatedZoomChange={ws.setIsPixelatedZoom}
          onZoomChange={ws.setViewportZoom}
          onSplitChange={ws.setSplitPercent}
          isToolInteractive={isInteractiveTouchTool}
          toolCursorClass={
            ws.activeRailTool === 'eyedropper'
              ? 'cursor-crosshair'
              : brushCursor?.visible
                ? 'cursor-none'
                : undefined
          }
          brushCursor={brushCursor}
          onToolPointerDown={handleToolPointerDown}
          onToolPointerMove={handleToolPointerMove}
          onToolPointerUp={finishManualStroke}
          onToolPointerCancel={finishManualStroke}
          viewSlot={
            <StudioViewModeDropdown
              ariaLabel="Pastel canvas view mode"
              value={viewMode}
              options={VIEW_MODES.map((vm) => ({ value: vm.id, label: vm.label }))}
              onChange={(next) => setViewMode(next as PastelViewMode)}
            />
          }
          statusSlot={
            <>
              {(isInteractiveTouchTool || touchUpCount > 0) && (
                <StudioToolOptionsBar
                  isCompact={ws.isCompact}
                  ariaLabel="Pastel touch-up options"
                  position="overlay"
                  hasOptions={ws.activeRailTool !== 'eyedropper' || touchUpCount > 0}
                  compactSummary={
                    <>
                      {ws.activeRailTool === 'paint' && (
                        <span
                          className="w-3 h-3 rounded-full border border-black/25 shrink-0"
                          style={{
                            backgroundColor: activeMixBrush?.previewHex ?? activeStickDef.hex,
                          }}
                        />
                      )}
                      <span className="truncate font-semibold">
                        {ws.activeRailTool === 'paint'
                          ? `${activeMixBrush ? `Mix ${activeMixBrush.primaryCode}+${activeMixBrush.secondaryCode}` : activeStickDef.code} · ${brushRadiusPx * 2}px`
                          : ws.activeRailTool === 'smudge'
                            ? `Smudge · ${brushRadiusPx * 2}px`
                            : ws.activeRailTool === 'wet'
                              ? `Wet · ${brushRadiusPx * 2}px`
                              : ws.activeRailTool === 'eyedropper'
                                ? 'Tap canvas to pick stick'
                                : `${touchUpCount} touch-up${touchUpCount === 1 ? '' : 's'}`}
                      </span>
                    </>
                  }
                  compactTrailing={
                    isInteractiveTouchTool ? (
                      <button
                        type="button"
                        onClick={() => ws.setActiveRailTool('pan')}
                        aria-label="Exit touch-up tool and return to Pan (V)"
                        title="Done (V)"
                        className="min-w-[28px] min-h-[28px] rounded-lg flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 cursor-pointer"
                      >
                        <IconClose className="w-3.5 h-3.5" />
                      </button>
                    ) : undefined
                  }
                >
                  <span className="font-semibold uppercase tracking-wide text-[10px] text-paper-muted dark:text-carbon-muted">
                    {ws.activeRailTool === 'paint'
                      ? 'Stick'
                      : ws.activeRailTool === 'smudge'
                        ? 'Smudge'
                        : ws.activeRailTool === 'wet'
                          ? 'Wet Brush'
                          : ws.activeRailTool === 'eyedropper'
                            ? 'Pick Stick'
                            : 'Touch-Ups'}
                  </span>
                  {ws.activeRailTool === 'paint' &&
                    (activeMixBrush ? (
                      <div className="flex items-center gap-1.5 px-2 py-0.5 rounded border border-emerald-500/50 bg-emerald-500/10 font-mono text-[11px]">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-black/25 shrink-0"
                          style={{ backgroundColor: activeMixBrush.previewHex }}
                        />
                        <span>
                          Mix {activeMixBrush.primaryCode} (
                          {Math.round((1 - activeMixBrush.secondaryRatio) * 100)}%) +{' '}
                          {activeMixBrush.secondaryCode} (
                          {Math.round(activeMixBrush.secondaryRatio * 100)}%)
                        </span>
                        <button
                          type="button"
                          aria-label="Switch back to single stick brush"
                          onClick={() => setActiveMixBrush(null)}
                          className="ml-0.5 text-paper-muted hover:text-paper-text dark:hover:text-carbon-text cursor-pointer"
                        >
                          ×
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center gap-1.5">
                        <span
                          className="w-3.5 h-3.5 rounded border border-black/25 shrink-0"
                          style={{ backgroundColor: activeStickDef.hex }}
                        />
                        <select
                          aria-label="Active paint stick"
                          value={activeStickCode}
                          onChange={(e) => {
                            setActiveMixBrush(null);
                            setActiveStickCode(e.target.value);
                          }}
                          className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-mono"
                        >
                          {NEOCOLOR_II_30_SET.map((st) => (
                            <option key={st.code} value={st.code}>
                              {st.code} {st.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  {(ws.activeRailTool === 'paint' ||
                    ws.activeRailTool === 'smudge' ||
                    ws.activeRailTool === 'wet') && (
                    <>
                      <label className="flex items-center gap-1.5 font-mono">
                        <span className="text-paper-muted dark:text-carbon-muted">Size</span>
                        <input
                          type="range"
                          min={4}
                          max={60}
                          value={brushRadiusPx}
                          onChange={(e) => setBrushRadiusPx(Number(e.target.value))}
                          className="w-16 accent-paper-accent cursor-pointer"
                        />
                        <span>{brushRadiusPx * 2}px</span>
                      </label>
                      <label className="flex items-center gap-1.5 font-mono">
                        <span className="text-paper-muted dark:text-carbon-muted">Strength</span>
                        <input
                          type="range"
                          min={15}
                          max={100}
                          step={5}
                          value={Math.round(brushStrength * 100)}
                          onChange={(e) => setBrushStrength(Number(e.target.value) / 100)}
                          className="w-16 accent-paper-accent cursor-pointer"
                        />
                        <span>{Math.round(brushStrength * 100)}%</span>
                      </label>
                    </>
                  )}
                  {ws.activeRailTool === 'wet' && (
                    <label className="flex items-center gap-1.5 font-mono">
                      <span className="text-paper-muted dark:text-carbon-muted">Water</span>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        step={5}
                        value={Math.round(brushWaterLoad * 100)}
                        onChange={(e) => setBrushWaterLoad(Number(e.target.value) / 100)}
                        className="w-16 accent-sky-500 cursor-pointer"
                      />
                      <span>{Math.round(brushWaterLoad * 100)}%</span>
                    </label>
                  )}
                  {touchUpCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        clearTouchUps();
                        workingSurfaceRef.current = null;
                        pendingPaintDirtyRectRef.current = null;
                        setTouchUpVersion((v) => v + 1);
                      }}
                      className="px-2 py-0.5 rounded border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 font-mono cursor-pointer"
                    >
                      Clear {touchUpCount} stroke{touchUpCount === 1 ? '' : 's'}
                    </button>
                  )}
                </StudioToolOptionsBar>
              )}
              {result && viewMode === 'tooth-fill' && (
                <div className="pointer-events-none absolute bottom-10 left-2.5 z-10 max-w-[calc(100%-1.25rem)] flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-md bg-paper-bg/92 dark:bg-carbon-bg/92 border border-paper-border dark:border-carbon-border backdrop-blur-xs text-[10px] font-mono">
                  <span className="font-semibold text-paper-text dark:text-carbon-text">
                    Tooth Fill ({result.preflight.substrateLabel})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-24 h-2 rounded-full border border-black/15 inline-block"
                      style={{
                        background:
                          'linear-gradient(90deg, #e2eef7 0%, #2dd4bf 28%, #84cc16 54%, #f59e0b 72%, #ef4444 86%, #9f1239 100%)',
                      }}
                    />
                  </span>
                  <span className="text-paper-muted dark:text-carbon-muted">
                    Open → Sweet Spot → Clogged · Mean {result.preflight.meanToothFillPct.toFixed(0)}% ({result.preflight.cloggedAreaPct.toFixed(0)}% full)
                  </span>
                </div>
              )}
              {result && (
                <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 max-w-[calc(100%-1.25rem)] truncate px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                  {viewLabel} · {activeFormOption.shortLabel} · {result.preflight.substrateLabel} ·{' '}
                  {params.layers}L (Rec {result.preflight.recommendedLayers}L) ·{' '}
                  {params.drawingWidthIn.toFixed(1)}&quot; (Ø
                  {physicalMetrics.stickWidthMm.toFixed(1)}×{Math.round(physicalMetrics.strokeLengthMm)}
                  mm → {physicalMetrics.effectiveStrokeWidthPx.toFixed(1)}×
                  {physicalMetrics.effectiveStrokeLengthPx.toFixed(1)}px) · Neocolor II (
                  {result.sticks.length}/30)
                  {activeCalibrationProfile ? ` · Cal: ${activeCalibrationProfile.name}` : ''}
                </div>
              )}
            </>
          }
        />
      }
      inspector={
        <StudioInspector
          isCompact={ws.isCompact}
          ariaLabel="Pastel and chalk controls"
          mobileSummaryTitle={ws.studioMode === 'simple' ? 'Controls' : 'Inspector'}
          mobileSummaryMeta={result ? `${mediumShortLabel} · ${params.paperType}` : undefined}
          studioMode={ws.studioMode}
          activeRailTool={ws.activeRailTool}
          activeTab={inspectorTab}
          onActiveTabChange={setInspectorTab}
          simpleContent={
            <>
              <div className="space-y-2">
                <span className="text-xs font-medium block">Artwork</span>
                {artworkSourcePanel}
              </div>
              <ToggleGroup.Root
                type="single"
                value={params.medium}
                onValueChange={(v) => {
                  if (v === 'soft-pastel' || v === 'neocolor-ii' || v === 'oil-pastel') {
                    updateParams({ medium: v });
                  }
                }}
                aria-label="Pastel medium"
                className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
              >
                <ToggleGroup.Item value="soft-pastel" className={STUDIO_SEG_ITEM_CLS}>
                  Soft
                </ToggleGroup.Item>
                <ToggleGroup.Item value="neocolor-ii" className={STUDIO_SEG_ITEM_CLS}>
                  Neocolor II
                </ToggleGroup.Item>
                <ToggleGroup.Item value="oil-pastel" className={STUDIO_SEG_ITEM_CLS}>
                  Oil
                </ToggleGroup.Item>
              </ToggleGroup.Root>
              <StudioRecipePicker
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={handleApplyRecipe}
                label="Pastel Recipes"
              />
              <div className="space-y-2">
                <span className="text-xs font-medium block">Form &amp; Shaping</span>
                {formShapingPanel}
              </div>
              <SliderField
                label="Physical Sheet Width"
                value={params.drawingWidthIn}
                min={4}
                max={30}
                step={0.5}
                valueDisplay={`${params.drawingWidthIn.toFixed(1)} in`}
                hint={`Ø ${physicalMetrics.stickWidthMm.toFixed(1)} mm stick resolves at ${physicalMetrics.effectiveStrokeWidthPx.toFixed(1)} px.`}
                onChange={(v) => updateParams({ drawingWidthIn: v }, 'drawingWidthIn')}
              />
              {params.physicalScaleLock ? (
                <SliderField
                  label="Stroke Length"
                  value={params.strokeLengthMm}
                  min={4}
                  max={80}
                  step={1}
                  valueDisplay={`${Math.round(params.strokeLengthMm)} mm`}
                  onChange={(v) => updateParams({ strokeLengthMm: v }, 'strokeLengthMm')}
                />
              ) : (
                <SliderField
                  label="Stroke Length"
                  value={params.strokeLength}
                  min={6}
                  max={80}
                  step={2}
                  valueDisplay={`${params.strokeLength} px`}
                  onChange={(v) => updateParams({ strokeLength: v }, 'strokeLength')}
                />
              )}
              <SliderField
                label="Overall Stroke Angle"
                value={params.strokeAngleDeg}
                min={0}
                max={180}
                step={5}
                valueDisplay={`${params.strokeAngleDeg}°`}
                onChange={(v) => updateParams({ strokeAngleDeg: v }, 'strokeAngleDeg')}
              />
              <SliderField
                label="Hand Pressure"
                value={Math.round(params.pressure * 100)}
                min={25}
                max={100}
                step={5}
                valueDisplay={`${Math.round(params.pressure * 100)}%`}
                onChange={(v) => updateParams({ pressure: v / 100 }, 'pressure')}
              />
              <SliderField
                label="Pastel Layers"
                value={params.layers}
                min={PASTEL_LAYERS_MIN}
                max={PASTEL_LAYERS_MAX}
                step={1}
                valueDisplay={`${params.layers} layer${params.layers === 1 ? '' : 's'}`}
                hint={`${paperCapacity.substrateLabel}: ${paperCapacity.sweetSpotRange[0]}–${paperCapacity.sweetSpotRange[1]} layer sweet spot${result ? ` · Rec: ${result.layerAnalysis.recommendedLayers}L` : ''}`}
                onChange={(v) => updateParams({ layers: v }, 'layers')}
              />
              {result && result.layerAnalysis.points.length > 0 && (
                <LayerDiminishingReturnsChart
                  analysis={result.layerAnalysis}
                  currentLayers={params.layers}
                  isToothFillView={viewMode === 'tooth-fill'}
                  onSelectLayers={handleSelectLayersFromChart}
                  onToggleToothFillView={handleToggleToothFillView}
                />
              )}
              {params.medium !== 'oil-pastel' ? (
                <div className="space-y-2">
                  <SliderField
                    label="Underpainting Wash"
                    value={Math.round(params.waterWash * 100)}
                    min={0}
                    max={100}
                    step={5}
                    valueDisplay={`${Math.round(params.waterWash * 100)}%`}
                    hint={`Dissolves ${params.washAfterLayer === 2 ? 'Layers 1–2' : 'Layer 1'} into paper tooth before upper dry layers.`}
                    onChange={(v) => updateParams({ waterWash: v / 100 }, 'waterWash')}
                  />
                  {params.waterWash > 0.01 && (
                    <ToggleGroup.Root
                      type="single"
                      value={String(params.washAfterLayer === 2 ? 2 : 1)}
                      onValueChange={(v) => {
                        if (v === '1' || v === '2') {
                          updateParams({ washAfterLayer: v === '2' ? 2 : 1 });
                        }
                      }}
                      aria-label="Underpainting wash stage"
                      className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
                    >
                      <ToggleGroup.Item value="1" className={STUDIO_SEG_ITEM_CLS}>
                        Base (After L1)
                      </ToggleGroup.Item>
                      <ToggleGroup.Item value="2" className={STUDIO_SEG_ITEM_CLS}>
                        Early Midtones (L2)
                      </ToggleGroup.Item>
                    </ToggleGroup.Root>
                  )}
                </div>
              ) : (
                <SliderField
                  label="Impasto Relief"
                  value={Math.round(params.impastoRelief * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.impastoRelief * 100)}%`}
                  onChange={(v) => updateParams({ impastoRelief: v / 100 }, 'impastoRelief')}
                />
              )}
              <button
                type="button"
                onClick={() => ws.setIsExportOpen(true)}
                className="w-full min-h-[38px] rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                Export Pastel PNG / Stick Layers &rarr;
              </button>
            </>
          }
          tabs={[
            {
              id: 'image',
              label: 'Image',
              content: (
                <Accordion.Root type="multiple" defaultValue={['source']}>
                  <StudioSection
                    value="source"
                    title="Image"
                    badge={ws.imageTransformsSummary ?? image.selectedPresetLabel}
                  >
                    {artworkSourcePanel}
                    <SliderField
                      label="Working Resolution"
                      value={maxDimension}
                      min={STUDIO_WORKING_RES_MIN}
                      max={STUDIO_WORKING_RES_MAX}
                      step={50}
                      showNumberInput
                      numberSuffix="px"
                      hint={`Working ${image.workingSize.width}×${image.workingSize.height} (native ${image.nativeSize.width}×${image.nativeSize.height}).`}
                      onChange={setMaxDimension}
                    />
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'media',
              label: 'Media',
              content: (
                <Accordion.Root type="multiple" defaultValue={['shaping', 'medium']}>
                  <StudioSection
                    value="shaping"
                    title="Form & Shaping"
                    badge={activeFormOption.shortLabel}
                  >
                    {formShapingPanel}
                  </StudioSection>

                  <StudioSection value="medium" title="Medium, Wet Brush & Strokes" badge={mediumShortLabel}>
                <ToggleGroup.Root
                  type="single"
                  value={params.medium}
                  onValueChange={(v) => {
                    if (v === 'soft-pastel' || v === 'neocolor-ii' || v === 'oil-pastel') {
                      updateParams({ medium: v as PastelMedium });
                    }
                  }}
                  aria-label="Pastel medium"
                  className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
                >
                  <ToggleGroup.Item value="soft-pastel" className={STUDIO_SEG_ITEM_CLS}>
                    Soft / Chalk
                  </ToggleGroup.Item>
                  <ToggleGroup.Item value="neocolor-ii" className={STUDIO_SEG_ITEM_CLS}>
                    Neocolor II
                  </ToggleGroup.Item>
                  <ToggleGroup.Item value="oil-pastel" className={STUDIO_SEG_ITEM_CLS}>
                    Oil Pastel
                  </ToggleGroup.Item>
                </ToggleGroup.Root>

                {/* Physical Stick Size Lock */}
                <div className="space-y-2 pt-1 pb-1 border-b border-paper-border/60 dark:border-carbon-border/60">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <label htmlFor={physicalScaleId} className="font-medium cursor-pointer">
                        Physical Stick Scale
                      </label>
                      <StudioHelpTip
                        label="Real Ø 8.65 mm Neocolor II Scale"
                        body="Derives pixel stroke width, stroke length, and paper grain pitch from Physical Sheet Width (in) and real millimeter measurements so 8×8″ vs 16×16″ accurately reflects what a real stick can resolve."
                      />
                    </div>
                    <input
                      id={physicalScaleId}
                      type="checkbox"
                      checked={params.physicalScaleLock}
                      onChange={(e) => updateParams({ physicalScaleLock: e.target.checked })}
                      className="accent-paper-accent cursor-pointer"
                    />
                  </div>

                  {params.physicalScaleLock ? (
                    <>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            ['tip', 'Tip (3.4mm)'],
                            ['flat', 'Flat (8.65mm)'],
                            ['broad', 'Side (16mm)'],
                          ] as Array<[StickGripMode, string]>
                        ).map(([mode, label]) => {
                          const targetMm = STICK_GRIP_WIDTH_MM[mode];
                          const active = Math.abs(params.stickTipWidthMm - targetMm) < 0.25;
                          return (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => updateParams({ stickTipWidthMm: targetMm })}
                              className={`px-1.5 py-1 rounded border text-[10px] font-mono cursor-pointer transition-colors ${
                                active
                                  ? 'border-blue-500/60 bg-blue-500/10 font-semibold'
                                  : 'border-paper-border dark:border-carbon-border hover:border-blue-500/40'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                      <SliderField
                        label="Stick Contact Width"
                        value={params.stickTipWidthMm}
                        min={2.5}
                        max={18}
                        step={0.15}
                        valueDisplay={`${params.stickTipWidthMm.toFixed(1)} mm (${physicalMetrics.effectiveStrokeWidthPx.toFixed(1)} px)`}
                        hint={`At ${params.drawingWidthIn.toFixed(1)} in wide, fine detail resolves to ~${physicalMetrics.minResolvableDetailMm} mm.`}
                        onChange={(v) => updateParams({ stickTipWidthMm: v }, 'stickTipWidthMm')}
                      />
                      <SliderField
                        label="Stroke Length"
                        value={params.strokeLengthMm}
                        min={4}
                        max={80}
                        step={1}
                        valueDisplay={`${Math.round(params.strokeLengthMm)} mm (${physicalMetrics.effectiveStrokeLengthPx.toFixed(1)} px)`}
                        hint="Short marks (4–12 mm) dab & stipple; longer marks (35–80 mm) sweep gesturally."
                        onChange={(v) => updateParams({ strokeLengthMm: v }, 'strokeLengthMm')}
                      />
                    </>
                  ) : (
                    <>
                      <SliderField
                        label="Stick Width (px)"
                        value={params.strokeWidth}
                        min={3}
                        max={18}
                        step={1}
                        valueDisplay={`${params.strokeWidth} px`}
                        onChange={(v) => updateParams({ strokeWidth: v }, 'strokeWidth')}
                      />
                      <SliderField
                        label="Stroke Length (px)"
                        value={params.strokeLength}
                        min={6}
                        max={80}
                        step={2}
                        valueDisplay={`${params.strokeLength} px`}
                        onChange={(v) => updateParams({ strokeLength: v }, 'strokeLength')}
                      />
                    </>
                  )}
                </div>

                {/* Global Underpainting Wet Wash (Neocolor II & Soft Pastel) */}
                {params.medium !== 'oil-pastel' && (
                  <div className="space-y-2 pb-1 border-b border-paper-border/60 dark:border-carbon-border/60">
                    <SliderField
                      label="Underpainting Water Wash"
                      helpSlot={
                        <StudioHelpTip
                          label="Base / Early-Midtone Wet Underpainting"
                          body="Dissolves your base (Layer 1) or early-midtone (Layers 1–2) strokes into paper valleys first, freeing surface tooth so subsequent dry pastel layers build crisply on top. Use the Wet Brush tool (W) to wet any area by hand afterward."
                        />
                      }
                      value={Math.round(params.waterWash * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.waterWash * 100)}%`}
                      onChange={(v) => updateParams({ waterWash: v / 100 }, 'waterWash')}
                    />
                    {params.waterWash > 0.01 && (
                      <>
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-paper-muted dark:text-carbon-muted block">
                            Wash Stage (before upper dry layers)
                          </span>
                          <ToggleGroup.Root
                            type="single"
                            value={String(params.washAfterLayer === 2 ? 2 : 1)}
                            onValueChange={(v) => {
                              if (v === '1' || v === '2') {
                                updateParams({ washAfterLayer: v === '2' ? 2 : 1 });
                              }
                            }}
                            aria-label="Underpainting wash stage"
                            className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 w-full"
                          >
                            <ToggleGroup.Item value="1" className={STUDIO_SEG_ITEM_CLS}>
                              Base (After L1)
                            </ToggleGroup.Item>
                            <ToggleGroup.Item value="2" className={STUDIO_SEG_ITEM_CLS}>
                              Early Midtones (After L2)
                            </ToggleGroup.Item>
                          </ToggleGroup.Root>
                        </div>
                        <SliderField
                          label="Water Load (Flow & Edge Bloom)"
                          value={Math.round(params.waterLoad * 100)}
                          min={10}
                          max={100}
                          step={5}
                          valueDisplay={`${Math.round(params.waterLoad * 100)}%`}
                          onChange={(v) => updateParams({ waterLoad: v / 100 }, 'waterLoad')}
                        />
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-medium block text-paper-muted dark:text-carbon-muted">
                            Wet Brush Technique (Neocolor II)
                          </span>
                          <div className="grid grid-cols-3 gap-1">
                            {(['damp', 'loaded', 'scrub'] as const).map((presetKey) => {
                              const preset = LIVE_AGITATION_PRESETS[presetKey];
                              const active =
                                Math.abs((params.brushAgitation ?? 0.42) - preset.brushAgitation) < 0.08 &&
                                Math.abs(params.waterLoad - preset.waterLoad) < 0.12;
                              return (
                                <button
                                  key={presetKey}
                                  type="button"
                                  title={preset.description}
                                  onClick={() =>
                                    updateParams({
                                      waterLoad: preset.waterLoad,
                                      brushAgitation: preset.brushAgitation,
                                    })
                                  }
                                  className={`px-1.5 py-1 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors ${
                                    active
                                      ? 'border-sky-500 bg-sky-500/15 text-sky-900 dark:text-sky-200'
                                      : 'border-paper-border dark:border-carbon-border hover:bg-paper-border/20'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <SliderField
                          label="Brush Agitation (Keep Line ↔ Dissolve)"
                          value={Math.round((params.brushAgitation ?? 0.42) * 100)}
                          min={0}
                          max={100}
                          step={5}
                          valueDisplay={`${Math.round((params.brushAgitation ?? 0.42) * 100)}%`}
                          hint="Low agitation keeps heavy Neocolor II stroke texture; scrubbing dissolves wax into smooth washes."
                          onChange={(v) => updateParams({ brushAgitation: v / 100 }, 'brushAgitation')}
                        />
                        <SliderField
                          label="Board Tilt (Gravity Flow)"
                          value={params.boardTiltDeg ?? 0}
                          min={0}
                          max={35}
                          step={1}
                          valueDisplay={`${params.boardTiltDeg ?? 0}°`}
                          onChange={(v) => updateParams({ boardTiltDeg: v }, 'boardTiltDeg')}
                        />
                        <SliderField
                          label="Paper Absorbency"
                          value={Math.round((params.paperAbsorbency ?? 0.58) * 100)}
                          min={10}
                          max={100}
                          step={5}
                          valueDisplay={`${Math.round((params.paperAbsorbency ?? 0.58) * 100)}%`}
                          onChange={(v) => updateParams({ paperAbsorbency: v / 100 }, 'paperAbsorbency')}
                        />
                        <SliderField
                          label="Drying Speed (Coffee-Ring Rim)"
                          value={Math.round((params.dryingSpeed ?? 1.0) * 100)}
                          min={0}
                          max={250}
                          step={10}
                          valueDisplay={`${(params.dryingSpeed ?? 1.0).toFixed(1)}×`}
                          onChange={(v) => updateParams({ dryingSpeed: v / 100 }, 'dryingSpeed')}
                        />
                      </>
                    )}
                  </div>
                )}

                <SliderField
                  label="Hand Pressure"
                  helpSlot={
                    <StudioHelpTip
                      label="Stick Pressure & Tooth Fill"
                      body="Light pressure skims pigment over raised paper peaks (dry scumble); heavy pressure packs pigment deep into valleys."
                    />
                  }
                  value={Math.round(params.pressure * 100)}
                  min={20}
                  max={100}
                  step={2}
                  valueDisplay={`${Math.round(params.pressure * 100)}%`}
                  onChange={(v) => updateParams({ pressure: v / 100 }, 'pressure')}
                />
                <SliderField
                  label="Pastel Layers"
                  helpSlot={
                    <StudioHelpTip
                      label="Progressive Layers & Paper Tooth Capacity"
                      body="Builds the drawing pass-by-pass from broad underpainting to fine accents. UArt 400 sanded paper takes 4–6 layers well before grit fills up and extra strokes burnish or muddy."
                    />
                  }
                  value={params.layers}
                  min={PASTEL_LAYERS_MIN}
                  max={PASTEL_LAYERS_MAX}
                  step={1}
                  valueDisplay={`${params.layers} layer${params.layers === 1 ? '' : 's'}`}
                  hint={`${paperCapacity.substrateLabel} capacity ~${paperCapacity.effectiveLayers.toFixed(1)}L (${paperCapacity.sweetSpotRange[0]}–${paperCapacity.sweetSpotRange[1]} sweet spot).`}
                  onChange={(v) => updateParams({ layers: v }, 'layers')}
                />
                {result && result.layerAnalysis.points.length > 0 && (
                  <LayerDiminishingReturnsChart
                    analysis={result.layerAnalysis}
                    currentLayers={params.layers}
                    isToothFillView={viewMode === 'tooth-fill'}
                    onSelectLayers={handleSelectLayersFromChart}
                    onToggleToothFillView={handleToggleToothFillView}
                  />
                )}
                <SliderField
                  label="Overall Stroke Angle"
                  helpSlot={
                    <StudioHelpTip
                      label="Overall Stroke Direction"
                      body="Sets the primary stroke direction (0° horizontal, 90° vertical). At 0% Contour Alignment all strokes follow this angle; at higher values it sets flat areas and rotates coordinated color angle spreads."
                    />
                  }
                  value={params.strokeAngleDeg}
                  min={0}
                  max={180}
                  step={1}
                  showNumberInput
                  numberSuffix="°"
                  onChange={(v) => updateParams({ strokeAngleDeg: v }, 'strokeAngleDeg')}
                />
                <SliderField
                  label="Contour Alignment"
                  helpSlot={
                    <StudioHelpTip
                      label="Structure-Tensor Flow"
                      body="100% aligns strokes along local object contours; 0% locks strokes to your Overall Stroke Angle for uniform directional hatching."
                    />
                  }
                  value={Math.round(params.contourFollow * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.contourFollow * 100)}%`}
                  onChange={(v) => updateParams({ contourFollow: v / 100 }, 'contourFollow')}
                />
                <SliderField
                  label="Per-Color Angle Spread"
                  helpSlot={
                    <StudioHelpTip
                      label="Cross-Hatching by Stick Color"
                      body="Automatically offsets each Neocolor II stick's stroke angle around the Overall Stroke Angle so overlapping colors cross-hatch optically. You can also lock individual sticks to exact angles in the Used Sticks list below."
                    />
                  }
                  value={params.colorAngleSpreadDeg ?? 0}
                  min={0}
                  max={90}
                  step={5}
                  valueDisplay={
                    (params.colorAngleSpreadDeg ?? 0) > 0
                      ? `${params.colorAngleSpreadDeg}°`
                      : 'Off'
                  }
                  hint={
                    Object.keys(params.stickAngles ?? {}).length > 0
                      ? `${Object.keys(params.stickAngles ?? {}).length} stick${Object.keys(params.stickAngles ?? {}).length === 1 ? '' : 's'} locked to custom angles in Used Sticks.`
                      : 'Lock individual stick angles in Used Sticks below.'
                  }
                  onChange={(v) =>
                    updateParams({ colorAngleSpreadDeg: v }, 'colorAngleSpreadDeg')
                  }
                />
                {Object.keys(params.stickAngles ?? {}).length > 0 && (
                  <div className="flex items-center justify-between text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                    <span>
                      {Object.keys(params.stickAngles ?? {}).length} custom stick angle
                      {Object.keys(params.stickAngles ?? {}).length === 1 ? '' : 's'}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateParams({ stickAngles: {} })}
                      className="underline hover:text-paper-text dark:hover:text-carbon-text cursor-pointer"
                    >
                      Reset stick angles
                    </button>
                  </div>
                )}

                {params.medium === 'soft-pastel' && (
                  <>
                    <SliderField
                      label="Chamois / Finger Smudge"
                      value={Math.round(params.smudgeAmount * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.smudgeAmount * 100)}%`}
                      onChange={(v) => updateParams({ smudgeAmount: v / 100 }, 'smudgeAmount')}
                    />
                    <SliderField
                      label="Matte Chalkiness"
                      value={Math.round(params.chalkiness * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.chalkiness * 100)}%`}
                      onChange={(v) => updateParams({ chalkiness: v / 100 }, 'chalkiness')}
                    />
                  </>
                )}

                {params.medium === 'neocolor-ii' && (
                  <>
                    <SliderField
                      label="Dry Finger Blend"
                      value={Math.round(params.smudgeAmount * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.smudgeAmount * 100)}%`}
                      onChange={(v) => updateParams({ smudgeAmount: v / 100 }, 'smudgeAmount')}
                    />
                    <SliderField
                      label="Wax Ridge Relief"
                      value={Math.round(params.impastoRelief * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round(params.impastoRelief * 100)}%`}
                      onChange={(v) => updateParams({ impastoRelief: v / 100 }, 'impastoRelief')}
                    />
                  </>
                )}

                {params.medium === 'oil-pastel' && (
                  <SliderField
                    label="Impasto Ridge Relief"
                    helpSlot={
                      <StudioHelpTip
                        label="Raking-Light Waxy Impasto"
                        body="Shades raised oil-pastel stroke beads and internal wax striations under raking studio light."
                      />
                    }
                    value={Math.round(params.impastoRelief * 100)}
                    min={0}
                    max={100}
                    step={5}
                    valueDisplay={`${Math.round(params.impastoRelief * 100)}%`}
                    onChange={(v) => updateParams({ impastoRelief: v / 100 }, 'impastoRelief')}
                  />
                )}

                <SliderField
                  label="Pigment Vibrancy"
                  value={Math.round(params.vibrancy * 100)}
                  min={60}
                  max={160}
                  step={5}
                  valueDisplay={`${Math.round(params.vibrancy * 100)}%`}
                  onChange={(v) => updateParams({ vibrancy: v / 100 }, 'vibrancy')}
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => updateParams({ seed: (params.seed + 29) % 9973 })}
                    className="px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border text-[11px] font-mono hover:bg-paper-border/20 cursor-pointer"
                  >
                    Re-seed Strokes (#{params.seed})
                  </button>
                </div>
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'paper',
              label: 'Paper',
              content: (
                <Accordion.Root type="multiple" defaultValue={['paper']}>
                  <StudioSection value="paper" title="Paper & Physical Size" badge={`${params.drawingWidthIn}" · ${params.paperType}`}>
                <SliderField
                  label="Physical Sheet Width"
                  value={params.drawingWidthIn}
                  min={4}
                  max={30}
                  step={0.5}
                  valueDisplay={`${params.drawingWidthIn.toFixed(1)} in (${Math.round(params.drawingWidthIn * 25.4)} mm)`}
                  hint={
                    params.physicalScaleLock
                      ? `Scales Ø ${params.stickTipWidthMm.toFixed(1)} mm stick (${physicalMetrics.effectiveStrokeWidthPx.toFixed(1)} px) & paper tooth live.`
                      : 'Sets physical mm dimensions for preflight & Block Transfer exports.'
                  }
                  onChange={(v) => updateParams({ drawingWidthIn: v }, 'drawingWidthIn')}
                />

                <div className="flex flex-wrap gap-1.5">
                  {PASTEL_PAPER_PRESETS.map((preset) => {
                    const active =
                      params.paperType === preset.paperType &&
                      params.paperHex.toLowerCase() === preset.paperHex.toLowerCase();
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.notes}
                        onClick={() =>
                          updateParams({
                            paperType: preset.paperType,
                            paperHex: preset.paperHex,
                          })
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] cursor-pointer transition-colors ${
                          active
                            ? 'border-blue-500/60 bg-blue-500/10 font-semibold'
                            : 'border-paper-border dark:border-carbon-border hover:border-blue-500/40'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-black/20 shrink-0"
                          style={{ backgroundColor: preset.paperHex }}
                        />
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                </div>

                <label className="block space-y-1 text-xs pt-1">
                  <span className="font-medium">Substrate Grain</span>
                  <select
                    value={params.paperType}
                    onChange={(e) => updateParams({ paperType: e.target.value as PastelPaperType })}
                    className={STUDIO_SELECT_CLS}
                  >
                    {PAPER_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs cursor-pointer">
                  <span>Toned Paper Color</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-paper-muted dark:text-carbon-muted">
                      {params.paperHex.toUpperCase()}
                    </span>
                    <input
                      type="color"
                      value={params.paperHex}
                      onChange={(e) => updateParams({ paperHex: e.target.value }, 'paperHex')}
                      className="w-6 h-5 cursor-pointer bg-transparent border-0"
                    />
                  </div>
                </label>

                <SliderField
                  label="Tooth Bite Strength"
                  value={Math.round(params.toothStrength * 100)}
                  min={0}
                  max={100}
                  step={5}
                  valueDisplay={`${Math.round(params.toothStrength * 100)}%`}
                  onChange={(v) => updateParams({ toothStrength: v / 100 }, 'toothStrength')}
                />
                <SliderField
                  label="Paper Grain Fine-Tune"
                  value={params.paperScale}
                  min={0.6}
                  max={2.2}
                  step={0.1}
                  valueDisplay={`${params.paperScale.toFixed(1)}×`}
                  onChange={(v) => updateParams({ paperScale: v }, 'paperScale')}
                />
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'sticks',
              label: 'Sticks',
              badge: result?.sticks.length ?? params.stickCount,
              content: (
                <Accordion.Root type="multiple" defaultValue={['palette']}>
                  <StudioSection
                    value="palette"
                    title="Neocolor II · Tin, Calibration & Shopping"
                    badge={`${result?.sticks.length ?? params.stickCount}/30`}
                  >
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
                  {params.trueStickColor ? 'Strictly matched' : 'Matched'} in CIELAB to the{' '}
                  <a
                    href="https://www.carandache.com/us/en/pastels-box-of-30-neocolor-ii-pastels-p-10601.htm"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-paper-text dark:hover:text-carbon-text"
                  >
                    Caran d&apos;Ache Neocolor II Box of 30 (7500.330)
                  </a>
                  .
                </p>

                {/* True Stick Color toggle */}
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <label htmlFor={trueStickColorId} className="font-medium cursor-pointer">
                      True Stick Color
                    </label>
                    <StudioHelpTip
                      label="Exact Neocolor II Hex Rendering"
                      body="Renders strokes at exact listed (or calibrated) Neocolor II hex values without vibrancy, chalkiness, or oil-mode pigment shifts. Sliders still guide which sticks are matched."
                    />
                  </div>
                  <input
                    id={trueStickColorId}
                    type="checkbox"
                    checked={params.trueStickColor}
                    onChange={(e) => updateParams({ trueStickColor: e.target.checked })}
                    className="accent-paper-accent cursor-pointer"
                  />
                </div>

                {/* Kubelka-Munk Subtractive Mixing & 2-Stick Virtual Palette controls */}
                <div className="space-y-2 p-2.5 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 dark:bg-carbon-border/10">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <label htmlFor={subtractiveMixingId} className="font-medium cursor-pointer">
                        Subtractive Pigment Mixing
                      </label>
                      <StudioHelpTip
                        label="Kubelka-Munk Spectral Pigment Mixing"
                        body="Uses 8-band Kubelka-Munk K/S optics with per-stick tinting strength and opacity across overlapping strokes, smudging, wet washes, and manual brush tools (so Yellow + Blue mixes to green instead of gray)."
                      />
                    </div>
                    <input
                      id={subtractiveMixingId}
                      type="checkbox"
                      checked={params.subtractiveMixing !== false}
                      onChange={(e) => updateParams({ subtractiveMixing: e.target.checked })}
                      className="accent-paper-accent cursor-pointer"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <label htmlFor={allowStickMixesId} className="font-medium cursor-pointer">
                        2-Stick Mixed Color Matching
                      </label>
                      <StudioHelpTip
                        label="Expand Selected Tin with 2-Stick Mixes"
                        body="Expands your enabled sticks with pairwise Kubelka-Munk blends so limited tins (e.g. Box of 10 or a custom subset) can hit secondary greens, muted earths, and tints accurately."
                      />
                    </div>
                    <input
                      id={allowStickMixesId}
                      type="checkbox"
                      checked={params.allowStickMixes !== false}
                      onChange={(e) => updateParams({ allowStickMixes: e.target.checked })}
                      className="accent-paper-accent cursor-pointer"
                    />
                  </div>

                  {params.allowStickMixes !== false && (
                    <SliderField
                      label="Scumble ↔ Burnished Mix"
                      helpSlot={
                        <StudioHelpTip
                          label="Optical Layering vs. Physical Burnishing"
                          body="Low values keep 2-stick regions airy and cross-hatched (optical broken color); higher values fuse overlapping pairs toward the smoothly blended Kubelka-Munk hue."
                        />
                      }
                      value={Math.round((params.mixBlendStrength ?? 0.6) * 100)}
                      min={0}
                      max={100}
                      step={5}
                      valueDisplay={`${Math.round((params.mixBlendStrength ?? 0.6) * 100)}%`}
                      onChange={(v) => updateParams({ mixBlendStrength: v / 100 }, 'mixBlendStrength')}
                    />
                  )}
                </div>

                {/* Swatch Calibration bar */}
                <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/10 text-[11px]">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {activeCalibrationProfile
                        ? `Calibrated: ${activeCalibrationProfile.name}`
                        : 'Factory Neocolor II Swatches'}
                    </div>
                    <div className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted truncate">
                      {activeCalibrationProfile
                        ? `${Object.keys(activeCalibrationProfile.entries).length} dry/wet sticks on ${activeCalibrationProfile.paperName}`
                        : 'Scan your own dry + wet swatches on paper'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsCalibrationOpen(true)}
                    className="px-2.5 py-1 rounded-md bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold text-[11px] shrink-0 hover:opacity-90 cursor-pointer"
                  >
                    Calibrate…
                  </button>
                </div>

                <SliderField
                  label="Max Sticks Pulled"
                  helpSlot={
                    <StudioHelpTip
                      label="Optimal Neocolor II Subset"
                      body="Pulls the best N real sticks from the 30-color tin via CIELAB error minimization, layering pairs optically for intermediate hues."
                    />
                  }
                  value={params.stickCount}
                  min={4}
                  max={30}
                  step={1}
                  valueDisplay={`Up to ${params.stickCount} sticks`}
                  onChange={(v) => updateParams({ stickCount: v }, 'stickCount')}
                />

                {/* Quick physical tin & archival filters */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                    <span>TIN FILTER &amp; LIGHTFASTNESS</span>
                    <button
                      type="button"
                      onClick={() =>
                        setViewMode((prev) => (prev === 'stick-map' ? 'composite' : 'stick-map'))
                      }
                      className="underline hover:text-paper-text dark:hover:text-carbon-text cursor-pointer"
                    >
                      {viewMode === 'stick-map' ? 'Show Pastel' : 'Map'}
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {([30, 15, 10] as NeocolorSetSize[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() =>
                          updateParams({
                            disabledStickCodes: getDisabledCodesForSetSize(sz),
                            stickCount: Math.min(params.stickCount, sz),
                          })
                        }
                        className="px-1.5 py-1 rounded border border-paper-border dark:border-carbon-border text-[10px] font-mono hover:bg-paper-border/20 cursor-pointer"
                      >
                        Box {sz}
                      </button>
                    ))}
                    <button
                      type="button"
                      title="Exclude ★ (Good) sticks and keep only ★★ & ★★★ lightfast colors"
                      onClick={() =>
                        updateParams({
                          disabledStickCodes: getNonArchivalStickCodes(2),
                        })
                      }
                      className="px-1.5 py-1 rounded border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[10px] font-mono hover:bg-amber-500/20 cursor-pointer"
                    >
                      ★★+ Only
                    </button>
                  </div>

                  {/* 30-stick tin grid */}
                  <div className="grid grid-cols-6 gap-1">
                    {NEOCOLOR_II_30_SET.map((def) => {
                      const disabled = disabledStickSet.has(def.code);
                      const usedStick = usedStickByCode.get(def.code);
                      const calEntry = activeCalibrationProfile?.entries[def.code];
                      const displayHex = calEntry?.dryHex ?? def.hex;
                      const isLight = (calEntry?.dryLab[0] ?? def.lab[0]) > 68;
                      const isPaintSelected =
                        ws.activeRailTool === 'paint' && activeStickCode === def.code;
                      return (
                        <button
                          key={def.code}
                          type="button"
                          onClick={() => {
                            if (ws.activeRailTool === 'paint') {
                              setActiveMixBrush(null);
                              setActiveStickCode(def.code);
                              return;
                            }
                            const next = disabled
                              ? params.disabledStickCodes.filter((c) => c !== def.code)
                              : [...params.disabledStickCodes, def.code];
                            if (next.length >= NEOCOLOR_II_30_SET.length) return;
                            updateParams({ disabledStickCodes: next });
                          }}
                          title={
                            ws.activeRailTool === 'paint'
                              ? `Select ${def.code} ${def.name} for hand painting (${describeLightfastness(def.lightfastness)})`
                              : disabled
                                ? `${def.code} ${def.name} · ${describeLightfastness(def.lightfastness)} (excluded — click to enable)`
                                : usedStick
                                  ? `${def.code} ${def.name} (${displayHex}) · ${describeLightfastness(def.lightfastness)} · Box ${def.minSetSize} — ${usedStick.coveragePct.toFixed(1)}% used`
                                  : `${def.code} ${def.name} (${displayHex}) · ${describeLightfastness(def.lightfastness)} · Box ${def.minSetSize} — unused`
                          }
                          className={`relative h-7 rounded border text-[9px] font-mono font-bold flex items-center justify-center transition-all cursor-pointer ${
                            isPaintSelected
                              ? 'ring-2 ring-amber-500 scale-105 z-10 border-black'
                              : disabled
                                ? 'opacity-25 grayscale border-dashed border-paper-border dark:border-carbon-border line-through'
                                : usedStick
                                  ? 'ring-1 ring-blue-500 border-black/25 dark:border-white/30'
                                  : 'opacity-65 hover:opacity-100 border-black/15 dark:border-white/15'
                          }`}
                          style={{
                            backgroundColor: displayHex,
                            color: isLight ? '#18181b' : '#fafaf9',
                          }}
                        >
                          {def.code}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Used sticks with Lightfastness badges & per-stick angle overrides */}
                {result && result.sticks.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="flex items-center justify-between text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                      <span>USED STICKS ({result.sticks.length}) · ANGLE</span>
                      <span className="flex items-center gap-2">
                        {Object.keys(params.stickAngles ?? {}).length > 0 && (
                          <button
                            type="button"
                            onClick={() => updateParams({ stickAngles: {} })}
                            className="underline text-blue-600 dark:text-blue-400 hover:opacity-80 cursor-pointer"
                          >
                            Reset angles
                          </button>
                        )}
                        <span>
                          {shoppingReport.lightfastnessCounts.star3}★★★ ·{' '}
                          {shoppingReport.lightfastnessCounts.star2}★★ ·{' '}
                          {shoppingReport.lightfastnessCounts.star1}★
                        </span>
                      </span>
                    </div>
                    <div className="max-h-52 overflow-y-auto space-y-1 pr-1">
                      {sortedUsedSticks.map((st) => {
                        const customDeg = params.stickAngles?.[st.code];
                        const autoDeg = resolveEffectiveStickAngleDeg(
                          st.index,
                          result.sticks.length,
                          params.strokeAngleDeg,
                          params.colorAngleSpreadDeg ?? 0
                        );
                        return (
                          <div
                            key={st.code}
                            className="flex items-center justify-between gap-1.5 text-[11px] font-mono px-1.5 py-0.5 rounded bg-paper-border/15 dark:bg-carbon-border/15"
                          >
                            <span className="flex items-center gap-1.5 min-w-0 truncate">
                              <span
                                className="w-3 h-3 rounded-xs border border-black/20 shrink-0"
                                style={{ backgroundColor: st.hex }}
                              />
                              <span className="font-semibold">{st.code}</span>
                              <span className="truncate text-paper-muted dark:text-carbon-muted">
                                {st.name}
                              </span>
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              <StickAngleInput
                                code={st.code}
                                name={st.name}
                                value={customDeg}
                                autoAngleDeg={autoDeg}
                                onChange={handleStickAngleChange}
                              />
                                <span
                                  title={describeLightfastness(st.lightfastness)}
                                  className={
                                    st.lightfastness === 1
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : st.lightfastness === 3
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-paper-muted dark:text-carbon-muted'
                                  }
                                >
                                  {formatLightfastnessStars(st.lightfastness)}
                                </span>
                                <span>{st.coveragePct.toFixed(1)}%</span>
                              </span>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}

                {/* Discovered 2-Stick Mix Recipes from the active render */}
                {result && result.mixRecipes && result.mixRecipes.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                      <span>2-STICK MIXES USED ({result.mixRecipes.length})</span>
                      <span>K-M RATIO</span>
                    </div>
                    <div className="max-h-44 overflow-y-auto space-y-1 pr-1">
                      {result.mixRecipes.map((mx) => {
                        const p1 = Math.round(mx.primaryRatio * 100);
                        const p2 = Math.round(mx.secondaryRatio * 100);
                        return (
                          <div
                            key={`${mx.primaryCode}-${mx.secondaryCode}-${p2}`}
                            className="flex items-center justify-between gap-1.5 text-[10px] font-mono px-1.5 py-1 rounded bg-paper-border/15 dark:bg-carbon-border/15"
                            title={mx.note ?? `${mx.primaryName} (${p1}%) + ${mx.secondaryName} (${p2}%) -> ${mx.mixedHex.toUpperCase()}`}
                          >
                            <span className="flex items-center gap-1 min-w-0 truncate">
                              <span
                                className="w-2.5 h-2.5 rounded-xs border border-black/20 shrink-0"
                                style={{ backgroundColor: mx.primaryHex }}
                              />
                              <span className="font-semibold">{mx.primaryCode}</span>
                              <span className="text-paper-muted">+</span>
                              <span
                                className="w-2.5 h-2.5 rounded-xs border border-black/20 shrink-0"
                                style={{ backgroundColor: mx.secondaryHex }}
                              />
                              <span className="font-semibold">{mx.secondaryCode}</span>
                              <span className="text-paper-muted">→</span>
                              <span
                                className="w-3.5 h-3 rounded-xs border border-black/25 shrink-0"
                                style={{ backgroundColor: mx.mixedHex }}
                              />
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              <span className="text-paper-muted dark:text-carbon-muted">
                                {p1}/{p2}
                              </span>
                              <span>{mx.coveragePct.toFixed(1)}%</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setInspectMixRequest({
                                    nonce: Date.now(),
                                    primaryCode: mx.primaryCode,
                                    secondaryCode: mx.secondaryCode,
                                    secondaryRatio: mx.secondaryRatio,
                                  });
                                  setInspectorTab('mix');
                                }}
                                className="px-1 py-0.5 rounded border border-paper-border dark:border-carbon-border hover:bg-paper-border/25 cursor-pointer text-[9px]"
                              >
                                Lab
                              </button>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Shopping Coverage Card (Box of 10 / 15 / 30 + Singles) */}
                {result && result.sticks.length > 0 && (
                  <div className="p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/10 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">Set Shopping Guide</span>
                      <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                        Best: {shoppingReport.recommended.label}
                      </span>
                    </div>
                    <p className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted m-0 leading-snug">
                      {shoppingReport.recommended.summary}
                    </p>
                    <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px]">
                      {([10, 15, 30] as NeocolorSetSize[]).map((sz) => {
                        const cov = shoppingReport.sets[sz];
                        const isRec = shoppingReport.recommended.setSize === sz;
                        return (
                          <div
                            key={sz}
                            className={`p-1.5 rounded border ${
                              isRec
                                ? 'border-emerald-500/60 bg-emerald-500/10'
                                : 'border-paper-border/70 dark:border-carbon-border/70'
                            }`}
                          >
                            <div className="font-bold">Box {sz}</div>
                            <div>{cov.coveredAreaPct.toFixed(0)}% area</div>
                            <div className="text-paper-muted dark:text-carbon-muted">
                              {cov.singlesToAdd.length === 0
                                ? 'Complete'
                                : `+${cov.singlesToAdd.length} single${cov.singlesToAdd.length === 1 ? '' : 's'}`}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {shoppingReport.recommended.singlesToAdd.length > 0 && (
                      <div className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                        Add singles:{' '}
                        {shoppingReport.recommended.singlesToAdd
                          .map((s) => `${s.code} ${s.name}`)
                          .join(', ')}
                      </div>
                    )}
                  </div>
                )}

                <StudioPreflightCard metrics={preflightMetrics} warnings={preflightWarnings} />

                {/* Light-to-Dark Reduction Layer Export to Block Transfer */}
                <div className="space-y-1.5 pt-1 border-t border-paper-border/60 dark:border-carbon-border/60">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label htmlFor={mirrorTransferId} className="cursor-pointer">
                      Mirror layers for Block Transfer
                    </label>
                    <input
                      id={mirrorTransferId}
                      type="checkbox"
                      checked={mirrorTransferLayers}
                      onChange={(e) => setMirrorTransferLayers(e.target.checked)}
                      className="accent-paper-accent cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!result || isExportingLayers}
                    onClick={() => void handleSendLayersToBlockTransfer()}
                    className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer"
                  >
                    {isExportingLayers
                      ? 'Building Light→Dark Layers…'
                      : `Send ${result?.sticks.length ?? 0} Stick Layers to Block Transfer →`}
                  </button>
                  <button
                    type="button"
                    disabled={!result}
                    onClick={() => void handleSendToWatercolor()}
                    className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    Send Study to Watercolor Studio →
                  </button>
                </div>
                  </StudioSection>
                </Accordion.Root>
              ),
            },
            {
              id: 'mix',
              label: 'Mix',
              content: (
                <Accordion.Root type="multiple" defaultValue={['mix-lab']}>
                  <StudioSection
                    value="mix-lab"
                    title="Pastel Mix Lab & Recipe Solver"
                    badge={`${enabledStickCodes.length} sticks`}
                  >
                    <Suspense
                      fallback={
                        <div className="py-4 text-center text-xs font-mono text-paper-muted dark:text-carbon-muted">
                          Loading Mix Lab &amp; Recipe Solver…
                        </div>
                      }
                    >
                      <PastelMixLab
                        enabledCodes={enabledStickCodes}
                        medium={params.medium}
                        paperHex={params.paperHex}
                        calibratedPalette={params.calibratedPalette}
                        targetHex={solverTargetHex}
                        onTargetHexChange={setSolverTargetHex}
                        artworkMixRecipes={result?.mixRecipes}
                        inspectMixRequest={inspectMixRequest}
                        onLoadMixBrush={handleLoadMixBrush}
                        onPickSingleStick={handlePickSingleStick}
                        onEnableStickCode={handleEnableStickCode}
                        onActivateEyedropper={handleActivateMixEyedropper}
                      />
                    </Suspense>
                  </StudioSection>
                </Accordion.Root>
              ),
            },
          ]}
        />
      }
      overlays={
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            onChange={image.handleFileUpload}
            aria-label="Upload source image"
            className="hidden"
          />
          <StudioCoachMarks storageKey={COACH_KEY} steps={COACH_STEPS} isCompact={ws.isCompact} />
          {ws.isExportOpen && (
            <StudioExportDialog
              open={ws.isExportOpen}
              onOpenChange={ws.setIsExportOpen}
            title="Export Pastel Artwork, Swatches & Layers"
            description="High-DPI proof PNG, printable Neocolor II stick & lightfastness card, light-to-dark reduction layers ZIP, Google Photos, or tiled transfer PDF."
            tabs={[
              {
                id: 'artwork',
                label: 'Artwork & Layers',
                content: (() => {
                  const fmtInfo = getFormatOption(exportFormat);
                  const budget =
                    typeof exportPreviewBytes === 'number' && exportPreviewBytes > 0
                      ? evaluateUploadBudget(exportPreviewBytes, GOOGLE_PHOTOS_MAX_UPLOAD_BYTES)
                      : null;
                  const overCap = Boolean(budget?.exceedsLimit);
                  return (
                    <>
                      {/* Unified Format, Compression Quality & Live File Size Card */}
                      <div className="p-3 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/10 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-xs">Image Format &amp; Size</span>
                          <span
                            className={`font-mono text-[11px] ${
                              overCap
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : budget?.nearLimit
                                  ? 'text-amber-700 dark:text-amber-300 font-semibold'
                                  : 'text-paper-muted dark:text-carbon-muted'
                            }`}
                          >
                            {isEstimatingExportSize
                              ? 'Measuring size…'
                              : budget
                                ? `${budget.formattedSize} / ${budget.formattedMax} Google Photos cap`
                                : result
                                  ? `${result.width}×${result.height} px`
                                  : 'No image'}
                          </span>
                        </div>

                        <div
                          className="grid grid-cols-3 gap-1 p-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
                          role="group"
                          aria-label="Export image format"
                        >
                          {EXPORT_IMAGE_FORMAT_OPTIONS.map((opt) => {
                            const selected = opt.id === exportFormat;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                aria-pressed={selected}
                                title={opt.hint}
                                onClick={() => setExportFormat(opt.id)}
                                className={`py-1.5 px-2 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                                  selected
                                    ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg'
                                    : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        {budget && (
                          <div className="space-y-1">
                            <div className="w-full h-1.5 rounded-full bg-paper-border/40 dark:bg-carbon-border/40 overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  overCap
                                    ? 'bg-red-500'
                                    : budget.nearLimit
                                      ? 'bg-amber-500'
                                      : 'bg-emerald-500/80'
                                }`}
                                style={{ width: `${Math.min(100, Math.max(2, budget.pct))}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                              <span>
                                {result ? `${result.width}×${result.height} px · ` : ''}
                                {mediumShortLabel} · {params.paperType} · {params.drawingWidthIn.toFixed(1)}&quot;
                              </span>
                              <span>
                                {overCap
                                  ? 'Exceeds 25 MB upload limit'
                                  : `${budget.pct.toFixed(0)}% of 25 MB limit`}
                              </span>
                            </div>
                          </div>
                        )}

                        {fmtInfo.lossy ? (
                          <SliderField
                            label={`${fmtInfo.shortLabel} Quality`}
                            value={Math.round(exportQuality * 100)}
                            min={50}
                            max={100}
                            step={2}
                            valueDisplay={`${Math.round(exportQuality * 100)}%`}
                            hint="85–94% preserves pastel tooth and grain at a fraction of lossless PNG size."
                            onChange={(v) => setExportQuality(v / 100)}
                          />
                        ) : (
                          <label className="block space-y-1">
                            <span className="text-paper-muted dark:text-carbon-muted font-medium">
                              PNG Print DPI Metadata
                            </span>
                            <select
                              value={exportDpi}
                              onChange={(e) => setExportDpi(Number(e.target.value))}
                              className={STUDIO_SELECT_CLS}
                            >
                              <option value={150}>150 DPI</option>
                              <option value={300}>300 DPI (Fine Print)</option>
                              <option value={600}>600 DPI (Archival)</option>
                            </select>
                          </label>
                        )}

                        {overCap && exportFormat === 'png' && (
                          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-red-500/10 border border-red-500/30 text-[11px] text-red-700 dark:text-red-300">
                            <span>
                              Lossless PNG ({budget?.formattedSize}) is over the 25 MB Google Photos limit (still fine for local download).
                            </span>
                            <button
                              type="button"
                              onClick={() => setExportFormat('webp')}
                              className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold text-[10px] shrink-0 hover:bg-red-700 cursor-pointer"
                            >
                              Use WebP
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          disabled={!result}
                          onClick={() => void handleDownloadProofPng()}
                          className="min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
                        >
                          <IconExport className="w-4 h-4" />
                          <span>
                            Pastel {fmtInfo.shortLabel}
                            {budget
                              ? ` (${budget.formattedSize})`
                              : exportFormat === 'png'
                                ? ` (${exportDpi} DPI)`
                                : ` (${Math.round(exportQuality * 100)}%)`}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={!result || result.sticks.length === 0}
                          onClick={() => void handleDownloadStickCardPng()}
                          className="min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-paper-border dark:border-carbon-border font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
                        >
                          <IconExport className="w-4 h-4" />
                          <span>Stick Box Card PNG</span>
                        </button>
                      </div>

                      <div className="p-3 rounded-lg border border-paper-border dark:border-carbon-border space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold">
                            Light-to-Dark Reduction Layers (Block Transfer)
                          </span>
                          <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={mirrorTransferLayers}
                              onChange={(e) => setMirrorTransferLayers(e.target.checked)}
                              className="accent-paper-accent cursor-pointer"
                            />
                            <span>Mirrored</span>
                          </label>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={!result || isExportingLayers}
                            onClick={() => void handleSendLayersToBlockTransfer()}
                            className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
                          >
                            Send Layers to Block Transfer →
                          </button>
                          <button
                            type="button"
                            disabled={!result || isExportingLayers}
                            onClick={() => void handleDownloadReductionLayersZip()}
                            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
                          >
                            Download Layers ZIP
                          </button>
                        </div>
                      </div>

                      <GooglePhotosExportButton
                        disabled={!result || isProcessing}
                        label="Save Pastel Study to Google Photos"
                        format={exportFormat}
                        quality={exportQuality}
                        onFormatChange={setExportFormat}
                        onQualityChange={setExportQuality}
                        hideCompressionControls
                        previewSizeBytes={exportPreviewBytes}
                        isEstimatingSize={isEstimatingExportSize}
                        getExportPayload={buildOutputPngPayload}
                        onSuccess={(res) =>
                          ws.notify(`Saved ${res.fileName} to Google Photos (${res.albumTitle}).`)
                        }
                        onError={(msg) => ws.notify(msg, 'error')}
                      />
                    </>
                  );
                })(),
              },
              {
                id: 'transfer',
                label: 'Transfer & Tile PDF',
                content: (
                  <Suspense
                    fallback={
                      <div className="py-6 text-center text-xs font-mono text-paper-muted dark:text-carbon-muted">
                        Loading transfer &amp; tiling controls…
                      </div>
                    }
                  >
                    <StudioTransferTileTab
                      disabled={!result || isProcessing}
                      sourceWidth={result?.width ?? image.workingSize.width}
                      sourceHeight={result?.height ?? image.workingSize.height}
                      defaultWidthIn={params.drawingWidthIn}
                      defaultMirrored={mirrorTransferLayers}
                      defaultRenderMode="full-tone"
                      resolveSource={() => {
                        if (!result || result.width === 0 || result.height === 0) return null;
                        // Reuse already-composited ImageData buffer when in composite view (avoids GPU readback + 66 MB clone)
                        const cachedImg = outputImageDataRef.current;
                        if (
                          viewMode === 'composite' &&
                          cachedImg &&
                          cachedImg.width === result.width &&
                          cachedImg.height === result.height
                        ) {
                          return {
                            title: `${image.sourceFilenameStem}-${params.medium}`,
                            width: cachedImg.width,
                            height: cachedImg.height,
                            rgba: cachedImg.data,
                          };
                        }
                        const rgba = renderPastelViewRgba(result, 'composite', params.paperHex, {
                          toothStrength: params.toothStrength,
                          impastoRelief: params.impastoRelief,
                        });
                        return {
                          title: `${image.sourceFilenameStem}-${params.medium}`,
                          width: result.width,
                          height: result.height,
                          rgba,
                        };
                      }}
                      onNotify={ws.notify}
                      onOpenFullStudio={handleSendLayersToBlockTransfer}
                    />
                  </Suspense>
                ),
              },
              {
                id: 'recipe',
                label: 'Sticks & Recipe',
                content: (
                  <StudioRecipeNotesTab
                    studioId="pastel-chalk"
                    fileStem={getFilenameStem(image.sourceFilenameStem)}
                    snapshot={history.state}
                    notesText={notesText}
                    validate={validateSnapshot}
                    onImport={(imported) => {
                      history.update(() => imported, null);
                      setActiveRecipeId(null);
                    }}
                    onNotify={ws.notify}
                  />
                ),
              },
            ]}
            />
          )}
          {isCalibrationOpen && (
            <Suspense fallback={null}>
              <SwatchCalibrationDialog
                open={isCalibrationOpen}
                onOpenChange={setIsCalibrationOpen}
                profiles={calibrationProfiles}
                activeProfileId={activeCalibrationId}
                currentPaperHex={params.paperHex}
                onSelectProfile={(id, applyPaperHex) => {
                  setActiveCalibrationId(id);
                  if (id && applyPaperHex) {
                    const prof = calibrationProfiles.find((p) => p.id === id);
                    if (prof) updateParams({ paperHex: prof.paperHex });
                  }
                  ws.notify(
                    id
                      ? 'Activated scanned Neocolor II swatch calibration profile.'
                      : 'Reverted to factory Neocolor II hex values.'
                  );
                }}
                onSaveProfile={async (profile, activate, applyPaperHex) => {
                  await saveCalibrationProfile(profile);
                  setCalibrationProfiles((prev) =>
                    [profile, ...prev.filter((p) => p.id !== profile.id)].sort((a, b) =>
                      b.createdAt.localeCompare(a.createdAt)
                    )
                  );
                  if (activate) setActiveCalibrationId(profile.id);
                  if (applyPaperHex) updateParams({ paperHex: profile.paperHex });
                  ws.notify(
                    `Saved & activated calibration "${profile.name}" (${Object.keys(profile.entries).length} sticks).`
                  );
                }}
                onDeleteProfile={async (id) => {
                  await deleteCalibrationProfile(id);
                  setCalibrationProfiles((prev) => prev.filter((p) => p.id !== id));
                  if (activeCalibrationId === id) setActiveCalibrationId(null);
                  ws.notify('Deleted calibration profile.');
                }}
                onIngestScan={calibrateSwatchScanAsync}
                onRunSyntheticScan={runSyntheticCalibrationAsync}
                onNotify={ws.notify}
              />
            </Suspense>
          )}
          {ws.isImageEditorOpen && (
            <Suspense fallback={null}>
              <ImageEditorDialog
                open={ws.isImageEditorOpen}
                onOpenChange={ws.setIsImageEditorOpen}
                getRawSource={image.getRawSource}
                transforms={ws.imageTransforms}
                maxDimension={maxDimension}
                onApply={ws.handleApplyImageTransforms}
              />
            </Suspense>
          )}
        </>
      }
    />
  );
};
