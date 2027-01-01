/**
 * Caran d'Ache Neocolor II Dry & Wet Swatch Calibration Engine
 *
 * Pure TypeScript module (zero DOM requirement) that reuses the shared
 * fiducial geometry, homography rectification, and lighting-correction pipeline
 * from `calibrationCard.ts` and `scanAlignment.ts`:
 *   1. Generates a printable US Letter / A4 swatch card with 4 corner fiducials,
 *      bare-paper references, neutral gray reference, and paired Dry + Wet
 *      swatch boxes for 10, 15, or 30 Neocolor II sticks.
 *   2. Renders a synthetic distorted/lit test scan so users can validate the
 *      calibration workflow before their physical tin arrives.
 *   3. Ingests a flatbed scan or phone photo of the swatched card on the user's
 *      actual paper, normalizes illumination, skips blank/unswatched cells, and
 *      outputs a `NeocolorCalibrationProfile` with dry & wet sRGB/CIELAB values.
 */
import { hexToRgb, rgbToHex, rgbToLab } from './colorMath';
import {
  CARD_PAPER_SIZES,
  type CalibrationCardLayout,
  type CardPaperSizeId,
  type CardPatch,
  type FiducialMark,
} from './calibrationCard';
import {
  NEOCOLOR_II_10_CODES,
  NEOCOLOR_II_15_CODES,
  NEOCOLOR_II_30_SET,
  NEOCOLOR_II_BY_CODE,
  type NeocolorSetSize,
  type NeocolorStickDefinition,
} from './neocolorCatalog';
import { deriveWetActivatedRgb, type CalibratedStickSwatch } from './pastelTypesAndComposite';
import { buildPdfDocument, type PdfCommand } from './pdfExport';
import {
  computeHomography,
  detectCardFiducials,
  ingestWarpedCard,
  warpCardScanToCanonical,
  warpRgbaHomography,
  type LightingCorrectionModel,
  type Point2D,
} from './scanAlignment';

export interface NeocolorCalibrationProfile {
  id: string;
  name: string;
  paperName: string;
  paperHex: string;
  createdAt: string;
  setSize: NeocolorSetSize;
  /** Calibrated dry & wet swatch measurements keyed by 3-digit Neocolor II code. */
  entries: Record<string, CalibratedStickSwatch>;
}

export interface NeocolorCalibrationCardConfig {
  paperSize: Extract<CardPaperSizeId, 'letter' | 'a4'>;
  setSize: NeocolorSetSize;
  paperHex?: string;
  title?: string;
}

export interface NeocolorCalibrationLayout {
  cardLayout: CalibrationCardLayout;
  setSize: NeocolorSetSize;
  sticks: NeocolorStickDefinition[];
  /** Lookup from patchNumber -> { stickCode, variant: 'dry' | 'wet' } */
  patchLookup: Record<number, { code: string; variant: 'dry' | 'wet' }>;
}

function getSticksForSetSize(setSize: NeocolorSetSize): NeocolorStickDefinition[] {
  if (setSize === 10) {
    return NEOCOLOR_II_30_SET.filter((s) => NEOCOLOR_II_10_CODES.has(s.code));
  }
  if (setSize === 15) {
    return NEOCOLOR_II_30_SET.filter((s) => NEOCOLOR_II_15_CODES.has(s.code));
  }
  return [...NEOCOLOR_II_30_SET];
}

/**
 * Build a deterministic printable calibration sheet layout for Caran d'Ache Neocolor II
 * with paired Dry (left) and Wet (right) swatch boxes for every stick in the selected tin.
 */
export function buildNeocolorCalibrationLayout(
  config: NeocolorCalibrationCardConfig = { paperSize: 'letter', setSize: 30 }
): NeocolorCalibrationLayout {
  const paperSpec = CARD_PAPER_SIZES[config.paperSize] ?? CARD_PAPER_SIZES.letter;
  const widthMm = paperSpec.widthMm;
  const heightMm = paperSpec.heightMm;
  const paperHex = config.paperHex ?? '#f5f1e8';
  const sticks = getSticksForSetSize(config.setSize);

  const marginMm = 12;
  const markSizeMm = 11;
  const halfMark = markSizeMm / 2;

  // Same 4 asymmetric corner fiducials as calibrationCard.ts so detectCardFiducials works directly
  const marks: FiducialMark[] = [
    { corner: 'tl', cxMm: marginMm + halfMark, cyMm: marginMm + halfMark, sizeMm: markSizeMm, innerStyle: 'solid-large' },
    { corner: 'tr', cxMm: widthMm - marginMm - halfMark, cyMm: marginMm + halfMark, sizeMm: markSizeMm, innerStyle: 'ring-small' },
    { corner: 'br', cxMm: widthMm - marginMm - halfMark, cyMm: heightMm - marginMm - halfMark, sizeMm: markSizeMm, innerStyle: 'bar-h' },
    { corner: 'bl', cxMm: marginMm + halfMark, cyMm: heightMm - marginMm - halfMark, sizeMm: markSizeMm, innerStyle: 'bar-v' },
  ];

  const contentLeft = marginMm + markSizeMm + 5;
  const contentRight = widthMm - marginMm - markSizeMm - 5;
  const contentTop = marginMm + markSizeMm + 12;
  const contentBottom = heightMm - marginMm - markSizeMm - 6;
  const availW = Math.max(80, contentRight - contentLeft);
  const availH = Math.max(120, contentBottom - contentTop);

  const patches: CardPatch[] = [];
  const patchLookup: Record<number, { code: string; variant: 'dry' | 'wet' }> = {};
  let patchNumber = 1;

  // Top reference row: P1 (Paper Left), G0 (50% Gray), P2 (Paper Right)
  const refH = 12;
  const refW = 14;
  const refY = contentTop;
  patches.push(
    {
      patchNumber: patchNumber++,
      code: 'P1',
      label: 'Paper L',
      kind: 'paper',
      xMm: Math.round(contentLeft * 100) / 100,
      yMm: refY,
      wMm: refW,
      hMm: refH,
      inkRatio: 0,
      previewHex: paperHex,
    },
    {
      patchNumber: patchNumber++,
      code: 'G0',
      label: '50% Gray',
      kind: 'gray-ref',
      xMm: Math.round((contentLeft + (availW - refW) / 2) * 100) / 100,
      yMm: refY,
      wMm: refW,
      hMm: refH,
      inkRatio: 0,
      previewHex: '#808080',
    },
    {
      patchNumber: patchNumber++,
      code: 'P2',
      label: 'Paper R',
      kind: 'paper',
      xMm: Math.round((contentRight - refW) * 100) / 100,
      yMm: refY,
      wMm: refW,
      hMm: refH,
      inkRatio: 0,
      previewHex: paperHex,
    }
  );

  // Bottom bare-paper corners P3 & P4 for planar uneven-lighting estimation
  const bottomRefH = 10;
  const bottomRefW = 12;
  const bottomRefY = Math.round((contentBottom - bottomRefH) * 100) / 100;

  // Stick grid between top refs and bottom refs
  const gridTop = refY + refH + 8;
  const gridBottom = bottomRefY - 6;
  const gridAvailH = Math.max(80, gridBottom - gridTop);

  const cols = config.setSize === 10 ? 2 : config.setSize === 15 ? 3 : 5;
  const rows = Math.ceil(sticks.length / cols);
  const cellGapX = config.setSize === 30 ? 4.5 : 8;
  const cellGapY = config.setSize === 30 ? 5.5 : 8;
  const pairInnerGap = 1.6;
  const labelAllowance = 5.5;

  const cellW = (availW - cellGapX * (cols - 1)) / cols;
  const cellH = (gridAvailH - cellGapY * (rows - 1)) / rows;
  const boxW = Math.max(8, Math.floor(((cellW - pairInnerGap) / 2) * 10) / 10);
  const boxH = Math.max(8, Math.min(20, Math.floor((cellH - labelAllowance) * 10) / 10));

  sticks.forEach((st, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cellX = contentLeft + col * (cellW + cellGapX);
    const cellY = gridTop + row * (cellH + cellGapY);
    const pairW = boxW * 2 + pairInnerGap;
    const startX = cellX + (cellW - pairW) / 2;

    const [wr, wg, wb] = deriveWetActivatedRgb(st.r, st.g, st.b);
    const wetPreviewHex = rgbToHex(wr, wg, wb);

    const dryNum = patchNumber++;
    patches.push({
      patchNumber: dryNum,
      code: `${st.code}D`,
      label: `${st.code} ${st.name.slice(0, 10)} Dry`,
      kind: 'solid',
      xMm: Math.round(startX * 100) / 100,
      yMm: Math.round(cellY * 100) / 100,
      wMm: boxW,
      hMm: boxH,
      primaryInkId: st.code,
      inkRatio: 1,
      previewHex: st.hex,
    });
    patchLookup[dryNum] = { code: st.code, variant: 'dry' };

    const wetNum = patchNumber++;
    patches.push({
      patchNumber: wetNum,
      code: `${st.code}W`,
      label: `${st.code} Wet`,
      kind: 'tint',
      xMm: Math.round((startX + boxW + pairInnerGap) * 100) / 100,
      yMm: Math.round(cellY * 100) / 100,
      wMm: boxW,
      hMm: boxH,
      primaryInkId: st.code,
      inkRatio: 0.5,
      previewHex: wetPreviewHex,
    });
    patchLookup[wetNum] = { code: st.code, variant: 'wet' };
  });

  // Append bottom paper corners P3 & P4
  patches.push(
    {
      patchNumber: patchNumber++,
      code: 'P3',
      label: 'Paper BL',
      kind: 'paper',
      xMm: Math.round(contentLeft * 100) / 100,
      yMm: bottomRefY,
      wMm: bottomRefW,
      hMm: bottomRefH,
      inkRatio: 0,
      previewHex: paperHex,
    },
    {
      patchNumber: patchNumber++,
      code: 'P4',
      label: 'Paper BR',
      kind: 'paper',
      xMm: Math.round((contentRight - bottomRefW) * 100) / 100,
      yMm: bottomRefY,
      wMm: bottomRefW,
      hMm: bottomRefH,
      inkRatio: 0,
      previewHex: paperHex,
    }
  );

  const cardLayout: CalibrationCardLayout = {
    version: 1,
    title: config.title?.trim() || `Caran d'Ache Neocolor II (${config.setSize}) Dry & Wet Calibration Sheet`,
    widthMm,
    heightMm,
    marginMm,
    mirrored: false,
    carveFriendly: true, // Use fiducial homography directly (skips 6-bit micro-barcode limit)
    paperHex,
    tintSteps: 1,
    includeGrayRef: true,
    inkIds: sticks.map((s) => s.code),
    inkNames: sticks.map((s) => s.name),
    marks,
    patches,
    autoScaled: false,
    effectivePatchMm: Math.min(boxW, boxH),
    maxFitPatchMm: Math.min(boxW, boxH),
    layoutSignature: `NC2-${config.setSize}-${config.paperSize.toUpperCase()}`,
  };

  return {
    cardLayout,
    setSize: config.setSize,
    sticks,
    patchLookup,
  };
}

/** Build a printable physical-mm PDF 1.4 swatch calibration sheet for Neocolor II (Dry & Wet). */
export function buildNeocolorCalibrationPdf(
  layout: NeocolorCalibrationLayout,
  options: { filledPreview?: boolean } = {}
): Uint8Array {
  const { cardLayout, patchLookup } = layout;
  const filled = Boolean(options.filledPreview);

  const cmds: PdfCommand[] = [
    { type: 'rect', xMm: 0, yMm: 0, wMm: cardLayout.widthMm, hMm: cardLayout.heightMm, fill: '#ffffff' },
    {
      type: 'text',
      xMm: cardLayout.widthMm / 2,
      yMm: cardLayout.marginMm + 4.5,
      text: cardLayout.title,
      fontSizePt: 9.5,
      bold: true,
      align: 'center',
      color: '#111111',
    },
    {
      type: 'text',
      xMm: cardLayout.widthMm / 2,
      yMm: cardLayout.marginMm + 8.5,
      text: `${cardLayout.layoutSignature} | Swatch DRY (left) & WET with clean brush (right) on your paper | Leave P1-P4 bare`,
      fontSizePt: 6.2,
      align: 'center',
      color: '#555555',
    },
  ];

  // 4 corner asymmetric fiducials
  for (const m of cardLayout.marks) {
    const x0 = m.cxMm - m.sizeMm / 2;
    const y0 = m.cyMm - m.sizeMm / 2;
    const ringW = m.sizeMm * 0.16;
    const inner = m.sizeMm - 2 * ringW;
    cmds.push({ type: 'rect', xMm: x0, yMm: y0, wMm: m.sizeMm, hMm: m.sizeMm, fill: '#000000' });
    cmds.push({ type: 'rect', xMm: x0 + ringW, yMm: y0 + ringW, wMm: inner, hMm: inner, fill: '#ffffff' });
    if (m.innerStyle === 'solid-large') {
      const c = m.sizeMm * 0.46;
      cmds.push({ type: 'rect', xMm: m.cxMm - c / 2, yMm: m.cyMm - c / 2, wMm: c, hMm: c, fill: '#000000' });
    } else if (m.innerStyle === 'ring-small') {
      const c = m.sizeMm * 0.252;
      cmds.push({ type: 'rect', xMm: m.cxMm - c / 2, yMm: m.cyMm - c / 2, wMm: c, hMm: c, fill: '#000000' });
    } else if (m.innerStyle === 'bar-h') {
      cmds.push({
        type: 'rect',
        xMm: x0 + ringW * 1.4,
        yMm: m.cyMm - m.sizeMm * 0.12,
        wMm: inner - ringW * 0.8,
        hMm: m.sizeMm * 0.24,
        fill: '#000000',
      });
    } else {
      cmds.push({
        type: 'rect',
        xMm: m.cxMm - m.sizeMm * 0.12,
        yMm: y0 + ringW * 1.4,
        wMm: m.sizeMm * 0.24,
        hMm: inner - ringW * 0.8,
        fill: '#000000',
      });
    }
  }

  // Render reference & dry/wet swatch boxes
  for (const p of cardLayout.patches) {
    const meta = patchLookup[p.patchNumber];
    const fillHex = filled
      ? p.previewHex
      : p.kind === 'gray-ref'
        ? '#e5e5e5'
        : '#ffffff';
    cmds.push({
      type: 'rect',
      xMm: p.xMm,
      yMm: p.yMm,
      wMm: p.wMm,
      hMm: p.hMm,
      fill: fillHex,
      stroke: '#222222',
      strokeWidthMm: p.kind === 'paper' ? 0.2 : 0.3,
    });

    if (meta) {
      cmds.push({
        type: 'text',
        xMm: p.xMm + p.wMm / 2,
        yMm: p.yMm + p.hMm + 2.6,
        text: meta.variant === 'dry' ? `${meta.code} DRY` : 'WET',
        fontSizePt: 5.5,
        bold: meta.variant === 'dry',
        align: 'center',
        color: '#222222',
      });
      if (meta.variant === 'dry') {
        const st = NEOCOLOR_II_BY_CODE.get(meta.code);
        if (st) {
          cmds.push({
            type: 'text',
            xMm: p.xMm + p.wMm + 0.8,
            yMm: p.yMm + p.hMm + 4.7,
            text: st.name.slice(0, 14),
            fontSizePt: 5.0,
            align: 'center',
            color: '#555555',
          });
        }
      }
    } else {
      cmds.push({
        type: 'text',
        xMm: p.xMm + p.wMm / 2,
        yMm: p.yMm + p.hMm + 2.6,
        text: `${p.code} ${p.label}`,
        fontSizePt: 5.5,
        align: 'center',
        color: '#444444',
      });
    }
  }

  cmds.push({
    type: 'text',
    xMm: cardLayout.widthMm / 2,
    yMm: cardLayout.heightMm - cardLayout.marginMm + 1.5,
    text: 'Print at 100% scale (or tape onto watercolor/pastel paper and swatch directly). Scan flat at 300 DPI or shoot in even light.',
    fontSizePt: 5.5,
    align: 'center',
    color: '#555555',
  });

  return buildPdfDocument([
    {
      widthMm: cardLayout.widthMm,
      heightMm: cardLayout.heightMm,
      commands: cmds,
    },
  ]);
}

function fillRectRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number
): void {
  const ix0 = Math.max(0, Math.floor(x0));
  const iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(w - 1, Math.ceil(x0 + rw));
  const iy1 = Math.min(h - 1, Math.ceil(y0 + rh));
  for (let y = iy0; y <= iy1; y++) {
    const row = y * w;
    for (let x = ix0; x <= ix1; x++) {
      const i = (row + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
}

export interface SyntheticNeocolorScanOptions {
  /** Pixel width of synthetic scan (default 900). */
  width?: number;
  /** Simulated toned paper hex (default layout paperHex). */
  paperHex?: string;
  /** Apply slight warm lighting cast & perspective tilt to test correction. */
  distort?: boolean;
  /** Optional codes to leave intentionally blank (unswatched) to test partial-set ingestion. */
  unswatchedCodes?: ReadonlyArray<string>;
  /** Optional per-stick ground truth dry/wet RGB overrides for testing exact recovery. */
  groundTruthOverrides?: Record<
    string,
    { dryRgb: [number, number, number]; wetRgb?: [number, number, number] }
  >;
}

/**
 * Generate a realistic synthetic scan of a swatched Neocolor II calibration sheet
 * (with optional perspective tilt & warm lighting cast) so users and automated tests
 * can validate the full scan-fit pipeline without printing.
 */
export function generateSyntheticNeocolorScan(
  layout: NeocolorCalibrationLayout,
  options: SyntheticNeocolorScanOptions = {}
): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  expectedEntries: Record<string, { dryRgb: [number, number, number]; wetRgb: [number, number, number] }>;
} {
  const { cardLayout, patchLookup } = layout;
  const width = options.width ?? 900;
  const height = Math.round(width * (cardLayout.heightMm / cardLayout.widthMm));
  const pxPerMm = width / cardLayout.widthMm;
  const paperRgb = hexToRgb(options.paperHex ?? cardLayout.paperHex);
  const blankSet = new Set(options.unswatchedCodes ?? []);

  const canonical = new Uint8ClampedArray(width * height * 4);
  fillRectRgba(canonical, width, height, 0, 0, width, height, paperRgb.r, paperRgb.g, paperRgb.b);

  // Draw the 4 corner fiducials cleanly
  for (const m of cardLayout.marks) {
    const x0 = (m.cxMm - m.sizeMm / 2) * pxPerMm;
    const y0 = (m.cyMm - m.sizeMm / 2) * pxPerMm;
    const sz = m.sizeMm * pxPerMm;
    const ringW = sz * 0.16;
    const inner = sz - 2 * ringW;
    fillRectRgba(canonical, width, height, x0, y0, sz, sz, 12, 12, 12);
    fillRectRgba(canonical, width, height, x0 + ringW, y0 + ringW, inner, inner, paperRgb.r, paperRgb.g, paperRgb.b);
    if (m.innerStyle === 'solid-large') {
      const c = sz * 0.46;
      fillRectRgba(canonical, width, height, m.cxMm * pxPerMm - c / 2, m.cyMm * pxPerMm - c / 2, c, c, 12, 12, 12);
    } else if (m.innerStyle === 'ring-small') {
      const c = sz * 0.252;
      fillRectRgba(canonical, width, height, m.cxMm * pxPerMm - c / 2, m.cyMm * pxPerMm - c / 2, c, c, 12, 12, 12);
    } else if (m.innerStyle === 'bar-h') {
      fillRectRgba(
        canonical,
        width,
        height,
        x0 + ringW * 1.4,
        m.cyMm * pxPerMm - sz * 0.12,
        inner - ringW * 0.8,
        sz * 0.24,
        12,
        12,
        12
      );
    } else {
      fillRectRgba(
        canonical,
        width,
        height,
        m.cxMm * pxPerMm - sz * 0.12,
        y0 + ringW * 1.4,
        sz * 0.24,
        inner - ringW * 0.8,
        12,
        12,
        12
      );
    }
  }

  const expectedEntries: Record<
    string,
    { dryRgb: [number, number, number]; wetRgb: [number, number, number] }
  > = {};

  for (const p of cardLayout.patches) {
    const px = p.xMm * pxPerMm;
    const py = p.yMm * pxPerMm;
    const pw = p.wMm * pxPerMm;
    const ph = p.hMm * pxPerMm;

    if (p.kind === 'paper') continue;
    if (p.kind === 'gray-ref') {
      fillRectRgba(canonical, width, height, px, py, pw, ph, 128, 128, 128);
      continue;
    }

    const meta = patchLookup[p.patchNumber];
    if (!meta || blankSet.has(meta.code)) continue;

    const def = NEOCOLOR_II_BY_CODE.get(meta.code);
    if (!def) continue;

    const override = options.groundTruthOverrides?.[meta.code];
    // Simulate real paper-tinted dry swatch & richer wet swatch
    const dryRgb: [number, number, number] = override?.dryRgb ?? [
      Math.round(def.r * 0.94 + paperRgb.r * 0.06),
      Math.round(def.g * 0.94 + paperRgb.g * 0.06),
      Math.round(def.b * 0.94 + paperRgb.b * 0.06),
    ];
    const wetRgb: [number, number, number] =
      override?.wetRgb ?? deriveWetActivatedRgb(dryRgb[0], dryRgb[1], dryRgb[2]);

    expectedEntries[meta.code] = { dryRgb, wetRgb };
    const col = meta.variant === 'dry' ? dryRgb : wetRgb;
    fillRectRgba(canonical, width, height, px + 1, py + 1, pw - 2, ph - 2, col[0], col[1], col[2]);
  }

  if (!options.distort) {
    return { rgba: canonical, width, height, expectedEntries };
  }

  // Apply gentle warm cast + subtle brightness falloff + mild perspective tilt
  for (let y = 0; y < height; y++) {
    const v = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const u = x / Math.max(1, width - 1);
      const grad = 0.95 - 0.06 * u - 0.04 * v;
      const i = (y * width + x) * 4;
      canonical[i] = Math.min(255, Math.max(0, Math.round(canonical[i] * grad * 1.03)));
      canonical[i + 1] = Math.min(255, Math.max(0, Math.round(canonical[i + 1] * grad * 1.0)));
      canonical[i + 2] = Math.min(255, Math.max(0, Math.round(canonical[i + 2] * grad * 0.94)));
    }
  }

  const srcPts: Point2D[] = [
    { x: 0, y: 0 },
    { x: width - 1, y: 0 },
    { x: width - 1, y: height - 1 },
    { x: 0, y: height - 1 },
  ];
  const dstPts: Point2D[] = [
    { x: width * 0.025, y: height * 0.018 },
    { x: width * 0.98, y: height * 0.026 },
    { x: width * 0.968, y: height * 0.982 },
    { x: width * 0.015, y: height * 0.972 },
  ];
  const dstToSrc = computeHomography(dstPts, srcPts);
  const warped = dstToSrc
    ? warpRgbaHomography(canonical, width, height, width, height, dstToSrc, [225, 220, 212])
    : canonical;

  return { rgba: warped, width, height, expectedEntries };
}

export interface NeocolorScanIngestionResult {
  ok: boolean;
  error?: string;
  corners: [Point2D, Point2D, Point2D, Point2D] | null;
  confidence: number;
  warpedRgba?: Uint8ClampedArray;
  warpedWidth?: number;
  warpedHeight?: number;
  lighting?: LightingCorrectionModel;
  sampledPaperHex: string;
  entries: Record<string, CalibratedStickSwatch>;
  swatchedCount: number;
  wetSwatchedCount: number;
  skippedBlankCodes: string[];
  warnings: string[];
}

function deltaE76(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const dL = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dL * dL + da * da + db * db);
}

/**
 * Ingest a scanned or photographed Neocolor II Dry & Wet calibration sheet.
 * Automatically detects the 4 corner fiducials (unless `manualCorners` is supplied),
 * warps into canonical card coordinates, corrects uneven illumination via bare-paper
 * & gray references, and extracts calibrated Dry + Wet sRGB/CIELAB entries.
 */
export function ingestNeocolorSwatchScan(
  scanRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  layout: NeocolorCalibrationLayout,
  options: {
    manualCorners?: [Point2D, Point2D, Point2D, Point2D];
    /** Minimum CIELAB ΔE from bare paper to consider a box swatched (default 4.0; 001 White uses stdDev/L*). */
    blankDeltaEThreshold?: number;
    /** Include rectified `warpedRgba` preview buffer in result (default false to avoid retaining ~6 MB). */
    includeWarpedPreview?: boolean;
  } = {}
): NeocolorScanIngestionResult {
  const warnings: string[] = [];
  let corners = options.manualCorners ?? null;
  let confidence = options.manualCorners ? 1.0 : 0;

  if (!corners) {
    const det = detectCardFiducials(scanRgba, width, height);
    corners = det.corners;
    confidence = det.confidence;
    if (det.warnings.length > 0) warnings.push(...det.warnings);
  }

  if (!corners) {
    return {
      ok: false,
      error: 'Could not locate all 4 corner fiducials. Ensure the full sheet and all 4 black corner marks are visible.',
      corners: null,
      confidence: 0,
      sampledPaperHex: layout.cardLayout.paperHex,
      entries: {},
      swatchedCount: 0,
      wetSwatchedCount: 0,
      skippedBlankCodes: [],
      warnings,
    };
  }

  const warped = warpCardScanToCanonical(scanRgba, width, height, layout.cardLayout, corners, 1100);
  if (!warped) {
    return {
      ok: false,
      error: 'Perspective homography failed (degenerate corner geometry).',
      corners,
      confidence,
      sampledPaperHex: layout.cardLayout.paperHex,
      entries: {},
      swatchedCount: 0,
      wetSwatchedCount: 0,
      skippedBlankCodes: [],
      warnings,
    };
  }

  const ingested = ingestWarpedCard(warped.rgba, warped.width, warped.height, layout.cardLayout, {
    whiteStrength: 1.0,
    grayStrength: 0.75,
  });

  if (ingested.lighting.warning) {
    warnings.push(ingested.lighting.warning);
  }

  // Estimate actual bare-paper tone from the raw P1..P4 samples (clamped to realistic paper tones)
  const paperSamples = ingested.samples.filter((s) => s.patch.kind === 'paper');
  let pr = 245;
  let pg = 241;
  let pb = 232;
  if (paperSamples.length > 0) {
    pr = Math.round(paperSamples.reduce((a, s) => a + s.rawRgb[0], 0) / paperSamples.length);
    pg = Math.round(paperSamples.reduce((a, s) => a + s.rawRgb[1], 0) / paperSamples.length);
    pb = Math.round(paperSamples.reduce((a, s) => a + s.rawRgb[2], 0) / paperSamples.length);
  }
  const sampledPaperHex = rgbToHex(pr, pg, pb);
  const paperCorrectedLab =
    paperSamples.length > 0
      ? rgbToLab(
          Math.round(paperSamples.reduce((a, s) => a + s.correctedRgb[0], 0) / paperSamples.length),
          Math.round(paperSamples.reduce((a, s) => a + s.correctedRgb[1], 0) / paperSamples.length),
          Math.round(paperSamples.reduce((a, s) => a + s.correctedRgb[2], 0) / paperSamples.length)
        )
      : rgbToLab(pr, pg, pb);

  const blankThresh = options.blankDeltaEThreshold ?? 4.0;
  const byCode = new Map<
    string,
    {
      dry?: { rgb: [number, number, number]; hex: string; lab: [number, number, number]; stdDev: number };
      wet?: { rgb: [number, number, number]; hex: string; lab: [number, number, number]; stdDev: number };
    }
  >();

  for (const sample of ingested.samples) {
    const meta = layout.patchLookup[sample.patch.patchNumber];
    if (!meta) continue;
    const diffFromPaper = deltaE76(sample.lab, paperCorrectedLab);
    // White stick (001) on white paper can have small ΔE — accept it if bright (L* > 90)
    const isWhiteOnLight = meta.code === '001' && sample.lab[0] > 90;
    if (!isWhiteOnLight && diffFromPaper < blankThresh) {
      continue;
    }

    const bucket = byCode.get(meta.code) ?? {};
    const payload = {
      rgb: sample.correctedRgb,
      hex: sample.correctedHex,
      lab: sample.lab,
      stdDev: sample.stdDev,
    };
    if (meta.variant === 'dry') bucket.dry = payload;
    else bucket.wet = payload;
    byCode.set(meta.code, bucket);
  }

  const entries: Record<string, CalibratedStickSwatch> = {};
  const skippedBlankCodes: string[] = [];
  let wetSwatchedCount = 0;

  for (const st of layout.sticks) {
    const bucket = byCode.get(st.code);
    if (!bucket?.dry) {
      skippedBlankCodes.push(st.code);
      continue;
    }
    if (bucket.wet) wetSwatchedCount++;
    entries[st.code] = {
      code: st.code,
      dryHex: bucket.dry.hex,
      dryRgb: bucket.dry.rgb,
      dryLab: bucket.dry.lab,
      dryStdDev: bucket.dry.stdDev,
      ...(bucket.wet
        ? {
            wetHex: bucket.wet.hex,
            wetRgb: bucket.wet.rgb,
            wetLab: bucket.wet.lab,
            wetStdDev: bucket.wet.stdDev,
          }
        : {}),
    };
  }

  return {
    ok: true,
    corners,
    confidence,
    ...(options.includeWarpedPreview ? { warpedRgba: warped.rgba } : {}),
    warpedWidth: warped.width,
    warpedHeight: warped.height,
    lighting: ingested.lighting,
    sampledPaperHex,
    entries,
    swatchedCount: Object.keys(entries).length,
    wetSwatchedCount,
    skippedBlankCodes,
    warnings,
  };
}
