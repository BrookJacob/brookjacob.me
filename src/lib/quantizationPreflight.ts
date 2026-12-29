/**
 * Quantization Physical Preflight, Ink Batch Estimator & Pass Outline/SVG Exporter
 *
 * Pure TypeScript module adding millimeter-scale gouge/ridge checks,
 * edition ink gram/mL estimation, and lightweight carving-outline / vector SVG
 * pass exports to Quantization Studio.
 */
import {
  computeThinRidgePreflight,
  type CarvingMediumId,
  type FragilityPreflight,
} from './engravingHatching';
import { PAPER_LABEL } from './labels';

export interface PassInkBatchEstimate {
  pass: number;
  hex: string;
  cumulativeCoveragePct: number;
  inkedAreaCm2: number;
  /** Estimated ink mass in grams including slab/brayer waste allowance. */
  estimatedGrams: number;
  /** Estimated ink volume in mL including slab/brayer waste allowance. */
  estimatedMl: number;
}

export interface EditionBatchEstimate {
  printWidthIn: number;
  printHeightIn: number;
  editionSize: number;
  wasteAllowanceGramsPerPass: number;
  totalGrams: number;
  totalMl: number;
  passes: PassInkBatchEstimate[];
}

/**
 * Evaluate minimum carved ridge thickness (in mm) for a given reduction pass mask
 * using exact 2D Euclidean morphological opening.
 */
export function evaluatePassCarvingPreflight(
  labels: Uint8Array,
  width: number,
  height: number,
  passIndex: number,
  printWidthIn: number,
  medium: CarvingMediumId
): FragilityPreflight {
  const mask = new Uint8Array(labels.length);
  for (let p = 0; p < labels.length; p++) {
    mask[p] = labels[p] !== PAPER_LABEL && labels[p] >= passIndex ? 255 : 0;
  }
  return computeThinRidgePreflight(mask, width, height, printWidthIn, medium).preflight;
}

/**
 * Compute estimated ink mass (grams) for a single pass given coverage %, physical print area,
 * edition size, ink density, and fixed slab/brayer waste allowance.
 */
export function computePassBatchGrams(params: {
  totalAreaCm2: number;
  coveragePct: number;
  editionSize: number;
  densityGPerMl?: number;
  wasteAllowanceGrams?: number;
}): number {
  const density = params.densityGPerMl ?? 1.18;
  const wasteGrams = params.wasteAllowanceGrams ?? 4.0;
  const cov = Math.max(0, Math.min(100, params.coveragePct)) / 100;
  const ml = params.totalAreaCm2 * cov * 0.0085 * Math.max(1, params.editionSize);
  return Math.round((ml * density + wasteGrams) * 10) / 10;
}

/**
 * Estimate edition ink consumption (grams & mL) per reduction pass from label coverage.
 * Standard relief ink film deposition is ~0.0085 mL/cm² (~8.5 micron transfer + rag absorption),
 * plus a fixed brayer/slab charge allowance per pass.
 */
export function estimateEditionInkUsage(params: {
  labels: Uint8Array;
  width: number;
  height: number;
  passHexes: string[];
  printWidthIn: number;
  editionSize: number;
  densityGPerMl?: number;
  wasteAllowanceGramsPerPass?: number;
}): EditionBatchEstimate {
  const { labels, width, height, passHexes } = params;
  const printWidthIn = Math.max(1, params.printWidthIn);
  const aspect = width > 0 ? height / width : 1;
  const printHeightIn = printWidthIn * aspect;
  const editionSize = Math.max(1, Math.round(params.editionSize));
  const density = params.densityGPerMl ?? 1.18;
  const wasteGrams = params.wasteAllowanceGramsPerPass ?? 4.0;
  const mlPerCm2 = 0.0085;
  const totalAreaCm2 = printWidthIn * 2.54 * (printHeightIn * 2.54);
  const n = Math.max(1, labels.length);

  const counts = new Uint32Array(passHexes.length);
  for (let p = 0; p < labels.length; p++) {
    const lbl = labels[p];
    if (lbl !== PAPER_LABEL && lbl < passHexes.length) {
      counts[lbl]++;
    }
  }

  // Cumulative reduction coverage: pass i covers all pixels with label >= i
  const passes: PassInkBatchEstimate[] = [];
  let totalGrams = 0;
  let totalMl = 0;

  for (let i = 0; i < passHexes.length; i++) {
    let cumCount = 0;
    for (let j = i; j < passHexes.length; j++) cumCount += counts[j];
    const covPct = (cumCount / n) * 100;
    const inkedAreaCm2 = totalAreaCm2 * (cumCount / n);
    const printMl = inkedAreaCm2 * mlPerCm2 * editionSize;
    const printGrams = printMl * density;
    const estGrams = Math.round((printGrams + wasteGrams) * 10) / 10;
    const estMl = Math.round((estGrams / density) * 10) / 10;

    totalGrams += estGrams;
    totalMl += estMl;

    passes.push({
      pass: i + 1,
      hex: passHexes[i],
      cumulativeCoveragePct: Math.round(covPct * 10) / 10,
      inkedAreaCm2: Math.round(inkedAreaCm2 * 10) / 10,
      estimatedGrams: estGrams,
      estimatedMl: estMl,
    });
  }

  return {
    printWidthIn: Math.round(printWidthIn * 100) / 100,
    printHeightIn: Math.round(printHeightIn * 100) / 100,
    editionSize,
    wasteAllowanceGramsPerPass: wasteGrams,
    totalGrams: Math.round(totalGrams * 10) / 10,
    totalMl: Math.round(totalMl * 10) / 10,
    passes,
  };
}

/**
 * Trace crisp region boundary segments from a label map into a physical-mm Vector SVG
 * for plotter pen drawing, laser scoring, or toner-saving block transfer outlines.
 */
export function buildPassOutlineSvg(params: {
  labels: Uint8Array;
  width: number;
  height: number;
  passIndex: number;
  physicalWidthMm: number;
  mirrored?: boolean;
  includeAllBoundaries?: boolean;
}): string {
  const { labels, width, height, passIndex, physicalWidthMm, mirrored = false, includeAllBoundaries = true } = params;
  if (width <= 0 || height <= 0) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>';
  }
  const mmPerPx = physicalWidthMm / width;
  const physicalHeightMm = height * mmPerPx;
  const fmt = (v: number) => (Math.round(v * 100) / 100).toString();

  const keptAt = (x: number, y: number): boolean => {
    const mx = mirrored ? width - 1 - x : x;
    const v = labels[y * width + mx];
    return v !== PAPER_LABEL && v >= passIndex;
  };
  const labelAt = (x: number, y: number): number => {
    const mx = mirrored ? width - 1 - x : x;
    return labels[y * width + mx];
  };

  // Run-length coalesce horizontal & vertical boundary edges for compact, laser/plotter-friendly SVG paths
  const passEdgeParts: string[] = [];
  const innerEdgeParts: string[] = [];

  // Horizontal edges between row y-1 and y
  for (let y = 1; y < height; y++) {
    let runStart = -1;
    let innerStart = -1;
    for (let x = 0; x <= width; x++) {
      const isPassEdge = x < width && keptAt(x, y) !== keptAt(x, y - 1);
      const isInnerEdge =
        includeAllBoundaries &&
        x < width &&
        !isPassEdge &&
        labelAt(x, y) !== labelAt(x, y - 1);

      if (isPassEdge && runStart === -1) runStart = x;
      if (!isPassEdge && runStart !== -1) {
        passEdgeParts.push(`M${fmt(runStart * mmPerPx)},${fmt(y * mmPerPx)}H${fmt(x * mmPerPx)}`);
        runStart = -1;
      }

      if (isInnerEdge && innerStart === -1) innerStart = x;
      if (!isInnerEdge && innerStart !== -1) {
        innerEdgeParts.push(`M${fmt(innerStart * mmPerPx)},${fmt(y * mmPerPx)}H${fmt(x * mmPerPx)}`);
        innerStart = -1;
      }
    }
  }

  // Vertical edges between col x-1 and x
  for (let x = 1; x < width; x++) {
    let runStart = -1;
    let innerStart = -1;
    for (let y = 0; y <= height; y++) {
      const isPassEdge = y < height && keptAt(x, y) !== keptAt(x - 1, y);
      const isInnerEdge =
        includeAllBoundaries &&
        y < height &&
        !isPassEdge &&
        labelAt(x, y) !== labelAt(x - 1, y);

      if (isPassEdge && runStart === -1) runStart = y;
      if (!isPassEdge && runStart !== -1) {
        passEdgeParts.push(`M${fmt(x * mmPerPx)},${fmt(runStart * mmPerPx)}V${fmt(y * mmPerPx)}`);
        runStart = -1;
      }

      if (isInnerEdge && innerStart === -1) innerStart = y;
      if (!isInnerEdge && innerStart !== -1) {
        innerEdgeParts.push(`M${fmt(x * mmPerPx)},${fmt(innerStart * mmPerPx)}V${fmt(y * mmPerPx)}`);
        innerStart = -1;
      }
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(physicalWidthMm)}mm" height="${fmt(
      physicalHeightMm
    )}mm" viewBox="0 0 ${fmt(physicalWidthMm)} ${fmt(physicalHeightMm)}">`,
    `  <rect x="0" y="0" width="${fmt(physicalWidthMm)}" height="${fmt(
      physicalHeightMm
    )}" fill="#ffffff" />`,
    innerEdgeParts.length > 0
      ? `  <path d="${innerEdgeParts.join('')}" fill="none" stroke="#94a3b8" stroke-width="0.2" stroke-linecap="square" />`
      : '',
    `  <path d="${passEdgeParts.join('')}" fill="none" stroke="#111111" stroke-width="0.35" stroke-linecap="square" />`,
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');
}
