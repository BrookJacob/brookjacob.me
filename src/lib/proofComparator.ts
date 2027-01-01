/**
 * Reduction Proof Comparator Engine
 *
 * Pure TypeScript module (zero DOM requirement) providing:
 *   - Cumulative pass simulation (paper + passes 1..N) using either 16-band
 *     Kubelka-Munk (`inkBlending.ts`) or Quantization Studio's `overprint.ts`,
 *     with adjustable ink-gain/spread and deterministic density variation.
 *   - Pixel-wise CIEDE2000 ΔE difference map + heatmap visualization.
 *   - Per-region breakdown separating color/opacity offset, missing/stray ink
 *     coverage defects, and residual registration drift (mm & degrees at DPI).
 *   - Multi-scan edition variation spread calculation.
 *   - Non-destructive re-planning of remaining passes N+1..K using the measured
 *     pass N proof as the new substrate (via `recipeSolver.ts`).
 *   - Synthetic proof scan generator for instant zero-print testing.
 */
import { ciede2000 } from './color';
import { hexToRgb, rgbToHex, rgbToLab, rgbToLabInto, srgbToLinear, linearToSrgb } from './colorMath';
import { boxBlurFloat } from './dspUtils';
import {
  SPECTRUM_BANDS,
  blendKubelkaMunkKS,
  computeOpacityEstimate,
  hexToSpectrum,
  inferKSFromSpectrum,
  mixKubelkaMunkKS,
  spectrumToSrgbBytes,
} from './inkBlending';
import type { InkRecord, RecipeIngredient } from './inkLibrary';
import { blend as overprintBlend, type LinearRgb, type OverprintMode } from './overprint';
import { solveInkRecipes, type RecipeCandidate } from './recipeSolver';

export type SimulationEngine = 'spectral-km' | 'quantization-overprint';

export interface ComparatorPassConfig {
  /** 1-based pass order */
  pass: number;
  label: string;
  /** Target appearance from Quantization Studio */
  nominalHex: string;
  /** Optional solved ink hex from Quantization Studio */
  inkHex?: string;
  /** Optional bound Ink Library record */
  inkRecord?: InkRecord;
  /** Optional multi-ink recipe assigned to this pass */
  recipe?: RecipeIngredient[];
  /** Optional full mask (width*height, >127 = printed on this pass). If omitted, derived from labels >= pass-1 */
  mask?: Uint8Array;
}

export interface ProofSimulationOptions {
  width: number;
  height: number;
  /** Label map 0..K-1 matching Quantization Studio */
  labels: Uint8Array;
  paperHex: string;
  passes: ReadonlyArray<ComparatorPassConfig>;
  /** Simulate paper + passes 1..upToPass */
  upToPass: number;
  engine: SimulationEngine;
  overprintMode: OverprintMode;
  inkOpacity: number; // 0..100
  /** Ink gain / spread radius in pixels (-2..+4, positive expands printed ink) */
  inkGainPx: number;
  /** Deterministic spatial ink-density variation (0..0.25) */
  densityVariation: number;
  /** Optional Ink Library lookup for multi-ink recipe resolution */
  inksById?: Map<string, InkRecord>;
  /** Optional alternate paper color or custom label colors for visual preview */
  seed?: number;
}

export interface RegionBreakdown {
  passIndex: number; // 0..K-1 (or -1 for paper highlight if separate)
  label: string;
  expectedHex: string;
  measuredMeanHex: string;
  pixelCount: number;
  meanDeltaE: number;
  p95DeltaE: number;
  /** Median shift (measured - expected) in CIELAB */
  deltaL: number;
  deltaA: number;
  deltaB: number;
  /** Fraction of pixels in this region showing missing-ink / stray-ink discrepancy */
  coverageDefectPct: number;
}

export interface RegistrationEstimate {
  dxPx: number;
  dyPx: number;
  dxMm: number;
  dyMm: number;
  rotDeg: number;
  confidence: number;
}

export interface DiscrepancySummary {
  meanDeltaE: number;
  p95DeltaE: number;
  maxDeltaE: number;
  pixelCount: number;
  colorOffsetSummary: { deltaL: number; deltaA: number; deltaB: number; magnitude: number };
  missingInkPct: number;
  strayInkPct: number;
  registration: RegistrationEstimate;
  regions: RegionBreakdown[];
  marginSwatchCheck?: {
    expectedHex: string;
    measuredHex: string;
    deltaE: number;
    note: string;
  };
}

export interface PassDriftRecord {
  pass: number;
  dxMm: number;
  dyMm: number;
  rotDeg: number;
  meanDeltaE: number;
  p95DeltaE: number;
}

/** Smooth deterministic hash noise in [-1, +1] for realistic brayer unevenness. */
function smoothDensityNoise(x: number, y: number, seed: number): number {
  const s1 = Math.sin(x * 0.043 + y * 0.029 + seed * 1.37);
  const s2 = Math.cos(x * 0.017 - y * 0.051 + seed * 2.13);
  const s3 = Math.sin((x + y) * 0.011 + seed * 0.71);
  const s4 = Math.sin(x * 0.17 - y * 0.13 + seed * 3.17) * Math.cos(x * 0.09 + y * 0.21 + seed * 1.9);
  return Math.max(-1, Math.min(1, (s1 + s2 + s3 + s4 * 1.4) / 3.2));
}

/** Apply morphological ink gain (dilation if >0, erosion if <0) to a binary mask via O(W·H) separable 1D passes. */
function applyMaskGain(
  mask: Uint8Array,
  width: number,
  height: number,
  radiusPx: number
): Uint8Array {
  const r = Math.round(radiusPx);
  if (r === 0 || width <= 0 || height <= 0) return mask;
  const absR = Math.min(4, Math.abs(r));
  const isDilate = r > 0;
  const n = width * height;
  const horiz = new Uint8Array(n);
  const out = new Uint8Array(n);
  const maxX = width - 1;
  const maxY = height - 1;

  // Separable horizontal pass: counts matching target pixels (1 for dilate, 0 for erode) in [x-absR..x+absR]
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let hits = 0;
    for (let dx = 0; dx <= Math.min(absR, maxX); dx++) {
      const val = mask[row + dx] > 127 ? 1 : 0;
      if (isDilate ? val === 1 : val === 0) hits++;
    }
    for (let x = 0; x < width; x++) {
      horiz[row + x] = isDilate ? (hits > 0 ? 1 : 0) : hits > 0 ? 0 : 1;
      const remX = x - absR;
      if (remX >= 0) {
        const rv = mask[row + remX] > 127 ? 1 : 0;
        if (isDilate ? rv === 1 : rv === 0) hits--;
      }
      const addX = x + absR + 1;
      if (addX <= maxX) {
        const av = mask[row + addX] > 127 ? 1 : 0;
        if (isDilate ? av === 1 : av === 0) hits++;
      }
    }
  }

  // Separable vertical pass (row-major using a 1D running column-hit strip)
  const colHits = new Int16Array(width);
  for (let dy = 0; dy <= Math.min(absR, maxY); dy++) {
    const row = dy * width;
    for (let x = 0; x < width; x++) {
      const v = horiz[row + x];
      if (isDilate ? v === 1 : v === 0) colHits[x]++;
    }
  }
  for (let y = 0; y < height; y++) {
    const outRow = y * width;
    const remY = y - absR;
    const addY = y + absR + 1;
    const remRow = remY >= 0 ? remY * width : -1;
    const addRow = addY <= maxY ? addY * width : -1;
    for (let x = 0; x < width; x++) {
      const hit = isDilate ? colHits[x] > 0 : colHits[x] === 0;
      out[outRow + x] = hit ? 255 : 0;
      if (remRow >= 0) {
        const rv = horiz[remRow + x];
        if (isDilate ? rv === 1 : rv === 0) colHits[x]--;
      }
      if (addRow >= 0) {
        const av = horiz[addRow + x];
        if (isDilate ? av === 1 : av === 0) colHits[x]++;
      }
    }
  }
  return out;
}

/** Resolve a pass's effective 16-band K and S spectra from recipe, library ink, or nominal hex. */
function resolvePassKS(
  pass: ComparatorPassConfig,
  inksById?: Map<string, InkRecord>
): { k: Float32Array; s: Float32Array } {
  if (pass.recipe && pass.recipe.length > 0 && inksById) {
    const comps = pass.recipe
      .map((ing) => {
        const rec = inksById.get(ing.inkId);
        if (!rec) return null;
        const strength = rec.isExtender ? 1.0 : Math.max(0.1, rec.tintStrength || 1.0);
        return { k: rec.kSpectrum, s: rec.sSpectrum, weight: ing.ratio * strength };
      })
      .filter((c): c is { k: number[]; s: number[]; weight: number } => c !== null);
    if (comps.length > 0) {
      const mixed = mixKubelkaMunkKS(comps, true);
      return { k: mixed.k, s: mixed.s };
    }
  }

  if (pass.inkRecord) {
    return {
      k: new Float32Array(pass.inkRecord.kSpectrum),
      s: new Float32Array(pass.inkRecord.sSpectrum),
    };
  }

  const spec = hexToSpectrum(pass.inkHex ?? pass.nominalHex);
  const derived = inferKSFromSpectrum(spec, 1.0, 'semi-transparent');
  return { k: derived.k, s: derived.s };
}

/**
 * Simulate the physical printed state after pass N (`paper + passes 1..upToPass`).
 * Uses either 16-band spectral Kubelka-Munk or Quantization Studio's linear RGB `overprint.ts`.
 */
export function simulateProofState(opts: ProofSimulationOptions): {
  rgba: Uint8ClampedArray;
  passResultRgb: Array<[number, number, number]>;
  paperRgb: [number, number, number];
  inkedMask: Uint8Array;
} {
  const { width, height, labels, paperHex, passes, engine, overprintMode, inkGainPx, densityVariation } = opts;
  const numPixels = width * height;
  const upTo = Math.max(0, Math.min(passes.length, opts.upToPass));
  const seed = opts.seed ?? 1;

  const pRgb = hexToRgb(paperHex);
  const paperRgb: [number, number, number] = [pRgb.r, pRgb.g, pRgb.b];
  const paperSpec = hexToSpectrum(paperHex);
  const paperLin: LinearRgb = [
    srgbToLinear(pRgb.r / 255),
    srgbToLinear(pRgb.g / 255),
    srgbToLinear(pRgb.b / 255),
  ];

  // Build effective per-pass masks (apply optional morphological ink gain)
  const masks: Uint8Array[] = [];
  for (let i = 0; i < upTo; i++) {
    const pass = passes[i];
    let rawMask: Uint8Array;
    if (pass.mask && pass.mask.length === numPixels) {
      rawMask = pass.mask;
    } else {
      rawMask = new Uint8Array(numPixels);
      for (let p = 0; p < numPixels; p++) {
        rawMask[p] = labels[p] !== 255 && labels[p] >= i ? 255 : 0;
      }
    }
    masks.push(inkGainPx !== 0 ? applyMaskGain(rawMask, width, height, inkGainPx) : rawMask);
  }

  // Precompute nominal pass result colors (for fast path + stats breakdown)
  const passKS = passes.slice(0, upTo).map((p) => resolvePassKS(p, opts.inksById));
  const passNominalLin: LinearRgb[] = passes.slice(0, upTo).map((p) => {
    const rgb = hexToRgb(p.inkHex ?? p.nominalHex);
    return [srgbToLinear(rgb.r / 255), srgbToLinear(rgb.g / 255), srgbToLinear(rgb.b / 255)];
  });

  const opacity = Math.max(0, Math.min(1, opts.inkOpacity / 100));
  const passResultRgb: Array<[number, number, number]> = [];
  if (engine === 'spectral-km') {
    let runningSpec = new Float32Array(paperSpec);
    for (let i = 0; i < upTo; i++) {
      runningSpec = new Float32Array(
        blendKubelkaMunkKS(runningSpec, passKS[i].k, passKS[i].s, 1.0)
      );
      passResultRgb.push(spectrumToSrgbBytes(runningSpec));
    }
  } else {
    let runningLin: LinearRgb = [...paperLin];
    for (let i = 0; i < upTo; i++) {
      runningLin = overprintBlend(runningLin, passNominalLin[i], opacity, overprintMode);
      passResultRgb.push([
        Math.min(255, Math.max(0, Math.round(linearToSrgb(runningLin[0]) * 255))),
        Math.min(255, Math.max(0, Math.round(linearToSrgb(runningLin[1]) * 255))),
        Math.min(255, Math.max(0, Math.round(linearToSrgb(runningLin[2]) * 255))),
      ]);
    }
  }

  // Cache exact composited RGB by pass-active bitmask (and quantized noise bin when densityVariation > 0)
  const comboCache = new Map<number, [number, number, number]>();
  const noiseComboCache = new Map<number, [number, number, number]>();
  const inkedMask = new Uint8Array(numPixels);
  const rgba = new Uint8ClampedArray(numPixels * 4);
  const tmpA = new Float32Array(SPECTRUM_BANDS);
  const tmpB = new Float32Array(SPECTRUM_BANDS);

  const evalCombo = (
    activeMask: number,
    thicknessScale: number,
    coverageScale = 1.0
  ): [number, number, number] => {
    if (engine === 'spectral-km') {
      tmpA.set(paperSpec);
      for (let i = 0; i < upTo; i++) {
        if ((activeMask & (1 << i)) === 0) continue;
        blendKubelkaMunkKS(tmpA, passKS[i].k, passKS[i].s, thicknessScale, coverageScale, tmpB);
        tmpA.set(tmpB);
      }
      return spectrumToSrgbBytes(tmpA);
    } else {
      let cur: LinearRgb = [...paperLin];
      const effOpacity = Math.max(0.05, Math.min(1, opacity * thicknessScale));
      for (let i = 0; i < upTo; i++) {
        if ((activeMask & (1 << i)) === 0) continue;
        const blended = overprintBlend(cur, passNominalLin[i], effOpacity, overprintMode);
        if (coverageScale < 0.999) {
          const invC = 1 - coverageScale;
          cur = [
            cur[0] * invC + blended[0] * coverageScale,
            cur[1] * invC + blended[1] * coverageScale,
            cur[2] * invC + blended[2] * coverageScale,
          ];
        } else {
          cur = blended;
        }
      }
      return [
        Math.min(255, Math.max(0, Math.round(linearToSrgb(cur[0]) * 255))),
        Math.min(255, Math.max(0, Math.round(linearToSrgb(cur[1]) * 255))),
        Math.min(255, Math.max(0, Math.round(linearToSrgb(cur[2]) * 255))),
      ];
    }
  };

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      let bitmask = 0;
      for (let i = 0; i < upTo && i < 30; i++) {
        if (masks[i][p] > 127) bitmask |= 1 << i;
      }
      if (bitmask !== 0) inkedMask[p] = 1;

      let rgb: [number, number, number];
      if (bitmask === 0) {
        rgb = paperRgb;
      } else if (densityVariation <= 1e-4) {
        let cached = comboCache.get(bitmask);
        if (!cached) {
          cached = evalCombo(bitmask, 1.0, 1.0);
          comboCache.set(bitmask, cached);
        }
        rgb = cached;
      } else {
        const noise = smoothDensityNoise(x, y, seed);
        // Quantize smooth brayer density noise into 33 discrete bins for O(1) K-M LUT reuse (~15-30x faster)
        const noiseBin = Math.max(0, Math.min(32, Math.round((noise + 1) * 16)));
        const cacheKey = bitmask * 64 + noiseBin;
        let cached = noiseComboCache.get(cacheKey);
        if (!cached) {
          const qNoise = noiseBin / 16 - 1;
          const thick = Math.max(0.25, Math.min(1.85, 1 + qNoise * densityVariation * 2.2));
          // Starved roller valleys (qNoise < 0) show subtle paper-tooth ink transfer drop-off
          const coverage =
            qNoise < 0 ? Math.max(0.32, 1 + qNoise * densityVariation * 2.1) : 1.0;
          cached = evalCombo(bitmask, thick, coverage);
          noiseComboCache.set(cacheKey, cached);
        }
        rgb = cached;
      }

      const i = p * 4;
      rgba[i] = rgb[0];
      rgba[i + 1] = rgb[1];
      rgba[i + 2] = rgb[2];
      rgba[i + 3] = 255;
    }
  }

  return { rgba, passResultRgb, paperRgb, inkedMask };
}

/**
 * Compute pixel-wise CIEDE2000 ΔE difference map between simulated state and aligned scan.
 */
export function computeDeltaEMap(
  simRgba: Uint8ClampedArray | Uint8Array,
  scanRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Float32Array {
  const n = width * height;
  const out = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const l1 = rgbToLab(simRgba[i], simRgba[i + 1], simRgba[i + 2]);
    const l2 = rgbToLab(scanRgba[i], scanRgba[i + 1], scanRgba[i + 2]);
    out[p] = ciede2000(l1, l2);
  }
  return out;
}

/**
 * Colorize a ΔE2000 map into a high-contrast accessible heatmap overlay (0 -> deep blue, 3 -> green, 6 -> amber, 12+ -> crimson).
 */
export function renderDeltaEHeatmapRgba(
  deltaEMap: Float32Array,
  width: number,
  height: number,
  maxDeltaE = 15
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const stops: Array<[number, number, number, number]> = [
    [0.0, 22, 52, 92],     // ΔE 0: deep slate-blue (exact match)
    [0.2, 34, 148, 122],   // ~3: teal-green (visually close)
    [0.45, 234, 198, 52],  // ~6.7: warm amber (noticeable)
    [0.75, 222, 86, 48],   // ~11: orange-red (significant)
    [1.0, 178, 22, 88],    // 15+: crimson-magenta (major error)
  ];

  for (let p = 0; p < deltaEMap.length; p++) {
    const t = Math.max(0, Math.min(1, deltaEMap[p] / Math.max(1, maxDeltaE)));
    let s0 = stops[0];
    let s1 = stops[stops.length - 1];
    for (let k = 0; k < stops.length - 1; k++) {
      if (t >= stops[k][0] && t <= stops[k + 1][0]) {
        s0 = stops[k];
        s1 = stops[k + 1];
        break;
      }
    }
    const f = s1[0] > s0[0] ? (t - s0[0]) / (s1[0] - s0[0]) : 0;
    const i = p * 4;
    out[i] = Math.round(s0[1] + (s1[1] - s0[1]) * f);
    out[i + 1] = Math.round(s0[2] + (s1[2] - s0[2]) * f);
    out[i + 2] = Math.round(s0[3] + (s1[3] - s0[3]) * f);
    out[i + 3] = 255;
  }
  return out;
}

/** Compute percentile of a numeric array without sorting the original buffer. */
function percentile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
  return sorted[idx];
}

function edgeMagnitudeGrid(
  rgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  maxDim = 160
): { grad: Float32Array; w: number; h: number; scale: number } {
  const longest = Math.max(srcW, srcH);
  const scale = longest > maxDim ? maxDim / longest : 1;
  const w = Math.max(24, Math.round(srcW * scale));
  const h = Math.max(24, Math.round(srcH * scale));
  const luma = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) / scale));
      const i = (sy * srcW + sx) * 4;
      luma[y * w + x] = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    }
  }
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx = luma[y * w + x + 1] - luma[y * w + x - 1];
      const gy = luma[(y + 1) * w + x] - luma[(y - 1) * w + x];
      grad[y * w + x] = Math.hypot(gx, gy);
    }
  }
  return { grad, w, h, scale };
}

/**
 * Estimate residual translation (dx, dy) and small rotation (rotDeg) between the
 * simulated pass edges and the aligned proof scan edges, converting px -> mm at `scanDpi`.
 */
export function estimateRegistrationOffset(
  simRgba: Uint8ClampedArray | Uint8Array,
  scanRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  scanDpi = 150
): RegistrationEstimate {
  const ref = edgeMagnitudeGrid(simRgba, width, height, 140);
  const tgt = edgeMagnitudeGrid(scanRgba, width, height, 140);
  const { w, h, scale } = ref;

  const maxShift = 8;
  let bestScore = -1;
  let bestDx = 0;
  let bestDy = 0;
  let bestRot = 0;
  let baselineScore = 0;

  const cx = w / 2;
  const cy = h / 2;

  // Coarse rotation + translation edge correlation
  for (const rotDeg of [-2, -1, 0, 1, 2]) {
    const rad = (rotDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    for (let dy = -maxShift; dy <= maxShift; dy++) {
      for (let dx = -maxShift; dx <= maxShift; dx++) {
        let num = 0;
        let denA = 0;
        let denB = 0;
        for (let y = maxShift; y < h - maxShift; y += 2) {
          const ry = y - cy;
          for (let x = maxShift; x < w - maxShift; x += 2) {
            const rx = x - cx;
            const tx = Math.round(rx * cos - ry * sin + cx + dx);
            const ty = Math.round(rx * sin + ry * cos + cy + dy);
            if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
            const a = ref.grad[y * w + x];
            const b = tgt.grad[ty * w + tx];
            num += a * b;
            denA += a * a;
            denB += b * b;
          }
        }
        const score = num / Math.sqrt(Math.max(1e-6, denA * denB));
        if (rotDeg === 0 && dx === 0 && dy === 0) baselineScore = score;
        if (score > bestScore) {
          bestScore = score;
          bestDx = dx;
          bestDy = dy;
          bestRot = rotDeg;
        }
      }
    }
  }

  const dxPx = Math.round((bestDx / scale) * 10) / 10;
  const dyPx = Math.round((bestDy / scale) * 10) / 10;
  const mmPerPx = 25.4 / Math.max(30, scanDpi);

  return {
    dxPx,
    dyPx,
    dxMm: Math.round(dxPx * mmPerPx * 100) / 100,
    dyMm: Math.round(dyPx * mmPerPx * 100) / 100,
    rotDeg: bestRot,
    confidence: Math.max(0, Math.min(1, bestScore + Math.max(0, bestScore - baselineScore) * 0.5)),
  };
}

/**
 * Full comparison analysis separating color/opacity offset, missing/stray ink coverage
 * defects, registration offset, and per-region breakdown.
 */
export function analyzeProofDiscrepancy(params: {
  simRgba: Uint8ClampedArray | Uint8Array;
  scanRgba: Uint8ClampedArray | Uint8Array;
  /** Optional precomputed ΔE map; when omitted, computed in the same fused Lab pass. */
  deltaEMap?: Float32Array;
  labels: Uint8Array;
  inkedMask: Uint8Array;
  paperRgb: [number, number, number];
  passes: ReadonlyArray<ComparatorPassConfig>;
  width: number;
  height: number;
  scanDpi: number;
  marginSwatch?: { expectedHex: string; measuredRgb: [number, number, number] };
  /** Optional output buffer populated with per-pixel ΔE when `deltaEMap` is omitted. */
  outDeltaEMap?: Float32Array;
}): DiscrepancySummary {
  const { simRgba, scanRgba, labels, inkedMask, paperRgb, passes, width, height, scanDpi } = params;
  const n = width * height;
  const hasPrecomputedDe = Boolean(params.deltaEMap && params.deltaEMap.length === n);
  const deltaEMap = params.deltaEMap ?? params.outDeltaEMap ?? new Float32Array(n);
  const paperLab = rgbToLab(paperRgb[0], paperRgb[1], paperRgb[2]);
  const simLab: [number, number, number] = [0, 0, 0];
  const scanLab: [number, number, number] = [0, 0, 0];

  const allDes: number[] = [];
  const sampleStep = Math.max(1, Math.floor(n / 15000));
  let sumDe = 0;
  let maxDe = 0;

  let expectedInkedCount = 0;
  let missingInkCount = 0;
  let expectedPaperCount = 0;
  let strayInkCount = 0;

  const dLs: number[] = [];
  const dAs: number[] = [];
  const dBs: number[] = [];

  interface Acc {
    sumDe: number;
    des: number[];
    sumR: number;
    sumG: number;
    sumB: number;
    expR: number;
    expG: number;
    expB: number;
    dL: number;
    dA: number;
    dB: number;
    defects: number;
    count: number;
  }
  const regionAcc = new Map<number, Acc>();
  const getAcc = (idx: number): Acc => {
    let a = regionAcc.get(idx);
    if (!a) {
      a = { sumDe: 0, des: [], sumR: 0, sumG: 0, sumB: 0, expR: 0, expG: 0, expB: 0, dL: 0, dA: 0, dB: 0, defects: 0, count: 0 };
      regionAcc.set(idx, a);
    }
    return a;
  };

  for (let p = 0; p < n; p++) {
    const i = p * 4;
    rgbToLabInto(simRgba[i], simRgba[i + 1], simRgba[i + 2], simLab, 0);
    rgbToLabInto(scanRgba[i], scanRgba[i + 1], scanRgba[i + 2], scanLab, 0);
    const de = hasPrecomputedDe ? deltaEMap[p] : ciede2000(simLab, scanLab);
    if (!hasPrecomputedDe) deltaEMap[p] = de;

    sumDe += de;
    if (de > maxDe) maxDe = de;
    if (p % sampleStep === 0) allDes.push(de);

    const dPaperSim = ciede2000(simLab, paperLab);
    const dPaperScan = ciede2000(scanLab, paperLab);

    const isInked = inkedMask[p] > 0;
    let isDefect = false;
    if (isInked) {
      expectedInkedCount++;
      // Missing ink: simulated expects strong ink (>10 from paper), scan is close to paper
      if (dPaperSim > 10 && dPaperScan < Math.min(8, dPaperSim * 0.45)) {
        missingInkCount++;
        isDefect = true;
      } else if (p % sampleStep === 0) {
        dLs.push(scanLab[0] - simLab[0]);
        dAs.push(scanLab[1] - simLab[1]);
        dBs.push(scanLab[2] - simLab[2]);
      }
    } else {
      expectedPaperCount++;
      if (dPaperScan > 9) {
        strayInkCount++;
        isDefect = true;
      }
    }

    const lbl = labels[p];
    const acc = getAcc(lbl);
    acc.count++;
    acc.sumDe += de;
    if (acc.count % Math.max(1, sampleStep) === 0 || acc.des.length < 200) acc.des.push(de);
    acc.sumR += scanRgba[i];
    acc.sumG += scanRgba[i + 1];
    acc.sumB += scanRgba[i + 2];
    acc.expR += simRgba[i];
    acc.expG += simRgba[i + 1];
    acc.expB += simRgba[i + 2];
    acc.dL += scanLab[0] - simLab[0];
    acc.dA += scanLab[1] - simLab[1];
    acc.dB += scanLab[2] - simLab[2];
    if (isDefect) acc.defects++;
  }

  const regions: RegionBreakdown[] = [];
  for (const [idx, acc] of Array.from(regionAcc.entries()).sort((a, b) => a[0] - b[0])) {
    const passInfo = passes[idx];
    regions.push({
      passIndex: idx,
      label: passInfo
        ? `Pass ${passInfo.pass} (${passInfo.label})`
        : idx === 255
        ? 'Paper (Step 0)'
        : `Region ${idx + 1}`,
      expectedHex: rgbToHex(acc.expR / acc.count, acc.expG / acc.count, acc.expB / acc.count),
      measuredMeanHex: rgbToHex(acc.sumR / acc.count, acc.sumG / acc.count, acc.sumB / acc.count),
      pixelCount: acc.count,
      meanDeltaE: Math.round((acc.sumDe / acc.count) * 100) / 100,
      p95DeltaE: Math.round(percentile(acc.des, 0.95) * 100) / 100,
      deltaL: Math.round((acc.dL / acc.count) * 100) / 100,
      deltaA: Math.round((acc.dA / acc.count) * 100) / 100,
      deltaB: Math.round((acc.dB / acc.count) * 100) / 100,
      coverageDefectPct: Math.round((acc.defects / acc.count) * 1000) / 10,
    });
  }

  const medL = percentile(dLs, 0.5);
  const medA = percentile(dAs, 0.5);
  const medB = percentile(dBs, 0.5);

  const registration = estimateRegistrationOffset(simRgba, scanRgba, width, height, scanDpi);

  let marginSwatchCheck: DiscrepancySummary['marginSwatchCheck'];
  if (params.marginSwatch) {
    const exp = hexToRgb(params.marginSwatch.expectedHex);
    const expLab = rgbToLab(exp.r, exp.g, exp.b);
    const measLab = rgbToLab(
      params.marginSwatch.measuredRgb[0],
      params.marginSwatch.measuredRgb[1],
      params.marginSwatch.measuredRgb[2]
    );
    const dE = Math.round(ciede2000(expLab, measLab) * 100) / 100;
    marginSwatchCheck = {
      expectedHex: params.marginSwatch.expectedHex,
      measuredHex: rgbToHex(
        params.marginSwatch.measuredRgb[0],
        params.marginSwatch.measuredRgb[1],
        params.marginSwatch.measuredRgb[2]
      ),
      deltaE: dE,
      note:
        dE < 3
          ? 'Margin swatch matches target closely — discrepancies inside the image are likely transfer/pressure or underlayer.'
          : 'Margin swatch itself drifted from target — adjust ink mix ratio before re-printing.',
    };
  }

  return {
    meanDeltaE: Math.round((sumDe / Math.max(1, n)) * 100) / 100,
    p95DeltaE: Math.round(percentile(allDes, 0.95) * 100) / 100,
    maxDeltaE: Math.round(maxDe * 100) / 100,
    pixelCount: n,
    colorOffsetSummary: {
      deltaL: Math.round(medL * 100) / 100,
      deltaA: Math.round(medA * 100) / 100,
      deltaB: Math.round(medB * 100) / 100,
      magnitude: Math.round(Math.hypot(medL, medA, medB) * 100) / 100,
    },
    missingInkPct:
      expectedInkedCount > 0 ? Math.round((missingInkCount / expectedInkedCount) * 1000) / 10 : 0,
    strayInkPct:
      expectedPaperCount > 0 ? Math.round((strayInkCount / expectedPaperCount) * 1000) / 10 : 0,
    registration,
    regions,
    marginSwatchCheck,
  };
}

/**
 * Multi-scan edition variation spread: computes per-pixel RGB spread across multiple
 * proof scans of the same pass so consistent defects stand out from random variation.
 */
export function computeEditionSpread(
  alignedScans: ReadonlyArray<Uint8ClampedArray | Uint8Array>,
  width: number,
  height: number
): { spreadMap: Float32Array; meanSpreadDeltaE: number; p95SpreadDeltaE: number } {
  const n = width * height;
  const spreadMap = new Float32Array(n);
  if (alignedScans.length < 2) {
    return { spreadMap, meanSpreadDeltaE: 0, p95SpreadDeltaE: 0 };
  }
  const m = alignedScans.length;
  const sampleStep = Math.max(1, Math.floor(n / 12000));
  const samples: number[] = [];
  let sum = 0;

  for (let p = 0; p < n; p++) {
    const i = p * 4;
    let mr = 0;
    let mg = 0;
    let mb = 0;
    for (let s = 0; s < m; s++) {
      mr += alignedScans[s][i];
      mg += alignedScans[s][i + 1];
      mb += alignedScans[s][i + 2];
    }
    const meanLab = rgbToLab(mr / m, mg / m, mb / m);
    let maxDe = 0;
    for (let s = 0; s < m; s++) {
      const sLab = rgbToLab(alignedScans[s][i], alignedScans[s][i + 1], alignedScans[s][i + 2]);
      const d = ciede2000(sLab, meanLab);
      if (d > maxDe) maxDe = d;
    }
    spreadMap[p] = maxDe;
    sum += maxDe;
    if (p % sampleStep === 0) samples.push(maxDe);
  }

  return {
    spreadMap,
    meanSpreadDeltaE: Math.round((sum / Math.max(1, n)) * 100) / 100,
    p95SpreadDeltaE: Math.round(percentile(samples, 0.95) * 100) / 100,
  };
}

export interface ReplanPassSuggestion {
  pass: number;
  targetHex: string;
  measuredSubstrateHex: string;
  originalRecipeHex: string;
  originalDeltaE: number;
  suggestedRecipe: RecipeCandidate | null;
  suggestedResultHex: string;
  suggestedDeltaE: number;
  improvementDeltaE: number;
  /** Secondary flag: true if even the best ink adjustment still leaves ΔE > 10 */
  considerRecarving: boolean;
}

/**
 * Re-plan remaining passes (upToPass+1 .. K) using the measured state from the scanned
 * proof as the actual substrate (never overwrites automatically — returns before/after suggestions).
 */
export function replanRemainingPasses(params: {
  passes: ReadonlyArray<ComparatorPassConfig>;
  completedPass: number;
  measuredPassRegionHex: string;
  libraryInks: ReadonlyArray<InkRecord>;
  maxInks?: 1 | 2 | 3;
  allowExtender?: boolean;
}): {
  suggestions: ReplanPassSuggestion[];
  originalFinalMeanDeltaE: number;
  suggestedFinalMeanDeltaE: number;
} {
  const { passes, completedPass, measuredPassRegionHex, libraryInks } = params;
  const maxInks = params.maxInks ?? 3;
  const allowExtender = params.allowExtender ?? true;

  const suggestions: ReplanPassSuggestion[] = [];
  let runningOrigSub = measuredPassRegionHex;
  let runningSuggSub = measuredPassRegionHex;

  for (let idx = completedPass; idx < passes.length; idx++) {
    const pass = passes[idx];
    const targetRgb = hexToRgb(pass.nominalHex);
    const targetLab = rgbToLab(targetRgb.r, targetRgb.g, targetRgb.b);

    // Original pass ink applied over measured substrate
    const origKS = resolvePassKS(pass, new Map(libraryInks.map((i) => [i.id, i])));
    const origSpec = blendKubelkaMunkKS(hexToSpectrum(runningOrigSub), origKS.k, origKS.s, 1.0);
    const [or, og, ob] = spectrumToSrgbBytes(origSpec);
    const originalRecipeHex = rgbToHex(or, og, ob);
    const originalDeltaE = Math.round(ciede2000(rgbToLab(or, og, ob), targetLab) * 100) / 100;

    // Solve adjusted ink recipe over the real measured substrate!
    const candidates = solveInkRecipes(pass.nominalHex, runningSuggSub, libraryInks, {
      maxInks,
      allowExtender,
      opacityPreference: 'any',
      topK: 3,
    });
    const best = candidates[0] ?? null;
    const suggestedResultHex = best?.predictedHex ?? originalRecipeHex;
    const suggestedDeltaE = best?.deltaE ?? originalDeltaE;

    suggestions.push({
      pass: pass.pass,
      targetHex: pass.nominalHex,
      measuredSubstrateHex: runningSuggSub,
      originalRecipeHex,
      originalDeltaE,
      suggestedRecipe: best,
      suggestedResultHex,
      suggestedDeltaE,
      improvementDeltaE: Math.round((originalDeltaE - suggestedDeltaE) * 100) / 100,
      considerRecarving: suggestedDeltaE > 10,
    });

    runningOrigSub = originalRecipeHex;
    runningSuggSub = suggestedResultHex;
  }

  const originalFinalMeanDeltaE =
    suggestions.length > 0
      ? Math.round(
          (suggestions.reduce((acc, s) => acc + s.originalDeltaE, 0) / suggestions.length) * 100
        ) / 100
      : 0;
  const suggestedFinalMeanDeltaE =
    suggestions.length > 0
      ? Math.round(
          (suggestions.reduce((acc, s) => acc + s.suggestedDeltaE, 0) / suggestions.length) * 100
        ) / 100
      : 0;

  return {
    suggestions,
    originalFinalMeanDeltaE,
    suggestedFinalMeanDeltaE,
  };
}

/**
 * Generate a synthetic proof scan from a simulated state with optional controlled defects
 * (shift, color cast, missing-ink dropout) so users can test Tool 2 without printing anything.
 */
export function generateSyntheticProofScan(
  simRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: {
    shiftXpx?: number;
    shiftYpx?: number;
    colorShiftRgb?: [number, number, number];
    dropoutRate?: number;
    paperRgb?: [number, number, number];
  } = {}
): Uint8ClampedArray {
  const dx = Math.round(options.shiftXpx ?? 0);
  const dy = Math.round(options.shiftYpx ?? 0);
  const [cr, cg, cb] = options.colorShiftRgb ?? [0, 0, 0];
  const dropout = options.dropoutRate ?? 0;
  const paper = options.paperRgb ?? [250, 248, 245];
  const out = new Uint8ClampedArray(width * height * 4);

  let seed = 4242;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let y = 0; y < height; y++) {
    const sy = y - dy;
    for (let x = 0; x < width; x++) {
      const sx = x - dx;
      const oi = (y * width + x) * 4;
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
        out[oi] = paper[0];
        out[oi + 1] = paper[1];
        out[oi + 2] = paper[2];
        out[oi + 3] = 255;
        continue;
      }
      if (dropout > 0 && rand() < dropout) {
        out[oi] = paper[0];
        out[oi + 1] = paper[1];
        out[oi + 2] = paper[2];
        out[oi + 3] = 255;
        continue;
      }
      const si = (sy * width + sx) * 4;
      out[oi] = Math.min(255, Math.max(0, Math.round(simRgba[si] + cr)));
      out[oi + 1] = Math.min(255, Math.max(0, Math.round(simRgba[si + 1] + cg)));
      out[oi + 2] = Math.min(255, Math.max(0, Math.round(simRgba[si + 2] + cb)));
      out[oi + 3] = 255;
    }
  }
  return out;
}

export interface PressureRollupDiagnostic {
  /** Low-frequency pressure / roll-up heatmap RGBA (blue = heavy, neutral = even, red/amber = starved/light). */
  pressureMapRgba: Uint8ClampedArray;
  /** Low-frequency RMS lightness imbalance across the print (CIELAB L* units). */
  lowFreqRmsL: number;
  /** High-frequency paper-tooth / texture chatter RMS (CIELAB L* units). */
  highFreqChatterRmsL: number;
  /** 3×3 zone mean signed ΔL* (positive = lighter/under-inked, negative = darker/heavy). */
  zoneGridDeltaL: number[];
  weakestZone: { label: string; deltaL: number };
  heaviestZone: { label: string; deltaL: number };
  recommendation: string;
}

const ZONE_LABELS_3X3 = [
  'Top-Left',
  'Top-Center',
  'Top-Right',
  'Mid-Left',
  'Center',
  'Mid-Right',
  'Bottom-Left',
  'Bottom-Center',
  'Bottom-Right',
];

/**
 * Decompose proof lightness discrepancy (scan L* - simulated L*) into a smooth
 * low-frequency press-pressure / brayer roll-up map vs. high-frequency texture chatter.
 */
export function computePressureRollupMap(
  simRgba: Uint8ClampedArray | Uint8Array,
  scanRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  scaleCeiling = 10
): PressureRollupDiagnostic {
  const n = width * height;
  const rawDeltaL = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const lSim = rgbToLab(simRgba[i], simRgba[i + 1], simRgba[i + 2])[0];
    const lScan = rgbToLab(scanRgba[i], scanRgba[i + 1], scanRgba[i + 2])[0];
    rawDeltaL[p] = lScan - lSim; // + = lighter (starved / low pressure), - = darker (heavy ink)
  }

  // Separable low-pass box filter (radius ~8% of width) to isolate smooth bed/brayer roll-up
  const r = Math.max(4, Math.min(28, Math.round(Math.min(width, height) * 0.08)));
  const lowFreq = boxBlurFloat(rawDeltaL, width, height, r);

  // Compute global mean shift so pressure map highlights SPATIAL unevenness specifically
  let meanL = 0;
  for (let p = 0; p < n; p++) meanL += lowFreq[p];
  meanL /= Math.max(1, n);

  let lowSqSum = 0;
  let highSqSum = 0;
  const zoneSums = new Float64Array(9);
  const zoneCounts = new Uint32Array(9);
  const pressureMapRgba = new Uint8ClampedArray(n * 4);

  for (let y = 0; y < height; y++) {
    const zy = Math.min(2, Math.floor((y * 3) / Math.max(1, height)));
    for (let x = 0; x < width; x++) {
      const zx = Math.min(2, Math.floor((x * 3) / Math.max(1, width)));
      const p = y * width + x;
      const spatial = lowFreq[p] - meanL;
      const high = rawDeltaL[p] - lowFreq[p];
      lowSqSum += spatial * spatial;
      highSqSum += high * high;

      const zIdx = zy * 3 + zx;
      zoneSums[zIdx] += spatial;
      zoneCounts[zIdx]++;

      // Diverging color scale: -scaleCeiling L* (deep blue, heavy ink) -> 0 (neutral gray) -> +scaleCeiling L* (warm red, starved/light)
      const norm = Math.max(-1, Math.min(1, spatial / Math.max(3, scaleCeiling)));
      const i = p * 4;
      if (norm >= 0) {
        pressureMapRgba[i] = Math.round(180 + norm * 65);
        pressureMapRgba[i + 1] = Math.round(180 - norm * 135);
        pressureMapRgba[i + 2] = Math.round(180 - norm * 145);
      } else {
        const t = -norm;
        pressureMapRgba[i] = Math.round(180 - t * 150);
        pressureMapRgba[i + 1] = Math.round(180 - t * 85);
        pressureMapRgba[i + 2] = Math.round(180 + t * 65);
      }
      pressureMapRgba[i + 3] = 255;
    }
  }

  const zoneGridDeltaL = Array.from({ length: 9 }, (_, z) =>
    zoneCounts[z] > 0 ? Math.round((zoneSums[z] / zoneCounts[z]) * 100) / 100 : 0
  );

  let weakIdx = 0;
  let heavyIdx = 0;
  for (let z = 1; z < 9; z++) {
    if (zoneGridDeltaL[z] > zoneGridDeltaL[weakIdx]) weakIdx = z;
    if (zoneGridDeltaL[z] < zoneGridDeltaL[heavyIdx]) heavyIdx = z;
  }

  const lowFreqRmsL = Math.round(Math.sqrt(lowSqSum / Math.max(1, n)) * 100) / 100;
  const highFreqChatterRmsL = Math.round(Math.sqrt(highSqSum / Math.max(1, n)) * 100) / 100;

  let recommendation =
    'Roll-up and press pressure look spatially even across all 9 zones.';
  if (zoneGridDeltaL[weakIdx] > 3.5) {
    recommendation = `Light transfer in ${ZONE_LABELS_3X3[weakIdx]} (+${zoneGridDeltaL[weakIdx].toFixed(
      1
    )} L* lighter than sheet average) — add tissue/newsprint packing under that quadrant or recharge the brayer.`;
  } else if (highFreqChatterRmsL > lowFreqRmsL * 1.8 && highFreqChatterRmsL > 4.5) {
    recommendation = `High-frequency texture chatter (RMS ${highFreqChatterRmsL.toFixed(
      1
    )} L*) dominates over bed tilt — slightly dampen paper or add a drop of extender/oil modifier for smoother lay.`;
  }

  return {
    pressureMapRgba,
    lowFreqRmsL,
    highFreqChatterRmsL,
    zoneGridDeltaL,
    weakestZone: { label: ZONE_LABELS_3X3[weakIdx], deltaL: zoneGridDeltaL[weakIdx] },
    heaviestZone: { label: ZONE_LABELS_3X3[heavyIdx], deltaL: zoneGridDeltaL[heavyIdx] },
    recommendation,
  };
}

/**
 * Refine an InkRecord's 16-band Kubelka-Munk K/S spectra directly from a real
 * proof scan measurement using a damped regularized update (avoids over-fitting a single noisy scan).
 */
export function refineInkKSFromProof(params: {
  ink: InkRecord;
  measuredHex: string;
  blendFactor?: number;
}): { kSpectrum: number[]; sSpectrum: number[]; opacityEstimate: number; nominalHex: string } {
  const alpha = Math.max(0.1, Math.min(0.85, params.blendFactor ?? 0.45));
  const observedSpec = hexToSpectrum(params.measuredHex);
  const inferred = inferKSFromSpectrum(observedSpec, 1.0, params.ink.type);

  const kSpectrum = params.ink.kSpectrum.map((oldK, i) => {
    const next = oldK * (1 - alpha) + inferred.k[i] * alpha;
    return Math.round(Math.max(0, next) * 100000) / 100000;
  });
  const sSpectrum = params.ink.sSpectrum.map((oldS, i) => {
    const next = oldS * (1 - alpha) + inferred.s[i] * alpha;
    return Math.round(Math.max(0, next) * 100000) / 100000;
  });
  const opacityEstimate =
    Math.round(computeOpacityEstimate(kSpectrum, sSpectrum, 1.0) * 1000) / 1000;

  return {
    kSpectrum,
    sSpectrum,
    opacityEstimate,
    nominalHex: params.measuredHex.toLowerCase(),
  };
}
