/**
 * Caran d'Ache Neocolor II Aquarelle Catalog, Set Coverage & Lightfastness Helper
 *
 * Pure TypeScript module encoding the official Caran d'Ache Neocolor II
 * Box of 30 (Ref. 7500.330) along with subset memberships for Box of 10
 * (Ref. 7500.310) and Box of 15 (Ref. 7500.315), physical stick dimensions
 * (Ø 8.65 mm × 100 mm), and official Blue Wool Scale lightfastness ratings
 * (1 = * Good, 2 = ** Very Good, 3 = *** Excellent, UV/150h).
 */
import { hexToRgb, rgbToLab } from './colorMath';

export type NeocolorLightfastness = 1 | 2 | 3;

export type NeocolorOpacityClass = 'opaque' | 'semi-opaque' | 'semi-transparent';

export type NeocolorSetSize = 10 | 15 | 30;

/** Official physical diameter of a Caran d'Ache Neocolor II wax pastel stick (mm). */
export const NEOCOLOR_II_DIAMETER_MM = 8.65;

/** Official physical length of a Caran d'Ache Neocolor II wax pastel stick (mm). */
export const NEOCOLOR_II_LENGTH_MM = 100;

export const NEOCOLOR_II_SET_REFS: Record<NeocolorSetSize, { ref: string; label: string }> = {
  10: { ref: '7500.310', label: 'Box of 10' },
  15: { ref: '7500.315', label: 'Box of 15' },
  30: { ref: '7500.330', label: 'Box of 30' },
};

/** Official Caran d'Ache Box of 10 (Ref. 7500.310) codes. */
export const NEOCOLOR_II_10_CODES: ReadonlySet<string> = new Set([
  '001',
  '009',
  '010',
  '030',
  '059',
  '070',
  '090',
  '120',
  '160',
  '210',
]);

/** Official Caran d'Ache Box of 15 (Ref. 7500.315) codes (Box of 10 + 5 colors). */
export const NEOCOLOR_II_15_CODES: ReadonlySet<string> = new Set([
  ...NEOCOLOR_II_10_CODES,
  '035',
  '060',
  '140',
  '171',
  '230',
]);

export interface NeocolorStickDefinition {
  /** Official 3-digit Caran d'Ache Neocolor II color code (Box of 30, Ref. 7500.330). */
  code: string;
  name: string;
  hex: string;
  r: number;
  g: number;
  b: number;
  lab: readonly [number, number, number];
  /** Official Caran d'Ache Blue Wool Scale lightfastness rating (1 = *, 2 = **, 3 = ***). */
  lightfastness: NeocolorLightfastness;
  /** Physical pigment opacity class in dry wax / wet glaze behavior. */
  opacity: NeocolorOpacityClass;
  /** Normalized pigment hiding / scattering factor (0.45 = translucent glaze, 0.96 = opaque cover). */
  opacityFactor: number;
  /** Relative Kubelka-Munk tinting strength (0.55 = delicate yellow, 2.0+ = dominant Prussian blue / black). */
  tintStrength: number;
  /** Smallest standard metal tin assortment containing this stick (10, 15, or 30). */
  minSetSize: NeocolorSetSize;
}

export interface StickCoverageItem {
  code: string;
  name: string;
  hex: string;
  coveragePct: number;
  lightfastness?: NeocolorLightfastness;
}

const RAW_NEOCOLOR_II_30: ReadonlyArray<
  readonly [string, string, string, NeocolorLightfastness, NeocolorOpacityClass, number, number]
> = [
  // [code, name, hex, lightfastness, opacity, opacityFactor, tintStrength]
  ['001', 'White', '#FFFFFF', 3, 'opaque', 0.96, 0.85],
  ['003', 'Light Grey', '#D3D3D3', 3, 'opaque', 0.92, 0.82],
  ['005', 'Grey', '#808080', 2, 'opaque', 0.90, 1.05],
  ['009', 'Black', '#222222', 3, 'opaque', 0.95, 2.1],
  ['010', 'Yellow', '#FFE000', 3, 'semi-opaque', 0.78, 0.62],
  ['030', 'Orange', '#F68127', 2, 'semi-opaque', 0.76, 0.95],
  ['035', 'Ochre', '#DA9544', 1, 'opaque', 0.88, 0.78],
  ['049', 'Raw Umber', '#6F4A2E', 2, 'opaque', 0.88, 1.2],
  ['051', 'Salmon', '#F49983', 3, 'opaque', 0.88, 0.72],
  ['059', 'Brown', '#6E473B', 2, 'opaque', 0.90, 1.25],
  ['060', 'Vermilion', '#EB4027', 3, 'semi-opaque', 0.80, 1.18],
  ['065', 'Russet', '#9E472A', 1, 'opaque', 0.88, 1.15],
  ['070', 'Scarlet', '#E2242A', 3, 'semi-opaque', 0.76, 1.32],
  ['080', 'Carmine', '#CC264D', 1, 'semi-transparent', 0.60, 1.48],
  ['081', 'Pink', '#E87A90', 2, 'opaque', 0.86, 0.76],
  ['090', 'Purple', '#7B3F93', 3, 'semi-transparent', 0.62, 1.42],
  ['110', 'Lilac', '#B388CE', 1, 'opaque', 0.86, 0.78],
  ['120', 'Violet', '#433E9B', 1, 'semi-transparent', 0.60, 1.48],
  ['131', 'Periwinkle Blue', '#7B88C3', 1, 'opaque', 0.86, 0.84],
  ['140', 'Ultramarine', '#24499A', 3, 'semi-transparent', 0.62, 1.45],
  ['159', 'Prussian Blue', '#18355E', 3, 'semi-transparent', 0.56, 1.95],
  ['160', 'Cobalt Blue', '#1E72B9', 3, 'semi-opaque', 0.74, 1.35],
  ['161', 'Light Blue', '#59B9EA', 3, 'opaque', 0.86, 0.85],
  ['171', 'Turquoise Blue', '#0097A9', 2, 'semi-transparent', 0.64, 1.55],
  ['180', 'Malachite Green', '#00855A', 3, 'semi-transparent', 0.64, 1.58],
  ['210', 'Emerald Green', '#00965E', 2, 'semi-transparent', 0.66, 1.48],
  ['230', 'Yellow Green', '#8CC63F', 2, 'semi-opaque', 0.78, 0.78],
  ['240', 'Lemon Yellow', '#FFED00', 3, 'semi-opaque', 0.74, 0.56],
  ['245', 'Light Olive', '#A4B66B', 2, 'opaque', 0.84, 0.80],
  ['249', 'Olive', '#6F743E', 2, 'semi-opaque', 0.82, 1.12],
];

/** Official 30-color Caran d'Ache Neocolor II Assortment Tin (Ref. 7500.330). */
export const NEOCOLOR_II_30_SET: ReadonlyArray<NeocolorStickDefinition> = RAW_NEOCOLOR_II_30.map(
  ([code, name, hex, lightfastness, opacity, opacityFactor, tintStrength]) => {
    const { r, g, b } = hexToRgb(hex);
    const minSetSize: NeocolorSetSize = NEOCOLOR_II_10_CODES.has(code)
      ? 10
      : NEOCOLOR_II_15_CODES.has(code)
        ? 15
        : 30;
    return {
      code,
      name,
      hex,
      r,
      g,
      b,
      lab: rgbToLab(r, g, b),
      lightfastness,
      opacity,
      opacityFactor,
      tintStrength,
      minSetSize,
    };
  }
);

export const NEOCOLOR_II_BY_CODE: ReadonlyMap<string, NeocolorStickDefinition> = new Map(
  NEOCOLOR_II_30_SET.map((st) => [st.code, st])
);

/** Human-readable opacity label for stick tooltips & Mix Lab UI. */
export function describeOpacity(opacity: NeocolorOpacityClass): string {
  if (opacity === 'opaque') return 'Opaque';
  if (opacity === 'semi-opaque') return 'Semi-Opaque';
  return 'Semi-Transparent';
}

/** Format a lightfastness rating (1..3) as visual stars (`★`, `★★`, `★★★`). */
export function formatLightfastnessStars(rating: NeocolorLightfastness): string {
  return rating === 3 ? '★★★' : rating === 2 ? '★★' : '★';
}

/** Human-readable lightfastness description matching Caran d'Ache Blue Wool Scale. */
export function describeLightfastness(rating: NeocolorLightfastness): string {
  if (rating === 3) return '★★★ Excellent (Archival)';
  if (rating === 2) return '★★ Very Good';
  return '★ Good (Fugitive — avoid direct sun)';
}

/** Return the list of Neocolor II codes outside a given physical tin size (for `disabledStickCodes`). */
export function getDisabledCodesForSetSize(size: NeocolorSetSize): string[] {
  if (size === 30) return [];
  const allowed = size === 10 ? NEOCOLOR_II_10_CODES : NEOCOLOR_II_15_CODES;
  return NEOCOLOR_II_30_SET.filter((s) => !allowed.has(s.code)).map((s) => s.code);
}

/** Return the list of Neocolor II codes below a minimum lightfastness rating (`2` or `3`). */
export function getNonArchivalStickCodes(minStars: 2 | 3 = 2): string[] {
  return NEOCOLOR_II_30_SET.filter((s) => s.lightfastness < minStars).map((s) => s.code);
}

export interface NeocolorSetCoverage<T extends StickCoverageItem = StickCoverageItem> {
  setSize: NeocolorSetSize;
  refCode: string;
  label: string;
  coveredSticks: T[];
  singlesToAdd: T[];
  coveredAreaPct: number;
  missingAreaPct: number;
}

export interface NeocolorShoppingReport<T extends StickCoverageItem = StickCoverageItem> {
  sets: Record<NeocolorSetSize, NeocolorSetCoverage<T>>;
  recommended: {
    setSize: NeocolorSetSize;
    refCode: string;
    label: string;
    singlesToAdd: T[];
    summary: string;
  };
  lightfastnessCounts: {
    star1: number;
    star2: number;
    star3: number;
  };
  fugitiveSticks: T[];
  fugitiveAreaPct: number;
}

/**
 * Analyze which official Caran d'Ache Neocolor II box (10, 15, or 30) best covers
 * the sticks used by an artwork, which individual open-stock singles are needed to
 * complete the palette, and the artwork's lightfastness profile.
 */
export function analyzeNeocolorShopping<T extends StickCoverageItem>(
  usedSticks: ReadonlyArray<T>
): NeocolorShoppingReport<T> {
  const totalArea = usedSticks.reduce((acc, s) => acc + Math.max(0, s.coveragePct), 0);
  const normDiv = totalArea > 0 ? totalArea : 1;

  const evalSet = (setSize: NeocolorSetSize): NeocolorSetCoverage<T> => {
    const allowed =
      setSize === 10
        ? NEOCOLOR_II_10_CODES
        : setSize === 15
          ? NEOCOLOR_II_15_CODES
          : null;
    const coveredSticks: T[] = [];
    const singlesToAdd: T[] = [];
    let coveredSum = 0;

    for (const st of usedSticks) {
      if (allowed === null || allowed.has(st.code)) {
        coveredSticks.push(st);
        coveredSum += Math.max(0, st.coveragePct);
      } else {
        singlesToAdd.push(st);
      }
    }

    // Sort missing singles most impactful first
    singlesToAdd.sort((a, b) => b.coveragePct - a.coveragePct);

    const coveredAreaPct =
      totalArea > 0 ? Math.round((coveredSum / normDiv) * 1000) / 10 : 100;
    const missingAreaPct = Math.max(0, Math.round((100 - coveredAreaPct) * 10) / 10);

    return {
      setSize,
      refCode: NEOCOLOR_II_SET_REFS[setSize].ref,
      label: NEOCOLOR_II_SET_REFS[setSize].label,
      coveredSticks,
      singlesToAdd,
      coveredAreaPct,
      missingAreaPct,
    };
  };

  const set10 = evalSet(10);
  const set15 = evalSet(15);
  const set30 = evalSet(30);

  // Recommend the smallest economical box + open-stock singles:
  // Approximate retail economics: Box of 10 ≈ 10 units, Box of 15 ≈ 14.5, Box of 30 ≈ 26, open-stock single ≈ 1.45
  const score = (cov: NeocolorSetCoverage<T>, baseCost: number) =>
    baseCost + cov.singlesToAdd.length * 1.45;

  const candidates: Array<{ cov: NeocolorSetCoverage<T>; cost: number }> = [
    { cov: set10, cost: score(set10, 10) },
    { cov: set15, cost: score(set15, 14.5) },
    { cov: set30, cost: score(set30, 26) },
  ];
  candidates.sort((a, b) => a.cost - b.cost || a.cov.setSize - b.cov.setSize);
  const best = candidates[0].cov;

  const singlesDesc =
    best.singlesToAdd.length === 0
      ? 'covers 100% of sticks'
      : best.singlesToAdd.length <= 3
        ? `+ ${best.singlesToAdd.length} single${best.singlesToAdd.length === 1 ? '' : 's'} (${best.singlesToAdd.map((s) => `${s.code} ${s.name}`).join(', ')})`
        : `+ ${best.singlesToAdd.length} singles`;

  let star1 = 0;
  let star2 = 0;
  let star3 = 0;
  const fugitiveSticks: T[] = [];
  let fugitiveArea = 0;

  for (const st of usedSticks) {
    const lf = st.lightfastness ?? NEOCOLOR_II_BY_CODE.get(st.code)?.lightfastness ?? 2;
    if (lf === 3) star3++;
    else if (lf === 2) star2++;
    else {
      star1++;
      fugitiveSticks.push(st);
      fugitiveArea += Math.max(0, st.coveragePct);
    }
  }
  fugitiveSticks.sort((a, b) => b.coveragePct - a.coveragePct);

  return {
    sets: {
      10: set10,
      15: set15,
      30: set30,
    },
    recommended: {
      setSize: best.setSize,
      refCode: best.refCode,
      label: best.label,
      singlesToAdd: best.singlesToAdd,
      summary: `${best.label} (${best.refCode}) ${singlesDesc}`,
    },
    lightfastnessCounts: { star1, star2, star3 },
    fugitiveSticks,
    fugitiveAreaPct: totalArea > 0 ? Math.round((fugitiveArea / normDiv) * 1000) / 10 : 0,
  };
}
