/**
 * Calibration Test Card Layout, SVG/PDF/PNG Exporter & Synthetic Scan Generator
 *
 * Pure geometry and rendering module (zero DOM requirement) shared between:
 *   - Printable calibration cards (PDF, SVG, DPI-tagged PNG)
 *   - Automatic scan ingestion (known patch & fiducial coordinates in mm)
 *   - Synthetic distorted test-card generator (lets users test the full pipeline
 *     without printing or scanning a single sheet)
 */
import { rgbToHex } from './colorMath';
import {
  SPECTRUM_BANDS,
  blendKubelkaMunkKS,
  hexToSpectrum,
  mixKubelkaMunkKS,
  spectrumToSrgbBytes,
} from './inkBlending';
import type { InkRecord } from './inkLibrary';
import { DEFAULT_PAPER_HEX } from './overprint';
import { buildPdfDocument, type PdfCommand } from './pdfExport';

export type CardPaperSizeId = 'letter' | 'a4' | 'tabloid' | 'a3' | 'half-letter' | 'custom';

export interface CardPaperSize {
  id: CardPaperSizeId;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const CARD_PAPER_SIZES: Record<CardPaperSizeId, CardPaperSize> = {
  letter: { id: 'letter', label: 'Letter (8.5 × 11 in)', widthMm: 215.9, heightMm: 279.4 },
  a4: { id: 'a4', label: 'A4 (210 × 297 mm)', widthMm: 210, heightMm: 297 },
  tabloid: { id: 'tabloid', label: 'Tabloid (11 × 17 in)', widthMm: 279.4, heightMm: 431.8 },
  a3: { id: 'a3', label: 'A3 (297 × 420 mm)', widthMm: 297, heightMm: 420 },
  'half-letter': { id: 'half-letter', label: 'Half Letter (5.5 × 8.5 in)', widthMm: 139.7, heightMm: 215.9 },
  custom: { id: 'custom', label: 'Custom (mm)', widthMm: 210, heightMm: 297 },
};

export type CornerId = 'tl' | 'tr' | 'br' | 'bl';

export interface FiducialMark {
  corner: CornerId;
  /** Center X in mm */
  cxMm: number;
  /** Center Y in mm */
  cyMm: number;
  /** Outer black square width in mm */
  sizeMm: number;
  /** Asymmetric marker dot/ratio signature: TL is largest inner-solid square for orientation */
  innerStyle: 'solid-large' | 'ring-small' | 'bar-h' | 'bar-v';
}

export type CardPatchKind = 'paper' | 'gray-ref' | 'solid' | 'tint' | 'overprint';

export interface CardPatch {
  /** Stable integer index encoded in the patch ID micro-strip (1..63) */
  patchNumber: number;
  /** Short human-readable code (e.g. P0, G0, S1, T1.1, O1>2) */
  code: string;
  label: string;
  kind: CardPatchKind;
  /** Top-left X in mm (already mirrored if layout.mirrored === true) */
  xMm: number;
  /** Top-left Y in mm */
  yMm: number;
  wMm: number;
  hMm: number;
  /** Bottom ink ID (for solid, tint, overprint) */
  primaryInkId?: string;
  /** Overprint top ink ID (second pass printed on top of primaryInkId) */
  secondaryInkId?: string;
  /** Ink fraction when extended with transparent base (1.0 = solid, 0.25 = 1:3 tint) */
  inkRatio: number;
  /** Expected nominal preview hex (computed from K/S or bare paper) */
  previewHex: string;
}

export interface CalibrationCardConfig {
  paperSize: CardPaperSizeId;
  customWidthMm?: number;
  customHeightMm?: number;
  /** Printable inks (non-extender) to include on the card */
  inks: InkRecord[];
  /** Optional extender/transparent base record used for tint predictions */
  extender?: InkRecord;
  /** Number of tint steps between 100% and 0% (default 3 => 75%, 50%, 25% ink) */
  tintSteps: number;
  /** Target patch square size in mm (auto-scales down if card overflows paper) */
  patchSizeMm: number;
  /** Gap between patches in mm */
  gapMm: number;
  /** Include a dedicated neutral gray reference slot */
  includeGrayRef: boolean;
  /** Horizontal mirror layout for block carving */
  mirrored: boolean;
  /** Carve-friendly simplified layout (larger patches, minimal labels, thick borders) */
  carveFriendly: boolean;
  /** Paper color hex for swatch simulation preview */
  paperHex?: string;
  /** Optional card title */
  title?: string;
}

export interface CalibrationCardLayout {
  version: 1;
  title: string;
  widthMm: number;
  heightMm: number;
  marginMm: number;
  mirrored: boolean;
  carveFriendly: boolean;
  paperHex: string;
  tintSteps: number;
  includeGrayRef: boolean;
  inkIds: string[];
  inkNames: string[];
  extenderId?: string;
  marks: FiducialMark[];
  patches: CardPatch[];
  /** Whether patch size had to shrink to fit the chosen paper */
  autoScaled: boolean;
  effectivePatchMm: number;
  /** Maximum patch size in mm that fits on the selected paper with current inks & gap */
  maxFitPatchMm: number;
  /** Serialized layout hash / fingerprint for matching scans back to card config */
  layoutSignature: string;
}

/** Encode an integer patch number (0..63) into an 8-bit micro-barcode [1, b5..b0, parity]. */
export function encodePatchIdBits(patchNumber: number): number[] {
  const n = Math.max(0, Math.min(63, Math.round(patchNumber)));
  const bits = [1]; // start guard bit
  let ones = 0;
  for (let b = 5; b >= 0; b--) {
    const bit = (n >> b) & 1;
    bits.push(bit);
    ones += bit;
  }
  bits.push(ones % 2); // even parity bit
  return bits;
}

/** Decode an 8-bit micro-barcode back to a patch number, or null if guard/parity fails. */
export function decodePatchIdBits(bits: ReadonlyArray<number>): number | null {
  if (bits.length !== 8 || bits[0] !== 1) return null;
  let val = 0;
  let ones = 0;
  for (let i = 1; i <= 6; i++) {
    const bit = bits[i] ? 1 : 0;
    val = (val << 1) | bit;
    ones += bit;
  }
  if ((ones % 2) !== (bits[7] ? 1 : 0)) return null;
  return val;
}

/** Predict RGB hex of a patch using the K/S spectra of the configured inks. */
export function predictPatchHex(
  paperHex: string,
  kind: CardPatchKind,
  primary?: InkRecord,
  secondary?: InkRecord,
  extender?: InkRecord,
  inkRatio = 1.0
): string {
  if (kind === 'paper') return paperHex;
  if (kind === 'gray-ref') return '#808080';

  const paperSpec = hexToSpectrum(paperHex);
  const extK = extender?.kSpectrum ?? new Array(SPECTRUM_BANDS).fill(0.008);
  const extS = extender?.sSpectrum ?? new Array(SPECTRUM_BANDS).fill(0.02);

  if (!primary) return paperHex;

  if (kind === 'solid') {
    const out = blendKubelkaMunkKS(paperSpec, primary.kSpectrum, primary.sSpectrum, 1.0);
    const [r, g, b] = spectrumToSrgbBytes(out);
    return rgbToHex(r, g, b);
  }

  if (kind === 'tint') {
    const tintW = Math.max(0.05, primary.tintStrength ?? 1.0);
    const mixed = mixKubelkaMunkKS([
      { k: primary.kSpectrum, s: primary.sSpectrum, weight: inkRatio * tintW },
      { k: extK, s: extS, weight: Math.max(0, 1 - inkRatio) },
    ]);
    const out = blendKubelkaMunkKS(paperSpec, mixed.k, mixed.s, 1.0);
    const [r, g, b] = spectrumToSrgbBytes(out);
    return rgbToHex(r, g, b);
  }

  // Overprint: primary printed first (bottom), secondary printed second (top)
  const afterFirst = blendKubelkaMunkKS(paperSpec, primary.kSpectrum, primary.sSpectrum, 1.0);
  if (!secondary) {
    const [r, g, b] = spectrumToSrgbBytes(afterFirst);
    return rgbToHex(r, g, b);
  }
  const afterSecond = blendKubelkaMunkKS(afterFirst, secondary.kSpectrum, secondary.sSpectrum, 1.0);
  const [r, g, b] = spectrumToSrgbBytes(afterSecond);
  return rgbToHex(r, g, b);
}

function buildLayoutSignature(
  widthMm: number,
  heightMm: number,
  inkIds: string[],
  tintSteps: number,
  mirrored: boolean,
  includeGrayRef: boolean
): string {
  const raw = `${widthMm.toFixed(1)}x${heightMm.toFixed(1)}|${inkIds.join(',')}|t${tintSteps}|m${
    mirrored ? 1 : 0
  }|g${includeGrayRef ? 1 : 0}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `CC-${h.toString(16).toUpperCase().padStart(8, '0')}`;
}

/**
 * Compute exact physical geometry (in mm) for a calibration card.
 * Uses 4 asymmetric corner registration marks for unambiguous homography recovery.
 */
export function buildCalibrationCardLayout(config: CalibrationCardConfig): CalibrationCardLayout {
  const paper = CARD_PAPER_SIZES[config.paperSize];
  const widthMm =
    config.paperSize === 'custom'
      ? Math.max(100, config.customWidthMm ?? paper.widthMm)
      : paper.widthMm;
  const heightMm =
    config.paperSize === 'custom'
      ? Math.max(120, config.customHeightMm ?? paper.heightMm)
      : paper.heightMm;

  const inks = config.inks.filter((i) => !i.isExtender).slice(0, 8);
  const tintSteps = Math.max(0, Math.min(5, Math.round(config.tintSteps)));
  const paperHex = config.paperHex ?? DEFAULT_PAPER_HEX;
  const carve = config.carveFriendly;
  const mirrored = config.mirrored;

  const marginMm = carve ? 14 : 11;
  const markSizeMm = carve ? 13 : 10;
  const halfMark = markSizeMm / 2;

  // Fiducial centers at fixed symmetric inset from page edges
  const marks: FiducialMark[] = [
    { corner: 'tl', cxMm: marginMm + halfMark, cyMm: marginMm + halfMark, sizeMm: markSizeMm, innerStyle: 'solid-large' },
    { corner: 'tr', cxMm: widthMm - marginMm - halfMark, cyMm: marginMm + halfMark, sizeMm: markSizeMm, innerStyle: 'ring-small' },
    { corner: 'br', cxMm: widthMm - marginMm - halfMark, cyMm: heightMm - marginMm - halfMark, sizeMm: markSizeMm, innerStyle: 'bar-h' },
    { corner: 'bl', cxMm: marginMm + halfMark, cyMm: heightMm - marginMm - halfMark, sizeMm: markSizeMm, innerStyle: 'bar-v' },
  ];

  // Safe inner content area between marks + header/footer space
  const contentLeft = marginMm + markSizeMm + 5;
  const contentRight = widthMm - marginMm - markSizeMm - 5;
  const contentTop = marginMm + markSizeMm + (carve ? 8 : 11);
  const contentBottom = heightMm - marginMm - markSizeMm - 6;
  const availW = Math.max(40, contentRight - contentLeft);
  const availH = Math.max(50, contentBottom - contentTop);

  // Build logical patch specs organized into readable rows:
  // Row group 1: Bare paper white references (2+ corners for gradient correction) + optional gray ref
  // Row group 2: Solid + tint ladder per ink
  // Row group 3: Ordered overprint matrix (A under B, and B under A)
  interface RawSpec {
    code: string;
    label: string;
    kind: CardPatchKind;
    primary?: InkRecord;
    secondary?: InkRecord;
    inkRatio: number;
  }

  const refRow: RawSpec[] = [
    { code: 'P1', label: 'Paper L', kind: 'paper', inkRatio: 0 },
    ...(config.includeGrayRef
      ? [{ code: 'G0', label: '50% Gray', kind: 'gray-ref' as CardPatchKind, inkRatio: 0 }]
      : []),
    { code: 'P2', label: 'Paper R', kind: 'paper', inkRatio: 0 },
  ];

  const inkRows: RawSpec[][] = inks.map((ink, idx) => {
    const row: RawSpec[] = [
      { code: `S${idx + 1}`, label: `${ink.name.slice(0, 8)} 100%`, kind: 'solid', primary: ink, inkRatio: 1.0 },
    ];
    for (let t = 1; t <= tintSteps; t++) {
      const ratio = Math.round(((tintSteps + 1 - t) / (tintSteps + 1)) * 100) / 100;
      row.push({
        code: `T${idx + 1}.${t}`,
        label: `${Math.round(ratio * 100)}%`,
        kind: 'tint',
        primary: ink,
        inkRatio: ratio,
      });
    }
    return row;
  });

  const overprintSpecs: RawSpec[] = [];
  for (let i = 0; i < inks.length; i++) {
    for (let j = 0; j < inks.length; j++) {
      if (i === j) continue;
      overprintSpecs.push({
        code: `O${i + 1}>${j + 1}`,
        label: `${i + 1}→${j + 1}`,
        kind: 'overprint',
        primary: inks[i], // printed first (bottom)
        secondary: inks[j], // printed second (top)
        inkRatio: 1.0,
      });
    }
  }

  const baseGap = Math.max(2, carve ? Math.max(config.gapMm, 5) : config.gapMm);
  const labelAllowance = carve ? 3.5 : 4.5;

  // Determine how many columns fit comfortably and auto-scale patch size if needed
  const desiredColsForTint = Math.max(refRow.length, 1 + tintSteps);
  const maxColsInOverprint = inks.length >= 2 ? Math.min(inks.length * (inks.length - 1), Math.max(desiredColsForTint, 6)) : 1;
  const maxCols = Math.max(desiredColsForTint, overprintSpecs.length > 0 ? Math.min(overprintSpecs.length, maxColsInOverprint) : 1);

  const overprintRowCount = overprintSpecs.length > 0 ? Math.ceil(overprintSpecs.length / maxCols) : 0;
  const totalRows = 1 + inkRows.length + overprintRowCount;

  const fitW = (availW - baseGap * (maxCols - 1)) / maxCols;
  const fitH = (availH - baseGap * (totalRows - 1) - totalRows * labelAllowance) / totalRows;
  const maxPatchFromFit = Math.max(6, Math.min(fitW, fitH));

  const requestedPatch = carve ? Math.max(config.patchSizeMm, 18) : config.patchSizeMm;
  const autoScaled = requestedPatch > maxPatchFromFit + 0.01;
  const patchSize = autoScaled ? Math.floor(maxPatchFromFit * 10) / 10 : requestedPatch;

  const patches: CardPatch[] = [];
  let patchNumber = 1;
  let cursorY = contentTop;

  const placeRow = (row: RawSpec[]) => {
    const rowWidth = row.length * patchSize + Math.max(0, row.length - 1) * baseGap;
    const startX = contentLeft + (availW - rowWidth) / 2;
    row.forEach((spec, colIdx) => {
      const logicalX = startX + colIdx * (patchSize + baseGap);
      const finalX = mirrored ? widthMm - logicalX - patchSize : logicalX;
      patches.push({
        patchNumber: patchNumber++,
        code: spec.code,
        label: spec.label,
        kind: spec.kind,
        xMm: Math.round(finalX * 100) / 100,
        yMm: Math.round(cursorY * 100) / 100,
        wMm: patchSize,
        hMm: patchSize,
        primaryInkId: spec.primary?.id,
        secondaryInkId: spec.secondary?.id,
        inkRatio: spec.inkRatio,
        previewHex: predictPatchHex(
          paperHex,
          spec.kind,
          spec.primary,
          spec.secondary,
          config.extender,
          spec.inkRatio
        ),
      });
    });
    cursorY += patchSize + baseGap + labelAllowance;
  };

  placeRow(refRow);
  for (const r of inkRows) placeRow(r);
  for (let i = 0; i < overprintSpecs.length; i += maxCols) {
    placeRow(overprintSpecs.slice(i, i + maxCols));
  }

  // Add bottom bare-paper references as part of layout check if space remains?
  // Already have P1 (left) and P2 (right) in top row; add P3 (bottom-left) & P4 (bottom-right) when enough room!
  const bottomPaperY = contentBottom - Math.min(patchSize * 0.55, 10);
  if (bottomPaperY > cursorY + 2 && patches.length <= 61) {
    const bpSize = Math.min(patchSize * 0.55, 10);
    const leftX = mirrored ? widthMm - contentLeft - bpSize : contentLeft;
    const rightX = mirrored ? widthMm - (contentRight - bpSize) - bpSize : contentRight - bpSize;
    patches.push(
      {
        patchNumber: patchNumber++,
        code: 'P3',
        label: 'Paper BL',
        kind: 'paper',
        xMm: Math.round(leftX * 100) / 100,
        yMm: Math.round(bottomPaperY * 100) / 100,
        wMm: bpSize,
        hMm: bpSize,
        inkRatio: 0,
        previewHex: paperHex,
      },
      {
        patchNumber: patchNumber++,
        code: 'P4',
        label: 'Paper BR',
        kind: 'paper',
        xMm: Math.round(rightX * 100) / 100,
        yMm: Math.round(bottomPaperY * 100) / 100,
        wMm: bpSize,
        hMm: bpSize,
        inkRatio: 0,
        previewHex: paperHex,
      }
    );
  }

  const inkIds = inks.map((i) => i.id);
  return {
    version: 1,
    title: config.title?.trim() || 'Ink Calibration Card',
    widthMm,
    heightMm,
    marginMm,
    mirrored,
    carveFriendly: carve,
    paperHex,
    tintSteps,
    includeGrayRef: config.includeGrayRef,
    inkIds,
    inkNames: inks.map((i) => i.name),
    extenderId: config.extender?.id,
    marks,
    patches,
    autoScaled,
    effectivePatchMm: patchSize,
    maxFitPatchMm: Math.floor(maxPatchFromFit * 10) / 10,
    layoutSignature: buildLayoutSignature(
      widthMm,
      heightMm,
      inkIds,
      tintSteps,
      mirrored,
      config.includeGrayRef
    ),
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface CardRenderOptions {
  /** Fill patches with predicted preview colors (true) or leave white outlines for block printing (false) */
  filledPreview: boolean;
  /** Render compact 8-bit patch ID strip above each patch (disabled cleanly if false) */
  showIdBars?: boolean;
}

/**
 * Serialize a calibration card layout as lossless physical-mm vector SVG.
 */
export function buildCalibrationCardSvg(
  layout: CalibrationCardLayout,
  options: CardRenderOptions = { filledPreview: false, showIdBars: true }
): string {
  const showIds = options.showIdBars ?? !layout.carveFriendly;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.widthMm}mm" height="${layout.heightMm}mm" viewBox="0 0 ${layout.widthMm} ${layout.heightMm}" data-card-sig="${layout.layoutSignature}" data-mirrored="${layout.mirrored}">`,
    `<rect width="${layout.widthMm}" height="${layout.heightMm}" fill="#ffffff"/>`,
  ];

  // Header text (mirrored note if applicable)
  const titleText = layout.mirrored ? `${layout.title} [MIRRORED]` : layout.title;
  parts.push(
    `<text x="${layout.widthMm / 2}" y="${layout.marginMm + 5}" text-anchor="middle" font-family="IBM Plex Mono, ui-monospace, monospace" font-size="${layout.carveFriendly ? 4 : 3.2}" font-weight="700" fill="#111111">${escapeXml(titleText)}</text>`,
    `<text x="${layout.widthMm / 2}" y="${layout.marginMm + 8.6}" text-anchor="middle" font-family="IBM Plex Mono, ui-monospace, monospace" font-size="2.1" fill="#555555">${escapeXml(`${layout.layoutSignature} | ${layout.inkNames.length} inks | ${layout.tintSteps} tint steps | ${layout.patches.length} patches`)}</text>`
  );

  // Corner fiducial registration marks (asymmetric inner shapes for unambiguous orientation)
  for (const m of layout.marks) {
    const x0 = m.cxMm - m.sizeMm / 2;
    const y0 = m.cyMm - m.sizeMm / 2;
    const ringW = m.sizeMm * 0.16;
    const inner = m.sizeMm - 2 * ringW;
    const core = m.sizeMm * 0.36;
    parts.push(`<g id="mark-${m.corner}">`);
    parts.push(`<rect x="${x0}" y="${y0}" width="${m.sizeMm}" height="${m.sizeMm}" fill="#000000"/>`);
    parts.push(`<rect x="${x0 + ringW}" y="${y0 + ringW}" width="${inner}" height="${inner}" fill="#ffffff"/>`);
    if (m.innerStyle === 'solid-large') {
      const c = m.sizeMm * 0.46;
      parts.push(`<rect x="${m.cxMm - c / 2}" y="${m.cyMm - c / 2}" width="${c}" height="${c}" fill="#000000"/>`);
    } else if (m.innerStyle === 'ring-small') {
      const c = core * 0.7;
      parts.push(`<rect x="${m.cxMm - c / 2}" y="${m.cyMm - c / 2}" width="${c}" height="${c}" fill="#000000"/>`);
    } else if (m.innerStyle === 'bar-h') {
      parts.push(`<rect x="${x0 + ringW * 1.4}" y="${m.cyMm - m.sizeMm * 0.12}" width="${inner - ringW * 0.8}" height="${m.sizeMm * 0.24}" fill="#000000"/>`);
    } else {
      parts.push(`<rect x="${m.cxMm - m.sizeMm * 0.12}" y="${y0 + ringW * 1.4}" width="${m.sizeMm * 0.24}" height="${inner - ringW * 0.8}" fill="#000000"/>`);
    }
    parts.push('</g>');
  }

  // Patches
  for (const p of layout.patches) {
    const fill =
      options.filledPreview
        ? p.previewHex
        : p.kind === 'gray-ref'
        ? '#e8e8e8'
        : p.kind === 'paper'
        ? '#ffffff'
        : '#ffffff';
    const dash = p.kind === 'paper' || p.kind === 'gray-ref' ? ' stroke-dasharray="1.4 0.9"' : '';
    const strokeW = layout.carveFriendly ? 0.5 : 0.3;

    parts.push(`<g id="patch-${p.patchNumber}" data-code="${escapeXml(p.code)}">`);
    parts.push(
      `<rect x="${p.xMm}" y="${p.yMm}" width="${p.wMm}" height="${p.hMm}" fill="${fill}" stroke="#111111" stroke-width="${strokeW}"${dash}/>`
    );

    if (showIds && p.patchNumber <= 63) {
      const bits = encodePatchIdBits(p.patchNumber);
      const barW = Math.min(p.wMm * 0.8, 12);
      const bitW = barW / 8;
      const barX = p.xMm + (p.wMm - barW) / 2;
      const barY = p.yMm - 1.5;
      for (let b = 0; b < 8; b++) {
        if (bits[b]) {
          parts.push(`<rect x="${barX + b * bitW}" y="${barY}" width="${bitW}" height="1.0" fill="#000000"/>`);
        }
      }
    }

    const labelY = p.yMm + p.hMm + (layout.carveFriendly ? 2.6 : 2.9);
    parts.push(
      `<text x="${p.xMm + p.wMm / 2}" y="${labelY}" text-anchor="middle" font-family="IBM Plex Mono, ui-monospace, monospace" font-size="${layout.carveFriendly ? 2.3 : 2.1}" font-weight="600" fill="#111111">${escapeXml(p.code)}</text>`
    );
    if (!layout.carveFriendly) {
      parts.push(
        `<text x="${p.xMm + p.wMm / 2}" y="${labelY + 2.1}" text-anchor="middle" font-family="IBM Plex Mono, ui-monospace, monospace" font-size="1.6" fill="#555555">${escapeXml(p.label)}</text>`
      );
    }
    parts.push('</g>');
  }

  // Footer instructions
  parts.push(
    `<text x="${layout.widthMm / 2}" y="${layout.heightMm - layout.marginMm + 1.5}" text-anchor="middle" font-family="IBM Plex Mono, ui-monospace, monospace" font-size="2" fill="#555555">Print at 100% scale (no fit-to-page). Keep paper margins clean. Scan flat in even light as sRGB.</text>`,
    '</svg>'
  );

  return parts.join('');
}

/**
 * Serialize a calibration card layout as a lossless physical-size vector PDF 1.4 document.
 */
export function buildCalibrationCardPdf(
  layout: CalibrationCardLayout,
  options: CardRenderOptions = { filledPreview: false, showIdBars: true }
): Uint8Array {
  const showIds = options.showIdBars ?? !layout.carveFriendly;
  const cmds: PdfCommand[] = [
    { type: 'rect', xMm: 0, yMm: 0, wMm: layout.widthMm, hMm: layout.heightMm, fill: '#ffffff' },
    {
      type: 'text',
      xMm: layout.widthMm / 2,
      yMm: layout.marginMm + 4.5,
      text: layout.mirrored ? `${layout.title} [MIRRORED]` : layout.title,
      fontSizePt: layout.carveFriendly ? 11 : 9.5,
      bold: true,
      align: 'center',
      color: '#111111',
    },
    {
      type: 'text',
      xMm: layout.widthMm / 2,
      yMm: layout.marginMm + 8,
      text: `${layout.layoutSignature} | ${layout.inkNames.length} inks | ${layout.tintSteps} tint steps | ${layout.patches.length} patches`,
      fontSizePt: 6.5,
      align: 'center',
      color: '#555555',
    },
  ];

  for (const m of layout.marks) {
    const x0 = m.cxMm - m.sizeMm / 2;
    const y0 = m.cyMm - m.sizeMm / 2;
    const ringW = m.sizeMm * 0.16;
    const inner = m.sizeMm - 2 * ringW;
    cmds.push({ type: 'rect', xMm: x0, yMm: y0, wMm: m.sizeMm, hMm: m.sizeMm, fill: '#000000' });
    cmds.push({
      type: 'rect',
      xMm: x0 + ringW,
      yMm: y0 + ringW,
      wMm: inner,
      hMm: inner,
      fill: '#ffffff',
    });
    if (m.innerStyle === 'solid-large') {
      const c = m.sizeMm * 0.46;
      cmds.push({
        type: 'rect',
        xMm: m.cxMm - c / 2,
        yMm: m.cyMm - c / 2,
        wMm: c,
        hMm: c,
        fill: '#000000',
      });
    } else if (m.innerStyle === 'ring-small') {
      const c = m.sizeMm * 0.252;
      cmds.push({
        type: 'rect',
        xMm: m.cxMm - c / 2,
        yMm: m.cyMm - c / 2,
        wMm: c,
        hMm: c,
        fill: '#000000',
      });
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

  for (const p of layout.patches) {
    const fill = options.filledPreview
      ? p.previewHex
      : p.kind === 'gray-ref'
      ? '#e8e8e8'
      : '#ffffff';
    cmds.push({
      type: 'rect',
      xMm: p.xMm,
      yMm: p.yMm,
      wMm: p.wMm,
      hMm: p.hMm,
      fill,
      stroke: '#111111',
      strokeWidthMm: layout.carveFriendly ? 0.5 : 0.3,
      dashMm: p.kind === 'paper' || p.kind === 'gray-ref' ? [1.4, 0.9] : undefined,
    });

    if (showIds && p.patchNumber <= 63) {
      const bits = encodePatchIdBits(p.patchNumber);
      const barW = Math.min(p.wMm * 0.8, 12);
      const bitW = barW / 8;
      const barX = p.xMm + (p.wMm - barW) / 2;
      const barY = p.yMm - 1.5;
      for (let b = 0; b < 8; b++) {
        if (bits[b]) {
          cmds.push({ type: 'rect', xMm: barX + b * bitW, yMm: barY, wMm: bitW, hMm: 1.0, fill: '#000000' });
        }
      }
    }

    cmds.push({
      type: 'text',
      xMm: p.xMm + p.wMm / 2,
      yMm: p.yMm + p.hMm + (layout.carveFriendly ? 2.6 : 2.9),
      text: p.code,
      fontSizePt: layout.carveFriendly ? 6.5 : 5.8,
      bold: true,
      align: 'center',
      color: '#111111',
    });
    if (!layout.carveFriendly) {
      cmds.push({
        type: 'text',
        xMm: p.xMm + p.wMm / 2,
        yMm: p.yMm + p.hMm + 5.0,
        text: p.label,
        fontSizePt: 4.5,
        align: 'center',
        color: '#555555',
      });
    }
  }

  cmds.push({
    type: 'text',
    xMm: layout.widthMm / 2,
    yMm: layout.heightMm - layout.marginMm + 1.5,
    text: 'Print at 100% scale (no fit-to-page). Keep paper margins clean. Scan flat in even light as sRGB.',
    fontSizePt: 5.8,
    align: 'center',
    color: '#555555',
  });

  return buildPdfDocument([
    {
      widthMm: layout.widthMm,
      heightMm: layout.heightMm,
      commands: cmds,
    },
  ]);
}

function parseHexBytes(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  const n = parseInt(c.length === 3 ? `${c[0]}${c[0]}${c[1]}${c[1]}${c[2]}${c[2]}` : c, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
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
  const ix1 = Math.min(w, Math.ceil(x0 + rw));
  const iy1 = Math.min(h, Math.ceil(y0 + rh));
  for (let y = iy0; y < iy1; y++) {
    let idx = (y * w + ix0) * 4;
    for (let x = ix0; x < ix1; x++, idx += 4) {
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
}

function strokeRectRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  strokePx: number,
  r: number,
  g: number,
  b: number
): void {
  const sw = Math.max(1, Math.round(strokePx));
  fillRectRgba(rgba, w, h, x0, y0, rw, sw, r, g, b);
  fillRectRgba(rgba, w, h, x0, y0 + rh - sw, rw, sw, r, g, b);
  fillRectRgba(rgba, w, h, x0, y0, sw, rh, r, g, b);
  fillRectRgba(rgba, w, h, x0 + rw - sw, y0, sw, rh, r, g, b);
}

/**
 * Pure rasterizer rendering a calibration card into RGBA bytes at any DPI.
 * Powers both PNG export and synthetic test-card scan generation (Node + browser).
 */
export function renderCalibrationCardToRgba(
  layout: CalibrationCardLayout,
  dpi = 150,
  options: CardRenderOptions = { filledPreview: true, showIdBars: true }
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const pxPerMm = dpi / 25.4;
  const width = Math.max(64, Math.round(layout.widthMm * pxPerMm));
  const height = Math.max(64, Math.round(layout.heightMm * pxPerMm));
  const rgba = new Uint8ClampedArray(width * height * 4);

  const [pr, pg, pb] = options.filledPreview ? parseHexBytes(layout.paperHex) : [255, 255, 255];
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = pr;
    rgba[i + 1] = pg;
    rgba[i + 2] = pb;
    rgba[i + 3] = 255;
  }

  for (const m of layout.marks) {
    const x0 = (m.cxMm - m.sizeMm / 2) * pxPerMm;
    const y0 = (m.cyMm - m.sizeMm / 2) * pxPerMm;
    const sz = m.sizeMm * pxPerMm;
    const ringW = m.sizeMm * 0.16 * pxPerMm;
    const inner = sz - 2 * ringW;
    fillRectRgba(rgba, width, height, x0, y0, sz, sz, 0, 0, 0);
    fillRectRgba(rgba, width, height, x0 + ringW, y0 + ringW, inner, inner, 255, 255, 255);
    if (m.innerStyle === 'solid-large') {
      const c = m.sizeMm * 0.46 * pxPerMm;
      fillRectRgba(rgba, width, height, m.cxMm * pxPerMm - c / 2, m.cyMm * pxPerMm - c / 2, c, c, 0, 0, 0);
    } else if (m.innerStyle === 'ring-small') {
      const c = m.sizeMm * 0.252 * pxPerMm;
      fillRectRgba(rgba, width, height, m.cxMm * pxPerMm - c / 2, m.cyMm * pxPerMm - c / 2, c, c, 0, 0, 0);
    } else if (m.innerStyle === 'bar-h') {
      const bw = inner - ringW * 0.8;
      const bh = m.sizeMm * 0.24 * pxPerMm;
      fillRectRgba(rgba, width, height, x0 + ringW * 1.4, m.cyMm * pxPerMm - bh / 2, bw, bh, 0, 0, 0);
    } else {
      const bw = m.sizeMm * 0.24 * pxPerMm;
      const bh = inner - ringW * 0.8;
      fillRectRgba(rgba, width, height, m.cxMm * pxPerMm - bw / 2, y0 + ringW * 1.4, bw, bh, 0, 0, 0);
    }
  }

  const showIds = options.showIdBars ?? !layout.carveFriendly;
  for (const p of layout.patches) {
    const x0 = p.xMm * pxPerMm;
    const y0 = p.yMm * pxPerMm;
    const pw = p.wMm * pxPerMm;
    const ph = p.hMm * pxPerMm;
    if (options.filledPreview) {
      const [fr, fg, fb] = parseHexBytes(p.previewHex);
      fillRectRgba(rgba, width, height, x0, y0, pw, ph, fr, fg, fb);
    } else if (p.kind === 'gray-ref') {
      fillRectRgba(rgba, width, height, x0, y0, pw, ph, 232, 232, 232);
    }
    strokeRectRgba(rgba, width, height, x0, y0, pw, ph, Math.max(1, 0.3 * pxPerMm), 20, 20, 20);

    if (showIds && p.patchNumber <= 63) {
      const bits = encodePatchIdBits(p.patchNumber);
      const barW = Math.min(p.wMm * 0.8, 12) * pxPerMm;
      const bitW = barW / 8;
      const barX = (p.xMm + (p.wMm - Math.min(p.wMm * 0.8, 12)) / 2) * pxPerMm;
      const barY = (p.yMm - 1.5) * pxPerMm;
      for (let b = 0; b < 8; b++) {
        if (bits[b]) {
          fillRectRgba(rgba, width, height, barX + b * bitW, barY, bitW, Math.max(1, pxPerMm), 0, 0, 0);
        }
      }
    }
  }

  return { rgba, width, height };
}

export interface SyntheticScanOptions {
  dpi?: number;
  /** Slight rotation angle in degrees */
  rotationDeg?: number;
  /** Warm/cool illumination multiplier ramp across X (e.g. 0.14 = 14% brighter on right) */
  lightingGradient?: number;
  /** Warm cast RGB gains (e.g. [1.0, 0.96, 0.88] for warm tungsten desk lamp) */
  whiteBalanceGain?: [number, number, number];
  /** Deterministic pixel noise amplitude (0..20) */
  noiseAmplitude?: number;
}

/**
 * Generate a realistic synthetic printed-and-photographed scan of a calibration card
 * with optional rotation, uneven lighting, warm cast, and subtle brayer/sensor noise.
 */
export function generateSyntheticCardScan(
  layout: CalibrationCardLayout,
  options: SyntheticScanOptions = {}
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const dpi = options.dpi ?? 110;
  const base = renderCalibrationCardToRgba(layout, dpi, {
    filledPreview: true,
    showIdBars: !layout.carveFriendly,
  });

  const rad = ((options.rotationDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const grad = options.lightingGradient ?? 0;
  const wb = options.whiteBalanceGain ?? [1, 1, 1];
  const noiseAmp = options.noiseAmplitude ?? 0;

  const pad = Math.round(Math.max(base.width, base.height) * 0.06);
  const outW = base.width + pad * 2;
  const outH = base.height + pad * 2;
  const out = new Uint8ClampedArray(outW * outH * 4);

  const cx = base.width / 2;
  const cy = base.height / 2;
  const ocx = outW / 2;
  const ocy = outH / 2;

  // Simple deterministic LCG noise
  let seed = 1337;
  const nextNoise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff - 0.5) * 2 * noiseAmp;
  };

  for (let y = 0; y < outH; y++) {
    const dy = y - ocy;
    for (let x = 0; x < outW; x++) {
      const dx = x - ocx;
      const sx = Math.round(dx * cos + dy * sin + cx);
      const sy = Math.round(-dx * sin + dy * cos + cy);

      let r = 218;
      let g = 214;
      let b = 208;
      if (sx >= 0 && sx < base.width && sy >= 0 && sy < base.height) {
        const si = (sy * base.width + sx) * 4;
        r = base.rgba[si];
        g = base.rgba[si + 1];
        b = base.rgba[si + 2];
      }

      const normX = x / Math.max(1, outW - 1) - 0.5;
      const normY = y / Math.max(1, outH - 1) - 0.5;
      const light = 1 + grad * (0.75 * normX + 0.25 * normY);
      const n = noiseAmp > 0 ? nextNoise() : 0;

      const oi = (y * outW + x) * 4;
      out[oi] = Math.max(0, Math.min(255, Math.round(r * light * wb[0] + n)));
      out[oi + 1] = Math.max(0, Math.min(255, Math.round(g * light * wb[1] + n)));
      out[oi + 2] = Math.max(0, Math.min(255, Math.round(b * light * wb[2] + n)));
      out[oi + 3] = 255;
    }
  }

  return { rgba: out, width: outW, height: outH };
}
