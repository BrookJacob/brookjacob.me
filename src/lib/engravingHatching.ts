/**
 * Engraving, Hatching & Woodcut Texture Engine
 *
 * Pure TypeScript module (zero DOM dependencies) converting continuous-tone
 * imagery into variable-width carving lines, contour-following flow-field
 * hatching, multi-angle cross-hatching, concentric/spiral woodcut grooves,
 * and density-weighted stippling, paired with exact Euclidean morphological
 * thin-ridge fragility preflight in physical millimeters.
 */
import { hexToRgb } from './colorMath';
import { boxBlurFloat } from './dspUtils';

export type EngravingPattern =
  | 'flow-hatch'
  | 'parallel'
  | 'crosshatch'
  | 'concentric'
  | 'guilloche'
  | 'stipple';

export type GuillocheStyle = 'ribbon' | 'rosette';

export type CarvingMediumId =
  | 'soft-lino'
  | 'battleship-lino'
  | 'endgrain-wood'
  | 'photopolymer';

export interface CarvingMediumPreset {
  id: CarvingMediumId;
  label: string;
  minBridgeMm: number;
  notes: string;
}

export const CARVING_MEDIUM_PRESETS: Record<CarvingMediumId, CarvingMediumPreset> = {
  'soft-lino': {
    id: 'soft-lino',
    label: 'Soft-Cut Linoleum',
    minBridgeMm: 0.8,
    notes: 'Speedy-Carve / soft vinyl — thin ridges under 0.8 mm bend or crumble under pressure.',
  },
  'battleship-lino': {
    id: 'battleship-lino',
    label: 'Battleship Linoleum',
    minBridgeMm: 0.5,
    notes: 'Traditional gray/brown linoleum — holds 0.5 mm ridges reliably across an edition.',
  },
  'endgrain-wood': {
    id: 'endgrain-wood',
    label: 'End-Grain Wood',
    minBridgeMm: 0.3,
    notes: 'Boxwood, cherry, or maple end-grain — supports fine 0.3 mm engraving lines.',
  },
  photopolymer: {
    id: 'photopolymer',
    label: 'Photopolymer / Laser',
    minBridgeMm: 0.2,
    notes: 'Solarplate or laser-ablated block — holds sharp 0.2 mm features.',
  },
};

export const CARVING_MEDIUM_OPTIONS: CarvingMediumPreset[] = [
  CARVING_MEDIUM_PRESETS['soft-lino'],
  CARVING_MEDIUM_PRESETS['battleship-lino'],
  CARVING_MEDIUM_PRESETS['endgrain-wood'],
  CARVING_MEDIUM_PRESETS['photopolymer'],
];

export interface EngravingParams {
  pattern: EngravingPattern;
  /** Spacing between adjacent lines / stipple cells in working pixels (3..32). */
  lineSpacing: number;
  /** Minimum stroke width as fraction of lineSpacing (0..0.4). */
  minWidthRatio: number;
  /** Maximum stroke width as fraction of lineSpacing (0.2..1.0). */
  maxWidthRatio: number;
  /** Primary engraving angle in degrees (0..180). */
  angleDeg: number;
  /** Wave amplitude in pixels for parallel/crosshatch (0..16). */
  waveAmplitude: number;
  /** Wave cycles across image width (0.5..12). */
  waveFrequency: number;
  /** Shadow tone threshold (0.2..0.95) above which secondary cross-hatch activates. */
  crossHatchThreshold: number;
  /** Enable secondary perpendicular hatching in flow-hatch or 3rd pass in crosshatch. */
  enableSecondaryPass: boolean;
  /** Tone gamma (>1 boosts dark line weight, <1 opens highlights). */
  gamma: number;
  /** Midtone contrast multiplier (0.5..2.5). */
  contrast: number;
  /** Invert tone (woodcut white-line carving on black ink vs. black-line on paper). */
  invertTone: boolean;
  /** Focal center X (0..1) for concentric/spiral mode. */
  focusX: number;
  /** Focal center Y (0..1) for concentric/spiral mode. */
  focusY: number;
  /** Use continuous spiral instead of closed rings in concentric mode. */
  spiralMode: boolean;
  /** Structure tensor smoothing radius in pixels (1..6) for flow-hatch. */
  flowSmoothRadius: number;
  /** Lloyd relaxation iterations (1..15) for Weighted Voronoi stippling. */
  voronoiIterations: number;
  /** Guilloché geometry: 'ribbon' (banknote wave weave) or 'rosette' (rose-engine medallion). */
  guillocheStyle: GuillocheStyle;
  /** Number of phase-shifted interlaced guilloché strands per band (2..5). */
  guillocheStrands: number;
  /** Number of rose-engine lobes for rosette guilloché (4..24). */
  guillocheLobes: number;
  /** Image-tone phase deflection strength for guilloché sculpting (0..1). */
  guillochePhaseMod: number;
  /** Physical print width in inches for real mm fragility preflight & SVG export. */
  printWidthIn: number;
  /** Target carving medium preset. */
  medium: CarvingMediumId;
  /** Ink preview hex. */
  inkHex: string;
  /** Paper / substrate preview hex. */
  paperHex: string;
  /** Show fragile thin-wall overlay on canvas. */
  showFragilityOverlay: boolean;
}

export const DEFAULT_ENGRAVING_PARAMS: EngravingParams = {
  pattern: 'flow-hatch',
  lineSpacing: 8,
  minWidthRatio: 0.0,
  maxWidthRatio: 0.85,
  angleDeg: 35,
  waveAmplitude: 0,
  waveFrequency: 3,
  crossHatchThreshold: 0.62,
  enableSecondaryPass: true,
  gamma: 1.05,
  contrast: 1.15,
  invertTone: false,
  focusX: 0.5,
  focusY: 0.5,
  spiralMode: false,
  flowSmoothRadius: 3,
  voronoiIterations: 8,
  guillocheStyle: 'ribbon',
  guillocheStrands: 3,
  guillocheLobes: 12,
  guillochePhaseMod: 0.25,
  printWidthIn: 8,
  medium: 'battleship-lino',
  inkHex: '#1b1a18',
  paperHex: '#faf8f5',
  showFragilityOverlay: false,
};

export interface VariableWidthPolyline {
  /** Interleaved [x0, y0, x1, y1, ...] in working image coordinates */
  points: Float32Array;
  /** Stroke width in working pixels at each point */
  widths: Float32Array;
  /** Pass index (0 = primary, 1 = secondary cross-hatch, 2 = deep shadow) */
  pass: number;
}

export interface StipplePoint {
  x: number;
  y: number;
  r: number;
}

export interface FragilityPreflight {
  medium: CarvingMediumId;
  minBridgeMm: number;
  minBridgePx: number;
  pxPerMm: number;
  physicalWidthMm: number;
  physicalHeightMm: number;
  inkCoveragePct: number;
  fragilePixelCount: number;
  fragileSharePct: number;
  /** Smallest detected contiguous ink thickness in mm (estimated). */
  estimatedMinFeatureMm: number;
  status: 'safe' | 'caution' | 'fragile';
}

export interface EngravingResult {
  width: number;
  height: number;
  pattern: EngravingPattern;
  polylines: VariableWidthPolyline[];
  stipples: StipplePoint[];
  /** 1-bit rasterized ink mask (0 = paper/carved, 255 = ink/raised ridge). */
  inkMask: Uint8Array;
  /** 1-bit fragility mask (255 = ink ridge narrower than medium tolerance). */
  fragileMask: Uint8Array;
  preflight: FragilityPreflight;
  strokeCount: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hash01(a: number, b: number, seed: number): number {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Extract normalized darkness field in [0, 1] (0 = white/paper, 1 = solid ink) with contrast & gamma. */
export function buildDarknessField(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  contrast: number,
  gamma: number,
  invertTone: boolean
): Float32Array {
  const n = width * height;
  const out = new Float32Array(n);
  const c = clamp(contrast, 0.25, 3.0);
  const g = clamp(gamma, 0.2, 4.0);

  // Precompute 1024-entry contrast+gamma LUT to eliminate per-pixel Math.pow calls
  const LUT_MAX = 1023;
  const toneLut = new Float32Array(LUT_MAX + 1);
  for (let i = 0; i <= LUT_MAX; i++) {
    const luma = i / LUT_MAX;
    let d = invertTone ? luma : 1 - luma;
    d = clamp((d - 0.5) * c + 0.5, 0, 1);
    toneLut[i] = g === 1 ? d : Math.pow(d, g);
  }

  const lumaScale = LUT_MAX / 255;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const lumaIdx = ((0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) * lumaScale + 0.5) | 0;
    out[p] = toneLut[lumaIdx > LUT_MAX ? LUT_MAX : lumaIdx];
  }
  return out;
}

interface EngravingStructureTensor {
  sxx: Float32Array;
  sxy: Float32Array;
  syy: Float32Array;
}

function computeEngravingStructureTensor(
  darkness: Float32Array,
  width: number,
  height: number,
  smoothRadius: number
): EngravingStructureTensor {
  const n = width * height;
  const smooth = boxBlurFloat(darkness, width, height, Math.max(1, Math.floor(smoothRadius * 0.6)));
  const jxx = new Float32Array(n);
  const jxy = new Float32Array(n);
  const jyy = new Float32Array(n);

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const gx =
        -smooth[idx - width - 1] +
        smooth[idx - width + 1] -
        2 * smooth[idx - 1] +
        2 * smooth[idx + 1] -
        smooth[idx + width - 1] +
        smooth[idx + width + 1];
      const gy =
        -smooth[idx - width - 1] -
        2 * smooth[idx - width] -
        smooth[idx - width + 1] +
        smooth[idx + width - 1] +
        2 * smooth[idx + width] +
        smooth[idx + width + 1];
      jxx[idx] = gx * gx;
      jxy[idx] = gx * gy;
      jyy[idx] = gy * gy;
    }
  }

  const r = Math.max(1, Math.round(smoothRadius));
  return {
    sxx: boxBlurFloat(jxx, width, height, r),
    sxy: boxBlurFloat(jxy, width, height, r),
    syy: boxBlurFloat(jyy, width, height, r),
  };
}

/**
 * Resolve contour-tangent flow field from a precomputed 2×2 structure tensor.
 * Returns unit tangent vectors (tx, ty) blended gently toward fallback angle in flat regions.
 */
function resolveEngravingTangentField(
  tensor: EngravingStructureTensor,
  n: number,
  fallbackAngleDeg: number
): { tx: Float32Array; ty: Float32Array } {
  const { sxx, sxy, syy } = tensor;
  const tx = new Float32Array(n);
  const ty = new Float32Array(n);
  const fRad = (fallbackAngleDeg * Math.PI) / 180;
  const ftx = Math.cos(fRad);
  const fty = Math.sin(fRad);

  for (let p = 0; p < n; p++) {
    const a = sxx[p];
    const b = sxy[p];
    const c = syy[p];
    const diff = a - c;
    const disc = Math.hypot(diff, 2 * b);
    // Gradient direction = major eigenvector; tangent is 90° rotated (minor eigenvector)
    const energy = a + c;
    if (energy < 1e-4 || disc < 1e-5) {
      tx[p] = ftx;
      ty[p] = fty;
      continue;
    }
    // Minor eigenvector of [[a, b], [b, c]]
    const lambdaMin = 0.5 * (a + c - disc);
    let vx = b;
    let vy = lambdaMin - a;
    if (Math.abs(vx) + Math.abs(vy) < 1e-7) {
      vx = lambdaMin - c;
      vy = b;
    }
    const len = Math.hypot(vx, vy) || 1;
    vx /= len;
    vy /= len;
    // Align hemisphere with fallback angle for smooth, non-flipping flow
    if (vx * ftx + vy * fty < 0) {
      vx = -vx;
      vy = -vy;
    }
    // Smoothly blend weak gradients toward fallback angle
    const conf = clamp(disc / (disc + 0.02), 0, 1);
    const bx = vx * conf + ftx * (1 - conf);
    const by = vy * conf + fty * (1 - conf);
    const blen = Math.hypot(bx, by) || 1;
    tx[p] = bx / blen;
    ty[p] = by / blen;
  }

  return { tx, ty };
}

function sampleField(field: Float32Array, width: number, height: number, x: number, y: number): number {
  const cx = clamp(x, 0, width - 1);
  const cy = clamp(y, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = y0 * width + x0;
  const i10 = y0 * width + x1;
  const i01 = y1 * width + x0;
  const i11 = y1 * width + x1;
  return (
    (field[i00] * (1 - fx) + field[i10] * fx) * (1 - fy) +
    (field[i01] * (1 - fx) + field[i11] * fx) * fy
  );
}

function toneToStrokeWidth(
  tone: number,
  spacing: number,
  minRatio: number,
  maxRatio: number,
  threshold = 0.04
): number {
  if (tone <= threshold) return 0;
  const norm = clamp((tone - threshold) / (1 - threshold), 0, 1);
  return spacing * (minRatio + norm * (maxRatio - minRatio));
}

/** Generate parallel / waved engraving lines along a given angle. */
function generateParallelLines(
  darkness: Float32Array,
  width: number,
  height: number,
  params: EngravingParams,
  angleDeg: number,
  threshold: number,
  pass: number,
  widthScale = 1.0
): VariableWidthPolyline[] {
  const spacing = clamp(params.lineSpacing, 3, 32);
  const rad = (angleDeg * Math.PI) / 180;
  const dirX = Math.cos(rad);
  const dirY = Math.sin(rad);
  const normX = -dirY;
  const normY = dirX;
  const cx = width * 0.5;
  const cy = height * 0.5;
  const diag = Math.hypot(width, height);
  const halfSpan = diag * 0.52;
  const stepAlong = Math.max(1.5, Math.min(3.5, spacing * 0.4));
  const waveAmp = params.waveAmplitude;
  const waveFreq = (params.waveFrequency * Math.PI * 2) / Math.max(32, width);

  const lines: VariableWidthPolyline[] = [];

  for (let v = -halfSpan; v <= halfSpan; v += spacing) {
    let curPts: number[] = [];
    let curWidths: number[] = [];

    const flush = () => {
      if (curPts.length >= 4) {
        lines.push({
          points: new Float32Array(curPts),
          widths: new Float32Array(curWidths),
          pass,
        });
      }
      curPts = [];
      curWidths = [];
    };

    for (let u = -halfSpan; u <= halfSpan; u += stepAlong) {
      const waveOff = waveAmp > 0 ? Math.sin(u * waveFreq) * waveAmp : 0;
      const x = cx + u * dirX + (v + waveOff) * normX;
      const y = cy + u * dirY + (v + waveOff) * normY;

      if (x < 0 || x >= width || y < 0 || y >= height) {
        flush();
        continue;
      }

      const tone = sampleField(darkness, width, height, x, y);
      const w =
        toneToStrokeWidth(
          tone,
          spacing,
          params.minWidthRatio,
          params.maxWidthRatio,
          threshold
        ) * widthScale;

      if (w <= 0.15) {
        flush();
      } else {
        curPts.push(x, y);
        curWidths.push(w);
      }
    }
    flush();
  }

  return lines;
}

/** Generate structure-tensor flow-field streamlines with occupancy spacing control. */
function generateFlowHatchLines(
  darkness: Float32Array,
  width: number,
  height: number,
  params: EngravingParams,
  tx: Float32Array,
  ty: Float32Array,
  orthogonal: boolean,
  threshold: number,
  pass: number
): VariableWidthPolyline[] {
  const spacing = clamp(params.lineSpacing, 3, 32);
  const cellSize = Math.max(2, spacing * 0.78);
  const gridW = Math.ceil(width / cellSize);
  const gridH = Math.ceil(height / cellSize);
  const occupied = new Uint8Array(gridW * gridH);

  const isOccupied = (x: number, y: number): boolean => {
    const gx = Math.floor(x / cellSize);
    const gy = Math.floor(y / cellSize);
    if (gx < 0 || gy < 0 || gx >= gridW || gy >= gridH) return true;
    return occupied[gy * gridW + gx] !== 0;
  };

  const markOccupied = (x: number, y: number) => {
    const gx = Math.floor(x / cellSize);
    const gy = Math.floor(y / cellSize);
    if (gx >= 0 && gy >= 0 && gx < gridW && gy < gridH) {
      occupied[gy * gridW + gx] = 1;
    }
  };

  const getVec = (x: number, y: number): [number, number] => {
    const ix = clamp(Math.round(x), 0, width - 1);
    const iy = clamp(Math.round(y), 0, height - 1);
    const idx = iy * width + ix;
    const vx = tx[idx];
    const vy = ty[idx];
    return orthogonal ? [-vy, vx] : [vx, vy];
  };

  const step = Math.max(1.5, Math.min(3.0, spacing * 0.35));
  const maxSteps = Math.min(260, Math.ceil(Math.hypot(width, height) / step));
  const lines: VariableWidthPolyline[] = [];

  const traceDirection = (
    sx: number,
    sy: number,
    sign: number,
    pts: Array<[number, number, number]>
  ) => {
    let x = sx;
    let y = sy;
    let [prevVx, prevVy] = getVec(x, y);
    prevVx *= sign;
    prevVy *= sign;

    for (let s = 0; s < maxSteps; s++) {
      // RK2 midpoint step
      const mx = x + prevVx * step * 0.5;
      const my = y + prevVy * step * 0.5;
      if (mx < 0 || mx >= width || my < 0 || my >= height) break;
      let [mvx, mvy] = getVec(mx, my);
      if (mvx * prevVx + mvy * prevVy < 0) {
        mvx = -mvx;
        mvy = -mvy;
      }
      const nx = x + mvx * step;
      const ny = y + mvy * step;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;

      const tone = sampleField(darkness, width, height, nx, ny);
      const w = toneToStrokeWidth(
        tone,
        spacing,
        params.minWidthRatio,
        params.maxWidthRatio,
        threshold
      );
      if (w <= 0.15) break;

      // Stop if running into a different streamline's cell (allow staying in same cell briefly)
      const prevCell = Math.floor(y / cellSize) * gridW + Math.floor(x / cellSize);
      const nextCell = Math.floor(ny / cellSize) * gridW + Math.floor(nx / cellSize);
      if (nextCell !== prevCell && isOccupied(nx, ny)) break;

      pts.push([nx, ny, w]);
      x = nx;
      y = ny;
      prevVx = mvx;
      prevVy = mvy;
    }
  };

  const seedStep = Math.max(3, Math.round(spacing * 0.95));
  for (let sy = Math.floor(seedStep * 0.5); sy < height; sy += seedStep) {
    for (let sx = Math.floor(seedStep * 0.5); sx < width; sx += seedStep) {
      if (isOccupied(sx, sy)) continue;
      const seedTone = sampleField(darkness, width, height, sx, sy);
      const seedW = toneToStrokeWidth(
        seedTone,
        spacing,
        params.minWidthRatio,
        params.maxWidthRatio,
        threshold
      );
      if (seedW <= 0.15) continue;

      const backward: Array<[number, number, number]> = [];
      const forward: Array<[number, number, number]> = [];
      traceDirection(sx, sy, -1, backward);
      traceDirection(sx, sy, 1, forward);

      backward.reverse();
      const full: Array<[number, number, number]> = [...backward, [sx, sy, seedW], ...forward];
      if (full.length < 3) continue;

      const ptsArr = new Float32Array(full.length * 2);
      const wArr = new Float32Array(full.length);
      for (let i = 0; i < full.length; i++) {
        ptsArr[i * 2] = full[i][0];
        ptsArr[i * 2 + 1] = full[i][1];
        wArr[i] = full[i][2] * (orthogonal ? 0.78 : 1.0);
        markOccupied(full[i][0], full[i][1]);
      }
      lines.push({ points: ptsArr, widths: wArr, pass });
    }
  }

  return lines;
}

/** Generate concentric rings or continuous Archimedean spiral engraving. */
function generateConcentricLines(
  darkness: Float32Array,
  width: number,
  height: number,
  params: EngravingParams
): VariableWidthPolyline[] {
  const spacing = clamp(params.lineSpacing, 3, 32);
  const cx = clamp(params.focusX, 0, 1) * width;
  const cy = clamp(params.focusY, 0, 1) * height;
  const maxR = Math.max(
    Math.hypot(cx, cy),
    Math.hypot(width - cx, cy),
    Math.hypot(cx, height - cy),
    Math.hypot(width - cx, height - cy)
  );
  const lines: VariableWidthPolyline[] = [];
  const arcStep = Math.max(2, spacing * 0.35);

  if (params.spiralMode) {
    let curPts: number[] = [];
    let curWidths: number[] = [];
    const flush = () => {
      if (curPts.length >= 4) {
        lines.push({
          points: new Float32Array(curPts),
          widths: new Float32Array(curWidths),
          pass: 0,
        });
      }
      curPts = [];
      curWidths = [];
    };

    let theta = 0;
    const b = spacing / (Math.PI * 2);
    while (b * theta <= maxR) {
      const r = Math.max(spacing * 0.5, b * theta);
      const x = cx + Math.cos(theta) * r;
      const y = cy + Math.sin(theta) * r;
      if (x >= 0 && x < width && y >= 0 && y < height) {
        const tone = sampleField(darkness, width, height, x, y);
        const w = toneToStrokeWidth(tone, spacing, params.minWidthRatio, params.maxWidthRatio, 0.04);
        if (w > 0.15) {
          curPts.push(x, y);
          curWidths.push(w);
        } else {
          flush();
        }
      } else {
        flush();
      }
      theta += arcStep / Math.max(spacing * 0.5, r);
    }
    flush();
    return lines;
  }

  for (let r = spacing * 0.6; r <= maxR; r += spacing) {
    const circumference = Math.PI * 2 * r;
    const steps = Math.max(18, Math.ceil(circumference / arcStep));
    let curPts: number[] = [];
    let curWidths: number[] = [];

    const flush = () => {
      if (curPts.length >= 4) {
        lines.push({
          points: new Float32Array(curPts),
          widths: new Float32Array(curWidths),
          pass: 0,
        });
      }
      curPts = [];
      curWidths = [];
    };

    for (let s = 0; s <= steps; s++) {
      const theta = (s / steps) * Math.PI * 2;
      const x = cx + Math.cos(theta) * r;
      const y = cy + Math.sin(theta) * r;
      if (x < 0 || x >= width || y < 0 || y >= height) {
        flush();
        continue;
      }
      const tone = sampleField(darkness, width, height, x, y);
      const w = toneToStrokeWidth(tone, spacing, params.minWidthRatio, params.maxWidthRatio, 0.04);
      if (w <= 0.15) {
        flush();
      } else {
        curPts.push(x, y);
        curWidths.push(w);
      }
    }
    flush();
  }

  return lines;
}

/**
 * Generate interlaced banknote ribbon or rose-engine rosette guilloché engraving.
 * Modulates both stroke weight and subtle wave phase by local image darkness.
 */
function generateGuillocheLines(
  darkness: Float32Array,
  width: number,
  height: number,
  params: EngravingParams,
  angleDegOverride?: number,
  minTone = 0.04,
  pass = 0,
  widthScale = 0.72
): VariableWidthPolyline[] {
  const spacing = clamp(params.lineSpacing, 3, 32);
  const strands = clamp(Math.round(params.guillocheStrands ?? 3), 2, 5);
  const phaseMod = clamp(params.guillochePhaseMod ?? 0.25, 0, 1);
  const style: GuillocheStyle = params.guillocheStyle === 'rosette' ? 'rosette' : 'ribbon';
  const amp = clamp(params.waveAmplitude > 0 ? params.waveAmplitude : spacing * 0.78, 1.5, 24);
  const lines: VariableWidthPolyline[] = [];

  if (style === 'rosette') {
    const cx = clamp(params.focusX, 0, 1) * width;
    const cy = clamp(params.focusY, 0, 1) * height;
    const maxR =
      Math.max(
        Math.hypot(cx, cy),
        Math.hypot(width - cx, cy),
        Math.hypot(cx, height - cy),
        Math.hypot(width - cx, height - cy)
      ) + amp;
    const lobes = clamp(Math.round(params.guillocheLobes ?? 12), 4, 24);
    const ringPitch = spacing * Math.max(1.3, strands * 0.52);
    const radialScale = Math.min(1, widthScale * (2.6 / Math.sqrt(strands + 2)));

    let ringIdx = 0;
    for (let rBase = Math.max(spacing * 1.1, amp * 1.15); rBase <= maxR; rBase += ringPitch) {
      const approxArc = Math.PI * 2 * Math.hypot(rBase, amp * lobes * 0.55);
      const steps = clamp(Math.ceil(approxArc / 2.0), 64, 720);
      const ringPhaseOffset = (ringIdx * Math.PI) / strands;

      for (let k = 0; k < strands; k++) {
        const phi = (k / strands) * Math.PI * 2 + ringPhaseOffset;
        let curPts: number[] = [];
        let curWidths: number[] = [];

        const flush = () => {
          if (curPts.length >= 4) {
            lines.push({
              points: new Float32Array(curPts),
              widths: new Float32Array(curWidths),
              pass,
            });
          }
          curPts = [];
          curWidths = [];
        };

        for (let s = 0; s <= steps; s++) {
          const theta = (s / steps) * Math.PI * 2;
          const cosT = Math.cos(theta);
          const sinT = Math.sin(theta);

          // Sample base ring position for gentle image-sculpted phase relief
          let phaseShift = 0;
          if (phaseMod > 0.001) {
            const bx = cx + cosT * rBase;
            const by = cy + sinT * rBase;
            if (bx >= 0 && bx < width && by >= 0 && by < height) {
              phaseShift = sampleField(darkness, width, height, bx, by) * phaseMod * Math.PI * 0.7;
            }
          }

          const harmonic =
            amp * Math.sin(lobes * theta + phi + phaseShift) +
            amp * 0.22 * Math.sin(lobes * 2 * theta - phi * 1.5);
          const r = rBase + harmonic;
          if (r <= 0.5) {
            flush();
            continue;
          }
          const x = cx + cosT * r;
          const y = cy + sinT * r;
          if (x < 0 || x >= width || y < 0 || y >= height) {
            flush();
            continue;
          }

          const tone = sampleField(darkness, width, height, x, y);
          const w =
            toneToStrokeWidth(tone, spacing, params.minWidthRatio, params.maxWidthRatio, minTone) *
            radialScale;
          if (w <= 0.15) {
            flush();
          } else {
            curPts.push(x, y);
            curWidths.push(w);
          }
        }
        flush();
      }
      ringIdx++;
    }
    return lines;
  }

  // Banknote ribbon wave-interference lattice
  const angleRad = (((angleDegOverride ?? params.angleDeg) % 180) * Math.PI) / 180;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const nx = -sinA;
  const ny = cosA;
  const cx = width * 0.5;
  const cy = height * 0.5;
  const diag = Math.hypot(width, height);
  const halfDiag = diag * 0.55;
  const step = 2.0;
  const bandPitch = spacing * Math.max(1.35, strands * 0.56);
  const cycles = clamp(params.waveFrequency, 0.5, 12);
  const freq = (cycles * Math.PI * 2) / Math.max(width, height);
  const ribbonScale = Math.min(1, widthScale * (2.6 / Math.sqrt(strands + 2)));

  let bandIdx = 0;
  for (let vBase = -halfDiag; vBase <= halfDiag; vBase += bandPitch) {
    const bandPhase = (bandIdx % 2) * (Math.PI / strands);

    for (let k = 0; k < strands; k++) {
      const phi = (k / strands) * Math.PI * 2 + bandPhase;
      let curPts: number[] = [];
      let curWidths: number[] = [];

      const flush = () => {
        if (curPts.length >= 4) {
          lines.push({
            points: new Float32Array(curPts),
            widths: new Float32Array(curWidths),
            pass,
          });
        }
        curPts = [];
        curWidths = [];
      };

      for (let u = -halfDiag; u <= halfDiag; u += step) {
        const bx = cx + cosA * u + nx * vBase;
        const by = cy + sinA * u + ny * vBase;

        let phaseShift = 0;
        if (phaseMod > 0.001 && bx >= 0 && bx < width && by >= 0 && by < height) {
          phaseShift = sampleField(darkness, width, height, bx, by) * phaseMod * Math.PI * 0.85;
        }

        const envelope = 0.72 + 0.28 * Math.cos(u * freq * 0.35 + bandPhase);
        const wave =
          amp * envelope * Math.sin(u * freq + phi + phaseShift) +
          amp * 0.26 * Math.sin(u * freq * 2 - phi * 1.5);
        const x = bx + nx * wave;
        const y = by + ny * wave;

        if (x < 0 || x >= width || y < 0 || y >= height) {
          flush();
          continue;
        }

        const tone = sampleField(darkness, width, height, x, y);
        const w =
          toneToStrokeWidth(tone, spacing, params.minWidthRatio, params.maxWidthRatio, minTone) *
          ribbonScale;
        if (w <= 0.15) {
          flush();
        } else {
          curPts.push(x, y);
          curWidths.push(w);
        }
      }
      flush();
    }
    bandIdx++;
  }

  return lines;
}

const MAX_VORONOI_GRID_DIM = 1024;

/**
 * Generate Weighted Voronoi Stippling via exact O(W·H) separable 2D Euclidean Voronoi
 * (Felzenszwalb-Huttenlocher lower envelope) and darkness-weighted Lloyd relaxation (Secord).
 * Automatically runs relaxation on a <= 1024px grid on ultra-high-res images and scales
 * coordinates & radii back cleanly (up to 16× less RAM and 16× faster at 4K).
 */
function generateStipples(
  darkness: Float32Array,
  width: number,
  height: number,
  params: EngravingParams
): StipplePoint[] {
  const n = width * height;
  if (n === 0) return [];

  const longest = Math.max(width, height);
  if (longest > MAX_VORONOI_GRID_DIM) {
    const scale = MAX_VORONOI_GRID_DIM / longest;
    const sw = Math.max(64, Math.round(width * scale));
    const sh = Math.max(64, Math.round(height * scale));
    const down = new Float32Array(sw * sh);
    for (let dy = 0; dy < sh; dy++) {
      const sy0 = Math.floor((dy * height) / sh);
      const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * height) / sh));
      const dRow = dy * sw;
      for (let dx = 0; dx < sw; dx++) {
        const sx0 = Math.floor((dx * width) / sw);
        const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * width) / sw));
        let sum = 0;
        let cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const sRow = sy * width;
          for (let sx = sx0; sx < sx1; sx++) {
            sum += darkness[sRow + sx];
            cnt++;
          }
        }
        down[dRow + dx] = sum / Math.max(1, cnt);
      }
    }
    const scaledSpacing = clamp(params.lineSpacing * (sw / width), 3, 32);
    const subStipples = generateStipples(down, sw, sh, {
      ...params,
      lineSpacing: scaledSpacing,
    });
    const sxBack = width / sw;
    const syBack = height / sh;
    const rBack = (sxBack + syBack) * 0.5;
    for (let i = 0; i < subStipples.length; i++) {
      const pt = subStipples[i];
      pt.x *= sxBack;
      pt.y *= syBack;
      pt.r *= rBack;
    }
    return subStipples;
  }

  const spacing = clamp(params.lineSpacing, 3, 32);
  const iterations = clamp(Math.round(params.voronoiIterations ?? 8), 1, 15);

  // Build importance density rho(p) and cumulative distribution for deterministic seeding
  const rho = new Float32Array(n);
  const cdf = new Float64Array(n);
  let totalDarkMass = 0;
  let totalCdf = 0;
  for (let p = 0; p < n; p++) {
    const d = darkness[p];
    const w = Math.pow(d, 1.15);
    rho[p] = w;
    totalDarkMass += w;
    totalCdf += w + 0.0015;
    cdf[p] = totalCdf;
  }

  if (totalDarkMass < 0.25) return [];

  const maxAllowedSites = Math.min(12000, Math.max(12, Math.floor(n * 0.4)));
  const targetCount = clamp(
    Math.round((totalDarkMass / (spacing * spacing)) * 1.35),
    Math.min(12, maxAllowedSites),
    maxAllowedSites
  );

  const siteX = new Float32Array(targetCount);
  const siteY = new Float32Array(targetCount);

  // Stratified importance-sampled deterministic initial placement (zero grid aliasing)
  for (let i = 0; i < targetCount; i++) {
    const target = ((i + hash01(i, targetCount, 97)) / targetCount) * totalCdf;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cdf[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const px = lo % width;
    const py = (lo / width) | 0;
    siteX[i] = clamp(px + (hash01(i, 1, 13) - 0.5) * 0.9, 0, width - 1);
    siteY[i] = clamp(py + (hash01(i, 2, 29) - 0.5) * 0.9, 0, height - 1);
  }

  // Reusable O(W·H) separable Voronoi & Lloyd accumulation buffers
  const INF = 1e12;
  const siteGrid = new Int32Array(n);
  const colDistSq = new Float32Array(n);
  const colSiteId = new Int32Array(n);
  const v = new Int32Array(width);
  const z = new Float32Array(width + 1);

  const sumW = new Float64Array(targetCount);
  const sumX = new Float64Array(targetCount);
  const sumY = new Float64Array(targetCount);
  const sumTone = new Float64Array(targetCount);
  const cellArea = new Int32Array(targetCount);

  const placeSiteUnique = (id: number, x: number, y: number): void => {
    const ix = clamp(Math.round(x), 0, width - 1);
    const iy = clamp(Math.round(y), 0, height - 1);
    const baseIdx = iy * width + ix;
    if (siteGrid[baseIdx] === -1) {
      siteGrid[baseIdx] = id;
      return;
    }
    // Expanding local search to keep every site distinct on the discrete grid
    for (let rad = 1; rad <= 4; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        const ny = iy + dy;
        if (ny < 0 || ny >= height) continue;
        const row = ny * width;
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue;
          const nx = ix + dx;
          if (nx < 0 || nx >= width) continue;
          if (siteGrid[row + nx] === -1) {
            siteGrid[row + nx] = id;
            return;
          }
        }
      }
    }
  };

  for (let iter = 0; iter < iterations; iter++) {
    siteGrid.fill(-1);
    for (let i = 0; i < targetCount; i++) {
      placeSiteUnique(i, siteX[i], siteY[i]);
    }

    // Pass 1: Exact 1D nearest-site along every column (forward + backward scan)
    for (let x = 0; x < width; x++) {
      let lastY = -1;
      let lastId = -1;
      for (let y = 0; y < height; y++) {
        const idx = y * width + x;
        const sid = siteGrid[idx];
        if (sid >= 0) {
          lastY = y;
          lastId = sid;
          colDistSq[idx] = 0;
          colSiteId[idx] = sid;
        } else if (lastY >= 0) {
          const dy = y - lastY;
          colDistSq[idx] = dy * dy;
          colSiteId[idx] = lastId;
        } else {
          colDistSq[idx] = INF;
          colSiteId[idx] = -1;
        }
      }

      let nextY = -1;
      let nextId = -1;
      for (let y = height - 1; y >= 0; y--) {
        const idx = y * width + x;
        const sid = siteGrid[idx];
        if (sid >= 0) {
          nextY = y;
          nextId = sid;
        } else if (nextY >= 0) {
          const dy = nextY - y;
          const dSq = dy * dy;
          if (dSq < colDistSq[idx]) {
            colDistSq[idx] = dSq;
            colSiteId[idx] = nextId;
          }
        }
      }
    }

    sumW.fill(0);
    sumX.fill(0);
    sumY.fill(0);
    sumTone.fill(0);
    cellArea.fill(0);

    // Pass 2: Exact 1D parabolic lower envelope along every row -> exact 2D Voronoi ownership
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let k = -1;
      for (let q = 0; q < width; q++) {
        const fq = colDistSq[row + q];
        if (fq >= INF) continue;
        if (k < 0) {
          k = 0;
          v[0] = q;
          z[0] = -Infinity;
          z[1] = Infinity;
          continue;
        }
        let s = (fq + q * q - (colDistSq[row + v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
        while (k > 0 && s <= z[k]) {
          k--;
          s = (fq + q * q - (colDistSq[row + v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
        }
        if (s <= z[k]) {
          v[0] = q;
          z[0] = -Infinity;
          z[1] = Infinity;
          k = 0;
        } else {
          k++;
          v[k] = q;
          z[k] = s;
          z[k + 1] = Infinity;
        }
      }

      if (k < 0) continue;

      let envIdx = 0;
      for (let q = 0; q < width; q++) {
        while (z[envIdx + 1] < q) envIdx++;
        const owner = colSiteId[row + v[envIdx]];
        if (owner >= 0) {
          const d = darkness[row + q];
          const w = rho[row + q] + 0.0005;
          sumW[owner] += w;
          sumX[owner] += q * w;
          sumY[owner] += y * w;
          sumTone[owner] += d;
          cellArea[owner]++;
        }
      }
    }

    // Move each site to its exact darkness-weighted Voronoi centroid
    for (let i = 0; i < targetCount; i++) {
      const sw = sumW[i];
      if (sw > 1e-6) {
        siteX[i] = clamp(sumX[i] / sw, 0, width - 1);
        siteY[i] = clamp(sumY[i] / sw, 0, height - 1);
      }
    }
  }

  // Emit relaxed stipple dots sized by cell darkness & user weight floor/ceiling
  const stipples: StipplePoint[] = [];
  const minR = 0.5 * spacing * params.minWidthRatio;
  const maxR = 0.5 * spacing * params.maxWidthRatio;

  for (let i = 0; i < targetCount; i++) {
    const area = cellArea[i];
    if (area <= 0) continue;
    const avgTone = clamp(sumTone[i] / area, 0, 1);
    if (avgTone <= 0.035 && params.minWidthRatio <= 0.001) continue;

    // Combine density-equalized cell darkness mass with subtle tone-based radius modulation
    const massRadius = Math.sqrt(Math.max(0, sumTone[i]) / Math.PI);
    const toneScale = 0.45 + 0.55 * Math.sqrt(avgTone);
    const desiredR = massRadius * (params.minWidthRatio + (params.maxWidthRatio - params.minWidthRatio) * toneScale);
    const r = clamp(desiredR, minR, maxR);
    if (r >= 0.4) {
      stipples.push({ x: siteX[i], y: siteY[i], r });
    }
  }

  return stipples;
}

/** Rasterize polylines & stipples into an exact 1-bit ink mask (0 or 255). */
function rasterizeEngravingMask(
  width: number,
  height: number,
  polylines: VariableWidthPolyline[],
  stipples: StipplePoint[]
): Uint8Array {
  const mask = new Uint8Array(width * height);

  const stampDisc = (cx: number, cy: number, radius: number) => {
    if (radius <= 0.15) return;
    const rCeil = Math.ceil(radius);
    const rSq = radius * radius;
    const x0 = Math.max(0, Math.floor(cx - rCeil));
    const x1 = Math.min(width - 1, Math.ceil(cx + rCeil));
    const y0 = Math.max(0, Math.floor(cy - rCeil));
    const y1 = Math.min(height - 1, Math.ceil(cy + rCeil));
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const dySq = dy * dy;
      const row = y * width;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dySq <= rSq) {
          mask[row + x] = 255;
        }
      }
    }
  };

  for (let i = 0; i < polylines.length; i++) {
    const pl = polylines[i];
    const pts = pl.points;
    const ws = pl.widths;
    const nPts = ws.length;
    for (let k = 0; k < nPts - 1; k++) {
      const x0 = pts[k * 2];
      const y0 = pts[k * 2 + 1];
      const x1 = pts[(k + 1) * 2];
      const y1 = pts[(k + 1) * 2 + 1];
      const r0 = ws[k] * 0.5;
      const r1 = ws[k + 1] * 0.5;
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(dist / Math.max(0.6, Math.min(r0, r1) * 0.75 + 0.5)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        stampDisc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r0 + (r1 - r0) * t);
      }
    }
  }

  for (let i = 0; i < stipples.length; i++) {
    const st = stipples[i];
    stampDisc(st.x, st.y, st.r);
  }

  return mask;
}

/**
 * Exact Felzenszwalb-Huttenlocher 1D squared Euclidean distance transform in O(n).
 * Given `f[0..n-1]`, writes `d[q] = min_p ((q - p)^2 + f[p])`.
 */
function edt1d(
  f: Float32Array,
  n: number,
  out: Float32Array,
  v: Int32Array,
  z: Float32Array
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;

  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const diff = q - v[k];
    out[q] = diff * diff + f[v[k]];
  }
}

/**
 * Exact 2D squared Euclidean distance transform to the nearest ZERO pixel in `binaryMask`.
 */
export function computeSquaredDistanceTransform(
  binaryMask: Uint8Array,
  width: number,
  height: number
): Float32Array {
  const INF = 1e12;
  const n = width * height;
  const tmp = new Float32Array(n);
  const dst = new Float32Array(n);
  const maxDim = Math.max(width, height);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  // Transform columns in 64-column strips for L1 cache locality on large 4K masks
  const STRIP = 64;
  for (let xs = 0; xs < width; xs += STRIP) {
    const xe = Math.min(width, xs + STRIP);
    for (let x = xs; x < xe; x++) {
      for (let y = 0; y < height; y++) {
        f[y] = binaryMask[y * width + x] > 127 ? INF : 0;
      }
      edt1d(f, height, d, v, z);
      for (let y = 0; y < height; y++) {
        tmp[y * width + x] = d[y];
      }
    }
  }

  // Transform rows
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      f[x] = tmp[row + x];
    }
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x++) {
      dst[row + x] = d[x];
    }
  }

  return dst;
}

/**
 * Morphological opening preflight via exact Euclidean distance transform.
 * Identifies every raised ink ridge or island narrower than `minBridgeMm` at `printWidthIn`.
 */
export function computeThinRidgePreflight(
  inkMask: Uint8Array,
  width: number,
  height: number,
  printWidthIn: number,
  medium: CarvingMediumId
): { fragileMask: Uint8Array; preflight: FragilityPreflight } {
  const preset = CARVING_MEDIUM_PRESETS[medium] ?? CARVING_MEDIUM_PRESETS['battleship-lino'];
  const physicalWidthMm = Math.max(10, printWidthIn * 25.4);
  const physicalHeightMm = width > 0 ? physicalWidthMm * (height / width) : physicalWidthMm;
  const pxPerMm = width > 0 ? width / physicalWidthMm : 1;
  const minBridgePx = preset.minBridgeMm * pxPerMm;
  const minRadiusPx = minBridgePx * 0.5;
  const minRadiusSq = minRadiusPx * minRadiusPx;

  const n = width * height;
  const fragileMask = new Uint8Array(n);

  let inkPixels = 0;
  for (let p = 0; p < n; p++) {
    if (inkMask[p] > 127) inkPixels++;
  }

  if (inkPixels === 0 || minRadiusPx < 0.75) {
    return {
      fragileMask,
      preflight: {
        medium: preset.id,
        minBridgeMm: preset.minBridgeMm,
        minBridgePx,
        pxPerMm,
        physicalWidthMm: Math.round(physicalWidthMm * 10) / 10,
        physicalHeightMm: Math.round(physicalHeightMm * 10) / 10,
        inkCoveragePct: n > 0 ? Math.round((inkPixels / n) * 1000) / 10 : 0,
        fragilePixelCount: 0,
        fragileSharePct: 0,
        estimatedMinFeatureMm: preset.minBridgeMm,
        status: 'safe',
      },
    };
  }

  // Step 1: Distance from ink pixels to nearest background pixel -> erosion mask (d^2 >= r^2)
  const distToBgSq = computeSquaredDistanceTransform(inkMask, width, height);
  const erodedInverted = new Uint8Array(n); // 0 = survived erosion, 255 = did not survive
  let minCoreDistSq = Infinity;
  for (let p = 0; p < n; p++) {
    if (inkMask[p] > 127) {
      const dSq = distToBgSq[p];
      if (dSq >= minRadiusSq) {
        erodedInverted[p] = 0; // core pixel
      } else {
        erodedInverted[p] = 255;
      }
      if (dSq > 0 && dSq < minCoreDistSq) minCoreDistSq = dSq;
    } else {
      erodedInverted[p] = 255;
    }
  }

  // Step 2: Distance from every pixel to nearest surviving core pixel -> dilation (d^2 <= r^2)
  const distToCoreSq = computeSquaredDistanceTransform(erodedInverted, width, height);

  let fragileCount = 0;
  let maxThinLocalRadiusSq = 0;
  let minThinPeakSq = Infinity;

  for (let p = 0; p < n; p++) {
    if (inkMask[p] > 127 && distToCoreSq[p] > minRadiusSq * 1.04) {
      fragileMask[p] = 255;
      fragileCount++;
      const dSq = distToBgSq[p];
      if (dSq > maxThinLocalRadiusSq) maxThinLocalRadiusSq = dSq;
      if (dSq > 0 && dSq < minThinPeakSq) minThinPeakSq = dSq;
    }
  }

  const fragileSharePct = inkPixels > 0 ? Math.round((fragileCount / inkPixels) * 1000) / 10 : 0;
  const estimatedMinFeatureMm =
    fragileCount > 0
      ? Math.round(((Math.sqrt(Math.max(0.25, maxThinLocalRadiusSq)) * 2) / pxPerMm) * 100) / 100
      : preset.minBridgeMm;

  const status: FragilityPreflight['status'] =
    fragileSharePct >= 15 ? 'fragile' : fragileSharePct >= 4 ? 'caution' : 'safe';

  return {
    fragileMask,
    preflight: {
      medium: preset.id,
      minBridgeMm: preset.minBridgeMm,
      minBridgePx: Math.round(minBridgePx * 100) / 100,
      pxPerMm: Math.round(pxPerMm * 100) / 100,
      physicalWidthMm: Math.round(physicalWidthMm * 10) / 10,
      physicalHeightMm: Math.round(physicalHeightMm * 10) / 10,
      inkCoveragePct: n > 0 ? Math.round((inkPixels / n) * 1000) / 10 : 0,
      fragilePixelCount: fragileCount,
      fragileSharePct,
      estimatedMinFeatureMm,
      status,
    },
  };
}

/** Optional persistent stage cache reused across worker calls for fast interactive tuning. */
export interface EngravingEngineCache {
  darknessKey?: string;
  darkness?: Float32Array;
  tensorKey?: string;
  tensor?: EngravingStructureTensor;
  strokeKey?: string;
  polylines?: VariableWidthPolyline[];
  stipples?: StipplePoint[];
  inkMask?: Uint8Array;
}

export interface EngravingGenerateOptions {
  cache?: EngravingEngineCache;
  imageKey?: string;
  /** Skip expensive 2D EDT thin-ridge preflight (e.g. during fast proxy drags when fragility overlay is off). */
  skipPreflight?: boolean;
  /** Omit cloning/returning raw `polylines` & `stipples` (retained in worker `cache` for on-demand SVG export). */
  omitPolylines?: boolean;
}

function clonePolylinesForTransfer(
  polylines: ReadonlyArray<VariableWidthPolyline>
): VariableWidthPolyline[] {
  return polylines.map((pl) => ({
    points: new Float32Array(pl.points),
    widths: new Float32Array(pl.widths),
    pass: pl.pass,
  }));
}

/** Main entry point: compute engraving strokes/stipples, 1-bit mask, and mm fragility preflight. */
export function generateEngraving(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: EngravingParams,
  options?: EngravingGenerateOptions
): EngravingResult {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));

  if (safeW === 0 || safeH === 0) {
    const empty = new Uint8Array(0);
    return {
      width: safeW,
      height: safeH,
      pattern: params.pattern,
      polylines: [],
      stipples: [],
      inkMask: empty,
      fragileMask: empty,
      preflight: computeThinRidgePreflight(empty, 0, 0, params.printWidthIn, params.medium).preflight,
      strokeCount: 0,
    };
  }

  const n = safeW * safeH;
  const cache = options?.cache;
  const imageKey = options?.imageKey ?? '';

  // Stage 1: Darkness field (independent of pattern, line spacing, angles, medium, printWidthIn)
  const darknessKey = `${imageKey}|${safeW}x${safeH}|${params.contrast}|${params.gamma}|${params.invertTone ? 1 : 0}`;
  let darkness: Float32Array;
  if (
    cache &&
    imageKey !== '' &&
    cache.darknessKey === darknessKey &&
    cache.darkness &&
    cache.darkness.length === n
  ) {
    darkness = cache.darkness;
  } else {
    darkness = buildDarknessField(
      rgba,
      safeW,
      safeH,
      params.contrast,
      params.gamma,
      params.invertTone
    );
    if (cache && imageKey !== '') {
      cache.darknessKey = darknessKey;
      cache.darkness = darkness;
    }
  }

  // Stage 2: Stroke geometry & 1-bit inkMask (independent of `medium` and `printWidthIn`)
  const strokeKey = [
    darknessKey,
    params.pattern,
    params.lineSpacing,
    params.minWidthRatio,
    params.maxWidthRatio,
    params.angleDeg,
    params.waveAmplitude,
    params.waveFrequency,
    params.crossHatchThreshold,
    params.enableSecondaryPass ? 1 : 0,
    params.focusX,
    params.focusY,
    params.spiralMode ? 1 : 0,
    params.flowSmoothRadius,
    params.voronoiIterations,
    params.guillocheStyle,
    params.guillocheStrands,
    params.guillocheLobes,
    params.guillochePhaseMod,
  ].join('|');

  let polylines: VariableWidthPolyline[];
  let stipples: StipplePoint[];
  let inkMask: Uint8Array;

  if (
    cache &&
    imageKey !== '' &&
    cache.strokeKey === strokeKey &&
    cache.inkMask &&
    cache.inkMask.length === n &&
    cache.polylines &&
    cache.stipples
  ) {
    polylines = cache.polylines;
    stipples = cache.stipples;
    inkMask = cache.inkMask;
  } else {
    polylines = [];
    stipples = [];

    if (params.pattern === 'flow-hatch') {
      const tensorKey = `${darknessKey}|${params.flowSmoothRadius}`;
      let tensor: EngravingStructureTensor;
      if (
        cache &&
        imageKey !== '' &&
        cache.tensorKey === tensorKey &&
        cache.tensor &&
        cache.tensor.sxx.length === n
      ) {
        tensor = cache.tensor;
      } else {
        tensor = computeEngravingStructureTensor(darkness, safeW, safeH, params.flowSmoothRadius);
        if (cache && imageKey !== '') {
          cache.tensorKey = tensorKey;
          cache.tensor = tensor;
        }
      }
      const { tx, ty } = resolveEngravingTangentField(tensor, n, params.angleDeg);
      polylines = generateFlowHatchLines(darkness, safeW, safeH, params, tx, ty, false, 0.05, 0);
      if (params.enableSecondaryPass) {
        const secondary = generateFlowHatchLines(
          darkness,
          safeW,
          safeH,
          params,
          tx,
          ty,
          true,
          params.crossHatchThreshold,
          1
        );
        polylines = polylines.concat(secondary);
      }
    } else if (params.pattern === 'parallel') {
      polylines = generateParallelLines(darkness, safeW, safeH, params, params.angleDeg, 0.04, 0, 1.0);
    } else if (params.pattern === 'crosshatch') {
      const p0 = generateParallelLines(darkness, safeW, safeH, params, params.angleDeg, 0.05, 0, 0.9);
      const p1 = generateParallelLines(
        darkness,
        safeW,
        safeH,
        params,
        (params.angleDeg + 60) % 180,
        params.crossHatchThreshold,
        1,
        0.78
      );
      polylines = p0.concat(p1);
      if (params.enableSecondaryPass) {
        const p2 = generateParallelLines(
          darkness,
          safeW,
          safeH,
          params,
          (params.angleDeg + 120) % 180,
          Math.min(0.92, params.crossHatchThreshold + 0.18),
          2,
          0.65
        );
        polylines = polylines.concat(p2);
      }
    } else if (params.pattern === 'concentric') {
      polylines = generateConcentricLines(darkness, safeW, safeH, params);
    } else if (params.pattern === 'guilloche') {
      polylines = generateGuillocheLines(darkness, safeW, safeH, params, undefined, 0.04, 0, 0.78);
      if (params.enableSecondaryPass && params.guillocheStyle !== 'rosette') {
        const secondary = generateGuillocheLines(
          darkness,
          safeW,
          safeH,
          params,
          (params.angleDeg + 90) % 180,
          params.crossHatchThreshold,
          1,
          0.65
        );
        polylines = polylines.concat(secondary);
      }
    } else if (params.pattern === 'stipple') {
      stipples = generateStipples(darkness, safeW, safeH, params);
    }

    inkMask = rasterizeEngravingMask(safeW, safeH, polylines, stipples);
    if (cache && imageKey !== '') {
      cache.strokeKey = strokeKey;
      cache.polylines = polylines;
      cache.stipples = stipples;
      cache.inkMask = inkMask;
    }
  }

  // Stage 3: Thin-ridge fragility preflight (skipped on fast proxy renders when fragility overlay is off)
  let fragileMask: Uint8Array;
  let preflight: FragilityPreflight;
  if (options?.skipPreflight) {
    const preset = CARVING_MEDIUM_PRESETS[params.medium] ?? CARVING_MEDIUM_PRESETS['battleship-lino'];
    const physicalWidthMm = Math.max(10, params.printWidthIn * 25.4);
    const physicalHeightMm = safeW > 0 ? physicalWidthMm * (safeH / safeW) : physicalWidthMm;
    const pxPerMm = safeW / physicalWidthMm;
    fragileMask = new Uint8Array(0);
    preflight = {
      medium: params.medium,
      minBridgeMm: preset.minBridgeMm,
      minBridgePx: Math.round(preset.minBridgeMm * pxPerMm * 100) / 100,
      physicalWidthMm: Math.round(physicalWidthMm * 10) / 10,
      physicalHeightMm: Math.round(physicalHeightMm * 10) / 10,
      pxPerMm: Math.round(pxPerMm * 100) / 100,
      inkCoveragePct: 0,
      fragilePixelCount: 0,
      fragileSharePct: 0,
      estimatedMinFeatureMm: preset.minBridgeMm,
      status: 'safe',
    };
  } else {
    const res = computeThinRidgePreflight(
      inkMask,
      safeW,
      safeH,
      params.printWidthIn,
      params.medium
    );
    fragileMask = res.fragileMask;
    preflight = res.preflight;
  }

  // Clone cached buffers before returning when caller owns a persistent worker cache (safe for Transferables)
  const outInkMask = cache ? new Uint8Array(inkMask) : inkMask;
  const outPolylines = options?.omitPolylines
    ? []
    : cache
      ? clonePolylinesForTransfer(polylines)
      : polylines;
  const outStipples = options?.omitPolylines ? [] : stipples;

  return {
    width: safeW,
    height: safeH,
    pattern: params.pattern,
    polylines: outPolylines,
    stipples: outStipples,
    inkMask: outInkMask,
    fragileMask,
    preflight,
    strokeCount: polylines.length + stipples.length,
  };
}

/** Render preview RGBA buffer with ink/paper colors and optional crimson fragility overlay (packed Uint32Array write). */
export function renderEngravingPreviewRgba(
  result: EngravingResult,
  inkHex: string,
  paperHex: string,
  showFragilityOverlay: boolean,
  targetRgba?: Uint8ClampedArray
): Uint8ClampedArray {
  const { width, height, inkMask, fragileMask } = result;
  const n = width * height;
  const out = targetRgba && targetRgba.length >= n * 4 ? targetRgba : new Uint8ClampedArray(n * 4);
  if (n === 0) return out;
  const ink = hexToRgb(inkHex);
  const paper = hexToRgb(paperHex);
  const inkPacked = ((255 << 24) | (ink.b << 16) | (ink.g << 8) | ink.r) >>> 0;
  const paperPacked = ((255 << 24) | (paper.b << 16) | (paper.g << 8) | paper.r) >>> 0;
  const fragilePacked = ((255 << 24) | (72 << 16) | (29 << 8) | 225) >>> 0;
  const useFragile = showFragilityOverlay && fragileMask.length === n;

  if (out.byteOffset % 4 === 0) {
    const out32 = new Uint32Array(out.buffer, out.byteOffset, n);
    if (useFragile) {
      for (let p = 0; p < n; p++) {
        out32[p] = fragileMask[p] > 127 ? fragilePacked : inkMask[p] > 127 ? inkPacked : paperPacked;
      }
    } else {
      for (let p = 0; p < n; p++) {
        out32[p] = inkMask[p] > 127 ? inkPacked : paperPacked;
      }
    }
    return out;
  }

  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (useFragile && fragileMask[p] > 127) {
      out[i] = 225;
      out[i + 1] = 29;
      out[i + 2] = 72;
      out[i + 3] = 255;
    } else if (inkMask[p] > 127) {
      out[i] = ink.r;
      out[i + 1] = ink.g;
      out[i + 2] = ink.b;
      out[i + 3] = 255;
    } else {
      out[i] = paper.r;
      out[i + 1] = paper.g;
      out[i + 2] = paper.b;
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * Export clean physical-mm Vector SVG (exact variable-width ribbons / circles)
 * suitable for laser cutters, pen plotters, Cricut, or CNC toolpath import.
 */
export function buildEngravingSvg(
  result: EngravingResult,
  options: {
    inkHex: string;
    paperHex: string;
    includeBackground: boolean;
    mirrored: boolean;
    physicalWidthMm: number;
  }
): string {
  const { width, height, polylines, stipples } = result;
  if (width === 0 || height === 0) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>';
  }
  const mmPerPx = options.physicalWidthMm / width;
  const physicalHeightMm = height * mmPerPx;
  const fmt = (v: number) => (Math.round(v * 100) / 100).toString();
  const mapX = (x: number) => (options.mirrored ? (width - x) * mmPerPx : x * mmPerPx);
  const mapY = (y: number) => y * mmPerPx;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(options.physicalWidthMm)}mm" height="${fmt(
      physicalHeightMm
    )}mm" viewBox="0 0 ${fmt(options.physicalWidthMm)} ${fmt(physicalHeightMm)}">`
  );

  if (options.includeBackground) {
    parts.push(
      `  <rect x="0" y="0" width="${fmt(options.physicalWidthMm)}" height="${fmt(
        physicalHeightMm
      )}" fill="${options.paperHex}" />`
    );
  }

  if (polylines.length > 0) {
    // Emit variable-width tapered filled ribbons so laser/plotter/vector apps preserve exact width modulation
    parts.push(`  <g fill="${options.inkHex}" stroke="none">`);
    for (let i = 0; i < polylines.length; i++) {
      const pl = polylines[i];
      const pts = pl.points;
      const ws = pl.widths;
      const nPts = ws.length;
      if (nPts < 2) continue;

      const leftSide: string[] = [];
      const rightSide: string[] = [];

      for (let k = 0; k < nPts; k++) {
        const px = mapX(pts[k * 2]);
        const py = mapY(pts[k * 2 + 1]);
        const prevIdx = Math.max(0, k - 1);
        const nextIdx = Math.min(nPts - 1, k + 1);
        const dx = mapX(pts[nextIdx * 2]) - mapX(pts[prevIdx * 2]);
        const dy = mapY(pts[nextIdx * 2 + 1]) - mapY(pts[prevIdx * 2 + 1]);
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const halfW = Math.max(0.05, ws[k] * mmPerPx * 0.5);
        leftSide.push(`${fmt(px + nx * halfW)},${fmt(py + ny * halfW)}`);
        rightSide.push(`${fmt(px - nx * halfW)},${fmt(py - ny * halfW)}`);
      }
      rightSide.reverse();
      const d = `M ${leftSide[0]} L ${leftSide.slice(1).join(' ')} L ${rightSide.join(' ')} Z`;
      parts.push(`    <path d="${d}" />`);
    }
    parts.push('  </g>');
  }

  if (stipples.length > 0) {
    parts.push(`  <g fill="${options.inkHex}" stroke="none">`);
    for (let i = 0; i < stipples.length; i++) {
      const st = stipples[i];
      parts.push(
        `    <circle cx="${fmt(mapX(st.x))}" cy="${fmt(mapY(st.y))}" r="${fmt(
          Math.max(0.05, st.r * mmPerPx)
        )}" />`
      );
    }
    parts.push('  </g>');
  }

  parts.push('</svg>');
  return parts.join('\n');
}
