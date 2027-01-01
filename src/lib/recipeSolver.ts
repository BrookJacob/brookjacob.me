/**
 * Spectral Kubelka-Munk Ink Recipe Solver & Batch Calculator
 *
 * Searches ranked ink formulas (1–3 library inks + optional transparent extender)
 * over an arbitrary substrate (bare paper or previously printed pass color),
 * returning CIEDE2000 error, opacity estimate, and practical weight/volume/parts output.
 */
import { ciede2000 } from './color';
import { hexToRgb, rgbToHex, rgbToLab } from './colorMath';
import {
  SPECTRUM_BANDS,
  blendKubelkaMunkKS,
  computeOpacityEstimate,
  hexToSpectrum,
  mixKubelkaMunkKS,
  spectrumToLab,
  spectrumToSrgbBytes,
} from './inkBlending';
import type { InkRecord, RecipeIngredient } from './inkLibrary';

export type OpacityPreference = 'any' | 'transparent' | 'semi-transparent' | 'opaque';

export interface RecipeSolverConstraints {
  allowedInkIds?: ReadonlyArray<string>;
  maxInks: 1 | 2 | 3;
  allowExtender: boolean;
  extenderId?: string;
  opacityPreference: OpacityPreference;
  topK?: number;
  thickness?: number;
}

export interface RecipeCandidate {
  rank: number;
  ingredients: RecipeIngredient[];
  predictedHex: string;
  predictedRgb: [number, number, number];
  deltaE: number;
  score: number;
  opacityEstimate: number;
}

export interface BatchIngredientRow {
  inkId: string;
  inkName: string;
  isExtender: boolean;
  ratio: number;
  percent: number;
  parts: number;
  grams: number;
  ml: number;
}

export interface ProjectPassRecipe {
  pass: number;
  targetHex: string;
  substrateHex: string;
  best: RecipeCandidate | null;
  alternatives: RecipeCandidate[];
  predictedResultHex: string;
  deltaE: number;
}

function opacityPenalty(opacityEstimate: number, pref: OpacityPreference): number {
  if (pref === 'any') return 0;
  if (pref === 'transparent') return Math.max(0, opacityEstimate - 0.35) * 8;
  if (pref === 'opaque') return Math.max(0, 0.7 - opacityEstimate) * 8;
  // semi-transparent prefers mid opacity ~0.52
  return Math.abs(opacityEstimate - 0.52) * 5;
}

// Reusable 16-band scratch buffers for inner recipe evaluation (eliminates thousands of Float32Array allocations)
const SOLVER_SCRATCH_K = new Float32Array(SPECTRUM_BANDS);
const SOLVER_SCRATCH_S = new Float32Array(SPECTRUM_BANDS);
const SOLVER_SCRATCH_OUT = new Float32Array(SPECTRUM_BANDS);

function evaluateMix(
  components: Array<{ ink: InkRecord; weight: number }>,
  substrateSpec: Float32Array,
  targetLab: [number, number, number],
  thickness: number,
  pref: OpacityPreference
): {
  predictedRgb: [number, number, number];
  predictedHex: string;
  deltaE: number;
  score: number;
  opacityEstimate: number;
  ingredients: RecipeIngredient[];
} {
  let sumW = 0;
  for (let i = 0; i < components.length; i++) sumW += components[i].weight;
  const minW = Math.max(1e-9, sumW) * 0.015;

  let normSum = 0;
  let totalEffW = 0;
  let nonExtCount = 0;
  for (let i = 0; i < components.length; i++) {
    const c = components[i];
    if (c.weight < minW) continue;
    normSum += c.weight;
    const strength = c.ink.isExtender ? 1.0 : Math.max(0.1, c.ink.tintStrength || 1.0);
    totalEffW += c.weight * strength;
    if (!c.ink.isExtender) nonExtCount++;
  }

  SOLVER_SCRATCH_K.fill(0);
  SOLVER_SCRATCH_S.fill(0);
  const invTotalEffW = totalEffW > 1e-12 ? 1 / totalEffW : 0;
  if (invTotalEffW > 0) {
    for (let i = 0; i < components.length; i++) {
      const c = components[i];
      if (c.weight < minW) continue;
      const strength = c.ink.isExtender ? 1.0 : Math.max(0.1, c.ink.tintStrength || 1.0);
      const w = c.weight * strength * invTotalEffW;
      const kSpec = c.ink.kSpectrum;
      const sSpec = c.ink.sSpectrum;
      for (let b = 0; b < SPECTRUM_BANDS; b++) {
        SOLVER_SCRATCH_K[b] += Math.max(0, kSpec[b]) * w;
        SOLVER_SCRATCH_S[b] += Math.max(0, sSpec[b]) * w;
      }
    }
  }

  blendKubelkaMunkKS(substrateSpec, SOLVER_SCRATCH_K, SOLVER_SCRATCH_S, thickness, 1.0, SOLVER_SCRATCH_OUT);
  const predLab = spectrumToLab(SOLVER_SCRATCH_OUT);
  const predictedRgb = spectrumToSrgbBytes(SOLVER_SCRATCH_OUT);
  const deltaE = ciede2000(predLab, targetLab);
  const opacity = computeOpacityEstimate(SOLVER_SCRATCH_K, SOLVER_SCRATCH_S, thickness);

  const score =
    deltaE +
    0.12 * Math.max(0, nonExtCount - 1) +
    opacityPenalty(opacity, pref);

  const invNorm = 1 / Math.max(1e-9, normSum);
  const ingredients: RecipeIngredient[] = [];
  for (let i = 0; i < components.length; i++) {
    const c = components[i];
    if (c.weight < minW) continue;
    ingredients.push({
      inkId: c.ink.id,
      inkName: c.ink.name,
      ratio: Math.round(c.weight * invNorm * 1000) / 1000,
      isExtender: c.ink.isExtender || undefined,
    });
  }
  ingredients.sort((a, b) => b.ratio - a.ratio);

  return {
    predictedRgb,
    predictedHex: rgbToHex(predictedRgb[0], predictedRgb[1], predictedRgb[2]),
    deltaE: Math.round(deltaE * 100) / 100,
    score,
    opacityEstimate: Math.round(opacity * 1000) / 1000,
    ingredients,
  };
}

function recipeFingerprint(ingredients: RecipeIngredient[]): string {
  return ingredients
    .toSorted((a, b) => a.inkId.localeCompare(b.inkId))
    .map((i) => `${i.inkId}:${Math.round(i.ratio * 20)}`)
    .join('|');
}

/**
 * Solve ranked ink formulas from the library to hit `targetHex` over `substrateHex`.
 */
export function solveInkRecipes(
  targetHex: string,
  substrateHex: string,
  libraryInks: ReadonlyArray<InkRecord>,
  constraints: RecipeSolverConstraints
): RecipeCandidate[] {
  const allowedSet = constraints.allowedInkIds
    ? new Set(constraints.allowedInkIds)
    : null;

  const extender =
    constraints.allowExtender
      ? libraryInks.find((i) =>
          constraints.extenderId ? i.id === constraints.extenderId : Boolean(i.isExtender)
        ) ?? {
          id: '__virtual-extender__',
          name: 'Transparent Extender',
          brand: '',
          type: 'transparent' as const,
          nominalHex: '#f7f5f0',
          isExtender: true,
          kSpectrum: new Array(SPECTRUM_BANDS).fill(0.008),
          sSpectrum: new Array(SPECTRUM_BANDS).fill(0.02),
          opacityEstimate: 0.05,
          tintStrength: 1.0,
          densityGPerMl: 1.05,
          calibrationHistory: [],
          createdAt: '',
          updatedAt: '',
        }
      : null;

  const pigments = libraryInks.filter(
    (i) => !i.isExtender && (!allowedSet || allowedSet.has(i.id))
  );
  if (pigments.length === 0) return [];

  const targetRgb = hexToRgb(targetHex);
  const targetLab = rgbToLab(targetRgb.r, targetRgb.g, targetRgb.b);
  const substrateSpec = hexToSpectrum(substrateHex);
  const thickness = constraints.thickness ?? 1.0;
  const topK = Math.max(1, constraints.topK ?? 8);
  const extSteps = extender ? [0, 0.2, 0.4, 0.6, 0.8] : [0];

  const pool: Array<Omit<RecipeCandidate, 'rank'>> = [];

  const evalAndPush = (components: Array<{ ink: InkRecord; weight: number }>) => {
    const res = evaluateMix(
      components,
      substrateSpec,
      targetLab,
      thickness,
      constraints.opacityPreference
    );
    pool.push(res);
  };

  // 1. Single inks (+ optional extender)
  const singleScores: Array<{ ink: InkRecord; bestDe: number }> = [];
  for (const p of pigments) {
    let bestDe = Infinity;
    for (const e of extSteps) {
      const comps =
        extender && e > 0
          ? [{ ink: p, weight: 1 - e }, { ink: extender, weight: e }]
          : [{ ink: p, weight: 1 }];
      const res = evaluateMix(comps, substrateSpec, targetLab, thickness, constraints.opacityPreference);
      pool.push(res);
      if (res.deltaE < bestDe) bestDe = res.deltaE;
    }
    singleScores.push({ ink: p, bestDe });
  }

  // 2. Two-ink pairs (coarse + refined ratio)
  if (constraints.maxInks >= 2 && pigments.length >= 2) {
    const pairSteps = [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9];
    const ext2 = extender ? [0, 0.25, 0.5, 0.7] : [0];
    const topPairs: Array<{ a: InkRecord; b: InkRecord; t: number; e: number; score: number }> = [];

    for (let i = 0; i < pigments.length; i++) {
      for (let j = i + 1; j < pigments.length; j++) {
        let bestLocal = { t: 0.5, e: 0, score: Infinity };
        for (const e of ext2) {
          for (const t of pairSteps) {
            const comps = [
              { ink: pigments[i], weight: (1 - e) * t },
              { ink: pigments[j], weight: (1 - e) * (1 - t) },
              ...(extender && e > 0 ? [{ ink: extender, weight: e }] : []),
            ];
            const res = evaluateMix(comps, substrateSpec, targetLab, thickness, constraints.opacityPreference);
            if (res.score < bestLocal.score) {
              bestLocal = { t, e, score: res.score };
            }
          }
        }
        topPairs.push({ a: pigments[i], b: pigments[j], ...bestLocal });
      }
    }

    topPairs.sort((p1, p2) => p1.score - p2.score);
    // Fine coordinate refinement on the top 14 pairs
    for (const pair of topPairs.slice(0, 14)) {
      let bestT = pair.t;
      let bestE = pair.e;
      let bestScore = pair.score;

      for (const step of [0.08, 0.03, 0.01]) {
        let improved = true;
        while (improved) {
          improved = false;
          for (const [dt, de] of [
            [step, 0],
            [-step, 0],
            ...(extender ? [[0, step], [0, -step]] : []),
          ]) {
            const nt = Math.max(0.02, Math.min(0.98, bestT + dt));
            const ne = extender ? Math.max(0, Math.min(0.88, bestE + de)) : 0;
            const comps = [
              { ink: pair.a, weight: (1 - ne) * nt },
              { ink: pair.b, weight: (1 - ne) * (1 - nt) },
              ...(extender && ne > 0 ? [{ ink: extender, weight: ne }] : []),
            ];
            const res = evaluateMix(comps, substrateSpec, targetLab, thickness, constraints.opacityPreference);
            if (res.score < bestScore - 1e-4) {
              bestScore = res.score;
              bestT = nt;
              bestE = ne;
              improved = true;
            }
          }
        }
      }

      evalAndPush([
        { ink: pair.a, weight: (1 - bestE) * bestT },
        { ink: pair.b, weight: (1 - bestE) * (1 - bestT) },
        ...(extender && bestE > 0 ? [{ ink: extender, weight: bestE }] : []),
      ]);
    }
  }

  // 3. Three-ink triples (pruned to top 7 closest pigments for fast interactive response)
  if (constraints.maxInks >= 3 && pigments.length >= 3) {
    singleScores.sort((a, b) => a.bestDe - b.bestDe);
    const shortList = singleScores.slice(0, Math.min(7, pigments.length)).map((s) => s.ink);
    const triples: Array<{ a: InkRecord; b: InkRecord; c: InkRecord; wa: number; wb: number; wc: number; e: number; score: number }> = [];
    const ext3 = extender ? [0, 0.3, 0.55] : [0];
    const baryGrid: Array<[number, number, number]> = [
      [0.6, 0.25, 0.15],
      [0.25, 0.6, 0.15],
      [0.25, 0.15, 0.6],
      [0.4, 0.4, 0.2],
      [0.4, 0.2, 0.4],
      [0.2, 0.4, 0.4],
      [0.34, 0.33, 0.33],
    ];

    for (let i = 0; i < shortList.length; i++) {
      for (let j = i + 1; j < shortList.length; j++) {
        for (let k = j + 1; k < shortList.length; k++) {
          let bestLocal = { wa: 0.34, wb: 0.33, wc: 0.33, e: 0, score: Infinity };
          for (const e of ext3) {
            for (const [wa, wb, wc] of baryGrid) {
              const comps = [
                { ink: shortList[i], weight: (1 - e) * wa },
                { ink: shortList[j], weight: (1 - e) * wb },
                { ink: shortList[k], weight: (1 - e) * wc },
                ...(extender && e > 0 ? [{ ink: extender, weight: e }] : []),
              ];
              const res = evaluateMix(comps, substrateSpec, targetLab, thickness, constraints.opacityPreference);
              if (res.score < bestLocal.score) {
                bestLocal = { wa, wb, wc, e, score: res.score };
              }
            }
          }
          triples.push({ a: shortList[i], b: shortList[j], c: shortList[k], ...bestLocal });
        }
      }
    }

    triples.sort((t1, t2) => t1.score - t2.score);
    for (const tri of triples.slice(0, 8)) {
      let weights = [tri.wa, tri.wb, tri.wc];
      let bestE = tri.e;
      let bestScore = tri.score;

      for (const step of [0.1, 0.04, 0.015]) {
        let improved = true;
        while (improved) {
          improved = false;
          for (let idx = 0; idx < 3; idx++) {
            for (const delta of [step, -step]) {
              const nw = [...weights];
              nw[idx] = Math.max(0.02, nw[idx] + delta);
              const s = nw[0] + nw[1] + nw[2];
              const norm = [nw[0] / s, nw[1] / s, nw[2] / s];
              const comps = [
                { ink: tri.a, weight: (1 - bestE) * norm[0] },
                { ink: tri.b, weight: (1 - bestE) * norm[1] },
                { ink: tri.c, weight: (1 - bestE) * norm[2] },
                ...(extender && bestE > 0 ? [{ ink: extender, weight: bestE }] : []),
              ];
              const res = evaluateMix(comps, substrateSpec, targetLab, thickness, constraints.opacityPreference);
              if (res.score < bestScore - 1e-4) {
                bestScore = res.score;
                weights = norm;
                improved = true;
              }
            }
          }
          if (extender) {
            for (const de of [step, -step]) {
              const ne = Math.max(0, Math.min(0.88, bestE + de));
              const comps = [
                { ink: tri.a, weight: (1 - ne) * weights[0] },
                { ink: tri.b, weight: (1 - ne) * weights[1] },
                { ink: tri.c, weight: (1 - ne) * weights[2] },
                ...(ne > 0 ? [{ ink: extender, weight: ne }] : []),
              ];
              const res = evaluateMix(comps, substrateSpec, targetLab, thickness, constraints.opacityPreference);
              if (res.score < bestScore - 1e-4) {
                bestScore = res.score;
                bestE = ne;
                improved = true;
              }
            }
          }
        }
      }

      evalAndPush([
        { ink: tri.a, weight: (1 - bestE) * weights[0] },
        { ink: tri.b, weight: (1 - bestE) * weights[1] },
        { ink: tri.c, weight: (1 - bestE) * weights[2] },
        ...(extender && bestE > 0 ? [{ ink: extender, weight: bestE }] : []),
      ]);
    }
  }

  // Deduplicate and return topK ranked recipes
  pool.sort((a, b) => a.score - b.score);
  const seen = new Set<string>();
  const ranked: RecipeCandidate[] = [];
  for (const item of pool) {
    const fp = recipeFingerprint(item.ingredients);
    if (seen.has(fp)) continue;
    seen.add(fp);
    ranked.push({ ...item, rank: ranked.length + 1 });
    if (ranked.length >= topK) break;
  }
  return ranked;
}

/**
 * Convert normalized ingredient ratios into practical shop quantities (parts, grams, mL).
 */
export function computeBatchQuantities(
  ingredients: ReadonlyArray<RecipeIngredient>,
  inksById: Map<string, InkRecord>,
  batchGrams = 10,
  basis: 'weight' | 'volume' = 'weight'
): BatchIngredientRow[] {
  const safeBatch = Math.max(0.5, batchGrams);
  const minRatio = Math.max(0.01, Math.min(...ingredients.map((i) => i.ratio)));
  const totalRatio = ingredients.reduce((acc, i) => acc + i.ratio, 0) || 1;

  // Compute masses and volumes cleanly under either weight or volume basis
  const raw = ingredients.map((ing) => {
    const frac = ing.ratio / totalRatio;
    const density = inksById.get(ing.inkId)?.densityGPerMl ?? (ing.isExtender ? 1.05 : 1.15);
    const grams = basis === 'weight' ? frac * safeBatch : frac * safeBatch * density;
    const ml = basis === 'volume' ? frac * safeBatch : grams / density;
    return { ing, frac, grams, ml };
  });

  return raw.map(({ ing, frac, grams, ml }) => ({
    inkId: ing.inkId,
    inkName: ing.inkName,
    isExtender: Boolean(ing.isExtender),
    ratio: ing.ratio,
    percent: Math.round(frac * 1000) / 10,
    parts: Math.round((ing.ratio / minRatio) * 10) / 10,
    grams: Math.round(grams * 100) / 100,
    ml: Math.round(ml * 100) / 100,
  }));
}

/**
 * Per-project sequential recipe planner: solves Pass 1..K in order, feeding each pass's
 * predicted overprint result forward as the next pass's substrate.
 */
export function solveProjectPassRecipes(
  passTargets: ReadonlyArray<{ pass: number; hex: string }>,
  paperHex: string,
  libraryInks: ReadonlyArray<InkRecord>,
  constraints: RecipeSolverConstraints
): ProjectPassRecipe[] {
  const results: ProjectPassRecipe[] = [];
  let currentSubstrate = paperHex;

  for (const pt of passTargets) {
    const candidates = solveInkRecipes(pt.hex, currentSubstrate, libraryInks, {
      ...constraints,
      topK: Math.max(3, constraints.topK ?? 3),
    });
    const best = candidates[0] ?? null;
    const predictedResultHex = best?.predictedHex ?? pt.hex;
    results.push({
      pass: pt.pass,
      targetHex: pt.hex,
      substrateHex: currentSubstrate,
      best,
      alternatives: candidates.slice(1, 4),
      predictedResultHex,
      deltaE: best?.deltaE ?? 0,
    });
    currentSubstrate = predictedResultHex;
  }

  return results;
}
