import {
  hexToRgb,
  rgbToHex,
  rgbToLab,
  labDistSq,
  srgbToLinear,
  linearToSrgb,
  type ColorSwatch,
} from './colorMath';
import {
  blendKubelkaMunkKS,
  hexToSpectrum,
  inferKSFromSpectrum,
  spectrumToSrgbBytes,
} from './inkBlending';

export type OverprintMode = 'opaque' | 'lerp' | 'multiply' | 'spectral-km';

export type LinearRgb = [number, number, number];

export interface RgbHex {
  r: number;
  g: number;
  b: number;
  hex: string;
}

export interface OverprintSettings {
  overprintMode: OverprintMode;
  inkOpacity: number; // 0..100
  paperHex: string;
}

export interface SolvedInk {
  ink: LinearRgb;
  clamped: boolean;
  reachError: number;
}

export interface OverprintPlan {
  paper: RgbHex;
  inks: RgbHex[];
  stack: RgbHex[];
  reachError: number[];
}

export const DEFAULT_PAPER_HEX = '#faf8f5';
export const REACH_ERROR_WARNING_DELTA_E = 5;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const rgbBytesToLinear = (r: number, g: number, b: number): LinearRgb => [
  srgbToLinear(r / 255),
  srgbToLinear(g / 255),
  srgbToLinear(b / 255),
];

const linearToRgbHex = (lin: LinearRgb): RgbHex => {
  const r = Math.min(255, Math.max(0, Math.round(linearToSrgb(lin[0]) * 255)));
  const g = Math.min(255, Math.max(0, Math.round(linearToSrgb(lin[1]) * 255)));
  const b = Math.min(255, Math.max(0, Math.round(linearToSrgb(lin[2]) * 255)));
  return { r, g, b, hex: rgbToHex(r, g, b) };
};

/**
 * Blend an ink layer over an existing linear-light composite.
 * - opaque: returns ink directly, ignoring opacity.
 * - lerp: under * (1 - a) + ink * a.
 * - multiply: lerps ink toward white by (1 - a), then multiplies by under.
 */
export const blend = (
  under: LinearRgb,
  ink: LinearRgb,
  opacity: number,
  mode: OverprintMode
): LinearRgb => {
  if (mode === 'opaque') {
    return [ink[0], ink[1], ink[2]];
  }

  const a = clamp01(opacity);
  const invA = 1 - a;

  if (mode === 'lerp') {
    return [
      clamp01(under[0] * invA + ink[0] * a),
      clamp01(under[1] * invA + ink[1] * a),
      clamp01(under[2] * invA + ink[2] * a),
    ];
  }

  // multiply: lerp ink toward white (1) by (1 - a), then multiply by under
  return [
    clamp01(under[0] * (ink[0] * a + invA)),
    clamp01(under[1] * (ink[1] * a + invA)),
    clamp01(under[2] * (ink[2] * a + invA)),
  ];
};

/**
 * Closed-form inverse of blend(): solves for the ink color needed over `under`
 * to achieve `target` at the given opacity and overprint mode.
 * Records perceptual CIELAB ΔE as `reachError` when clamping is required.
 */
export const solveInk = (
  under: LinearRgb,
  target: LinearRgb,
  opacity: number,
  mode: OverprintMode
): SolvedInk => {
  if (mode === 'opaque') {
    return {
      ink: [target[0], target[1], target[2]],
      clamped: false,
      reachError: 0,
    };
  }

  const a = clamp01(opacity);
  const invA = 1 - a;

  if (a <= 1e-6) {
    const simRgb = linearToRgbHex(under);
    const tgtRgb = linearToRgbHex(target);
    const reachError = Math.sqrt(
      labDistSq(rgbToLab(simRgb.r, simRgb.g, simRgb.b), rgbToLab(tgtRgb.r, tgtRgb.g, tgtRgb.b))
    );
    return {
      ink: [target[0], target[1], target[2]],
      clamped: reachError > 0.01,
      reachError,
    };
  }

  const ink: LinearRgb = [0, 0, 0];
  let clamped = false;

  for (let c = 0; c < 3; c++) {
    let raw: number;
    if (mode === 'lerp') {
      raw = (target[c] - under[c] * invA) / a;
    } else {
      // multiply: ink = ((target / under) - (1 - a)) / a
      if (under[c] <= 1e-6) {
        if (target[c] <= 1e-6) {
          raw = 0;
        } else {
          raw = 1;
          clamped = true;
        }
      } else {
        raw = (target[c] / under[c] - invA) / a;
      }
    }

    if (raw < 0) {
      ink[c] = 0;
      clamped = true;
    } else if (raw > 1) {
      ink[c] = 1;
      clamped = true;
    } else {
      ink[c] = raw;
    }
  }

  if (!clamped) {
    return { ink, clamped: false, reachError: 0 };
  }

  const simulated = blend(under, ink, a, mode);
  const simRgb = linearToRgbHex(simulated);
  const tgtRgb = linearToRgbHex(target);
  const reachError = Math.sqrt(
    labDistSq(rgbToLab(simRgb.r, simRgb.g, simRgb.b), rgbToLab(tgtRgb.r, tgtRgb.g, tgtRgb.b))
  );

  return { ink, clamped: true, reachError };
};

/**
 * Walks passes 1 -> K from the paper color, solving each pass's ink against
 * the previous simulated composite and blending to produce the stack.
 * O(K) — fast enough to run synchronously inside renderPassOutput.
 */
export const planStack = (
  targets: ColorSwatch[],
  settings: OverprintSettings
): OverprintPlan => {
  const { overprintMode, inkOpacity, paperHex } = settings;
  const paperRgb = hexToRgb(paperHex || DEFAULT_PAPER_HEX);
  const paper: RgbHex = {
    r: paperRgb.r,
    g: paperRgb.g,
    b: paperRgb.b,
    hex: rgbToHex(paperRgb.r, paperRgb.g, paperRgb.b),
  };

  const opacity = clamp01(inkOpacity / 100);
  const inks: RgbHex[] = [];
  const stack: RgbHex[] = [];
  const reachError: number[] = [];

  let prevComposite: LinearRgb = rgbBytesToLinear(paper.r, paper.g, paper.b);
  let prevSpectrum = hexToSpectrum(paper.hex);

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];

    // Exact bit-for-bit fast path for opaque mode (reproduces legacy output exactly)
    if (overprintMode === 'opaque') {
      const exact: RgbHex = { r: t.r, g: t.g, b: t.b, hex: t.hex };
      inks.push(exact);
      stack.push(exact);
      reachError.push(0);
      prevComposite = rgbBytesToLinear(t.r, t.g, t.b);
      continue;
    }

    if (overprintMode === 'spectral-km') {
      if (opacity <= 1e-4) {
        const [sr, sg, sb] =
          i === 0 ? [paper.r, paper.g, paper.b] : spectrumToSrgbBytes(prevSpectrum);
        const simHex = rgbToHex(sr, sg, sb);
        const dE = Math.sqrt(labDistSq(rgbToLab(sr, sg, sb), rgbToLab(t.r, t.g, t.b)));
        inks.push({ r: t.r, g: t.g, b: t.b, hex: t.hex });
        stack.push({ r: sr, g: sg, b: sb, hex: simHex });
        reachError.push(Math.round(dE * 100) / 100);
        prevComposite = rgbBytesToLinear(sr, sg, sb);
        continue;
      }

      const targetSpec = hexToSpectrum(t.hex);
      // Smoothly interpolate scattering optics from transparent glaze -> semi-transparent -> opaque
      // without step discontinuities or low-opacity dead zones
      const ksTrans = inferKSFromSpectrum(targetSpec, 1.0, 'transparent');
      const ksOpaque = inferKSFromSpectrum(targetSpec, 1.0, 'opaque');
      const scatterMix = opacity * opacity;
      const kBlend = new Float32Array(ksTrans.k.length);
      const sBlend = new Float32Array(ksTrans.s.length);
      for (let b = 0; b < kBlend.length; b++) {
        kBlend[b] = ksTrans.k[b] * (1 - scatterMix) + ksOpaque.k[b] * scatterMix;
        sBlend[b] = ksTrans.s[b] * (1 - scatterMix) + ksOpaque.s[b] * scatterMix;
      }
      const thickness = opacity * 1.45;
      const coverage = Math.min(1, opacity * 1.15);
      const blendedSpec = blendKubelkaMunkKS(prevSpectrum, kBlend, sBlend, thickness, coverage);
      const [sr, sg, sb] = spectrumToSrgbBytes(blendedSpec);
      const simHex = rgbToHex(sr, sg, sb);
      const dE = Math.sqrt(labDistSq(rgbToLab(sr, sg, sb), rgbToLab(t.r, t.g, t.b)));

      inks.push({ r: t.r, g: t.g, b: t.b, hex: t.hex });
      stack.push({ r: sr, g: sg, b: sb, hex: simHex });
      reachError.push(Math.round(dE * 100) / 100);
      prevSpectrum = new Float32Array(blendedSpec);
      prevComposite = rgbBytesToLinear(sr, sg, sb);
      continue;
    }

    const targetLinear = rgbBytesToLinear(t.r, t.g, t.b);
    const solved = solveInk(prevComposite, targetLinear, opacity, overprintMode);
    const composite = blend(prevComposite, solved.ink, opacity, overprintMode);

    inks.push(linearToRgbHex(solved.ink));
    stack.push(linearToRgbHex(composite));
    reachError.push(solved.reachError);
    prevComposite = composite;
  }

  return { paper, inks, stack, reachError };
};
