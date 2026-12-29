/**
 * Starter recipes, help-text dictionary, coach marks, shortcuts, and draft
 * validation helpers for RGB Dot Matrix Studio.
 */
import {
  validateImageTransforms,
  type ImageTransforms,
} from '../../lib/imageTransforms';
import {
  CLASSIC_ANGLES_CMYK,
  CLASSIC_ANGLES_RGB,
  CLASSIC_ANGLES_SPOT,
  DEFAULT_HALFTONE_PARAMS,
  DEFAULT_INK_COLORS,
  DEFAULT_SUBSTRATE_CMYK,
  DEFAULT_SUBSTRATE_RGB,
  MESH_PRESETS,
  type DotViewMode,
  type HalftoneParams,
  type MeshCount,
  type PlatePolarity,
} from '../../lib/rgbDotMatrix';
import type {
  BoilerplateCompareMode,
  BoilerplateStudioMode,
  CoachMarkStep,
  StudioRecipeItem,
  StudioShortcutItem,
} from '../studios/shared';

export interface DotMatrixSnapshot {
  params: HalftoneParams;
  platePolarity: PlatePolarity;
  isMirrored: boolean;
}

export interface DotMatrixDraft extends DotMatrixSnapshot {
  imageTransforms: ImageTransforms;
  maxDimension: number;
  studioMode: BoilerplateStudioMode;
  viewMode: DotViewMode;
  compareMode: BoilerplateCompareMode;
}

export const INITIAL_DOT_MATRIX_SNAPSHOT: DotMatrixSnapshot = {
  params: DEFAULT_HALFTONE_PARAMS,
  platePolarity: 'positive',
  isMirrored: false,
};

export const DOT_MATRIX_DRAFT_KEY = 'rgb-dot-matrix-studio:draft:v1';
export const DOT_MATRIX_PHOTO_DRAFT_KEY = 'rgb-dot-matrix';
export const DOT_MATRIX_COACH_KEY = 'rgb-dot-matrix-studio:coach-dismissed:v1';

export const DOT_MATRIX_COACH_STEPS: ReadonlyArray<CoachMarkStep> = [
  {
    title: 'Load artwork',
    body: 'Pick a sample study, upload a file, drag & drop onto the canvas, or paste from your clipboard (Ctrl+V).',
  },
  {
    title: 'Pick a print recipe',
    body: 'Start in Simple mode with a screen-ready CMYK or RGB + White Base preset, then switch to Pro for Kubelka-Munk ink optics, angles, and mesh preflight.',
  },
  {
    title: 'Export press-ready films',
    body: 'Bundle all plates into one ZIP (8-bit or 1-bit DPI PNG / vector SVG) with registration marks, exposure step wedge, and optional mirroring.',
  },
];

export const DOT_MATRIX_SHORTCUTS: ReadonlyArray<StudioShortcutItem> = [
  { keys: 'Ctrl / Cmd + Z', action: 'Undo last change' },
  { keys: 'Ctrl / Cmd + Y', action: 'Redo change (also Shift+Ctrl+Z)' },
  { keys: 'Ctrl / Cmd + V', action: 'Paste image from clipboard' },
  { keys: 'V', action: 'Move / Pan tool' },
  { keys: 'Z', action: 'Zoom tool (Alt-click zooms out)' },
  { keys: 'Space + Drag', action: 'Temporary pan' },
  { keys: 'Scroll / Pinch', action: 'Cursor-anchored zoom (1×–8×)' },
  { keys: 'Double-tap', action: 'Toggle 1× ↔ 2.5× zoom on touch' },
  { keys: '+ / − / 0', action: 'Zoom in, zoom out, fit to screen' },
  { keys: '?', action: 'Toggle keyboard shortcuts' },
  { keys: 'Esc', action: 'Exit full screen' },
];

export const DOT_MATRIX_HELP = {
  spectralKm: {
    label: 'Spectral Kubelka-Munk Blending',
    body: 'Upsamples inks and substrate into 16-band visible spectra (400–700 nm). CMYK uses transparent Beer-Lambert glazes (cyan + yellow → green); RGB uses opaque Kubelka-Munk hiding layers over dark stock.',
  },
  gcr: {
    label: 'Gray Component Replacement (GCR)',
    body: 'Replaces overlapping neutral Cyan, Magenta, and Yellow with Black (K) ink to keep total coverage under ~280% on cotton rag.',
  },
  underbaseChoke: {
    label: 'White Underbase Choke',
    body: 'Shrinks white base dots inward (in mm) so white ink never peeks out around top colors if hand-pulled registration shifts slightly.',
  },
  areaLinear: {
    label: 'Area-Linear Halftones (√)',
    body: 'Maps tone to dot AREA (radius ∝ √tone) rather than radius so midtone gradations print evenly instead of darkening too fast.',
  },
  dotGain: {
    label: 'Dot Gain Compensation',
    body: 'Thins midtone dots on your film positives (0–35%) so ink spread on press lands back on the intended tone.',
  },
  meshPreflight: {
    label: 'Mesh Count & Min Dot Preflight',
    body: 'Converts your preview dots into real millimeters using Print Width. Dots smaller than the mesh washout floor often vanish during screen rinse — use Drop or Clamp to fix them.',
  },
  trapChoke: {
    label: 'Trap (+) / Choke (−)',
    body: 'Uniformly spreads or shrinks color-plate dots (in mm) for forgiving registration on solid overlaps.',
  },
} as const;

export const DOT_MATRIX_RECIPES: ReadonlyArray<StudioRecipeItem<Partial<HalftoneParams>>> = [
  {
    id: 'fine-rag-cmyk',
    label: 'Fine Cotton Rag (CMYK)',
    badge: '305 mesh',
    description: 'High-detail transparent process inks on warm white paper, classic rosette angles.',
    payload: {
      colorModel: 'cmyk',
      blendMode: 'spectral-km',
      substrateHex: DEFAULT_SUBSTRATE_CMYK,
      inkColors: { ...DEFAULT_INK_COLORS },
      placementMode: 'angled-grid',
      angles: { ...CLASSIC_ANGLES_RGB, ...CLASSIC_ANGLES_CMYK, ...CLASSIC_ANGLES_SPOT },
      dotShape: 'ellipse',
      gridSpacing: 12,
      maxRadius: 5.5,
      minRadius: 0,
      allowOverlap: false,
      halftoneCurve: 'area-linear',
      dotGainPercent: 12,
      gcrAmount: 0.75,
      meshCount: 305,
      jitterPercent: 0,
      whiteUnderbase: false,
      inkThickness: 1.0,
    },
  },
  {
    id: 'bold-poster-cmyk',
    label: 'Bold Poster (CMYK)',
    badge: '156 mesh',
    description: 'Chunkier visible halftone dots tuned for lower-mesh posters with sub-printable cleanup.',
    payload: {
      colorModel: 'cmyk',
      blendMode: 'spectral-km',
      substrateHex: '#f4efe6',
      inkColors: { ...DEFAULT_INK_COLORS },
      placementMode: 'angled-grid',
      angles: { ...CLASSIC_ANGLES_RGB, ...CLASSIC_ANGLES_CMYK, ...CLASSIC_ANGLES_SPOT },
      dotShape: 'circle',
      gridSpacing: 22,
      maxRadius: 9.5,
      minRadius: 0,
      allowOverlap: false,
      halftoneCurve: 'area-linear',
      dotGainPercent: 15,
      gcrAmount: 0.8,
      meshCount: 156,
      minDotPolicy: 'drop',
      jitterPercent: 0,
      whiteUnderbase: false,
      inkThickness: 1.15,
    },
  },
  {
    id: 'dark-stock-rgb-base',
    label: 'Dark Stock RGB + White Base',
    badge: '230 mesh',
    description: 'Opaque Kubelka-Munk RGB dots on charcoal stock with a 0.20 mm choked white underbase film.',
    payload: {
      colorModel: 'rgb',
      blendMode: 'spectral-km',
      substrateHex: DEFAULT_SUBSTRATE_RGB,
      inkColors: { ...DEFAULT_INK_COLORS },
      placementMode: 'angled-grid',
      angles: { ...CLASSIC_ANGLES_RGB, ...CLASSIC_ANGLES_CMYK, ...CLASSIC_ANGLES_SPOT },
      dotShape: 'circle',
      gridSpacing: 16,
      maxRadius: 6.5,
      minRadius: 0,
      allowOverlap: false,
      halftoneCurve: 'area-linear',
      dotGainPercent: 10,
      meshCount: 230,
      whiteUnderbase: true,
      underbaseChokeMm: 0.2,
      inkThickness: 1.45,
    },
  },
  {
    id: 'legacy-triangle-rgb',
    label: 'Classic RGB Dot Matrix',
    badge: 'Legacy',
    description: 'Original triangle L-anchor dot matrix aesthetic with upgraded integral-image averaging.',
    payload: {
      colorModel: 'rgb',
      blendMode: 'source-over',
      substrateHex: '#000000',
      inkColors: {
        ...DEFAULT_INK_COLORS,
        r: '#ff0000',
        g: '#00ff00',
        b: '#0000ff',
      },
      placementMode: 'triangle',
      scaleFactor: 0.8,
      dotShape: 'circle',
      gridSpacing: 20,
      maxRadius: 4,
      minRadius: 0,
      gamma: 1.8,
      allowOverlap: false,
      halftoneCurve: 'radius-linear',
      dotGainPercent: 0,
      meshCount: 230,
      whiteUnderbase: false,
      jitterPercent: 0,
    },
  },
];

export function validateDotMatrixSnapshot(raw: unknown): DotMatrixSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawParams = obj.params && typeof obj.params === 'object' ? (obj.params as Record<string, unknown>) : obj;
  const merged: HalftoneParams = {
    ...DEFAULT_HALFTONE_PARAMS,
    ...(rawParams as Partial<HalftoneParams>),
    angles: {
      ...DEFAULT_HALFTONE_PARAMS.angles,
      ...((rawParams.angles && typeof rawParams.angles === 'object'
        ? rawParams.angles
        : {}) as Partial<HalftoneParams['angles']>),
    },
    inkColors: {
      ...DEFAULT_HALFTONE_PARAMS.inkColors,
      ...((rawParams.inkColors && typeof rawParams.inkColors === 'object'
        ? rawParams.inkColors
        : {}) as Partial<HalftoneParams['inkColors']>),
    },
  };

  if (!(merged.meshCount in MESH_PRESETS)) {
    merged.meshCount = 230 as MeshCount;
  }
  if (merged.colorModel !== 'rgb' && merged.colorModel !== 'cmyk' && merged.colorModel !== 'spot') {
    merged.colorModel = 'cmyk';
  }
  const platePolarity: PlatePolarity =
    obj.platePolarity === 'negative' ? 'negative' : 'positive';
  const isMirrored = typeof obj.isMirrored === 'boolean' ? obj.isMirrored : false;

  return { params: merged, platePolarity, isMirrored };
}

const VALID_DOT_VIEW_MODES = new Set<string>([
  'composite',
  'plates',
  'tac-heatmap',
  'r',
  'g',
  'b',
  'c',
  'm',
  'y',
  'k',
  'w',
  's1',
  's2',
  's3',
]);

export function validateDotMatrixDraft(raw: unknown): DotMatrixDraft | null {
  const snapshot = validateDotMatrixSnapshot(raw);
  if (!snapshot) return null;
  const obj = raw as Record<string, unknown>;

  const maxDimension =
    typeof obj.maxDimension === 'number' && Number.isFinite(obj.maxDimension)
      ? Math.min(2000, Math.max(400, Math.round(obj.maxDimension)))
      : 800;

  const studioMode: BoilerplateStudioMode =
    obj.studioMode === 'simple' || obj.studioMode === 'pro' ? obj.studioMode : 'pro';

  const viewMode: DotViewMode =
    typeof obj.viewMode === 'string' && VALID_DOT_VIEW_MODES.has(obj.viewMode)
      ? (obj.viewMode as DotViewMode)
      : 'composite';

  let compareMode: BoilerplateCompareMode =
    obj.compareMode === 'output' || obj.compareMode === 'source' || obj.compareMode === 'split'
      ? obj.compareMode
      : 'output';

  if (viewMode === 'plates' && compareMode === 'split') {
    compareMode = 'output';
  }

  const imageTransforms = validateImageTransforms(obj.imageTransforms);

  return {
    ...snapshot,
    imageTransforms,
    maxDimension,
    studioMode,
    viewMode,
    compareMode,
  };
}

export function buildPrintNotesText(
  baseName: string,
  snapshot: DotMatrixSnapshot,
  effectiveLpi?: number
): string {
  const { params, platePolarity } = snapshot;
  const mesh = MESH_PRESETS[params.meshCount];
  const lines = [
    `--- ${baseName.toUpperCase()} — SCREEN-PRINT RECIPE ---`,
    `Color Model: ${params.colorModel.toUpperCase()}${params.colorModel === 'rgb' && params.whiteUnderbase ? ' + White Underbase' : ''}`,
    `Ink Blending: ${params.blendMode} | Substrate: ${params.substrateHex}`,
    `Mesh: ${mesh.label} (min dot ${mesh.minDotMm} mm) | Print Width: ${params.printWidthIn} in${effectiveLpi ? ` | Effective LPI: ${effectiveLpi.toFixed(1)}` : ''}`,
    `Placement: ${params.placementMode} | Grid Spacing: ${params.gridSpacing} px | Dot Shape: ${params.dotShape}`,
    `Halftone Curve: ${params.halftoneCurve} | Gamma: ${params.gamma} | Dot Gain Comp: ${params.dotGainPercent}%`,
    `Trap/Choke: ${params.trapChokeMm >= 0 ? '+' : ''}${params.trapChokeMm.toFixed(2)} mm${params.whiteUnderbase ? ` | Underbase Choke: ${params.underbaseChokeMm.toFixed(2)} mm` : ''}`,
    `Min Dot Policy: ${params.minDotPolicy} | Polarity: ${platePolarity}`,
    `Angles: ${
      params.colorModel === 'cmyk'
        ? `C=${params.angles.c}° M=${params.angles.m}° Y=${params.angles.y}° K=${params.angles.k}°`
        : `R=${params.angles.r}° G=${params.angles.g}° B=${params.angles.b}°${params.whiteUnderbase ? ` W=${params.angles.w}°` : ''}`
    }`,
    `Inks: ${
      params.colorModel === 'cmyk'
        ? `C=${params.inkColors.c} M=${params.inkColors.m} Y=${params.inkColors.y} K=${params.inkColors.k}`
        : `R=${params.inkColors.r} G=${params.inkColors.g} B=${params.inkColors.b}${params.whiteUnderbase ? ` W=${params.inkColors.w}` : ''}`
    }`,
  ];
  return lines.join('\n');
}
