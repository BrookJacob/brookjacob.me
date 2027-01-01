/**
 * Physically-Based Spectral Kubelka-Munk Ink Blending Engine
 *
 * Zero dependencies, zero mutable globals. Represents substrates and inks as
 * smooth 16-band visible reflectance spectra (400–700 nm, 20 nm steps) using
 * Smits' (1999) decomposition calibrated to CIE 1931 2° D65 color matching.
 *
 * Supports:
 * - Transparent glaze overprint (Beer-Lambert spectral transmittance: R_sub * R_ink^t)
 * - Semi-opaque & opaque screen-print ink (full Kubelka-Munk two-flux hiding
 *   equation over substrate reflectance R_g with scattering*thickness S·X)
 * - Fast cached per-pixel compositing across arbitrary multi-ink alpha masks
 *   (instant single-ink LUT + packed-alpha overlap memoization).
 */
import { hexToRgb, linearToSrgb, srgbToLinear } from './colorMath';

export const SPECTRUM_BANDS = 16; // 400..700 nm in 20 nm increments
export type Spectrum = Float32Array; // length === SPECTRUM_BANDS

export type InkOpticsMode = 'transparent' | 'opaque-km';

export interface SpectralInkSpec {
  hex: string;
  /** Film thickness / hiding strength: 0 = invisible, 1 = standard single pull, >1 = heavy opaque ink. */
  opacity: number;
  /**
   * 'transparent' = Beer-Lambert glaze (process CMYK over white rag).
   * 'opaque-km'   = Full Kubelka-Munk hiding layer (plastisol / white underbase / RGB on dark stock).
   */
  optics: InkOpticsMode;
}

const MIN_REFLECTANCE = 0.004;
const MAX_REFLECTANCE = 0.996;

// CIE 1931 2° color matching functions × D65 SPD (normalized so flat white [1..1] maps to D65 XYZ -> linear sRGB [1,1,1])
// Sampled at 400, 420, 440, 460, 480, 500, 520, 540, 560, 580, 600, 620, 640, 660, 680, 700 nm.
const RAW_X = [
  0.0143, 0.1344, 0.3483, 0.2908, 0.0956, 0.0049, 0.0633, 0.2904,
  0.5945, 0.9163, 1.0622, 0.8544, 0.4479, 0.1649, 0.0468, 0.0114,
];
const RAW_Y = [
  0.0004, 0.0040, 0.0230, 0.0600, 0.1390, 0.3230, 0.7100, 0.9540,
  0.9950, 0.8700, 0.6310, 0.3810, 0.1750, 0.0610, 0.0170, 0.0041,
];
const RAW_Z = [
  0.0679, 0.6456, 1.7471, 1.6692, 0.8130, 0.2720, 0.0782, 0.0203,
  0.0039, 0.0017, 0.0008, 0.0002, 0.0000, 0.0000, 0.0000, 0.0000,
];
const D65 = [
  82.75, 93.43, 104.86, 117.81, 115.92, 109.35, 104.79, 104.41,
  100.00, 95.79, 90.01, 87.70, 83.70, 80.21, 78.28, 71.61,
];

// D65-weighted observer functions normalized so white (R=1) produces XYZ = [0.95047, 1.00000, 1.08883]
export const { OBS_X, OBS_Y, OBS_Z } = (() => {
  const ox = new Float32Array(SPECTRUM_BANDS);
  const oy = new Float32Array(SPECTRUM_BANDS);
  const oz = new Float32Array(SPECTRUM_BANDS);

  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    sx += RAW_X[i] * D65[i];
    sy += RAW_Y[i] * D65[i];
    sz += RAW_Z[i] * D65[i];
  }
  const kx = 0.95047 / sx;
  const ky = 1.0 / sy;
  const kz = 1.08883 / sz;
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    ox[i] = RAW_X[i] * D65[i] * kx;
    oy[i] = RAW_Y[i] * D65[i] * ky;
    oz[i] = RAW_Z[i] * D65[i] * kz;
  }
  return { OBS_X: ox, OBS_Y: oy, OBS_Z: oz };
})();

/** Wavelength centers (nm) corresponding to each of the 16 spectral bands. */
export const SPECTRUM_WAVELENGTHS_NM: ReadonlyArray<number> = [
  400, 420, 440, 460, 480, 500, 520, 540,
  560, 580, 600, 620, 640, 660, 680, 700,
];

// Smooth, physically plausible Smits (1999) pigment reflectance basis curves over 400..700 nm.
// Notice yellow retains strong green (~520–560 nm) and blue retains cyan/green (~480–520 nm),
// producing authentic green when physically mixed via Kubelka-Munk / Beer-Lambert optics.
const BASIS_WHITE = new Float32Array(SPECTRUM_BANDS).fill(1);
const BASIS_CYAN = new Float32Array([
  0.97, 0.99, 0.98, 0.96, 0.93, 0.85, 0.65, 0.36,
  0.14, 0.05, 0.02, 0.015, 0.015, 0.015, 0.02, 0.02,
]);
const BASIS_MAGENTA = new Float32Array([
  0.92, 0.94, 0.89, 0.68, 0.32, 0.09, 0.04, 0.05,
  0.18, 0.56, 0.87, 0.96, 0.98, 0.99, 0.99, 0.99,
]);
const BASIS_YELLOW = new Float32Array([
  0.02, 0.02, 0.03, 0.06, 0.19, 0.48, 0.80, 0.95,
  0.98, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99,
]);
const BASIS_RED = new Float32Array([
  0.02, 0.02, 0.02, 0.02, 0.03, 0.04, 0.05, 0.07,
  0.22, 0.60, 0.90, 0.97, 0.98, 0.99, 0.99, 0.99,
]);
const BASIS_GREEN = new Float32Array([
  0.02, 0.03, 0.05, 0.12, 0.36, 0.72, 0.93, 0.96,
  0.76, 0.34, 0.09, 0.03, 0.02, 0.02, 0.02, 0.02,
]);
const BASIS_BLUE = new Float32Array([
  0.94, 0.98, 0.97, 0.91, 0.72, 0.42, 0.16, 0.05,
  0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02,
]);

/** Read-only Smits (1999) 16-band basis reflectance curves reused by spectral fitting. */
export const SMITS_BASES = {
  white: BASIS_WHITE,
  cyan: BASIS_CYAN,
  magenta: BASIS_MAGENTA,
  yellow: BASIS_YELLOW,
  red: BASIS_RED,
  green: BASIS_GREEN,
  blue: BASIS_BLUE,
} as const;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampRefl(v: number): number {
  return v < MIN_REFLECTANCE ? MIN_REFLECTANCE : v > MAX_REFLECTANCE ? MAX_REFLECTANCE : v;
}

/** Upsample linear sRGB (0..1) into a smooth 16-band reflectance spectrum via Smits' decomposition. */
export function linearRgbToSpectrum(r: number, g: number, b: number): Spectrum {
  const sr = clamp01(r);
  const sg = clamp01(g);
  const sb = clamp01(b);
  const out = new Float32Array(SPECTRUM_BANDS);

  if (sr <= sg && sr <= sb) {
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      let val = sr * BASIS_WHITE[i];
      if (sg <= sb) {
        val += (sg - sr) * BASIS_CYAN[i] + (sb - sg) * BASIS_BLUE[i];
      } else {
        val += (sb - sr) * BASIS_CYAN[i] + (sg - sb) * BASIS_GREEN[i];
      }
      out[i] = clampRefl(val);
    }
  } else if (sg <= sr && sg <= sb) {
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      let val = sg * BASIS_WHITE[i];
      if (sr <= sb) {
        val += (sr - sg) * BASIS_MAGENTA[i] + (sb - sr) * BASIS_BLUE[i];
      } else {
        val += (sb - sg) * BASIS_MAGENTA[i] + (sr - sb) * BASIS_RED[i];
      }
      out[i] = clampRefl(val);
    }
  } else {
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      let val = sb * BASIS_WHITE[i];
      if (sr <= sg) {
        val += (sr - sb) * BASIS_YELLOW[i] + (sg - sr) * BASIS_GREEN[i];
      } else {
        val += (sg - sb) * BASIS_YELLOW[i] + (sr - sg) * BASIS_RED[i];
      }
      out[i] = clampRefl(val);
    }
  }

  return out;
}

/** Upsample a hex color string to a 16-band reflectance spectrum. */
export function hexToSpectrum(hex: string): Spectrum {
  const { r, g, b } = hexToRgb(hex);
  return linearRgbToSpectrum(srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255));
}

/** Convert a 16-band reflectance spectrum to CIE 1931 2° D65 tristimulus XYZ. */
export function spectrumToXyz(spec: Spectrum | ReadonlyArray<number>): [number, number, number] {
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const refl = spec[i];
    X += refl * OBS_X[i];
    Y += refl * OBS_Y[i];
    Z += refl * OBS_Z[i];
  }
  return [X, Y, Z];
}

/** Convert a 16-band reflectance spectrum directly to CIELAB [L*, a*, b*] (D65 2°). */
export function spectrumToLab(spec: Spectrum | ReadonlyArray<number>): [number, number, number] {
  const [X, Y, Z] = spectrumToXyz(spec);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X / 0.95047);
  const fy = f(Y / 1.0);
  const fz = f(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Convert a 16-band reflectance spectrum back to linear sRGB [r, g, b] using CIE 1931 D65. */
export function spectrumToLinearRgb(spec: Spectrum): [number, number, number] {
  const [X, Y, Z] = spectrumToXyz(spec);
  const r = clamp01(3.2406 * X - 1.5372 * Y - 0.4986 * Z);
  const g = clamp01(-0.9689 * X + 1.8758 * Y + 0.0415 * Z);
  const b = clamp01(0.0557 * X - 0.2040 * Y + 1.0570 * Z);
  return [r, g, b];
}

/** Convert a 16-band reflectance spectrum to clamped 8-bit sRGB [R, G, B]. */
export function spectrumToSrgbBytes(spec: Spectrum): [number, number, number] {
  const [r, g, b] = spectrumToLinearRgb(spec);
  return [
    Math.min(255, Math.max(0, Math.round(linearToSrgb(r) * 255))),
    Math.min(255, Math.max(0, Math.round(linearToSrgb(g) * 255))),
    Math.min(255, Math.max(0, Math.round(linearToSrgb(b) * 255))),
  ];
}

/**
 * Full Kubelka-Munk two-flux layer over substrate reflectance `under`:
 *   K/S = (1 - R_inf)^2 / (2 * R_inf)
 *   a = 1 + K/S,  b = sqrt(a^2 - 1)
 *   R_out = (1 - R_g * (a - b * coth(b * S·X))) / (a - R_g + b * coth(b * S·X))
 *
 * When `sx` is 0, returns `under`. When `sx` is large (~4+), ink completely hides `under`.
 */
export function blendKubelkaMunkLayer(
  under: Spectrum,
  inkMasstone: Spectrum,
  coverage: number,
  optics: InkOpticsMode,
  filmThickness = 1.0,
  out: Spectrum = new Float32Array(SPECTRUM_BANDS)
): Spectrum {
  const cov = clamp01(coverage);
  if (cov <= 1e-5 || filmThickness <= 1e-5) {
    out.set(under);
    return out;
  }

  if (optics === 'transparent') {
    // Beer-Lambert spectral glaze over substrate (realistic process CMYK inks)
    const exp = cov * filmThickness;
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      const rInk = clampRefl(inkMasstone[i]);
      out[i] = clampRefl(under[i] * Math.pow(rInk, exp));
    }
    return out;
  }

  // Opaque / translucent scattering ink (full Kubelka-Munk hiding equation)
  // Scale optical scattering-thickness SX smoothly so filmThickness=1 gives strong ~85% hiding
  // and filmThickness=2+ hits near-complete masstone coverage over black substrates.
  const sx = Math.max(0.001, filmThickness * 2.2);

  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const rInf = clampRefl(inkMasstone[i]);
    const rG = clampRefl(under[i]);
    const ks = ((1 - rInf) * (1 - rInf)) / (2 * rInf);
    const a = 1 + ks;
    const b = Math.sqrt(Math.max(1e-10, a * a - 1));
    const bSX = b * sx;
    // coth(x) with overflow guard for large x (approaches 1.0 smoothly)
    const coth = bSX > 12 ? 1 : Math.cosh(bSX) / Math.sinh(bSX);
    const bCoth = b * coth;
    const denom = a - rG + bCoth;
    const rLayer = denom > 1e-8 ? (1 - rG * (a - bCoth)) / denom : rInf;
    out[i] = clampRefl(rG * (1 - cov) + rLayer * cov);
  }

  return out;
}

/**
 * Blend two pigment masstones at ratio `t` (0 = A, 1 = B) using Kubelka-Munk K/S mixing.
 * Produces authentic subtractive mixes (e.g., yellow + blue -> vibrant green).
 */
export function mixPigmentsKubelkaMunk(specA: Spectrum, specB: Spectrum, t: number): Spectrum {
  const mix = clamp01(t);
  const inv = 1 - mix;
  const out = new Float32Array(SPECTRUM_BANDS);

  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const ra = clampRefl(specA[i]);
    const rb = clampRefl(specB[i]);
    const ksA = ((1 - ra) * (1 - ra)) / (2 * ra);
    const ksB = ((1 - rb) * (1 - rb)) / (2 * rb);
    const ks = ksA * inv + ksB * mix;
    out[i] = clampRefl(1 + ks - Math.sqrt(ks * ks + 2 * ks));
  }
  return out;
}

/**
 * Infinite-thickness Kubelka-Munk reflectance R_inf from scalar K and S.
 * Handles transparent (S -> 0) and non-absorbing (K -> 0) limits smoothly.
 */
export function kmInfiniteReflectance(k: number, s: number): number {
  const kk = k > 0 ? k : 0;
  const ss = s > 0 ? s : 0;
  if (ss <= 1e-7) {
    return kk <= 1e-7 ? MAX_REFLECTANCE : MIN_REFLECTANCE;
  }
  if (kk <= 1e-7) {
    return MAX_REFLECTANCE;
  }
  const ks = kk / ss;
  return clampRefl(1 + ks - Math.sqrt(ks * ks + 2 * ks));
}

/**
 * Single-band exact two-flux Kubelka-Munk reflectance of a film with absorption K,
 * scattering S, and thickness X over substrate reflectance Rg.
 *
 * Smoothly evaluates limiting cases:
 * - X -> 0: returns Rg
 * - S -> 0: Beer-Lambert two-pass glaze Rg * exp(-2 K X)
 * - K -> 0: pure scattering veil (Rg + SX(1 - Rg)) / (1 + SX(1 - Rg))
 */
export function kmReflectanceFromKS(
  k: number,
  s: number,
  rg: number,
  thickness = 1.0
): number {
  const sub = clampRefl(rg);
  const x = thickness > 0 ? thickness : 0;
  if (x <= 1e-6) return sub;

  const kk = k > 0 ? k : 0;
  const ss = s > 0 ? s : 0;

  if (kk <= 1e-7 && ss <= 1e-7) return sub;

  // Transparent limit (pure Beer-Lambert glaze)
  if (ss <= 1e-7) {
    return clampRefl(sub * Math.exp(-2 * kk * x));
  }

  const sx = ss * x;

  // Non-absorbing pure-scattering limit (e.g. extender white)
  if (kk <= 1e-7) {
    return clampRefl((sub + sx * (1 - sub)) / (1 + sx * (1 - sub)));
  }

  const ks = kk / ss;
  const a = 1 + ks;
  const b = Math.sqrt(ks * ks + 2 * ks);
  const bSX = b * sx;

  let bCoth: number;
  if (bSX < 1e-4) {
    const bSX2 = bSX * bSX;
    bCoth = (1 / sx) * (1 + bSX2 / 3 - (bSX2 * bSX2) / 45);
  } else if (bSX > 18) {
    bCoth = b;
  } else {
    const exp2 = Math.exp(2 * bSX);
    bCoth = b * ((exp2 + 1) / (exp2 - 1));
  }

  const denom = a - sub + bCoth;
  if (denom <= 1e-10) {
    return kmInfiniteReflectance(kk, ss);
  }
  return clampRefl((1 - sub * (a - bCoth)) / denom);
}

/**
 * Evaluate a 16-band Kubelka-Munk ink layer specified by explicit per-band K and S
 * spectra over a substrate reflectance spectrum `under`.
 */
export function blendKubelkaMunkKS(
  under: Spectrum | ReadonlyArray<number>,
  kSpec: Spectrum | ReadonlyArray<number>,
  sSpec: Spectrum | ReadonlyArray<number>,
  thickness = 1.0,
  coverage = 1.0,
  out: Spectrum = new Float32Array(SPECTRUM_BANDS)
): Spectrum {
  const cov = clamp01(coverage);
  if (cov <= 1e-6 || thickness <= 1e-6) {
    for (let i = 0; i < SPECTRUM_BANDS; i++) out[i] = under[i];
    return out;
  }
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const rg = under[i];
    const rLayer = kmReflectanceFromKS(kSpec[i], sSpec[i], rg, thickness);
    out[i] = clampRefl(rg * (1 - cov) + rLayer * cov);
  }
  return out;
}

/**
 * Combine multiple Kubelka-Munk ink formulations by linear K and S weighting
 * (Saunderson-free additive two-flux pigment mixing). Weights are normalized
 * to sum to 1 when `normalize` is true (default).
 */
export function mixKubelkaMunkKS(
  components: ReadonlyArray<{
    k: Spectrum | ReadonlyArray<number>;
    s: Spectrum | ReadonlyArray<number>;
    weight: number;
  }>,
  normalize = true
): { k: Spectrum; s: Spectrum } {
  const outK = new Float32Array(SPECTRUM_BANDS);
  const outS = new Float32Array(SPECTRUM_BANDS);
  if (components.length === 0) return { k: outK, s: outS };

  let totalWeight = 0;
  if (normalize) {
    for (const c of components) {
      if (c.weight > 0) totalWeight += c.weight;
    }
    if (totalWeight <= 1e-12) return { k: outK, s: outS };
  } else {
    totalWeight = 1;
  }

  for (const c of components) {
    if (c.weight <= 0) continue;
    const w = c.weight / totalWeight;
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      outK[i] += Math.max(0, c.k[i]) * w;
      outS[i] += Math.max(0, c.s[i]) * w;
    }
  }
  return { k: outK, s: outS };
}

/**
 * Estimate ASTM D2805-style hiding power / opacity (0..1 contrast ratio)
 * by comparing CIE luminance Y over dark substrate (Rg=0.02) vs bright substrate (Rg=0.90).
 */
export function computeOpacityEstimate(
  kSpec: Spectrum | ReadonlyArray<number>,
  sSpec: Spectrum | ReadonlyArray<number>,
  thickness = 1.0
): number {
  let yBlack = 0;
  let yWhite = 0;
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    yBlack += kmReflectanceFromKS(kSpec[i], sSpec[i], 0.02, thickness) * OBS_Y[i];
    yWhite += kmReflectanceFromKS(kSpec[i], sSpec[i], 0.90, thickness) * OBS_Y[i];
  }
  if (yWhite <= 1e-6) return 1;
  return clamp01(yBlack / yWhite);
}

/**
 * Derive explicit 16-band K and S spectra from a reflectance spectrum, opacity factor,
 * and optics mode so uncalibrated nominal inks participate seamlessly in K/S mixing.
 */
export function inferKSFromSpectrum(
  spec: Spectrum | ReadonlyArray<number>,
  opacity = 1.0,
  optics: 'transparent' | 'semi-transparent' | 'opaque' = 'semi-transparent'
): { k: Spectrum; s: Spectrum } {
  const k = new Float32Array(SPECTRUM_BANDS);
  const s = new Float32Array(SPECTRUM_BANDS);
  const op = Math.max(0.05, opacity);

  if (optics === 'transparent') {
    // Matches Beer-Lambert R_sub * R_ink^op via exp(-2*K*X) = R_ink^op
    const sVal = 0.03 * op;
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      const r = clampRefl(spec[i]);
      k[i] = -Math.log(r) * 0.5 * op;
      s[i] = sVal;
    }
    return { k, s };
  }

  const sx = optics === 'opaque' ? Math.max(0.2, op * 2.4) : Math.max(0.1, op * 0.95);
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const r = clampRefl(spec[i]);
    const ks = ((1 - r) * (1 - r)) / (2 * r);
    s[i] = sx;
    k[i] = sx * ks;
  }
  return { k, s };
}

/**
 * Compute masstone sRGB hex of a K/S ink over a substrate spectrum (defaults to warm rag paper).
 */
export function previewKSOnSubstrate(
  kSpec: Spectrum | ReadonlyArray<number>,
  sSpec: Spectrum | ReadonlyArray<number>,
  substrateHex = '#faf8f5',
  thickness = 1.0
): [number, number, number] {
  const under = hexToSpectrum(substrateHex);
  const result = blendKubelkaMunkKS(under, kSpec, sSpec, thickness);
  return spectrumToSrgbBytes(result);
}

function packRgba(r: number, g: number, b: number): number {
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

interface PreparedKmInk {
  optics: InkOpticsMode;
  opacity: number;
  rInf: Float32Array;
  /** Precomputed `a = 1 + K/S` for opaque-km inks (16 bands). */
  a: Float32Array;
  /** Precomputed `b * coth(b * S*X)` for opaque-km inks (16 bands). */
  bCoth: Float32Array;
  /** Precomputed `Math.log(rInf)` for transparent Beer-Lambert glazes (avoids per-band Math.pow). */
  logR: Float32Array;
}

function prepareKmInk(spec: Spectrum, ink: SpectralInkSpec): PreparedKmInk {
  const rInf = new Float32Array(SPECTRUM_BANDS);
  const aArr = new Float32Array(SPECTRUM_BANDS);
  const bCothArr = new Float32Array(SPECTRUM_BANDS);
  const logR = new Float32Array(SPECTRUM_BANDS);
  const sx = Math.max(0.001, ink.opacity * 2.2);

  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const r = clampRefl(spec[i]);
    rInf[i] = r;
    if (ink.optics === 'transparent') {
      logR[i] = Math.log(r);
    } else {
      const ks = ((1 - r) * (1 - r)) / (2 * r);
      const a = 1 + ks;
      const b = Math.sqrt(Math.max(1e-10, a * a - 1));
      const bSX = b * sx;
      const coth = bSX > 12 ? 1 : Math.cosh(bSX) / Math.sinh(bSX);
      aArr[i] = a;
      bCothArr[i] = b * coth;
    }
  }
  return { optics: ink.optics, opacity: ink.opacity, rInf, a: aArr, bCoth: bCothArr, logR };
}

function blendPreparedKmLayer(
  under: Spectrum,
  prep: PreparedKmInk,
  coverage: number,
  out: Spectrum
): void {
  const cov = clamp01(coverage);
  if (cov <= 1e-5 || prep.opacity <= 1e-5) {
    out.set(under);
    return;
  }
  if (prep.optics === 'transparent') {
    const exp = cov * prep.opacity;
    const logR = prep.logR;
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      out[i] = clampRefl(under[i] * Math.exp(logR[i] * exp));
    }
    return;
  }
  const aArr = prep.a;
  const bCothArr = prep.bCoth;
  const rInfArr = prep.rInf;
  const invCov = 1 - cov;
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const rG = clampRefl(under[i]);
    const a = aArr[i];
    const bCoth = bCothArr[i];
    const denom = a - rG + bCoth;
    const rLayer = denom > 1e-8 ? (1 - rG * (a - bCoth)) / denom : rInfArr[i];
    out[i] = clampRefl(rG * invCov + rLayer * cov);
  }
}

/**
 * Composite up to 4 grayscale alpha mask arrays (length === width * height) over a substrate
 * using exact 16-band spectral Kubelka-Munk / Beer-Lambert optics.
 *
 * Uses precomputed per-ink K-M `(a, bCoth)` arrays, fast single-ink 256-entry LUTs,
 * and packed-alpha overlap memoization so full-resolution halftone previews composite rapidly.
 */
export function compositeSpectralLayersToRgba(
  substrateHex: string,
  inks: ReadonlyArray<SpectralInkSpec>,
  alphaLayers: ReadonlyArray<Uint8ClampedArray | Uint8Array>,
  pixelCount: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixelCount * 4);
  const layerCount = Math.min(inks.length, alphaLayers.length, 4);
  const subSpec = hexToSpectrum(substrateHex);
  const preparedInks: PreparedKmInk[] = [];
  for (let l = 0; l < layerCount; l++) {
    preparedInks.push(prepareKmInk(hexToSpectrum(inks[l].hex), inks[l]));
  }

  // Precompute exact substrate RGB + single-ink 256-step alpha ramp LUTs
  const [subR, subG, subB] = spectrumToSrgbBytes(subSpec);
  const subPacked = packRgba(subR, subG, subB);
  const tmpSpec = new Float32Array(SPECTRUM_BANDS);
  const tmpSpec2 = new Float32Array(SPECTRUM_BANDS);

  const singleInkLut: Uint32Array[] = [];
  for (let l = 0; l < layerCount; l++) {
    const lut = new Uint32Array(256);
    lut[0] = subPacked;
    const prep = preparedInks[l];
    for (let a = 1; a < 256; a++) {
      blendPreparedKmLayer(subSpec, prep, a / 255, tmpSpec);
      const [rr, gg, bb] = spectrumToSrgbBytes(tmpSpec);
      lut[a] = packRgba(rr, gg, bb);
    }
    singleInkLut.push(lut);
  }

  // Memoize multi-ink overlaps quantized to 6 bits per channel (64 levels — visually indistinguishable, high cache hit rate)
  const overlapCache = new Map<number, number>();
  const out32 = new Uint32Array(out.buffer);

  for (let p = 0; p < pixelCount; p++) {
    let activeMask = 0;
    let firstLayer = -1;
    let a0 = 0;
    let a1 = 0;
    let a2 = 0;
    let a3 = 0;

    if (layerCount > 0) {
      a0 = alphaLayers[0][p];
      if (a0 > 0) { activeMask |= 1; firstLayer = 0; }
    }
    if (layerCount > 1) {
      a1 = alphaLayers[1][p];
      if (a1 > 0) { activeMask |= 2; if (firstLayer < 0) firstLayer = 1; }
    }
    if (layerCount > 2) {
      a2 = alphaLayers[2][p];
      if (a2 > 0) { activeMask |= 4; if (firstLayer < 0) firstLayer = 2; }
    }
    if (layerCount > 3) {
      a3 = alphaLayers[3][p];
      if (a3 > 0) { activeMask |= 8; if (firstLayer < 0) firstLayer = 3; }
    }

    if (activeMask === 0) {
      out32[p] = subPacked;
      continue;
    }

    // Fast path: single ink active at this pixel
    if ((activeMask & (activeMask - 1)) === 0) {
      const alpha = firstLayer === 0 ? a0 : firstLayer === 1 ? a1 : firstLayer === 2 ? a2 : a3;
      out32[p] = singleInkLut[firstLayer][alpha];
      continue;
    }

    // Multi-ink overlap path (memoized at 6-bit alpha precision per channel)
    const key =
      ((a0 >> 2) << 18) |
      ((a1 >> 2) << 12) |
      ((a2 >> 2) << 6) |
      (a3 >> 2);

    const cached = overlapCache.get(key);
    if (cached !== undefined) {
      out32[p] = cached;
      continue;
    }

    tmpSpec.set(subSpec);
    for (let l = 0; l < layerCount; l++) {
      const alpha = l === 0 ? a0 : l === 1 ? a1 : l === 2 ? a2 : a3;
      if (alpha === 0) continue;
      blendPreparedKmLayer(tmpSpec, preparedInks[l], alpha / 255, tmpSpec2);
      tmpSpec.set(tmpSpec2);
    }

    const [rr, gg, bb] = spectrumToSrgbBytes(tmpSpec);
    const packed = packRgba(rr, gg, bb);
    if (overlapCache.size < 32768) {
      overlapCache.set(key, packed);
    }
    out32[p] = packed;
  }

  return out;
}
