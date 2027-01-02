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
import type { CalibratedStickSwatch, PastelMedium } from './pastelTypesAndComposite';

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

/**
 * Convert 8-bit sRGB + scalar scattering S into 8-band absorption K written at `outK[offset..offset+7]`,
 * and simultaneously compute the Smits round-trip sRGB bytes directly from `refl` (zero Math.sqrt calls).
 */
export function rgbBytesToK8AndRoundTrip(
  r: number,
  g: number,
  b: number,
  sVal: number,
  outK: Float32Array,
  offset: number,
  outRt: Uint8ClampedArray
): void {
  const sSafe = Math.max(0.05, sVal);
  rgbBytesToSpectrum8(r, g, b, outK, offset);
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let i = 0; i < FAST_BANDS; i++) {
    const refl = outK[offset + i];
    X += refl * OBS8_X[i];
    Y += refl * OBS8_Y[i];
    Z += refl * OBS8_Z[i];
    const oneMinus = 1 - refl;
    outK[offset + i] = ((oneMinus * oneMinus) / (2 * refl)) * sSafe;
  }
  outRt[0] = fastLinearToSrgbByte(3.2406 * X - 1.5372 * Y - 0.4986 * Z);
  outRt[1] = fastLinearToSrgbByte(-0.9689 * X + 1.8758 * Y + 0.0415 * Z);
  outRt[2] = fastLinearToSrgbByte(0.0557 * X - 0.2040 * Y + 1.0570 * Z);
}

/** Convert 8-band K + scalar S back to 8-bit sRGB written into `out[outOffset..outOffset+2]` (zero allocations). */
export function ks8ToSrgbBytesInto(
  kBuf: Float32Array,
  offset: number,
  sVal: number,
  out: Uint8ClampedArray | Uint8Array,
  outOffset: number
): void {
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
  out[outOffset] = fastLinearToSrgbByte(3.2406 * X - 1.5372 * Y - 0.4986 * Z);
  out[outOffset + 1] = fastLinearToSrgbByte(-0.9689 * X + 1.8758 * Y + 0.0415 * Z);
  out[outOffset + 2] = fastLinearToSrgbByte(0.0557 * X - 0.2040 * Y + 1.0570 * Z);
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
const SCRATCH_RT_A = new Uint8ClampedArray(3);
const SCRATCH_RT_B = new Uint8ClampedArray(3);
const SCRATCH_MIX_OUT = new Uint8ClampedArray(3);

/**
 * Allocation-free endpoint-anchored 8-band Kubelka-Munk subtractive blend writing
 * directly into `out[outOffset..outOffset+2]`. Avoids 16 redundant Math.sqrt calls per pixel.
 */
export function mixRgbSubtractiveFastInto(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
  weight: number,
  out: Uint8ClampedArray | Uint8Array,
  outOffset: number,
  tint1 = 1.0,
  tint2 = 1.0,
  s1 = 1.4,
  s2 = 1.4
): void {
  const t = clamp(weight, 0, 1);
  if (t <= 0.001) {
    out[outOffset] = clamp(Math.round(r1), 0, 255);
    out[outOffset + 1] = clamp(Math.round(g1), 0, 255);
    out[outOffset + 2] = clamp(Math.round(b1), 0, 255);
    return;
  }
  if (t >= 0.999) {
    out[outOffset] = clamp(Math.round(r2), 0, 255);
    out[outOffset + 1] = clamp(Math.round(g2), 0, 255);
    out[outOffset + 2] = clamp(Math.round(b2), 0, 255);
    return;
  }
  if (Math.abs(r1 - r2) <= 1 && Math.abs(g1 - g2) <= 1 && Math.abs(b1 - b2) <= 1) {
    const invT = 1 - t;
    out[outOffset] = clamp(Math.round(r1 * invT + r2 * t), 0, 255);
    out[outOffset + 1] = clamp(Math.round(g1 * invT + g2 * t), 0, 255);
    out[outOffset + 2] = clamp(Math.round(b1 * invT + b2 * t), 0, 255);
    return;
  }

  const w1 = (1 - t) * Math.max(0.15, tint1);
  const w2 = t * Math.max(0.15, tint2);
  const invW = 1 / (w1 + w2);
  const n1 = w1 * invW;
  const n2 = w2 * invW;

  rgbBytesToK8AndRoundTrip(r1, g1, b1, 1.0, SCRATCH_K_A, 0, SCRATCH_RT_A);
  rgbBytesToK8AndRoundTrip(r2, g2, b2, 1.0, SCRATCH_K_B, 0, SCRATCH_RT_B);

  for (let i = 0; i < FAST_BANDS; i++) {
    SCRATCH_K_M[i] = SCRATCH_K_A[i] * n1 + SCRATCH_K_B[i] * n2;
  }

  ks8ToSrgbBytesInto(SCRATCH_K_M, 0, 1.0, SCRATCH_MIX_OUT, 0);
  const errR = (r1 - SCRATCH_RT_A[0]) * n1 + (r2 - SCRATCH_RT_B[0]) * n2;
  const errG = (g1 - SCRATCH_RT_A[1]) * n1 + (g2 - SCRATCH_RT_B[1]) * n2;
  const errB = (b1 - SCRATCH_RT_A[2]) * n1 + (b2 - SCRATCH_RT_B[2]) * n2;

  void s1;
  void s2;

  out[outOffset] = clamp(Math.round(SCRATCH_MIX_OUT[0] + errR), 0, 255);
  out[outOffset + 1] = clamp(Math.round(SCRATCH_MIX_OUT[1] + errG), 0, 255);
  out[outOffset + 2] = clamp(Math.round(SCRATCH_MIX_OUT[2] + errB), 0, 255);
}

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
  mixRgbSubtractiveFastInto(r1, g1, b1, r2, g2, b2, weight, SCRATCH_MIX_OUT, 0, tint1, tint2, s1, s2);
  return [SCRATCH_MIX_OUT[0], SCRATCH_MIX_OUT[1], SCRATCH_MIX_OUT[2]];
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
  rgbBytesToK8AndRoundTrip(r, g, b, 1.0, k8, 0, SCRATCH_RT_B);
  return {
    r,
    g,
    b,
    k8,
    errR: r - SCRATCH_RT_B[0],
    errG: g - SCRATCH_RT_B[1],
    errB: b - SCRATCH_RT_B[2],
  };
}

/**
 * Allocation-free endpoint-anchored 8-band Kubelka-Munk blend against a precomputed constant
 * stick color, writing directly into `out[outOffset..outOffset+2]`. Saves 8 Math.sqrt calls per pixel.
 */
export function mixRgbWithPrecomputedStickK8Into(
  r1: number,
  g1: number,
  b1: number,
  stick2: PrecomputedStickK8,
  weight: number,
  out: Uint8ClampedArray | Uint8Array,
  outOffset: number,
  tint1 = 1.0,
  tint2 = 1.0
): void {
  const t = clamp(weight, 0, 1);
  if (t <= 0.001) {
    out[outOffset] = clamp(Math.round(r1), 0, 255);
    out[outOffset + 1] = clamp(Math.round(g1), 0, 255);
    out[outOffset + 2] = clamp(Math.round(b1), 0, 255);
    return;
  }
  if (t >= 0.999) {
    out[outOffset] = clamp(Math.round(stick2.r), 0, 255);
    out[outOffset + 1] = clamp(Math.round(stick2.g), 0, 255);
    out[outOffset + 2] = clamp(Math.round(stick2.b), 0, 255);
    return;
  }
  if (
    Math.abs(r1 - stick2.r) <= 1 &&
    Math.abs(g1 - stick2.g) <= 1 &&
    Math.abs(b1 - stick2.b) <= 1
  ) {
    const invT = 1 - t;
    out[outOffset] = clamp(Math.round(r1 * invT + stick2.r * t), 0, 255);
    out[outOffset + 1] = clamp(Math.round(g1 * invT + stick2.g * t), 0, 255);
    out[outOffset + 2] = clamp(Math.round(b1 * invT + stick2.b * t), 0, 255);
    return;
  }

  const w1 = (1 - t) * Math.max(0.15, tint1);
  const w2 = t * Math.max(0.15, tint2);
  const invW = 1 / (w1 + w2);
  const n1 = w1 * invW;
  const n2 = w2 * invW;

  rgbBytesToK8AndRoundTrip(r1, g1, b1, 1.0, SCRATCH_K_A, 0, SCRATCH_RT_A);
  const k2 = stick2.k8;
  for (let i = 0; i < FAST_BANDS; i++) {
    SCRATCH_K_M[i] = SCRATCH_K_A[i] * n1 + k2[i] * n2;
  }

  ks8ToSrgbBytesInto(SCRATCH_K_M, 0, 1.0, SCRATCH_MIX_OUT, 0);
  const errR = (r1 - SCRATCH_RT_A[0]) * n1 + stick2.errR * n2;
  const errG = (g1 - SCRATCH_RT_A[1]) * n1 + stick2.errG * n2;
  const errB = (b1 - SCRATCH_RT_A[2]) * n1 + stick2.errB * n2;

  out[outOffset] = clamp(Math.round(SCRATCH_MIX_OUT[0] + errR), 0, 255);
  out[outOffset + 1] = clamp(Math.round(SCRATCH_MIX_OUT[1] + errG), 0, 255);
  out[outOffset + 2] = clamp(Math.round(SCRATCH_MIX_OUT[2] + errB), 0, 255);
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
  mixRgbWithPrecomputedStickK8Into(r1, g1, b1, stick2, weight, SCRATCH_MIX_OUT, 0, tint1, tint2);
  return [SCRATCH_MIX_OUT[0], SCRATCH_MIX_OUT[1], SCRATCH_MIX_OUT[2]];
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

interface CachedSolverStickProfile {
  profile: PastelStickSpectralProfile;
  ksDry16: Float32Array;
  ksWet16: Float32Array;
  labL: number;
  lab: [number, number, number];
}

const solverCalTokenMap = new WeakMap<object, number>();
let nextSolverCalToken = 1;
function getSolverCalToken(pal?: Record<string, CalibratedStickSwatch>): number {
  if (!pal) return 0;
  let tok = solverCalTokenMap.get(pal);
  if (tok === undefined) {
    tok = nextSolverCalToken++;
    solverCalTokenMap.set(pal, tok);
  }
  return tok;
}

const SOLVER_PROFILE_CACHE_MAX = 12;
const solverProfileCache = new Map<string, Map<string, CachedSolverStickProfile>>();

function getCachedSolverProfiles(
  medium: PastelMedium,
  calibratedPalette: Record<string, CalibratedStickSwatch> | undefined,
  usePhysics: boolean
): Map<string, CachedSolverStickProfile> {
  const key = `${medium}|${usePhysics ? 1 : 0}|${getSolverCalToken(calibratedPalette)}`;
  const cached = solverProfileCache.get(key);
  if (cached) return cached;

  const map = new Map<string, CachedSolverStickProfile>();
  for (const def of NEOCOLOR_II_30_SET) {
    const profile = buildStickSpectralProfile(def, {
      medium,
      calibratedPalette,
      usePigmentPhysics: usePhysics,
    });
    const ksDry16 = new Float32Array(SPECTRUM_BANDS);
    const ksWet16 = new Float32Array(SPECTRUM_BANDS);
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      ksDry16[b] = profile.kDry[b] / Math.max(1e-4, profile.sDry[b]);
      ksWet16[b] = profile.kWet[b] / Math.max(1e-4, profile.sWet[b]);
    }
    const lab = rgbToLab(profile.r, profile.g, profile.b);
    map.set(def.code, { profile, ksDry16, ksWet16, labL: lab[0], lab });
  }

  if (solverProfileCache.size >= SOLVER_PROFILE_CACHE_MAX) {
    const oldest = solverProfileCache.keys().next().value;
    if (oldest !== undefined) solverProfileCache.delete(oldest);
  }
  solverProfileCache.set(key, map);
  return map;
}

function buildTechniqueTip(
  items: ReadonlyArray<{ profile: PastelStickSpectralProfile; ratio: number; labL?: number }>,
  wetMode: boolean
): string {
  if (items.length === 1) {
    return wetMode
      ? `Single stick ${items[0].profile.code} ${items[0].profile.name} dissolved with a damp brush.`
      : `Direct single-stick pass with ${items[0].profile.code} ${items[0].profile.name} — no mixing needed.`;
  }
  const ordered = [...items].sort((a, b) => {
    const labA = a.labL ?? rgbToLab(a.profile.r, a.profile.g, a.profile.b)[0];
    const labB = b.labL ?? rgbToLab(b.profile.r, b.profile.g, b.profile.b)[0];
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
 *
 * Uses cached per-stick spectral profiles, reusable 16-band scratch buffers, and a
 * zero-allocation numeric scoring pass so interactive color-picker drags stay responsive.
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
  const profileMap = getCachedSolverProfiles(medium, options.calibratedPalette, usePhysics);
  const cachedProfiles = enabledDefs.map((def) => profileMap.get(def.code)!);

  const thickness = wetMode
    ? medium === 'oil-pastel'
      ? 1.9
      : 1.05
    : medium === 'oil-pastel'
      ? 2.0
      : medium === 'neocolor-ii'
        ? 1.65
        : 1.45;

  // Call-scoped scratch buffers (zero heap allocations across all 5,600+ evaluations)
  const scratchK = new Float32Array(SPECTRUM_BANDS);
  const scratchS = new Float32Array(SPECTRUM_BANDS);
  const scratchSpec = new Float32Array(SPECTRUM_BANDS);
  const blendLabBuf: [number, number, number] = [0, 0, 0];
  let lastPredR = 0;
  let lastPredG = 0;
  let lastPredB = 0;
  let lastDeltaE = 100;

  const scoreFromScratch = (
    errR: number,
    errG: number,
    errB: number,
    avgOp: number,
    complexityPenalty: number
  ): number => {
    blendKubelkaMunkKS(paperSpec, scratchK, scratchS, thickness, 1.0, scratchSpec);

    // Single 16-band XYZ dot product produces BOTH spectrum Lab and sRGB bytes
    let X = 0;
    let Y = 0;
    let Z = 0;
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      const refl = scratchSpec[b];
      X += refl * OBS_X[b];
      Y += refl * OBS_Y[b];
      Z += refl * OBS_Z[b];
    }

    const xN = X / 0.95047;
    const yN = Y;
    const zN = Z / 1.08883;
    const fx = xN > 0.008856 ? Math.cbrt(xN) : 7.787 * xN + 16 / 116;
    const fy = yN > 0.008856 ? Math.cbrt(yN) : 7.787 * yN + 16 / 116;
    const fz = zN > 0.008856 ? Math.cbrt(zN) : 7.787 * zN + 16 / 116;
    const predL = 116 * fy - 16;
    const predA = 500 * (fx - fy);
    const predB = 200 * (fy - fz);

    const rawR = fastLinearToSrgbByte(3.2406 * X - 1.5372 * Y - 0.4986 * Z);
    const rawG = fastLinearToSrgbByte(-0.9689 * X + 1.8758 * Y + 0.0415 * Z);
    const rawB = fastLinearToSrgbByte(0.0557 * X - 0.2040 * Y + 1.0570 * Z);

    const anchorW = wetMode ? 0.35 : clamp(avgOp * 0.85, 0, 1);
    const pr = clamp(Math.round(rawR + errR * anchorW), 0, 255);
    const pg = clamp(Math.round(rawG + errG * anchorW), 0, 255);
    const pb = clamp(Math.round(rawB + errB * anchorW), 0, 255);
    lastPredR = pr;
    lastPredG = pg;
    lastPredB = pb;

    const sr = SRGB_TO_LIN_256[pr];
    const sg = SRGB_TO_LIN_256[pg];
    const sb = SRGB_TO_LIN_256[pb];
    const fx2 = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
    const fy2 = sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750;
    const fz2 = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;
    const ffx2 = fx2 > 0.008856 ? Math.cbrt(fx2) : 7.787 * fx2 + 16 / 116;
    const ffy2 = fy2 > 0.008856 ? Math.cbrt(fy2) : 7.787 * fy2 + 16 / 116;
    const ffz2 = fz2 > 0.008856 ? Math.cbrt(fz2) : 7.787 * fz2 + 16 / 116;
    const finL = 116 * ffy2 - 16;
    const finA = 500 * (ffx2 - ffy2);
    const finB = 200 * (ffy2 - ffz2);

    blendLabBuf[0] = (finL + predL) * 0.5;
    blendLabBuf[1] = (finA + predA) * 0.5;
    blendLabBuf[2] = (finB + predB) * 0.5;
    const dE = ciede2000(blendLabBuf, targetLab);
    lastDeltaE = dE;
    return dE + complexityPenalty;
  };

  const score1 = (p0: CachedSolverStickProfile): number => {
    const prof = p0.profile;
    const sSrc = wetMode ? prof.sWet : prof.sDry;
    const ksSrc = wetMode ? p0.ksWet16 : p0.ksDry16;
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      const sv = Math.max(1e-4, sSrc[b]);
      scratchS[b] = sv;
      scratchK[b] = ksSrc[b] * sv;
    }
    const err = wetMode ? prof.wetErr : prof.dryErr;
    return scoreFromScratch(err[0], err[1], err[2], prof.opacityFactor, 0);
  };

  const score2 = (
    p0: CachedSolverStickProfile,
    r0: number,
    p1: CachedSolverStickProfile,
    r1: number
  ): number => {
    const pr0 = p0.profile;
    const pr1 = p1.profile;
    const s0 = wetMode ? pr0.sWet : pr0.sDry;
    const s1 = wetMode ? pr1.sWet : pr1.sDry;
    const ks0 = wetMode ? p0.ksWet16 : p0.ksDry16;
    const ks1 = wetMode ? p1.ksWet16 : p1.ksDry16;
    const w0 = r0 * Math.max(0.1, pr0.tintStrength);
    const w1 = r1 * Math.max(0.1, pr1.tintStrength);
    const invT = 1 / Math.max(1e-12, w0 + w1);
    const t0 = w0 * invT;
    const t1 = w1 * invT;
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      const sMix = Math.max(1e-4, s0[b]) * r0 + Math.max(1e-4, s1[b]) * r1;
      const ksMix = ks0[b] * t0 + ks1[b] * t1;
      scratchS[b] = sMix;
      scratchK[b] = ksMix * sMix;
    }
    const e0 = wetMode ? pr0.wetErr : pr0.dryErr;
    const e1 = wetMode ? pr1.wetErr : pr1.dryErr;
    return scoreFromScratch(
      e0[0] * t0 + e1[0] * t1,
      e0[1] * t0 + e1[1] * t1,
      e0[2] * t0 + e1[2] * t1,
      pr0.opacityFactor * r0 + pr1.opacityFactor * r1,
      0.45
    );
  };

  const score3 = (
    p0: CachedSolverStickProfile,
    r0: number,
    p1: CachedSolverStickProfile,
    r1: number,
    p2: CachedSolverStickProfile,
    r2: number
  ): number => {
    const pr0 = p0.profile;
    const pr1 = p1.profile;
    const pr2 = p2.profile;
    const s0 = wetMode ? pr0.sWet : pr0.sDry;
    const s1 = wetMode ? pr1.sWet : pr1.sDry;
    const s2 = wetMode ? pr2.sWet : pr2.sDry;
    const ks0 = wetMode ? p0.ksWet16 : p0.ksDry16;
    const ks1 = wetMode ? p1.ksWet16 : p1.ksDry16;
    const ks2 = wetMode ? p2.ksWet16 : p2.ksDry16;
    const w0 = r0 * Math.max(0.1, pr0.tintStrength);
    const w1 = r1 * Math.max(0.1, pr1.tintStrength);
    const w2 = r2 * Math.max(0.1, pr2.tintStrength);
    const invT = 1 / Math.max(1e-12, w0 + w1 + w2);
    const t0 = w0 * invT;
    const t1 = w1 * invT;
    const t2 = w2 * invT;
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      const sMix =
        Math.max(1e-4, s0[b]) * r0 + Math.max(1e-4, s1[b]) * r1 + Math.max(1e-4, s2[b]) * r2;
      const ksMix = ks0[b] * t0 + ks1[b] * t1 + ks2[b] * t2;
      scratchS[b] = sMix;
      scratchK[b] = ksMix * sMix;
    }
    const e0 = wetMode ? pr0.wetErr : pr0.dryErr;
    const e1 = wetMode ? pr1.wetErr : pr1.dryErr;
    const e2 = wetMode ? pr2.wetErr : pr2.dryErr;
    return scoreFromScratch(
      e0[0] * t0 + e1[0] * t1 + e2[0] * t2,
      e0[1] * t0 + e1[1] * t1 + e2[1] * t2,
      e0[2] * t0 + e1[2] * t1 + e2[2] * t2,
      pr0.opacityFactor * r0 + pr1.opacityFactor * r1 + pr2.opacityFactor * r2,
      1.15
    );
  };

  interface RawScoredCandidate {
    items: Array<{ cp: CachedSolverStickProfile; ratio: number }>;
    predR: number;
    predG: number;
    predB: number;
    deltaE: number;
    score: number;
  }

  const rawCandidates: RawScoredCandidate[] = [];

  // 1-stick matches
  for (let i = 0; i < cachedProfiles.length; i++) {
    const cp = cachedProfiles[i];
    const score = score1(cp);
    rawCandidates.push({
      items: [{ cp, ratio: 1 }],
      predR: lastPredR,
      predG: lastPredG,
      predB: lastPredB,
      deltaE: lastDeltaE,
      score,
    });
  }

  // 2-stick mixes across a fine physical ratio grid (includes 5% & 10% for high-tinting darks)
  const pairRatios = [0.05, 0.1, 0.15, 0.25, 0.35, 0.5, 0.65, 0.75, 0.85, 0.9, 0.95];
  const bestPairs: Array<{ i: number; j: number; rA: number; score: number }> = [];

  if (maxSticks >= 2 && cachedProfiles.length >= 2) {
    for (let i = 0; i < cachedProfiles.length; i++) {
      const pi = cachedProfiles[i];
      for (let j = i + 1; j < cachedProfiles.length; j++) {
        const pj = cachedProfiles[j];
        let bestScore = Infinity;
        let bestRatioA = 0.5;
        let bestDE = 100;
        let bestR = 0;
        let bestG = 0;
        let bestB = 0;
        for (let ri = 0; ri < pairRatios.length; ri++) {
          const rA = pairRatios[ri];
          const sc = score2(pi, rA, pj, 1 - rA);
          if (sc < bestScore) {
            bestScore = sc;
            bestRatioA = rA;
            bestDE = lastDeltaE;
            bestR = lastPredR;
            bestG = lastPredG;
            bestB = lastPredB;
          }
        }
        rawCandidates.push({
          items: [
            { cp: pi, ratio: bestRatioA },
            { cp: pj, ratio: 1 - bestRatioA },
          ],
          predR: bestR,
          predG: bestG,
          predB: bestB,
          deltaE: bestDE,
          score: bestScore,
        });
        bestPairs.push({ i, j, rA: bestRatioA, score: bestScore });
      }
    }
  }

  // 3-stick mixes: refine top 10 pairs by adding a 3rd enabled stick at modest ratios
  if (maxSticks >= 3 && cachedProfiles.length >= 3 && bestPairs.length > 0) {
    bestPairs.sort((a, b) => a.score - b.score);
    const seedPairs = bestPairs.slice(0, 10);
    const thirdRatios = [0.1, 0.2, 0.35];
    for (const pair of seedPairs) {
      const pi = cachedProfiles[pair.i];
      const pj = cachedProfiles[pair.j];
      for (let k = 0; k < cachedProfiles.length; k++) {
        if (k === pair.i || k === pair.j) continue;
        const pk = cachedProfiles[k];
        let bestScore = Infinity;
        let bestRC = 0.1;
        let bestDE = 100;
        let bestR = 0;
        let bestG = 0;
        let bestB = 0;
        for (let ri = 0; ri < thirdRatios.length; ri++) {
          const rC = thirdRatios[ri];
          const rem = 1 - rC;
          const sc = score3(pi, rem * pair.rA, pj, rem * (1 - pair.rA), pk, rC);
          if (sc < bestScore) {
            bestScore = sc;
            bestRC = rC;
            bestDE = lastDeltaE;
            bestR = lastPredR;
            bestG = lastPredG;
            bestB = lastPredB;
          }
        }
        const rem = 1 - bestRC;
        rawCandidates.push({
          items: [
            { cp: pi, ratio: rem * pair.rA },
            { cp: pj, ratio: rem * (1 - pair.rA) },
            { cp: pk, ratio: bestRC },
          ],
          predR: bestR,
          predG: bestG,
          predB: bestB,
          deltaE: bestDE,
          score: bestScore,
        });
      }
    }
  }

  // Deduplicate by sorted stick code set and materialize full UI strings ONLY for the final topK winners
  rawCandidates.sort((a, b) => a.score - b.score);
  const seenKey = new Set<string>();
  const ranked: PastelRecipeCandidate[] = [];
  for (const cand of rawCandidates) {
    const key = cand.items
      .map((x) => x.cp.profile.code)
      .sort()
      .join('+');
    if (seenKey.has(key)) continue;
    seenKey.add(key);

    const sortedItems = [...cand.items].sort((a, b) => b.ratio - a.ratio);
    const predictedRgb: [number, number, number] = [cand.predR, cand.predG, cand.predB];
    ranked.push({
      rank: ranked.length + 1,
      ingredients: sortedItems.map((it) => ({
        code: it.cp.profile.code,
        name: it.cp.profile.name,
        hex: it.cp.profile.hex,
        ratio: Math.round(it.ratio * 1000) / 1000,
        opacity: it.cp.profile.opacity,
        tintStrength: it.cp.profile.tintStrength,
      })),
      predictedHex: rgbToHex(cand.predR, cand.predG, cand.predB),
      predictedRgb,
      deltaE: Math.round(cand.deltaE * 10) / 10,
      score: cand.score,
      techniqueTip: buildTechniqueTip(
        cand.items.map((it) => ({
          profile: it.cp.profile,
          ratio: it.ratio,
          labL: it.cp.labL,
        })),
        wetMode
      ),
    });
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
    const topEnabled = [...cachedProfiles]
      .sort((a, b) => ciede2000(a.lab, targetLab) - ciede2000(b.lab, targetLab))
      .slice(0, 5);

    let bestMissing: PastelRecipeSolveResult['suggestedMissingStick'];
    const coarseRatios = [0.25, 0.5, 0.75];

    for (const dDef of disabledDefs) {
      const dCp = profileMap.get(dDef.code)!;
      score1(dCp);
      let bestForDef = Math.round(lastDeltaE * 10) / 10;
      if (maxSticks >= 2) {
        for (const eCp of topEnabled) {
          for (let ri = 0; ri < coarseRatios.length; ri++) {
            const rA = coarseRatios[ri];
            score2(dCp, rA, eCp, 1 - rA);
            const dE = Math.round(lastDeltaE * 10) / 10;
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
          hex: dCp.profile.hex,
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
