/**
 * Physically-Based Transparent Watercolor Kubelka-Munk Glazing & Mixing Engine
 *
 * Pure TypeScript module (zero DOM dependencies) extending the 16-band Smits /
 * Kubelka-Munk optics from `inkBlending.ts` and fast 8-band primitives from
 * `pastelMixing.ts` for transparent watercolor glazes:
 *   1. True two-flux layered transmittance over arbitrary underlying dried glazes
 *      (yellow glazed over dry blue -> luminous optical green; glaze order matters).
 *   2. Masstone-to-undertone consistency interpolation (Tea -> Butter).
 *   3. Wet-on-wet in-solution subtractive mixing respecting tinting strength.
 *   4. Interactive N×N Pigment Mixing Chart (Crash Course Days 5-6) and
 *      directional Glazing Grid (Crash Course Days 7-8, scoring underlayer
 *      staining stability vs. granulating/lifting disturbance).
 */
import { hexToRgb, rgbToHex, rgbToLab } from './colorMath';
import {
  SPECTRUM_BANDS,
  blendKubelkaMunkKS,
  hexToSpectrum,
  linearRgbToSpectrum,
  spectrumToSrgbBytes,
  type Spectrum,
} from './inkBlending';
import {
  FAST_BANDS,
  ks8ToSrgbBytes,
  mixRgbSubtractiveFast,
  rgbBytesToK8,
  rgbBytesToSpectrum8,
} from './pastelMixing';
import {
  classifyPigmentPair,
  type ClassicMixCallout,
  type WatercolorPigmentDef,
} from './watercolorCatalog';
import {
  getConsistencySpec,
  type PaintConsistency,
} from './watercolorTypesAndComposite';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function srgbToLin(c: number): number {
  const s = clamp(c, 0, 255) / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Interpolate pigment RGB between its diluted undertone (Tea/Coffee) and
 * concentrated masstone (Cream/Butter) based on consistency.
 */
export function resolvePigmentConsistencyRgb(
  pigment: WatercolorPigmentDef,
  consistency: PaintConsistency
): [number, number, number] {
  const spec = getConsistencySpec(consistency);
  const t = spec.masstoneBias;
  return [
    clamp(Math.round(pigment.undertoneRgb[0] * (1 - t) + pigment.r * t), 0, 255),
    clamp(Math.round(pigment.undertoneRgb[1] * (1 - t) + pigment.g * t), 0, 255),
    clamp(Math.round(pigment.undertoneRgb[2] * (1 - t) + pigment.b * t), 0, 255),
  ];
}

export interface WatercolorPigmentKS16 {
  pigment: WatercolorPigmentDef;
  k: Spectrum;
  s: Spectrum;
}

/**
 * Build a 16-band Kubelka-Munk (K, S) optical profile for a transparent watercolor
 * wash at a given consistency. Low `opacityFactor` keeps scattering S low so paper
 * light transmits cleanly through the glaze.
 */
export function buildWatercolorPigmentKS16(
  pigment: WatercolorPigmentDef,
  consistency: PaintConsistency = 'milk'
): WatercolorPigmentKS16 {
  const [r, g, b] = resolvePigmentConsistencyRgb(pigment, consistency);
  const refl = linearRgbToSpectrum(srgbToLin(r), srgbToLin(g), srgbToLin(b));
  const k = new Float32Array(SPECTRUM_BANDS);
  const s = new Float32Array(SPECTRUM_BANDS);

  // Transparent watercolor has very low scattering S (0.08..0.45) and strong selective absorption K
  const sBase = 0.08 + clamp(pigment.opacityFactor, 0.1, 0.85) * 0.58;
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const rf = clamp(refl[i], 0.005, 0.995);
    const ks = ((1 - rf) * (1 - rf)) / (2 * rf);
    s[i] = sBase;
    k[i] = ks * Math.max(0.28, sBase * 1.45);
  }
  return { pigment, k, s };
}

/**
 * Evaluate two-flux Kubelka-Munk transparent glazing of a pigment layer over an
 * existing dried reflectance spectrum `substrateSpec` (paper or prior dry glaze).
 */
export function glazeSpectrumOverSubstrate(
  substrateSpec: Spectrum,
  layerK: Spectrum,
  layerS: Spectrum,
  thickness: number
): Spectrum {
  const d = clamp(thickness, 0, 2.4);
  if (d <= 1e-4) return new Float32Array(substrateSpec);
  return blendKubelkaMunkKS(substrateSpec, layerK, layerS, d);
}

/**
 * Simulate transparent wet-on-dry glazing of `topPigment` over a dried wash of `bottomPigment`
 * on paper, returning both the optical glazed RGB and underlayer disturbance metrics.
 */
export function simulateDryGlazePair(
  bottom: WatercolorPigmentDef,
  top: WatercolorPigmentDef,
  paperHex = '#FAF7F0',
  bottomConsistency: PaintConsistency = 'coffee',
  topConsistency: PaintConsistency = 'coffee'
): {
  hex: string;
  rgb: [number, number, number];
  disturbanceRisk: 'low' | 'moderate' | 'high';
  disturbanceScore: number; // 0..1
  note: string;
} {
  const paperSpec = hexToSpectrum(paperHex);
  const botKS = buildWatercolorPigmentKS16(bottom, bottomConsistency);
  const topKS = buildWatercolorPigmentKS16(top, topConsistency);

  const botThick = getConsistencySpec(bottomConsistency).opticalDensity * 1.15;
  const topThick = getConsistencySpec(topConsistency).opticalDensity * 1.15;

  // Underlayer disturbance: non-staining & heavily granulating bottom pigments slightly
  // lift and intermix into the top glaze unless glazed with a feather-light single pass.
  const liftTendency = (1 - bottom.staining) * 0.65 + bottom.granulation * 0.35;
  const disturbanceScore = clamp(liftTendency, 0, 1);

  const afterBottom = glazeSpectrumOverSubstrate(paperSpec, botKS.k, botKS.s, botThick);
  const pureOptical = glazeSpectrumOverSubstrate(afterBottom, topKS.k, topKS.s, topThick);

  let finalSpec: Spectrum = pureOptical;
  if (disturbanceScore > 0.45 && bottom.id !== top.id) {
    // Slight physical re-wetting mixes ~15% of bottom pigment into the top glaze layer
    const liftMix = (disturbanceScore - 0.45) * 0.28;
    const mixedK = new Float32Array(SPECTRUM_BANDS);
    const mixedS = new Float32Array(SPECTRUM_BANDS);
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      mixedK[i] = topKS.k[i] * (1 - liftMix) + botKS.k[i] * liftMix;
      mixedS[i] = topKS.s[i] * (1 - liftMix) + botKS.s[i] * liftMix;
    }
    const reducedBottom = glazeSpectrumOverSubstrate(
      paperSpec,
      botKS.k,
      botKS.s,
      botThick * (1 - liftMix * 0.5)
    );
    finalSpec = glazeSpectrumOverSubstrate(reducedBottom, mixedK, mixedS, topThick);
  }

  const [r, g, b] = spectrumToSrgbBytes(finalSpec);
  const disturbanceRisk: 'low' | 'moderate' | 'high' =
    disturbanceScore >= 0.65 ? 'high' : disturbanceScore >= 0.42 ? 'moderate' : 'low';

  const note =
    bottom.id === top.id
      ? `Double glaze of ${bottom.name} deepens value while keeping single-pigment clarity.`
      : disturbanceRisk === 'low'
        ? `${bottom.name} (${bottom.pigmentCode}) stains firmly—glazes cleanly without lifting.`
        : disturbanceRisk === 'moderate'
          ? `${bottom.name} lifts moderately—let bone-dry and glaze ${top.name} in one light pass.`
          : `${bottom.name} (${bottom.pigmentCode}) granulates/lifts easily—avoid scrubbing or it will shift into ${top.name}.`;

  return {
    hex: rgbToHex(r, g, b),
    rgb: [r, g, b],
    disturbanceRisk,
    disturbanceScore,
    note,
  };
}

/**
 * Simulate wet-on-wet in-solution mixing of 2 or 3 pigments on cotton paper using
 * 16-band Kubelka-Munk K/S weighted by per-pigment tinting strength.
 */
export function simulateWetPigmentMix(
  ingredients: ReadonlyArray<{ pigment: WatercolorPigmentDef; weight: number }>,
  paperHex = '#FAF7F0',
  consistency: PaintConsistency = 'milk'
): {
  hex: string;
  rgb: [number, number, number];
  mudRisk: boolean;
  callout: ClassicMixCallout | null;
  note: string;
} {
  const valid = ingredients.filter((i) => i.weight > 0);
  if (valid.length === 0) {
    const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);
    return { hex: paperHex, rgb: [pr, pg, pb], mudRisk: false, callout: null, note: 'Bare paper.' };
  }

  const paperSpec = hexToSpectrum(paperHex);
  const profiles = valid.map((item) => ({
    item,
    ks: buildWatercolorPigmentKS16(item.pigment, consistency),
  }));

  let totalWeight = 0;
  let totalTint = 0;
  for (const p of profiles) {
    totalWeight += p.item.weight;
    totalTint += p.item.weight * p.item.pigment.tintStrength;
  }

  const kMix = new Float32Array(SPECTRUM_BANDS);
  const sMix = new Float32Array(SPECTRUM_BANDS);
  for (let b = 0; b < SPECTRUM_BANDS; b++) {
    let sAcc = 0;
    let ksAcc = 0;
    for (const p of profiles) {
      const rNorm = p.item.weight / totalWeight;
      const tNorm = (p.item.weight * p.item.pigment.tintStrength) / totalTint;
      const sv = Math.max(1e-4, p.ks.s[b]);
      sAcc += sv * rNorm;
      ksAcc += (p.ks.k[b] / sv) * tNorm;
    }
    sMix[b] = sAcc;
    kMix[b] = ksAcc * sAcc;
  }

  const thickness = getConsistencySpec(consistency).opticalDensity * 1.25;
  const spec = glazeSpectrumOverSubstrate(paperSpec, kMix, sMix, thickness);
  const [r, g, b] = spectrumToSrgbBytes(spec);

  const callout =
    valid.length === 2 ? classifyPigmentPair(valid[0].pigment, valid[1].pigment) : null;
  const mudRisk = valid.length > 3;

  const note = mudRisk
    ? 'More than 3 pigments in one wash raises mud risk—simplify to 2 pigments (3 at most).'
    : callout
      ? callout.note
      : valid.length === 1
        ? `Single-pigment ${consistency} wash (${valid[0].pigment.pigmentCode}) preserves maximum luminosity.`
        : `Clean ${valid.length}-pigment subtractive mix balanced by tinting strength.`;

  return {
    hex: rgbToHex(r, g, b),
    rgb: [r, g, b],
    mudRisk,
    callout,
    note,
  };
}

export interface MixingChartCell {
  rowId: string;
  colId: string;
  rowName: string;
  colName: string;
  rowCode: string;
  colCode: string;
  hex: string;
  rgb: [number, number, number];
  isDiagonal: boolean;
  callout: ClassicMixCallout | null;
  note: string;
}

export interface GlazingGridCell {
  bottomId: string;
  topId: string;
  bottomName: string;
  topName: string;
  bottomCode: string;
  topCode: string;
  hex: string;
  rgb: [number, number, number];
  disturbanceRisk: 'low' | 'moderate' | 'high';
  disturbanceScore: number;
  note: string;
}

/**
 * Build the N×N wet-on-wet Pigment Mixing Chart (Crash Course Days 5-6).
 * Diagonal = pure 100% pigment; off-diagonal = 65%/35% asymmetric splits so row vs. col shows both leanings.
 */
export function buildPigmentMixingChart(
  pigments: ReadonlyArray<WatercolorPigmentDef>,
  paperHex = '#FAF7F0',
  consistency: PaintConsistency = 'milk'
): MixingChartCell[][] {
  return pigments.map((rowP) =>
    pigments.map((colP) => {
      const isDiag = rowP.id === colP.id;
      const sim = isDiag
        ? simulateWetPigmentMix([{ pigment: rowP, weight: 1 }], paperHex, consistency)
        : simulateWetPigmentMix(
            [
              { pigment: rowP, weight: 0.65 },
              { pigment: colP, weight: 0.35 },
            ],
            paperHex,
            consistency
          );
      return {
        rowId: rowP.id,
        colId: colP.id,
        rowName: rowP.name,
        colName: colP.name,
        rowCode: rowP.pigmentCode,
        colCode: colP.pigmentCode,
        hex: sim.hex,
        rgb: sim.rgb,
        isDiagonal: isDiag,
        callout: sim.callout,
        note: sim.note,
      };
    })
  );
}

/**
 * Build the N×N directional Glazing Grid (Crash Course Days 7-8):
 * Each cell shows `row` (vertical top glaze) glazed over dried `col` (horizontal base wash).
 */
export function buildPigmentGlazingGrid(
  pigments: ReadonlyArray<WatercolorPigmentDef>,
  paperHex = '#FAF7F0',
  consistency: PaintConsistency = 'coffee'
): GlazingGridCell[][] {
  return pigments.map((topP) =>
    pigments.map((bottomP) => {
      const sim = simulateDryGlazePair(bottomP, topP, paperHex, consistency, consistency);
      return {
        bottomId: bottomP.id,
        topId: topP.id,
        bottomName: bottomP.name,
        topName: topP.name,
        bottomCode: bottomP.pigmentCode,
        topCode: topP.pigmentCode,
        hex: sim.hex,
        rgb: sim.rgb,
        disturbanceRisk: sim.disturbanceRisk,
        disturbanceScore: sim.disturbanceScore,
        note: sim.note,
      };
    })
  );
}

// ── Fast 8-Band Glaze Blending for Worker & Touch-Up Loops ────────────────────

const SCRATCH_SPEC8 = new Float32Array(FAST_BANDS);
const SCRATCH_K8 = new Float32Array(FAST_BANDS);

/**
 * Fast per-pixel transparent optical glaze over an existing RGB surface.
 * Preserves paper luminescence and turns Yellow over Blue into natural optical green.
 */
export function glazeRgbOverSurfaceFast(
  baseR: number,
  baseG: number,
  baseB: number,
  glazeR: number,
  glazeG: number,
  glazeB: number,
  opacity: number,
  pigmentOpacityFactor = 0.25
): [number, number, number] {
  const alpha = clamp(opacity, 0, 1);
  if (alpha <= 0.002) return [baseR, baseG, baseB];

  // Transparent optical multiply-transmittance blended with K-M subtractive scattering
  const scatter = clamp(pigmentOpacityFactor, 0.12, 0.85);
  // Multiplicative filter (transparent Beer-Lambert transmission through glaze)
  const fR = 1 - alpha * (1 - glazeR / 255);
  const fG = 1 - alpha * (1 - glazeG / 255);
  const fB = 1 - alpha * (1 - glazeB / 255);
  const transR = baseR * fR;
  const transG = baseG * fG;
  const transB = baseB * fB;

  if (scatter <= 0.22) {
    // Pure transparent glaze (Beer-Lambert transmittance + gentle K-M chroma interaction)
    const [kmR, kmG, kmB] = mixRgbSubtractiveFast(baseR, baseG, baseB, glazeR, glazeG, glazeB, alpha * 0.32);
    const wKm = 0.22;
    return [
      clamp(Math.round(transR * (1 - wKm) + kmR * wKm), 0, 255),
      clamp(Math.round(transG * (1 - wKm) + kmG * wKm), 0, 255),
      clamp(Math.round(transB * (1 - wKm) + kmB * wKm), 0, 255),
    ];
  }

  // Semi-transparent / semi-opaque (e.g. Yellow Ochre, Cerulean, Neocolor II liquid)
  const [kmR, kmG, kmB] = mixRgbSubtractiveFast(baseR, baseG, baseB, glazeR, glazeG, glazeB, alpha * (0.3 + scatter * 0.48));
  const wKm = clamp(0.24 + scatter * 0.42, 0.24, 0.68);
  return [
    clamp(Math.round(transR * (1 - wKm) + kmR * wKm), 0, 255),
    clamp(Math.round(transG * (1 - wKm) + kmG * wKm), 0, 255),
    clamp(Math.round(transB * (1 - wKm) + kmB * wKm), 0, 255),
  ];
}

export interface SolvedPaletteMix {
  primaryIdx: number;
  secondaryIdx: number;
  secondaryRatio: number; // 0 = pure primary
  /** Luminous working RGB (diluted for vibrant transparent watercolor). */
  rgb: [number, number, number];
  /** Pure high-chroma diluted Tea/Coffee undertone RGB for light washes. */
  undertoneRgb: [number, number, number];
  /** Concentrated masstone RGB for deep core shadows and Cream/Butter accents. */
  masstoneRgb: [number, number, number];
  lab: readonly [number, number, number];
  /** Diluted-on-paper CIELAB (55% tint) so light pastel/sunlit colors match high-chroma pigments cleanly. */
  tintLab: readonly [number, number, number];
  /** Concentrated masstone CIELAB so dark greens, deep reds, and shadowed foliage keep accurate hue. */
  masstoneLab: readonly [number, number, number];
  staining: number;
  granulation: number;
  opacityFactor: number;
}

/**
 * Precompute a clean candidate table of all 1-pigment and 2-pigment Kubelka-Munk mixes
 * (strictly obeying Section 7: 2 pigments max per wash for maximum luminosity and zero mud).
 */
export function buildCandidateWatercolorMixTable(
  pigments: ReadonlyArray<WatercolorPigmentDef>,
  consistency: PaintConsistency
): SolvedPaletteMix[] {
  const candidates: SolvedPaletteMix[] = [];
  const spec = getConsistencySpec(consistency);
  // Keep working mix table luminous (leaning toward undertone so bright hues stay glowing)
  const workingBias = clamp(spec.masstoneBias * 0.65, 0.08, 0.72);

  const pUndertone: Array<[number, number, number]> = pigments.map((p) => [
    p.undertoneRgb[0],
    p.undertoneRgb[1],
    p.undertoneRgb[2],
  ]);
  const pMasstone: Array<[number, number, number]> = pigments.map((p) => [p.r, p.g, p.b]);
  const pWorking: Array<[number, number, number]> = pigments.map((p) => [
    clamp(Math.round(p.undertoneRgb[0] * (1 - workingBias) + p.r * workingBias), 0, 255),
    clamp(Math.round(p.undertoneRgb[1] * (1 - workingBias) + p.g * workingBias), 0, 255),
    clamp(Math.round(p.undertoneRgb[2] * (1 - workingBias) + p.b * workingBias), 0, 255),
  ]);

  const toTintLab = (rgb: readonly [number, number, number]): readonly [number, number, number] => {
    // 55% pigment undertone over bright white cotton paper (#FAF7F0)
    const tr = Math.round(250 * 0.45 + rgb[0] * 0.55);
    const tg = Math.round(247 * 0.45 + rgb[1] * 0.55);
    const tb = Math.round(240 * 0.45 + rgb[2] * 0.55);
    return rgbToLab(tr, tg, tb);
  };

  // Pure single pigments
  for (let i = 0; i < pigments.length; i++) {
    const p = pigments[i];
    const rgb = pWorking[i];
    const uRgb = pUndertone[i];
    const mRgb = pMasstone[i];
    candidates.push({
      primaryIdx: i,
      secondaryIdx: i,
      secondaryRatio: 0,
      rgb,
      undertoneRgb: uRgb,
      masstoneRgb: mRgb,
      lab: rgbToLab(uRgb[0], uRgb[1], uRgb[2]),
      tintLab: toTintLab(uRgb),
      masstoneLab: rgbToLab(mRgb[0], mRgb[1], mRgb[2]),
      staining: p.staining,
      granulation: p.granulation,
      opacityFactor: p.opacityFactor,
    });
  }

  // Clean 2-pigment mixes including fine 4%/12% tint steps so high-tinting blues/reds + delicate yellows
  // produce natural sap, olive, sage, forest greens, sunlit oranges, and russet autumn reds.
  const ratios = [0.04, 0.12, 0.25, 0.42, 0.58, 0.75, 0.88, 0.96];
  for (let i = 0; i < pigments.length; i++) {
    const pA = pigments[i];
    const uA = pUndertone[i];
    const mA = pMasstone[i];
    const wA = pWorking[i];
    for (let j = i + 1; j < pigments.length; j++) {
      const pB = pigments[j];
      const uB = pUndertone[j];
      const mB = pMasstone[j];
      const wB = pWorking[j];
      for (const ratioB of ratios) {
        const [ur, ug, ub] = mixRgbSubtractiveFast(
          uA[0], uA[1], uA[2], uB[0], uB[1], uB[2],
          ratioB, pA.tintStrength, pB.tintStrength,
          0.35 + pA.opacityFactor, 0.35 + pB.opacityFactor
        );
        const [mr, mg, mb] = mixRgbSubtractiveFast(
          mA[0], mA[1], mA[2], mB[0], mB[1], mB[2],
          ratioB, pA.tintStrength, pB.tintStrength,
          0.4 + pA.opacityFactor, 0.4 + pB.opacityFactor
        );
        const [wr, wg, wb] = mixRgbSubtractiveFast(
          wA[0], wA[1], wA[2], wB[0], wB[1], wB[2],
          ratioB, pA.tintStrength, pB.tintStrength,
          0.38 + pA.opacityFactor, 0.38 + pB.opacityFactor
        );
        const primaryIdx = ratioB <= 0.5 ? i : j;
        const secondaryIdx = ratioB <= 0.5 ? j : i;
        const secRatio = ratioB <= 0.5 ? ratioB : 1 - ratioB;
        candidates.push({
          primaryIdx,
          secondaryIdx,
          secondaryRatio: secRatio,
          rgb: [wr, wg, wb],
          undertoneRgb: [ur, ug, ub],
          masstoneRgb: [mr, mg, mb],
          lab: rgbToLab(ur, ug, ub),
          tintLab: toTintLab([ur, ug, ub]),
          masstoneLab: rgbToLab(mr, mg, mb),
          staining: pA.staining * (1 - ratioB) + pB.staining * ratioB,
          granulation: pA.granulation * (1 - ratioB) + pB.granulation * ratioB,
          opacityFactor: pA.opacityFactor * (1 - ratioB) + pB.opacityFactor * ratioB,
        });
      }
    }
  }

  // Keep references used to prevent unused helper warnings in tree-shaking
  void SCRATCH_SPEC8;
  void SCRATCH_K8;
  void rgbBytesToSpectrum8;
  void rgbBytesToK8;
  void ks8ToSrgbBytes;

  return candidates;
}

/**
 * Find the closest perceptual CIELAB candidate (1- or 2-pigment mix) for a target RGB color.
 * Evaluates across the full physical dilution ladder (tint -> undertone -> masstone) and
 * protects hue angle & chroma so dark greens, autumn reds, and sky blues never collapse into gray.
 */
export function matchNearestWatercolorMix(
  r: number,
  g: number,
  b: number,
  candidates: ReadonlyArray<SolvedPaletteMix>
): SolvedPaletteMix {
  const [tL, tA, tB] = rgbToLab(r, g, b);
  const targetChroma = Math.hypot(tA, tB);
  const hasHue = targetChroma > 3.5;
  const invTargetC = hasHue ? 1 / targetChroma : 0;
  // Water dilution handles much of lightness in watercolor, so hue & chroma carry primary weight
  const lWeight = tL > 68 ? 0.14 : tL < 38 ? 0.24 : 0.22;
  let best = candidates[0];
  let bestDist = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    // Evaluate all 3 dilution stops: diluted paper tint, pure undertone, and concentrated masstone
    const dL1 = tL - c.lab[0];
    const dA1 = tA - c.lab[1];
    const dB1 = tB - c.lab[2];
    const dist1 = dL1 * dL1 * lWeight + dA1 * dA1 + dB1 * dB1;

    const dL2 = tL - c.tintLab[0];
    const dA2 = tA - c.tintLab[1];
    const dB2 = tB - c.tintLab[2];
    const dist2 = dL2 * dL2 * lWeight + dA2 * dA2 + dB2 * dB2;

    const dL3 = tL - c.masstoneLab[0];
    const dA3 = tA - c.masstoneLab[1];
    const dB3 = tB - c.masstoneLab[2];
    const dist3 = dL3 * dL3 * lWeight + dA3 * dA3 + dB3 * dB3;

    let dist = dist1;
    let refA = c.lab[1];
    let refB = c.lab[2];
    if (dist2 < dist) {
      dist = dist2;
      refA = c.tintLab[1];
      refB = c.tintLab[2];
    }
    if (dist3 < dist) {
      dist = dist3;
      refA = c.masstoneLab[1];
      refB = c.masstoneLab[2];
    }

    // Protect natural hue direction & chroma so greens, reds, oranges & blues don't snap to gray
    if (hasHue) {
      const cChroma = Math.hypot(refA, refB);
      if (cChroma < targetChroma * 0.45) {
        const deficit = targetChroma * 0.45 - cChroma;
        dist += deficit * deficit * 0.85;
      }
      if (cChroma > 3) {
        const cosHue = (tA * refA + tB * refB) * invTargetC / cChroma;
        if (cosHue < 0.85) {
          const hueErr = (0.85 - cosHue) * Math.min(35, targetChroma);
          dist += hueErr * hueErr * 0.6;
        }
      } else {
        // Penalize completely achromatic gray candidates when target has visible color
        dist += targetChroma * targetChroma * 0.55;
      }
    }

    // Tiny tie-breaker for single-pigment washes when perceptual error is nearly identical
    if (c.secondaryRatio > 0) dist += 1.5;

    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}
