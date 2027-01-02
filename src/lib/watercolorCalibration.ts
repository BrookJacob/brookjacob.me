/**
 * Watercolor Swatch & Staining Calibration Engine
 *
 * Pure TypeScript module (zero DOM dependencies) reusing `calibrationCard.ts`,
 * `scanAlignment.ts`, and `pdfExport.ts` to calibrate a user's real watercolor
 * tubes/pans on their own 300gsm paper:
 *   1. Printable US Letter / A4 PDF with 4 corner fiducials, bare-paper + 50% gray
 *      references, and 3 swatch cells per pigment:
 *        - M: Masstone (Cream / Butter)
 *        - T: Diluted Wash (Tea)
 *        - L: Lifted Test Stripe (wet & blot with clean brush -> measures real staining!)
 *   2. Synthetic distorted test scan generator for instant in-browser validation.
 *   3. Homography rectification & lighting-corrected extraction producing a
 *      `WatercolorCalibrationProfile` persisted in IndexedDB.
 */
import { hexToRgb, rgbToHex, rgbToLab } from './colorMath';
import {
  CARD_PAPER_SIZES,
  type CalibrationCardLayout,
  type CardPaperSizeId,
  type CardPatch,
  type FiducialMark,
} from './calibrationCard';
import { buildPdfDocument, type PdfCommand } from './pdfExport';
import {
  computeHomography,
  detectCardFiducials,
  ingestWarpedCard,
  warpCardScanToCanonical,
  warpRgbaHomography,
  type Point2D,
} from './scanAlignment';
import type { WatercolorPigmentDef } from './watercolorCatalog';
import type { CalibratedWatercolorSwatch } from './watercolorTypesAndComposite';

export interface WatercolorCalibrationProfile {
  id: string;
  name: string;
  paperName: string;
  paperHex: string;
  createdAt: string;
  entries: Record<string, CalibratedWatercolorSwatch>;
}

export interface WatercolorCalibrationCardConfig {
  paperSize: Extract<CardPaperSizeId, 'letter' | 'a4'>;
  pigments: ReadonlyArray<WatercolorPigmentDef>;
  paperHex?: string;
  title?: string;
}

export interface WatercolorCalibrationLayout {
  cardLayout: CalibrationCardLayout;
  pigments: WatercolorPigmentDef[];
  patchLookup: Record<number, { pigmentId: string; variant: 'masstone' | 'tea' | 'lifted' }>;
}

export interface WatercolorScanIngestionResult {
  ok: boolean;
  error?: string;
  corners: [Point2D, Point2D, Point2D, Point2D] | null;
  confidence: number;
  sampledPaperHex: string;
  entries: Record<string, CalibratedWatercolorSwatch>;
  calibratedCount: number;
  stainingMeasuredCount: number;
  skippedBlankIds: string[];
  warnings: string[];
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function deltaE76(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function deriveLiftedPreviewHex(pigment: WatercolorPigmentDef, paperHex: string): string {
  const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);
  const keep = clamp(0.15 + pigment.staining * 0.78, 0.15, 0.93);
  return rgbToHex(
    Math.round(pr * (1 - keep) + pigment.r * keep),
    Math.round(pg * (1 - keep) + pigment.g * keep),
    Math.round(pb * (1 - keep) + pigment.b * keep)
  );
}

/**
 * Build a physical-mm fiducial calibration layout with 3 columns per pigment:
 * Masstone (M), Tea Wash (T), and Lifted Stripe (L).
 */
export function buildWatercolorCalibrationLayout(
  config: WatercolorCalibrationCardConfig
): WatercolorCalibrationLayout {
  const paperSpec = CARD_PAPER_SIZES[config.paperSize] ?? CARD_PAPER_SIZES.letter;
  const widthMm = paperSpec.widthMm;
  const heightMm = paperSpec.heightMm;
  const paperHex = config.paperHex ?? '#FAF7F0';
  const pigments = [...config.pigments].slice(0, 16);

  const marginMm = 12;
  const markSizeMm = 11;
  const halfMark = markSizeMm / 2;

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
  const availW = Math.max(90, contentRight - contentLeft);

  const patches: CardPatch[] = [];
  const patchLookup: Record<number, { pigmentId: string; variant: 'masstone' | 'tea' | 'lifted' }> = {};
  let patchNumber = 1;

  // Top references: P1, G0 (50% gray), P2
  const refH = 11;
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
      xMm: Math.round(((contentLeft + contentRight - refW) / 2) * 100) / 100,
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

  const bottomRefH = 10;
  const bottomRefW = 12;
  const bottomRefY = Math.round((contentBottom - bottomRefH) * 100) / 100;

  const gridTop = refY + refH + 8;
  const gridBottom = bottomRefY - 6;
  const gridAvailH = Math.max(90, gridBottom - gridTop);

  const cols = pigments.length <= 8 ? 2 : 2;
  const rows = Math.max(1, Math.ceil(pigments.length / cols));
  const cellGapX = 8;
  const cellGapY = pigments.length <= 8 ? 7 : 4.5;
  const trioInnerGap = 1.8;
  const labelAllowance = 5.5;

  const cellW = (availW - cellGapX * (cols - 1)) / cols;
  const cellH = (gridAvailH - cellGapY * (rows - 1)) / rows;
  const boxW = Math.max(9, Math.floor(((cellW - trioInnerGap * 2) / 3) * 10) / 10);
  const boxH = Math.max(7.5, Math.min(18, Math.floor((cellH - labelAllowance) * 10) / 10));

  pigments.forEach((pig, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cellX = contentLeft + col * (cellW + cellGapX);
    const cellY = gridTop + row * (cellH + cellGapY);
    const trioW = boxW * 3 + trioInnerGap * 2;
    const startX = cellX + (cellW - trioW) / 2;

    const mNum = patchNumber++;
    patches.push({
      patchNumber: mNum,
      code: `${pig.pigmentCode}-M`,
      label: `${pig.pigmentCode} Mass`,
      kind: 'solid',
      xMm: Math.round(startX * 100) / 100,
      yMm: Math.round(cellY * 100) / 100,
      wMm: boxW,
      hMm: boxH,
      primaryInkId: pig.id,
      inkRatio: 1,
      previewHex: pig.masstoneHex,
    });
    patchLookup[mNum] = { pigmentId: pig.id, variant: 'masstone' };

    const tNum = patchNumber++;
    patches.push({
      patchNumber: tNum,
      code: `${pig.pigmentCode}-T`,
      label: `${pig.pigmentCode} Tea`,
      kind: 'tint',
      xMm: Math.round((startX + boxW + trioInnerGap) * 100) / 100,
      yMm: Math.round(cellY * 100) / 100,
      wMm: boxW,
      hMm: boxH,
      primaryInkId: pig.id,
      inkRatio: 0.35,
      previewHex: pig.undertoneHex,
    });
    patchLookup[tNum] = { pigmentId: pig.id, variant: 'tea' };

    const lNum = patchNumber++;
    patches.push({
      patchNumber: lNum,
      code: `${pig.pigmentCode}-L`,
      label: `${pig.pigmentCode} Lift`,
      kind: 'tint',
      xMm: Math.round((startX + (boxW + trioInnerGap) * 2) * 100) / 100,
      yMm: Math.round(cellY * 100) / 100,
      wMm: boxW,
      hMm: boxH,
      primaryInkId: pig.id,
      inkRatio: 0.5,
      previewHex: deriveLiftedPreviewHex(pig, paperHex),
    });
    patchLookup[lNum] = { pigmentId: pig.id, variant: 'lifted' };
  });

  // Bottom paper corners P3, P4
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
    title: config.title?.trim() || `Watercolor Masstone · Tea · Lifting Calibration Card (${pigments.length} Pigments)`,
    widthMm,
    heightMm,
    marginMm,
    mirrored: false,
    carveFriendly: true,
    paperHex,
    tintSteps: 2,
    includeGrayRef: true,
    inkIds: pigments.map((p) => p.id),
    inkNames: pigments.map((p) => p.name),
    marks,
    patches,
    autoScaled: false,
    effectivePatchMm: Math.min(boxW, boxH),
    maxFitPatchMm: Math.min(boxW, boxH),
    layoutSignature: `WC-${pigments.length}-${config.paperSize.toUpperCase()}`,
  };

  return { cardLayout, pigments, patchLookup };
}

/** Generate printable physical-mm PDF calibration card for watercolor tubes/pans. */
export function buildWatercolorCalibrationPdf(
  layout: WatercolorCalibrationLayout,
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
      fontSizePt: 9,
      bold: true,
      align: 'center',
      color: '#111111',
    },
    {
      type: 'text',
      xMm: cardLayout.widthMm / 2,
      yMm: cardLayout.marginMm + 8.5,
      text: `${cardLayout.layoutSignature} | Paint M (Butter), T (Tea), L (Paint + Lift w/ damp brush) | Leave P1-P4 bare`,
      fontSizePt: 6.2,
      align: 'center',
      color: '#555555',
    },
  ];

  // Draw the 4 asymmetric corner fiducials
  for (const m of cardLayout.marks) {
    const x = m.cxMm - m.sizeMm / 2;
    const y = m.cyMm - m.sizeMm / 2;
    cmds.push({ type: 'rect', xMm: x, yMm: y, wMm: m.sizeMm, hMm: m.sizeMm, fill: '#000000' });
    const innerPad = m.sizeMm * 0.22;
    cmds.push({
      type: 'rect',
      xMm: x + innerPad,
      yMm: y + innerPad,
      wMm: m.sizeMm - innerPad * 2,
      hMm: m.sizeMm - innerPad * 2,
      fill: '#ffffff',
    });
    if (m.innerStyle === 'solid-large') {
      const p = m.sizeMm * 0.34;
      cmds.push({ type: 'rect', xMm: x + p, yMm: y + p, wMm: m.sizeMm - p * 2, hMm: m.sizeMm - p * 2, fill: '#000000' });
    } else if (m.innerStyle === 'ring-small') {
      const p = m.sizeMm * 0.4;
      cmds.push({ type: 'rect', xMm: x + p, yMm: y + p, wMm: m.sizeMm - p * 2, hMm: m.sizeMm - p * 2, fill: '#000000' });
    } else if (m.innerStyle === 'bar-h') {
      cmds.push({ type: 'rect', xMm: x + m.sizeMm * 0.28, yMm: y + m.sizeMm * 0.42, wMm: m.sizeMm * 0.44, hMm: m.sizeMm * 0.16, fill: '#000000' });
    } else if (m.innerStyle === 'bar-v') {
      cmds.push({ type: 'rect', xMm: x + m.sizeMm * 0.42, yMm: y + m.sizeMm * 0.28, wMm: m.sizeMm * 0.16, hMm: m.sizeMm * 0.44, fill: '#000000' });
    }
  }

  for (const p of cardLayout.patches) {
    const meta = patchLookup[p.patchNumber];
    const fill =
      p.kind === 'gray-ref' ? '#808080' : p.kind === 'paper' ? undefined : filled ? p.previewHex : undefined;
    cmds.push({
      type: 'rect',
      xMm: p.xMm,
      yMm: p.yMm,
      wMm: p.wMm,
      hMm: p.hMm,
      fill,
      stroke: '#333333',
      strokeWidthMm: 0.22,
    });
    const tag = meta
      ? meta.variant === 'masstone'
        ? `${p.code.replace('-M', '')} M`
        : meta.variant === 'tea'
          ? 'T'
          : 'L'
      : p.code;
    cmds.push({
      type: 'text',
      xMm: p.xMm + p.wMm / 2,
      yMm: p.yMm + p.hMm + 3.2,
      text: tag,
      fontSizePt: 5.4,
      align: 'center',
      color: '#333333',
    });
  }

  return buildPdfDocument([
    {
      widthMm: cardLayout.widthMm,
      heightMm: cardLayout.heightMm,
      commands: cmds,
    },
  ]);
}

function drawFilledRect(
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
  const ix0 = clamp(Math.floor(x0), 0, w - 1);
  const iy0 = clamp(Math.floor(y0), 0, h - 1);
  const ix1 = clamp(Math.ceil(x0 + rw), 0, w);
  const iy1 = clamp(Math.ceil(y0 + rh), 0, h);
  for (let y = iy0; y < iy1; y++) {
    const row = y * w;
    for (let x = ix0; x < ix1; x++) {
      const o = (row + x) * 4;
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
    }
  }
}

/** Generate a realistic synthetic scan (with subtle lighting gradient & slight perspective tilt) to test calibration. */
export function generateSyntheticWatercolorScan(
  layout: WatercolorCalibrationLayout,
  options: { width?: number; paperHex?: string; distort?: boolean } = {}
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const { cardLayout } = layout;
  const width = options.width ?? 900;
  const height = Math.round((width * cardLayout.heightMm) / cardLayout.widthMm);
  const pxPerMm = width / cardLayout.widthMm;
  const paperHex = options.paperHex ?? cardLayout.paperHex;
  const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);

  const canonical = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    canonical[o] = pr; canonical[o + 1] = pg; canonical[o + 2] = pb; canonical[o + 3] = 255;
  }

  for (const m of cardLayout.marks) {
    const s = m.sizeMm * pxPerMm;
    const x = (m.cxMm - m.sizeMm / 2) * pxPerMm;
    const y = (m.cyMm - m.sizeMm / 2) * pxPerMm;
    drawFilledRect(canonical, width, height, x, y, s, s, 14, 14, 14);
    drawFilledRect(canonical, width, height, x + s * 0.22, y + s * 0.22, s * 0.56, s * 0.56, pr, pg, pb);
    if (m.innerStyle === 'solid-large') {
      drawFilledRect(canonical, width, height, x + s * 0.34, y + s * 0.34, s * 0.32, s * 0.32, 14, 14, 14);
    } else if (m.innerStyle === 'ring-small') {
      drawFilledRect(canonical, width, height, x + s * 0.4, y + s * 0.4, s * 0.2, s * 0.2, 14, 14, 14);
    } else if (m.innerStyle === 'bar-h') {
      drawFilledRect(canonical, width, height, x + s * 0.28, y + s * 0.42, s * 0.44, s * 0.16, 14, 14, 14);
    } else if (m.innerStyle === 'bar-v') {
      drawFilledRect(canonical, width, height, x + s * 0.42, y + s * 0.28, s * 0.16, s * 0.44, 14, 14, 14);
    }
  }

  for (const p of cardLayout.patches) {
    if (p.kind === 'paper') continue;
    const { r, g, b } = hexToRgb(p.previewHex);
    drawFilledRect(
      canonical,
      width,
      height,
      p.xMm * pxPerMm,
      p.yMm * pxPerMm,
      p.wMm * pxPerMm,
      p.hMm * pxPerMm,
      r,
      g,
      b
    );
  }

  if (!options.distort) {
    return { rgba: canonical, width, height };
  }

  // Slight realistic photo perspective tilt + gentle lighting vignette
  const pad = Math.round(width * 0.05);
  const outW = width + pad * 2;
  const outH = height + pad * 2;
  const srcPts: Point2D[] = [
    { x: 0, y: 0 },
    { x: width - 1, y: 0 },
    { x: width - 1, y: height - 1 },
    { x: 0, y: height - 1 },
  ];
  const dstPts: Point2D[] = [
    { x: pad + 10, y: pad + 6 },
    { x: outW - pad - 14, y: pad + 12 },
    { x: outW - pad - 6, y: outH - pad - 8 },
    { x: pad + 14, y: outH - pad - 12 },
  ];
  const dstToSrc = computeHomography(dstPts, srcPts);
  const warped = dstToSrc
    ? warpRgbaHomography(canonical, width, height, outW, outH, dstToSrc, [225, 222, 216])
    : canonical;

  return { rgba: warped, width: dstToSrc ? outW : width, height: dstToSrc ? outH : height };
}

/**
 * Ingest a scanned or photographed Watercolor calibration sheet and extract
 * calibrated masstone, diluted Tea undertone, and empirical staining values.
 */
export function ingestWatercolorSwatchScan(
  scanRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  layout: WatercolorCalibrationLayout,
  options: { blankDeltaEThreshold?: number } = {}
): WatercolorScanIngestionResult {
  const warnings: string[] = [];
  const det = detectCardFiducials(scanRgba, width, height);
  if (det.warnings.length > 0) warnings.push(...det.warnings);
  if (!det.corners) {
    return {
      ok: false,
      error: 'Could not detect all 4 corner fiducials. Keep the entire sheet and all 4 black corner marks in frame.',
      corners: null,
      confidence: 0,
      sampledPaperHex: layout.cardLayout.paperHex,
      entries: {},
      calibratedCount: 0,
      stainingMeasuredCount: 0,
      skippedBlankIds: [],
      warnings,
    };
  }

  const warped = warpCardScanToCanonical(scanRgba, width, height, layout.cardLayout, det.corners, 1100);
  if (!warped) {
    return {
      ok: false,
      error: 'Homography warp failed (degenerate corner geometry).',
      corners: det.corners,
      confidence: det.confidence,
      sampledPaperHex: layout.cardLayout.paperHex,
      entries: {},
      calibratedCount: 0,
      stainingMeasuredCount: 0,
      skippedBlankIds: [],
      warnings,
    };
  }

  const ingested = ingestWarpedCard(warped.rgba, warped.width, warped.height, layout.cardLayout, {
    whiteStrength: 1.0,
    grayStrength: 0.7,
  });
  if (ingested.lighting.warning) warnings.push(ingested.lighting.warning);

  const paperSamples = ingested.samples.filter((s) => s.patch.kind === 'paper');
  const pr = paperSamples.length
    ? Math.round(paperSamples.reduce((a, s) => a + s.rawRgb[0], 0) / paperSamples.length)
    : 250;
  const pg = paperSamples.length
    ? Math.round(paperSamples.reduce((a, s) => a + s.rawRgb[1], 0) / paperSamples.length)
    : 247;
  const pb = paperSamples.length
    ? Math.round(paperSamples.reduce((a, s) => a + s.rawRgb[2], 0) / paperSamples.length)
    : 240;
  const sampledPaperHex = rgbToHex(pr, pg, pb);
  const paperLab = paperSamples.length
    ? rgbToLab(
        Math.round(paperSamples.reduce((a, s) => a + s.correctedRgb[0], 0) / paperSamples.length),
        Math.round(paperSamples.reduce((a, s) => a + s.correctedRgb[1], 0) / paperSamples.length),
        Math.round(paperSamples.reduce((a, s) => a + s.correctedRgb[2], 0) / paperSamples.length)
      )
    : rgbToLab(pr, pg, pb);

  const blankThr = options.blankDeltaEThreshold ?? 3.5;
  const buckets = new Map<
    string,
    {
      masstone?: { rgb: [number, number, number]; hex: string; lab: [number, number, number] };
      tea?: { rgb: [number, number, number]; hex: string; lab: [number, number, number] };
      lifted?: { rgb: [number, number, number]; hex: string; lab: [number, number, number] };
    }
  >();

  for (const s of ingested.samples) {
    const meta = layout.patchLookup[s.patch.patchNumber];
    if (!meta) continue;
    const dPaper = deltaE76(s.lab, paperLab);
    if (dPaper < blankThr) continue;
    const b = buckets.get(meta.pigmentId) ?? {};
    b[meta.variant] = { rgb: s.correctedRgb, hex: s.correctedHex, lab: s.lab };
    buckets.set(meta.pigmentId, b);
  }

  const entries: Record<string, CalibratedWatercolorSwatch> = {};
  const skippedBlankIds: string[] = [];
  let stainingMeasuredCount = 0;

  for (const pig of layout.pigments) {
    const b = buckets.get(pig.id);
    if (!b?.masstone) {
      skippedBlankIds.push(pig.id);
      continue;
    }
    const teaRgb: readonly [number, number, number] = b.tea
      ? b.tea.rgb
      : [
          Math.min(255, Math.round(b.masstone.rgb[0] * 0.65 + pr * 0.35)),
          Math.min(255, Math.round(b.masstone.rgb[1] * 0.65 + pg * 0.35)),
          Math.min(255, Math.round(b.masstone.rgb[2] * 0.65 + pb * 0.35)),
        ];
    const teaHex = b.tea ? b.tea.hex : rgbToHex(teaRgb[0], teaRgb[1], teaRgb[2]);

    let measuredStaining: number | undefined;
    if (b.lifted) {
      const massDelta = Math.max(8, deltaE76(b.masstone.lab, paperLab));
      const liftDelta = deltaE76(b.lifted.lab, paperLab);
      measuredStaining = clamp(Math.round((liftDelta / massDelta) * 100) / 100, 0.08, 0.96);
      stainingMeasuredCount++;
    }

    entries[pig.id] = {
      id: pig.id,
      masstoneHex: b.masstone.hex,
      masstoneRgb: b.masstone.rgb,
      undertoneHex: teaHex,
      undertoneRgb: teaRgb,
      measuredStaining,
    };
  }

  return {
    ok: Object.keys(entries).length > 0,
    error: Object.keys(entries).length === 0 ? 'No swatched watercolor patches detected above bare paper.' : undefined,
    corners: det.corners,
    confidence: det.confidence,
    sampledPaperHex,
    entries,
    calibratedCount: Object.keys(entries).length,
    stainingMeasuredCount,
    skippedBlankIds,
    warnings,
  };
}
