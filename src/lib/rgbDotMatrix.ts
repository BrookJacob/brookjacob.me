/**
 * Pure RGB Dot Matrix Engine
 *
 * Clean TypeScript port of `RGB Dot Matrix/main.py` with zero mutable
 * module-level globals. Fixes the legacy script's core bottlenecks and quirks:
 *   1. O(1) cell/quadrant averaging via Float64Array 2D summed-area tables.
 *   2. Per-cell average sampling by default (with optional center-pixel toggle).
 *   3. Sub-pixel Float32Array positions and radii (no ceil/round quantization).
 *   4. Default minRadius = 0 so pure black regions produce zero dots.
 *   5. Spacing-aware overlap clamping + intra-cell separation math.
 *   6. Optimal 24-permutation distinct-quadrant sub-sample assignment that
 *      consistently honors scaleFactor (never piling onto the cell center).
 *   7. Geometry-driven plate rendering (never reading R/G/B color channels),
 *      physical DPI print layout, registration marks, and vector SVG export.
 */

export type DotShape = 'circle' | 'square';
export type DotBlendMode = 'source-over' | 'additive';
export type DotSamplingMode = 'cell-average' | 'center-pixel';
export type DotViewMode = 'composite' | 'r' | 'g' | 'b' | 'plates';
export type PlatePolarity = 'positive' | 'negative';
export type PhysicalUnit = 'in' | 'mm';
export type ChannelKey = 'r' | 'g' | 'b';

export interface RgbDotMatrixParams {
  gridSpacing: number;
  scaleFactor: number;
  minRadius: number;
  maxRadius: number;
  allowOverlap: boolean;
  gamma: number;
  dotShape: DotShape;
  samplingMode: DotSamplingMode;
  subsampleEnabled: boolean;
  alphaEnabled: boolean;
  opacityPercent: number;
  blendMode: DotBlendMode;
}

export type DotGeometryParams = Pick<
  RgbDotMatrixParams,
  | 'gridSpacing'
  | 'scaleFactor'
  | 'minRadius'
  | 'maxRadius'
  | 'allowOverlap'
  | 'gamma'
  | 'dotShape'
  | 'samplingMode'
  | 'subsampleEnabled'
>;

export const DEFAULT_RGB_DOT_MATRIX_PARAMS: RgbDotMatrixParams = {
  gridSpacing: 20,
  scaleFactor: 0.8,
  minRadius: 0,
  maxRadius: 4,
  allowOverlap: false,
  gamma: 1.8,
  dotShape: 'circle',
  samplingMode: 'cell-average',
  subsampleEnabled: false,
  alphaEnabled: false,
  opacityPercent: 80,
  blendMode: 'source-over',
};

export const RGB_DOT_MATRIX_LIMITS = {
  gridSpacingMin: 5,
  gridSpacingMax: 100,
  scaleFactorMin: 0.01,
  scaleFactorMax: 1.0,
  minRadiusMin: 0,
  maxRadiusMin: 0.5,
  maxRadiusHardMax: 50,
  gammaMin: 0.1,
  gammaMax: 5.0,
  opacityMin: 0,
  opacityMax: 100,
} as const;

export interface DotChannelGeometry {
  x: Float32Array;
  y: Float32Array;
  radius: Float32Array;
}

export interface DotMatrixResult {
  width: number;
  height: number;
  cellCount: number;
  activeDotCount: number;
  gridSpacing: number;
  dotShape: DotShape;
  r: DotChannelGeometry;
  g: DotChannelGeometry;
  b: DotChannelGeometry;
}

export interface IntegralRgb {
  width: number;
  height: number;
  stride: number;
  sumR: Float64Array;
  sumG: Float64Array;
  sumB: Float64Array;
}

export interface PrintLayoutSpec {
  srcWidth: number;
  srcHeight: number;
  physicalWidth: number;
  unit: PhysicalUnit;
  dpi: number;
  registrationMarks: boolean;
  marginValue: number; // in `unit` (e.g., 0.5 in or 12 mm)
}

export interface RegistrationMarkPoint {
  x: number;
  y: number;
  kind: 'corner' | 'edge';
}

export interface PrintLayout {
  unit: PhysicalUnit;
  dpi: number;
  physicalWidthIn: number;
  physicalHeightIn: number;
  totalWidthIn: number;
  totalHeightIn: number;
  totalWidthUnit: number;
  totalHeightUnit: number;
  artWidthPx: number;
  artHeightPx: number;
  canvasWidthPx: number;
  canvasHeightPx: number;
  marginPx: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  strokeWidthPx: number;
  markRadiusPx: number;
  fontSizePx: number;
  registrationMarks: boolean;
  marks: RegistrationMarkPoint[];
  footerY: number;
}

export interface CompositeRenderOptions {
  alphaEnabled: boolean;
  opacityPercent: number;
  blendMode: DotBlendMode;
  /** Optional reusable per-channel canvas pool scoped to the caller instance. */
  layerPool?: {
    r: HTMLCanvasElement;
    g: HTMLCanvasElement;
    b: HTMLCanvasElement;
  };
  layout?: PrintLayout;
}

export interface PlateRenderOptions {
  polarity: PlatePolarity;
  layout?: PrintLayout;
  channelLabel?: string;
}

export const CHANNEL_META: Record<ChannelKey, { label: string; plateName: string; color: string }> = {
  r: { label: 'Red', plateName: 'RED', color: '#ff0000' },
  g: { label: 'Green', plateName: 'GREEN', color: '#00ff00' },
  b: { label: 'Blue', plateName: 'BLUE', color: '#0000ff' },
};

const QUADRANT_ORDER = [0, 1, 2, 3] as const; // tl, tr, bl, br

// Precompute all 4 * 3 * 2 = 24 distinct (qR, qG, qB) permutations deterministically.
const DISTINCT_QUADRANT_PERMUTATIONS: ReadonlyArray<readonly [number, number, number]> = (() => {
  const perms: Array<[number, number, number]> = [];
  for (const r of QUADRANT_ORDER) {
    for (const g of QUADRANT_ORDER) {
      if (g === r) continue;
      for (const b of QUADRANT_ORDER) {
        if (b === r || b === g) continue;
        perms.push([r, g, b]);
      }
    }
  }
  return perms;
})();

/** Round-half-to-even (Python 3 `round()` parity) for deterministic sub-box boundaries. */
export function pyRound(value: number): number {
  const floor = Math.floor(value);
  const frac = value - floor;
  if (frac < 0.5) return floor;
  if (frac > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Compute the safe max dot radius cap when overlap guarding is active. */
export function getMaxRadiusCap(gridSpacing: number, allowOverlap: boolean): number {
  if (allowOverlap) return RGB_DOT_MATRIX_LIMITS.maxRadiusHardMax;
  return Math.max(RGB_DOT_MATRIX_LIMITS.maxRadiusMin, gridSpacing / 2);
}

/** Clamp min/max dot radii consistently relative to gridSpacing and allowOverlap. */
export function clampRadiusParams(
  gridSpacing: number,
  minRadius: number,
  maxRadius: number,
  allowOverlap: boolean
): { minRadius: number; maxRadius: number; maxCap: number } {
  const safeSpacing = Math.max(
    RGB_DOT_MATRIX_LIMITS.gridSpacingMin,
    Math.min(RGB_DOT_MATRIX_LIMITS.gridSpacingMax, Math.round(gridSpacing))
  );
  const maxCap = getMaxRadiusCap(safeSpacing, allowOverlap);
  const clampedMax = Math.max(RGB_DOT_MATRIX_LIMITS.maxRadiusMin, Math.min(maxCap, maxRadius));
  const clampedMin = Math.max(RGB_DOT_MATRIX_LIMITS.minRadiusMin, Math.min(clampedMax, minRadius));
  return { minRadius: clampedMin, maxRadius: clampedMax, maxCap };
}

/** Minimum center-to-center distance between any two channels inside a cell. */
export function getMinIntraCellSeparation(
  gridSpacing: number,
  scaleFactor: number,
  subsampleEnabled: boolean
): number {
  const baseDistance = subsampleEnabled ? gridSpacing * 0.5 : gridSpacing;
  return baseDistance * Math.max(0, scaleFactor);
}

/** Sub-pixel gamma-mapped dot radius; returns exact 0 when minRadius === 0 and channel === 0. */
export function calculateDotRadius(
  channelValue: number,
  minRadius: number,
  maxRadius: number,
  gamma: number
): number {
  const clamped = Math.max(0, Math.min(255, channelValue));
  if (maxRadius <= 0) return 0;
  if (maxRadius <= minRadius) return Math.max(0, minRadius);

  const normalized = clamped / 255;
  if (normalized === 0) return Math.max(0, minRadius);

  const safeGamma = Number.isFinite(gamma) && gamma > 0 ? gamma : 1;
  const corrected = safeGamma === 1 ? normalized : Math.pow(normalized, safeGamma);
  return Math.max(0, minRadius + corrected * (maxRadius - minRadius));
}

/**
 * Build an overflow-free Float64Array 2D summed-area table for RGBA pixels.
 * Enables O(1) exact mean RGB queries for any rectangular cell or quadrant.
 */
export function buildIntegralRgb(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): IntegralRgb {
  const stride = width + 1;
  const len = stride * (height + 1);
  const sumR = new Float64Array(len);
  const sumG = new Float64Array(len);
  const sumB = new Float64Array(len);

  for (let y = 0; y < height; y++) {
    let rowR = 0;
    let rowG = 0;
    let rowB = 0;
    const prevRowOff = y * stride;
    const curRowOff = (y + 1) * stride;
    const pxRowOff = y * width * 4;

    for (let x = 0; x < width; x++) {
      const i = pxRowOff + x * 4;
      rowR += pixels[i];
      rowG += pixels[i + 1];
      rowB += pixels[i + 2];

      const idx = curRowOff + x + 1;
      const aboveIdx = prevRowOff + x + 1;
      sumR[idx] = sumR[aboveIdx] + rowR;
      sumG[idx] = sumG[aboveIdx] + rowG;
      sumB[idx] = sumB[aboveIdx] + rowB;
    }
  }

  return { width, height, stride, sumR, sumG, sumB };
}

/** Query exact average [r, g, b] inside half-open integer box [left, right) × [top, bottom) in O(1). */
export function queryRectAverage(
  integral: IntegralRgb,
  left: number,
  top: number,
  right: number,
  bottom: number
): [number, number, number] {
  const x0 = Math.max(0, Math.min(integral.width, pyRound(left)));
  const y0 = Math.max(0, Math.min(integral.height, pyRound(top)));
  const x1 = Math.max(0, Math.min(integral.width, pyRound(right)));
  const y1 = Math.max(0, Math.min(integral.height, pyRound(bottom)));

  if (x1 <= x0 || y1 <= y0) {
    return [0, 0, 0];
  }

  const area = (x1 - x0) * (y1 - y0);
  const s = integral.stride;
  const br = y1 * s + x1;
  const tr = y0 * s + x1;
  const bl = y1 * s + x0;
  const tl = y0 * s + x0;

  return [
    (integral.sumR[br] - integral.sumR[tr] - integral.sumR[bl] + integral.sumR[tl]) / area,
    (integral.sumG[br] - integral.sumG[tr] - integral.sumG[bl] + integral.sumG[tl]) / area,
    (integral.sumB[br] - integral.sumB[tr] - integral.sumB[bl] + integral.sumB[tl]) / area,
  ];
}

/**
 * Optimal assignment of R, G, and B channels to 3 distinct quadrants among
 * [tl, tr, bl, br], maximizing total channel excess `c - 0.5 * (other1 + other2)`.
 * Deterministic tie-breaking follows fixed quadrant order.
 */
export function assignOptimalQuadrants(
  quadAverages: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ]
): [number, number, number] {
  const scoreR: [number, number, number, number] = [0, 0, 0, 0];
  const scoreG: [number, number, number, number] = [0, 0, 0, 0];
  const scoreB: [number, number, number, number] = [0, 0, 0, 0];

  for (let q = 0; q < 4; q++) {
    const [r, g, b] = quadAverages[q];
    scoreR[q] = r - 0.5 * (g + b);
    scoreG[q] = g - 0.5 * (r + b);
    scoreB[q] = b - 0.5 * (r + g);
  }

  let bestScore = -Infinity;
  let bestPerm: readonly [number, number, number] = DISTINCT_QUADRANT_PERMUTATIONS[0];

  for (let i = 0; i < DISTINCT_QUADRANT_PERMUTATIONS.length; i++) {
    const perm = DISTINCT_QUADRANT_PERMUTATIONS[i];
    const total = scoreR[perm[0]] + scoreG[perm[1]] + scoreB[perm[2]];
    if (total > bestScore) {
      bestScore = total;
      bestPerm = perm;
    }
  }

  return [bestPerm[0], bestPerm[1], bestPerm[2]];
}

/**
 * Generate sub-pixel Float32Array dot geometry for all three RGB channels.
 * Pure, stateless, and safe to execute inside a Web Worker or Node tests.
 */
export function generateDotMatrix(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: DotGeometryParams
): DotMatrixResult {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const gridSpacing = Math.max(
    RGB_DOT_MATRIX_LIMITS.gridSpacingMin,
    Math.min(RGB_DOT_MATRIX_LIMITS.gridSpacingMax, Math.round(params.gridSpacing))
  );
  const scaleFactor = Math.max(
    RGB_DOT_MATRIX_LIMITS.scaleFactorMin,
    Math.min(RGB_DOT_MATRIX_LIMITS.scaleFactorMax, params.scaleFactor)
  );
  const { minRadius, maxRadius } = clampRadiusParams(
    gridSpacing,
    params.minRadius,
    params.maxRadius,
    params.allowOverlap
  );

  const cols = safeW > 0 ? Math.ceil(safeW / gridSpacing) : 0;
  const rows = safeH > 0 ? Math.ceil(safeH / gridSpacing) : 0;
  const cellCount = cols * rows;

  const rx = new Float32Array(cellCount);
  const ry = new Float32Array(cellCount);
  const rr = new Float32Array(cellCount);
  const gx = new Float32Array(cellCount);
  const gy = new Float32Array(cellCount);
  const gr = new Float32Array(cellCount);
  const bx = new Float32Array(cellCount);
  const by = new Float32Array(cellCount);
  const br = new Float32Array(cellCount);

  if (cellCount === 0) {
    return {
      width: safeW,
      height: safeH,
      cellCount: 0,
      activeDotCount: 0,
      gridSpacing,
      dotShape: params.dotShape,
      r: { x: rx, y: ry, radius: rr },
      g: { x: gx, y: gy, radius: gr },
      b: { x: bx, y: by, radius: br },
    };
  }

  const needsIntegral = params.samplingMode === 'cell-average' || params.subsampleEnabled;
  const integral = needsIntegral ? buildIntegralRgb(pixels, safeW, safeH) : null;
  let activeDotCount = 0;
  let cellIdx = 0;

  for (let y0 = 0; y0 < safeH; y0 += gridSpacing) {
    const y1 = Math.min(y0 + gridSpacing, safeH);
    const cy = (y0 + y1) * 0.5;
    const cyInt = Math.min(safeH - 1, Math.floor(cy));

    for (let x0 = 0; x0 < safeW; x0 += gridSpacing) {
      const x1 = Math.min(x0 + gridSpacing, safeW);
      const cx = (x0 + x1) * 0.5;

      let sampleR: number;
      let sampleG: number;
      let sampleB: number;

      if (params.samplingMode === 'cell-average' && integral) {
        [sampleR, sampleG, sampleB] = queryRectAverage(integral, x0, y0, x1, y1);
      } else {
        const cxInt = Math.min(safeW - 1, Math.floor(cx));
        const pxOff = (cyInt * safeW + cxInt) * 4;
        sampleR = pixels[pxOff];
        sampleG = pixels[pxOff + 1];
        sampleB = pixels[pxOff + 2];
      }

      const rRad = calculateDotRadius(sampleR, minRadius, maxRadius, params.gamma);
      const gRad = calculateDotRadius(sampleG, minRadius, maxRadius, params.gamma);
      const bRad = calculateDotRadius(sampleB, minRadius, maxRadius, params.gamma);

      let posRX: number;
      let posRY: number;
      let posGX: number;
      let posGY: number;
      let posBX: number;
      let posBY: number;

      if (params.subsampleEnabled && integral) {
        const xm = (x0 + x1) * 0.5;
        const ym = (y0 + y1) * 0.5;

        const qCenters: ReadonlyArray<readonly [number, number]> = [
          [(x0 + xm) * 0.5, (y0 + ym) * 0.5], // tl
          [(xm + x1) * 0.5, (y0 + ym) * 0.5], // tr
          [(x0 + xm) * 0.5, (ym + y1) * 0.5], // bl
          [(xm + x1) * 0.5, (ym + y1) * 0.5], // br
        ];

        const qAvgs: [
          [number, number, number],
          [number, number, number],
          [number, number, number],
          [number, number, number],
        ] = [
          queryRectAverage(integral, x0, y0, xm, ym),
          queryRectAverage(integral, xm, y0, x1, ym),
          queryRectAverage(integral, x0, ym, xm, y1),
          queryRectAverage(integral, xm, ym, x1, y1),
        ];

        const [qR, qG, qB] = assignOptimalQuadrants(qAvgs);

        posRX = cx + scaleFactor * (qCenters[qR][0] - cx);
        posRY = cy + scaleFactor * (qCenters[qR][1] - cy);
        posGX = cx + scaleFactor * (qCenters[qG][0] - cx);
        posGY = cy + scaleFactor * (qCenters[qG][1] - cy);
        posBX = cx + scaleFactor * (qCenters[qB][0] - cx);
        posBY = cy + scaleFactor * (qCenters[qB][1] - cy);
      } else {
        // Right-triangle anchor layout: R=top-left, G=top-right, B=bottom-left
        posRX = cx + scaleFactor * (x0 - cx);
        posRY = cy + scaleFactor * (y0 - cy);
        posGX = cx + scaleFactor * (x1 - cx);
        posGY = cy + scaleFactor * (y0 - cy);
        posBX = cx + scaleFactor * (x0 - cx);
        posBY = cy + scaleFactor * (y1 - cy);
      }

      rx[cellIdx] = posRX;
      ry[cellIdx] = posRY;
      rr[cellIdx] = rRad;
      gx[cellIdx] = posGX;
      gy[cellIdx] = posGY;
      gr[cellIdx] = gRad;
      bx[cellIdx] = posBX;
      by[cellIdx] = posBY;
      br[cellIdx] = bRad;

      if (rRad > 0) activeDotCount++;
      if (gRad > 0) activeDotCount++;
      if (bRad > 0) activeDotCount++;

      cellIdx++;
    }
  }

  return {
    width: safeW,
    height: safeH,
    cellCount,
    activeDotCount,
    gridSpacing,
    dotShape: params.dotShape,
    r: { x: rx, y: ry, radius: rr },
    g: { x: gx, y: gy, radius: gr },
    b: { x: bx, y: by, radius: br },
  };
}

/**
 * Compute physical print dimensions, pixel sizes, and shared registration mark
 * coordinates used identically by both Canvas PNG and vector SVG exporters.
 */
export function computePrintLayout(spec: PrintLayoutSpec): PrintLayout {
  const safeSrcW = Math.max(1, spec.srcWidth);
  const safeSrcH = Math.max(1, spec.srcHeight);
  const safeDpi = Math.max(36, Math.round(spec.dpi));
  const safePhysW = Math.max(0.5, spec.physicalWidth);

  const unitFactor = spec.unit === 'mm' ? 1 / 25.4 : 1;
  const physicalWidthIn = safePhysW * unitFactor;
  const physicalHeightIn = physicalWidthIn * (safeSrcH / safeSrcW);

  const artWidthPx = Math.max(1, Math.round(physicalWidthIn * safeDpi));
  const artHeightPx = Math.max(1, Math.round(physicalHeightIn * safeDpi));
  const scale = artWidthPx / safeSrcW;

  const marginIn = spec.registrationMarks ? Math.max(0.15, spec.marginValue * unitFactor) : 0;
  const marginPx = spec.registrationMarks ? Math.max(24, Math.round(marginIn * safeDpi)) : 0;

  const canvasWidthPx = artWidthPx + marginPx * 2;
  const canvasHeightPx = artHeightPx + marginPx * 2;
  const offsetX = marginPx;
  const offsetY = marginPx;

  // ~0.5pt hairline stroke at target DPI (minimum 1px for crisp raster output)
  const strokeWidthPx = Math.max(1, safeDpi / 144);
  const markRadiusPx = Math.max(6, Math.min(marginPx * 0.28, safeDpi * 0.1));
  const fontSizePx = Math.max(9, Math.min(marginPx * 0.26, safeDpi * 0.085));

  const marks: RegistrationMarkPoint[] = [];
  if (spec.registrationMarks) {
    const cornerOffset = marginPx * 0.5;
    // 4 corner crosshair registration targets
    marks.push(
      { x: cornerOffset, y: cornerOffset, kind: 'corner' },
      { x: canvasWidthPx - cornerOffset, y: cornerOffset, kind: 'corner' },
      { x: cornerOffset, y: canvasHeightPx - cornerOffset, kind: 'corner' },
      { x: canvasWidthPx - cornerOffset, y: canvasHeightPx - cornerOffset, kind: 'corner' }
    );
    // Top / bottom / left / right center targets
    marks.push(
      { x: canvasWidthPx * 0.5, y: cornerOffset, kind: 'edge' },
      { x: canvasWidthPx * 0.5, y: canvasHeightPx - cornerOffset, kind: 'edge' },
      { x: cornerOffset, y: canvasHeightPx * 0.5, kind: 'edge' },
      { x: canvasWidthPx - cornerOffset, y: canvasHeightPx * 0.5, kind: 'edge' }
    );
  }

  const totalWidthIn = canvasWidthPx / safeDpi;
  const totalHeightIn = canvasHeightPx / safeDpi;
  const toUnit = spec.unit === 'mm' ? 25.4 : 1;

  return {
    unit: spec.unit,
    dpi: safeDpi,
    physicalWidthIn,
    physicalHeightIn,
    totalWidthIn,
    totalHeightIn,
    totalWidthUnit: totalWidthIn * toUnit,
    totalHeightUnit: totalHeightIn * toUnit,
    artWidthPx,
    artHeightPx,
    canvasWidthPx,
    canvasHeightPx,
    marginPx,
    offsetX,
    offsetY,
    scale,
    strokeWidthPx,
    markRadiusPx,
    fontSizePx,
    registrationMarks: spec.registrationMarks,
    marks,
    footerY: canvasHeightPx - Math.max(fontSizePx * 0.65, marginPx * 0.14),
  };
}

function buildFooterLabel(layout: PrintLayout, channelLabel?: string): string {
  const unitLabel = layout.unit;
  const toUnit = layout.unit === 'mm' ? 25.4 : 1;
  const artW = (layout.physicalWidthIn * toUnit).toFixed(layout.unit === 'mm' ? 1 : 2);
  const artH = (layout.physicalHeightIn * toUnit).toFixed(layout.unit === 'mm' ? 1 : 2);
  const prefix = channelLabel ? `${channelLabel} · ` : '';
  return `${prefix}${artW} × ${artH} ${unitLabel} · ${layout.dpi} DPI`;
}

function drawDotsToContext(
  ctx: CanvasRenderingContext2D,
  geom: DotChannelGeometry,
  color: string,
  dotShape: DotShape,
  scale = 1,
  offsetX = 0,
  offsetY = 0
): void {
  const { x, y, radius } = geom;
  ctx.fillStyle = color;

  if (dotShape === 'circle') {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      ctx.beginPath();
      ctx.arc(x[i] * scale + offsetX, y[i] * scale + offsetY, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const size = r * 2;
      ctx.fillRect(x[i] * scale + offsetX - r, y[i] * scale + offsetY - r, size, size);
    }
  }
}

function drawRegistrationMarks(
  ctx: CanvasRenderingContext2D,
  layout: PrintLayout,
  inkColor: string,
  channelLabel?: string
): void {
  if (!layout.registrationMarks) return;

  const r = layout.markRadiusPx;
  const arm = r * 1.65;
  ctx.save();
  ctx.strokeStyle = inkColor;
  ctx.fillStyle = inkColor;
  ctx.lineWidth = layout.strokeWidthPx;

  // Subtle crop/trim frame around artwork bounds
  ctx.strokeRect(
    layout.offsetX - layout.strokeWidthPx * 0.5,
    layout.offsetY - layout.strokeWidthPx * 0.5,
    layout.artWidthPx + layout.strokeWidthPx,
    layout.artHeightPx + layout.strokeWidthPx
  );

  for (const mark of layout.marks) {
    ctx.beginPath();
    ctx.arc(mark.x, mark.y, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(mark.x - arm, mark.y);
    ctx.lineTo(mark.x + arm, mark.y);
    ctx.moveTo(mark.x, mark.y - arm);
    ctx.lineTo(mark.x, mark.y + arm);
    ctx.stroke();
  }

  // Channel label + print specs footer (offset slightly from center bottom target)
  const label = buildFooterLabel(layout, channelLabel);
  ctx.font = `600 ${layout.fontSizePx.toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText(label, layout.offsetX, layout.footerY);

  ctx.restore();
}

function createTempLayerCanvas(width: number, height: number, existing?: HTMLCanvasElement): HTMLCanvasElement {
  const c = existing ?? document.createElement('canvas');
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  const ctx = c.getContext('2d');
  ctx?.clearRect(0, 0, width, height);
  return c;
}

/**
 * Render the RGB composite onto `canvas`.
 * Draws each channel onto its own opaque layer canvas before compositing so
 * same-channel overlapping dots never double-darken when alpha blending is on.
 */
export function renderCompositeToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  options: CompositeRenderOptions
): void {
  const layout = options.layout;
  const targetW = layout ? layout.canvasWidthPx : result.width;
  const targetH = layout ? layout.canvasHeightPx : result.height;
  const scale = layout ? layout.scale : 1;
  const offsetX = layout ? layout.offsetX : 0;
  const offsetY = layout ? layout.offsetY : 0;

  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, targetW, targetH);

  const alpha = options.alphaEnabled ? Math.max(0, Math.min(1, options.opacityPercent / 100)) : 1;
  const compositeOp: GlobalCompositeOperation =
    options.blendMode === 'additive' ? 'lighter' : 'source-over';

  const channels: ChannelKey[] = ['r', 'g', 'b'];
  for (const ch of channels) {
    const layer = createTempLayerCanvas(targetW, targetH, options.layerPool?.[ch]);
    const lctx = layer.getContext('2d');
    if (!lctx) continue;
    drawDotsToContext(lctx, result[ch], CHANNEL_META[ch].color, result.dotShape, scale, offsetX, offsetY);

    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = compositeOp;
    ctx.drawImage(layer, 0, 0);
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  if (layout?.registrationMarks) {
    drawRegistrationMarks(ctx, layout, '#e5e7eb', 'RGB COMPOSITE');
  }

  ctx.restore();
}

/** Render a single pure R, G, or B channel preview on black background. */
export function renderSingleChannelToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  channel: ChannelKey
): void {
  if (canvas.width !== result.width) canvas.width = result.width;
  if (canvas.height !== result.height) canvas.height = result.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, result.width, result.height);
  drawDotsToContext(ctx, result[channel], CHANNEL_META[channel].color, result.dotShape);
}

/**
 * Render a press-ready screen-printing plate directly from pure channel geometry
 * (never extracts RGB channels from a composite). Always renders at full opacity.
 */
export function renderPlateToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  channel: ChannelKey,
  options: PlateRenderOptions
): void {
  const layout = options.layout;
  const targetW = layout ? layout.canvasWidthPx : result.width;
  const targetH = layout ? layout.canvasHeightPx : result.height;
  const scale = layout ? layout.scale : 1;
  const offsetX = layout ? layout.offsetX : 0;
  const offsetY = layout ? layout.offsetY : 0;

  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const isPositive = options.polarity === 'positive';
  const bg = isPositive ? '#ffffff' : '#000000';
  const fg = isPositive ? '#000000' : '#ffffff';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, targetW, targetH);
  drawDotsToContext(ctx, result[channel], fg, result.dotShape, scale, offsetX, offsetY);

  if (layout?.registrationMarks) {
    drawRegistrationMarks(
      ctx,
      layout,
      fg,
      options.channelLabel ?? `${CHANNEL_META[channel].plateName} PLATE`
    );
  }
}

/** Render a 3-up side-by-side contact sheet preview of Red, Green, and Blue plates. */
export function renderPlatesContactSheetToCanvas(
  canvas: HTMLCanvasElement,
  result: DotMatrixResult,
  polarity: PlatePolarity
): void {
  const gap = Math.max(12, Math.round(result.width * 0.03));
  const headerH = Math.max(24, Math.round(result.height * 0.07));
  const pad = gap;
  const sheetW = result.width * 3 + gap * 2 + pad * 2;
  const sheetH = result.height + headerH + pad * 2;

  if (canvas.width !== sheetW) canvas.width = sheetW;
  if (canvas.height !== sheetH) canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const isPositive = polarity === 'positive';
  const outerBg = isPositive ? '#eceae4' : '#1b1a18';
  const plateBg = isPositive ? '#ffffff' : '#000000';
  const fg = isPositive ? '#000000' : '#ffffff';
  const labelColor = isPositive ? '#1c1b1a' : '#e6e4dd';

  ctx.fillStyle = outerBg;
  ctx.fillRect(0, 0, sheetW, sheetH);

  const fontSize = Math.max(14, Math.round(headerH * 0.5));
  ctx.font = `700 ${fontSize}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const channels: ChannelKey[] = ['r', 'g', 'b'];
  channels.forEach((ch, idx) => {
    const ox = pad + idx * (result.width + gap);
    const oy = pad + headerH;

    ctx.fillStyle = labelColor;
    ctx.fillText(`${CHANNEL_META[ch].plateName} PLATE`, ox, pad + headerH * 0.45);

    ctx.fillStyle = plateBg;
    ctx.fillRect(ox, oy, result.width, result.height);
    ctx.strokeStyle = isPositive ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = Math.max(1, result.width / 400);
    ctx.strokeRect(ox, oy, result.width, result.height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, result.width, result.height);
    ctx.clip();
    drawDotsToContext(ctx, result[ch], fg, result.dotShape, 1, ox, oy);
    ctx.restore();
  });
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function serializeDotElements(
  geom: DotChannelGeometry,
  dotShape: DotShape,
  scale: number,
  offsetX: number,
  offsetY: number
): string {
  const { x, y, radius } = geom;
  const parts: string[] = [];

  if (dotShape === 'circle') {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      parts.push(
        `<circle cx="${fmt(x[i] * scale + offsetX)}" cy="${fmt(y[i] * scale + offsetY)}" r="${fmt(r)}"/>`
      );
    }
  } else {
    for (let i = 0; i < radius.length; i++) {
      const r = radius[i] * scale;
      if (r <= 0) continue;
      const size = r * 2;
      parts.push(
        `<rect x="${fmt(x[i] * scale + offsetX - r)}" y="${fmt(y[i] * scale + offsetY - r)}" width="${fmt(size)}" height="${fmt(size)}"/>`
      );
    }
  }

  return parts.join('');
}

function serializeRegistrationMarksSvg(
  layout: PrintLayout,
  strokeColor: string,
  channelLabel?: string
): string {
  if (!layout.registrationMarks) return '';
  const r = layout.markRadiusPx;
  const arm = r * 1.65;
  const sw = fmt(layout.strokeWidthPx);
  const parts: string[] = [
    `<g id="registration-marks" fill="none" stroke="${strokeColor}" stroke-width="${sw}">`,
    `<rect x="${fmt(layout.offsetX)}" y="${fmt(layout.offsetY)}" width="${fmt(layout.artWidthPx)}" height="${fmt(layout.artHeightPx)}"/>`,
  ];

  for (const mark of layout.marks) {
    parts.push(
      `<circle cx="${fmt(mark.x)}" cy="${fmt(mark.y)}" r="${fmt(r)}"/>`,
      `<line x1="${fmt(mark.x - arm)}" y1="${fmt(mark.y)}" x2="${fmt(mark.x + arm)}" y2="${fmt(mark.y)}"/>`,
      `<line x1="${fmt(mark.x)}" y1="${fmt(mark.y - arm)}" x2="${fmt(mark.x)}" y2="${fmt(mark.y + arm)}"/>`
    );
  }
  parts.push('</g>');

  const label = escapeXml(buildFooterLabel(layout, channelLabel));
  parts.push(
    `<text x="${fmt(layout.offsetX)}" y="${fmt(layout.footerY)}" fill="${strokeColor}" font-family="IBM Plex Mono, ui-monospace, monospace" font-weight="600" font-size="${fmt(layout.fontSizePx)}">${label}</text>`
  );

  return parts.join('');
}

/** Generate a vector composite SVG matching the live preview and optional physical print layout. */
export function buildCompositeSvg(
  result: DotMatrixResult,
  options: Omit<CompositeRenderOptions, 'layerPool'>
): string {
  const layout = options.layout;
  const w = layout ? layout.canvasWidthPx : result.width;
  const h = layout ? layout.canvasHeightPx : result.height;
  const scale = layout ? layout.scale : 1;
  const offsetX = layout ? layout.offsetX : 0;
  const offsetY = layout ? layout.offsetY : 0;

  const widthAttr = layout ? `${fmt(layout.totalWidthUnit)}${layout.unit}` : String(w);
  const heightAttr = layout ? `${fmt(layout.totalHeightUnit)}${layout.unit}` : String(h);
  const alpha = options.alphaEnabled ? Math.max(0, Math.min(1, options.opacityPercent / 100)) : 1;
  const opacityAttr = alpha < 1 ? ` opacity="${fmt(alpha)}"` : '';
  // `screen` is mathematically equivalent to additive for disjoint pure R/G/B layers over black
  // and enjoys broad support across browsers, Illustrator, and Inkscape.
  const blendStyle = options.blendMode === 'additive' ? ' style="mix-blend-mode:screen"' : '';

  const layers = (['r', 'g', 'b'] as ChannelKey[])
    .map((ch) => {
      const elements = serializeDotElements(result[ch], result.dotShape, scale, offsetX, offsetY);
      return `<g id="layer-${ch}" fill="${CHANNEL_META[ch].color}"${opacityAttr}${blendStyle}>${elements}</g>`;
    })
    .join('');

  const marks = layout?.registrationMarks
    ? serializeRegistrationMarksSvg(layout, '#e5e7eb', 'RGB COMPOSITE')
    : '';
  const dpiAttr = layout ? ` data-dpi="${layout.dpi}"` : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthAttr}" height="${heightAttr}" viewBox="0 0 ${w} ${h}"${dpiAttr}>`,
    `<rect width="${w}" height="${h}" fill="#000000"/>`,
    `<g style="isolation:isolate">${layers}</g>`,
    marks,
    '</svg>',
  ].join('');
}

/** Generate a press-ready vector film-positive (or negative) SVG for one channel. */
export function buildPlateSvg(
  result: DotMatrixResult,
  channel: ChannelKey,
  options: PlateRenderOptions
): string {
  const layout = options.layout;
  const w = layout ? layout.canvasWidthPx : result.width;
  const h = layout ? layout.canvasHeightPx : result.height;
  const scale = layout ? layout.scale : 1;
  const offsetX = layout ? layout.offsetX : 0;
  const offsetY = layout ? layout.offsetY : 0;

  const widthAttr = layout ? `${fmt(layout.totalWidthUnit)}${layout.unit}` : String(w);
  const heightAttr = layout ? `${fmt(layout.totalHeightUnit)}${layout.unit}` : String(h);
  const isPositive = options.polarity === 'positive';
  const bg = isPositive ? '#ffffff' : '#000000';
  const fg = isPositive ? '#000000' : '#ffffff';
  const plateName = CHANNEL_META[channel].plateName;
  const dpiAttr = layout ? ` data-dpi="${layout.dpi}"` : '';

  const elements = serializeDotElements(result[channel], result.dotShape, scale, offsetX, offsetY);
  const marks = layout?.registrationMarks
    ? serializeRegistrationMarksSvg(layout, fg, options.channelLabel ?? `${plateName} PLATE`)
    : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthAttr}" height="${heightAttr}" viewBox="0 0 ${w} ${h}" data-plate="${plateName}" data-polarity="${options.polarity}"${dpiAttr}>`,
    `<rect width="${w}" height="${h}" fill="${bg}"/>`,
    `<g id="plate-${channel}" fill="${fg}">${elements}</g>`,
    marks,
    '</svg>',
  ].join('');
}
