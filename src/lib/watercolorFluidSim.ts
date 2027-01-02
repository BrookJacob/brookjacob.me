/**
 * Watercolor Studio — Automatic Shallow-Water Capillary Flow, Paper Saturation,
 * Coffee-Ring Evaporation & Granulation Settle/Lift Sim
 *
 * Pure TypeScript module (zero DOM dependencies) implementing Curtis et al. +
 * Section 15 watercolor pigment transport in 8-band Kubelka–Munk space:
 *   1. Shallow-water hydraulic head flow guided by 300gsm paper heightmap,
 *      water depth, board-tilt gravity, and damp-wash outward bloom surges.
 *   2. Outward evaporation flux (coffee-ring effect): water evaporates fastest at
 *      puddle boundaries (`dryingSpeed`), pulling suspended pigment outward from wash
 *      centers to create luminous translucent interiors and authentic darkened rims.
 *   3. Separate suspended (`susp`) vs. settled (`dep`) pigment layers: heavy mineral
 *      granulating pigments settle into deep paper valleys while staining pigments
 *      resist re-lifting under subsequent glazes.
 *   4. Paper fiber absorption (`water -> sat`) scaled by `paperAbsorbency` (cotton vs.
 *      cellulose / hot-press) plus conservative capillary dampness creep.
 *   5. 8-band K–M subtractive pigment transport so colliding wet yellow & blue washes
 *      bleed into luminous green instead of muddy RGB averages.
 */
import { DEFAULT_LIVE_PHYSICS_CONFIG } from './liveWatercolorConfig';
import {
  FAST_BANDS,
  ks8ToSrgbBytes,
  rgbBytesToK8AndRoundTrip,
} from './pastelMixing';
import type { PaperWetnessState } from './watercolorTypesAndComposite';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export interface WatercolorFluidPassInput {
  width: number;
  height: number;
  paperHeight: Float32Array;
  maskingMap: Float32Array;
  /** In-place wet wash pigment RGB buffer (length = w * h * 3). */
  wetRgb: Uint8ClampedArray;
  /** In-place wet pigment mass / optical density (length = w * h). */
  wetMass: Float32Array;
  /** In-place wet moisture field in [0, 1] (length = w * h). */
  wetWater: Float32Array;
  /** Per-pixel granulation factor [0..1] for the active pass. */
  wetGranulation: Float32Array;
  /** Per-pixel staining factor [0..1] for the active pass (reduces mobility & lifting). */
  wetStain: Float32Array;
  /** Output coffee-ring / backrun rim intensity [0..1] accumulated for this pass. */
  outEdgeRing: Float32Array;
  /** Water load [0.1..1.0]. */
  waterLoad: number;
  /** Easel tilt in degrees [0..35]. */
  boardTiltDeg: number;
  /** Coffee-ring outward evaporation pull [0..1]. */
  coffeeRingStrength: number;
  /** Granulation valley-settling gain [0.2..1.8]. */
  granulationBoost: number;
  /** Number of fluid advection iterations (2..10). */
  iterations: number;
  /** Paper fiber absorbency [0.1..1.0] (100% cotton cold-press ~0.62, hot-press ~0.4, cellulose ~0.82). */
  paperAbsorbency?: number;
  /** Drying / evaporation speed multiplier [0..2.5] (default 1.0). */
  dryingSpeed?: number;
  /** Brush mechanical agitation [0..1] governing re-lifting of settled pigment (default 0.35). */
  brushAgitation?: number;
  /** Paper wetness regime ('damp' activates paper saturation bloom surges). */
  paperWetness?: PaperWetnessState;
}

const HALF_RES_THRESHOLD = 1350;

/**
 * Runs iterative shallow-water capillary advection, outward coffee-ring pigment
 * migration, board-tilt gravity drift, mineral granulation settling (`susp -> dep`),
 * paper saturation absorption (`water -> sat`), and edge-accelerated evaporation
 * in-place on a single wet watercolor wash pass.
 */
export function simulateWatercolorFluidPass(input: WatercolorFluidPassInput): void {
  const {
    width,
    height,
    paperHeight,
    maskingMap,
    wetRgb,
    wetMass,
    wetWater,
    wetGranulation,
    wetStain,
    outEdgeRing,
  } = input;

  const n = width * height;
  if (n <= 0) return;

  const cfg = DEFAULT_LIVE_PHYSICS_CONFIG;
  const waterLoad = clamp(input.waterLoad, 0.08, 1.0);
  const coffeeRing = clamp(input.coffeeRingStrength, 0, 1.0);
  const granBoost = clamp(input.granulationBoost, 0.2, 1.8);
  const absorbency = clamp(input.paperAbsorbency ?? 0.6, 0.1, 1.0);
  const dryingSpeed = clamp(input.dryingSpeed ?? 1.0, 0, 2.5);
  const agitation = clamp(input.brushAgitation ?? 0.35, 0, 1.0);
  const isDampPaper = input.paperWetness === 'damp';
  const gravity = Math.sin((clamp(input.boardTiltDeg, 0, 35) * Math.PI) / 180) * cfg.tiltGravityGain;
  const useHalfRes = Math.max(width, height) > HALF_RES_THRESHOLD;

  const sw = useHalfRes ? Math.ceil(width / 2) : width;
  const sh = useHalfRes ? Math.ceil(height / 2) : height;
  const sn = sw * sh;
  const iters = clamp(Math.round(useHalfRes ? input.iterations * 0.7 : input.iterations), 2, 10);

  let curM = new Float32Array(sn);
  let nxtM = new Float32Array(sn);
  const depM = new Float32Array(sn);
  let curW = new Float32Array(sn);
  let nxtW = new Float32Array(sn);
  const curSat = new Float32Array(sn);
  const nxtSat = new Float32Array(sn);
  let curK = new Float32Array(sn * FAST_BANDS);
  let nxtK = new Float32Array(sn * FAST_BANDS);
  const depK = new Float32Array(sn * FAST_BANDS);
  // Mass-weighted Smits round-trip sRGB residual keeps 8-band K-M advection endpoint-exact (zero green/red/blue hue drift)
  let curErr = new Float32Array(sn * 3);
  let nxtErr = new Float32Array(sn * 3);
  const depErr = new Float32Array(sn * 3);

  const simPaper = useHalfRes ? new Float32Array(sn) : paperHeight;
  const simMask = useHalfRes ? new Float32Array(sn) : maskingMap;
  const simGran = useHalfRes ? new Float32Array(sn) : wetGranulation;
  const simStain = useHalfRes ? new Float32Array(sn) : wetStain;
  const scratchK = new Float32Array(FAST_BANDS);
  const scratchRt = new Uint8ClampedArray(3);
  const wetS = 0.36;

  let anyWet = false;
  if (useHalfRes) {
    for (let sy = 0; sy < sh; sy++) {
      const y0 = sy * 2;
      const y1 = Math.min(height - 1, y0 + 1);
      const sRow = sy * sw;
      for (let sx = 0; sx < sw; sx++) {
        const x0 = sx * 2;
        const x1 = Math.min(width - 1, x0 + 1);
        const sp = sRow + sx;
        const kOff = sp * FAST_BANDS;
        const eOff = sp * 3;
        let sm = 0, swv = 0, sph = 0, smask = 0, sgr = 0, sst = 0, cnt = 0;
        for (let y = y0; y <= y1; y++) {
          const gRow = y * width;
          for (let x = x0; x <= x1; x++) {
            const gp = gRow + x;
            const m = wetMass[gp];
            const wv = wetWater[gp];
            if (wv > 0.02 && m > 0.005) anyWet = true;
            sm += m; swv += wv; sph += paperHeight[gp]; smask += maskingMap[gp];
            sgr += wetGranulation[gp]; sst += wetStain[gp];
            cnt++;
            if (m > 1e-4) {
              const gj = gp * 3;
              const rr = wetRgb[gj], gg = wetRgb[gj + 1], bb = wetRgb[gj + 2];
              rgbBytesToK8AndRoundTrip(rr, gg, bb, wetS, scratchK, 0, scratchRt);
              for (let b = 0; b < FAST_BANDS; b++) curK[kOff + b] += scratchK[b] * m;
              curErr[eOff] += (rr - scratchRt[0]) * m;
              curErr[eOff + 1] += (gg - scratchRt[1]) * m;
              curErr[eOff + 2] += (bb - scratchRt[2]) * m;
            }
          }
        }
        const inv = 1 / cnt;
        curM[sp] = sm * inv;
        curW[sp] = swv * inv;
        if (isDampPaper && curW[sp] > 0.02) curSat[sp] = 0.32;
        simPaper[sp] = sph * inv;
        simMask[sp] = smask * inv;
        simGran[sp] = sgr * inv;
        simStain[sp] = sst * inv;
        for (let b = 0; b < FAST_BANDS; b++) curK[kOff + b] *= inv;
        curErr[eOff] *= inv;
        curErr[eOff + 1] *= inv;
        curErr[eOff + 2] *= inv;
      }
    }
  } else {
    for (let p = 0; p < n; p++) {
      const m = wetMass[p];
      const wv = wetWater[p];
      if (wv > 0.02 && m > 0.005) anyWet = true;
      curM[p] = m;
      curW[p] = wv;
      if (isDampPaper && wv > 0.02) curSat[p] = 0.32;
      if (m > 1e-4) {
        const j = p * 3;
        const rr = wetRgb[j], gg = wetRgb[j + 1], bb = wetRgb[j + 2];
        rgbBytesToK8AndRoundTrip(rr, gg, bb, wetS, scratchK, 0, scratchRt);
        const kOff = p * FAST_BANDS;
        for (let b = 0; b < FAST_BANDS; b++) curK[kOff + b] = scratchK[b] * m;
        curErr[j] = (rr - scratchRt[0]) * m;
        curErr[j + 1] = (gg - scratchRt[1]) * m;
        curErr[j + 2] = (bb - scratchRt[2]) * m;
      }
    }
  }

  if (!anyWet) return;

  const boundaryProx = new Float32Array(sn);
  const flowBase = 0.19 + waterLoad * 0.28;
  const valleyGain = 2.6 + granBoost * 1.5;
  const dryBleed = 0.16 * waterLoad;
  const evapPullScale = coffeeRing * (0.75 + dryingSpeed * 0.6);
  const absorbStep = cfg.absorbRate * absorbency * 1.2;
  const creepStep = cfg.capillaryCreepRate * absorbency;
  const evapStep = cfg.baseEvapRate * dryingSpeed * 1.25;
  const liftScale = cfg.baseLiftRate + agitation * cfg.agitationLiftGain * 0.25;

  for (let iter = 0; iter < iters; iter++) {
    nxtM.fill(0);
    nxtW.fill(0);
    nxtK.fill(0);
    nxtErr.fill(0);

    // Precompute local drying perimeter signal (1 = directly on wet/dry puddle rim)
    for (let y = 0; y < sh; y++) {
      const row = y * sw;
      for (let x = 0; x < sw; x++) {
        const p = row + x;
        const w = curW[p];
        if (w <= 0.02) {
          boundaryProx[p] = 0;
          continue;
        }
        const wL = x > 0 ? curW[p - 1] : 0;
        const wR = x + 1 < sw ? curW[p + 1] : 0;
        const wU = y > 0 ? curW[p - sw] : 0;
        const wD = y + 1 < sh ? curW[p + sw] : 0;
        const minNb = Math.min(wL, wR, wU, wD);
        boundaryProx[p] = clamp((w - minNb) * 1.65, 0, 1);
      }
    }

    // Flow & 8-band K-M advection
    for (let y = 0; y < sh; y++) {
      const row = y * sw;
      for (let x = 0; x < sw; x++) {
        const p = row + x;
        const m = curM[p];
        const w = curW[p];
        const kOff = p * FAST_BANDS;
        const eOff = p * 3;

        if (w <= 0.015 || simMask[p] > 0.88) {
          nxtM[p] += m;
          nxtW[p] += w;
          if (m > 1e-6) {
            for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b];
            nxtErr[eOff] += curErr[eOff];
            nxtErr[eOff + 1] += curErr[eOff + 1];
            nxtErr[eOff + 2] += curErr[eOff + 2];
          }
          continue;
        }

        const ph = simPaper[p];
        const gran = simGran[p];
        const stain = simStain[p];

        const valleyTrap = 1 - clamp((1 - ph) * gran * granBoost * 0.72, 0, 0.78);
        const stainMobility = 1 - stain * 0.25;

        let wL = 0, wR = 0, wU = 0, wD = 0;

        if (x > 0 && simMask[p - 1] < 0.88) {
          const nbW = curW[p - 1];
          const nbSat = curSat[p - 1];
          const damp = nbW > 0.015 || nbSat > 0.03 ? 1.0 : w > 0.2 ? dryBleed : 0;
          if (damp > 0) {
            const dh = ph - simPaper[p - 1];
            const evapPull = boundaryProx[p - 1] * evapPullScale;
            const bloomPush = nbSat > 0.08 && w > nbW + 0.14 ? (w - nbW) * cfg.bloomPushGain * 0.55 : 0;
            wL = damp * (Math.max(0.04, 0.22 + dh * valleyGain) + evapPull + bloomPush);
          }
        }
        if (x + 1 < sw && simMask[p + 1] < 0.88) {
          const nbW = curW[p + 1];
          const nbSat = curSat[p + 1];
          const damp = nbW > 0.015 || nbSat > 0.03 ? 1.0 : w > 0.2 ? dryBleed : 0;
          if (damp > 0) {
            const dh = ph - simPaper[p + 1];
            const evapPull = boundaryProx[p + 1] * evapPullScale;
            const bloomPush = nbSat > 0.08 && w > nbW + 0.14 ? (w - nbW) * cfg.bloomPushGain * 0.55 : 0;
            wR = damp * (Math.max(0.04, 0.22 + dh * valleyGain) + evapPull + bloomPush);
          }
        }
        if (y > 0 && simMask[p - sw] < 0.88) {
          const nbW = curW[p - sw];
          const nbSat = curSat[p - sw];
          const damp = nbW > 0.015 || nbSat > 0.03 ? 1.0 : w > 0.2 ? dryBleed : 0;
          if (damp > 0) {
            const dh = ph - simPaper[p - sw];
            const evapPull = boundaryProx[p - sw] * evapPullScale;
            const bloomPush = nbSat > 0.08 && w > nbW + 0.14 ? (w - nbW) * cfg.bloomPushGain * 0.55 : 0;
            wU = damp * (Math.max(0.02, 0.22 + dh * valleyGain - gravity) + evapPull + bloomPush);
          }
        }
        if (y + 1 < sh && simMask[p + sw] < 0.88) {
          const nbW = curW[p + sw];
          const nbSat = curSat[p + sw];
          const damp = nbW > 0.015 || nbSat > 0.03 ? 1.0 : w > 0.2 ? dryBleed : 0;
          if (damp > 0) {
            const dh = ph - simPaper[p + sw];
            const evapPull = boundaryProx[p + sw] * evapPullScale;
            const bloomPush = nbSat > 0.08 && w > nbW + 0.14 ? (w - nbW) * cfg.bloomPushGain * 0.55 : 0;
            wD = damp * (Math.max(0.04, 0.22 + dh * valleyGain + gravity) + evapPull + bloomPush);
          }
        }

        const sumW = wL + wR + wU + wD;
        if (sumW <= 1e-6) {
          nxtM[p] += m;
          nxtW[p] += w;
          if (m > 1e-6) {
            for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b];
            nxtErr[eOff] += curErr[eOff];
            nxtErr[eOff + 1] += curErr[eOff + 1];
            nxtErr[eOff + 2] += curErr[eOff + 2];
          }
          continue;
        }

        const rimPin = 1 - boundaryProx[p] * coffeeRing * cfg.rimPinStrength;
        const outFrac = clamp(flowBase * w * valleyTrap * stainMobility * rimPin, 0, cfg.maxPigmentOutflowFrac);
        const keep = 1 - outFrac;
        const hasMass = m > 1e-6;

        nxtM[p] += m * keep;
        if (hasMass) {
          for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b] * keep;
          nxtErr[eOff] += curErr[eOff] * keep;
          nxtErr[eOff + 1] += curErr[eOff + 1] * keep;
          nxtErr[eOff + 2] += curErr[eOff + 2] * keep;
        }
        const waterOut = clamp(outFrac * 0.42, 0, cfg.maxWaterOutflowFrac);
        nxtW[p] += w * (1 - waterOut);

        const invSum = 1 / sumW;
        const mScale = outFrac * invSum;
        const wScale = w * waterOut * invSum;

        if (wL > 0) {
          const nb = p - 1;
          const f = wL * mScale;
          nxtM[nb] += m * f;
          nxtW[nb] += wL * wScale;
          if (hasMass) {
            const nbOff = nb * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            const nbE = nb * 3;
            nxtErr[nbE] += curErr[eOff] * f;
            nxtErr[nbE + 1] += curErr[eOff + 1] * f;
            nxtErr[nbE + 2] += curErr[eOff + 2] * f;
          }
        }
        if (wR > 0) {
          const nb = p + 1;
          const f = wR * mScale;
          nxtM[nb] += m * f;
          nxtW[nb] += wR * wScale;
          if (hasMass) {
            const nbOff = nb * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            const nbE = nb * 3;
            nxtErr[nbE] += curErr[eOff] * f;
            nxtErr[nbE + 1] += curErr[eOff + 1] * f;
            nxtErr[nbE + 2] += curErr[eOff + 2] * f;
          }
        }
        if (wU > 0) {
          const nb = p - sw;
          const f = wU * mScale;
          nxtM[nb] += m * f;
          nxtW[nb] += wU * wScale;
          if (hasMass) {
            const nbOff = nb * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            const nbE = nb * 3;
            nxtErr[nbE] += curErr[eOff] * f;
            nxtErr[nbE + 1] += curErr[eOff + 1] * f;
            nxtErr[nbE + 2] += curErr[eOff + 2] * f;
          }
        }
        if (wD > 0) {
          const nb = p + sw;
          const f = wD * mScale;
          nxtM[nb] += m * f;
          nxtW[nb] += wD * wScale;
          if (hasMass) {
            const nbOff = nb * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            const nbE = nb * 3;
            nxtErr[nbE] += curErr[eOff] * f;
            nxtErr[nbE + 1] += curErr[eOff + 1] * f;
            nxtErr[nbE + 2] += curErr[eOff + 2] * f;
          }
        }
      }
    }

    const tm = curM; curM = nxtM; nxtM = tm;
    const tw = curW; curW = nxtW; nxtW = tw;
    const tk = curK; curK = nxtK; nxtK = tk;
    const te = curErr; curErr = nxtErr; nxtErr = te;

    // Settle & Lift (susp <-> dep), Absorb (water -> sat), Edge-Accelerated Evaporation
    for (let p = 0; p < sn; p++) {
      const w = curW[p];
      const ph = simPaper[p];
      const gran = simGran[p];
      const stain = simStain[p];
      const kOff = p * FAST_BANDS;
      const eOff = p * 3;

      // Lift low-staining settled pigment gently when water & agitation are active
      const dm = depM[p];
      if (w > 0.02 && dm > 1e-6) {
        const liftFrac = clamp(liftScale * w * (1 - stain * 0.9), 0, 0.25);
        if (liftFrac > 1e-5) {
          const lifted = dm * liftFrac;
          const keepD = 1 - liftFrac;
          depM[p] = dm * keepD;
          curM[p] += lifted;
          for (let b = 0; b < FAST_BANDS; b++) {
            const dk = depK[kOff + b] * liftFrac;
            depK[kOff + b] *= keepD;
            curK[kOff + b] += dk;
          }
          for (let c = 0; c < 3; c++) {
            const de = depErr[eOff + c] * liftFrac;
            depErr[eOff + c] *= keepD;
            curErr[eOff + c] += de;
          }
        }
      }

      // Settle suspended pigment preferentially into low paper valleys for granulating minerals
      const sm = curM[p];
      if (sm > 1e-6) {
        const settleFrac = clamp(
          cfg.baseSettleRate * (1 + (1 - ph) * gran * granBoost * cfg.granulationValleyGain),
          0,
          0.42
        );
        const settled = sm * settleFrac;
        const keepS = 1 - settleFrac;
        depM[p] += settled;
        curM[p] = sm * keepS;
        for (let b = 0; b < FAST_BANDS; b++) {
          const dk = curK[kOff + b] * settleFrac;
          depK[kOff + b] += dk;
          curK[kOff + b] *= keepS;
        }
        for (let c = 0; c < 3; c++) {
          const de = curErr[eOff + c] * settleFrac;
          depErr[eOff + c] += de;
          curErr[eOff + c] *= keepS;
        }
      }

      // Absorb surface water into paper saturation
      if (w > 0.01 && simMask[p] < 0.88) {
        const cap = Math.max(0, cfg.maxSaturation - curSat[p]);
        const abs = Math.min(w * 0.3, cap, absorbStep);
        curW[p] = w - abs;
        curSat[p] += abs;
      }

      // Edge-accelerated evaporation
      if (evapStep > 0 && curW[p] > 0) {
        const evap = evapStep * (1 + boundaryProx[p] * cfg.edgeEvapMultiplier);
        curW[p] = Math.max(0, curW[p] - evap);
      }
      nxtSat[p] = curSat[p];
    }

    // Conservative capillary damp creep in paper fibers
    if (creepStep > 0.002) {
      for (let y = 0; y < sh; y++) {
        const row = y * sw;
        for (let x = 0; x < sw; x++) {
          const p = row + x;
          const sP = curSat[p];
          if (x + 1 < sw && simMask[p + 1] < 0.88) {
            const sQ = curSat[p + 1];
            if (sP > 0.02 || sQ > 0.02) {
              const d = (sP - sQ) * creepStep;
              nxtSat[p] -= d;
              nxtSat[p + 1] += d;
            }
          }
          if (y + 1 < sh && simMask[p + sw] < 0.88) {
            const sQ = curSat[p + sw];
            if (sP > 0.02 || sQ > 0.02) {
              const d = (sP - sQ) * creepStep;
              nxtSat[p] -= d;
              nxtSat[p + sw] += d;
            }
          }
        }
      }
      for (let p = 0; p < sn; p++) curSat[p] = Math.max(0, nxtSat[p]);
    }
  }

  // Recombine settled `dep` + mobile `susp` before writing back to full-res buffers
  for (let p = 0; p < sn; p++) {
    const dm = depM[p];
    if (dm > 1e-6) {
      curM[p] += dm;
      const kOff = p * FAST_BANDS;
      for (let b = 0; b < FAST_BANDS; b++) curK[kOff + b] += depK[kOff + b];
      const eOff = p * 3;
      curErr[eOff] += depErr[eOff];
      curErr[eOff + 1] += depErr[eOff + 1];
      curErr[eOff + 2] += depErr[eOff + 2];
    }
  }

  if (useHalfRes) {
    const halfRgb = new Uint8ClampedArray(sn * 3);
    for (let sp = 0; sp < sn; sp++) {
      const m = curM[sp];
      if (m > 1e-4) {
        const [rr, gg, bb] = ks8ToSrgbBytes(curK, sp * FAST_BANDS, wetS * m);
        const sj = sp * 3;
        const invM = 1 / m;
        halfRgb[sj] = clamp(Math.round(rr + curErr[sj] * invM), 0, 255);
        halfRgb[sj + 1] = clamp(Math.round(gg + curErr[sj + 1] * invM), 0, 255);
        halfRgb[sj + 2] = clamp(Math.round(bb + curErr[sj + 2] * invM), 0, 255);
      }
    }
    const maxSx = sw - 1;
    const maxSy = sh - 1;
    for (let y = 0; y < height; y++) {
      const fy = (y + 0.5) * 0.5 - 0.5;
      const sy0 = clamp(Math.floor(fy), 0, maxSy);
      const sy1 = Math.min(maxSy, sy0 + 1);
      const ty = clamp(fy - sy0, 0, 1);
      const r0 = sy0 * sw;
      const r1 = sy1 * sw;
      const gRow = y * width;
      for (let x = 0; x < width; x++) {
        const fx = (x + 0.5) * 0.5 - 0.5;
        const sx0 = clamp(Math.floor(fx), 0, maxSx);
        const sx1 = Math.min(maxSx, sx0 + 1);
        const tx = clamp(fx - sx0, 0, 1);
        const i00 = r0 + sx0, i10 = r0 + sx1, i01 = r1 + sx0, i11 = r1 + sx1;
        const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
        const gp = gRow + x;
        const m = curM[i00] * w00 + curM[i10] * w10 + curM[i01] * w01 + curM[i11] * w11;
        const wv = curW[i00] * w00 + curW[i10] * w10 + curW[i01] * w01 + curW[i11] * w11;
        const sv = curSat[i00] * w00 + curSat[i10] * w10 + curSat[i01] * w01 + curSat[i11] * w11;
        wetMass[gp] = clamp(m, 0, 1.8);
        wetWater[gp] = clamp(Math.max(wv, sv * 0.72), 0, 1);
        if (m > 1e-4) {
          const mw00 = curM[i00] * w00, mw10 = curM[i10] * w10, mw01 = curM[i01] * w01, mw11 = curM[i11] * w11;
          const invMw = 1 / Math.max(1e-6, mw00 + mw10 + mw01 + mw11);
          const j00 = i00 * 3, j10 = i10 * 3, j01 = i01 * 3, j11 = i11 * 3;
          const gj = gp * 3;
          wetRgb[gj] = clamp(Math.round((halfRgb[j00] * mw00 + halfRgb[j10] * mw10 + halfRgb[j01] * mw01 + halfRgb[j11] * mw11) * invMw), 0, 255);
          wetRgb[gj + 1] = clamp(Math.round((halfRgb[j00 + 1] * mw00 + halfRgb[j10 + 1] * mw10 + halfRgb[j01 + 1] * mw01 + halfRgb[j11 + 1] * mw11) * invMw), 0, 255);
          wetRgb[gj + 2] = clamp(Math.round((halfRgb[j00 + 2] * mw00 + halfRgb[j10 + 2] * mw10 + halfRgb[j01 + 2] * mw01 + halfRgb[j11 + 2] * mw11) * invMw), 0, 255);
        }
      }
    }
  } else {
    for (let p = 0; p < n; p++) {
      const m = curM[p];
      wetMass[p] = clamp(m, 0, 1.8);
      wetWater[p] = clamp(Math.max(curW[p], curSat[p] * 0.72), 0, 1);
      if (m > 1e-4) {
        const [rr, gg, bb] = ks8ToSrgbBytes(curK, p * FAST_BANDS, wetS * m);
        const j = p * 3;
        const invM = 1 / m;
        wetRgb[j] = clamp(Math.round(rr + curErr[j] * invM), 0, 255);
        wetRgb[j + 1] = clamp(Math.round(gg + curErr[j + 1] * invM), 0, 255);
        wetRgb[j + 2] = clamp(Math.round(bb + curErr[j + 2] * invM), 0, 255);
      }
    }
  }

  // Full-res drying backrun / coffee-ring rim calculation
  const dryRingGain = 0.7 + dryingSpeed * 0.35;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const w = wetWater[p];
      const m = wetMass[p];
      if (w <= 0.02 || m <= 0.015) continue;

      const wL = x > 0 ? wetWater[p - 1] : w;
      const wR = x + 1 < width ? wetWater[p + 1] : w;
      const wU = y > 0 ? wetWater[p - width] : w;
      const wD = y + 1 < height ? wetWater[p + width] : w;
      const minNbW = Math.min(wL, wR, wU, wD);
      const meanNbW = (wL + wR + wU + wD) * 0.25;
      const rim = Math.max(0, w - minNbW) * 1.45 + Math.max(0, w - meanNbW) * 0.85;

      const edgeVal = clamp(
        rim * (0.45 + coffeeRing * 0.95) * (0.5 + waterLoad * 0.6) * dryRingGain * clamp(m * 1.5, 0, 1),
        0,
        1
      );
      if (edgeVal > outEdgeRing[p]) outEdgeRing[p] = edgeVal;
    }
  }
}
