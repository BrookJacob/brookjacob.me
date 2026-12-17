import {
  hexToRgb,
  rgbToHex,
  rgbToLab,
  labToRgb,
  type ColorSwatch,
} from './colorMath';

export {
  hexToRgb,
  rgbToHex,
  rgbToLab,
  labToRgb,
  labDistSq,
  rgbToFalseLab,
  buildLabBuffer,
  findNearDuplicatePairs,
  mergeSwatchPair,
  mergeAllNearDuplicateSwatches,
  NEAR_DUPLICATE_DELTA_E,
  type ColorSpaceMode,
  type ColorSwatch,
  type NearDuplicatePair,
} from './colorMath';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
  hex: string;
}

export interface Ink {
  id: string;
  targetColor: RgbColor;
  overrideColor?: RgbColor;
  passIndex: number; // 0-based index in pass order
  lightness: number; // CIELAB L* of targetColor
  isPinned?: boolean;
}

export interface GlobalColorAdjustments {
  hueShift: number; // -180..180 degrees
  saturation: number; // 0..200 percent
  lightness: number; // -30..+30 L*
  warmth: number; // -30..+30 Lab b* shift
}

export const DEFAULT_GLOBAL_ADJUSTMENTS: GlobalColorAdjustments = {
  hueShift: 0,
  saturation: 100,
  lightness: 0,
  warmth: 0,
};

export const isNeutralAdjustments = (adj: GlobalColorAdjustments): boolean =>
  adj.hueShift === 0 &&
  adj.saturation === 100 &&
  adj.lightness === 0 &&
  adj.warmth === 0;

export const makeRgbColor = (r: number, g: number, b: number): RgbColor => {
  const cr = Math.min(255, Math.max(0, Math.round(r)));
  const cg = Math.min(255, Math.max(0, Math.round(g)));
  const cb = Math.min(255, Math.max(0, Math.round(b)));
  return { r: cr, g: cg, b: cb, hex: rgbToHex(cr, cg, cb) };
};

export const hexToRgbColor = (hex: string): RgbColor => {
  const { r, g, b } = hexToRgb(hex);
  return makeRgbColor(r, g, b);
};

export const isValidHexColor = (hex: string): boolean =>
  /^#[0-9a-fA-F]{6}$/.test(hex.trim());

/**
 * Apply global Lab/LCH adjustments (hue shift, saturation %, lightness L*, warmth b*)
 * to an RGB color. Returns exact input when adjustments are neutral.
 */
export const applyGlobalAdjustments = (
  color: RgbColor,
  adj: GlobalColorAdjustments
): RgbColor => {
  if (isNeutralAdjustments(adj)) {
    return color;
  }

  const [L, a, b] = rgbToLab(color.r, color.g, color.b);
  const C = Math.hypot(a, b);
  const hRad = Math.atan2(b, a);

  const nextL = Math.min(100, Math.max(0, L + adj.lightness));
  const nextC = Math.max(0, C * (adj.saturation / 100));
  const nextH = hRad + (adj.hueShift * Math.PI) / 180;

  const nextA = nextC * Math.cos(nextH);
  const nextB = nextC * Math.sin(nextH) + adj.warmth;

  const [r, g, bOut] = labToRgb(nextL, nextA, nextB);
  return makeRgbColor(r, g, bOut);
};

/**
 * Resolve the user-visible displayColor for an Ink:
 * overrideColor wins untouched; otherwise global adjustments apply to targetColor.
 */
export const getInkDisplayColor = (
  ink: Ink,
  globalAdjustments: GlobalColorAdjustments = DEFAULT_GLOBAL_ADJUSTMENTS
): RgbColor => {
  if (ink.overrideColor) {
    return ink.overrideColor;
  }
  return applyGlobalAdjustments(ink.targetColor, globalAdjustments);
};

/**
 * Convert ordered ColorSwatches into Ink records with stable deterministic IDs.
 */
export const swatchesToInks = (
  swatches: ColorSwatch[],
  previousInks?: Ink[]
): Ink[] => {
  const usedIds = new Set<string>();
  return swatches.map((s, idx) => {
    // Reuse previous ID if same target hex was present, else create deterministic id
    const baseHex = s.hex.toLowerCase();
    let id = `ink-${baseHex.slice(1)}`;
    if (previousInks) {
      const match = previousInks.find(
        (prev) => prev.targetColor.hex.toLowerCase() === baseHex && !usedIds.has(prev.id)
      );
      if (match) {
        id = match.id;
      }
    }
    while (usedIds.has(id)) {
      id = `${id}-${idx}`;
    }
    usedIds.add(id);

    return {
      id,
      targetColor: { r: s.r, g: s.g, b: s.b, hex: s.hex },
      passIndex: idx,
      lightness: s.lightness,
      isPinned: s.isPinned,
    };
  });
};

/**
 * Project Ink[] + globalAdjustments into ColorSwatch[] using displayColor
 * for rendering, overprint planning, saving, and the carving script.
 */
export const inksToDisplaySwatches = (
  inks: Ink[],
  globalAdjustments: GlobalColorAdjustments = DEFAULT_GLOBAL_ADJUSTMENTS
): ColorSwatch[] =>
  inks.map((ink, idx) => {
    const dc = getInkDisplayColor(ink, globalAdjustments);
    const lightness =
      dc === ink.targetColor ? ink.lightness : rgbToLab(dc.r, dc.g, dc.b)[0];
    return {
      r: dc.r,
      g: dc.g,
      b: dc.b,
      hex: dc.hex,
      lightness,
      inkPass: idx + 1,
      isPinned: ink.isPinned,
    };
  });

/**
 * CIEDE2000 perceptual color difference between two CIELAB triples [L*, a*, b*].
 * Follows Sharma, Wu, Dalal (2005) with kL = kC = kH = 1.
 */
export const ciede2000 = (
  lab1: [number, number, number],
  lab2: [number, number, number]
): number => {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;

  const deg2rad = Math.PI / 180;
  const rad2deg = 180 / Math.PI;

  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;

  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + 6103515625))); // 25^7 = 6103515625

  const a1Prime = (1 + G) * a1;
  const a2Prime = (1 + G) * a2;

  const C1Prime = Math.hypot(a1Prime, b1);
  const C2Prime = Math.hypot(a2Prime, b2);

  const hueAngle = (ap: number, b: number): number => {
    if (ap === 0 && b === 0) return 0;
    const angle = Math.atan2(b, ap) * rad2deg;
    return angle >= 0 ? angle : angle + 360;
  };

  const h1Prime = hueAngle(a1Prime, b1);
  const h2Prime = hueAngle(a2Prime, b2);

  const dLPrime = L2 - L1;
  const dCPrime = C2Prime - C1Prime;

  let dhPrime = 0;
  if (C1Prime * C2Prime !== 0) {
    const diff = h2Prime - h1Prime;
    if (Math.abs(diff) <= 180) {
      dhPrime = diff;
    } else if (diff > 180) {
      dhPrime = diff - 360;
    } else {
      dhPrime = diff + 360;
    }
  }

  const dHPrime = 2 * Math.sqrt(C1Prime * C2Prime) * Math.sin((dhPrime / 2) * deg2rad);

  const LbarPrime = (L1 + L2) / 2;
  const CbarPrime = (C1Prime + C2Prime) / 2;

  let hbarPrime = h1Prime + h2Prime;
  if (C1Prime * C2Prime !== 0) {
    if (Math.abs(h1Prime - h2Prime) <= 180) {
      hbarPrime = (h1Prime + h2Prime) / 2;
    } else if (h1Prime + h2Prime < 360) {
      hbarPrime = (h1Prime + h2Prime + 360) / 2;
    } else {
      hbarPrime = (h1Prime + h2Prime - 360) / 2;
    }
  }

  const T =
    1 -
    0.17 * Math.cos((hbarPrime - 30) * deg2rad) +
    0.24 * Math.cos(2 * hbarPrime * deg2rad) +
    0.32 * Math.cos((3 * hbarPrime + 6) * deg2rad) -
    0.2 * Math.cos((4 * hbarPrime - 63) * deg2rad);

  const dTheta = 30 * Math.exp(-Math.pow((hbarPrime - 275) / 25, 2));
  const CbarPrime7 = Math.pow(CbarPrime, 7);
  const RC = 2 * Math.sqrt(CbarPrime7 / (CbarPrime7 + 6103515625));

  const LbarMinus50Sq = (LbarPrime - 50) * (LbarPrime - 50);
  const SL = 1 + (0.015 * LbarMinus50Sq) / Math.sqrt(20 + LbarMinus50Sq);
  const SC = 1 + 0.045 * CbarPrime;
  const SH = 1 + 0.015 * CbarPrime * T;
  const RT = -Math.sin(2 * dTheta * deg2rad) * RC;

  const termL = dLPrime / SL;
  const termC = dCPrime / SC;
  const termH = dHPrime / SH;

  return Math.sqrt(termL * termL + termC * termC + termH * termH + RT * termC * termH);
};

export const deltaE2000Rgb = (c1: RgbColor, c2: RgbColor): number =>
  ciede2000(rgbToLab(c1.r, c1.g, c1.b), rgbToLab(c2.r, c2.g, c2.b));

export interface RemapResult {
  /** Maps old ink index -> new ink index, or -1 if no match within maxDeltaE */
  indexMap: Int16Array;
  /** Maps old ink id -> new ink id for matched inks */
  idMap: Map<string, string>;
  /** Old ink indices that could not be matched within maxDeltaE */
  droppedOldIndices: number[];
  /** Number of dropped old inks */
  droppedCount: number;
}

/**
 * Map old inks to nearest new inks by CIEDE2000 distance on targetColor.
 * Unmatched inks (distance > maxDeltaE) receive -1 so callers can drop edits/overrides
 * and notify the user.
 */
export const remapByNearestColor = (
  oldInks: Ink[],
  newInks: Ink[],
  maxDeltaE: number = 25
): RemapResult => {
  const indexMap = new Int16Array(oldInks.length);
  indexMap.fill(-1);
  const idMap = new Map<string, string>();
  const droppedOldIndices: number[] = [];

  if (oldInks.length === 0 || newInks.length === 0) {
    for (let i = 0; i < oldInks.length; i++) {
      droppedOldIndices.push(i);
    }
    return {
      indexMap,
      idMap,
      droppedOldIndices,
      droppedCount: droppedOldIndices.length,
    };
  }

  const newLabs = newInks.map((ink) =>
    rgbToLab(ink.targetColor.r, ink.targetColor.g, ink.targetColor.b)
  );

  for (let i = 0; i < oldInks.length; i++) {
    const oldLab = rgbToLab(
      oldInks[i].targetColor.r,
      oldInks[i].targetColor.g,
      oldInks[i].targetColor.b
    );

    let bestIdx = -1;
    let bestDist = Infinity;

    for (let j = 0; j < newInks.length; j++) {
      const dist = ciede2000(oldLab, newLabs[j]);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = j;
      }
    }

    if (bestIdx !== -1 && bestDist <= maxDeltaE) {
      indexMap[i] = bestIdx;
      idMap.set(oldInks[i].id, newInks[bestIdx].id);
    } else {
      droppedOldIndices.push(i);
    }
  }

  return {
    indexMap,
    idMap,
    droppedOldIndices,
    droppedCount: droppedOldIndices.length,
  };
};
