/**
 * Regularized 16-Band Kubelka-Munk Ink Fitting Engine
 *
 * Fits each ink's smooth 16-band K(λ) and S(λ) spectra from measured solid, tint,
 * and ordered overprint patches (or incremental proof feedback observations).
 *
 * Parameterization: 7 physically grounded parameters per ink
 *   [rR, rG, rB, logK, logS, sTilt, logTint]
 * expanded via the repository's existing Smits (1999) basis decomposition into
 * full 16-band K[16] and S[16] arrays compatible with `blendKubelkaMunkKS`.
 */
import { ciede2000 } from './color';
import { hexToRgb, rgbToHex, rgbToLab, srgbToLinear } from './colorMath';
import {
  SPECTRUM_BANDS,
  blendKubelkaMunkKS,
  computeOpacityEstimate,
  hexToSpectrum,
  linearRgbToSpectrum,
  mixKubelkaMunkKS,
  spectrumToLab,
  spectrumToSrgbBytes,
} from './inkBlending';
import type { InkOpacityType, InkRecord } from './inkLibrary';

export const FIT_MODEL_NAME = 'km16-smits-reg-v1';

export interface FitObservation {
  patchCode: string;
  kind: 'solid' | 'tint' | 'overprint' | 'proof';
  primaryInkId: string;
  secondaryInkId?: string;
  /** Fraction of primary ink when diluted with extender (default 1.0) */
  inkRatio: number;
  /** Measured sRGB hex (already lighting/white-point corrected) */
  measuredHex: string;
  /** Substrate sRGB hex (bare paper for card patches, or measured underlayer for proof feedback) */
  substrateHex: string;
  /** Optional relative film thickness (default 1.0) */
  thickness?: number;
  /** Optional fitting weight (default 1.0) */
  weight?: number;
}

export interface PatchFitComparison {
  observation: FitObservation;
  predictedHex: string;
  deltaE: number;
}

export interface FittedInkResult {
  inkId: string;
  kSpectrum: number[];
  sSpectrum: number[];
  opacityEstimate: number;
  tintStrength: number;
  inferredType: InkOpacityType;
  nominalHex: string;
  meanDeltaE: number;
  maxDeltaE: number;
  patchCount: number;
}

export interface FitReport {
  fitModel: string;
  results: FittedInkResult[];
  comparisons: PatchFitComparison[];
  overallMeanDeltaE: number;
  overallMaxDeltaE: number;
  iterations: number;
  cancelled: boolean;
}

export interface FitProgressEvent {
  progress: number; // 0..1
  stage: string;
}

export interface FitOptions {
  extender?: InkRecord;
  /** Outer alternating passes across all inks (default 4) */
  outerPasses?: number;
  /** Nelder-Mead simplex iterations per ink per outer pass (default 95) */
  innerIterations?: number;
  onProgress?: (ev: FitProgressEvent) => void;
  shouldCancel?: () => boolean;
}

type Params7 = [number, number, number, number, number, number, number];

const BOUNDS: ReadonlyArray<[number, number]> = [
  [0.008, 0.992], // rR (linear sRGB)
  [0.008, 0.992], // rG
  [0.008, 0.992], // rB
  [-1.6, 2.5],    // logK (optical density multiplier)
  [-4.2, 2.3],    // logS (scattering magnitude)
  [-0.55, 0.55],  // sTilt (spectral scattering slope)
  [-0.9, 0.9],    // logTint (extender tint strength factor)
];

function clampParams(p: Params7): Params7 {
  return [
    Math.max(BOUNDS[0][0], Math.min(BOUNDS[0][1], p[0])),
    Math.max(BOUNDS[1][0], Math.min(BOUNDS[1][1], p[1])),
    Math.max(BOUNDS[2][0], Math.min(BOUNDS[2][1], p[2])),
    Math.max(BOUNDS[3][0], Math.min(BOUNDS[3][1], p[3])),
    Math.max(BOUNDS[4][0], Math.min(BOUNDS[4][1], p[4])),
    Math.max(BOUNDS[5][0], Math.min(BOUNDS[5][1], p[5])),
    Math.max(BOUNDS[6][0], Math.min(BOUNDS[6][1], p[6])),
  ];
}

/**
 * Expand a 7-parameter regularized ink model into explicit 16-band K and S spectra.
 */
export function expandParamsToKS(params: Params7): {
  k: Float32Array;
  s: Float32Array;
  tintStrength: number;
} {
  const [rR, rG, rB, logK, logS, sTilt, logTint] = clampParams(params);
  const baseSpec = linearRgbToSpectrum(rR, rG, rB);
  const kMult = Math.exp(logK);
  const k = new Float32Array(SPECTRUM_BANDS);
  const s = new Float32Array(SPECTRUM_BANDS);

  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const t = (2 * i) / (SPECTRUM_BANDS - 1) - 1; // -1..+1 across 400..700 nm
    const sVal = Math.max(0.002, Math.exp(logS + sTilt * t));
    const r = Math.max(0.004, Math.min(0.996, baseSpec[i]));
    // Smooth absorption density anchored to Beer-Lambert optical depth (works cleanly for low & high S)
    const kBase = -0.5 * Math.log(r);
    k[i] = Math.max(0.001, kBase * kMult);
    s[i] = sVal;
  }

  return {
    k,
    s,
    tintStrength: Math.round(Math.exp(logTint) * 1000) / 1000,
  };
}

function classifyOpacity(opacityEstimate: number): InkOpacityType {
  if (opacityEstimate < 0.35) return 'transparent';
  if (opacityEstimate < 0.7) return 'semi-transparent';
  return 'opaque';
}

// Reusable 16-band scratch buffers for inner Nelder-Mead observation evaluation (zero per-call Float32Array allocations)
const FIT_SCRATCH_MIX_K = new Float32Array(SPECTRUM_BANDS);
const FIT_SCRATCH_MIX_S = new Float32Array(SPECTRUM_BANDS);
const FIT_SCRATCH_SPEC_A = new Float32Array(SPECTRUM_BANDS);
const FIT_SCRATCH_SPEC_B = new Float32Array(SPECTRUM_BANDS);

function predictObservationSpectrum(
  obs: FitObservation,
  inkKSMap: Map<string, { k: Float32Array; s: Float32Array; tintStrength: number }>,
  extK: ReadonlyArray<number>,
  extS: ReadonlyArray<number>,
  substrateCache: Map<string, Float32Array>
): Float32Array {
  let sub = substrateCache.get(obs.substrateHex);
  if (!sub) {
    sub = hexToSpectrum(obs.substrateHex);
    substrateCache.set(obs.substrateHex, sub);
  }
  const p = inkKSMap.get(obs.primaryInkId);
  if (!p) return sub;
  const thick = obs.thickness ?? 1.0;

  if (obs.kind === 'tint' && obs.inkRatio < 0.999) {
    const effRatio = Math.max(
      0.01,
      Math.min(0.999, (obs.inkRatio * p.tintStrength) / (obs.inkRatio * p.tintStrength + (1 - obs.inkRatio)))
    );
    const invRatio = 1 - effRatio;
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      FIT_SCRATCH_MIX_K[i] = Math.max(0, p.k[i]) * effRatio + Math.max(0, extK[i]) * invRatio;
      FIT_SCRATCH_MIX_S[i] = Math.max(0, p.s[i]) * effRatio + Math.max(0, extS[i]) * invRatio;
    }
    return blendKubelkaMunkKS(sub, FIT_SCRATCH_MIX_K, FIT_SCRATCH_MIX_S, thick, 1.0, FIT_SCRATCH_SPEC_A);
  }

  const afterFirst = blendKubelkaMunkKS(sub, p.k, p.s, thick, 1.0, FIT_SCRATCH_SPEC_A);
  if (obs.kind === 'overprint' && obs.secondaryInkId) {
    const s = inkKSMap.get(obs.secondaryInkId);
    if (s) {
      return blendKubelkaMunkKS(afterFirst, s.k, s.s, thick, 1.0, FIT_SCRATCH_SPEC_B);
    }
  }
  return afterFirst;
}

/**
 * Deterministic bounded Nelder-Mead simplex optimizer for 7D ink parameters.
 */
function nelderMead(
  start: Params7,
  steps: ReadonlyArray<number>,
  objective: (p: Params7) => number,
  maxIter: number
): Params7 {
  const n = start.length;
  const simplex: Array<{ p: Params7; val: number }> = [
    { p: clampParams(start), val: 0 },
  ];
  simplex[0].val = objective(simplex[0].p);

  for (let i = 0; i < n; i++) {
    const next = [...start] as Params7;
    next[i] += steps[i];
    if (next[i] > BOUNDS[i][1]) next[i] = start[i] - steps[i];
    const clamped = clampParams(next);
    simplex.push({ p: clamped, val: objective(clamped) });
  }

  const alpha = 1.0;
  const gamma = 2.0;
  const rho = 0.5;
  const sigma = 0.5;

  for (let iter = 0; iter < maxIter; iter++) {
    simplex.sort((a, b) => a.val - b.val);
    if (simplex[n].val - simplex[0].val < 1e-4) break;

    const centroid = new Array(n).fill(0) as number[];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) centroid[j] += simplex[i].p[j];
    }
    for (let j = 0; j < n; j++) centroid[j] /= n;

    const worst = simplex[n].p;
    const reflected = clampParams(
      centroid.map((c, j) => c + alpha * (c - worst[j])) as Params7
    );
    const refVal = objective(reflected);

    if (refVal < simplex[0].val) {
      const expanded = clampParams(
        centroid.map((c, j) => c + gamma * (reflected[j] - c)) as Params7
      );
      const expVal = objective(expanded);
      simplex[n] = expVal < refVal ? { p: expanded, val: expVal } : { p: reflected, val: refVal };
    } else if (refVal < simplex[n - 1].val) {
      simplex[n] = { p: reflected, val: refVal };
    } else {
      const contracted = clampParams(
        centroid.map((c, j) => c + rho * (worst[j] - c)) as Params7
      );
      const conVal = objective(contracted);
      if (conVal < simplex[n].val) {
        simplex[n] = { p: contracted, val: conVal };
      } else {
        const best = simplex[0].p;
        for (let i = 1; i <= n; i++) {
          const shrunk = clampParams(
            best.map((b, j) => b + sigma * (simplex[i].p[j] - b)) as Params7
          );
          simplex[i] = { p: shrunk, val: objective(shrunk) };
        }
      }
    }
  }

  simplex.sort((a, b) => a.val - b.val);
  return simplex[0].p;
}

function initialParamsForInk(ink: InkRecord, solidObs?: FitObservation): Params7 {
  const hex = solidObs?.measuredHex ?? ink.nominalHex;
  const { r, g, b } = hexToRgb(hex);
  const lr = Math.max(0.01, Math.min(0.99, srgbToLinear(r / 255)));
  const lg = Math.max(0.01, Math.min(0.99, srgbToLinear(g / 255)));
  const lb = Math.max(0.01, Math.min(0.99, srgbToLinear(b / 255)));

  const initialLogS =
    ink.type === 'transparent' ? -2.4 : ink.type === 'opaque' ? 0.85 : -0.1;
  const initialLogTint = Math.log(Math.max(0.4, Math.min(2.4, ink.tintStrength || 1.0)));

  return clampParams([lr, lg, lb, 0.0, initialLogS, 0.0, initialLogTint]);
}

/**
 * Jointly fit 16-band K and S spectra for a set of inks from measured card/proof observations.
 * Pure, deterministic, supports progress callbacks and cooperative cancellation.
 */
export function fitInksFromObservations(
  inks: ReadonlyArray<InkRecord>,
  observations: ReadonlyArray<FitObservation>,
  options: FitOptions = {}
): FitReport {
  const targetInks = inks.filter((i) => !i.isExtender);
  const outerPasses = Math.max(1, options.outerPasses ?? 4);
  const innerIterations = Math.max(25, options.innerIterations ?? 95);
  const extK = options.extender?.kSpectrum ?? new Array(SPECTRUM_BANDS).fill(0.008);
  const extS = options.extender?.sSpectrum ?? new Array(SPECTRUM_BANDS).fill(0.02);

  const validObs = observations.filter((o) =>
    targetInks.some((i) => i.id === o.primaryInkId)
  );
  const measuredLabs = validObs.map((o) => {
    const { r, g, b } = hexToRgb(o.measuredHex);
    return rgbToLab(r, g, b);
  });
  const substrateCache = new Map<string, Float32Array>();

  const paramMap = new Map<string, Params7>();
  const ksMap = new Map<string, { k: Float32Array; s: Float32Array; tintStrength: number }>();

  for (const ink of targetInks) {
    const solid = validObs.find((o) => o.kind === 'solid' && o.primaryInkId === ink.id);
    const p0 = initialParamsForInk(ink, solid);
    paramMap.set(ink.id, p0);
    ksMap.set(ink.id, expandParamsToKS(p0));
  }

  let cancelled = false;
  let totalEvalPasses = 0;
  const totalSteps = outerPasses * Math.max(1, targetInks.length);

  for (let pass = 0; pass < outerPasses; pass++) {
    for (let idx = 0; idx < targetInks.length; idx++) {
      if (options.shouldCancel?.()) {
        cancelled = true;
        break;
      }

      const ink = targetInks[idx];
      const relevantIndices: number[] = [];
      for (let oi = 0; oi < validObs.length; oi++) {
        const obs = validObs[oi];
        if (obs.primaryInkId === ink.id || obs.secondaryInkId === ink.id) {
          relevantIndices.push(oi);
        }
      }

      if (relevantIndices.length > 0) {
        const start = paramMap.get(ink.id)!;
        const shrink = Math.pow(0.65, pass);
        const steps = [0.16 * shrink, 0.16 * shrink, 0.16 * shrink, 0.55 * shrink, 0.9 * shrink, 0.18 * shrink, 0.32 * shrink];

        const prevEntry = ksMap.get(ink.id)!;
        const best = nelderMead(
          start,
          steps,
          (candidate) => {
            const expanded = expandParamsToKS(candidate);
            ksMap.set(ink.id, expanded);

            let errSum = 0;
            let weightSum = 0;
            for (const oi of relevantIndices) {
              const obs = validObs[oi];
              const w = obs.weight ?? (obs.kind === 'solid' ? 1.4 : obs.kind === 'overprint' ? 1.2 : 1.0);
              const predSpec = predictObservationSpectrum(obs, ksMap, extK, extS, substrateCache);
              const predLab = spectrumToLab(predSpec);
              const dE = ciede2000(predLab, measuredLabs[oi]);
              errSum += w * dE * dE;
              weightSum += w;
            }

            // Mild physically grounded regularization to prevent overfitting underdetermined bands
            const reg =
              0.08 * candidate[3] * candidate[3] + // keep logK modest
              0.02 * candidate[4] * candidate[4] + // gentle pull on extreme logS
              1.4 * candidate[5] * candidate[5] +  // smooth scattering tilt
              0.35 * candidate[6] * candidate[6];  // keep extender tint strength plausible

            return errSum / Math.max(1e-6, weightSum) + reg;
          },
          innerIterations
        );

        paramMap.set(ink.id, best);
        ksMap.set(ink.id, expandParamsToKS(best) ?? prevEntry);
      }

      totalEvalPasses++;
      options.onProgress?.({
        progress: totalEvalPasses / totalSteps,
        stage: `Pass ${pass + 1}/${outerPasses} · Fitting ${ink.name}`,
      });
    }
    if (cancelled) break;
  }

  // Evaluate final fit quality across every observation
  const comparisons: PatchFitComparison[] = validObs.map((obs, oi) => {
    const predSpec = predictObservationSpectrum(obs, ksMap, extK, extS, substrateCache);
    const [pr, pg, pb] = spectrumToSrgbBytes(predSpec);
    const predLab = spectrumToLab(predSpec);
    return {
      observation: obs,
      predictedHex: rgbToHex(pr, pg, pb),
      deltaE: Math.round(ciede2000(predLab, measuredLabs[oi]) * 100) / 100,
    };
  });

  const results: FittedInkResult[] = targetInks.map((ink) => {
    const ks = ksMap.get(ink.id)!;
    const inkComps = comparisons.filter(
      (c) => c.observation.primaryInkId === ink.id || c.observation.secondaryInkId === ink.id
    );
    const meanDeltaE =
      inkComps.length > 0
        ? Math.round(
            (inkComps.reduce((acc, c) => acc + c.deltaE, 0) / inkComps.length) * 100
          ) / 100
        : 0;
    const maxDeltaE =
      inkComps.length > 0
        ? Math.round(Math.max(...inkComps.map((c) => c.deltaE)) * 100) / 100
        : 0;
    const opacityEstimate = Math.round(computeOpacityEstimate(ks.k, ks.s, 1.0) * 1000) / 1000;
    const [nr, ng, nb] = spectrumToSrgbBytes(
      blendKubelkaMunkKS(hexToSpectrum('#faf8f5'), ks.k, ks.s, 1.0)
    );

    return {
      inkId: ink.id,
      kSpectrum: Array.from(ks.k).map((v) => Math.round(v * 100000) / 100000),
      sSpectrum: Array.from(ks.s).map((v) => Math.round(v * 100000) / 100000),
      opacityEstimate,
      tintStrength: ks.tintStrength,
      inferredType: classifyOpacity(opacityEstimate),
      nominalHex: rgbToHex(nr, ng, nb),
      meanDeltaE,
      maxDeltaE,
      patchCount: inkComps.length,
    };
  });

  const overallMeanDeltaE =
    comparisons.length > 0
      ? Math.round(
          (comparisons.reduce((acc, c) => acc + c.deltaE, 0) / comparisons.length) * 100
        ) / 100
      : 0;
  const overallMaxDeltaE =
    comparisons.length > 0
      ? Math.round(Math.max(...comparisons.map((c) => c.deltaE)) * 100) / 100
      : 0;

  return {
    fitModel: FIT_MODEL_NAME,
    results,
    comparisons,
    overallMeanDeltaE,
    overallMaxDeltaE,
    iterations: outerPasses * innerIterations,
    cancelled,
  };
}
