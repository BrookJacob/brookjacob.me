/**
 * Pastel & Chalk Studio — Automatic 6-Stage Neocolor II Wet-Wash & Fluid Physics
 *
 * Pure TypeScript module (zero DOM dependencies) implementing Sections 14 & 15 of
 * `docs/Watercolor Crash Course.md` directly inside the automatic photo-to-pastel
 * pipeline and interactive Wet Brush:
 *   1. Dissolve  : dry wax -> suspended pigment scaled by water, brush agitation
 *                  (Damp / Loaded / Scrub), solubility (calibrated when present),
 *                  and pressure compaction (heavy strokes retain surviving line texture).
 *   2. Flow      : shallow-water hydraulic head (water depth + paper valleys + board tilt
 *                  + outward coffee-ring evaporation pull + damp-wash bloom push),
 *                  blocked by resist and dry gaps, clamped strictly non-negative.
 *   3. Diffuse   : conservative wet-neighbor pigment mixing in 8-band Kubelka–Munk space
 *                  (yellow + blue washes bleed into luminous green).
 *   4. Settle & Lift : suspended pigment settles into deep paper valleys (`dep`) while
 *                  remaining rewettable according to agitation.
 *   5. Absorb    : surface water absorbs into paper fiber saturation (`sat`) scaled by
 *                  substrate absorbency, with conservative capillary damp creep.
 *   6. Evaporate : perimeter-accelerated drying (`dryingSpeed`) that pulls pigment outward
 *                  to form authentic darkened coffee-ring rims (`wetEdgeRing`).
 */
import { DEFAULT_LIVE_PHYSICS_CONFIG } from './liveWatercolorConfig';
import {
  FAST_BANDS,
  computePastelScatteringScale,
  ks8ToSrgbBytes,
  mixRgbSubtractiveFast,
  rgbBytesToK8,
} from './pastelMixing';
import {
  deriveWetActivatedRgb,
  getMediumSolubility,
  type PastelMedium,
} from './pastelTypesAndComposite';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export interface WetBrushSimInput {
  width: number;
  height: number;
  paperHeight: Float32Array;
  dryPigmentRgb: Uint8ClampedArray;
  dryDeposit: Float32Array;
  wetPigmentRgb: Uint8ClampedArray;
  wetDeposit: Float32Array;
  waterMap: Float32Array;
  wetEdgeRing: Float32Array;
  impastoHeight: Float32Array;
  medium: PastelMedium;
  waterLoad: number;
  /** Brush mechanical agitation [0..1] (0.15 = damp keeps lines, 0.42 = loaded, 0.9 = scrub). */
  brushAgitation?: number;
  /** Stroke application pressure [0.2..1.0] (heavy pressure preserves more surviving wax grain). */
  strokePressure?: number;
  /** Easel board tilt in degrees [0..35] pulling wet wash downward. */
  boardTiltDeg?: number;
  /** Paper fiber absorbency [0.1..1.0] governing water -> paper saturation & damp creep. */
  paperAbsorbency?: number;
  /** Drying speed multiplier [0..2.5] governing edge-accelerated coffee-ring evaporation. */
  dryingSpeed?: number;
  /** Optional per-pixel solubility override [0..1] (e.g. from calibrated swatches). */
  perPixelSolubility?: Float32Array;
  /** Optional per-pixel water-repellent resist [0..1] (Neocolor I / wax resist). */
  resistMap?: Float32Array;
  /** Optional bounding box [x0..x1] × [y0..y1] (inclusive) for fast local manual wet brush updates. */
  bounds?: { x0: number; y0: number; x1: number; y1: number };
  /** Optional per-pixel freshly applied water impulse (defaults to `waterMap`). */
  impulseWater?: Float32Array;
  /** Optional local-bounds freshly applied water impulse (length = bw * bh matching `bounds`). */
  impulseLocal?: Float32Array;
  /** Optional per-pixel target wet RGB (from calibrated wet swatches). */
  wetColorHintRgb?: Uint8ClampedArray;
  /** Use Kubelka-Munk subtractive pigment advection & mixing in wet wash (default true). */
  subtractiveMixing?: boolean;
  /** Optional callback fired after pigment dissolution (before capillary flow advection). */
  onDissolved?: () => void;
}

const HIGH_RES_WET_PROXY_THRESHOLD = 1600;

/**
 * Automatic 6-stage Neocolor II wet-brush dissolution, valley-seeking shallow-water flow,
 * 8-band K–M diffusion, settling, paper absorption, and coffee-ring evaporation.
 */
export function applyWetBrushSimulation(input: WetBrushSimInput): void {
  const {
    width,
    height,
    paperHeight,
    dryPigmentRgb,
    dryDeposit,
    wetPigmentRgb,
    wetDeposit,
    waterMap,
    wetEdgeRing,
    impastoHeight,
    medium,
    bounds,
    impulseWater,
    impulseLocal,
    wetColorHintRgb,
    perPixelSolubility,
    resistMap,
  } = input;

  if (width <= 0 || height <= 0) return;

  const cfg = DEFAULT_LIVE_PHYSICS_CONFIG;
  const waterLoad = clamp(input.waterLoad, 0.05, 1.0);
  const agitation = clamp(input.brushAgitation ?? 0.42, 0, 1.0);
  const strokePressure = clamp(input.strokePressure ?? 0.72, 0.15, 1.0);
  const boardTiltDeg = clamp(input.boardTiltDeg ?? 0, 0, 35);
  const absorbency = clamp(input.paperAbsorbency ?? 0.58, 0.1, 1.0);
  const dryingSpeed = clamp(input.dryingSpeed ?? 1.0, 0, 2.5);
  const baseSolubility = getMediumSolubility(medium);
  const useSubtractive = input.subtractiveMixing !== false;
  const wetS = computePastelScatteringScale(0.74, medium, true);
  const gravity = Math.sin((boardTiltDeg * Math.PI) / 180) * cfg.tiltGravityGain * 1.45;

  const x0 = clamp(Math.floor(bounds?.x0 ?? 0), 0, width - 1);
  const y0 = clamp(Math.floor(bounds?.y0 ?? 0), 0, height - 1);
  const x1 = clamp(Math.ceil(bounds?.x1 ?? width - 1), x0, width - 1);
  const y1 = clamp(Math.ceil(bounds?.y1 ?? height - 1), y0, height - 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const bn = bw * bh;
  const useLocalImpulse = Boolean(impulseLocal && impulseLocal.length === bn);

  // ── STAGE 1: DISSOLVE (dry -> susp) ───────────────────────────────────────
  // Light pressure / light deposits dissolve almost completely into pale tint;
  // heavy pressure / dense Neocolor II strokes preserve surviving crayon texture
  // under a Damp brush (low agitation), dissolve well under a Loaded brush, and
  // wash away almost completely when Scrubbed (high agitation).
  const agBoost = 0.62 + agitation * 1.15;
  const agRelief = clamp(agitation * 0.78, 0, 0.78);
  let anyWet = false;

  for (let ly = 0; ly < bh; ly++) {
    const y = y0 + ly;
    const row = y * width;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      const x = x0 + lx;
      const p = row + x;
      const resist = resistMap ? clamp(resistMap[p], 0, 1) : 0;
      if (resist > 0.9) continue;

      const wApplied =
        (useLocalImpulse
          ? impulseLocal![lRow + lx]
          : impulseWater
            ? impulseWater[p]
            : waterMap[p]) *
        (1 - resist);

      if (wApplied <= 0.004) {
        if (waterMap[p] > 0.015 && wetDeposit[p] > 0.005) anyWet = true;
        continue;
      }
      anyWet = true;

      const dDep = dryDeposit[p];
      if (dDep > 0.004) {
        const localSol = perPixelSolubility ? clamp(perPixelSolubility[p], 0.05, 1) : baseSolubility;
        // Heavy local deposit + high hand pressure anchors wax into paper tooth
        const localCompaction = clamp(dDep * 0.6 + strokePressure * 0.4, 0, 1);
        const heavyResist =
          Math.pow(localCompaction, 1.35) * cfg.heavyPressureResist * (1 - agRelief);
        const pressureFactor = clamp(1 - heavyResist * 0.62, 0.28, 1.0);

        const dissolveFrac = clamp(
          wApplied * localSol * (0.42 + 0.58 * waterLoad) * agBoost * pressureFactor,
          0,
          0.94
        );
        const lifted = dDep * dissolveFrac;
        dryDeposit[p] = Math.max(0, dDep - lifted);
        impastoHeight[p] *= 1 - dissolveFrac * (0.65 + agitation * 0.25);

        const j = p * 3;
        let wr: number;
        let wg: number;
        let wb: number;
        if (wetColorHintRgb && wetColorHintRgb.length === width * height * 3) {
          wr = wetColorHintRgb[j];
          wg = wetColorHintRgb[j + 1];
          wb = wetColorHintRgb[j + 2];
        } else {
          const [ar, ag, ab] = deriveWetActivatedRgb(
            dryPigmentRgb[j],
            dryPigmentRgb[j + 1],
            dryPigmentRgb[j + 2]
          );
          wr = ar;
          wg = ag;
          wb = ab;
        }

        const prevW = wetDeposit[p];
        const nextW = prevW + lifted;
        if (nextW > 1e-5) {
          const t = lifted / nextW;
          if (useSubtractive && prevW > 0.002) {
            const [mr, mg, mb] = mixRgbSubtractiveFast(
              wetPigmentRgb[j],
              wetPigmentRgb[j + 1],
              wetPigmentRgb[j + 2],
              wr,
              wg,
              wb,
              t,
              1.0,
              1.0,
              wetS,
              wetS
            );
            wetPigmentRgb[j] = mr;
            wetPigmentRgb[j + 1] = mg;
            wetPigmentRgb[j + 2] = mb;
          } else {
            wetPigmentRgb[j] = clamp(Math.round(wetPigmentRgb[j] * (1 - t) + wr * t), 0, 255);
            wetPigmentRgb[j + 1] = clamp(Math.round(wetPigmentRgb[j + 1] * (1 - t) + wg * t), 0, 255);
            wetPigmentRgb[j + 2] = clamp(Math.round(wetPigmentRgb[j + 2] * (1 - t) + wb * t), 0, 255);
          }
        }
        wetDeposit[p] = clamp(nextW, 0, 1.35);
      }
    }
  }

  if (!anyWet) return;

  input.onDissolved?.();

  // ── STAGES 2–6: FLOW, DIFFUSE, SETTLE/LIFT, ABSORB & EVAPORATE ───────────
  const useHalfRes = Math.max(bw, bh) > HIGH_RES_WET_PROXY_THRESHOLD;
  const sw = useHalfRes ? Math.ceil(bw / 2) : bw;
  const sh = useHalfRes ? Math.ceil(bh / 2) : bh;
  const sn = sw * sh;

  let curSuspM = new Float32Array(sn);
  let nxtSuspM = new Float32Array(sn);
  const depM = new Float32Array(sn);
  let curWater = new Float32Array(sn);
  let nxtWater = new Float32Array(sn);
  const curSat = new Float32Array(sn);
  const nxtSat = new Float32Array(sn);
  const boundaryProx = new Float32Array(sn);
  const simPaper = useHalfRes ? new Float32Array(sn) : null;
  const simResist = resistMap ? new Float32Array(sn) : null;

  const fullIters = Math.round(3 + waterLoad * 7);
  const iters = useHalfRes ? Math.max(2, Math.round(fullIters * 0.65)) : fullIters;
  const flowBaseRate = 0.2 + waterLoad * cfg.flowRate;
  const valleyGain = 3.2 + waterLoad * 1.5;
  const capillaryBleed = 0.14 * waterLoad;
  const evapPullGain = dryingSpeed > 0 ? cfg.edgeEvapPullGain * Math.min(1.5, dryingSpeed) * 0.85 : 0;
  const rimPinGain = dryingSpeed > 0 ? cfg.rimPinStrength * Math.min(1.2, dryingSpeed) * 0.6 : 0;
  const settleBase = cfg.baseSettleRate * 0.45 * (1.2 - agitation * 0.55);
  const absorbStep = cfg.absorbRate * absorbency * 1.1;
  const creepStep = cfg.capillaryCreepRate * absorbency;
  const evapStep = cfg.baseEvapRate * dryingSpeed * 1.05;

  if (useSubtractive) {
    // 8-band Kubelka–Munk K/S transport for both mobile `susp` and valley-settled `dep`
    let curSuspK = new Float32Array(sn * FAST_BANDS);
    let nxtSuspK = new Float32Array(sn * FAST_BANDS);
    const depK = new Float32Array(sn * FAST_BANDS);
    const scratchK = new Float32Array(FAST_BANDS);

    if (useHalfRes && simPaper) {
      for (let sy = 0; sy < sh; sy++) {
        const ly0 = sy * 2;
        const ly1 = Math.min(bh - 1, ly0 + 1);
        const sRow = sy * sw;
        for (let sx = 0; sx < sw; sx++) {
          const lx0 = sx * 2;
          const lx1 = Math.min(bw - 1, lx0 + 1);
          const sp = sRow + sx;
          let sumM = 0, sumW = 0, sumP = 0, sumRes = 0, cnt = 0;
          const kOff = sp * FAST_BANDS;
          for (let ly = ly0; ly <= ly1; ly++) {
            const gRow = (y0 + ly) * width;
            for (let lx = lx0; lx <= lx1; lx++) {
              const gp = gRow + x0 + lx;
              const m = wetDeposit[gp];
              sumM += m;
              sumW += waterMap[gp];
              sumP += paperHeight[gp];
              if (resistMap) sumRes += resistMap[gp];
              cnt++;
              if (m > 1e-4) {
                const gj = gp * 3;
                rgbBytesToK8(wetPigmentRgb[gj], wetPigmentRgb[gj + 1], wetPigmentRgb[gj + 2], wetS, scratchK, 0);
                for (let b = 0; b < FAST_BANDS; b++) curSuspK[kOff + b] += scratchK[b] * m;
              }
            }
          }
          const invCnt = 1 / cnt;
          curSuspM[sp] = sumM * invCnt;
          curWater[sp] = sumW * invCnt;
          simPaper[sp] = sumP * invCnt;
          if (simResist) simResist[sp] = sumRes * invCnt;
          for (let b = 0; b < FAST_BANDS; b++) curSuspK[kOff + b] *= invCnt;
        }
      }
    } else {
      for (let ly = 0; ly < bh; ly++) {
        const gRow = (y0 + ly) * width;
        const lRow = ly * bw;
        for (let lx = 0; lx < bw; lx++) {
          const gp = gRow + x0 + lx;
          const lp = lRow + lx;
          const m = wetDeposit[gp];
          curSuspM[lp] = m;
          curWater[lp] = waterMap[gp];
          if (simResist && resistMap) simResist[lp] = resistMap[gp];
          if (m > 1e-4) {
            const gj = gp * 3;
            rgbBytesToK8(wetPigmentRgb[gj], wetPigmentRgb[gj + 1], wetPigmentRgb[gj + 2], wetS, scratchK, 0);
            const kOff = lp * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) curSuspK[kOff + b] = scratchK[b] * m;
          }
        }
      }
    }

    for (let iter = 0; iter < iters; iter++) {
      nxtSuspM.fill(0);
      nxtWater.fill(0);
      nxtSuspK.fill(0);

      // Compute local drying boundary perimeter for coffee-ring outward evaporation pull
      for (let ly = 0; ly < sh; ly++) {
        const row = ly * sw;
        for (let lx = 0; lx < sw; lx++) {
          const lp = row + lx;
          const w = curWater[lp];
          if (w <= 0.015) {
            boundaryProx[lp] = 0;
            continue;
          }
          const wL = lx > 0 ? curWater[lp - 1] : 0;
          const wR = lx + 1 < sw ? curWater[lp + 1] : 0;
          const wU = ly > 0 ? curWater[lp - sw] : 0;
          const wD = ly + 1 < sh ? curWater[lp + sw] : 0;
          boundaryProx[lp] = clamp((w - Math.min(wL, wR, wU, wD)) * 1.7, 0, 1);
        }
      }

      // Stage 2 & 3: Shallow-water hydraulic flow + tilt + coffee-ring pull + K-M diffusion
      for (let ly = 0; ly < sh; ly++) {
        const lRow = ly * sw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < sw; lx++) {
          const lp = lRow + lx;
          const m = curSuspM[lp];
          const w = curWater[lp];
          const kOff = lp * FAST_BANDS;

          if (w <= 0.012 || (simResist && simResist[lp] > 0.9)) {
            nxtSuspM[lp] += m;
            nxtWater[lp] += w;
            if (m > 1e-6) {
              for (let b = 0; b < FAST_BANDS; b++) nxtSuspK[kOff + b] += curSuspK[kOff + b];
            }
            continue;
          }

          const ph = simPaper ? simPaper[lp] : paperHeight[gRow + x0 + lx];
          let wL = 0, wR = 0, wU = 0, wD = 0;

          if (lx > 0 && (!simResist || simResist[lp - 1] < 0.9)) {
            const nbW = curWater[lp - 1];
            const nbSat = curSat[lp - 1];
            const damp = nbW > 0.012 || nbSat > 0.02 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - 1] : paperHeight[gRow + x0 + lx - 1];
              const dh = ph - nbPh;
              const baseH = dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55);
              const bloom = nbSat > 0.08 && w > nbW + 0.14 ? (w - nbW) * cfg.bloomPushGain * 0.45 : 0;
              wL = damp * (baseH + boundaryProx[lp - 1] * evapPullGain + bloom);
            }
          }
          if (lx + 1 < sw && (!simResist || simResist[lp + 1] < 0.9)) {
            const nbW = curWater[lp + 1];
            const nbSat = curSat[lp + 1];
            const damp = nbW > 0.012 || nbSat > 0.02 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + 1] : paperHeight[gRow + x0 + lx + 1];
              const dh = ph - nbPh;
              const baseH = dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55);
              const bloom = nbSat > 0.08 && w > nbW + 0.14 ? (w - nbW) * cfg.bloomPushGain * 0.45 : 0;
              wR = damp * (baseH + boundaryProx[lp + 1] * evapPullGain + bloom);
            }
          }
          if (ly > 0 && (!simResist || simResist[lp - sw] < 0.9)) {
            const nbW = curWater[lp - sw];
            const nbSat = curSat[lp - sw];
            const damp = nbW > 0.012 || nbSat > 0.02 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - sw] : paperHeight[gRow - width + x0 + lx];
              const dh = ph - nbPh;
              const baseH = dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55);
              const bloom = nbSat > 0.08 && w > nbW + 0.14 ? (w - nbW) * cfg.bloomPushGain * 0.45 : 0;
              wU = damp * Math.max(0.01, baseH - gravity + boundaryProx[lp - sw] * evapPullGain * (1 - Math.min(0.8, gravity)) + bloom);
            }
          }
          if (ly + 1 < sh && (!simResist || simResist[lp + sw] < 0.9)) {
            const nbW = curWater[lp + sw];
            const nbSat = curSat[lp + sw];
            const damp = nbW > 0.012 || nbSat > 0.02 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + sw] : paperHeight[gRow + width + x0 + lx];
              const dh = ph - nbPh;
              const baseH = dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55);
              const bloom = nbSat > 0.08 && w > nbW + 0.14 ? (w - nbW) * cfg.bloomPushGain * 0.45 : 0;
              wD = damp * (baseH + gravity * 1.45 + boundaryProx[lp + sw] * evapPullGain + bloom);
            }
          }

          const sumW = wL + wR + wU + wD;
          if (sumW <= 1e-6) {
            nxtSuspM[lp] += m;
            nxtWater[lp] += w;
            if (m > 1e-6) {
              for (let b = 0; b < FAST_BANDS; b++) nxtSuspK[kOff + b] += curSuspK[kOff + b];
            }
            continue;
          }

          const valleyRetention = 0.58 + 0.42 * ph;
          const rimPin = 1 - boundaryProx[lp] * rimPinGain;
          const outFrac = clamp(flowBaseRate * w * valleyRetention * rimPin, 0, cfg.maxPigmentOutflowFrac);
          const keepFrac = 1 - outFrac;
          const hasMass = m > 1e-6;

          nxtSuspM[lp] += m * keepFrac;
          if (hasMass) {
            for (let b = 0; b < FAST_BANDS; b++) nxtSuspK[kOff + b] += curSuspK[kOff + b] * keepFrac;
          }

          const waterOutFrac = clamp(outFrac * 0.38, 0, cfg.maxWaterOutflowFrac);
          nxtWater[lp] += w * (1 - waterOutFrac);

          const invSum = 1 / sumW;
          const waterOutScale = w * waterOutFrac * invSum;
          const massOutScale = outFrac * invSum;

          if (wL > 0) {
            const nb = lp - 1;
            const f = wL * massOutScale;
            nxtSuspM[nb] += m * f;
            nxtWater[nb] += wL * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtSuspK[nbOff + b] += curSuspK[kOff + b] * f;
            }
          }
          if (wR > 0) {
            const nb = lp + 1;
            const f = wR * massOutScale;
            nxtSuspM[nb] += m * f;
            nxtWater[nb] += wR * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtSuspK[nbOff + b] += curSuspK[kOff + b] * f;
            }
          }
          if (wU > 0) {
            const nb = lp - sw;
            const f = wU * massOutScale;
            nxtSuspM[nb] += m * f;
            nxtWater[nb] += wU * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtSuspK[nbOff + b] += curSuspK[kOff + b] * f;
            }
          }
          if (wD > 0) {
            const nb = lp + sw;
            const f = wD * massOutScale;
            nxtSuspM[nb] += m * f;
            nxtWater[nb] += wD * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtSuspK[nbOff + b] += curSuspK[kOff + b] * f;
            }
          }
        }
      }

      // Ping-pong swap after Stage 2 (Flow)
      const tmpM = curSuspM; curSuspM = nxtSuspM; nxtSuspM = tmpM;
      const tmpW = curWater; curWater = nxtWater; nxtWater = tmpW;
      const tmpK = curSuspK; curSuspK = nxtSuspK; nxtSuspK = tmpK;

      // Stage 3: Symmetric conservative wet-neighbor diffusion in 8-band K-M space
      nxtSuspM.set(curSuspM);
      nxtSuspK.set(curSuspK);
      const diffRate = cfg.diffusionRate * 0.72;
      for (let ly = 0; ly < sh; ly++) {
        const row = ly * sw;
        for (let lx = 0; lx < sw; lx++) {
          const lp = row + lx;
          const wP = curWater[lp];
          if (wP <= 0.015 || (simResist && simResist[lp] > 0.9)) continue;
          const mP = curSuspM[lp];
          const kP = lp * FAST_BANDS;

          if (lx + 1 < sw && (!simResist || simResist[lp + 1] <= 0.9)) {
            const q = lp + 1;
            const wQ = curWater[q];
            if (wQ > 0.015) {
              const mQ = curSuspM[q];
              if (mP > 1e-6 || mQ > 1e-6) {
                const link = diffRate * Math.min(1, Math.min(wP, wQ) * 2.0);
                const dm = (mQ - mP) * link;
                nxtSuspM[lp] += dm;
                nxtSuspM[q] -= dm;
                const kQ = q * FAST_BANDS;
                for (let b = 0; b < FAST_BANDS; b++) {
                  const dk = (curSuspK[kQ + b] - curSuspK[kP + b]) * link;
                  nxtSuspK[kP + b] += dk;
                  nxtSuspK[kQ + b] -= dk;
                }
              }
            }
          }
          if (ly + 1 < sh && (!simResist || simResist[lp + sw] <= 0.9)) {
            const q = lp + sw;
            const wQ = curWater[q];
            if (wQ > 0.015) {
              const mQ = curSuspM[q];
              if (mP > 1e-6 || mQ > 1e-6) {
                const link = diffRate * Math.min(1, Math.min(wP, wQ) * 2.0);
                const dm = (mQ - mP) * link;
                nxtSuspM[lp] += dm;
                nxtSuspM[q] -= dm;
                const kQ = q * FAST_BANDS;
                for (let b = 0; b < FAST_BANDS; b++) {
                  const dk = (curSuspK[kQ + b] - curSuspK[kP + b]) * link;
                  nxtSuspK[kP + b] += dk;
                  nxtSuspK[kQ + b] -= dk;
                }
              }
            }
          }
        }
      }
      const dTmpM = curSuspM; curSuspM = nxtSuspM; nxtSuspM = dTmpM;
      const dTmpK = curSuspK; curSuspK = nxtSuspK; nxtSuspK = dTmpK;

      // Stage 4, 5, 6: Settle into valleys (`dep`), Absorb (`water -> sat`), Evaporate edges
      for (let ly = 0; ly < sh; ly++) {
        const lRow = ly * sw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < sw; lx++) {
          const lp = lRow + lx;
          const ph = simPaper ? simPaper[lp] : paperHeight[gRow + x0 + lx];
          const w = curWater[lp];
          const sm = curSuspM[lp];

          // Settle preferentially in low paper valleys
          if (sm > 1e-6) {
            const valleySettle = clamp(settleBase * (1 + (1 - ph) * 1.45), 0, 0.35);
            const settled = sm * valleySettle;
            const keep = 1 - valleySettle;
            depM[lp] += settled;
            curSuspM[lp] = sm * keep;
            const kOff = lp * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) {
              const dk = curSuspK[kOff + b] * valleySettle;
              depK[kOff + b] += dk;
              curSuspK[kOff + b] *= keep;
            }
          }

          // Absorb surface water into paper saturation
          if (w > 0.01) {
            const cap = Math.max(0, cfg.maxSaturation - curSat[lp]);
            const abs = Math.min(w * 0.35, cap, absorbStep);
            curWater[lp] = w - abs;
            curSat[lp] += abs;
          }

          // Edge-accelerated evaporation
          if (evapStep > 0 && curWater[lp] > 0) {
            const evap = evapStep * (1 + boundaryProx[lp] * cfg.edgeEvapMultiplier);
            curWater[lp] = Math.max(0, curWater[lp] - evap);
          }
          nxtSat[lp] = curSat[lp];
        }
      }

      // Conservative capillary damp creep in paper fibers
      if (creepStep > 0.002) {
        for (let ly = 0; ly < sh; ly++) {
          const row = ly * sw;
          for (let lx = 0; lx < sw; lx++) {
            const lp = row + lx;
            const sP = curSat[lp];
            if (lx + 1 < sw) {
              const sQ = curSat[lp + 1];
              if (sP > 0.02 || sQ > 0.02) {
                const d = (sP - sQ) * creepStep;
                nxtSat[lp] -= d;
                nxtSat[lp + 1] += d;
              }
            }
            if (ly + 1 < sh) {
              const sQ = curSat[lp + sw];
              if (sP > 0.02 || sQ > 0.02) {
                const d = (sP - sQ) * creepStep;
                nxtSat[lp] -= d;
                nxtSat[lp + sw] += d;
              }
            }
          }
        }
        for (let p = 0; p < sn; p++) curSat[p] = Math.max(0, nxtSat[p]);
      }
    }

    // Recombine settled `dep` + mobile `susp` into final wet deposit & 8-band K-M RGB
    for (let sp = 0; sp < sn; sp++) {
      const dm = depM[sp];
      if (dm > 1e-6) {
        curSuspM[sp] += dm;
        const kOff = sp * FAST_BANDS;
        for (let b = 0; b < FAST_BANDS; b++) curSuspK[kOff + b] += depK[kOff + b];
      }
    }

    if (useHalfRes) {
      const halfRgb = new Uint8ClampedArray(sn * 3);
      for (let sp = 0; sp < sn; sp++) {
        const rawM = curSuspM[sp];
        if (rawM > 1e-4) {
          const [rr, gg, bb] = ks8ToSrgbBytes(curSuspK, sp * FAST_BANDS, wetS * rawM);
          const sj = sp * 3;
          halfRgb[sj] = rr;
          halfRgb[sj + 1] = gg;
          halfRgb[sj + 2] = bb;
        }
      }
      const maxSx = sw - 1;
      const maxSy = sh - 1;
      for (let ly = 0; ly < bh; ly++) {
        const fy = (ly + 0.5) * 0.5 - 0.5;
        const sy0 = fy < 0 ? 0 : fy > maxSy ? maxSy : Math.floor(fy);
        const sy1 = sy0 < maxSy ? sy0 + 1 : maxSy;
        const ty = fy < 0 ? 0 : fy > maxSy ? 0 : fy - sy0;
        const r0 = sy0 * sw;
        const r1 = sy1 * sw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < bw; lx++) {
          const fx = (lx + 0.5) * 0.5 - 0.5;
          const sx0 = fx < 0 ? 0 : fx > maxSx ? maxSx : Math.floor(fx);
          const sx1 = sx0 < maxSx ? sx0 + 1 : maxSx;
          const tx = fx < 0 ? 0 : fx > maxSx ? 0 : fx - sx0;
          const i00 = r0 + sx0, i10 = r0 + sx1, i01 = r1 + sx0, i11 = r1 + sx1;
          const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;

          const m = curSuspM[i00] * w00 + curSuspM[i10] * w10 + curSuspM[i01] * w01 + curSuspM[i11] * w11;
          const wv = curWater[i00] * w00 + curWater[i10] * w10 + curWater[i01] * w01 + curWater[i11] * w11;
          const sv = curSat[i00] * w00 + curSat[i10] * w10 + curSat[i01] * w01 + curSat[i11] * w11;
          const gp = gRow + x0 + lx;
          wetDeposit[gp] = clamp(m, 0, 1.35);
          waterMap[gp] = clamp(Math.max(wv, sv * 0.75), 0, 1);
          if (m > 1e-4) {
            const mw00 = curSuspM[i00] * w00, mw10 = curSuspM[i10] * w10, mw01 = curSuspM[i01] * w01, mw11 = curSuspM[i11] * w11;
            const invMw = 1 / Math.max(1e-6, mw00 + mw10 + mw01 + mw11);
            const j00 = i00 * 3, j10 = i10 * 3, j01 = i01 * 3, j11 = i11 * 3;
            const gj = gp * 3;
            wetPigmentRgb[gj] = clamp(Math.round((halfRgb[j00] * mw00 + halfRgb[j10] * mw10 + halfRgb[j01] * mw01 + halfRgb[j11] * mw11) * invMw), 0, 255);
            wetPigmentRgb[gj + 1] = clamp(Math.round((halfRgb[j00 + 1] * mw00 + halfRgb[j10 + 1] * mw10 + halfRgb[j01 + 1] * mw01 + halfRgb[j11 + 1] * mw11) * invMw), 0, 255);
            wetPigmentRgb[gj + 2] = clamp(Math.round((halfRgb[j00 + 2] * mw00 + halfRgb[j10 + 2] * mw10 + halfRgb[j01 + 2] * mw01 + halfRgb[j11 + 2] * mw11) * invMw), 0, 255);
          }
        }
      }
    } else {
      for (let ly = 0; ly < bh; ly++) {
        const lRow = ly * bw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < bw; lx++) {
          const lp = lRow + lx;
          const gp = gRow + x0 + lx;
          const rawM = curSuspM[lp];
          wetDeposit[gp] = clamp(rawM, 0, 1.35);
          waterMap[gp] = clamp(Math.max(curWater[lp], curSat[lp] * 0.75), 0, 1);
          if (rawM > 1e-4) {
            const gj = gp * 3;
            const [rr, gg, bb] = ks8ToSrgbBytes(curSuspK, lp * FAST_BANDS, wetS * rawM);
            wetPigmentRgb[gj] = rr;
            wetPigmentRgb[gj + 1] = gg;
            wetPigmentRgb[gj + 2] = bb;
          }
        }
      }
    }
  } else {
    // Non-subtractive fallback (when user disables K-M mixing explicitly)
    let curR = new Float32Array(sn);
    let curG = new Float32Array(sn);
    let curB = new Float32Array(sn);
    let nxtR = new Float32Array(sn);
    let nxtG = new Float32Array(sn);
    let nxtB = new Float32Array(sn);

    for (let ly = 0; ly < bh; ly++) {
      const gRow = (y0 + ly) * width;
      const lRow = ly * bw;
      for (let lx = 0; lx < bw; lx++) {
        const gp = gRow + x0 + lx;
        const lp = useHalfRes ? Math.floor(ly / 2) * sw + Math.floor(lx / 2) : lRow + lx;
        const scale = useHalfRes ? 0.25 : 1;
        const m = wetDeposit[gp] * scale;
        curSuspM[lp] += m;
        curWater[lp] += waterMap[gp] * scale;
        if (simPaper) simPaper[lp] += paperHeight[gp] * scale;
        const gj = gp * 3;
        curR[lp] += wetPigmentRgb[gj] * m;
        curG[lp] += wetPigmentRgb[gj + 1] * m;
        curB[lp] += wetPigmentRgb[gj + 2] * m;
      }
    }

    for (let iter = 0; iter < iters; iter++) {
      nxtSuspM.fill(0); nxtWater.fill(0); nxtR.fill(0); nxtG.fill(0); nxtB.fill(0);
      for (let ly = 0; ly < sh; ly++) {
        const lRow = ly * sw;
        const gRow = (y0 + ly) * width;
        for (let lx = 0; lx < sw; lx++) {
          const lp = lRow + lx;
          const m = curSuspM[lp];
          const w = curWater[lp];
          if (w <= 0.012) {
            nxtSuspM[lp] += m; nxtWater[lp] += w;
            nxtR[lp] += curR[lp]; nxtG[lp] += curG[lp]; nxtB[lp] += curB[lp];
            continue;
          }
          const ph = simPaper ? simPaper[lp] : paperHeight[gRow + x0 + lx];
          let wL = 0, wR = 0, wU = 0, wD = 0;
          if (lx > 0) wL = (curWater[lp - 1] > 0.012 ? 1 : capillaryBleed) * Math.max(0.03, 0.22 + (ph - (simPaper ? simPaper[lp - 1] : paperHeight[gRow + x0 + lx - 1])) * valleyGain);
          if (lx + 1 < sw) wR = (curWater[lp + 1] > 0.012 ? 1 : capillaryBleed) * Math.max(0.03, 0.22 + (ph - (simPaper ? simPaper[lp + 1] : paperHeight[gRow + x0 + lx + 1])) * valleyGain);
          if (ly > 0) wU = (curWater[lp - sw] > 0.012 ? 1 : capillaryBleed) * Math.max(0.02, 0.22 + (ph - (simPaper ? simPaper[lp - sw] : paperHeight[gRow - width + x0 + lx])) * valleyGain - gravity);
          if (ly + 1 < sh) wD = (curWater[lp + sw] > 0.012 ? 1 : capillaryBleed) * Math.max(0.03, 0.22 + (ph - (simPaper ? simPaper[lp + sw] : paperHeight[gRow + width + x0 + lx])) * valleyGain + gravity);
          const sumW = wL + wR + wU + wD;
          if (sumW <= 1e-6) {
            nxtSuspM[lp] += m; nxtWater[lp] += w;
            nxtR[lp] += curR[lp]; nxtG[lp] += curG[lp]; nxtB[lp] += curB[lp];
            continue;
          }
          const outFrac = clamp(flowBaseRate * w * (0.58 + 0.42 * ph), 0, cfg.maxPigmentOutflowFrac);
          const keep = 1 - outFrac;
          nxtSuspM[lp] += m * keep; nxtWater[lp] += w * (1 - outFrac * 0.35);
          nxtR[lp] += curR[lp] * keep; nxtG[lp] += curG[lp] * keep; nxtB[lp] += curB[lp] * keep;
          const invSum = 1 / sumW;
          const mScale = outFrac * invSum;
          const wScale = w * outFrac * 0.35 * invSum;
          const push = (nb: number, wt: number) => {
            const f = wt * mScale;
            nxtSuspM[nb] += m * f; nxtWater[nb] += wt * wScale;
            nxtR[nb] += curR[lp] * f; nxtG[nb] += curG[lp] * f; nxtB[nb] += curB[lp] * f;
          };
          if (wL > 0) push(lp - 1, wL);
          if (wR > 0) push(lp + 1, wR);
          if (wU > 0) push(lp - sw, wU);
          if (wD > 0) push(lp + sw, wD);
        }
      }
      const tm = curSuspM; curSuspM = nxtSuspM; nxtSuspM = tm;
      const tw = curWater; curWater = nxtWater; nxtWater = tw;
      const tr = curR; curR = nxtR; nxtR = tr;
      const tg = curG; curG = nxtG; nxtG = tg;
      const tb = curB; curB = nxtB; nxtB = tb;
    }

    for (let ly = 0; ly < bh; ly++) {
      const gRow = (y0 + ly) * width;
      for (let lx = 0; lx < bw; lx++) {
        const gp = gRow + x0 + lx;
        const lp = useHalfRes ? Math.min(sh - 1, Math.floor(ly / 2)) * sw + Math.min(sw - 1, Math.floor(lx / 2)) : ly * bw + lx;
        const m = clamp(curSuspM[lp], 0, 1.35);
        wetDeposit[gp] = m;
        waterMap[gp] = clamp(curWater[lp], 0, 1);
        if (m > 1e-4) {
          const gj = gp * 3;
          wetPigmentRgb[gj] = clamp(Math.round(curR[lp] / curSuspM[lp]), 0, 255);
          wetPigmentRgb[gj + 1] = clamp(Math.round(curG[lp] / curSuspM[lp]), 0, 255);
          wetPigmentRgb[gj + 2] = clamp(Math.round(curB[lp] / curSuspM[lp]), 0, 255);
        }
      }
    }
  }

  // Full-res drying backrun / coffee-ring rim calculation driven by dryingSpeed & moisture boundaries
  const ringGain = 0.65 + dryingSpeed * 0.45;
  for (let ly = 0; ly < bh; ly++) {
    const gy = y0 + ly;
    const gRow = gy * width;
    for (let lx = 0; lx < bw; lx++) {
      const gx = x0 + lx;
      const gp = gRow + gx;
      const w = waterMap[gp];
      const m = wetDeposit[gp];
      if (w <= 0.02 || m <= 0.015) {
        wetEdgeRing[gp] *= 0.85;
        continue;
      }

      const wL = gx > 0 ? waterMap[gp - 1] : w;
      const wR = gx + 1 < width ? waterMap[gp + 1] : w;
      const wU = gy > 0 ? waterMap[gp - width] : w;
      const wD = gy + 1 < height ? waterMap[gp + width] : w;

      const minNbW = Math.min(wL, wR, wU, wD);
      const meanNbW = (wL + wR + wU + wD) * 0.25;
      const boundaryDrop = Math.max(0, w - minNbW) * 1.45 + Math.max(0, w - meanNbW) * 0.8;

      const mL = gx > 0 ? wetDeposit[gp - 1] : m;
      const mR = gx + 1 < width ? wetDeposit[gp + 1] : m;
      const mU = gy > 0 ? wetDeposit[gp - width] : m;
      const mD = gy + 1 < height ? wetDeposit[gp + width] : m;
      const poolGrad =
        (Math.abs(m - mL) + Math.abs(m - mR) + Math.abs(m - mU) + Math.abs(m - mD)) * 0.35;

      const edgeVal = clamp(
        (boundaryDrop * 1.15 + poolGrad * 0.55) *
          (0.45 + 0.75 * waterLoad) *
          ringGain *
          clamp(m * 1.5, 0, 1),
        0,
        1
      );
      wetEdgeRing[gp] = Math.max(wetEdgeRing[gp] * 0.65, edgeVal);
    }
  }
}
