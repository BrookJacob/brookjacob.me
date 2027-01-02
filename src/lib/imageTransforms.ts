/**
 * Pure non-destructive source image transform engine.
 *
 * Supports interactive cropping (freeform + aspect-locked), 90° quarter-turns,
 * horizontal/vertical flipping, fine straightening with automatic zoom-to-fill
 * (zero empty corners), edge-preserving single-image HDR tone mapping
 * (HDR detail, Shadows, Highlights), and pixel-accurate brightness/contrast/saturation.
 *
 * Shared across all interactive studios.
 */
import { boxBlurFloatInto } from './dspUtils';

export type QuarterTurn = 0 | 90 | 180 | 270;

export type ImageStylizeMode =
  | 'none'
  | 'hex-cells'
  | 'voronoi-facets'
  | 'posterize'
  | 'kuwahara';

export interface ImageStylizeOption {
  id: ImageStylizeMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const IMAGE_STYLIZE_OPTIONS: ReadonlyArray<ImageStylizeOption> = [
  {
    id: 'none',
    label: 'None',
    shortLabel: 'None',
    description: 'Keep original photographic pixel detail.',
  },
  {
    id: 'hex-cells',
    label: 'Hex Cells',
    shortLabel: 'Hex',
    description: 'Tiles the image into crisp regular honeycomb hexagons with optional cell lines.',
  },
  {
    id: 'voronoi-facets',
    label: 'Voronoi Facets',
    shortLabel: 'Voronoi',
    description: 'Crystalline irregular polygonal facets with optional stained-glass seams.',
  },
  {
    id: 'posterize',
    label: 'Posterize',
    shortLabel: 'Posterize',
    description: 'Flattens continuous tones into bold graphic value bands for printmaking.',
  },
  {
    id: 'kuwahara',
    label: 'Kuwahara',
    shortLabel: 'Kuwahara',
    description: 'Edge-preserving painterly smoothing that groups noisy detail into clean brush shapes.',
  },
];

export interface NormalizedCropRect {
  /** Normalized left edge in [0..1] within the oriented/straightened frame */
  x: number;
  /** Normalized top edge in [0..1] within the oriented/straightened frame */
  y: number;
  /** Normalized width in (0..1] */
  width: number;
  /** Normalized height in (0..1] */
  height: number;
}

export interface ImageTransforms {
  crop: NormalizedCropRect;
  rotate90: QuarterTurn;
  /** Fine straighten rotation in degrees [-45..45] */
  straightenDeg: number;
  flipX: boolean;
  flipY: boolean;
  /** Brightness adjustment in [-100..100], 0 = neutral */
  brightness: number;
  /** Contrast adjustment in [-100..100], 0 = neutral */
  contrast: number;
  /** Saturation adjustment in [-100..100], 0 = neutral */
  saturation: number;
  /** Single-image HDR local tone mapping & micro-contrast strength in [0..100], 0 = off */
  hdr: number;
  /** Shadow recovery / deepening in [-100..100], 0 = neutral (+ lifts darks, - deepens) */
  shadows: number;
  /** Highlight recovery / boost in [-100..100], 0 = neutral (- recovers brights, + boosts) */
  highlights: number;
  /** Optional geometric / painterly pre-filter applied before studio processing */
  stylizeMode: ImageStylizeMode;
  /** Filter scale/strength in [1..100] (cell size, posterize bands, or Kuwahara radius) */
  stylizeScale: number;
  /** Optional cell border / grout darkening in [0..100] for Hex Cells & Voronoi Facets */
  stylizeOutline: number;
}

export type AspectRatioPresetId =
  | 'free'
  | 'original'
  | '1:1'
  | '4:5'
  | '3:4'
  | '2:3'
  | '5:7'
  | '11:14'
  | '16:9';

export interface AspectRatioPreset {
  id: AspectRatioPresetId;
  label: string;
  /** Width / height ratio when non-null (null for 'free' and 'original') */
  ratio: number | null;
}

export type CropHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

export const MIN_CROP_FRACTION = 0.05;
export const MAX_STRAIGHTEN_DEG = 45;

export const DEFAULT_CROP_RECT: NormalizedCropRect = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

export const DEFAULT_IMAGE_TRANSFORMS: ImageTransforms = {
  crop: { ...DEFAULT_CROP_RECT },
  rotate90: 0,
  straightenDeg: 0,
  flipX: false,
  flipY: false,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  hdr: 0,
  shadows: 0,
  highlights: 0,
  stylizeMode: 'none',
  stylizeScale: 35,
  stylizeOutline: 0,
};

export const ASPECT_RATIO_PRESETS: ReadonlyArray<AspectRatioPreset> = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'original', label: 'Original', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
  { id: '5:7', label: '5:7', ratio: 5 / 7 },
  { id: '11:14', label: '11:14', ratio: 11 / 14 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
];

const EPS = 1e-4;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function roundTo(v: number, decimals = 6): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

export function isDefaultCrop(crop: NormalizedCropRect): boolean {
  return (
    Math.abs(crop.x) < EPS &&
    Math.abs(crop.y) < EPS &&
    Math.abs(crop.width - 1) < EPS &&
    Math.abs(crop.height - 1) < EPS
  );
}

export function hasHdrAdjustments(t: ImageTransforms): boolean {
  return t.hdr !== 0 || t.shadows !== 0 || t.highlights !== 0;
}

export function hasToneAdjustments(t: ImageTransforms): boolean {
  return (
    t.brightness !== 0 ||
    t.contrast !== 0 ||
    t.saturation !== 0 ||
    hasHdrAdjustments(t)
  );
}

export function hasStylizeFilter(t: ImageTransforms): boolean {
  return t.stylizeMode !== 'none';
}

export function isDefaultImageTransforms(t: ImageTransforms): boolean {
  return (
    isDefaultCrop(t.crop) &&
    t.rotate90 === 0 &&
    Math.abs(t.straightenDeg) < EPS &&
    !t.flipX &&
    !t.flipY &&
    !hasToneAdjustments(t) &&
    !hasStylizeFilter(t)
  );
}

export function imageTransformsEqual(a: ImageTransforms, b: ImageTransforms): boolean {
  return (
    Math.abs(a.crop.x - b.crop.x) < EPS &&
    Math.abs(a.crop.y - b.crop.y) < EPS &&
    Math.abs(a.crop.width - b.crop.width) < EPS &&
    Math.abs(a.crop.height - b.crop.height) < EPS &&
    a.rotate90 === b.rotate90 &&
    Math.abs(a.straightenDeg - b.straightenDeg) < EPS &&
    a.flipX === b.flipX &&
    a.flipY === b.flipY &&
    a.brightness === b.brightness &&
    a.contrast === b.contrast &&
    a.saturation === b.saturation &&
    a.hdr === b.hdr &&
    a.shadows === b.shadows &&
    a.highlights === b.highlights &&
    a.stylizeMode === b.stylizeMode &&
    a.stylizeScale === b.stylizeScale &&
    a.stylizeOutline === b.stylizeOutline
  );
}

export function clampCropRect(crop: NormalizedCropRect): NormalizedCropRect {
  const width = clamp(
    Number.isFinite(crop.width) ? crop.width : 1,
    MIN_CROP_FRACTION,
    1
  );
  const height = clamp(
    Number.isFinite(crop.height) ? crop.height : 1,
    MIN_CROP_FRACTION,
    1
  );
  const x = clamp(Number.isFinite(crop.x) ? crop.x : 0, 0, 1 - width);
  const y = clamp(Number.isFinite(crop.y) ? crop.y : 0, 0, 1 - height);
  return {
    x: roundTo(x),
    y: roundTo(y),
    width: roundTo(width),
    height: roundTo(height),
  };
}

export function validateImageTransforms(raw: unknown): ImageTransforms {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_IMAGE_TRANSFORMS, crop: { ...DEFAULT_CROP_RECT } };
  }
  const obj = raw as Record<string, unknown>;
  const rawCrop =
    obj.crop && typeof obj.crop === 'object' && !Array.isArray(obj.crop)
      ? (obj.crop as Record<string, unknown>)
      : null;

  const crop = rawCrop
    ? clampCropRect({
        x: typeof rawCrop.x === 'number' ? rawCrop.x : 0,
        y: typeof rawCrop.y === 'number' ? rawCrop.y : 0,
        width: typeof rawCrop.width === 'number' ? rawCrop.width : 1,
        height: typeof rawCrop.height === 'number' ? rawCrop.height : 1,
      })
    : { ...DEFAULT_CROP_RECT };

  const rotate90: QuarterTurn =
    obj.rotate90 === 90 || obj.rotate90 === 180 || obj.rotate90 === 270 ? obj.rotate90 : 0;

  const straightenDeg =
    typeof obj.straightenDeg === 'number' && Number.isFinite(obj.straightenDeg)
      ? roundTo(clamp(obj.straightenDeg, -MAX_STRAIGHTEN_DEG, MAX_STRAIGHTEN_DEG), 1)
      : 0;

  const flipX = typeof obj.flipX === 'boolean' ? obj.flipX : false;
  const flipY = typeof obj.flipY === 'boolean' ? obj.flipY : false;

  const clampTone = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, -100, 100)) : 0;
  const clampHdr = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, 0, 100)) : 0;
  const stylizeMode: ImageStylizeMode =
    obj.stylizeMode === 'hex-cells' ||
    obj.stylizeMode === 'voronoi-facets' ||
    obj.stylizeMode === 'posterize' ||
    obj.stylizeMode === 'kuwahara'
      ? obj.stylizeMode
      : 'none';
  const stylizeScale =
    typeof obj.stylizeScale === 'number' && Number.isFinite(obj.stylizeScale)
      ? Math.round(clamp(obj.stylizeScale, 1, 100))
      : DEFAULT_IMAGE_TRANSFORMS.stylizeScale;
  const stylizeOutline =
    typeof obj.stylizeOutline === 'number' && Number.isFinite(obj.stylizeOutline)
      ? Math.round(clamp(obj.stylizeOutline, 0, 100))
      : DEFAULT_IMAGE_TRANSFORMS.stylizeOutline;

  return {
    crop,
    rotate90,
    straightenDeg,
    flipX,
    flipY,
    brightness: clampTone(obj.brightness),
    contrast: clampTone(obj.contrast),
    saturation: clampTone(obj.saturation),
    hdr: clampHdr(obj.hdr),
    shadows: clampTone(obj.shadows),
    highlights: clampTone(obj.highlights),
    stylizeMode,
    stylizeScale,
    stylizeOutline,
  };
}

export function getOrientedDimensions(
  rawWidth: number,
  rawHeight: number,
  rotate90: QuarterTurn
): { width: number; height: number } {
  const w = Math.max(1, Math.round(rawWidth));
  const h = Math.max(1, Math.round(rawHeight));
  if (rotate90 === 90 || rotate90 === 270) {
    return { width: h, height: w };
  }
  return { width: w, height: h };
}

/**
 * Exact minimum uniform scale factor (>= 1) so that rotating a `baseW × baseH`
 * frame by `straightenDeg` still completely covers the axis-aligned `baseW × baseH`
 * rectangle with zero blank corners.
 */
export function computeStraightenFillScale(
  baseW: number,
  baseH: number,
  straightenDeg: number
): number {
  if (Math.abs(straightenDeg) < EPS || baseW <= 0 || baseH <= 0) return 1;
  const rad = (Math.abs(straightenDeg) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const maxRatio = Math.max(baseW / baseH, baseH / baseW);
  return cos + maxRatio * sin;
}

function fitWithinDim(
  width: number,
  height: number,
  maxDimension: number
): { width: number; height: number } {
  let w = Math.max(1, Math.round(width));
  let h = Math.max(1, Math.round(height));
  if (!Number.isFinite(maxDimension) || maxDimension <= 0) {
    return { width: w, height: h };
  }
  if (w > maxDimension || h > maxDimension) {
    const ratio = Math.min(maxDimension / w, maxDimension / h);
    w = Math.max(1, Math.round(w * ratio));
    h = Math.max(1, Math.round(h * ratio));
  }
  return { width: w, height: h };
}

export interface TransformedDimensions {
  baseWidth: number;
  baseHeight: number;
  nativeWidth: number;
  nativeHeight: number;
  workingWidth: number;
  workingHeight: number;
}

export function getTransformedDimensions(
  rawWidth: number,
  rawHeight: number,
  transforms: ImageTransforms,
  maxDimension: number
): TransformedDimensions {
  const oriented = getOrientedDimensions(rawWidth, rawHeight, transforms.rotate90);
  const crop = clampCropRect(transforms.crop);
  const nativeWidth = Math.max(1, Math.round(oriented.width * crop.width));
  const nativeHeight = Math.max(1, Math.round(oriented.height * crop.height));
  const working = fitWithinDim(nativeWidth, nativeHeight, maxDimension);
  return {
    baseWidth: oriented.width,
    baseHeight: oriented.height,
    nativeWidth,
    nativeHeight,
    workingWidth: working.width,
    workingHeight: working.height,
  };
}

/**
 * Visually rotates the current image (including any existing flips and crop box)
 * by 90° clockwise or counter-clockwise.
 */
export function rotateTransforms90(
  t: ImageTransforms,
  direction: 'cw' | 'ccw'
): ImageTransforms {
  const delta = direction === 'cw' ? 90 : 270;
  const nextRotate90 = (((t.rotate90 + delta) % 360) as QuarterTurn);
  const { x, y, width, height } = clampCropRect(t.crop);

  const nextCrop: NormalizedCropRect =
    direction === 'cw'
      ? clampCropRect({
          x: 1 - y - height,
          y: x,
          width: height,
          height: width,
        })
      : clampCropRect({
          x: y,
          y: 1 - x - width,
          width: height,
          height: width,
        });

  return {
    ...t,
    rotate90: nextRotate90,
    // Under a 90° turn in screen space, screen-space flipX and flipY swap axes
    flipX: t.flipY,
    flipY: t.flipX,
    crop: nextCrop,
  };
}

/**
 * Visually mirrors the current image horizontally or vertically, preserving the
 * visual appearance of any straighten angle and mirroring the crop selection.
 */
export function flipTransforms(t: ImageTransforms, axis: 'x' | 'y'): ImageTransforms {
  const { x, y, width, height } = clampCropRect(t.crop);
  if (axis === 'x') {
    return {
      ...t,
      flipX: !t.flipX,
      straightenDeg: t.straightenDeg === 0 ? 0 : -t.straightenDeg,
      crop: clampCropRect({
        x: 1 - x - width,
        y,
        width,
        height,
      }),
    };
  }
  return {
    ...t,
    flipY: !t.flipY,
    straightenDeg: t.straightenDeg === 0 ? 0 : -t.straightenDeg,
    crop: clampCropRect({
      x,
      y: 1 - y - height,
      width,
      height,
    }),
  };
}

/**
 * Computes a crop rectangle anchored near `currentCrop`'s center that satisfies
 * `targetAspectRatio` (`pixelWidth / pixelHeight`) within `[0, 1] × [0, 1]`.
 */
export function fitCropToAspectRatio(
  currentCrop: NormalizedCropRect,
  baseW: number,
  baseH: number,
  targetAspectRatio: number
): NormalizedCropRect {
  if (baseW <= 0 || baseH <= 0 || targetAspectRatio <= 0) {
    return clampCropRect(currentCrop);
  }
  const c = clampCropRect(currentCrop);
  const imgAspect = baseW / baseH;
  // Normalized w / h ratio needed to achieve pixel aspect `targetAspectRatio`
  const rNorm = targetAspectRatio / imgAspect;

  const cx = c.x + c.width / 2;
  const cy = c.y + c.height / 2;

  // Try keeping roughly the same area / fitting inside the current crop's bounding span
  let w = c.width;
  let h = w / rNorm;
  if (h > c.height) {
    h = c.height;
    w = h * rNorm;
  }

  // If the current crop was full frame (or very close), maximize within [0,1]^2
  if (isDefaultCrop(c)) {
    if (rNorm >= 1) {
      w = 1;
      h = 1 / rNorm;
    } else {
      h = 1;
      w = rNorm;
    }
  }

  // Ensure minimum crop fraction while respecting [0, 1] bounds
  const maxW = Math.min(1, rNorm);
  const minW = Math.min(maxW, Math.max(MIN_CROP_FRACTION, MIN_CROP_FRACTION * rNorm));
  w = clamp(w, minW, maxW);
  h = w / rNorm;

  const x = clamp(cx - w / 2, 0, 1 - w);
  const y = clamp(cy - h / 2, 0, 1 - h);

  return clampCropRect({ x, y, width: w, height: h });
}

/**
 * Computes an updated normalized crop rectangle for pointer dragging or keyboard nudging.
 *
 * - `'move'` translates without altering dimensions.
 * - Corner & edge handles keep the opposite corner/edge anchored and stay strictly within [0, 1].
 * - When `lockedAspectRatio` (`pixelWidth / pixelHeight`) is provided, preserves exact ratio.
 */
export function resizeCropRect(
  startCrop: NormalizedCropRect,
  handle: CropHandle,
  deltaNormX: number,
  deltaNormY: number,
  baseW: number,
  baseH: number,
  lockedAspectRatio: number | null
): NormalizedCropRect {
  const s = clampCropRect(startCrop);

  if (handle === 'move') {
    const x = clamp(s.x + deltaNormX, 0, 1 - s.width);
    const y = clamp(s.y + deltaNormY, 0, 1 - s.height);
    return clampCropRect({ x, y, width: s.width, height: s.height });
  }

  // Freeform resizing
  if (!lockedAspectRatio || lockedAspectRatio <= 0 || baseW <= 0 || baseH <= 0) {
    let left = s.x;
    let right = s.x + s.width;
    let top = s.y;
    let bottom = s.y + s.height;

    if (handle.includes('w')) {
      left = clamp(left + deltaNormX, 0, right - MIN_CROP_FRACTION);
    }
    if (handle.includes('e')) {
      right = clamp(right + deltaNormX, left + MIN_CROP_FRACTION, 1);
    }
    if (handle.includes('n')) {
      top = clamp(top + deltaNormY, 0, bottom - MIN_CROP_FRACTION);
    }
    if (handle.includes('s')) {
      bottom = clamp(bottom + deltaNormY, top + MIN_CROP_FRACTION, 1);
    }

    return clampCropRect({
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    });
  }

  // Aspect-locked resizing
  const imgAspect = baseW / baseH;
  const rNorm = lockedAspectRatio / imgAspect;
  const minW = Math.max(MIN_CROP_FRACTION, MIN_CROP_FRACTION * rNorm);
  const startRight = s.x + s.width;
  const startBottom = s.y + s.height;

  // Corner handles: anchor opposite corner strictly
  if (handle === 'nw' || handle === 'ne' || handle === 'sw' || handle === 'se') {
    const anchorX = handle.includes('w') ? startRight : s.x;
    const anchorY = handle.includes('n') ? startBottom : s.y;

    const maxWAvail = handle.includes('w') ? anchorX : 1 - anchorX;
    const maxHAvail = handle.includes('n') ? anchorY : 1 - anchorY;
    const maxW = Math.min(maxWAvail, maxHAvail * rNorm);

    const candWFromX = handle.includes('w')
      ? s.width - deltaNormX
      : s.width + deltaNormX;
    const candHFromY = handle.includes('n')
      ? s.height - deltaNormY
      : s.height + deltaNormY;

    const useX = Math.abs(deltaNormX * baseW) >= Math.abs(deltaNormY * baseH);
    const rawW = useX ? candWFromX : candHFromY * rNorm;
    const effectiveMinW = Math.min(minW, maxW);
    const w = clamp(rawW, effectiveMinW, maxW);
    const h = w / rNorm;

    const x = handle.includes('w') ? anchorX - w : anchorX;
    const y = handle.includes('n') ? anchorY - h : anchorY;

    return clampCropRect({ x, y, width: w, height: h });
  }

  // Horizontal edge handles (e / w): anchor opposite vertical edge, expand vertically around center
  if (handle === 'e' || handle === 'w') {
    const anchorX = handle === 'w' ? startRight : s.x;
    const cy = s.y + s.height / 2;
    const maxWAvail = handle === 'w' ? anchorX : 1 - anchorX;
    const maxW = Math.min(maxWAvail, rNorm); // max h is 1 => max w is rNorm
    const rawW = handle === 'w' ? s.width - deltaNormX : s.width + deltaNormX;
    const effectiveMinW = Math.min(minW, maxW);
    const w = clamp(rawW, effectiveMinW, maxW);
    const h = w / rNorm;
    const x = handle === 'w' ? anchorX - w : anchorX;
    const y = clamp(cy - h / 2, 0, 1 - h);
    return clampCropRect({ x, y, width: w, height: h });
  }

  // Vertical edge handles (n / s): anchor opposite horizontal edge, expand horizontally around center
  const anchorY = handle === 'n' ? startBottom : s.y;
  const cx = s.x + s.width / 2;
  const maxHAvail = handle === 'n' ? anchorY : 1 - anchorY;
  const maxH = Math.min(maxHAvail, 1 / rNorm); // max w is 1 => max h is 1 / rNorm
  const minH = Math.max(MIN_CROP_FRACTION, MIN_CROP_FRACTION / rNorm);
  const rawH = handle === 'n' ? s.height - deltaNormY : s.height + deltaNormY;
  const effectiveMinH = Math.min(minH, maxH);
  const h = clamp(rawH, effectiveMinH, maxH);
  const w = h * rNorm;
  const x = clamp(cx - w / 2, 0, 1 - w);
  const y = handle === 'n' ? anchorY - h : anchorY;
  return clampCropRect({ x, y, width: w, height: h });
}

function runFullResGuidedFilter(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  eps: number
): { meanA: Float32Array; meanB: Float32Array } {
  const n = src.length;
  const tmp = new Float32Array(n);
  const meanI = new Float32Array(n);
  boxBlurFloatInto(src, width, height, radius, tmp, meanI);

  const ii = new Float32Array(n);
  for (let k = 0; k < n; k++) ii[k] = src[k] * src[k];
  const meanII = new Float32Array(n);
  boxBlurFloatInto(ii, width, height, radius, tmp, meanII);

  // Reuse `ii` as `a` and `meanII` as `b` to keep allocations minimal
  const a = ii;
  const b = meanII;
  for (let k = 0; k < n; k++) {
    const m = meanI[k];
    const variance = Math.max(0, meanII[k] - m * m);
    const ak = variance / (variance + eps);
    a[k] = ak;
    b[k] = m - ak * m;
  }

  const meanA = meanI; // reuse meanI buffer for meanA
  boxBlurFloatInto(a, width, height, radius, tmp, meanA);
  const meanB = new Float32Array(n);
  boxBlurFloatInto(b, width, height, radius, tmp, meanB);
  return { meanA, meanB };
}

/**
 * Fast O(N) edge-preserving self-guided filter (He & Sun 2015 Fast Guided Filter) on a [0, 1] scalar field.
 * Uses subsampled coefficient estimation + bilinear upsampling on larger frames (>= 256px, radius >= 8)
 * for ~10–16x speedup at 1000–4068px while preserving crisp full-resolution edge boundaries.
 */
function guidedFilterFloat(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  eps: number
): Float32Array {
  const n = src.length;
  const out = new Float32Array(n);

  if (Math.min(width, height) >= 256 && radius >= 8) {
    const sub = Math.min(4, Math.max(2, Math.floor(radius / 4)));
    const sw = Math.max(2, Math.floor(width / sub));
    const sh = Math.max(2, Math.floor(height / sub));
    const subSrc = new Float32Array(sw * sh);

    // Area-averaged downsampling into (sw x sh)
    for (let sy = 0; sy < sh; sy++) {
      const y0 = Math.floor((sy * height) / sh);
      const y1 = Math.max(y0 + 1, Math.floor(((sy + 1) * height) / sh));
      const dstRow = sy * sw;
      for (let sx = 0; sx < sw; sx++) {
        const x0 = Math.floor((sx * width) / sw);
        const x1 = Math.max(x0 + 1, Math.floor(((sx + 1) * width) / sw));
        let sum = 0;
        let cnt = 0;
        for (let y = y0; y < y1; y++) {
          const row = y * width;
          for (let x = x0; x < x1; x++) {
            sum += src[row + x];
            cnt++;
          }
        }
        subSrc[dstRow + sx] = cnt > 0 ? sum / cnt : 0;
      }
    }

    const subRadius = Math.max(1, Math.round(radius / sub));
    const { meanA, meanB } = runFullResGuidedFilter(subSrc, sw, sh, subRadius, eps);

    // Bilinearly upsample meanA and meanB to full resolution and apply to full-res guide `src`
    const scaleX = sw / width;
    const scaleY = sh / height;
    const maxSx = sw - 1;
    const maxSy = sh - 1;

    for (let y = 0; y < height; y++) {
      const fy = (y + 0.5) * scaleY - 0.5;
      const y0 = fy < 0 ? 0 : fy > maxSy ? maxSy : Math.floor(fy);
      const y1 = y0 < maxSy ? y0 + 1 : maxSy;
      const ty = fy < 0 ? 0 : fy > maxSy ? 0 : fy - y0;
      const row0 = y0 * sw;
      const row1 = y1 * sw;
      const outRow = y * width;

      for (let x = 0; x < width; x++) {
        const fx = (x + 0.5) * scaleX - 0.5;
        const x0 = fx < 0 ? 0 : fx > maxSx ? maxSx : Math.floor(fx);
        const x1 = x0 < maxSx ? x0 + 1 : maxSx;
        const tx = fx < 0 ? 0 : fx > maxSx ? 0 : fx - x0;

        const i00 = row0 + x0;
        const i10 = row0 + x1;
        const i01 = row1 + x0;
        const i11 = row1 + x1;

        const aTop = meanA[i00] + (meanA[i10] - meanA[i00]) * tx;
        const aBot = meanA[i01] + (meanA[i11] - meanA[i01]) * tx;
        const aVal = aTop + (aBot - aTop) * ty;

        const bTop = meanB[i00] + (meanB[i10] - meanB[i00]) * tx;
        const bBot = meanB[i01] + (meanB[i11] - meanB[i01]) * tx;
        const bVal = bTop + (bBot - bTop) * ty;

        const p = outRow + x;
        out[p] = clamp(aVal * src[p] + bVal, 0, 1);
      }
    }
    return out;
  }

  const { meanA, meanB } = runFullResGuidedFilter(src, width, height, radius, eps);
  for (let k = 0; k < n; k++) {
    out[k] = clamp(meanA[k] * src[k] + meanB[k], 0, 1);
  }
  return out;
}

/**
 * Precomputed luminance + edge-preserving guided-filter base illumination for an image.
 * Independent of `hdr`, `shadows`, and `highlights` slider values, so interactive editors
 * can compute it once per geometry change and reuse it across 60 Hz slider drags.
 */
export interface HdrLuminanceBase {
  width: number;
  height: number;
  lum: Float32Array;
  base: Float32Array;
}

const HDR_LUT_SIZE = 1024;
const HDR_SHADOW_POW_LUT = new Float32Array(HDR_LUT_SIZE + 1);
const HDR_HIGHLIGHT_POW_LUT = new Float32Array(HDR_LUT_SIZE + 1);
const HDR_EDGE_SIN_LUT = new Float32Array(HDR_LUT_SIZE + 1);
for (let i = 0; i <= HDR_LUT_SIZE; i++) {
  const t = i / HDR_LUT_SIZE;
  HDR_SHADOW_POW_LUT[i] = Math.pow(t, 0.45);
  HDR_HIGHLIGHT_POW_LUT[i] = Math.pow(t + 0.02, 0.42);
  HDR_EDGE_SIN_LUT[i] = Math.sin(t * Math.PI);
}

/**
 * Extract Rec. 709 normalized luminance and compute its edge-preserving guided-filter base layer.
 */
export function computeHdrLuminanceBase(
  data: Uint8ClampedArray,
  width: number,
  height: number
): HdrLuminanceBase {
  const n = Math.max(0, width * height);
  const lum = new Float32Array(n);
  if (n === 0 || data.length < n * 4) {
    return { width, height, lum, base: new Float32Array(n) };
  }
  const inv255 = 1 / 255;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    lum[p] = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * inv255;
  }
  const radius = Math.max(2, Math.min(64, Math.round(Math.min(width, height) * 0.045)));
  const base = guidedFilterFloat(lum, width, height, radius, 0.03);
  return { width, height, lum, base };
}

/**
 * Halo-free edge-preserving single-image HDR local tone mapping + Shadows / Highlights pass.
 * Mutates `data` in place; no-op when all three values are 0.
 *
 * - `hdr`        in [0..100]: boosts local micro-detail and compresses extreme shadows/highlights
 * - `shadows`    in [-100..100]: positive lifts dark shadow regions; negative deepens shadows
 * - `highlights` in [-100..100]: negative recovers bright highlights; positive boosts highlights
 */
export function applyHdrToneMapToRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  hdr: number,
  shadows: number,
  highlights: number,
  precomputedBase?: HdrLuminanceBase | null
): void {
  if (width <= 0 || height <= 0) return;
  const hdrAmt = clamp(hdr, 0, 100) / 100;
  const shadAmt = clamp(shadows, -100, 100) / 100;
  const highAmt = clamp(highlights, -100, 100) / 100;
  if (hdrAmt === 0 && shadAmt === 0 && highAmt === 0) return;

  const n = width * height;
  if (data.length < n * 4) return;

  // Reuse cached luminance + guided-filter base when dimensions match
  const { lum, base } =
    precomputedBase &&
    precomputedBase.width === width &&
    precomputedBase.height === height &&
    precomputedBase.lum.length === n &&
    precomputedBase.base.length === n
      ? precomputedBase
      : computeHdrLuminanceBase(data, width, height);

  // Combine explicit shadow/highlight controls with gentle automatic dynamic-range recovery from HDR
  const effShadow = clamp(shadAmt + hdrAmt * 0.45, -1, 1.35);
  const effHighlight = clamp(highAmt - hdrAmt * 0.4, -1.35, 1);
  const detailBoost = 1 + hdrAmt * 1.45;
  const vibranceBoost = hdrAmt * 0.18;
  const inv255 = 1 / 255;

  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const L = lum[p];
    if (L <= 1e-4) continue; // Keep pure black clean and noise-free

    const B = base[p];
    const D = L - B;

    // Smooth tonal masks anchored to regional base illumination so local texture inside shadows/highlights survives
    const oneMinusB = 1 - B;
    const wShadow = oneMinusB * oneMinusB;
    const wHighlight = B * B;

    let deltaShadow = 0;
    if (effShadow > 0) {
      deltaShadow = effShadow * 0.55 * wShadow * HDR_SHADOW_POW_LUT[(B * HDR_LUT_SIZE + 0.5) | 0];
    } else if (effShadow < 0) {
      deltaShadow = effShadow * 0.55 * wShadow * B;
    }

    let deltaHighlight = 0;
    if (effHighlight < 0) {
      deltaHighlight =
        effHighlight * 0.55 * wHighlight * HDR_HIGHLIGHT_POW_LUT[(oneMinusB * HDR_LUT_SIZE + 0.5) | 0];
    } else if (effHighlight > 0) {
      deltaHighlight = effHighlight * 0.55 * wHighlight * oneMinusB;
    }

    const mappedBase = clamp(B + deltaShadow + deltaHighlight, 0, 1);

    // Boost local micro-detail with soft rolloff near black/white to avoid clipping or shadow noise
    const edgeGuard = 0.35 + 0.65 * HDR_EDGE_SIN_LUT[(mappedBase * HDR_LUT_SIZE + 0.5) | 0];
    const effectiveDetailGain = 1 + (detailBoost - 1) * edgeGuard;
    const targetL = clamp(mappedBase + D * effectiveDetailGain, 0, 1);

    // Reconstruct hue-preserving RGB with gentle saturation guard on large luminance lifts
    const r = data[i] * inv255;
    const g = data[i + 1] * inv255;
    const b = data[i + 2] * inv255;
    const ratio = targetL / L;
    const deltaL = targetL - L;
    const scaleMix = ratio > 1.8 ? 0.72 : 0.88;

    let nr = r * ratio * scaleMix + (r + deltaL) * (1 - scaleMix);
    let ng = g * ratio * scaleMix + (g + deltaL) * (1 - scaleMix);
    let nb = b * ratio * scaleMix + (b + deltaL) * (1 - scaleMix);

    // Subtle vibrance compensation for HDR tone-compression (protects already-vivid pixels)
    if (vibranceBoost > 0) {
      const cMax = nr > ng ? (nr > nb ? nr : nb) : ng > nb ? ng : nb;
      const cMin = nr < ng ? (nr < nb ? nr : nb) : ng < nb ? ng : nb;
      const sat = cMax > 1e-4 ? (cMax - cMin) / cMax : 0;
      const vib = 1 + vibranceBoost * (1 - sat * 0.65);
      const nl = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
      nr = nl + (nr - nl) * vib;
      ng = nl + (ng - nl) * vib;
      nb = nl + (nb - nl) * vib;
    }

    data[i] = nr <= 0 ? 0 : nr >= 1 ? 255 : (nr * 255 + 0.5) | 0;
    data[i + 1] = ng <= 0 ? 0 : ng >= 1 ? 255 : (ng * 255 + 0.5) | 0;
    data[i + 2] = nb <= 0 ? 0 : nb >= 1 ? 255 : (nb * 255 + 0.5) | 0;
  }
}

/**
 * Pixel-accurate brightness, contrast, and Rec. 709 saturation pass on RGBA data.
 * Mutates `data` in place; no-op when all three values are 0.
 *
 * Matches standard linear semantics:
 *   brightness in [-100..100] -> factor = 1 + brightness / 100
 *   contrast   in [-100..100] -> factor = 1 + contrast / 100 (centered at 128)
 *   saturation in [-100..100] -> factor = 1 + saturation / 100 (Rec. 709 luma)
 */
export function applyToneAdjustmentsToRgba(
  data: Uint8ClampedArray,
  brightness: number,
  contrast: number,
  saturation: number
): void {
  if (brightness === 0 && contrast === 0 && saturation === 0) return;

  const bFactor = 1 + clamp(brightness, -100, 100) / 100;
  const cFactor = 1 + clamp(contrast, -100, 100) / 100;
  const sFactor = 1 + clamp(saturation, -100, 100) / 100;
  const applySat = saturation !== 0;

  // Precompute 256-entry LUT for brightness + contrast
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const b = i * bFactor;
    const c = (b - 128) * cFactor + 128;
    lut[i] = c <= 0 ? 0 : c >= 255 ? 255 : Math.round(c);
  }

  for (let i = 0; i < data.length; i += 4) {
    let r = lut[data[i]];
    let g = lut[data[i + 1]];
    let b = lut[data[i + 2]];

    if (applySat) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = luma + (r - luma) * sFactor;
      g = luma + (g - luma) * sFactor;
      b = luma + (b - luma) * sFactor;
    }

    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}

function hashGrid01(gx: number, gy: number, salt: number): number {
  let h = (gx * 374761393 + gy * 668265263 + salt * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Exact flat-top axial hexagon mosaic filter in O(N) time via cube-coordinate rounding.
 */
function applyHexCellsFilter(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  scale: number,
  outline: number
): void {
  const n = width * height;
  const minDim = Math.max(16, Math.min(width, height));
  const radius = Math.max(3.5, minDim * (0.009 + (clamp(scale, 1, 100) / 100) * 0.068));
  const invR = 1 / radius;
  const SQRT3 = 1.7320508075688772;
  const inv3 = 1 / 3;
  const twoThirds = 2 / 3;
  const sqrt3Over3 = SQRT3 / 3;

  const qMax = Math.ceil((width * twoThirds) * invR) + 3;
  const rMin = -Math.ceil((width * inv3) * invR) - 3;
  const rMax = Math.ceil((height * sqrt3Over3) * invR) + 3;
  const qSpan = qMax + 4;
  const rSpan = rMax - rMin + 4;
  const totalCells = qSpan * rSpan;

  const cellIdx = new Int32Array(n);
  const edgeMetric = outline > 0 ? new Float32Array(n) : null;
  const sumR = new Float64Array(totalCells);
  const sumG = new Float64Array(totalCells);
  const sumB = new Float64Array(totalCells);
  const counts = new Uint32Array(totalCells);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const fq = (twoThirds * x) * invR;
      const fr = (-inv3 * x + sqrt3Over3 * y) * invR;
      const fs = -fq - fr;

      let rq = Math.round(fq);
      let rr = Math.round(fr);
      let rs = Math.round(fs);

      const dq = Math.abs(rq - fq);
      const dr = Math.abs(rr - fr);
      const ds = Math.abs(rs - fs);

      if (dq > dr && dq > ds) {
        rq = -rr - rs;
      } else if (dr > ds) {
        rr = -rq - rs;
      } else {
        rs = -rq - rr;
      }

      const id = (rq + 2) * rSpan + (rr - rMin + 2);
      const p = row + x;
      cellIdx[p] = id;
      const o = p * 4;
      sumR[id] += data[o];
      sumG[id] += data[o + 1];
      sumB[id] += data[o + 2];
      counts[id]++;

      if (edgeMetric) {
        // Exact cube-coordinate border proximity: max pairwise |diff| reaches 1.0 right on hex edges
        const aq = fq - rq;
        const ar = fr - rr;
        const as = fs - rs;
        const d1 = Math.abs(aq - ar);
        const d2 = Math.abs(ar - as);
        const d3 = Math.abs(as - aq);
        edgeMetric[p] = d1 > d2 ? (d1 > d3 ? d1 : d3) : d2 > d3 ? d2 : d3;
      }
    }
  }

  const outAmt = clamp(outline, 0, 100) / 100;
  const edgeThreshold = 1 - Math.min(0.24, Math.max(1.25 / radius, 0.055 + outAmt * 0.08));

  for (let p = 0; p < n; p++) {
    const id = cellIdx[p];
    const cnt = counts[id] || 1;
    let r = sumR[id] / cnt;
    let g = sumG[id] / cnt;
    let b = sumB[id] / cnt;

    if (edgeMetric && outAmt > 0 && edgeMetric[p] > edgeThreshold) {
      const t = clamp((edgeMetric[p] - edgeThreshold) / Math.max(1e-4, 1 - edgeThreshold), 0, 1);
      const dark = 1 - t * outAmt * 0.72;
      r *= dark;
      g *= dark;
      b *= dark;
    }

    const o = p * 4;
    data[o] = r <= 0 ? 0 : r >= 255 ? 255 : (r + 0.5) | 0;
    data[o + 1] = g <= 0 ? 0 : g >= 255 ? 255 : (g + 0.5) | 0;
    data[o + 2] = b <= 0 ? 0 : b >= 255 ? 255 : (b + 0.5) | 0;
  }
}

/**
 * Fast O(N) 3x3 jittered-grid Voronoi polygon facet filter with optional edge seams.
 */
function applyVoronoiFacetsFilter(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  scale: number,
  outline: number
): void {
  const n = width * height;
  const minDim = Math.max(16, Math.min(width, height));
  const cellSize = Math.max(6, Math.round(minDim * (0.015 + (clamp(scale, 1, 100) / 100) * 0.095)));
  const cols = Math.max(2, Math.ceil(width / cellSize));
  const rows = Math.max(2, Math.ceil(height / cellSize));
  const totalCells = cols * rows;

  const seedX = new Float32Array(totalCells);
  const seedY = new Float32Array(totalCells);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const idx = gy * cols + gx;
      seedX[idx] = (gx + 0.14 + hashGrid01(gx, gy, 17) * 0.72) * cellSize;
      seedY[idx] = (gy + 0.14 + hashGrid01(gx, gy, 53) * 0.72) * cellSize;
    }
  }

  const cellIdx = new Int32Array(n);
  const borderDist = outline > 0 ? new Float32Array(n) : null;
  const sumR = new Float64Array(totalCells);
  const sumG = new Float64Array(totalCells);
  const sumB = new Float64Array(totalCells);
  const counts = new Uint32Array(totalCells);

  for (let y = 0; y < height; y++) {
    const gy = Math.min(rows - 1, Math.floor(y / cellSize));
    const gy0 = gy > 0 ? gy - 1 : 0;
    const gy1 = gy + 1 < rows ? gy + 1 : rows - 1;
    const row = y * width;

    for (let x = 0; x < width; x++) {
      const gx = Math.min(cols - 1, Math.floor(x / cellSize));
      const gx0 = gx > 0 ? gx - 1 : 0;
      const gx1 = gx + 1 < cols ? gx + 1 : cols - 1;

      let bestId = 0;
      let d1 = Infinity;
      let d2 = Infinity;

      for (let ny = gy0; ny <= gy1; ny++) {
        const nRow = ny * cols;
        for (let nx = gx0; nx <= gx1; nx++) {
          const cid = nRow + nx;
          const dx = x - seedX[cid];
          const dy = y - seedY[cid];
          const d = dx * dx + dy * dy;
          if (d < d1) {
            d2 = d1;
            d1 = d;
            bestId = cid;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }

      const p = row + x;
      cellIdx[p] = bestId;
      const o = p * 4;
      sumR[bestId] += data[o];
      sumG[bestId] += data[o + 1];
      sumB[bestId] += data[o + 2];
      counts[bestId]++;

      if (borderDist) {
        borderDist[p] = Math.sqrt(d2) - Math.sqrt(d1);
      }
    }
  }

  const outAmt = clamp(outline, 0, 100) / 100;
  const linePx = Math.max(1.1, cellSize * (0.04 + outAmt * 0.065));

  for (let p = 0; p < n; p++) {
    const id = cellIdx[p];
    const cnt = counts[id] || 1;
    let r = sumR[id] / cnt;
    let g = sumG[id] / cnt;
    let b = sumB[id] / cnt;

    if (borderDist && outAmt > 0 && borderDist[p] < linePx) {
      const t = clamp(1 - borderDist[p] / linePx, 0, 1);
      const dark = 1 - t * outAmt * 0.72;
      r *= dark;
      g *= dark;
      b *= dark;
    }

    const o = p * 4;
    data[o] = r <= 0 ? 0 : r >= 255 ? 255 : (r + 0.5) | 0;
    data[o + 1] = g <= 0 ? 0 : g >= 255 ? 255 : (g + 0.5) | 0;
    data[o + 2] = b <= 0 ? 0 : b >= 255 ? 255 : (b + 0.5) | 0;
  }
}

/**
 * Tonal posterization filter with gentle pre-smoothing so flat bands stay clean.
 */
function applyPosterizeFilter(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  scale: number
): void {
  const n = width * height;
  // scale 1 -> 12 levels (subtle), scale 100 -> 2 levels (high-contrast graphic)
  const levels = Math.max(2, Math.min(12, Math.round(12 - (clamp(scale, 1, 100) / 100) * 10)));
  const blurRad = scale >= 35 ? Math.max(1, Math.round((scale / 100) * 2.5)) : 0;

  if (blurRad > 0 && width >= 4 && height >= 4) {
    const ch = new Float32Array(n);
    const tmp = new Float32Array(n);
    const dst = new Float32Array(n);
    for (let c = 0; c < 3; c++) {
      for (let p = 0, i = c; p < n; p++, i += 4) ch[p] = data[i];
      boxBlurFloatInto(ch, width, height, blurRad, tmp, dst);
      for (let p = 0, i = c; p < n; p++, i += 4) {
        data[i] = dst[p] <= 0 ? 0 : dst[p] >= 255 ? 255 : (dst[p] + 0.5) | 0;
      }
    }
  }

  const step = 255 / (levels - 1);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = Math.round(Math.round((v / 255) * (levels - 1)) * step);
  }
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
}

/**
 * Exact O(N) 4-quadrant Kuwahara edge-preserving painterly filter via integral images.
 */
function applyKuwaharaFilter(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  scale: number
): void {
  const rad = Math.max(2, Math.min(10, Math.round(2 + (clamp(scale, 1, 100) / 100) * 8)));
  const stride = width + 1;
  const satSize = stride * (height + 1);

  const satR = new Float64Array(satSize);
  const satG = new Float64Array(satSize);
  const satB = new Float64Array(satSize);
  const satL = new Float64Array(satSize);
  const satL2 = new Float64Array(satSize);

  for (let y = 0; y < height; y++) {
    let rowR = 0, rowG = 0, rowB = 0, rowL = 0, rowL2 = 0;
    const prevOff = y * stride;
    const curOff = (y + 1) * stride;
    const imgRow = y * width;
    for (let x = 0; x < width; x++) {
      const o = (imgRow + x) * 4;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      rowR += r;
      rowG += g;
      rowB += b;
      rowL += l;
      rowL2 += l * l;
      const ci = curOff + x + 1;
      const pi = prevOff + x + 1;
      satR[ci] = satR[pi] + rowR;
      satG[ci] = satG[pi] + rowG;
      satB[ci] = satB[pi] + rowB;
      satL[ci] = satL[pi] + rowL;
      satL2[ci] = satL2[pi] + rowL2;
    }
  }

  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    const yTop = y - rad > 0 ? y - rad : 0;
    const yBot = y + rad < height - 1 ? y + rad : height - 1;
    const imgRow = y * width;
    for (let x = 0; x < width; x++) {
      const xLeft = x - rad > 0 ? x - rad : 0;
      const xRight = x + rad < width - 1 ? x + rad : width - 1;

      let bestVar = Infinity;
      let bestR = 0, bestG = 0, bestB = 0;

      // 4 overlapping quadrants sharing center pixel (x, y)
      for (let q = 0; q < 4; q++) {
        const qx0 = (q & 1) === 0 ? xLeft : x;
        const qx1 = (q & 1) === 0 ? x : xRight;
        const qy0 = q < 2 ? yTop : y;
        const qy1 = q < 2 ? y : yBot;

        const cnt = (qx1 - qx0 + 1) * (qy1 - qy0 + 1);
        const i00 = qy0 * stride + qx0;
        const i10 = qy0 * stride + (qx1 + 1);
        const i01 = (qy1 + 1) * stride + qx0;
        const i11 = (qy1 + 1) * stride + (qx1 + 1);

        const sumL = satL[i11] - satL[i10] - satL[i01] + satL[i00];
        const sumL2 = satL2[i11] - satL2[i10] - satL2[i01] + satL2[i00];
        const meanL = sumL / cnt;
        const variance = sumL2 / cnt - meanL * meanL;

        if (variance < bestVar) {
          bestVar = variance;
          bestR = (satR[i11] - satR[i10] - satR[i01] + satR[i00]) / cnt;
          bestG = (satG[i11] - satG[i10] - satG[i01] + satG[i00]) / cnt;
          bestB = (satB[i11] - satB[i10] - satB[i01] + satB[i00]) / cnt;
        }
      }

      const o = (imgRow + x) * 4;
      out[o] = bestR <= 0 ? 0 : bestR >= 255 ? 255 : (bestR + 0.5) | 0;
      out[o + 1] = bestG <= 0 ? 0 : bestG >= 255 ? 255 : (bestG + 0.5) | 0;
      out[o + 2] = bestB <= 0 ? 0 : bestB >= 255 ? 255 : (bestB + 0.5) | 0;
      out[o + 3] = data[o + 3];
    }
  }

  data.set(out);
}

/**
 * Applies the selected geometric / painterly stylize filter to RGBA pixel data in-place.
 * No-op when `mode === 'none'`.
 */
export function applyStylizeFilterToRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  mode: ImageStylizeMode,
  scale: number,
  outline: number
): void {
  if (mode === 'none' || width <= 0 || height <= 0 || data.length < width * height * 4) return;
  if (mode === 'hex-cells') {
    applyHexCellsFilter(data, width, height, scale, outline);
  } else if (mode === 'voronoi-facets') {
    applyVoronoiFacetsFilter(data, width, height, scale, outline);
  } else if (mode === 'posterize') {
    applyPosterizeFilter(data, width, height, scale);
  } else if (mode === 'kuwahara') {
    applyKuwaharaFilter(data, width, height, scale);
  }
}

/**
 * Renders only the geometric oriented/flipped/straightened preview onto `targetCanvas`
 * (without HDR or tone adjustments) so interactive modals can cache the base pixels
 * and re-apply tone/HDR sliders without re-sampling the full-resolution source image.
 */
export function renderOrientedGeometryToCanvas(
  source: CanvasImageSource,
  rawWidth: number,
  rawHeight: number,
  targetCanvas: HTMLCanvasElement,
  transforms: Pick<ImageTransforms, 'rotate90' | 'straightenDeg' | 'flipX' | 'flipY'>,
  maxPreviewDim = 1000
): { width: number; height: number; baseWidth: number; baseHeight: number } {
  const oriented = getOrientedDimensions(rawWidth, rawHeight, transforms.rotate90);
  const preview = fitWithinDim(oriented.width, oriented.height, maxPreviewDim);

  if (targetCanvas.width !== preview.width) targetCanvas.width = preview.width;
  if (targetCanvas.height !== preview.height) targetCanvas.height = preview.height;

  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      width: preview.width,
      height: preview.height,
      baseWidth: oriented.width,
      baseHeight: oriented.height,
    };
  }

  const fillScale = computeStraightenFillScale(
    oriented.width,
    oriented.height,
    transforms.straightenDeg
  );
  const scaleX = preview.width / oriented.width;
  const scaleY = preview.height / oriented.height;

  ctx.save();
  ctx.clearRect(0, 0, preview.width, preview.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.scale(scaleX, scaleY);
  ctx.translate(oriented.width / 2, oriented.height / 2);
  ctx.scale(fillScale, fillScale);
  if (transforms.straightenDeg !== 0) {
    ctx.rotate((transforms.straightenDeg * Math.PI) / 180);
  }
  if (transforms.flipX || transforms.flipY) {
    ctx.scale(transforms.flipX ? -1 : 1, transforms.flipY ? -1 : 1);
  }
  if (transforms.rotate90 !== 0) {
    ctx.rotate((transforms.rotate90 * Math.PI) / 180);
  }
  ctx.drawImage(source, -rawWidth / 2, -rawHeight / 2, rawWidth, rawHeight);
  ctx.restore();

  return {
    width: preview.width,
    height: preview.height,
    baseWidth: oriented.width,
    baseHeight: oriented.height,
  };
}

/**
 * Renders the full uncropped oriented/flipped/straightened/tone-adjusted preview
 * onto a canvas (used inside the interactive Crop & Edit modal).
 */
export function renderOrientedPreviewToCanvas(
  source: CanvasImageSource,
  rawWidth: number,
  rawHeight: number,
  targetCanvas: HTMLCanvasElement,
  transforms: ImageTransforms,
  maxPreviewDim = 1000
): { width: number; height: number; baseWidth: number; baseHeight: number } {
  const dims = renderOrientedGeometryToCanvas(
    source,
    rawWidth,
    rawHeight,
    targetCanvas,
    transforms,
    maxPreviewDim
  );
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (ctx && (hasToneAdjustments(transforms) || hasStylizeFilter(transforms))) {
    const imgData = ctx.getImageData(0, 0, dims.width, dims.height);
    if (hasHdrAdjustments(transforms)) {
      applyHdrToneMapToRgba(
        imgData.data,
        dims.width,
        dims.height,
        transforms.hdr,
        transforms.shadows,
        transforms.highlights
      );
    }
    if (hasToneAdjustments(transforms)) {
      applyToneAdjustmentsToRgba(
        imgData.data,
        transforms.brightness,
        transforms.contrast,
        transforms.saturation
      );
    }
    if (hasStylizeFilter(transforms)) {
      applyStylizeFilterToRgba(
        imgData.data,
        dims.width,
        dims.height,
        transforms.stylizeMode,
        transforms.stylizeScale,
        transforms.stylizeOutline
      );
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return dims;
}

/**
 * Renders the final cropped + rotated + flipped + straightened + tone-adjusted
 * image onto `targetCanvas`, constrained to `maxDimension` (pass `Infinity` for
 * full native resolution).
 */
export function renderTransformedImageToCanvas(
  source: CanvasImageSource,
  rawWidth: number,
  rawHeight: number,
  targetCanvas: HTMLCanvasElement,
  transforms: ImageTransforms,
  maxDimension: number
): TransformedDimensions {
  const dims = getTransformedDimensions(rawWidth, rawHeight, transforms, maxDimension);
  const crop = clampCropRect(transforms.crop);

  if (targetCanvas.width !== dims.workingWidth) targetCanvas.width = dims.workingWidth;
  if (targetCanvas.height !== dims.workingHeight) targetCanvas.height = dims.workingHeight;

  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return dims;

  // Fast path: untouched transforms match the exact legacy ctx.drawImage call
  if (isDefaultImageTransforms(transforms)) {
    ctx.drawImage(source, 0, 0, dims.workingWidth, dims.workingHeight);
    return dims;
  }

  const fillScale = computeStraightenFillScale(
    dims.baseWidth,
    dims.baseHeight,
    transforms.straightenDeg
  );
  const scaleX = dims.workingWidth / (dims.baseWidth * crop.width);
  const scaleY = dims.workingHeight / (dims.baseHeight * crop.height);

  ctx.save();
  ctx.clearRect(0, 0, dims.workingWidth, dims.workingHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.scale(scaleX, scaleY);
  ctx.translate(-crop.x * dims.baseWidth, -crop.y * dims.baseHeight);
  ctx.translate(dims.baseWidth / 2, dims.baseHeight / 2);
  ctx.scale(fillScale, fillScale);
  if (transforms.straightenDeg !== 0) {
    ctx.rotate((transforms.straightenDeg * Math.PI) / 180);
  }
  if (transforms.flipX || transforms.flipY) {
    ctx.scale(transforms.flipX ? -1 : 1, transforms.flipY ? -1 : 1);
  }
  if (transforms.rotate90 !== 0) {
    ctx.rotate((transforms.rotate90 * Math.PI) / 180);
  }
  ctx.drawImage(source, -rawWidth / 2, -rawHeight / 2, rawWidth, rawHeight);
  ctx.restore();

  if (hasToneAdjustments(transforms) || hasStylizeFilter(transforms)) {
    const imgData = ctx.getImageData(0, 0, dims.workingWidth, dims.workingHeight);
    if (hasHdrAdjustments(transforms)) {
      applyHdrToneMapToRgba(
        imgData.data,
        dims.workingWidth,
        dims.workingHeight,
        transforms.hdr,
        transforms.shadows,
        transforms.highlights
      );
    }
    if (hasToneAdjustments(transforms)) {
      applyToneAdjustmentsToRgba(
        imgData.data,
        transforms.brightness,
        transforms.contrast,
        transforms.saturation
      );
    }
    if (hasStylizeFilter(transforms)) {
      applyStylizeFilterToRgba(
        imgData.data,
        dims.workingWidth,
        dims.workingHeight,
        transforms.stylizeMode,
        transforms.stylizeScale,
        transforms.stylizeOutline
      );
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return dims;
}

/** Short human-readable summary of active image edits for badges and announcements. */
export function summarizeImageTransforms(t: ImageTransforms): string | null {
  const parts: string[] = [];
  if (!isDefaultCrop(t.crop)) parts.push('Cropped');
  if (t.rotate90 !== 0) parts.push(`${t.rotate90}°`);
  if (Math.abs(t.straightenDeg) >= 0.1) {
    parts.push(`${t.straightenDeg > 0 ? '+' : ''}${t.straightenDeg.toFixed(1)}°`);
  }
  if (t.flipX && t.flipY) parts.push('Flipped H/V');
  else if (t.flipX) parts.push('Flipped H');
  else if (t.flipY) parts.push('Flipped V');
  if (t.hdr > 0) parts.push('HDR');
  if (
    t.shadows !== 0 ||
    t.highlights !== 0 ||
    t.brightness !== 0 ||
    t.contrast !== 0 ||
    t.saturation !== 0
  ) {
    parts.push('Tone');
  }
  if (t.stylizeMode !== 'none') {
    const label = IMAGE_STYLIZE_OPTIONS.find((opt) => opt.id === t.stylizeMode)?.shortLabel;
    if (label) parts.push(label);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
