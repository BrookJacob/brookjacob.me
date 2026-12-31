/**
 * Physically-Based Spectral Kubelka-Munk Pastel Mixing Engine
 *
 * Pure TypeScript module (zero DOM dependencies) adapting the 16-band Smits /
 * Kubelka-Munk engine from `inkBlending.ts` for Caran d'Ache Neocolor II,
 * Soft/Chalk Pastel, and Oil Pastel sticks.
 *
 * Accounts for key real-world pigment limitations:
 *   1. Per-stick tinting strength (e.g., Prussian Blue 159 / Black 009 dominate
 *      Yellow 010 / White 001 at small physical ratios).
 *   2. Per-stick pigment opacity / scattering S (opaque chalky earths & white vs.
 *      semi-transparent phthalo/ultramarine/carmine glazes).
 *   3. Dry wax vs. wet water-soluble optics (wetting lowers scattering S and
 *      deepens chroma into watercolor-like glazes over the toned paper).
 *   4. Endpoint-anchored Smits upsampling so unmixed / pure stick colors keep
 *      exact catalog or scanned-calibration RGB without spectral round-trip drift.
 *   5. Fast 8-band K/S primitives + LUTs for real-time stroke overlap, smudging,
 *      capillary wet-wash advection, and interactive touch-up brushes.
 */
import { ciede2000 } from './color';
import { hexToRgb, linearToSrgb, rgbToHex, rgbToLab, srgbToLinear } from './colorMath';
import {
  OBS_X,
  OBS_Y,
  OBS_Z,
  SMITS_BASES,
  SPECTRUM_BANDS,
  blendKubelkaMunkKS,
  computeOpacityEstimate,
  hexToSpectrum,
  linearRgbToSpectrum,
  spectrumToLab,
  spectrumToSrgbBytes,
  type Spectrum,
} from './inkBlending';
import {
  NEOCOLOR_II_30_SET,
  NEOCOLOR_II_BY_CODE,
  describeOpacity,
  type NeocolorOpacityClass,
  type NeocolorStickDefinition,
} from './neocolorCatalog';
import type { CalibratedStickSwatch, PastelMedium } from './pastelChalk';

export const FAST_BANDS = 8; // Paired 410..690 nm bands derived from 16-band Smits curves

const MIN_REFL = 0.004;
const MAX_REFL = 0.996;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clampRefl(v: number): number {
  return v < MIN_REFL ? MIN_REFL : v > MAX_REFL ? MAX_REFL : v;
}

// Precomputed 8-bit sRGB <-> linear LUTs to keep hot pixel loops free of Math.pow
const SRGB_TO_LIN_256 = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  SRGB_TO_LIN_256[i] = srgbToLinear(i / 255);
}

const LIN_LUT_SIZE = 1024;
const LIN_TO_SRGB_1024 = new Uint8ClampedArray(LIN_LUT_SIZE + 1);
for (let i = 0; i <= LIN_LUT_SIZE; i++) {
  LIN_TO_SRGB_1024[i] = Math.min(255, Math.max(0, Math.round(linearToSrgb(i / LIN_LUT_SIZE) * 255)));
}

function fastLinearToSrgbByte(lin: number): number {
  if (lin <= 0) return 0;
  if (lin >= 1) return 255;
  return LIN_TO_SRGB_1024[Math.round(lin * LIN_LUT_SIZE)];
}

// Exact 8-band pairing of the 16-band CIE 1931 D65 observer & Smits reflectance bases
function pairSum16(src: Float32Array): Float32Array {
  const out = new Float32Array(FAST_BANDS);
  for (let i = 0; i < FAST_BANDS; i++) {
    out[i] = src[i * 2] + src[i * 2 + 1];
  }
  return out;
}

function pairAvg16(src: Float32Array): Float32Array {
  const out = new Float32Array(FAST_BANDS);
  for (let i = 0; i < FAST_BANDS; i++) {
    out[i] = 0.5 * (src[i * 2] + src[i * 2 + 1]);
  }
  return out;
}

const OBS8_X = pairSum16(OBS_X);
const OBS8_Y = pairSum16(OBS_Y);
const OBS8_Z = pairSum16(OBS_Z);

const B8_WHITE = pairAvg16(SMITS_BASES.white);
const B8_CYAN = pairAvg16(SMITS_BASES.cyan);
const B8_MAGENTA = pairAvg16(SMITS_BASES.magenta);
const B8_YELLOW = pairAvg16(SMITS_BASES.yellow);
const B8_RED = pairAvg16(SMITS_BASES.red);
const B8_GREEN = pairAvg16(SMITS_BASES.green);
const B8_BLUE = pairAvg16(SMITS_BASES.blue);

/**
 * Derive physical dry & wet scattering scale S from stick opacityFactor and medium.
 * Higher S = more opaque hiding power (chalk/titanium/oil); lower S = deeper translucent glaze.
 */
export function computePastelScatteringScale(
  opacityFactor: number,
  medium: PastelMedium,
  isWet: boolean
): number {
  const op = clamp(opacityFactor, 0.35, 0.98);
  if (isWet) {
    // Dissolving water-soluble wax in water drops scattering strongly so glazes stay luminous
    const wetBase = medium === 'oil-pastel' ? 1.85 : medium === 'soft-pastel' ? 0.42 : 0.34;
    return wetBase * (0.35 + op * 0.95);
  }
  if (medium === 'oil-pastel') {
    return 1.05 + op * 2.15; // thick buttery impasto
  }
  if (medium === 'soft-pastel') {
    return 0.72 + op * 1.55; // matte calcium-carbonate chalk scattering
  }
  // Native Neocolor II wax pastel
  return 0.85 + op * 1.75;
}

/** Upsample 8-bit sRGB into an 8-band reflectance spectrum written at `out[offset..offset+7]`. */
export function rgbBytesToSpectrum8(
  r: number,
  g: number,
  b: number,
  out: Float32Array,
  offset = 0
): void {
  const sr = SRGB_TO_LIN_256[clamp(Math.round(r), 0, 255)];
  const sg = SRGB_TO_LIN_256[clamp(Math.round(g), 0, 255)];
  const sb = SRGB_TO_LIN_256[clamp(Math.round(b), 0, 255)];

  if (sr <= sg && sr <= sb) {
    if (sg <= sb) {
      const c1 = sg - sr;
      const c2 = sb - sg;
      for (let i = 0; i < FAST_BANDS; i++) {
        out[offset + i] = clampRefl(sr * B8_WHITE[i] + c1 * B8_CYAN[i] + c2 * B8_BLUE[i]);
      }
    } else {
      const c1 = sb - sr;
      const c2 = sg - sb;
      for (let i = 0; i < FAST_BANDS; i++) {
        out[offset + i] = clampRefl(sr * B8_WHITE[i] + c1 * B8_CYAN[i] + c2 * B8_GREEN[i]);
      }
    }
  } else if (sg <= sr && sg <= sb) {
    if (sr <= sb) {
      const c1 = sr - sg;
      const c2 = sb - sr;
      for (let i = 0; i < FAST_BANDS; i++) {
        out[offset + i] = clampRefl(sg * B8_WHITE[i] + c1 * B8_MAGENTA[i] + c2 * B8_BLUE[i]);
      }
    } else {
      const c1 = sb - sg;
      const c2 = sr - sb;
      for (let i = 0; i < FAST_BANDS; i++) {
        out[offset + i] = clampRefl(sg * B8_WHITE[i] + c1 * B8_MAGENTA[i] + c2 * B8_RED[i]);
      }
    }
  } else {
    if (sr <= sg) {
      const c1 = sr - sb;
      const c2 = sg - sr;
      for (let i = 0; i < FAST_BANDS; i++) {
        out[offset + i] = clampRefl(sb * B8_WHITE[i] + c1 * B8_YELLOW[i] + c2 * B8_GREEN[i]);
      }
    } else {
      const c1 = sg - sb;
      const c2 = sr - sg;
      for (let i = 0; i < FAST_BANDS; i++) {
        out[offset + i] = clampRefl(sb * B8_WHITE[i] + c1 * B8_YELLOW[i] + c2 * B8_RED[i]);
      }
    }
  }
}

/** Convert 8-bit sRGB + scalar scattering S into 8-band absorption K written at `outK[offset..offset+7]`. */
export function rgbBytesToK8(
  r: number,
  g: number,
  b: number,
  sVal: number,
  outK: Float32Array,
  offset = 0
): void {
  const sSafe = Math.max(0.05, sVal);
  rgbBytesToSpectrum8(r, g, b, outK, offset);
  for (let i = 0; i < FAST_BANDS; i++) {
    const refl = outK[offset + i];
    const ks = ((1 - refl) * (1 - refl)) / (2 * refl);
    outK[offset + i] = ks * sSafe;
  }
}

/** Convert 8-band K + scalar S (infinite masstone reflectance) back to 8-bit sRGB `[r, g, b]`. */
export function ks8ToSrgbBytes(
  kBuf: Float32Array,
  offset: number,
  sVal: number
): [number, number, number] {
  const invS = 1 / Math.max(0.02, sVal);
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let i = 0; i < FAST_BANDS; i++) {
    const ks = Math.max(0, kBuf[offset + i] * invS);
    const refl = clampRefl(1 + ks - Math.sqrt(ks * ks + 2 * ks));
    X += refl * OBS8_X[i];
    Y += refl * OBS8_Y[i];
    Z += refl * OBS8_Z[i];
  }
  const lr = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  const lg = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  const lb = 0.0557 * X - 0.2040 * Y + 1.0570 * Z;
  return [
    fastLinearToSrgbByte(lr),
    fastLinearToSrgbByte(lg),
    fastLinearToSrgbByte(lb),
  ];
}

// Reusable scratch buffers for single-threaded fast pixel mixing (no per-pixel allocations)
const SCRATCH_K_A = new Float32Array(FAST_BANDS);
const SCRATCH_K_B = new Float32Array(FAST_BANDS);
const SCRATCH_K_M = new Float32Array(FAST_BANDS);

/**
 * Fast, endpoint-anchored 8-band Kubelka-Munk subtractive blend between two sRGB colors.
 *
 * - `weight = 0` returns exact `(r1, g1, b1)`
 * - `weight = 1` returns exact `(r2, g2, b2)`
 * - Identical inputs return exact `(r1, g1, b1)`
 * - Intermediate mixes follow two-flux Kubelka-Munk K/S physics weighted by `tint1/tint2`
 *   and scattering `s1/s2`, turning yellow + blue into authentic green without Smits endpoint drift.
 */
export function mixRgbSubtractiveFast(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
  weight: number,
  tint1 = 1.0,
  tint2 = 1.0,
  s1 = 1.4,
  s2 = 1.4
): [number, number, number] {
  const t = clamp(weight, 0, 1);
  if (t <= 0.001) return [clamp(Math.round(r1), 0, 255), clamp(Math.round(g1), 0, 255), clamp(Math.round(b1), 0, 255)];
  if (t >= 0.999) return [clamp(Math.round(r2), 0, 255), clamp(Math.round(g2), 0, 255), clamp(Math.round(b2), 0, 255)];
  if (Math.abs(r1 - r2) <= 1 && Math.abs(g1 - g2) <= 1 && Math.abs(b1 - b2) <= 1) {
    return [
      clamp(Math.round(r1 * (1 - t) + r2 * t), 0, 255),
      clamp(Math.round(g1 * (1 - t) + g2 * t), 0, 255),
      clamp(Math.round(b1 * (1 - t) + b2 * t), 0, 255),
    ];
  }

  const w1 = (1 - t) * Math.max(0.15, tint1);
  const w2 = t * Math.max(0.15, tint2);
  const invW = 1 / (w1 + w2);
  const n1 = w1 * invW;
  const n2 = w2 * invW;

  // Compute K/S directly (S=1) so `tint1/tint2` controls color dominance cleanly without being skewed by scattering
  rgbBytesToK8(r1, g1, b1, 1.0, SCRATCH_K_A, 0);
  rgbBytesToK8(r2, g2, b2, 1.0, SCRATCH_K_B, 0);

  for (let i = 0; i < FAST_BANDS; i++) {
    SCRATCH_K_M[i] = SCRATCH_K_A[i] * n1 + SCRATCH_K_B[i] * n2;
  }

  const [mr, mg, mb] = ks8ToSrgbBytes(SCRATCH_K_M, 0, 1.0);
  // Endpoint anchoring cancels tiny ±1–2 byte Smits round-trip offsets smoothly toward endpoints
  const [ar, ag, ab] = ks8ToSrgbBytes(SCRATCH_K_A, 0, 1.0);
  const [br, bg, bb] = ks8ToSrgbBytes(SCRATCH_K_B, 0, 1.0);
  const errR = (r1 - ar) * n1 + (r2 - br) * n2;
  const errG = (g1 - ag) * n1 + (g2 - bg) * n2;
  const errB = (b1 - ab) * n1 + (b2 - bb) * n2;

  // Preserve unused-parameter compatibility for callers passing explicit scattering scales
  void s1;
  void s2;

  return [
    clamp(Math.round(mr + errR), 0, 255),
    clamp(Math.round(mg + errG), 0, 255),
    clamp(Math.round(mb + errB), 0, 255),
  ];
}

/** Precomputed 8-band Kubelka-Munk K/S + endpoint anchor error for a constant brush stick color. */
export interface PrecomputedStickK8 {
  r: number;
  g: number;
  b: number;
  k8: Float32Array;
  errR: number;
  errG: number;
  errB: number;
}

/** Precompute 8-band K/S and endpoint anchor residual once per paint brush stroke. */
export function precomputeStickK8(r: number, g: number, b: number): PrecomputedStickK8 {
  const k8 = new Float32Array(FAST_BANDS);
  rgbBytesToK8(r, g, b, 1.0, k8, 0);
  const [rtR, rtG, rtB] = ks8ToSrgbBytes(k8, 0, 1.0);
  return {
    r,
    g,
    b,
    k8,
    errR: r - rtR,
    errG: g - rtG,
    errB: b - rtB,
  };
}

/**
 * Fast endpoint-anchored 8-band Kubelka-Munk blend against a precomputed constant stick color.
 * Saves 1× rgbBytesToK8 and 1× ks8ToSrgbBytes per pixel during interactive touch-up brush dabs.
 */
export function mixRgbWithPrecomputedStickK8(
  r1: number,
  g1: number,
  b1: number,
  stick2: PrecomputedStickK8,
  weight: number,
  tint1 = 1.0,
  tint2 = 1.0
): [number, number, number] {
  const t = clamp(weight, 0, 1);
  if (t <= 0.001) {
    return [clamp(Math.round(r1), 0, 255), clamp(Math.round(g1), 0, 255), clamp(Math.round(b1), 0, 255)];
  }
  if (t >= 0.999) {
    return [
      clamp(Math.round(stick2.r), 0, 255),
      clamp(Math.round(stick2.g), 0, 255),
      clamp(Math.round(stick2.b), 0, 255),
    ];
  }
  if (
    Math.abs(r1 - stick2.r) <= 1 &&
    Math.abs(g1 - stick2.g) <= 1 &&
    Math.abs(b1 - stick2.b) <= 1
  ) {
    return [
      clamp(Math.round(r1 * (1 - t) + stick2.r * t), 0, 255),
      clamp(Math.round(g1 * (1 - t) + stick2.g * t), 0, 255),
      clamp(Math.round(b1 * (1 - t) + stick2.b * t), 0, 255),
    ];
  }

  const w1 = (1 - t) * Math.max(0.15, tint1);
  const w2 = t * Math.max(0.15, tint2);
  const invW = 1 / (w1 + w2);
  const n1 = w1 * invW;
  const n2 = w2 * invW;

  rgbBytesToK8(r1, g1, b1, 1.0, SCRATCH_K_A, 0);
  const k2 = stick2.k8;
  for (let i = 0; i < FAST_BANDS; i++) {
    SCRATCH_K_M[i] = SCRATCH_K_A[i] * n1 + k2[i] * n2;
  }

  const [mr, mg, mb] = ks8ToSrgbBytes(SCRATCH_K_M, 0, 1.0);
  const [ar, ag, ab] = ks8ToSrgbBytes(SCRATCH_K_A, 0, 1.0);
  const errR = (r1 - ar) * n1 + stick2.errR * n2;
  const errG = (g1 - ag) * n1 + stick2.errG * n2;
  const errB = (b1 - ab) * n1 + stick2.errB * n2;

  return [
    clamp(Math.round(mr + errR), 0, 255),
    clamp(Math.round(mg + errG), 0, 255),
    clamp(Math.round(mb + errB), 0, 255),
  ];
}

/** 16-band full spectral profile for a single Neocolor II stick (dry + wet). */
export interface PastelStickSpectralProfile {
  code: string;
  name: string;
  hex: string;
  r: number;
  g: number;
  b: number;
  wetR: number;
  wetG: number;
  wetB: number;
  opacity: NeocolorOpacityClass;
  opacityFactor: number;
  tintStrength: number;
  isCalibrated: boolean;
  kDry: Spectrum;
  sDry: Spectrum;
  kWet: Spectrum;
  sWet: Spectrum;
  /** Endpoint residual (exact RGB - Smits round-trip RGB) for dry & wet spectra. */
  dryErr: readonly [number, number, number];
  wetErr: readonly [number, number, number];
  /** Fast 8-band dry absorption K + scalar scattering S for stroke synthesis. */
  k8Dry: Float32Array;
  s8Dry: number;
  k8Wet: Float32Array;
  s8Wet: number;
}

/** Derive default wet-activated RGB (mirrors pastelChalk.ts to avoid circular runtime import). */
function defaultWetRgb(r: number, g: number, b: number): [number, number, number] {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const sat = 1.14;
  return [
    clamp(Math.round((lum + (r - lum) * sat) * 0.93), 0, 255),
    clamp(Math.round((lum + (g - lum) * sat) * 0.93), 0, 255),
    clamp(Math.round((lum + (b - lum) * sat) * 0.93), 0, 255),
  ];
}

function buildKS16FromRgb(
  r: number,
  g: number,
  b: number,
  scatterScale: number
): { k: Spectrum; s: Spectrum; err: [number, number, number] } {
  const spec = linearRgbToSpectrum(
    SRGB_TO_LIN_256[clamp(Math.round(r), 0, 255)],
    SRGB_TO_LIN_256[clamp(Math.round(g), 0, 255)],
    SRGB_TO_LIN_256[clamp(Math.round(b), 0, 255)]
  );
  const [rtR, rtG, rtB] = spectrumToSrgbBytes(spec);
  const k = new Float32Array(SPECTRUM_BANDS);
  const s = new Float32Array(SPECTRUM_BANDS);
  const sx = Math.max(0.06, scatterScale);
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const refl = clampRefl(spec[i]);
    const ks = ((1 - refl) * (1 - refl)) / (2 * refl);
    s[i] = sx;
    k[i] = ks * sx;
  }
  return { k, s, err: [r - rtR, g - rtG, b - rtB] };
}

export interface StickProfileOptions {
  medium?: PastelMedium;
  calibratedPalette?: Record<string, CalibratedStickSwatch>;
  /** Override RGB (e.g. post-vibrancy/chalkiness tuned color) instead of raw catalog hex. */
  overrideDryRgb?: readonly [number, number, number];
  overrideWetRgb?: readonly [number, number, number];
  /** If false, treat all sticks as uniform opacity (0.78) & tint strength (1.0). Default true. */
  usePigmentPhysics?: boolean;
}

/** Build full 16-band + fast 8-band Kubelka-Munk optical profile for one Neocolor II stick. */
export function buildStickSpectralProfile(
  def: NeocolorStickDefinition,
  opts: StickProfileOptions = {}
): PastelStickSpectralProfile {
  const medium = opts.medium ?? 'neocolor-ii';
  const usePhysics = opts.usePigmentPhysics ?? true;
  const cal = opts.calibratedPalette?.[def.code];

  const [r, g, b] = opts.overrideDryRgb
    ? [opts.overrideDryRgb[0], opts.overrideDryRgb[1], opts.overrideDryRgb[2]]
    : cal
      ? [cal.dryRgb[0], cal.dryRgb[1], cal.dryRgb[2]]
      : [def.r, def.g, def.b];

  const [wetR, wetG, wetB] = opts.overrideWetRgb
    ? [opts.overrideWetRgb[0], opts.overrideWetRgb[1], opts.overrideWetRgb[2]]
    : cal?.wetRgb
      ? [cal.wetRgb[0], cal.wetRgb[1], cal.wetRgb[2]]
      : defaultWetRgb(r, g, b);

  const opacityFactor = usePhysics ? def.opacityFactor : 0.78;
  const tintStrength = usePhysics ? def.tintStrength : 1.0;

  const sDryScale = computePastelScatteringScale(opacityFactor, medium, false);
  const sWetScale = computePastelScatteringScale(opacityFactor, medium, true);

  const dry16 = buildKS16FromRgb(r, g, b, sDryScale);
  const wet16 = buildKS16FromRgb(wetR, wetG, wetB, sWetScale);

  const k8Dry = new Float32Array(FAST_BANDS);
  const k8Wet = new Float32Array(FAST_BANDS);
  rgbBytesToK8(r, g, b, sDryScale, k8Dry, 0);
  rgbBytesToK8(wetR, wetG, wetB, sWetScale, k8Wet, 0);

  return {
    code: def.code,
    name: def.name,
    hex: rgbToHex(clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255), clamp(Math.round(b), 0, 255)),
    r,
    g,
    b,
    wetR,
    wetG,
    wetB,
    opacity: def.opacity,
    opacityFactor,
    tintStrength,
    isCalibrated: Boolean(cal),
    kDry: dry16.k,
    sDry: dry16.s,
    kWet: wet16.k,
    sWet: wet16.s,
    dryErr: dry16.err,
    wetErr: wet16.err,
    k8Dry,
    s8Dry: sDryScale,
    k8Wet,
    s8Wet: sWetScale,
  };
}

export interface PastelMixIngredientInput {
  code: string;
  weight: number;
}

export interface PastelMixIngredientResult {
  code: string;
  name: string;
  hex: string;
  /** Physical stick stroke / volume ratio in [0..1], summing to 1. */
  ratio: number;
  /** Effective pigment dominance share after tinting strength weighting [0..1]. */
  effectiveTintShare: number;
  opacity: NeocolorOpacityClass;
  opacityFactor: number;
  tintStrength: number;
}

export interface PastelMixSimulation {
  ingredients: PastelMixIngredientResult[];
  /** Physical Kubelka-Munk blended / burnished dry pastel color over paper. */
  dryBlendedHex: string;
  dryBlendedRgb: [number, number, number];
  /** Physical Kubelka-Munk water-dissolved wash over paper (translucent glaze). */
  wetGlazeHex: string;
  wetGlazeRgb: [number, number, number];
  /** Two-layer optical glaze: weaker/lighter base layer over paper, top stick glazed over it. */
  opticalLayerHex: string;
  opticalLayerRgb: [number, number, number];
  /** Pure linear sRGB average (for visual contrast against subtractive K-M physics). */
  naiveRgbHex: string;
  naiveRgb: [number, number, number];
  /** CIEDE2000 color shift between Kubelka-Munk dry mix and naive sRGB average. */
  subtractiveShiftDeltaE: number;
  /** Estimated hiding power / opacity over white vs. dark stock (0..1). */
  opacityEstimate: number;
  /** Actionable physical mixing guidance & limitation notes for this combination. */
  physicalNotes: string[];
}

export interface SimulatePastelMixOptions {
  paperHex?: string;
  medium?: PastelMedium;
  /** Application pressure / film thickness in [0.2..1.0]. Default 0.85. */
  pressure?: number;
  calibratedPalette?: Record<string, CalibratedStickSwatch>;
  /** Account for per-stick tinting strength & opacity (default true). */
  usePigmentPhysics?: boolean;
}

function applyAnchoredSpectrumToRgb(
  spec: Spectrum,
  errR: number,
  errG: number,
  errB: number,
  anchorWeight: number
): [number, number, number] {
  const [r, g, b] = spectrumToSrgbBytes(spec);
  return [
    clamp(Math.round(r + errR * anchorWeight), 0, 255),
    clamp(Math.round(g + errG * anchorWeight), 0, 255),
    clamp(Math.round(b + errB * anchorWeight), 0, 255),
  ];
}

/**
 * Combine multiple pastel stick K/S profiles while keeping tinting strength (color dominance in K/S)
 * cleanly decoupled from physical pigment opacity (scattering S over the substrate).
 */
function combinePastelProfilesKS(
  items: ReadonlyArray<{
    k: Spectrum;
    s: Spectrum;
    ratio: number;
    tintStrength: number;
  }>
): { k: Spectrum; s: Spectrum } {
  const outK = new Float32Array(SPECTRUM_BANDS);
  const outS = new Float32Array(SPECTRUM_BANDS);
  let sumRatio = 0;
  let sumTint = 0;
  for (const it of items) {
    if (it.ratio <= 0) continue;
    sumRatio += it.ratio;
    sumTint += it.ratio * Math.max(0.1, it.tintStrength);
  }
  if (sumRatio <= 1e-12 || sumTint <= 1e-12) return { k: outK, s: outS };

  // Compute physical scattering S by volume ratio, and mixed K/S by tint-weighted share
  for (let b = 0; b < SPECTRUM_BANDS; b++) {
    let sMix = 0;
    let ksMix = 0;
    for (const it of items) {
      if (it.ratio <= 0) continue;
      const rNorm = it.ratio / sumRatio;
      const tNorm = (it.ratio * Math.max(0.1, it.tintStrength)) / sumTint;
      const sVal = Math.max(1e-4, it.s[b]);
      sMix += sVal * rNorm;
      ksMix += (it.k[b] / sVal) * tNorm;
    }
    outS[b] = sMix;
    outK[b] = ksMix * sMix;
  }
  return { k: outK, s: outS };
}

/**
 * Simulate mixing 1–4 selected Neocolor II pastel sticks over toned paper using
 * 16-band Kubelka-Munk two-flux optics with real per-stick opacity & tinting strength.
 */
export function simulatePastelMix(
  inputs: ReadonlyArray<PastelMixIngredientInput>,
  options: SimulatePastelMixOptions = {}
): PastelMixSimulation | null {
  const medium = options.medium ?? 'neocolor-ii';
  const paperHex = options.paperHex ?? '#f5f1e8';
  const pressure = clamp(options.pressure ?? 0.85, 0.2, 1.0);
  const usePhysics = options.usePigmentPhysics ?? true;

  // Deduplicate and drop zero-weight entries
  const byCode = new Map<string, number>();
  for (const item of inputs) {
    if (!Number.isFinite(item.weight) || item.weight <= 0) continue;
    if (!NEOCOLOR_II_BY_CODE.has(item.code)) continue;
    byCode.set(item.code, (byCode.get(item.code) ?? 0) + item.weight);
  }
  if (byCode.size === 0) return null;

  let totalRaw = 0;
  for (const w of byCode.values()) totalRaw += w;

  const entries = [...byCode.entries()]
    .map(([code, rawW]) => {
      const def = NEOCOLOR_II_BY_CODE.get(code)!;
      const profile = buildStickSpectralProfile(def, {
        medium,
        calibratedPalette: options.calibratedPalette,
        usePigmentPhysics: usePhysics,
      });
      return {
        def,
        profile,
        ratio: rawW / totalRaw,
      };
    })
    .sort((a, b) => b.ratio - a.ratio);

  const totalTint = entries.reduce((acc, e) => acc + e.ratio * e.profile.tintStrength, 0) || 1;
  const ingredients: PastelMixIngredientResult[] = entries.map((e) => ({
    code: e.profile.code,
    name: e.profile.name,
    hex: e.profile.hex,
    ratio: Math.round(e.ratio * 1000) / 1000,
    effectiveTintShare: Math.round(((e.ratio * e.profile.tintStrength) / totalTint) * 1000) / 1000,
    opacity: e.profile.opacity,
    opacityFactor: e.profile.opacityFactor,
    tintStrength: e.profile.tintStrength,
  }));

  const paperSpec = hexToSpectrum(paperHex);

  // 1. Dry Kubelka-Munk physical mix (burnished / smudged pigment blend over paper)
  const dryMixKS = combinePastelProfilesKS(
    entries.map((e) => ({
      k: e.profile.kDry,
      s: e.profile.sDry,
      ratio: e.ratio,
      tintStrength: e.profile.tintStrength,
    }))
  );
  const dryThickness =
    medium === 'oil-pastel'
      ? 0.9 + pressure * 1.4
      : medium === 'neocolor-ii'
        ? 0.72 + pressure * 1.15
        : 0.62 + pressure * 1.05;
  const drySpec = blendKubelkaMunkKS(paperSpec, dryMixKS.k, dryMixKS.s, dryThickness, 1.0);

  let dryErrR = 0;
  let dryErrG = 0;
  let dryErrB = 0;
  let wetErrR = 0;
  let wetErrG = 0;
  let wetErrB = 0;
  let naiveR = 0;
  let naiveG = 0;
  let naiveB = 0;

  for (const e of entries) {
    const tShare = (e.ratio * e.profile.tintStrength) / totalTint;
    dryErrR += e.profile.dryErr[0] * tShare;
    dryErrG += e.profile.dryErr[1] * tShare;
    dryErrB += e.profile.dryErr[2] * tShare;
    wetErrR += e.profile.wetErr[0] * tShare;
    wetErrG += e.profile.wetErr[1] * tShare;
    wetErrB += e.profile.wetErr[2] * tShare;
    naiveR += e.profile.r * e.ratio;
    naiveG += e.profile.g * e.ratio;
    naiveB += e.profile.b * e.ratio;
  }

  // Scale endpoint anchoring by hiding power so translucent glazes over dark paper still show substrate accurately
  const dryAvgOpacity = entries.reduce((acc, e) => acc + e.ratio * e.profile.opacityFactor, 0);
  const dryAnchor = clamp(pressure * dryAvgOpacity, 0, 1);
  const dryBlendedRgb = applyAnchoredSpectrumToRgb(drySpec, dryErrR, dryErrG, dryErrB, dryAnchor);
  const dryBlendedHex = rgbToHex(dryBlendedRgb[0], dryBlendedRgb[1], dryBlendedRgb[2]);

  // 2. Wet-brush dissolved glaze mix over paper
  const wetMixKS = combinePastelProfilesKS(
    entries.map((e) => ({
      k: e.profile.kWet,
      s: e.profile.sWet,
      ratio: e.ratio,
      tintStrength: e.profile.tintStrength,
    }))
  );
  const wetThickness =
    medium === 'oil-pastel' ? dryThickness : 0.45 + pressure * 0.8;
  const wetSpec = blendKubelkaMunkKS(paperSpec, wetMixKS.k, wetMixKS.s, wetThickness, 1.0);
  const wetGlazeRgb = applyAnchoredSpectrumToRgb(
    wetSpec,
    wetErrR,
    wetErrG,
    wetErrB,
    medium === 'oil-pastel' ? dryAnchor : 0.35
  );
  const wetGlazeHex = rgbToHex(wetGlazeRgb[0], wetGlazeRgb[1], wetGlazeRgb[2]);

  // 3. Layered optical glaze (lay lightest/weakest stick first over paper, glaze remaining sticks on top)
  const layerOrder = [...entries].sort(
    (a, b) => b.def.lab[0] - a.def.lab[0] || a.profile.tintStrength - b.profile.tintStrength
  );
  let layeredSpec: Spectrum = new Float32Array(paperSpec);
  for (let i = 0; i < layerOrder.length; i++) {
    const item = layerOrder[i];
    const layerThick = dryThickness * (0.55 + item.ratio * 0.85);
    const cov = i === 0 ? clamp(0.65 + pressure * 0.32, 0.5, 0.98) : clamp(item.ratio * (0.65 + pressure * 0.3), 0.12, 0.88);
    layeredSpec = blendKubelkaMunkKS(layeredSpec, item.profile.kDry, item.profile.sDry, layerThick, cov);
  }
  const opticalLayerRgb = spectrumToSrgbBytes(layeredSpec);
  const opticalLayerHex = rgbToHex(opticalLayerRgb[0], opticalLayerRgb[1], opticalLayerRgb[2]);

  const naiveRgb: [number, number, number] = [
    clamp(Math.round(naiveR), 0, 255),
    clamp(Math.round(naiveG), 0, 255),
    clamp(Math.round(naiveB), 0, 255),
  ];
  const naiveRgbHex = rgbToHex(naiveRgb[0], naiveRgb[1], naiveRgb[2]);

  const dryLab = rgbToLab(dryBlendedRgb[0], dryBlendedRgb[1], dryBlendedRgb[2]);
  const naiveLab = rgbToLab(naiveRgb[0], naiveRgb[1], naiveRgb[2]);
  const subtractiveShiftDeltaE = Math.round(ciede2000(dryLab, naiveLab) * 10) / 10;

  // Estimate ASTM D2805 hiding power (CIE Y over black / Y over white)
  const opacityEstimate =
    Math.round(computeOpacityEstimate(dryMixKS.k, dryMixKS.s, dryThickness) * 100) / 100;

  // Generate practical physical mixing notes & honest limitation cues
  const physicalNotes: string[] = [];
  if (entries.length >= 2) {
    const byTint = [...entries].sort((a, b) => b.profile.tintStrength - a.profile.tintStrength);
    const strongest = byTint[0];
    const weakest = byTint[byTint.length - 1];
    const tintRatio = strongest.profile.tintStrength / Math.max(0.1, weakest.profile.tintStrength);
    if (usePhysics && tintRatio >= 1.65) {
      physicalNotes.push(
        `Lay down ${weakest.profile.code} ${weakest.profile.name} first, then add ${strongest.profile.code} ${strongest.profile.name} sparingly — it has ~${tintRatio.toFixed(1)}× stronger tinting power.`
      );
    }
    const paperRgb = hexToRgb(paperHex);
    const paperLuma = 0.2126 * paperRgb.r + 0.7152 * paperRgb.g + 0.0722 * paperRgb.b;
    if (paperLuma < 110 && dryAvgOpacity < 0.72) {
      physicalNotes.push(
        `Semi-transparent mix (${describeOpacity(entries[0].profile.opacity)}) over dark paper — pre-base with 001 White or build pressure to preserve chroma.`
      );
    }
    if (subtractiveShiftDeltaE >= 10) {
      physicalNotes.push(
        `Strong subtractive shift (ΔE ${subtractiveShiftDeltaE.toFixed(0)} vs. digital RGB blend) — blend wet or burnish smoothly for the fullest secondary hue.`
      );
    }
  }
  if (physicalNotes.length === 0 && entries.length >= 2) {
    const base = layerOrder[0];
    const top = layerOrder[layerOrder.length - 1];
    physicalNotes.push(
      `Layer ${base.profile.code} ${base.profile.name} as the base pass, then scumble or glaze ${top.profile.code} ${top.profile.name} on top.`
    );
  }

  return {
    ingredients,
    dryBlendedHex,
    dryBlendedRgb,
    wetGlazeHex,
    wetGlazeRgb,
    opticalLayerHex,
    opticalLayerRgb,
    naiveRgbHex,
    naiveRgb,
    subtractiveShiftDeltaE,
    opacityEstimate,
    physicalNotes,
  };
}

export interface PastelRecipeCandidate {
  rank: number;
  ingredients: Array<{
    code: string;
    name: string;
    hex: string;
    ratio: number;
    opacity: NeocolorOpacityClass;
    tintStrength: number;
  }>;
  predictedHex: string;
  predictedRgb: [number, number, number];
  deltaE: number;
  score: number;
  techniqueTip: string;
}

export interface PastelRecipeSolveResult {
  targetHex: string;
  recipes: PastelRecipeCandidate[];
  bestDeltaE: number;
  gamutStatus: 'exact' | 'good' | 'approximate' | 'out-of-gamut';
  /** If enabled tin is gamut-limited, identifies 1 disabled Box-of-30 stick that helps most. */
  suggestedMissingStick?: {
    code: string;
    name: string;
    hex: string;
    improvedDeltaE: number;
  };
}

export interface SolvePastelRecipeOptions {
  paperHex?: string;
  medium?: PastelMedium;
  /** Solve for wet-activated wash glaze instead of dry blended wax. */
  wetMode?: boolean;
  /** Max sticks per recipe (1, 2, or 3). Default 2. */
  maxSticks?: 1 | 2 | 3;
  /** Number of ranked recipes to return. Default 5. */
  topK?: number;
  calibratedPalette?: Record<string, CalibratedStickSwatch>;
  usePigmentPhysics?: boolean;
}

function buildTechniqueTip(
  items: ReadonlyArray<{ profile: PastelStickSpectralProfile; ratio: number }>,
  wetMode: boolean
): string {
  if (items.length === 1) {
    return wetMode
      ? `Single stick ${items[0].profile.code} ${items[0].profile.name} dissolved with a damp brush.`
      : `Direct single-stick pass with ${items[0].profile.code} ${items[0].profile.name} — no mixing needed.`;
  }
  const ordered = [...items].sort((a, b) => {
    const labA = rgbToLab(a.profile.r, a.profile.g, a.profile.b)[0];
    const labB = rgbToLab(b.profile.r, b.profile.g, b.profile.b)[0];
    return labB - labA || a.profile.tintStrength - b.profile.tintStrength;
  });
  const base = ordered[0];
  const top = ordered[ordered.length - 1];
  const action = wetMode ? 'activate with a wet brush to fuse evenly' : 'burnish or lightly smudge together';
  if (top.profile.tintStrength / Math.max(0.1, base.profile.tintStrength) >= 1.6) {
    return `Lay ${base.profile.code} ${base.profile.name} down first, touch in ${top.profile.code} ${top.profile.name} lightly (strong tint), then ${action}.`;
  }
  return `Base with ${base.profile.code} ${base.profile.name}, glaze ${top.profile.code} ${top.profile.name} over it, and ${action}.`;
}

/**
 * Solve ranked 1–3 stick Neocolor II mixing recipes to hit `targetHex` over `paperHex`
 * using ONLY the enabled sticks (specified by `enabledCodes`).
 */
export function solvePastelRecipes(
  targetHex: string,
  enabledCodes: ReadonlyArray<string>,
  options: SolvePastelRecipeOptions = {}
): PastelRecipeSolveResult {
  const medium = options.medium ?? 'neocolor-ii';
  const paperHex = options.paperHex ?? '#f5f1e8';
  const wetMode = options.wetMode ?? false;
  const maxSticks = options.maxSticks ?? 2;
  const topK = Math.max(1, options.topK ?? 5);
  const usePhysics = options.usePigmentPhysics ?? true;

  const enabledSet = new Set(enabledCodes);
  const enabledDefs = NEOCOLOR_II_30_SET.filter((d) => enabledSet.has(d.code));
  if (enabledDefs.length === 0) {
    return {
      targetHex,
      recipes: [],
      bestDeltaE: 100,
      gamutStatus: 'out-of-gamut',
    };
  }

  const targetRgb = hexToRgb(targetHex);
  const targetLab = rgbToLab(targetRgb.r, targetRgb.g, targetRgb.b);
  const paperSpec = hexToSpectrum(paperHex);

  const profiles = enabledDefs.map((def) =>
    buildStickSpectralProfile(def, {
      medium,
      calibratedPalette: options.calibratedPalette,
      usePigmentPhysics: usePhysics,
    })
  );

  const thickness = wetMode
    ? medium === 'oil-pastel'
      ? 1.9
      : 1.05
    : medium === 'oil-pastel'
      ? 2.0
      : medium === 'neocolor-ii'
        ? 1.65
        : 1.45;

  const evalCombo = (
    items: ReadonlyArray<{ profile: PastelStickSpectralProfile; ratio: number }>
  ): Omit<PastelRecipeCandidate, 'rank'> => {
    const mixed = combinePastelProfilesKS(
      items.map((it) => ({
        k: wetMode ? it.profile.kWet : it.profile.kDry,
        s: wetMode ? it.profile.sWet : it.profile.sDry,
        ratio: it.ratio,
        tintStrength: it.profile.tintStrength,
      }))
    );
    const outSpec = blendKubelkaMunkKS(paperSpec, mixed.k, mixed.s, thickness, 1.0);
    const predLab = spectrumToLab(outSpec);
    const rawRgb = spectrumToSrgbBytes(outSpec);

    // Light endpoint anchoring on opaque dry mixes
    let errR = 0;
    let errG = 0;
    let errB = 0;
    const tintSum = items.reduce((a, it) => a + it.ratio * it.profile.tintStrength, 0) || 1;
    let avgOp = 0;
    for (const it of items) {
      const share = (it.ratio * it.profile.tintStrength) / tintSum;
      const err = wetMode ? it.profile.wetErr : it.profile.dryErr;
      errR += err[0] * share;
      errG += err[1] * share;
      errB += err[2] * share;
      avgOp += it.ratio * it.profile.opacityFactor;
    }
    const anchorW = wetMode ? 0.35 : clamp(avgOp * 0.85, 0, 1);
    const predictedRgb: [number, number, number] = [
      clamp(Math.round(rawRgb[0] + errR * anchorW), 0, 255),
      clamp(Math.round(rawRgb[1] + errG * anchorW), 0, 255),
      clamp(Math.round(rawRgb[2] + errB * anchorW), 0, 255),
    ];
    const finalLab = rgbToLab(predictedRgb[0], predictedRgb[1], predictedRgb[2]);
    const dE = ciede2000(
      [
        finalLab[0] * 0.5 + predLab[0] * 0.5,
        finalLab[1] * 0.5 + predLab[1] * 0.5,
        finalLab[2] * 0.5 + predLab[2] * 0.5,
      ],
      targetLab
    );
    const complexityPenalty = items.length === 1 ? 0 : items.length === 2 ? 0.45 : 1.15;

    return {
      ingredients: [...items]
        .sort((a, b) => b.ratio - a.ratio)
        .map((it) => ({
          code: it.profile.code,
          name: it.profile.name,
          hex: it.profile.hex,
          ratio: Math.round(it.ratio * 1000) / 1000,
          opacity: it.profile.opacity,
          tintStrength: it.profile.tintStrength,
        })),
      predictedHex: rgbToHex(predictedRgb[0], predictedRgb[1], predictedRgb[2]),
      predictedRgb,
      deltaE: Math.round(dE * 10) / 10,
      score: dE + complexityPenalty,
      techniqueTip: buildTechniqueTip(items, wetMode),
    };
  };

  const candidates: Array<Omit<PastelRecipeCandidate, 'rank'>> = [];

  // 1-stick matches
  for (const prof of profiles) {
    candidates.push(evalCombo([{ profile: prof, ratio: 1 }]));
  }

  // 2-stick mixes across a fine physical ratio grid (includes 5% & 10% for high-tinting darks)
  const pairRatios = [0.05, 0.1, 0.15, 0.25, 0.35, 0.5, 0.65, 0.75, 0.85, 0.9, 0.95];
  const bestPairs: Array<{ i: number; j: number; rA: number; score: number }> = [];

  if (maxSticks >= 2 && profiles.length >= 2) {
    for (let i = 0; i < profiles.length; i++) {
      for (let j = i + 1; j < profiles.length; j++) {
        let bestForPair: Omit<PastelRecipeCandidate, 'rank'> | null = null;
        let bestRatioA = 0.5;
        for (const rA of pairRatios) {
          const res = evalCombo([
            { profile: profiles[i], ratio: rA },
            { profile: profiles[j], ratio: 1 - rA },
          ]);
          if (!bestForPair || res.score < bestForPair.score) {
            bestForPair = res;
            bestRatioA = rA;
          }
        }
        if (bestForPair) {
          candidates.push(bestForPair);
          bestPairs.push({ i, j, rA: bestRatioA, score: bestForPair.score });
        }
      }
    }
  }

  // 3-stick mixes: refine top 10 pairs by adding a 3rd enabled stick at modest ratios
  if (maxSticks >= 3 && profiles.length >= 3 && bestPairs.length > 0) {
    bestPairs.sort((a, b) => a.score - b.score);
    const seedPairs = bestPairs.slice(0, 10);
    const thirdRatios = [0.1, 0.2, 0.35];
    for (const pair of seedPairs) {
      for (let k = 0; k < profiles.length; k++) {
        if (k === pair.i || k === pair.j) continue;
        let bestTriplet: Omit<PastelRecipeCandidate, 'rank'> | null = null;
        for (const rC of thirdRatios) {
          const rem = 1 - rC;
          const res = evalCombo([
            { profile: profiles[pair.i], ratio: rem * pair.rA },
            { profile: profiles[pair.j], ratio: rem * (1 - pair.rA) },
            { profile: profiles[k], ratio: rC },
          ]);
          if (!bestTriplet || res.score < bestTriplet.score) {
            bestTriplet = res;
          }
        }
        if (bestTriplet) candidates.push(bestTriplet);
      }
    }
  }

  // Deduplicate by sorted stick code set (keep best ratio per unique combination of sticks)
  candidates.sort((a, b) => a.score - b.score);
  const seenKey = new Set<string>();
  const ranked: PastelRecipeCandidate[] = [];
  for (const cand of candidates) {
    const key = cand.ingredients
      .map((x) => x.code)
      .sort()
      .join('+');
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    ranked.push({ ...cand, rank: ranked.length + 1 });
    if (ranked.length >= topK) break;
  }

  const bestDeltaE = ranked[0]?.deltaE ?? 100;
  const gamutStatus: PastelRecipeSolveResult['gamutStatus'] =
    bestDeltaE <= 2.5
      ? 'exact'
      : bestDeltaE <= 5.5
        ? 'good'
        : bestDeltaE <= 10.5
          ? 'approximate'
          : 'out-of-gamut';

  // If the selected tin is noticeably gamut-limited, find the single disabled Box-of-30 stick that helps most
  let suggestedMissingStick: PastelRecipeSolveResult['suggestedMissingStick'];
  if (bestDeltaE > 4.5 && enabledDefs.length < NEOCOLOR_II_30_SET.length) {
    const disabledDefs = NEOCOLOR_II_30_SET.filter((d) => !enabledSet.has(d.code));
    // Check each disabled stick alone and paired with top 5 closest enabled sticks
    const topEnabled = [...profiles]
      .sort(
        (a, b) =>
          ciede2000(rgbToLab(a.r, a.g, a.b), targetLab) -
          ciede2000(rgbToLab(b.r, b.g, b.b), targetLab)
      )
      .slice(0, 5);

    let bestMissing: PastelRecipeSolveResult['suggestedMissingStick'];
    const coarseRatios = [0.25, 0.5, 0.75];

    for (const dDef of disabledDefs) {
      const dProf = buildStickSpectralProfile(dDef, {
        medium,
        calibratedPalette: options.calibratedPalette,
        usePigmentPhysics: usePhysics,
      });
      let bestForDef = evalCombo([{ profile: dProf, ratio: 1 }]).deltaE;
      if (maxSticks >= 2) {
        for (const eProf of topEnabled) {
          for (const rA of coarseRatios) {
            const dE = evalCombo([
              { profile: dProf, ratio: rA },
              { profile: eProf, ratio: 1 - rA },
            ]).deltaE;
            if (dE < bestForDef) bestForDef = dE;
          }
        }
      }
      if (
        bestForDef + 1.2 < bestDeltaE &&
        (!bestMissing || bestForDef < bestMissing.improvedDeltaE)
      ) {
        bestMissing = {
          code: dDef.code,
          name: dDef.name,
          hex: dProf.hex,
          improvedDeltaE: bestForDef,
        };
      }
    }
    suggestedMissingStick = bestMissing;
  }

  return {
    targetHex,
    recipes: ranked,
    bestDeltaE,
    gamutStatus,
    suggestedMissingStick,
  };
}
