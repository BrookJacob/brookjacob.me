/**
 * Pastel & Chalk Studio — Physical Wet-Brush Dissolution & Capillary Advection
 *
 * Extracted from `pastelChalk.ts` so `pastelTouchUp.ts` can run interactive
 * Wet Brush physics on the main thread without pulling the worker-only stroke
 * synthesis DSP engine into the main bundle.
 */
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
 * Physical wet-brush dissolution, valley-seeking capillary flow, and drying backrun edge darkening.
 * Operates in-place over `bounds` (or the entire canvas) so both global washes and interactive
 * manual Wet Brush strokes share identical pigment physics.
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
  } = input;

  if (width <= 0 || height <= 0) return;

  const waterLoad = clamp(input.waterLoad, 0.05, 1.0);
  const solubility = getMediumSolubility(medium);
  const useSubtractive = input.subtractiveMixing !== false;
  const wetS = computePastelScatteringScale(0.74, medium, true);

  const x0 = clamp(Math.floor(bounds?.x0 ?? 0), 0, width - 1);
  const y0 = clamp(Math.floor(bounds?.y0 ?? 0), 0, height - 1);
  const x1 = clamp(Math.ceil(bounds?.x1 ?? width - 1), x0, width - 1);
  const y1 = clamp(Math.ceil(bounds?.y1 ?? height - 1), y0, height - 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const bn = bw * bh;
  const useLocalImpulse = Boolean(impulseLocal && impulseLocal.length === bn);

  // Step 1: Dissolve dry pigment into the wet wash buffer where water is present
  let anyWet = false;
  for (let ly = 0; ly < bh; ly++) {
    const y = y0 + ly;
    const row = y * width;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      const x = x0 + lx;
      const p = row + x;
      const wApplied = useLocalImpulse
        ? impulseLocal![lRow + lx]
        : impulseWater
          ? impulseWater[p]
          : waterMap[p];
      if (wApplied <= 0.004) {
        if (waterMap[p] > 0.015 && wetDeposit[p] > 0.005) anyWet = true;
        continue;
      }
      anyWet = true;
      const dDep = dryDeposit[p];
      if (dDep > 0.004) {
        const dissolveFrac = clamp(wApplied * solubility * (0.42 + 0.58 * waterLoad), 0, 0.92);
        const lifted = dDep * dissolveFrac;
        dryDeposit[p] = Math.max(0, dDep - lifted);
        impastoHeight[p] *= 1 - dissolveFrac * 0.78;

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

  // Step 2: Iterative valley-seeking capillary flow & pigment pooling in local scratch buffers.
  // For very high-res regions (> 1600px), run capillary diffusion on a 1/2-res grid (4× less RAM
  // and ~5× faster) and bilinearly upsample back to full res before full-res edge-ring calculation.
  input.onDissolved?.();
  const useHalfRes = Math.max(bw, bh) > HIGH_RES_WET_PROXY_THRESHOLD;
  const sw = useHalfRes ? Math.ceil(bw / 2) : bw;
  const sh = useHalfRes ? Math.ceil(bh / 2) : bh;
  const sn = sw * sh;

  let curMass = new Float32Array(sn);
  let curWater = new Float32Array(sn);
  let nxtMass = new Float32Array(sn);
  let nxtWater = new Float32Array(sn);
  const simPaper = useHalfRes ? new Float32Array(sn) : null;

  const fullIters = Math.round(3 + waterLoad * 7);
  const iters = useHalfRes ? Math.max(2, Math.round(fullIters * 0.65)) : fullIters;
  const flowBaseRate = 0.2 + waterLoad * 0.34;
  const valleyGain = 3.4 + waterLoad * 1.6;
  const capillaryBleed = 0.14 * waterLoad;

  if (useSubtractive) {
    // 8-band Kubelka-Munk K/S capillary advection: yellow & blue washes flowing into the same valley mix to green
    let curK = new Float32Array(sn * FAST_BANDS);
    let nxtK = new Float32Array(sn * FAST_BANDS);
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
          let sumM = 0;
          let sumW = 0;
          let sumP = 0;
          let cnt = 0;
          const kOff = sp * FAST_BANDS;
          for (let ly = ly0; ly <= ly1; ly++) {
            const gRow = (y0 + ly) * width;
            for (let lx = lx0; lx <= lx1; lx++) {
              const gp = gRow + x0 + lx;
              const m = wetDeposit[gp];
              sumM += m;
              sumW += waterMap[gp];
              sumP += paperHeight[gp];
              cnt++;
              if (m > 1e-4) {
                const gj = gp * 3;
                rgbBytesToK8(wetPigmentRgb[gj], wetPigmentRgb[gj + 1], wetPigmentRgb[gj + 2], wetS, scratchK, 0);
                for (let b = 0; b < FAST_BANDS; b++) {
                  curK[kOff + b] += scratchK[b] * m;
                }
              }
            }
          }
          const invCnt = 1 / cnt;
          curMass[sp] = sumM * invCnt;
          curWater[sp] = sumW * invCnt;
          simPaper[sp] = sumP * invCnt;
          for (let b = 0; b < FAST_BANDS; b++) curK[kOff + b] *= invCnt;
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
          curMass[lp] = m;
          curWater[lp] = waterMap[gp];
          if (m > 1e-4) {
            const gj = gp * 3;
            rgbBytesToK8(wetPigmentRgb[gj], wetPigmentRgb[gj + 1], wetPigmentRgb[gj + 2], wetS, scratchK, 0);
            const kOff = lp * FAST_BANDS;
            for (let b = 0; b < FAST_BANDS; b++) {
              curK[kOff + b] = scratchK[b] * m;
            }
          }
        }
      }
    }

    for (let iter = 0; iter < iters; iter++) {
      nxtMass.fill(0);
      nxtWater.fill(0);
      nxtK.fill(0);

      for (let ly = 0; ly < sh; ly++) {
        const lRow = ly * sw;
        const gRow = (y0 + ly) * width;

        for (let lx = 0; lx < sw; lx++) {
          const lp = lRow + lx;
          const m = curMass[lp];
          const w = curWater[lp];
          const kOff = lp * FAST_BANDS;

          if (w <= 0.012) {
            nxtMass[lp] += m;
            nxtWater[lp] += w;
            if (m > 1e-6) {
              for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b];
            }
            continue;
          }

          const ph = simPaper ? simPaper[lp] : paperHeight[gRow + x0 + lx];
          let wL = 0;
          let wR = 0;
          let wU = 0;
          let wD = 0;

          if (lx > 0) {
            const nbW = curWater[lp - 1];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - 1] : paperHeight[gRow + x0 + lx - 1];
              const dh = ph - nbPh;
              wL = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (lx + 1 < sw) {
            const nbW = curWater[lp + 1];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + 1] : paperHeight[gRow + x0 + lx + 1];
              const dh = ph - nbPh;
              wR = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (ly > 0) {
            const nbW = curWater[lp - sw];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - sw] : paperHeight[gRow - width + x0 + lx];
              const dh = ph - nbPh;
              wU = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (ly + 1 < sh) {
            const nbW = curWater[lp + sw];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + sw] : paperHeight[gRow + width + x0 + lx];
              const dh = ph - nbPh;
              wD = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }

          const sumW = wL + wR + wU + wD;
          if (sumW <= 1e-6) {
            nxtMass[lp] += m;
            nxtWater[lp] += w;
            if (m > 1e-6) {
              for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b];
            }
            continue;
          }

          const valleyRetention = 0.58 + 0.42 * ph;
          const outFrac = clamp(flowBaseRate * w * valleyRetention, 0, 0.62);
          const keepFrac = 1 - outFrac;
          const hasMass = m > 1e-6;

          nxtMass[lp] += m * keepFrac;
          if (hasMass) {
            for (let b = 0; b < FAST_BANDS; b++) nxtK[kOff + b] += curK[kOff + b] * keepFrac;
          }

          const waterOutFrac = outFrac * 0.35;
          nxtWater[lp] += w * (1 - waterOutFrac);

          const invSum = 1 / sumW;
          const waterOutScale = w * waterOutFrac * invSum;
          const massOutScale = outFrac * invSum;

          if (wL > 0) {
            const nb = lp - 1;
            const f = wL * massOutScale;
            nxtMass[nb] += m * f;
            nxtWater[nb] += wL * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            }
          }
          if (wR > 0) {
            const nb = lp + 1;
            const f = wR * massOutScale;
            nxtMass[nb] += m * f;
            nxtWater[nb] += wR * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            }
          }
          if (wU > 0) {
            const nb = lp - sw;
            const f = wU * massOutScale;
            nxtMass[nb] += m * f;
            nxtWater[nb] += wU * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            }
          }
          if (wD > 0) {
            const nb = lp + sw;
            const f = wD * massOutScale;
            nxtMass[nb] += m * f;
            nxtWater[nb] += wD * waterOutScale;
            if (hasMass) {
              const nbOff = nb * FAST_BANDS;
              for (let b = 0; b < FAST_BANDS; b++) nxtK[nbOff + b] += curK[kOff + b] * f;
            }
          }
        }
      }

      // Ping-pong swap avoids copying hundreds of MB per iteration
      const tmpM = curMass; curMass = nxtMass; nxtMass = tmpM;
      const tmpW = curWater; curWater = nxtWater; nxtWater = tmpW;
      const tmpK = curK; curK = nxtK; nxtK = tmpK;
    }

    if (useHalfRes) {
      // Resolve half-res K-M pigment RGB once, then bilinearly upsample mass, water, and pigment RGB
      const halfRgb = new Uint8ClampedArray(sn * 3);
      for (let sp = 0; sp < sn; sp++) {
        const rawM = curMass[sp];
        if (rawM > 1e-4) {
          const [rr, gg, bb] = ks8ToSrgbBytes(curK, sp * FAST_BANDS, wetS * rawM);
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
          const i00 = r0 + sx0;
          const i10 = r0 + sx1;
          const i01 = r1 + sx0;
          const i11 = r1 + sx1;
          const w00 = (1 - tx) * (1 - ty);
          const w10 = tx * (1 - ty);
          const w01 = (1 - tx) * ty;
          const w11 = tx * ty;

          const m = curMass[i00] * w00 + curMass[i10] * w10 + curMass[i01] * w01 + curMass[i11] * w11;
          const wv = curWater[i00] * w00 + curWater[i10] * w10 + curWater[i01] * w01 + curWater[i11] * w11;
          const gp = gRow + x0 + lx;
          wetDeposit[gp] = clamp(m, 0, 1.35);
          waterMap[gp] = clamp(wv, 0, 1);
          if (m > 1e-4) {
            const mw00 = curMass[i00] * w00;
            const mw10 = curMass[i10] * w10;
            const mw01 = curMass[i01] * w01;
            const mw11 = curMass[i11] * w11;
            const invMw = 1 / Math.max(1e-6, mw00 + mw10 + mw01 + mw11);
            const j00 = i00 * 3;
            const j10 = i10 * 3;
            const j01 = i01 * 3;
            const j11 = i11 * 3;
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
          const rawM = curMass[lp];
          const m = clamp(rawM, 0, 1.35);
          wetDeposit[gp] = m;
          waterMap[gp] = clamp(curWater[lp], 0, 1);
          if (rawM > 1e-4) {
            const gj = gp * 3;
            // Passing `wetS * rawM` evaluates (curK / rawM) / wetS without dividing 8 bands
            const [rr, gg, bb] = ks8ToSrgbBytes(curK, lp * FAST_BANDS, wetS * rawM);
            wetPigmentRgb[gj] = rr;
            wetPigmentRgb[gj + 1] = gg;
            wetPigmentRgb[gj + 2] = bb;
          }
        }
      }
    }
  } else {
    let curR = new Float32Array(sn);
    let curG = new Float32Array(sn);
    let curB = new Float32Array(sn);
    let nxtR = new Float32Array(sn);
    let nxtG = new Float32Array(sn);
    let nxtB = new Float32Array(sn);

    if (useHalfRes && simPaper) {
      for (let sy = 0; sy < sh; sy++) {
        const ly0 = sy * 2;
        const ly1 = Math.min(bh - 1, ly0 + 1);
        const sRow = sy * sw;
        for (let sx = 0; sx < sw; sx++) {
          const lx0 = sx * 2;
          const lx1 = Math.min(bw - 1, lx0 + 1);
          const sp = sRow + sx;
          let sumM = 0;
          let sumW = 0;
          let sumP = 0;
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let cnt = 0;
          for (let ly = ly0; ly <= ly1; ly++) {
            const gRow = (y0 + ly) * width;
            for (let lx = lx0; lx <= lx1; lx++) {
              const gp = gRow + x0 + lx;
              const m = wetDeposit[gp];
              const gj = gp * 3;
              sumM += m;
              sumW += waterMap[gp];
              sumP += paperHeight[gp];
              sumR += wetPigmentRgb[gj] * m;
              sumG += wetPigmentRgb[gj + 1] * m;
              sumB += wetPigmentRgb[gj + 2] * m;
              cnt++;
            }
          }
          const invCnt = 1 / cnt;
          curMass[sp] = sumM * invCnt;
          curWater[sp] = sumW * invCnt;
          simPaper[sp] = sumP * invCnt;
          curR[sp] = sumR * invCnt;
          curG[sp] = sumG * invCnt;
          curB[sp] = sumB * invCnt;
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
          curMass[lp] = m;
          curWater[lp] = waterMap[gp];
          const gj = gp * 3;
          curR[lp] = wetPigmentRgb[gj] * m;
          curG[lp] = wetPigmentRgb[gj + 1] * m;
          curB[lp] = wetPigmentRgb[gj + 2] * m;
        }
      }
    }

    for (let iter = 0; iter < iters; iter++) {
      nxtMass.fill(0);
      nxtR.fill(0);
      nxtG.fill(0);
      nxtB.fill(0);
      nxtWater.fill(0);

      for (let ly = 0; ly < sh; ly++) {
        const lRow = ly * sw;
        const gRow = (y0 + ly) * width;

        for (let lx = 0; lx < sw; lx++) {
          const lp = lRow + lx;
          const m = curMass[lp];
          const w = curWater[lp];

          if (w <= 0.012) {
            nxtMass[lp] += m;
            nxtR[lp] += curR[lp];
            nxtG[lp] += curG[lp];
            nxtB[lp] += curB[lp];
            nxtWater[lp] += w;
            continue;
          }

          const ph = simPaper ? simPaper[lp] : paperHeight[gRow + x0 + lx];
          let wL = 0;
          let wR = 0;
          let wU = 0;
          let wD = 0;

          if (lx > 0) {
            const nbW = curWater[lp - 1];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - 1] : paperHeight[gRow + x0 + lx - 1];
              const dh = ph - nbPh;
              wL = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (lx + 1 < sw) {
            const nbW = curWater[lp + 1];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + 1] : paperHeight[gRow + x0 + lx + 1];
              const dh = ph - nbPh;
              wR = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (ly > 0) {
            const nbW = curWater[lp - sw];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp - sw] : paperHeight[gRow - width + x0 + lx];
              const dh = ph - nbPh;
              wU = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }
          if (ly + 1 < sh) {
            const nbW = curWater[lp + sw];
            const damp = nbW > 0.012 ? 1.0 : w > 0.22 ? capillaryBleed : 0;
            if (damp > 0) {
              const nbPh = simPaper ? simPaper[lp + sw] : paperHeight[gRow + width + x0 + lx];
              const dh = ph - nbPh;
              wD = damp * (dh > 0 ? 0.22 + dh * valleyGain : Math.max(0.03, 0.22 + dh * 0.55));
            }
          }

          const sumW = wL + wR + wU + wD;
          if (sumW <= 1e-6) {
            nxtMass[lp] += m;
            nxtR[lp] += curR[lp];
            nxtG[lp] += curG[lp];
            nxtB[lp] += curB[lp];
            nxtWater[lp] += w;
            continue;
          }

          const valleyRetention = 0.58 + 0.42 * ph;
          const outFrac = clamp(flowBaseRate * w * valleyRetention, 0, 0.62);
          const keepFrac = 1 - outFrac;
          const rVal = curR[lp];
          const gVal = curG[lp];
          const bVal = curB[lp];

          nxtMass[lp] += m * keepFrac;
          nxtR[lp] += rVal * keepFrac;
          nxtG[lp] += gVal * keepFrac;
          nxtB[lp] += bVal * keepFrac;

          const waterOutFrac = outFrac * 0.35;
          nxtWater[lp] += w * (1 - waterOutFrac);

          const invSum = 1 / sumW;
          const waterOutScale = w * waterOutFrac * invSum;
          const massOutScale = outFrac * invSum;

          if (wL > 0) {
            const nb = lp - 1;
            const f = wL * massOutScale;
            nxtMass[nb] += m * f;
            nxtR[nb] += rVal * f;
            nxtG[nb] += gVal * f;
            nxtB[nb] += bVal * f;
            nxtWater[nb] += wL * waterOutScale;
          }
          if (wR > 0) {
            const nb = lp + 1;
            const f = wR * massOutScale;
            nxtMass[nb] += m * f;
            nxtR[nb] += rVal * f;
            nxtG[nb] += gVal * f;
            nxtB[nb] += bVal * f;
            nxtWater[nb] += wR * waterOutScale;
          }
          if (wU > 0) {
            const nb = lp - sw;
            const f = wU * massOutScale;
            nxtMass[nb] += m * f;
            nxtR[nb] += rVal * f;
            nxtG[nb] += gVal * f;
            nxtB[nb] += bVal * f;
            nxtWater[nb] += wU * waterOutScale;
          }
          if (wD > 0) {
            const nb = lp + sw;
            const f = wD * massOutScale;
            nxtMass[nb] += m * f;
            nxtR[nb] += rVal * f;
            nxtG[nb] += gVal * f;
            nxtB[nb] += bVal * f;
            nxtWater[nb] += wD * waterOutScale;
          }
        }
      }

      const tmpM = curMass; curMass = nxtMass; nxtMass = tmpM;
      const tmpW = curWater; curWater = nxtWater; nxtWater = tmpW;
      const tmpR = curR; curR = nxtR; nxtR = tmpR;
      const tmpG = curG; curG = nxtG; nxtG = tmpG;
      const tmpB = curB; curB = nxtB; nxtB = tmpB;
    }

    if (useHalfRes) {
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
          const i00 = r0 + sx0;
          const i10 = r0 + sx1;
          const i01 = r1 + sx0;
          const i11 = r1 + sx1;
          const w00 = (1 - tx) * (1 - ty);
          const w10 = tx * (1 - ty);
          const w01 = (1 - tx) * ty;
          const w11 = tx * ty;

          const m = curMass[i00] * w00 + curMass[i10] * w10 + curMass[i01] * w01 + curMass[i11] * w11;
          const wv = curWater[i00] * w00 + curWater[i10] * w10 + curWater[i01] * w01 + curWater[i11] * w11;
          const gp = gRow + x0 + lx;
          wetDeposit[gp] = clamp(m, 0, 1.35);
          waterMap[gp] = clamp(wv, 0, 1);
          if (m > 1e-4) {
            const rr = curR[i00] * w00 + curR[i10] * w10 + curR[i01] * w01 + curR[i11] * w11;
            const gg = curG[i00] * w00 + curG[i10] * w10 + curG[i01] * w01 + curG[i11] * w11;
            const bb = curB[i00] * w00 + curB[i10] * w10 + curB[i01] * w01 + curB[i11] * w11;
            const gj = gp * 3;
            wetPigmentRgb[gj] = clamp(Math.round(rr / m), 0, 255);
            wetPigmentRgb[gj + 1] = clamp(Math.round(gg / m), 0, 255);
            wetPigmentRgb[gj + 2] = clamp(Math.round(bb / m), 0, 255);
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
          const m = clamp(curMass[lp], 0, 1.35);
          wetDeposit[gp] = m;
          waterMap[gp] = clamp(curWater[lp], 0, 1);
          if (m > 1e-4) {
            const gj = gp * 3;
            wetPigmentRgb[gj] = clamp(Math.round(curR[lp] / m), 0, 255);
            wetPigmentRgb[gj + 1] = clamp(Math.round(curG[lp] / m), 0, 255);
            wetPigmentRgb[gj + 2] = clamp(Math.round(curB[lp] / m), 0, 255);
          }
        }
      }
    }
  }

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
      // Strong backrun ring where wet pool borders dry paper; subtle bloom along puddle density steps
      const boundaryDrop = Math.max(0, w - minNbW) * 1.45 + Math.max(0, w - meanNbW) * 0.8;

      const mL = gx > 0 ? wetDeposit[gp - 1] : m;
      const mR = gx + 1 < width ? wetDeposit[gp + 1] : m;
      const mU = gy > 0 ? wetDeposit[gp - width] : m;
      const mD = gy + 1 < height ? wetDeposit[gp + width] : m;
      const poolGrad =
        (Math.abs(m - mL) + Math.abs(m - mR) + Math.abs(m - mU) + Math.abs(m - mD)) * 0.35;

      const edgeVal = clamp(
        (boundaryDrop * 1.15 + poolGrad * 0.55) * (0.45 + 0.75 * waterLoad) * clamp(m * 1.5, 0, 1),
        0,
        1
      );
      wetEdgeRing[gp] = Math.max(wetEdgeRing[gp] * 0.65, edgeVal);
    }
  }
}
