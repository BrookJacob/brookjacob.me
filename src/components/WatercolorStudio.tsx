/**
 * WatercolorStudio Component
 *
 * Interactive transparent watercolor planning & physical wash simulator built on
 * shared StudioShell, useStudioWorkspace, StudioCanvasStage, StudioInspector,
 * StudioViewModeDropdown, and StudioExportDialog.
 *
 * Grounded directly in `docs/Watercolor Crash Course.md`:
 *   - Crash Course Starter 8 Split-Primary + Earths, Studio 14, and Neocolor II Liquid Palette
 *   - Kitchen Consistency (Tea -> Coffee -> Milk -> Cream -> Butter) & Paper Wetness states
 *   - 300gsm Cold Press / Hot Press / Rough (100% Cotton vs Cellulose) & Board Tilt
 *   - All 5 Underpainting Types (Value, Temperature, Toned Ground, Complementary, Shadows First)
 *   - Reserved Whites / Masking Fluid, Wax Resist, Texture Tricks, Drying Shift & 3-Value Thumbnail
 *   - Interactive Brushes (Wash, Water/Bloom, Staining-Aware Lift, Mask Pen, Blade Scrape, Eyedropper)
 *   - Mixing Chart & Glazing Grid dialog, Crash Course Field Reference, and Mixed-Media Handoff to Pastel Studio
 */
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import * as Accordion from '@radix-ui/react-accordion';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import {
  ALL_WATERCOLOR_PIGMENTS_BY_ID,
  describeStaining,
  describeTransparency,
  type WatercolorPaletteMode,
  type WatercolorPigmentDef,
} from '../lib/watercolorCatalog';
import {
  DEFAULT_WATERCOLOR_PARAMS,
  PAINT_CONSISTENCY_SPECS,
  PAPER_WETNESS_SPECS,
  UNDERPAINTING_OPTIONS,
  WATERCOLOR_PAPER_PRESETS,
  WATERCOLOR_STYLE_OPTIONS,
  WATERCOLOR_WASH_COLOR_SAMPLING_OPTIONS,
  WATERCOLOR_WASH_GEOMETRY_OPTIONS,
  buildWatercolorRecipeNotes,
  getActivePigmentsForParams,
  getAllPigmentsForParams,
  renderWatercolorViewRgba,
  type PaintConsistency,
  type PaperWetnessState,
  type WatercolorBrushProfile,
  type WatercolorPaperFiber,
  type WatercolorPaperFinish,
  type WatercolorParams,
  type WatercolorResult,
  type WatercolorStyleMode,
  type WatercolorUnderpaintingType,
  type WatercolorViewMode,
  type WatercolorWashColorSampling,
  type WatercolorWashGeometry,
} from '../lib/watercolorTypesAndComposite';
import {
  deleteWatercolorCalibrationProfile,
  listWatercolorCalibrationProfiles,
  saveWatercolorCalibrationProfile,
} from '../lib/watercolorCalibrationDb';
import type { WatercolorCalibrationProfile } from '../lib/watercolorCalibration';
import {
  applyWatercolorTouchSegment,
  buildWatercolorPatchFromCow,
  captureWatercolorAfterPatch,
  cloneWatercolorWorkingSurface,
  createWatercolorCowSnapshot,
  restoreWatercolorPatch,
  surfaceToWatercolorResultView,
  trimWatercolorHistoryStack,
  unionWatercolorDirtyRects,
  type WatercolorCowSnapshot,
  type WatercolorDirtyRect,
  type WatercolorTouchPoint,
  type WatercolorTouchUpHistoryEntry,
  type WatercolorTouchUpOp,
  type WatercolorTouchUpTool,
  type WatercolorWorkingSurface,
} from '../lib/watercolorTouchUp';
import {
  buildWatercolorTransferGuideRgba,
  renderWatercolorChartCardCanvas,
} from '../lib/watercolorExport';
import { useWatercolorWorker } from '../hooks/useWatercolorWorker';
import { putRgbaToCanvas } from '../lib/canvasUtils';
import {
  DEFAULT_IMAGE_TRANSFORMS,
  validateImageTransforms,
  type ImageTransforms,
} from '../lib/imageTransforms';
import { injectPngDpi } from '../lib/pngExport';
import {
  DEFAULT_EXPORT_QUALITY,
  EXPORT_IMAGE_FORMAT_OPTIONS,
  encodeCanvasToBlob,
  getExtensionForFormat,
  type ExportImageFormat,
} from '../lib/imageExport';
import {
  buildHandoffUrl,
  canvasToPngBytes,
  consumeStudioHandoff,
  saveStudioHandoff,
} from '../lib/studioHandoff';
import { getStudioUrl } from '../lib/urls';
import type { ImageCoord } from '../lib/viewport';
import {
  GooglePhotosExportButton,
  IconBladeScrape,
  IconBookGuide,
  IconBrush,
  IconClose,
  IconExport,
  IconEyedropper,
  IconLiftSponge,
  IconMaskPen,
  IconPaletteGrid,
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
  type StudioInspectorTab,
  type StudioRecipeItem,
  type StudioShortcutItem,
  type StudioToolItem,
  type StudioViewModeOption,
} from './studios/shared';
import { WatercolorMixChartDialog } from './watercolor/WatercolorMixChartDialog';
import { CrashCourseGuideDrawer } from './watercolor/CrashCourseGuideDrawer';
import { WatercolorMixingWell } from './watercolor/WatercolorMixingWell';
import { WatercolorSwatchCalibrationDialog } from './watercolor/WatercolorSwatchCalibrationDialog';

const ImageEditorDialog = lazy(() =>
  import('./studios/shared/ImageEditorDialog').then((m) => ({ default: m.ImageEditorDialog }))
);
const StudioTransferTileTab = lazy(() =>
  import('./studios/shared/StudioTransferTileTab').then((m) => ({ default: m.StudioTransferTileTab }))
);

const DRAFT_KEY = 'brookjacob-watercolor-studio-draft-v1';
const PHOTO_DRAFT_KEY = 'watercolor';
const COACH_KEY = 'brookjacob-watercolor-coach-dismissed-v1';

interface WatercolorSnapshot {
  params: WatercolorParams;
  maxDimension: number;
  isMirrored: boolean;
}

interface WatercolorDraft {
  params: WatercolorParams;
  maxDimension: number;
  isMirrored: boolean;
  studioMode: BoilerplateStudioMode;
  viewMode: WatercolorViewMode;
  compareMode: BoilerplateCompareMode;
  imageTransforms?: ImageTransforms;
}

const INITIAL_SNAPSHOT: WatercolorSnapshot = {
  params: DEFAULT_WATERCOLOR_PARAMS,
  maxDimension: STUDIO_WORKING_RES_DEFAULT,
  isMirrored: false,
};

const VIEW_MODE_OPTIONS: ReadonlyArray<StudioViewModeOption> = [
  { value: 'composite', label: 'Watercolor (Dry)', shortLabel: 'Dry Wash', description: 'Final dried painting with realistic drying shift' },
  { value: 'wet-preview', label: 'Wet-on-Paper', shortLabel: 'Wet', description: 'Deeper wet glaze values before evaporation' },
  { value: 'three-value', label: '3-Value Thumbnail', shortLabel: '3-Value', description: 'Light / Mid / Dark silhouette readability check' },
  { value: 'masking-whites', label: 'Reserved Whites & Mask', shortLabel: 'Mask Whites', description: 'Protected bare cotton paper highlights' },
  { value: 'underpainting', label: 'Underpainting Pass', shortLabel: 'Underpaint', description: 'Isolated Layer 1 underpainting before glazes' },
  { value: 'wash-shapes', label: 'Segmented Wash Shapes', shortLabel: 'Shapes', description: 'Organic superpixel wash silhouettes & pigment map' },
  { value: 'paper-wetness', label: 'Wetness & Backruns', shortLabel: 'Wetness', description: 'Moisture spread and bloom danger rings' },
  { value: 'granulation-stain', label: 'Granulation & Stain', shortLabel: 'Granulation', description: 'Valley mineral settling vs. fiber staining' },
  { value: 'glaze-count', label: 'Glaze Layer Heatmap', shortLabel: 'Glazes', description: 'Stacked transparent washes (flags 5+ mud risk)' },
  { value: 'pigment-map', label: 'Pigment Map', shortLabel: 'Pigments', description: 'Dominant tube/stick assignment per region' },
];

const COACH_STEPS: ReadonlyArray<CoachMarkStep> = [
  {
    title: 'Check the 3-Value Thumbnail & Whites first',
    body: 'Use the floating View dropdown to inspect 3-Value silhouettes and Reserved Whites before laying down glazes.',
  },
  {
    title: 'Pick an Underpainting & Water State',
    body: 'Test all 5 classical underpainting strategies and feel how Glossy, Satin, Damp (bloom zone), and Dry paper change edges.',
  },
  {
    title: 'Paint, Lift & Hand Off to Pastel Studio',
    body: 'Use Wash, Water, Staining-Aware Lift, and Masking Fluid brushes—or switch to Neocolor II Liquid mode and send your underpainting to Pastel Studio.',
  },
];

const SHORTCUTS: ReadonlyArray<StudioShortcutItem> = [
  { keys: 'V / Z', action: 'Pan / Zoom tool' },
  { keys: 'B', action: 'Transparent Wash brush' },
  { keys: 'W', action: 'Clear Water (soften / bloom) brush' },
  { keys: 'L', action: 'Thirsty Lifting brush (staining-aware)' },
  { keys: 'M', action: 'Masking Fluid pen' },
  { keys: 'I', action: 'Eyedropper (inspect pigment & stain)' },
  { keys: '⌘/Ctrl + Z / Y', action: 'Undo / Redo brush stroke or parameter' },
  { keys: '+ / − / 0', action: 'Zoom in / out / Fit to screen' },
];

const RECIPES: ReadonlyArray<StudioRecipeItem<WatercolorParams>> = [
  {
    id: 'cold-press-shadows',
    label: 'Luminous Cold-Press Wash',
    badge: 'Glaze',
    description: 'Starter 8 · 300gsm Cotton · Shadows-First underpainting · 15° tilt',
    whenToUse: 'Everyday sunlit landscapes, still lifes, and classic transparent glazing.',
    expectedResult: 'Clean overlapping wash shapes with coffee-ring rims and luminous whites.',
    payload: {
      ...DEFAULT_WATERCOLOR_PARAMS,
    },
  },
  {
    id: 'line-and-wash-sketch',
    label: 'Line & Wash Urban Sketch',
    badge: 'Ink + Wash',
    description: 'Waterproof fountain-pen contour & shadow lines with loose expressive color washes',
    whenToUse: 'Architecture, street scenes, boats, or travel sketchbook studies.',
    expectedResult: 'Crisp pen ink linework with lively, slightly offset watercolor splashes.',
    payload: {
      ...DEFAULT_WATERCOLOR_PARAMS,
      styleMode: 'line-and-wash',
      brushScale: 1.15,
      washOverlap: 0.55,
      inkLineStrength: 0.78,
      underpaintingType: 'toned-ground',
      underpaintingStrength: 0.28,
      glazePasses: 3,
      detailLevel: 0.62,
    },
  },
  {
    id: 'pear-in-sunlight',
    label: 'Pear in Sunlight (Study)',
    badge: 'Crash Course',
    description: 'Crash Course Sec. 11: Shadows-First violet glaze, cheek charge & subtle spatter',
    whenToUse: 'Practicing the classic 7-step still-life exercise from the Crash Course.',
    expectedResult: 'Reserved shoulder highlight, glowing yellow-green pear, and cool cast shadow.',
    payload: {
      ...DEFAULT_WATERCOLOR_PARAMS,
      styleMode: 'layered-glaze',
      paletteMode: 'starter-8',
      paperFinish: 'cold-press',
      paperFiber: 'cotton-100',
      underpaintingType: 'shadows-first',
      underpaintingStrength: 0.44,
      glazePasses: 3,
      chargingAmount: 0.58,
      reserveWhiteThreshold: 0.9,
      textures: { salt: 0, alcohol: 0, plasticWrap: 0, spatter: 0.25, deliberateBlooms: 0 },
    },
  },
  {
    id: 'atmospheric-wet',
    label: 'Atmospheric Wet-on-Wet',
    badge: 'Alla Prima',
    description: 'Loose Alla Prima · Glossy/Satin soft edges · Temperature warm/cool underpainting',
    whenToUse: 'Misty skies, sunsets, water reflections, and expressive loose moods.',
    expectedResult: 'Feathered wet-in-wet blooms, broad mop sweeps, and soft lost edges.',
    payload: {
      ...DEFAULT_WATERCOLOR_PARAMS,
      styleMode: 'loose-alla-prima',
      brushScale: 1.35,
      washOverlap: 0.68,
      detailLevel: 0.3,
      paperWetness: 'glossy',
      consistency: 'coffee',
      waterLoad: 0.85,
      edgeSoftness: 0.82,
      underpaintingType: 'temperature',
      underpaintingStrength: 0.46,
      chargingAmount: 0.72,
      dryBrushAmount: 0.08,
    },
  },
  {
    id: 'rough-granulation',
    label: 'Rough Granulating Study',
    badge: 'Rough',
    description: 'Studio 14 · 300gsm Rough · Ultramarine & Cerulean valley settling + dry brush',
    whenToUse: 'Stonework, coastal cliffs, stormy clouds, and bold texture.',
    expectedResult: 'Speckled mineral granulation in deep valleys plus sparkling split-bristle dry brush.',
    payload: {
      ...DEFAULT_WATERCOLOR_PARAMS,
      styleMode: 'layered-glaze',
      paletteMode: 'studio-14',
      paperFinish: 'rough',
      paperHex: '#F7F3E9',
      granulationBoost: 1.45,
      dryBrushAmount: 0.68,
      underpaintingType: 'toned-ground',
      underpaintingStrength: 0.34,
    },
  },
  {
    id: 'botanical-crisp',
    label: 'Botanical Crisp Glaze',
    badge: 'Botanical',
    description: 'Hot/Cold Press precision · Tight shape locking · Smooth luminous transitions',
    whenToUse: 'Flowers, fruit, portraits, and fine illustrative subjects.',
    expectedResult: 'Delicate controlled edges, fine detail retention, and crisp bare-paper highlights.',
    payload: {
      ...DEFAULT_WATERCOLOR_PARAMS,
      styleMode: 'botanical-crisp',
      detailLevel: 0.85,
      brushScale: 0.7,
      washOverlap: 0.16,
      paperFinish: 'hot-press',
      paperWetness: 'dry',
      edgeSoftness: 0.25,
      glazePasses: 4,
    },
  },
  {
    id: 'neocolor-liquid',
    label: 'Neocolor II Liquid Wash',
    badge: 'Mixed Media',
    description: 'Dissolved Caran d’Ache Neocolor II palette ready for dry pastel layering',
    whenToUse: 'Planning a Neocolor II wet underpainting before dry stick highlights in Pastel Studio.',
    expectedResult: 'Velvety semi-transparent washes matched directly to your Neocolor II box.',
    payload: {
      ...DEFAULT_WATERCOLOR_PARAMS,
      paletteMode: 'neocolor-ii-liquid',
      paperFinish: 'cold-press',
      underpaintingType: 'temperature',
      glazePasses: 3,
      granulationBoost: 0.8,
      dryingShift: 0.11,
    },
  },
  {
    id: 'monochrome-value',
    label: 'Monochrome Value Study',
    badge: 'Days 9–10',
    description: 'Crash Course Days 9–10: Ultramarine + Burnt Sienna 3-value monochrome',
    whenToUse: 'Testing value composition without color distractions.',
    expectedResult: 'Luminous blue-gray granulating value study with clear light/mid/dark hierarchy.',
    payload: {
      ...DEFAULT_WATERCOLOR_PARAMS,
      paletteMode: 'starter-8',
      disabledPigmentIds: [
        'hansa-yellow-light',
        'new-gamboge',
        'quinacridone-rose',
        'pyrrole-scarlet',
        'phthalo-blue-gs',
        'yellow-ochre',
      ],
      underpaintingType: 'value-monochrome',
      underpaintingStrength: 0.42,
      glazePasses: 3,
    },
  },
];

function validateDraft(raw: unknown): WatercolorDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<WatercolorDraft>;
  if (!r.params || typeof r.params !== 'object') return null;
  return {
    params: {
      ...DEFAULT_WATERCOLOR_PARAMS,
      ...r.params,
      textures: {
        ...DEFAULT_WATERCOLOR_PARAMS.textures,
        ...(r.params.textures ?? {}),
      },
    },
    maxDimension: clampWorkingResolution(r.maxDimension, STUDIO_WORKING_RES_DEFAULT),
    isMirrored: Boolean(r.isMirrored),
    studioMode: r.studioMode === 'simple' ? 'simple' : 'pro',
    viewMode:
      typeof r.viewMode === 'string' && VIEW_MODE_OPTIONS.some((v) => v.value === r.viewMode)
        ? (r.viewMode as WatercolorViewMode)
        : 'composite',
    compareMode:
      r.compareMode === 'source' || r.compareMode === 'split' ? r.compareMode : 'output',
    imageTransforms: validateImageTransforms(r.imageTransforms),
  };
}

export interface WatercolorStudioProps {
  initialImageSrc?: string;
}

export const WatercolorStudio: FC<WatercolorStudioProps> = ({ initialImageSrc }) => {
  const savedDraft = useMemo(() => loadDraft(DRAFT_KEY, validateDraft), []);

  const history = useSnapshotHistory<WatercolorSnapshot>(
    savedDraft
      ? {
          params: savedDraft.params,
          maxDimension: savedDraft.maxDimension,
          isMirrored: savedDraft.isMirrored,
        }
      : INITIAL_SNAPSHOT
  );

  const { params, maxDimension, isMirrored } = history.state;
  const [viewMode, setViewMode] = useState<WatercolorViewMode>(savedDraft?.viewMode ?? 'composite');
  const [maskPeelPreview, setMaskPeelPreview] = useState(true);
  const [isMixChartOpen, setIsMixChartOpen] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isCalibrationOpen, setIsCalibrationOpen] = useState(false);
  const [calibrationProfiles, setCalibrationProfiles] = useState<WatercolorCalibrationProfile[]>([]);
  const [activeCalibrationId, setActiveCalibrationId] = useState<string | null>(null);
  const [activeRecipeId, setActiveRecipeId] = useState<string | null>('cold-press-shadows');
  const [inspectorTab, setInspectorTab] = useState<string>('wash');

  // Export state
  const [exportFormat, setExportFormat] = useState<ExportImageFormat>('png');
  const [exportQuality, setExportQuality] = useState<number>(DEFAULT_EXPORT_QUALITY);

  // Interactive watercolor brush state
  const [brushPigmentId, setBrushPigmentId] = useState<string>('ultramarine');
  const [brushSecondaryId, setBrushSecondaryId] = useState<string | undefined>(undefined);
  const [brushSecondaryRatio, setBrushSecondaryRatio] = useState<number>(0);
  const [brushTertiaryId, setBrushTertiaryId] = useState<string | undefined>(undefined);
  const [brushTertiaryRatio, setBrushTertiaryRatio] = useState<number>(0);
  const [brushMixPreviewHex, setBrushMixPreviewHex] = useState<string | null>(null);
  const [brushConsistency, setBrushConsistency] = useState<PaintConsistency>('milk');
  const [brushProfile, setBrushProfile] = useState<WatercolorBrushProfile>('round-12');
  const [brushRadiusPx, setBrushRadiusPx] = useState<number>(18);
  const [brushStrength, setBrushStrength] = useState<number>(0.7);
  const [maskAddMode, setMaskAddMode] = useState<boolean>(true);
  const [pickedInfo, setPickedInfo] = useState<string | null>(null);

  // Working touch-up surface + sparse-tile undo/redo stacks
  const workingSurfaceRef = useRef<WatercolorWorkingSurface | null>(null);
  const [surfaceRevision, setSurfaceRevision] = useState(0);
  const [touchUndoStack, setTouchUndoStack] = useState<WatercolorTouchUpHistoryEntry[]>([]);
  const [touchRedoStack, setTouchRedoStack] = useState<WatercolorTouchUpHistoryEntry[]>([]);
  const activeStrokeRef = useRef<{
    op: WatercolorTouchUpOp;
    lastPoint: WatercolorTouchPoint;
    cow: WatercolorCowSnapshot;
    dirtyRect: WatercolorDirtyRect | null;
  } | null>(null);

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const allPalettePigments = useMemo(() => getAllPigmentsForParams(params), [params]);
  const activePigments = useMemo(() => getActivePigmentsForParams(params), [params]);

  // Load saved IndexedDB swatch calibration profiles on mount
  useEffect(() => {
    let active = true;
    void listWatercolorCalibrationProfiles().then((list) => {
      if (active) setCalibrationProfiles(list);
    });
    return () => {
      active = false;
    };
  }, []);

  // Keep brushPigmentId valid when switching palette modes
  useEffect(() => {
    if (!activePigments.some((p) => p.id === brushPigmentId) && activePigments.length > 0) {
      setBrushPigmentId(activePigments[0].id);
      setBrushSecondaryId(undefined);
      setBrushSecondaryRatio(0);
    }
  }, [activePigments, brushPigmentId]);

  const handleTouchUndo = useCallback(() => {
    const surface = workingSurfaceRef.current;
    if (!surface || touchUndoStack.length === 0) return false;
    const entry = touchUndoStack[touchUndoStack.length - 1];
    restoreWatercolorPatch(surface, entry.before, params.paperHex, params.dryingShift);
    setTouchUndoStack((prev) => prev.slice(0, -1));
    setTouchRedoStack((prev) => [...prev, entry]);
    setSurfaceRevision((r) => r + 1);
    return true;
  }, [touchUndoStack, params.paperHex, params.dryingShift]);

  const handleTouchRedo = useCallback(() => {
    const surface = workingSurfaceRef.current;
    if (!surface || touchRedoStack.length === 0) return false;
    const entry = touchRedoStack[touchRedoStack.length - 1];
    restoreWatercolorPatch(surface, entry.after, params.paperHex, params.dryingShift);
    setTouchRedoStack((prev) => prev.slice(0, -1));
    setTouchUndoStack((prev) => [...prev, entry]);
    setSurfaceRevision((r) => r + 1);
    return true;
  }, [touchRedoStack, params.paperHex, params.dryingShift]);

  const handleUnifiedUndo = useCallback(() => {
    if (!handleTouchUndo()) history.undo();
  }, [handleTouchUndo, history]);

  const handleUnifiedRedo = useCallback(() => {
    if (!handleTouchRedo()) history.redo();
  }, [handleTouchRedo, history]);

  const ws = useStudioWorkspace({
    initialStudioMode: savedDraft?.studioMode ?? 'pro',
    onUndo: handleUnifiedUndo,
    onRedo: handleUnifiedRedo,
    onExtraKey: (key) => {
      if (key === 'b') ws.setActiveRailTool('wash');
      else if (key === 'w') ws.setActiveRailTool('water');
      else if (key === 'l') ws.setActiveRailTool('lift');
      else if (key === 'm') ws.setActiveRailTool('mask');
      else if (key === 'i') ws.setActiveRailTool('eyedropper');
    },
  });

  // Restore saved compareMode & imageTransforms once on mount
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    if (savedDraft?.compareMode) ws.setCompareMode(savedDraft.compareMode);
    if (savedDraft?.imageTransforms) ws.setImageTransforms(savedDraft.imageTransforms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [pendingHandoffChecked, setPendingHandoffChecked] = useState(false);

  const imgSource = useStudioImageSource({
    initialImageSrc,
    draftStorageKey: PHOTO_DRAFT_KEY,
    deferInitialLoad: !pendingHandoffChecked,
    sourceCanvasRef,
    maxDimension,
    transforms: ws.imageTransforms,
    onSourceReplaced: () => {
      setTouchUndoStack([]);
      setTouchRedoStack([]);
      workingSurfaceRef.current = null;
      ws.viewportApiRef.current?.resetZoom();
    },
  });

  // Consume optional incoming handoff (?handoff=1)
  useEffect(() => {
    let active = true;
    const checkHandoff = async () => {
      try {
        const hasParam =
          typeof window !== 'undefined' &&
          new URLSearchParams(window.location.search).get('handoff') === '1';
        if (hasParam) {
          const payload = await consumeStudioHandoff('watercolor');
          if (active && payload && payload.kind === 'image') {
            const file = new File([payload.bytes.slice()], `${payload.name || 'handoff'}.png`, {
              type: 'image/png',
            });
            imgSource.handleFile(file);
            ws.notify(`Loaded image handed off from ${payload.sourceStudio}.`, 'info');
          }
        }
      } catch {
        // ignore handoff error
      } finally {
        if (active) setPendingHandoffChecked(true);
      }
    };
    void checkHandoff();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draft auto-save
  const draftValue = useMemo<WatercolorDraft>(
    () => ({
      params,
      maxDimension,
      isMirrored,
      studioMode: ws.studioMode,
      viewMode,
      compareMode: ws.compareMode,
      imageTransforms: ws.imageTransforms,
    }),
    [params, maxDimension, isMirrored, ws.studioMode, viewMode, ws.compareMode, ws.imageTransforms]
  );
  useDraftAutoSave(DRAFT_KEY, draftValue);

  const previewRestore = useStudioPreviewRestore({
    studioKey: PHOTO_DRAFT_KEY,
    disableRestore: Boolean(initialImageSrc),
    forceWake: viewMode !== 'composite' || ws.compareMode !== 'output' || ws.isExportOpen,
  });

  const effectiveImageVersion = previewRestore.shouldDeferCompute ? 0 : imgSource.imageVersion;
  const worker = useWatercolorWorker(sourceCanvasRef, effectiveImageVersion, params);

  const wakeKey = useMemo(
    () => `${JSON.stringify(params)}|${maxDimension}|${JSON.stringify(ws.imageTransforms)}`,
    [params, maxDimension, ws.imageTransforms]
  );
  useLazyWakeOnChange(
    previewRestore.shouldDeferCompute,
    pendingHandoffChecked,
    wakeKey,
    previewRestore.wake
  );

  // Sync working surface & replay existing touch-ups whenever base worker result changes
  const lastBaseResultRef = useRef<WatercolorResult | null>(null);
  useEffect(() => {
    const base = worker.result;
    if (!base) return;
    if (lastBaseResultRef.current === base) return;

    const prevSurf = workingSurfaceRef.current;
    const resized = Boolean(prevSurf && (prevSurf.width !== base.width || prevSurf.height !== base.height));
    const ops = resized ? [] : touchUndoStack.map((e) => e.op);
    if (ops.length === 0) {
      lastBaseResultRef.current = base;
      workingSurfaceRef.current = cloneWatercolorWorkingSurface(base);
      if (resized && touchUndoStack.length > 0) {
        setTouchUndoStack([]);
        setTouchRedoStack([]);
      }
      setSurfaceRevision((r) => r + 1);
      return;
    }

    let cancelled = false;
    void worker.replayTouchUpOpsAsync(base, ops, params).then((replayed) => {
      if (cancelled) return;
      lastBaseResultRef.current = base;
      workingSurfaceRef.current = replayed.surface;
      setTouchUndoStack(replayed.history);
      setTouchRedoStack([]);
      setSurfaceRevision((r) => r + 1);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worker.result]);

  const effectiveResult = useMemo<WatercolorResult | null>(() => {
    if (!worker.result) return null;
    const surf = workingSurfaceRef.current;
    if (
      !surf ||
      lastBaseResultRef.current !== worker.result ||
      surf.width !== worker.result.width ||
      surf.height !== worker.result.height
    ) {
      return worker.result;
    }
    return surfaceToWatercolorResultView(worker.result, surf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worker.result, surfaceRevision]);

  // Paint active viewMode onto output canvas
  const [paintToken, setPaintToken] = useState(0);
  useEffect(() => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !effectiveResult) return;
    const rgba = renderWatercolorViewRgba(
      effectiveResult,
      viewMode,
      params.paperHex,
      params.dryingShift,
      maskPeelPreview
    );
    if (rgba.length !== effectiveResult.width * effectiveResult.height * 4) return;
    putRgbaToCanvas(canvas, rgba, effectiveResult.width, effectiveResult.height);
    if (viewMode === 'composite' && maskPeelPreview) {
      setPaintToken((t) => t + 1);
    }
  }, [effectiveResult, viewMode, params.paperHex, params.dryingShift, maskPeelPreview]);

  const previewCache = useStudioPreviewCache({
    studioKey: PHOTO_DRAFT_KEY,
    outputCanvasRef,
    hasLiveOutput: Boolean(effectiveResult),
    isProcessing: worker.isProcessing,
    renderToken: paintToken,
    disableRestore: Boolean(initialImageSrc),
    skipEncoding: viewMode !== 'composite' || !maskPeelPreview,
    restore: previewRestore,
  });

  const updateParams = useCallback(
    (patch: Partial<WatercolorParams>, coalesceKey: string | null = null) => {
      setActiveRecipeId(null);
      history.update(
        (prev) => ({ ...prev, params: { ...prev.params, ...patch } }),
        coalesceKey
      );
    },
    [history]
  );

  const applyRecipe = useCallback(
    (recipe: StudioRecipeItem<WatercolorParams>) => {
      if (recipe.id === 'pear-in-sunlight') {
        imgSource.handlePresetChange('pear');
      }
      history.update((prev) => ({ ...prev, params: recipe.payload }), null);
      setActiveRecipeId(recipe.id);
      setViewMode('composite');
      ws.notify(`Applied recipe: ${recipe.label}.`);
    },
    [history, imgSource, ws]
  );

  const updateTextures = useCallback(
    (patch: Partial<WatercolorParams['textures']>, coalesceKey: string | null = null) => {
      history.update(
        (prev) => ({
          ...prev,
          params: { ...prev.params, textures: { ...prev.params.textures, ...patch } },
        }),
        coalesceKey
      );
    },
    [history]
  );

  const isTouchTool =
    ws.activeRailTool === 'wash' ||
    ws.activeRailTool === 'water' ||
    ws.activeRailTool === 'lift' ||
    ws.activeRailTool === 'mask' ||
    ws.activeRailTool === 'scrape' ||
    ws.activeRailTool === 'eyedropper';

  // Interactive pointer handlers
  const handleToolPointerDown = useCallback(
    (coord: ImageCoord, _e: ReactPointerEvent<HTMLDivElement>) => {
      if (!effectiveResult) return;
      const x = Math.max(0, Math.min(effectiveResult.width - 1, Math.round(coord.x)));
      const y = Math.max(0, Math.min(effectiveResult.height - 1, Math.round(coord.y)));

      if (ws.activeRailTool === 'eyedropper') {
        const idx = y * effectiveResult.width + x;
        const pIdx = effectiveResult.pigmentMap[idx];
        const pig = pIdx !== 255 ? effectiveResult.pigments.find((p) => p.index === pIdx) : null;
        const stainPct = Math.round(effectiveResult.stainMap[idx] * 100);
        const granPct = Math.round(effectiveResult.granulationMap[idx] * 100);
        const glazes = effectiveResult.glazeCountMap[idx];
        if (pig) {
          setBrushPigmentId(pig.id);
          setBrushSecondaryId(undefined);
          setBrushSecondaryRatio(0);
          const msg = `${pig.name} (${pig.pigmentCode}) · ${glazes} glazes · Stain ${stainPct}% · Granulation ${granPct}%`;
          setPickedInfo(msg);
          ws.notify(`Picked ${pig.name} (${pig.pigmentCode})`, 'info');
        } else {
          const msg = `Reserved bare paper (${params.paperHex}) · Mask ${Math.round(effectiveResult.maskingMap[idx] * 100)}%`;
          setPickedInfo(msg);
        }
        return;
      }

      const surface = workingSurfaceRef.current;
      if (!surface) return;
      const tool = ws.activeRailTool as WatercolorTouchUpTool;
      const pt: WatercolorTouchPoint = { x, y };
      const op: WatercolorTouchUpOp = {
        id: `wc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        tool,
        pigmentId: brushPigmentId,
        secondaryPigmentId: brushSecondaryId,
        secondaryRatio: brushSecondaryRatio,
        tertiaryPigmentId: brushTertiaryId,
        tertiaryRatio: brushTertiaryRatio,
        consistency: brushConsistency,
        brushProfile,
        brushRadiusPx,
        strength: brushStrength,
        maskAdd: maskAddMode,
        points: [pt],
      };

      const cow = createWatercolorCowSnapshot(surface.width, surface.height);
      const dirty = applyWatercolorTouchSegment(surface, pt, pt, op, params, cow);
      activeStrokeRef.current = { op, lastPoint: pt, cow, dirtyRect: dirty };
      setSurfaceRevision((r) => r + 1);
    },
    [
      effectiveResult,
      ws,
      params,
      brushPigmentId,
      brushSecondaryId,
      brushSecondaryRatio,
      brushTertiaryId,
      brushTertiaryRatio,
      brushConsistency,
      brushProfile,
      brushRadiusPx,
      brushStrength,
      maskAddMode,
    ]
  );

  const handleToolPointerMove = useCallback(
    (coord: ImageCoord) => {
      const stroke = activeStrokeRef.current;
      const surface = workingSurfaceRef.current;
      if (!stroke || !surface) return;
      const pt: WatercolorTouchPoint = {
        x: Math.max(0, Math.min(surface.width - 1, Math.round(coord.x))),
        y: Math.max(0, Math.min(surface.height - 1, Math.round(coord.y))),
      };
      if (Math.hypot(pt.x - stroke.lastPoint.x, pt.y - stroke.lastPoint.y) < 1.5) return;
      stroke.op.points.push(pt);
      const dirty = applyWatercolorTouchSegment(surface, stroke.lastPoint, pt, stroke.op, params, stroke.cow);
      stroke.lastPoint = pt;
      stroke.dirtyRect = unionWatercolorDirtyRects(stroke.dirtyRect, dirty);
      setSurfaceRevision((r) => r + 1);
    },
    [params]
  );

  const finishManualStroke = useCallback(() => {
    const stroke = activeStrokeRef.current;
    const surface = workingSurfaceRef.current;
    activeStrokeRef.current = null;
    if (!stroke || !surface || !stroke.dirtyRect) return;
    const before = buildWatercolorPatchFromCow(stroke.cow, stroke.dirtyRect);
    const after = captureWatercolorAfterPatch(surface, before);
    const entry: WatercolorTouchUpHistoryEntry = {
      op: stroke.op,
      before,
      after,
      byteLength: before.byteLength + after.byteLength,
    };
    setTouchUndoStack((prev) => trimWatercolorHistoryStack([...prev, entry]));
    setTouchRedoStack([]);
  }, []);

  const extraRailTools = useMemo<StudioToolItem[]>(
    () => [
      { id: 'wash', label: 'Transparent Wash Brush', hotkey: 'B', icon: <IconBrush /> },
      { id: 'water', label: 'Clear Water (Soften / Bloom)', hotkey: 'W', icon: <IconWaterDrop /> },
      { id: 'lift', label: 'Thirsty Lifting Brush', hotkey: 'L', icon: <IconLiftSponge /> },
      { id: 'mask', label: 'Masking Fluid Pen', hotkey: 'M', icon: <IconMaskPen /> },
      { id: 'scrape', label: 'Blade Scrape Highlight', hotkey: 'K', icon: <IconBladeScrape /> },
      { id: 'eyedropper', label: 'Inspect Pigment & Stain', hotkey: 'I', icon: <IconEyedropper /> },
    ],
    []
  );

  // Build 1:1 Transfer Guide RGBA lazily for StudioTransferTileTab
  const resolveTransferSource = useCallback(() => {
    if (!effectiveResult) return null;
    const rgba = buildWatercolorTransferGuideRgba(effectiveResult);
    return {
      title: `${imgSource.sourceFilenameStem}-watercolor-transfer`,
      width: effectiveResult.width,
      height: effectiveResult.height,
      rgba,
    };
  }, [effectiveResult, imgSource.sourceFilenameStem]);

  // Export final artwork
  const handleDownloadImage = async () => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !effectiveResult) return;
    try {
      let blob = await encodeCanvasToBlob(canvas, {
        format: exportFormat,
        quality: exportQuality,
        jpegBackgroundHex: params.paperHex,
      });
      if (exportFormat === 'png') {
        const dpiBytes = injectPngDpi(new Uint8Array(await blob.arrayBuffer()), 300);
        blob = bytesToBlob(dpiBytes, 'image/png');
      }
      const ext = getExtensionForFormat(exportFormat);
      downloadBlob(blob, `${imgSource.sourceFilenameStem}-watercolor-${viewMode}.${ext}`);
      ws.notify(`Exported 300 DPI ${exportFormat.toUpperCase()} watercolor image.`);
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  };

  const handleDownloadChartCard = async (mode: 'mixing' | 'glazing') => {
    try {
      const card = renderWatercolorChartCardCanvas(
        activePigments,
        mode,
        params.paperHex,
        params.consistency
      );
      const raw = await new Promise<Blob | null>((res) => card.toBlob(res, 'image/png'));
      if (!raw) throw new Error('Chart render failed.');
      const dpiBytes = injectPngDpi(new Uint8Array(await raw.arrayBuffer()), 300);
      downloadBlob(bytesToBlob(dpiBytes, 'image/png'), `${imgSource.sourceFilenameStem}-${mode}-chart.png`);
      ws.notify(`Downloaded 300 DPI ${mode === 'mixing' ? 'Mixing Chart' : 'Glazing Grid'}.`);
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'Chart export failed.', 'error');
    }
  };

  // Mixed-Media Handoff -> Pastel & Chalk Studio (Watercolor Underpainting -> Dry Pastel Highlights!)
  const handleHandoffToPastel = async () => {
    const canvas = outputCanvasRef.current;
    if (!canvas || !effectiveResult) return;
    try {
      const bytes = await canvasToPngBytes(canvas);
      await saveStudioHandoff({
        sourceStudio: 'watercolor',
        targetStudio: 'pastel-chalk',
        kind: 'image',
        name: `${imgSource.sourceFilenameStem}-wc-underpainting`,
        bytes,
        width: effectiveResult.width,
        height: effectiveResult.height,
        physicalWidthIn: params.paintingWidthIn,
      });
      window.location.href = buildHandoffUrl(getStudioUrl('pastel-chalk'));
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'Handoff failed.', 'error');
    }
  };

  // Handoff 1:1 Light-Pencil & Masking Outline -> Block Transfer Studio
  const handleHandoffToTransfer = async () => {
    if (!effectiveResult) return;
    try {
      const c = document.createElement('canvas');
      const rgba = buildWatercolorTransferGuideRgba(effectiveResult);
      putRgbaToCanvas(c, rgba, effectiveResult.width, effectiveResult.height);
      const bytes = await canvasToPngBytes(c);
      await saveStudioHandoff({
        sourceStudio: 'watercolor',
        targetStudio: 'block-transfer',
        kind: 'image',
        name: `${imgSource.sourceFilenameStem}-watercolor-outline`,
        bytes,
        width: effectiveResult.width,
        height: effectiveResult.height,
        physicalWidthIn: params.paintingWidthIn,
      });
      window.location.href = buildHandoffUrl(getStudioUrl('block-transfer'));
    } catch (err) {
      ws.notify(err instanceof Error ? err.message : 'Transfer handoff failed.', 'error');
    }
  };

  const handleLoadPearStudy = useCallback(() => {
    const pearRecipe = RECIPES.find((r) => r.id === 'pear-in-sunlight');
    if (pearRecipe) applyRecipe(pearRecipe);
  }, [applyRecipe]);

  const handleResetAll = () => {
    history.replace(INITIAL_SNAPSHOT);
    setViewMode('composite');
    setTouchUndoStack([]);
    setTouchRedoStack([]);
    clearDraft(DRAFT_KEY);
    previewRestore.clearPreview();
    ws.notify('Reset Watercolor Studio to defaults.');
  };

  const preflightMetrics = useMemo<PreflightMetric[]>(() => {
    if (!effectiveResult) return [];
    const pf = effectiveResult.preflight;
    return [
      { label: 'Reserved Whites', value: `${pf.reservedWhitePct.toFixed(1)}%` },
      { label: 'Avg Glazes', value: `${pf.meanGlazeLayers.toFixed(1)} passes` },
      { label: 'Value Spread', value: `${pf.valueSpreadScore}/100` },
      { label: 'Granulation', value: `${pf.granulationAreaPct.toFixed(0)}%` },
    ];
  }, [effectiveResult]);

  const preflightWarnings = useMemo<PreflightWarning[]>(() => {
    if (!effectiveResult) return [];
    return effectiveResult.preflight.warnings.map((message, i) => ({
      id: `wc-warn-${i}`,
      severity: 'warn',
      message,
    }));
  }, [effectiveResult]);

  const recipeNotesText = useMemo(
    () => buildWatercolorRecipeNotes(params, effectiveResult, imgSource.sourceFilenameStem),
    [params, effectiveResult, imgSource.sourceFilenameStem]
  );

  const activeBrushPigment =
    allPalettePigments.find((p) => p.id === brushPigmentId) ??
    ALL_WATERCOLOR_PIGMENTS_BY_ID.get(brushPigmentId);
  const secondaryBrushPigment = brushSecondaryId
    ? allPalettePigments.find((p) => p.id === brushSecondaryId) ??
      ALL_WATERCOLOR_PIGMENTS_BY_ID.get(brushSecondaryId)
    : undefined;
  const tertiaryBrushPigment = brushTertiaryId
    ? allPalettePigments.find((p) => p.id === brushTertiaryId) ??
      ALL_WATERCOLOR_PIGMENTS_BY_ID.get(brushTertiaryId)
    : undefined;

  const brushCursor = useMemo(() => {
    if (
      ws.activeRailTool !== 'wash' &&
      ws.activeRailTool !== 'water' &&
      ws.activeRailTool !== 'lift' &&
      ws.activeRailTool !== 'mask' &&
      ws.activeRailTool !== 'scrape'
    ) {
      return undefined;
    }
    const effRadius =
      ws.activeRailTool === 'wash' && brushProfile === 'rigger'
        ? Math.max(2, brushRadiusPx * 0.32)
        : ws.activeRailTool === 'wash' && brushProfile === 'flat-mop'
          ? brushRadiusPx * 1.35
          : brushRadiusPx;
    const colorHex =
      ws.activeRailTool === 'wash'
        ? brushMixPreviewHex ?? activeBrushPigment?.masstoneHex ?? '#1A349B'
        : ws.activeRailTool === 'water'
          ? '#38bdf8'
          : ws.activeRailTool === 'lift'
            ? '#a1a1aa'
            : ws.activeRailTool === 'mask'
              ? '#eab308'
              : '#ffffff';
    return {
      diameterPx: Math.round(effRadius * 2),
      colorHex,
      visible: true,
    };
  }, [ws.activeRailTool, brushProfile, brushRadiusPx, brushMixPreviewHex, activeBrushPigment?.masstoneHex]);

  const handleSelectCalibrationProfile = useCallback(
    (id: string | null, applyPaperHex = true) => {
      setActiveCalibrationId(id);
      if (!id) {
        updateParams({ calibratedPalette: undefined });
        ws.notify('Switched back to default catalog pigment values.');
        return;
      }
      const found = calibrationProfiles.find((p) => p.id === id);
      if (!found) return;
      updateParams({
        calibratedPalette: found.entries,
        ...(applyPaperHex ? { paperHex: found.paperHex } : {}),
      });
      ws.notify(`Activated calibration profile: ${found.name}.`);
    },
    [calibrationProfiles, updateParams, ws]
  );

  const handleSaveCalibrationProfile = useCallback(
    async (profile: WatercolorCalibrationProfile, activate: boolean, applyPaperHex: boolean) => {
      await saveWatercolorCalibrationProfile(profile);
      const nextList = await listWatercolorCalibrationProfiles();
      setCalibrationProfiles(nextList);
      if (activate) {
        setActiveCalibrationId(profile.id);
        updateParams({
          calibratedPalette: profile.entries,
          ...(applyPaperHex ? { paperHex: profile.paperHex } : {}),
        });
        ws.notify(`Saved & activated calibration profile: ${profile.name}.`);
      }
    },
    [updateParams, ws]
  );

  const handleDeleteCalibrationProfile = useCallback(
    async (id: string) => {
      await deleteWatercolorCalibrationProfile(id);
      const nextList = await listWatercolorCalibrationProfiles();
      setCalibrationProfiles(nextList);
      if (activeCalibrationId === id) {
        setActiveCalibrationId(null);
        updateParams({ calibratedPalette: undefined });
      }
      ws.notify('Deleted calibration profile.');
    },
    [activeCalibrationId, updateParams, ws]
  );

  const isDefaultState =
    JSON.stringify(params) === JSON.stringify(DEFAULT_WATERCOLOR_PARAMS) &&
    touchUndoStack.length === 0 &&
    !isMirrored;

  return (
    <StudioShell
      studioTitle="Watercolor Studio"
      isFullscreen={ws.isFullscreen}
      returnFocusRef={ws.fullscreenButtonRef}
      onElementChange={ws.setShellEl}
      notices={ws.notices}
      onDismissNotice={ws.dismissNotice}
      liveAnnouncement={ws.liveAnnouncement}
      onImageFile={(file) => imgSource.handleFile(file)}
      shortcuts={SHORTCUTS}
      isShortcutsOpen={ws.isShortcutsOpen}
      onShortcutsOpenChange={ws.setIsShortcutsOpen}
      header={
        <StudioHeader
          title="Watercolor Studio"
          shortTitle="Watercolor"
          isProcessing={worker.isProcessing}
          processingLabel="Glazing…"
          studioMode={ws.studioMode}
          onStudioModeChange={ws.setStudioMode}
          canUndo={touchUndoStack.length > 0 || history.canUndo}
          canRedo={touchRedoStack.length > 0 || history.canRedo}
          isDefaultState={isDefaultState}
          isFullscreen={ws.isFullscreen}
          isExportOpen={ws.isExportOpen}
          fullscreenButtonRef={ws.fullscreenButtonRef}
          onUndo={handleUnifiedUndo}
          onRedo={handleUnifiedRedo}
          onReset={handleResetAll}
          onOpenShortcuts={() => ws.setIsShortcutsOpen(true)}
          onFullscreenChange={ws.setIsFullscreen}
          onOpenExport={() => ws.setIsExportOpen(true)}
          recipesSlot={
            ws.studioMode === 'pro' ? (
              <StudioRecipeDropdown
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={applyRecipe}
                title="Watercolor Recipes"
                subtitle="Applies curated watercolor style, paper, underpainting, and palette settings."
              />
            ) : undefined
          }
          extraActions={
            <>
              <button
                type="button"
                onClick={() => setIsMixChartOpen(true)}
                title="Open Pigment Mixing Chart & Glazing Grid"
                className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 cursor-pointer shrink-0"
              >
                <IconPaletteGrid className="w-3.5 h-3.5" />
                <span className="hidden @4xl/studio:inline">Mix Grid</span>
              </button>
              <button
                type="button"
                onClick={() => setIsGuideOpen(true)}
                title="Open Watercolor Crash Course Field Reference"
                className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 cursor-pointer shrink-0"
              >
                <IconBookGuide className="w-3.5 h-3.5" />
                <span className="hidden @4xl/studio:inline">Crash Course</span>
              </button>
            </>
          }
          mobileExtraActions={
            <>
              <button
                type="button"
                onClick={() => setIsMixChartOpen(true)}
                className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 cursor-pointer"
              >
                <IconPaletteGrid className="w-3.5 h-3.5 shrink-0" />
                <span>Mix Grid</span>
              </button>
              <button
                type="button"
                onClick={() => setIsGuideOpen(true)}
                className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 cursor-pointer"
              >
                <IconBookGuide className="w-3.5 h-3.5 shrink-0" />
                <span>Crash Course</span>
              </button>
            </>
          }
        />
      }
      toolRail={{
        activeTool: ws.activeRailTool,
        onSelectTool: ws.setActiveRailTool,
        extraTools: extraRailTools,
      }}
      stage={
        <StudioCanvasStage
          ariaLabel="Watercolor canvas stage"
          isCompact={ws.isCompact}
          compareMode={ws.compareMode}
          isMirrored={isMirrored}
          isPixelatedZoom={ws.isPixelatedZoom}
          zoom={ws.viewportZoom}
          activeRailTool={ws.activeRailTool}
          imageWidth={imgSource.workingSize.width}
          imageHeight={imgSource.workingSize.height}
          hasOutput={Boolean(effectiveResult)}
          cachedPreview={previewCache.cachedPreview}
          isLazySuspended={previewRestore.isLazySuspended}
          onWakeLazyPreview={previewRestore.wake}
          progressivePreview={viewMode === 'composite' ? worker.progress : null}
          loadingLabel="Laying transparent washes…"
          outputAriaLabel={`Watercolor preview — ${viewMode}`}
          splitRightLabel={VIEW_MODE_OPTIONS.find((v) => v.value === viewMode)?.shortLabel ?? 'Watercolor'}
          splitPercent={ws.splitPercent}
          sourceCanvasRef={sourceCanvasRef}
          outputCanvasRef={outputCanvasRef}
          innerStageRef={ws.innerStageRef}
          viewportApiRef={ws.viewportApiRef}
          onCompareModeChange={ws.setCompareMode}
          onMirroredChange={(m) => history.update((prev) => ({ ...prev, isMirrored: m }), null)}
          onPixelatedZoomChange={ws.setIsPixelatedZoom}
          onZoomChange={ws.setViewportZoom}
          onSplitChange={ws.setSplitPercent}
          isToolInteractive={isTouchTool}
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
              ariaLabel="Watercolor view mode"
              value={viewMode}
              options={VIEW_MODE_OPTIONS}
              onChange={(next) => setViewMode(next as WatercolorViewMode)}
              trailingSlot={
                viewMode === 'composite' && params.maskingFluidEnabled ? (
                  <button
                    type="button"
                    onClick={() => setMaskPeelPreview((p) => !p)}
                    title="Toggle masking fluid frisket overlay vs. peeled white paper"
                    className={`min-h-[26px] px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border transition-colors cursor-pointer shrink-0 ${
                      !maskPeelPreview
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-800 dark:text-amber-200'
                        : 'border-transparent text-paper-muted hover:text-paper-text hover:bg-paper-border/25'
                    }`}
                  >
                    {maskPeelPreview ? 'Mask: Peeled' : 'Mask: On'}
                  </button>
                ) : undefined
              }
            />
          }
          statusSlot={
            <>
              {(isTouchTool || touchUndoStack.length > 0) && (
                <StudioToolOptionsBar
                  isCompact={ws.isCompact}
                  ariaLabel="Watercolor brush options"
                  position="overlay"
                  hasOptions={ws.activeRailTool !== 'eyedropper' || touchUndoStack.length > 0}
                  compactSummary={
                    <>
                      {ws.activeRailTool === 'wash' && (
                        <span
                          className="w-3 h-3 rounded-full border border-black/25 shrink-0"
                          style={{
                            backgroundColor:
                              brushMixPreviewHex ?? activeBrushPigment?.masstoneHex ?? '#1A349B',
                          }}
                        />
                      )}
                      <span className="truncate font-semibold">
                        {ws.activeRailTool === 'wash'
                          ? `${activeBrushPigment?.pigmentCode ?? 'Wash'} · ${brushRadiusPx * 2}px`
                          : ws.activeRailTool === 'water'
                            ? `Water · ${brushRadiusPx * 2}px`
                            : ws.activeRailTool === 'lift'
                              ? `Lift · ${brushRadiusPx * 2}px`
                              : ws.activeRailTool === 'mask'
                                ? `${maskAddMode ? 'Mask' : 'Unmask'} · ${brushRadiusPx * 2}px`
                                : ws.activeRailTool === 'scrape'
                                  ? `Scrape · ${brushRadiusPx * 2}px`
                                  : ws.activeRailTool === 'eyedropper'
                                    ? pickedInfo ?? 'Tap canvas to inspect'
                                    : `${touchUndoStack.length} brush ${touchUndoStack.length === 1 ? 'edit' : 'edits'}`}
                      </span>
                    </>
                  }
                  compactTrailing={
                    isTouchTool ? (
                      <button
                        type="button"
                        onClick={() => ws.setActiveRailTool('pan')}
                        aria-label="Exit brush tool and return to Pan (V)"
                        title="Done (V)"
                        className="min-w-[28px] min-h-[28px] rounded-lg flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 cursor-pointer"
                      >
                        <IconClose className="w-3.5 h-3.5" />
                      </button>
                    ) : undefined
                  }
                >
                  {ws.activeRailTool === 'wash' && (
                    <>
                      <span className="font-mono text-[10px] uppercase text-paper-muted">Wash</span>
                      <select
                        aria-label="Wash brush pigment"
                        value={brushPigmentId}
                        onChange={(e) => {
                          setBrushPigmentId(e.target.value);
                          setBrushSecondaryId(undefined);
                          setBrushSecondaryRatio(0);
                          setBrushTertiaryId(undefined);
                          setBrushTertiaryRatio(0);
                          setBrushMixPreviewHex(null);
                        }}
                        className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-semibold"
                      >
                        {activePigments.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.pigmentCode} {p.name}
                          </option>
                        ))}
                      </select>
                      {secondaryBrushPigment && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300">
                          + {Math.round(brushSecondaryRatio * 100)}% {secondaryBrushPigment.pigmentCode}
                          {tertiaryBrushPigment && brushTertiaryRatio > 0.02
                            ? ` + ${Math.round(brushTertiaryRatio * 100)}% ${tertiaryBrushPigment.pigmentCode}`
                            : ''}
                        </span>
                      )}
                      <select
                        aria-label="Wash brush consistency"
                        value={brushConsistency}
                        onChange={(e) => setBrushConsistency(e.target.value as PaintConsistency)}
                        className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px]"
                      >
                        {PAINT_CONSISTENCY_SPECS.map((c) => (
                          <option key={c.id} value={c.id}>{c.label}</option>
                        ))}
                      </select>
                      <select
                        aria-label="Brush shape"
                        value={brushProfile}
                        onChange={(e) => setBrushProfile(e.target.value as WatercolorBrushProfile)}
                        className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px]"
                      >
                        <option value="round-12">Round #12</option>
                        <option value="flat-mop">Flat Mop</option>
                        <option value="rigger">Rigger (Thin)</option>
                        <option value="dry-brush">Dry Brush</option>
                      </select>
                    </>
                  )}
                  {ws.activeRailTool === 'water' && (
                    <span className="font-semibold">Clean Water · softens hard edges &amp; creates soft blooms</span>
                  )}
                  {ws.activeRailTool === 'lift' && (
                    <span className="font-semibold">
                      Thirsty Lift · {params.paperFiber === 'cotton-100' ? '100% Cotton (clean lift)' : 'Cellulose (resists lift)'}
                    </span>
                  )}
                  {ws.activeRailTool === 'mask' && (
                    <div className="inline-flex items-center gap-1.5">
                      <span className="font-semibold">Masking Fluid</span>
                      <button
                        type="button"
                        onClick={() => setMaskAddMode(true)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                          maskAddMode ? 'bg-amber-500 text-white' : 'bg-paper-border/30'
                        }`}
                      >
                        Reserve
                      </button>
                      <button
                        type="button"
                        onClick={() => setMaskAddMode(false)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                          !maskAddMode ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg' : 'bg-paper-border/30'
                        }`}
                      >
                        Unmask
                      </button>
                    </div>
                  )}
                  {ws.activeRailTool === 'scrape' && (
                    <span className="font-semibold">Blade Scrape · sharp dry-paper sparkle highlights</span>
                  )}
                  {ws.activeRailTool === 'eyedropper' && (
                    <span className="font-mono text-[10px]">
                      {pickedInfo ?? 'Click anywhere to inspect pigment, glaze count & staining'}
                    </span>
                  )}
                  {ws.activeRailTool !== 'eyedropper' && (
                    <label className="inline-flex items-center gap-1 font-mono text-[10px]">
                      <span>Size</span>
                      <input
                        type="range"
                        min={4}
                        max={72}
                        value={brushRadiusPx}
                        onChange={(e) => setBrushRadiusPx(Number(e.target.value))}
                        className="w-16"
                      />
                    </label>
                  )}
                  {ws.activeRailTool !== 'eyedropper' && (
                    <label className="inline-flex items-center gap-1 font-mono text-[10px]">
                      <span>Flow</span>
                      <input
                        type="range"
                        min={15}
                        max={100}
                        value={Math.round(brushStrength * 100)}
                        onChange={(e) => setBrushStrength(Number(e.target.value) / 100)}
                        className="w-14"
                      />
                    </label>
                  )}
                  {touchUndoStack.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (worker.result) {
                          workingSurfaceRef.current = cloneWatercolorWorkingSurface(worker.result);
                          setTouchUndoStack([]);
                          setTouchRedoStack([]);
                          setSurfaceRevision((r) => r + 1);
                        }
                      }}
                      className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 font-semibold text-[10px] cursor-pointer"
                    >
                      Clear {touchUndoStack.length} brush {touchUndoStack.length === 1 ? 'edit' : 'edits'}
                    </button>
                  )}
                </StudioToolOptionsBar>
              )}

              {effectiveResult && (
                <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 max-w-[calc(100%-1.25rem)] truncate px-2 py-0.5 rounded-md bg-paper-bg/85 dark:bg-carbon-bg/85 border border-paper-border/70 dark:border-carbon-border/70 backdrop-blur-xs text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                  {effectiveResult.preflight.paperLabel} · {params.boardTiltDeg}° tilt ·{' '}
                  {params.consistency.toUpperCase()} on {params.paperWetness.toUpperCase()} ·{' '}
                  {effectiveResult.preflight.reservedWhitePct.toFixed(0)}% whites
                  {activeBrushPigment && ws.activeRailTool === 'wash'
                    ? ` · Brush: ${activeBrushPigment.pigmentCode}`
                    : ''}
                </div>
              )}
            </>
          }
        />
      }
      inspector={
        <StudioInspector
          isCompact={ws.isCompact}
          ariaLabel="Watercolor studio controls"
          mobileSummaryTitle="Watercolor"
          mobileSummaryMeta={`${WATERCOLOR_STYLE_OPTIONS.find((s) => s.id === (params.styleMode ?? 'layered-glaze'))?.shortLabel ?? 'Glaze'} · ${params.consistency}`}
          studioMode={ws.studioMode}
          activeRailTool={ws.activeRailTool}
          activeTab={inspectorTab}
          onActiveTabChange={setInspectorTab}
          simpleContent={
            <>
              <StudioArtworkSourcePanel
                selectedPreset={imgSource.selectedPreset}
                hasInitialImage={Boolean(initialImageSrc)}
                onPresetChange={(p) => imgSource.handlePresetChange(p)}
                onUploadClick={() => fileInputRef.current?.click()}
                onSelectFile={(f) => imgSource.handleFile(f)}
                onImportError={(m) => ws.notify(m, 'error')}
                imageTransformsSummary={ws.imageTransformsSummary}
                onOpenImageEditor={() => ws.setIsImageEditorOpen(true)}
                onResetImageTransforms={ws.handleResetImageTransforms}
              />

              <StudioRecipePicker
                recipes={RECIPES}
                activeRecipeId={activeRecipeId}
                onSelect={applyRecipe}
              />

              <div className="space-y-3 pt-2 border-t border-paper-border/70 dark:border-carbon-border/70">
                <div>
                  <label className="text-[11px] font-semibold block mb-1">Watercolor Style</label>
                  <select
                    aria-label="Watercolor painting style"
                    value={params.styleMode ?? 'layered-glaze'}
                    onChange={(e) => updateParams({ styleMode: e.target.value as WatercolorStyleMode })}
                    className={STUDIO_SELECT_CLS}
                  >
                    {WATERCOLOR_STYLE_OPTIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>

                <SliderField
                  label="Wash Detail (Loose ↔ Fine)"
                  value={params.detailLevel ?? 0.55}
                  min={0}
                  max={1}
                  step={0.02}
                  valueDisplay={`${Math.round((params.detailLevel ?? 0.55) * 100)}%`}
                  onChange={(v) => updateParams({ detailLevel: v }, 'detailLevel')}
                />

                <SliderField
                  label="Color Vibrancy"
                  value={params.vibrancy ?? 1.18}
                  min={0.5}
                  max={1.6}
                  step={0.02}
                  valueDisplay={`${Math.round((params.vibrancy ?? 1.18) * 100)}%`}
                  onChange={(v) => updateParams({ vibrancy: v }, 'vibrancy')}
                />

                <div>
                  <label className="text-[11px] font-semibold block mb-1">Underpainting</label>
                  <select
                    aria-label="Underpainting strategy"
                    value={params.underpaintingType}
                    onChange={(e) =>
                      updateParams({ underpaintingType: e.target.value as WatercolorUnderpaintingType })
                    }
                    className={STUDIO_SELECT_CLS}
                  >
                    {UNDERPAINTING_OPTIONS.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-semibold block mb-1">Palette</label>
                  <select
                    aria-label="Watercolor palette mode"
                    value={params.paletteMode}
                    onChange={(e) =>
                      updateParams({
                        paletteMode: e.target.value as WatercolorPaletteMode,
                        disabledPigmentIds: [],
                      })
                    }
                    className={STUDIO_SELECT_CLS}
                  >
                    <option value="starter-8">Crash Course Starter 8 (Split Primary + Earths)</option>
                    <option value="studio-14">Studio 14 Tubes</option>
                    <option value="neocolor-ii-liquid">Neocolor II Liquid Palette</option>
                  </select>
                </div>
              </div>
            </>
          }
          tabs={
            [
              {
                id: 'image',
                label: 'Image',
                content: (
                  <Accordion.Root type="multiple" defaultValue={['source']}>
                    <StudioSection
                      value="source"
                      title="Artwork Source"
                      badge={ws.imageTransformsSummary ?? imgSource.selectedPresetLabel}
                    >
                      <StudioArtworkSourcePanel
                        selectedPreset={imgSource.selectedPreset}
                        hasInitialImage={Boolean(initialImageSrc)}
                        onPresetChange={(p) => imgSource.handlePresetChange(p)}
                        onUploadClick={() => fileInputRef.current?.click()}
                        onSelectFile={(f) => imgSource.handleFile(f)}
                        onImportError={(m) => ws.notify(m, 'error')}
                        imageTransformsSummary={ws.imageTransformsSummary}
                        onOpenImageEditor={() => ws.setIsImageEditorOpen(true)}
                        onResetImageTransforms={ws.handleResetImageTransforms}
                      />
                      <SliderField
                        label="Working Resolution"
                        value={maxDimension}
                        min={STUDIO_WORKING_RES_MIN}
                        max={STUDIO_WORKING_RES_MAX}
                        step={50}
                        valueDisplay={`${maxDimension} px`}
                        hint={`Working ${imgSource.workingSize.width}×${imgSource.workingSize.height} (native ${imgSource.nativeSize.width}×${imgSource.nativeSize.height}).`}
                        onChange={(v) => history.update((prev) => ({ ...prev, maxDimension: v }), 'maxDim')}
                      />
                    </StudioSection>
                  </Accordion.Root>
                ),
              },
              {
                id: 'paper',
                label: 'Paper',
                content: (
                  <Accordion.Root type="multiple" defaultValue={['paper', 'water']}>
                <StudioSection
                  value="paper"
                  title="Paper & Board Tilt"
                  badge={`${params.paperFinish} · ${params.boardTiltDeg}°`}
                >
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-semibold block">Paper Stock Preset</label>
                    <select
                      aria-label="Paper stock preset"
                      value={
                        WATERCOLOR_PAPER_PRESETS.find(
                          (p) => p.finish === params.paperFinish && p.fiber === params.paperFiber
                        )?.id ?? 'arches-cold-press'
                      }
                      onChange={(e) => {
                        const preset = WATERCOLOR_PAPER_PRESETS.find((p) => p.id === e.target.value);
                        if (preset) {
                          updateParams({
                            paperFinish: preset.finish,
                            paperFiber: preset.fiber,
                            paperHex: preset.paperHex,
                          });
                        }
                      }}
                      className={STUDIO_SELECT_CLS}
                    >
                      {WATERCOLOR_PAPER_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[11px] font-semibold block mb-1">Surface Finish</span>
                      <select
                        aria-label="Paper surface finish"
                        value={params.paperFinish}
                        onChange={(e) => updateParams({ paperFinish: e.target.value as WatercolorPaperFinish })}
                        className={STUDIO_SELECT_CLS}
                      >
                        <option value="cold-press">Cold Press</option>
                        <option value="hot-press">Hot Press</option>
                        <option value="rough">Rough Grain</option>
                      </select>
                    </div>
                    <div>
                      <span className="text-[11px] font-semibold block mb-1">Paper Fiber</span>
                      <select
                        aria-label="Paper fiber"
                        value={params.paperFiber}
                        onChange={(e) => updateParams({ paperFiber: e.target.value as WatercolorPaperFiber })}
                        className={STUDIO_SELECT_CLS}
                      >
                        <option value="cotton-100">100% Cotton</option>
                        <option value="cellulose">Cellulose</option>
                      </select>
                    </div>
                  </div>

                  <SliderField
                    label="Board Tilt Angle"
                    value={params.boardTiltDeg}
                    min={0}
                    max={35}
                    step={1}
                    valueDisplay={`${params.boardTiltDeg}°`}
                    onChange={(v) => updateParams({ boardTiltDeg: v }, 'tilt')}
                  />
                  <SliderField
                    label="Paper Grain Scale"
                    value={params.paperScale}
                    min={0.6}
                    max={2.2}
                    step={0.05}
                    valueDisplay={`${params.paperScale.toFixed(2)}×`}
                    onChange={(v) => updateParams({ paperScale: v }, 'paperScale')}
                  />
                  <SliderField
                    label="Sheet Width (Physical)"
                    value={params.paintingWidthIn}
                    min={4}
                    max={24}
                    step={0.5}
                    valueDisplay={`${params.paintingWidthIn.toFixed(1)}"`}
                    onChange={(v) => updateParams({ paintingWidthIn: v }, 'widthIn')}
                  />
                </StudioSection>

                <StudioSection
                  value="water"
                  title="Water Control (Crash Course)"
                  badge={`${params.consistency} · ${params.paperWetness}`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-semibold">Paint Consistency</span>
                      <StudioHelpTip
                        label="Kitchen consistency scale"
                        body="Tea (pale first wash) -> Coffee (light-mid) -> Milk (form) -> Cream (core shadows) -> Butter (darkest focal accents)."
                      />
                    </div>
                    <ToggleGroup.Root
                      type="single"
                      value={params.consistency}
                      onValueChange={(v) => {
                        if (v) updateParams({ consistency: v as PaintConsistency });
                      }}
                      className="grid grid-cols-5 gap-1 p-0.5 rounded-lg bg-paper-border/25 dark:bg-carbon-border/30"
                    >
                      {PAINT_CONSISTENCY_SPECS.map((c) => (
                        <ToggleGroup.Item key={c.id} value={c.id} className={STUDIO_SEG_ITEM_CLS}>
                          {c.label}
                        </ToggleGroup.Item>
                      ))}
                    </ToggleGroup.Root>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-semibold">Paper Wetness State</span>
                      <StudioHelpTip
                        label="Paper wetness states"
                        body="Glossy spreads wide; Satin holds soft edges; Damp is the cauliflower bloom danger zone; Dry gives crisp glazing edges."
                      />
                    </div>
                    <ToggleGroup.Root
                      type="single"
                      value={params.paperWetness}
                      onValueChange={(v) => {
                        if (v) updateParams({ paperWetness: v as PaperWetnessState });
                      }}
                      className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-paper-border/25 dark:bg-carbon-border/30"
                    >
                      {PAPER_WETNESS_SPECS.map((w) => (
                        <ToggleGroup.Item key={w.id} value={w.id} className={STUDIO_SEG_ITEM_CLS}>
                          {w.label}
                        </ToggleGroup.Item>
                      ))}
                    </ToggleGroup.Root>
                  </div>

                  <SliderField
                    label="Water Load"
                    value={params.waterLoad}
                    min={0.15}
                    max={1.0}
                    step={0.02}
                    valueDisplay={`${Math.round(params.waterLoad * 100)}%`}
                    onChange={(v) => updateParams({ waterLoad: v }, 'waterLoad')}
                  />
                  <SliderField
                    label="Brush Agitation (Soft ↔ Lifting)"
                    value={params.brushAgitation ?? 0.35}
                    min={0}
                    max={1.0}
                    step={0.05}
                    valueDisplay={`${Math.round((params.brushAgitation ?? 0.35) * 100)}%`}
                    onChange={(v) => updateParams({ brushAgitation: v }, 'brushAgitation')}
                  />
                  <SliderField
                    label="Paper Absorbency"
                    value={params.paperAbsorbency ?? 0.6}
                    min={0.1}
                    max={1.0}
                    step={0.05}
                    valueDisplay={`${Math.round((params.paperAbsorbency ?? 0.6) * 100)}%`}
                    onChange={(v) => updateParams({ paperAbsorbency: v }, 'paperAbsorbency')}
                  />
                  <SliderField
                    label="Drying Speed (Rim Darkening)"
                    value={params.dryingSpeed ?? 1.0}
                    min={0}
                    max={2.5}
                    step={0.1}
                    valueDisplay={`${(params.dryingSpeed ?? 1.0).toFixed(1)}×`}
                    onChange={(v) => updateParams({ dryingSpeed: v }, 'dryingSpeed')}
                  />
                  <SliderField
                    label="Wet-to-Dry Shift"
                    value={params.dryingShift}
                    min={0.05}
                    max={0.28}
                    step={0.01}
                    valueDisplay={`+${Math.round(params.dryingShift * 100)}% light`}
                    onChange={(v) => updateParams({ dryingShift: v }, 'dryShift')}
                  />
                </StudioSection>
              </Accordion.Root>
                ),
              },
              {
                id: 'wash',
                label: 'Wash',
                content: (
                  <Accordion.Root type="multiple" defaultValue={['style', 'glazes', 'underpainting', 'whites', 'textures']}>
                    <StudioSection
                      value="style"
                      title="Painting Style & Shapes"
                      badge={WATERCOLOR_STYLE_OPTIONS.find((s) => s.id === (params.styleMode ?? 'layered-glaze'))?.shortLabel}
                    >
                      <select
                        aria-label="Watercolor painting style"
                        value={params.styleMode ?? 'layered-glaze'}
                        onChange={(e) => updateParams({ styleMode: e.target.value as WatercolorStyleMode })}
                        className={STUDIO_SELECT_CLS}
                      >
                        {WATERCOLOR_STYLE_OPTIONS.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label} ({s.badge})
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 leading-snug">
                        {WATERCOLOR_STYLE_OPTIONS.find((s) => s.id === (params.styleMode ?? 'layered-glaze'))?.description}
                      </p>
                      <div className="space-y-1">
                        <span className="text-[11px] font-semibold block">Wash Geometry</span>
                        <ToggleGroup.Root
                          type="single"
                          value={params.washGeometry ?? 'organic'}
                          onValueChange={(v) => {
                            if (v === 'organic' || v === 'faceted' || v === 'hexagonal') {
                              updateParams({ washGeometry: v as WatercolorWashGeometry });
                            }
                          }}
                          aria-label="Wash shape geometry"
                          className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-paper-border/25 dark:bg-carbon-border/30"
                        >
                          {WATERCOLOR_WASH_GEOMETRY_OPTIONS.map((g) => (
                            <ToggleGroup.Item key={g.id} value={g.id} className={STUDIO_SEG_ITEM_CLS}>
                              {g.label}
                            </ToggleGroup.Item>
                          ))}
                        </ToggleGroup.Root>
                        <p className="text-[10px] text-paper-muted dark:text-carbon-muted m-0 leading-snug">
                          {WATERCOLOR_WASH_GEOMETRY_OPTIONS.find((g) => g.id === (params.washGeometry ?? 'organic'))?.description}
                        </p>
                      </div>
                      <div className="space-y-1">
                        <span className="text-[11px] font-semibold block">Cell Color Sampling</span>
                        <ToggleGroup.Root
                          type="single"
                          value={params.washColorSampling ?? 'dominant'}
                          onValueChange={(v) => {
                            if (v === 'dominant' || v === 'average') {
                              updateParams({ washColorSampling: v as WatercolorWashColorSampling });
                            }
                          }}
                          aria-label="Wash cell color sampling"
                          className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-paper-border/25 dark:bg-carbon-border/30"
                        >
                          {WATERCOLOR_WASH_COLOR_SAMPLING_OPTIONS.map((opt) => (
                            <ToggleGroup.Item key={opt.id} value={opt.id} className={STUDIO_SEG_ITEM_CLS}>
                              {opt.label}
                            </ToggleGroup.Item>
                          ))}
                        </ToggleGroup.Root>
                        <p className="text-[10px] text-paper-muted dark:text-carbon-muted m-0 leading-snug">
                          {WATERCOLOR_WASH_COLOR_SAMPLING_OPTIONS.find((opt) => opt.id === (params.washColorSampling ?? 'dominant'))?.description}
                        </p>
                      </div>
                      <SliderField
                        label="Brush / Wash Shape Scale"
                        value={params.brushScale ?? 1.0}
                        min={0.4}
                        max={2.0}
                        step={0.05}
                        valueDisplay={`${(params.brushScale ?? 1.0).toFixed(2)}×`}
                        onChange={(v) => updateParams({ brushScale: v }, 'brushScale')}
                      />
                      <SliderField
                        label="Organic Wash Overlap"
                        value={params.washOverlap ?? 0.38}
                        min={0}
                        max={1}
                        step={0.02}
                        valueDisplay={`${Math.round((params.washOverlap ?? 0.38) * 100)}%`}
                        onChange={(v) => updateParams({ washOverlap: v }, 'washOverlap')}
                      />
                      <SliderField
                        label="Color Vibrancy"
                        value={params.vibrancy ?? 1.18}
                        min={0.5}
                        max={1.6}
                        step={0.02}
                        valueDisplay={`${Math.round((params.vibrancy ?? 1.18) * 100)}%`}
                        hint="Controls transparent pigment brilliance over sunlit cotton paper."
                        onChange={(v) => updateParams({ vibrancy: v }, 'vibrancy')}
                      />
                      {(params.styleMode ?? 'layered-glaze') === 'line-and-wash' && (
                        <>
                          <SliderField
                            label="Pen Ink Contour & Hatch"
                            value={params.inkLineStrength ?? 0.72}
                            min={0}
                            max={1}
                            step={0.02}
                            valueDisplay={`${Math.round((params.inkLineStrength ?? 0.72) * 100)}%`}
                            onChange={(v) => updateParams({ inkLineStrength: v }, 'inkStr')}
                          />
                          <label className="flex items-center justify-between gap-2 text-xs">
                            <span>Waterproof Ink Tone</span>
                            <input
                              type="color"
                              value={params.inkLineColor || '#242126'}
                              onChange={(e) => updateParams({ inkLineColor: e.target.value })}
                              className="w-8 h-6 rounded border border-paper-border cursor-pointer"
                            />
                          </label>
                        </>
                      )}
                    </StudioSection>

                <StudioSection
                  value="underpainting"
                  title="Underpainting (5 Types)"
                  badge={UNDERPAINTING_OPTIONS.find((u) => u.id === params.underpaintingType)?.shortLabel}
                >
                  <select
                    aria-label="Underpainting strategy"
                    value={params.underpaintingType}
                    onChange={(e) =>
                      updateParams({ underpaintingType: e.target.value as WatercolorUnderpaintingType })
                    }
                    className={STUDIO_SELECT_CLS}
                  >
                    {UNDERPAINTING_OPTIONS.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 leading-snug">
                    {UNDERPAINTING_OPTIONS.find((u) => u.id === params.underpaintingType)?.crashCourseTip}
                  </p>
                  {params.underpaintingType !== 'none' && (
                    <>
                      <SliderField
                        label="Underpainting Strength"
                        value={params.underpaintingStrength}
                        min={0.15}
                        max={0.85}
                        step={0.02}
                        valueDisplay={`${Math.round(params.underpaintingStrength * 100)}%`}
                        onChange={(v) => updateParams({ underpaintingStrength: v }, 'underStr')}
                      />
                      <div>
                        <label className="text-[11px] font-semibold block mb-1">
                          Underpainting Pigment (Optional)
                        </label>
                        <select
                          aria-label="Underpainting pigment"
                          value={params.underpaintingPigmentId}
                          onChange={(e) => updateParams({ underpaintingPigmentId: e.target.value })}
                          className={STUDIO_SELECT_CLS}
                        >
                          <option value="">Auto (Classic Ultramarine + Burnt Sienna)</option>
                          {activePigments.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.pigmentCode} {p.name} ({p.staining >= 0.55 ? 'Staining' : 'Lifts'})
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}
                </StudioSection>

                <StudioSection
                  value="glazes"
                  title="Detail, Glazing & Granulation"
                  badge={`${Math.round((params.detailLevel ?? 0.55) * 100)}% detail · ${params.glazePasses} passes`}
                >
                  <SliderField
                    label="Wash Detail (Loose ↔ Fine)"
                    helpSlot={
                      <StudioHelpTip
                        label="Wash detail & simplification"
                        body="Low detail dissolves busy micro-texture into loose, expressive washes; high detail preserves crisp botanical and architectural edges."
                      />
                    }
                    value={params.detailLevel ?? 0.55}
                    min={0}
                    max={1}
                    step={0.02}
                    valueDisplay={
                      (params.detailLevel ?? 0.55) < 0.3
                        ? `Loose (${Math.round((params.detailLevel ?? 0.55) * 100)}%)`
                        : (params.detailLevel ?? 0.55) > 0.75
                          ? `Fine (${Math.round((params.detailLevel ?? 0.55) * 100)}%)`
                          : `Balanced (${Math.round((params.detailLevel ?? 0.55) * 100)}%)`
                    }
                    onChange={(v) => updateParams({ detailLevel: v }, 'detailLevel')}
                  />
                  <SliderField
                    label="Light-to-Dark Glaze Passes"
                    value={params.glazePasses}
                    min={2}
                    max={5}
                    step={1}
                    valueDisplay={`${params.glazePasses} passes`}
                    onChange={(v) => updateParams({ glazePasses: v }, 'glazePasses')}
                  />
                  <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                    <span>Dry completely between glazes</span>
                    <input
                      type="checkbox"
                      checked={params.dryBetweenPasses}
                      onChange={(e) => updateParams({ dryBetweenPasses: e.target.checked })}
                      className="accent-paper-accent dark:accent-carbon-accent"
                    />
                  </label>
                  <SliderField
                    label="Edge Softness (Hard / Soft / Lost)"
                    value={params.edgeSoftness}
                    min={0}
                    max={1}
                    step={0.02}
                    valueDisplay={`${Math.round(params.edgeSoftness * 100)}%`}
                    onChange={(v) => updateParams({ edgeSoftness: v }, 'edgeSoft')}
                  />
                  <SliderField
                    label="Wet-in-Wet Color Charging"
                    value={params.chargingAmount}
                    min={0}
                    max={1}
                    step={0.02}
                    valueDisplay={`${Math.round(params.chargingAmount * 100)}%`}
                    onChange={(v) => updateParams({ chargingAmount: v }, 'charge')}
                  />
                  <SliderField
                    label="Dry-Brush Accent Texture"
                    value={params.dryBrushAmount}
                    min={0}
                    max={1}
                    step={0.02}
                    valueDisplay={`${Math.round(params.dryBrushAmount * 100)}%`}
                    onChange={(v) => updateParams({ dryBrushAmount: v }, 'dryBrush')}
                  />
                  <SliderField
                    label="Mineral Granulation"
                    value={params.granulationBoost}
                    min={0.2}
                    max={1.6}
                    step={0.05}
                    valueDisplay={`${Math.round(params.granulationBoost * 100)}%`}
                    onChange={(v) => updateParams({ granulationBoost: v }, 'granBoost')}
                  />
                </StudioSection>

                <StudioSection value="whites" title="Saving & Recovering Whites">
                  <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                    <span>Reserve Paper Whites (Masking Fluid)</span>
                    <input
                      type="checkbox"
                      checked={params.maskingFluidEnabled}
                      onChange={(e) => updateParams({ maskingFluidEnabled: e.target.checked })}
                      className="accent-paper-accent dark:accent-carbon-accent"
                    />
                  </label>
                  {params.maskingFluidEnabled && (
                    <SliderField
                      label="Highlight Mask Threshold"
                      value={params.reserveWhiteThreshold}
                      min={0.72}
                      max={0.98}
                      step={0.01}
                      valueDisplay={`${Math.round(params.reserveWhiteThreshold * 100)}%`}
                      onChange={(v) => updateParams({ reserveWhiteThreshold: v }, 'maskThr')}
                    />
                  )}
                  <SliderField
                    label="Wax Resist Texture"
                    value={params.waxResistAmount}
                    min={0}
                    max={1}
                    step={0.05}
                    valueDisplay={`${Math.round(params.waxResistAmount * 100)}%`}
                    onChange={(v) => updateParams({ waxResistAmount: v }, 'wax')}
                  />
                  <SliderField
                    label="Artist’s Tape Border"
                    value={params.tapeBorderPct}
                    min={0}
                    max={5}
                    step={0.5}
                    valueDisplay={params.tapeBorderPct > 0 ? `${params.tapeBorderPct}%` : 'Off'}
                    onChange={(v) => updateParams({ tapeBorderPct: v }, 'tape')}
                  />
                  <SliderField
                    label="Sparing White Gouache Sparkles"
                    value={params.whiteGouacheHighlights}
                    min={0}
                    max={1}
                    step={0.05}
                    valueDisplay={params.whiteGouacheHighlights > 0 ? `${Math.round(params.whiteGouacheHighlights * 100)}%` : 'Off'}
                    onChange={(v) => updateParams({ whiteGouacheHighlights: v }, 'gouache')}
                  />
                </StudioSection>

                <StudioSection
                  value="textures"
                  title="Texture Tricks (Use 1–2 Max)"
                  badge={
                    effectiveResult && effectiveResult.preflight.activeTextureTricks > 0
                      ? `${effectiveResult.preflight.activeTextureTricks} active`
                      : 'Clean'
                  }
                >
                  <SliderField
                    label="Salt Crystals"
                    value={params.textures.salt}
                    min={0}
                    max={1}
                    step={0.05}
                    valueDisplay={params.textures.salt > 0 ? `${Math.round(params.textures.salt * 100)}%` : 'Off'}
                    onChange={(v) => updateTextures({ salt: v }, 'salt')}
                  />
                  <SliderField
                    label="Rubbing Alcohol Rings"
                    value={params.textures.alcohol}
                    min={0}
                    max={1}
                    step={0.05}
                    valueDisplay={params.textures.alcohol > 0 ? `${Math.round(params.textures.alcohol * 100)}%` : 'Off'}
                    onChange={(v) => updateTextures({ alcohol: v }, 'alc')}
                  />
                  <SliderField
                    label="Plastic Wrap Creases"
                    value={params.textures.plasticWrap}
                    min={0}
                    max={1}
                    step={0.05}
                    valueDisplay={params.textures.plasticWrap > 0 ? `${Math.round(params.textures.plasticWrap * 100)}%` : 'Off'}
                    onChange={(v) => updateTextures({ plasticWrap: v }, 'wrap')}
                  />
                  <SliderField
                    label="Brush Spattering"
                    value={params.textures.spatter}
                    min={0}
                    max={1}
                    step={0.05}
                    valueDisplay={params.textures.spatter > 0 ? `${Math.round(params.textures.spatter * 100)}%` : 'Off'}
                    onChange={(v) => updateTextures({ spatter: v }, 'spatter')}
                  />
                  <SliderField
                    label="Deliberate Blooms"
                    value={params.textures.deliberateBlooms}
                    min={0}
                    max={1}
                    step={0.05}
                    valueDisplay={params.textures.deliberateBlooms > 0 ? `${Math.round(params.textures.deliberateBlooms * 100)}%` : 'Off'}
                    onChange={(v) => updateTextures({ deliberateBlooms: v }, 'blooms')}
                  />
                </StudioSection>
              </Accordion.Root>
                ),
              },
              {
                id: 'palette',
                label: 'Palette',
                badge:
                  (params.maxPigments ?? 0) >= 2 && (params.maxPigments ?? 0) < activePigments.length
                    ? `${params.maxPigments}/${activePigments.length}`
                    : activePigments.length,
                content: (
                  <div className="p-3 space-y-3 text-xs">
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold block">Palette Set</label>
                <select
                  aria-label="Watercolor palette mode"
                  value={params.paletteMode}
                  onChange={(e) =>
                    updateParams({
                      paletteMode: e.target.value as WatercolorPaletteMode,
                      disabledPigmentIds: [],
                    })
                  }
                  className={STUDIO_SELECT_CLS}
                >
                  <option value="starter-8">Crash Course Starter 8 (Split Primary + Earths)</option>
                  <option value="studio-14">Studio 14 Tubes (+ PG7, Cerulean, Violet, Gold)</option>
                  <option value="neocolor-ii-liquid">Neocolor II Liquid Palette (Dissolved Wax Sticks)</option>
                </select>
              </div>

              {/* Automatic Pigment Count Limit & Limited Triad Shortcuts */}
              <div className="space-y-2 p-2.5 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 dark:bg-carbon-border/15">
                <SliderField
                  label="Max Pigments Used"
                  value={
                    (params.maxPigments ?? 0) >= 2
                      ? Math.min(params.maxPigments ?? activePigments.length, activePigments.length)
                      : activePigments.length
                  }
                  min={2}
                  max={Math.max(2, activePigments.length)}
                  step={1}
                  valueDisplay={
                    (params.maxPigments ?? 0) >= 2 && (params.maxPigments ?? 0) < activePigments.length
                      ? `${params.maxPigments} auto-picked`
                      : `All (${activePigments.length})`
                  }
                  hint="Automatically picks the highest-fidelity limited palette (e.g. a 3-tube triad) from your enabled tubes."
                  onChange={(v) =>
                    updateParams(
                      { maxPigments: v >= activePigments.length ? 0 : v },
                      'maxPigments'
                    )
                  }
                />
                <div className="grid grid-cols-4 gap-1" role="group" aria-label="Pigment limit presets">
                  {(
                    [
                      { label: 'Duo (2)', value: 2 },
                      { label: 'Triad (3)', value: 3 },
                      { label: 'Quartet (4)', value: 4 },
                      { label: 'All Active', value: 0 },
                    ] as const
                  ).map((shortcut) => {
                    const effectiveCap =
                      (params.maxPigments ?? 0) >= 2 && (params.maxPigments ?? 0) < activePigments.length
                        ? params.maxPigments
                        : 0;
                    const isSelected = effectiveCap === shortcut.value;
                    const isDisabledBtn =
                      shortcut.value > 0 && shortcut.value >= activePigments.length;
                    return (
                      <button
                        key={shortcut.label}
                        type="button"
                        disabled={isDisabledBtn}
                        onClick={() => updateParams({ maxPigments: shortcut.value })}
                        className={`min-h-[26px] px-1.5 py-0.5 rounded-md border text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg border-paper-text dark:border-carbon-text'
                            : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25'
                        }`}
                      >
                        {shortcut.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsMixChartOpen(true)}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/15 dark:bg-carbon-border/20 hover:bg-paper-border/30 font-semibold cursor-pointer"
                >
                  <IconPaletteGrid className="w-3.5 h-3.5" />
                  <span>Mixing Chart &amp; Glazing Grid</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCalibrationOpen(true)}
                  className="w-full min-h-[32px] inline-flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 font-semibold text-[11px] cursor-pointer"
                >
                  <span>Calibrate My Tubes (Scan Card)</span>
                  <span className="font-mono text-[10px] text-paper-muted">
                    {activeCalibrationId ? 'Calibrated ✓' : `${calibrationProfiles.length} saved`}
                  </span>
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold">
                    Active Pigments ({activePigments.length}/{allPalettePigments.length})
                  </span>
                  {params.disabledPigmentIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => updateParams({ disabledPigmentIds: [] })}
                      className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Enable all
                    </button>
                  )}
                </div>

                <div className="space-y-1 max-h-[240px] overflow-y-auto pr-0.5">
                  {allPalettePigments.map((p) => {
                    const isDisabled = params.disabledPigmentIds.includes(p.id);
                    const usage = effectiveResult?.pigments.find((u) => u.id === p.id);
                    const isAutoLimited =
                      (params.maxPigments ?? 0) >= 2 &&
                      (params.maxPigments ?? 0) < activePigments.length;
                    const isExcludedByLimit = !isDisabled && isAutoLimited && Boolean(effectiveResult) && !usage;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          const next = isDisabled
                            ? params.disabledPigmentIds.filter((id) => id !== p.id)
                            : [...params.disabledPigmentIds, p.id];
                          updateParams({ disabledPigmentIds: next });
                        }}
                        title={`${p.notes} (${describeTransparency(p.transparency)}, ${describeStaining(p.stainingClass)})`}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border text-left transition-opacity cursor-pointer ${
                          isDisabled
                            ? 'opacity-40 border-paper-border/50 dark:border-carbon-border/50'
                            : isExcludedByLimit
                              ? 'opacity-55 border-dashed border-paper-border/70 dark:border-carbon-border/70 bg-paper-bg dark:bg-carbon-bg hover:opacity-80'
                              : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/15'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-5 h-5 rounded-md border border-black/15 shrink-0"
                            style={{
                              background: `linear-gradient(135deg, ${p.masstoneHex} 50%, ${p.undertoneHex} 50%)`,
                            }}
                          />
                          <div className="min-w-0">
                            <div className="font-semibold truncate text-[11px]">
                              <span className="font-mono text-[10px] mr-1">{p.pigmentCode}</span>
                              {p.name}
                            </div>
                            <div className="text-[10px] text-paper-muted dark:text-carbon-muted truncate">
                              {p.role} · {p.granulation >= 0.5 ? 'Granulates' : 'Smooth'} ·{' '}
                              {p.staining >= 0.55 ? 'Staining' : 'Lifts'}
                            </div>
                          </div>
                        </div>
                        {usage && !isDisabled ? (
                          <span className="font-mono text-[10px] text-paper-muted shrink-0">
                            {usage.coveragePct.toFixed(0)}%
                          </span>
                        ) : isExcludedByLimit ? (
                          <span className="font-mono text-[9px] text-paper-muted shrink-0">
                            capped
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {effectiveResult && effectiveResult.mixRecipes.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-paper-border/70 dark:border-carbon-border/70">
                  <span className="text-[11px] font-semibold block">Discovered 2-Pigment Mixes</span>
                  {effectiveResult.mixRecipes.slice(0, 5).map((m, idx) => (
                    <button
                      key={`${m.primaryId}-${m.secondaryId}-${idx}`}
                      type="button"
                      onClick={() => {
                        setBrushPigmentId(m.primaryId);
                        setBrushSecondaryId(m.secondaryId);
                        setBrushSecondaryRatio(m.secondaryRatio);
                        ws.setActiveRailTool('wash');
                        ws.notify(`Loaded ${m.primaryName} + ${m.secondaryName} into Wash Brush.`);
                      }}
                      className="w-full flex items-center gap-2 p-1.5 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 hover:bg-paper-border/15 text-left cursor-pointer"
                    >
                      <span
                        className="w-6 h-6 rounded border border-black/15 shrink-0"
                        style={{ backgroundColor: m.mixedHex }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold truncate">
                          {Math.round(m.primaryRatio * 100)}% {m.primaryCode} + {Math.round(m.secondaryRatio * 100)}% {m.secondaryCode}
                        </div>
                        <div className="text-[10px] text-paper-muted truncate">
                          {m.callout ?? `${m.primaryName} + ${m.secondaryName}`}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] text-paper-muted">
                        {m.coveragePct.toFixed(0)}%
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <WatercolorMixingWell
                pigments={activePigments}
                paperHex={params.paperHex}
                dryingShift={params.dryingShift}
                customPigments={params.customPigments ?? []}
                onLoadMixToBrush={(mix) => {
                  setBrushPigmentId(mix.primaryId);
                  setBrushSecondaryId(mix.secondaryId);
                  setBrushSecondaryRatio(mix.secondaryRatio);
                  setBrushTertiaryId(mix.tertiaryId);
                  setBrushTertiaryRatio(mix.tertiaryRatio);
                  setBrushConsistency(mix.consistency);
                  setBrushMixPreviewHex(mix.previewHex);
                  ws.setActiveRailTool('wash');
                  ws.notify('Loaded Mixing Well recipe into Wash Brush.');
                }}
                onAddCustomPigment={(pigment: WatercolorPigmentDef) => {
                  updateParams({
                    customPigments: [...(params.customPigments ?? []), pigment],
                  });
                  ws.notify(`Added custom tube ${pigment.pigmentCode} ${pigment.name}.`);
                }}
                onRemoveCustomPigment={(id: string) => {
                  updateParams({
                    customPigments: (params.customPigments ?? []).filter((cp) => cp.id !== id),
                    disabledPigmentIds: params.disabledPigmentIds.filter((d) => d !== id),
                  });
                  ws.notify('Removed custom tube from palette.');
                }}
              />
                  </div>
                ),
              },
              {
                id: 'plan',
                label: 'Plan',
                dotTone: effectiveResult?.preflight.status === 'caution' ? 'warn' : undefined,
                content: (
                  <div className="p-3 space-y-3 text-xs">
              {effectiveResult && (
                <StudioPreflightCard
                  metrics={preflightMetrics}
                  warnings={preflightWarnings}
                />
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setViewMode(viewMode === 'three-value' ? 'composite' : 'three-value')}
                  className="px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 font-semibold text-[11px] cursor-pointer"
                >
                  {viewMode === 'three-value' ? 'Exit 3-Value' : '3-Value Check'}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode(viewMode === 'wet-preview' ? 'composite' : 'wet-preview')}
                  className="px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 font-semibold text-[11px] cursor-pointer"
                >
                  {viewMode === 'wet-preview' ? 'View Dry Shift' : 'Preview Wet'}
                </button>
              </div>

              {effectiveResult && effectiveResult.passes.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold block">Ordered Light-to-Dark Passes</span>
                  {effectiveResult.passes.map((pass) => (
                    <div
                      key={pass.passNumber}
                      className="p-2 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/10 dark:bg-carbon-border/15 space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-1 font-semibold text-[11px]">
                        <span>
                          Pass {pass.passNumber}: {pass.title}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-paper-muted">
                          {pass.consistency} · {pass.wetness}
                        </span>
                      </div>
                      <div className="text-[10px] text-paper-muted dark:text-carbon-muted">
                        {pass.pigmentNames.join(', ') || 'Palette wash'} ({pass.coveragePct.toFixed(0)}%)
                      </div>
                      <p className="text-[10px] text-paper-text/80 dark:text-carbon-text/80 m-0 leading-snug">
                        {pass.guidance}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-2 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-1.5">
                <span className="text-[11px] font-semibold block">Mixed-Media &amp; Transfer Handoffs</span>
                <button
                  type="button"
                  onClick={handleHandoffToPastel}
                  disabled={!effectiveResult}
                  className="w-full min-h-[34px] px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold text-xs hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  Send Underpainting &rarr; Pastel Studio
                </button>
                <button
                  type="button"
                  onClick={handleHandoffToTransfer}
                  disabled={!effectiveResult}
                  className="w-full min-h-[34px] px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 font-semibold text-xs disabled:opacity-40 cursor-pointer"
                >
                  Send 1:1 Pencil &amp; Mask Outline &rarr; Transfer
                </button>
              </div>
                  </div>
                ),
              },
            ] satisfies StudioInspectorTab[]
          }
        />
      }
      overlays={
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) imgSource.handleFile(f);
              e.target.value = '';
            }}
          />
          <StudioCoachMarks storageKey={COACH_KEY} steps={COACH_STEPS} isCompact={ws.isCompact} />

          <WatercolorMixChartDialog
            open={isMixChartOpen}
            onOpenChange={setIsMixChartOpen}
            pigments={activePigments}
            paperHex={params.paperHex}
            initialConsistency={params.consistency}
            onLoadMixToBrush={(p1, p2, ratio, cons) => {
              setBrushPigmentId(p1);
              setBrushSecondaryId(p2);
              setBrushSecondaryRatio(ratio);
              setBrushConsistency(cons);
              ws.setActiveRailTool('wash');
              ws.notify('Loaded mix into Wash Brush.');
            }}
            onNotify={ws.notify}
          />

          <WatercolorSwatchCalibrationDialog
            open={isCalibrationOpen}
            onOpenChange={setIsCalibrationOpen}
            pigments={activePigments}
            profiles={calibrationProfiles}
            activeProfileId={activeCalibrationId}
            currentPaperHex={params.paperHex}
            onSelectProfile={handleSelectCalibrationProfile}
            onSaveProfile={handleSaveCalibrationProfile}
            onDeleteProfile={handleDeleteCalibrationProfile}
            onNotify={ws.notify}
          />

          <CrashCourseGuideDrawer
            open={isGuideOpen}
            onOpenChange={setIsGuideOpen}
            activeUnderpainting={params.underpaintingType}
            onApplyUnderpainting={(type) => {
              updateParams({ underpaintingType: type });
              ws.notify(`Switched underpainting to ${type.replace('-', ' ')}.`);
            }}
            onLoadPearStudy={handleLoadPearStudy}
          />

          <StudioExportDialog
            open={ws.isExportOpen}
            onOpenChange={ws.setIsExportOpen}
            title="Export Watercolor & Studio Cards"
            description="Download 300 DPI artwork, printable mixing/glazing charts, 1:1 pencil & masking transfer PDFs, or hand off to Pastel Studio."
            tabs={[
              {
                id: 'image',
                label: 'Image & Cards',
                content: (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-semibold block mb-1">Format</label>
                        <select
                          aria-label="Export format"
                          value={exportFormat}
                          onChange={(e) => setExportFormat(e.target.value as ExportImageFormat)}
                          className={STUDIO_SELECT_CLS}
                        >
                          {EXPORT_IMAGE_FORMAT_OPTIONS.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      {exportFormat !== 'png' && (
                        <div>
                          <SliderField
                            label="Quality"
                            value={exportQuality}
                            min={0.5}
                            max={1}
                            step={0.05}
                            valueDisplay={`${Math.round(exportQuality * 100)}%`}
                            onChange={setExportQuality}
                          />
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleDownloadImage}
                      disabled={!effectiveResult}
                      className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      <IconExport className="w-4 h-4" />
                      <span>Download 300 DPI Watercolor ({exportFormat.toUpperCase()})</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleDownloadChartCard('mixing')}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 font-semibold cursor-pointer"
                      >
                        Mixing Chart PNG
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadChartCard('glazing')}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/20 font-semibold cursor-pointer"
                      >
                        Glazing Grid PNG
                      </button>
                    </div>

                    <GooglePhotosExportButton
                      disabled={!effectiveResult}
                      format={exportFormat}
                      quality={exportQuality}
                      onFormatChange={setExportFormat}
                      onQualityChange={setExportQuality}
                      hideCompressionControls
                      getExportPayload={async () => {
                        const canvas = outputCanvasRef.current;
                        if (!canvas || !effectiveResult) return null;
                        const blob = await encodeCanvasToBlob(canvas, {
                          format: exportFormat,
                          quality: exportQuality,
                          jpegBackgroundHex: params.paperHex,
                        });
                        return {
                          blob,
                          fileName: `${imgSource.sourceFilenameStem}-watercolor.${getExtensionForFormat(exportFormat)}`,
                          description: 'Watercolor Studio study',
                        };
                      }}
                    />
                  </div>
                ),
              },
              {
                id: 'transfer',
                label: '1:1 Transfer PDF',
                content: (
                  <Suspense fallback={<div className="text-xs text-paper-muted">Loading transfer tiler…</div>}>
                    {effectiveResult ? (
                      <StudioTransferTileTab
                        sourceWidth={effectiveResult.width}
                        sourceHeight={effectiveResult.height}
                        defaultWidthIn={params.paintingWidthIn}
                        defaultMirrored={false}
                        lockRenderMode="full-tone"
                        resolveSource={resolveTransferSource}
                        onNotify={ws.notify}
                        onOpenFullStudio={handleHandoffToTransfer}
                      />
                    ) : (
                      <p className="text-paper-muted">Render artwork first to generate 1:1 light-pencil &amp; masking outlines.</p>
                    )}
                  </Suspense>
                ),
              },
              {
                id: 'recipe',
                label: '7-Step Plan & JSON',
                content: (
                  <StudioRecipeNotesTab
                    studioId="watercolor"
                    fileStem={imgSource.sourceFilenameStem}
                    snapshot={draftValue}
                    notesText={recipeNotesText}
                    validate={validateDraft}
                    onImport={(imported) => {
                      history.update(
                        () => ({
                          params: imported.params,
                          maxDimension: imported.maxDimension,
                          isMirrored: imported.isMirrored,
                        }),
                        null
                      );
                      setViewMode(imported.viewMode);
                      ws.notify('Imported Watercolor Studio settings.');
                    }}
                    onNotify={ws.notify}
                  />
                ),
              },
            ]}
          />

          {ws.isImageEditorOpen && (
            <Suspense fallback={null}>
              <ImageEditorDialog
                open={ws.isImageEditorOpen}
                onOpenChange={ws.setIsImageEditorOpen}
                getRawSource={imgSource.getRawSource}
                maxDimension={maxDimension}
                transforms={ws.imageTransforms}
                onApply={ws.handleApplyImageTransforms}
              />
            </Suspense>
          )}
        </>
      }
    />
  );
};
