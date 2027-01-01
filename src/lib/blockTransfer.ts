/**
 * Block Transfer, Poster Tiling & Registration Jig Engine
 *
 * Pure TypeScript module (zero DOM dependencies) for turning digital artwork or
 * `linocut-project-v1` reduction passes into exact-scale, printer-ready physical
 * transfer sheets:
 *   - Transfer modes: Full Tone, Carving Outlines (label-boundary or Sobel edge +
 *     optional carve-zone cross-hatching), and Ghost Trace underlay.
 *   - Multi-sheet poster tiling across Letter, A4, Tabloid, A3, and Super B (13×19")
 *     with auto-orientation, overlap margins, trim marks, assembly crosshairs, and
 *     a 100 mm / 4 in printer scale calibration ruler.
 *   - Printable registration jigs: Ternes-Burton pin bars, Japanese kento (kagi +
 *     hikitsuke) corner/side notch templates, and 4-corner registration crosshairs.
 *   - Exact-mm multi-page PDF export (`pdfExport.ts`) and standalone Vector Jig SVG.
 */
import {
  buildPdfDocument,
  buildPdfDocumentBlobCompressed,
  buildPdfDocumentCompressed,
  isBinaryMonochromeRgba,
  rgbaTo1BitGrayBytes,
  rgbaToRgbBytes,
  type PdfCommand,
  type PdfPageSpec,
  type PdfRgbImage,
} from './pdfExport';

export type TransferSheetId = 'letter' | 'a4' | 'tabloid' | 'a3' | 'super-b';
export type SheetOrientation = 'auto' | 'portrait' | 'landscape';
export type TransferRenderMode = 'carving-outlines' | 'ghost-trace' | 'full-tone';
export type RegistrationJigMode = 'none' | 'ternes-burton' | 'kento' | 'corner-crosshairs';

export interface SheetFormatSpec {
  id: TransferSheetId;
  label: string;
  shortLabel: string;
  widthMm: number;
  heightMm: number;
}

export const TRANSFER_SHEETS: Record<TransferSheetId, SheetFormatSpec> = {
  letter: { id: 'letter', label: 'US Letter (8.5 × 11 in)', shortLabel: 'Letter', widthMm: 215.9, heightMm: 279.4 },
  a4: { id: 'a4', label: 'ISO A4 (210 × 297 mm)', shortLabel: 'A4', widthMm: 210, heightMm: 297 },
  tabloid: { id: 'tabloid', label: 'Tabloid (11 × 17 in)', shortLabel: 'Tabloid', widthMm: 279.4, heightMm: 431.8 },
  a3: { id: 'a3', label: 'ISO A3 (297 × 420 mm)', shortLabel: 'A3', widthMm: 297, heightMm: 420 },
  'super-b': { id: 'super-b', label: 'Super B (13 × 19 in)', shortLabel: '13×19"', widthMm: 330.2, heightMm: 482.6 },
};

export const TRANSFER_SHEET_LIST: SheetFormatSpec[] = [
  TRANSFER_SHEETS.letter,
  TRANSFER_SHEETS.a4,
  TRANSFER_SHEETS.tabloid,
  TRANSFER_SHEETS.a3,
  TRANSFER_SHEETS['super-b'],
];

export interface BlockTransferConfig {
  /** Desired physical artwork width in millimeters. */
  artworkWidthMm: number;
  /** Artwork pixel aspect ratio (srcWidth / srcHeight). */
  srcWidth: number;
  srcHeight: number;
  sheetId: TransferSheetId;
  orientation: SheetOrientation;
  /** Unprintable printer edge margin (mm). */
  printerMarginMm: number;
  /** Overlap strip between adjacent tiles for accurate taping (mm). */
  overlapMm: number;
  /** Extra paper border margin around artwork for registration jig placement (mm). */
  jigMarginMm: number;
  /** Mirror horizontally for carbon/toner transfer onto block. */
  mirrorHorizontal: boolean;
  /** Visual preprocessing mode. */
  renderMode: TransferRenderMode;
  /** Edge threshold (10..120) for Sobel outline extraction when no label map is present. */
  edgeThreshold: number;
  /** Draw light diagonal hatch inside carve-away areas when a pass mask is active. */
  hatchCarvedAreas: boolean;
  /** Registration jig overlay type. */
  jigMode: RegistrationJigMode;
  /** Include Page 1 tiled assembly overview + 100 mm calibration ruler in PDF. */
  includeOverviewPage: boolean;
}

export const DEFAULT_BLOCK_TRANSFER_CONFIG: Omit<BlockTransferConfig, 'srcWidth' | 'srcHeight'> = {
  artworkWidthMm: 254, // 10 in
  sheetId: 'letter',
  orientation: 'auto',
  printerMarginMm: 12,
  overlapMm: 12,
  jigMarginMm: 18,
  mirrorHorizontal: true,
  renderMode: 'carving-outlines',
  edgeThreshold: 38,
  hatchCarvedAreas: true,
  jigMode: 'kento',
  includeOverviewPage: true,
};

export interface TileSpec {
  row: number; // 0-based
  col: number; // 0-based
  id: string; // e.g. 'R1C1'
  /** Tile window origin in total canvas (artwork + jig margin) mm space */
  worldX0Mm: number;
  worldY0Mm: number;
  worldX1Mm: number;
  worldY1Mm: number;
  /** Intersection with artwork rect in artwork-local mm */
  artClipX0Mm: number;
  artClipY0Mm: number;
  artClipX1Mm: number;
  artClipY1Mm: number;
  /** Normalized source image crop [0..1] */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  hasArtwork: boolean;
  /** Where the cropped artwork lands on the PDF page (mm from page top-left) */
  pageArtXMm: number;
  pageArtYMm: number;
  pageArtWMm: number;
  pageArtHMm: number;
}

export interface PosterTileLayout {
  sheetWidthMm: number;
  sheetHeightMm: number;
  resolvedOrientation: 'portrait' | 'landscape';
  printableWidthMm: number;
  printableHeightMm: number;
  artworkWidthMm: number;
  artworkHeightMm: number;
  jigMarginMm: number;
  totalWidthMm: number;
  totalHeightMm: number;
  rows: number;
  cols: number;
  pageCount: number;
  overlapMm: number;
  printerMarginMm: number;
  tiles: TileSpec[];
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function computeGridForOrientation(
  totalW: number,
  totalH: number,
  sheetW: number,
  sheetH: number,
  marginMm: number,
  overlapMm: number
): { cols: number; rows: number; printableW: number; printableH: number } {
  const printableW = Math.max(40, sheetW - marginMm * 2);
  const printableH = Math.max(40, sheetH - marginMm * 2);
  const effOverlap = Math.min(overlapMm, Math.min(printableW, printableH) * 0.35);
  const stepX = Math.max(20, printableW - effOverlap);
  const stepY = Math.max(20, printableH - effOverlap);
  const cols = totalW <= printableW + 0.01 ? 1 : Math.ceil((totalW - effOverlap) / stepX);
  const rows = totalH <= printableH + 0.01 ? 1 : Math.ceil((totalH - effOverlap) / stepY);
  return { cols, rows, printableW, printableH };
}

/** Compute exact physical-mm poster tiling layout across printer sheets. */
export function computePosterTileLayout(config: BlockTransferConfig): PosterTileLayout {
  const sheet = TRANSFER_SHEETS[config.sheetId] ?? TRANSFER_SHEETS.letter;
  const aspect = config.srcWidth > 0 && config.srcHeight > 0 ? config.srcHeight / config.srcWidth : 1;
  const artworkWidthMm = clamp(config.artworkWidthMm, 30, 1500);
  const artworkHeightMm = artworkWidthMm * aspect;
  const jigMarginMm = config.jigMode === 'none' ? 0 : clamp(config.jigMarginMm, 8, 60);
  const totalWidthMm = artworkWidthMm + jigMarginMm * 2;
  const totalHeightMm = artworkHeightMm + jigMarginMm * 2;
  const marginMm = clamp(config.printerMarginMm, 5, 30);
  const overlapMm = clamp(config.overlapMm, 0, 40);

  const port = computeGridForOrientation(
    totalWidthMm,
    totalHeightMm,
    sheet.widthMm,
    sheet.heightMm,
    marginMm,
    overlapMm
  );
  const land = computeGridForOrientation(
    totalWidthMm,
    totalHeightMm,
    sheet.heightMm,
    sheet.widthMm,
    marginMm,
    overlapMm
  );

  let resolvedOrientation: 'portrait' | 'landscape';
  if (config.orientation === 'portrait') {
    resolvedOrientation = 'portrait';
  } else if (config.orientation === 'landscape') {
    resolvedOrientation = 'landscape';
  } else {
    const portCount = port.cols * port.rows;
    const landCount = land.cols * land.rows;
    if (landCount < portCount) {
      resolvedOrientation = 'landscape';
    } else if (portCount < landCount) {
      resolvedOrientation = 'portrait';
    } else {
      resolvedOrientation = totalWidthMm > totalHeightMm ? 'landscape' : 'portrait';
    }
  }

  const sheetWidthMm = resolvedOrientation === 'portrait' ? sheet.widthMm : sheet.heightMm;
  const sheetHeightMm = resolvedOrientation === 'portrait' ? sheet.heightMm : sheet.widthMm;
  const grid = resolvedOrientation === 'portrait' ? port : land;

  const effOverlap = Math.min(overlapMm, Math.min(grid.printableW, grid.printableH) * 0.35);
  const stepX = Math.max(20, grid.printableW - effOverlap);
  const stepY = Math.max(20, grid.printableH - effOverlap);

  // Center the total artwork + jig rect nicely across the tiled span
  const spanW = grid.cols === 1 ? grid.printableW : (grid.cols - 1) * stepX + grid.printableW;
  const spanH = grid.rows === 1 ? grid.printableH : (grid.rows - 1) * stepY + grid.printableH;
  const offsetX = Math.max(0, (spanW - totalWidthMm) * 0.5);
  const offsetY = Math.max(0, (spanH - totalHeightMm) * 0.5);

  const tiles: TileSpec[] = [];
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const wx0 = c * stepX - offsetX;
      const wy0 = r * stepY - offsetY;
      const wx1 = wx0 + grid.printableW;
      const wy1 = wy0 + grid.printableH;

      // Artwork sits at [jigMarginMm, jigMarginMm + artworkWidthMm] in world space
      const artWorldX0 = jigMarginMm;
      const artWorldY0 = jigMarginMm;
      const artWorldX1 = jigMarginMm + artworkWidthMm;
      const artWorldY1 = jigMarginMm + artworkHeightMm;

      const ix0 = Math.max(wx0, artWorldX0);
      const iy0 = Math.max(wy0, artWorldY0);
      const ix1 = Math.min(wx1, artWorldX1);
      const iy1 = Math.min(wy1, artWorldY1);

      const hasArtwork = ix1 > ix0 + 0.05 && iy1 > iy0 + 0.05;
      const artClipX0Mm = hasArtwork ? ix0 - artWorldX0 : 0;
      const artClipY0Mm = hasArtwork ? iy0 - artWorldY0 : 0;
      const artClipX1Mm = hasArtwork ? ix1 - artWorldX0 : 0;
      const artClipY1Mm = hasArtwork ? iy1 - artWorldY0 : 0;

      tiles.push({
        row: r,
        col: c,
        id: `R${r + 1}C${c + 1}`,
        worldX0Mm: wx0,
        worldY0Mm: wy0,
        worldX1Mm: wx1,
        worldY1Mm: wy1,
        artClipX0Mm,
        artClipY0Mm,
        artClipX1Mm,
        artClipY1Mm,
        u0: hasArtwork ? clamp(artClipX0Mm / artworkWidthMm, 0, 1) : 0,
        v0: hasArtwork ? clamp(artClipY0Mm / artworkHeightMm, 0, 1) : 0,
        u1: hasArtwork ? clamp(artClipX1Mm / artworkWidthMm, 0, 1) : 0,
        v1: hasArtwork ? clamp(artClipY1Mm / artworkHeightMm, 0, 1) : 0,
        hasArtwork,
        pageArtXMm: marginMm + (ix0 - wx0),
        pageArtYMm: marginMm + (iy0 - wy0),
        pageArtWMm: hasArtwork ? ix1 - ix0 : 0,
        pageArtHMm: hasArtwork ? iy1 - iy0 : 0,
      });
    }
  }

  return {
    sheetWidthMm,
    sheetHeightMm,
    resolvedOrientation,
    printableWidthMm: grid.printableW,
    printableHeightMm: grid.printableH,
    artworkWidthMm: Math.round(artworkWidthMm * 10) / 10,
    artworkHeightMm: Math.round(artworkHeightMm * 10) / 10,
    jigMarginMm,
    totalWidthMm: Math.round(totalWidthMm * 10) / 10,
    totalHeightMm: Math.round(totalHeightMm * 10) / 10,
    rows: grid.rows,
    cols: grid.cols,
    pageCount: tiles.length + (config.includeOverviewPage ? 1 : 0),
    overlapMm: effOverlap,
    printerMarginMm: marginMm,
    tiles,
  };
}

/**
 * Choose the most useful initial 0-based pass index when loading a reduction bundle.
 * If Pass 1 (index 0) has bare-paper cutouts (`255`), Pass 1 already contains carveable
 * geometry and is selected; otherwise Pass 1 is a 100% uncarved solid base, so Pass 2
 * (index 1) is selected when multiple passes exist.
 */
export function pickInitialPassIndex(
  labels: Uint8Array | undefined,
  passCount: number
): number {
  if (passCount <= 1) return 0;
  if (labels && labels.length > 0) {
    for (let i = 0; i < labels.length; i++) {
      if (labels[i] === 255) return 0;
    }
  }
  return 1;
}

/**
 * Compute printed (kept) vs carved pixel percentages for a reduction pass label map.
 */
export function computePassCoverage(
  labels: Uint8Array | undefined,
  passIndex: number
): { keptPercent: number; carvedPercent: number; isUncarvedBase: boolean } {
  if (!labels || labels.length === 0) {
    return { keptPercent: 0, carvedPercent: 0, isUncarvedBase: false };
  }
  let kept = 0;
  for (let i = 0; i < labels.length; i++) {
    const lbl = labels[i];
    if (lbl !== 255 && lbl >= passIndex) kept++;
  }
  const n = labels.length;
  const keptPercent = Math.round((kept / n) * 1000) / 10;
  const carvedPercent = Math.round(((n - kept) / n) * 1000) / 10;
  return { keptPercent, carvedPercent, isUncarvedBase: kept === n };
}

/**
 * Preprocess artwork (or a Quantization `linocut-project-v1` label map + pass) into
 * transfer-ready RGBA pixels (full-tone, carving outlines + optional carve hatching, or ghost trace).
 */
export function buildTransferRgba(params: {
  sourceRgba: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  mode: TransferRenderMode;
  mirrorHorizontal: boolean;
  edgeThreshold: number;
  hatchCarvedAreas: boolean;
  /** Optional Quantization label map (0..K-1, 255=paper) */
  labels?: Uint8Array;
  /** Optional 0-based active pass index (pixels with label < activePassIndex are carved away) */
  activePassIndex?: number;
}): Uint8ClampedArray {
  const {
    sourceRgba,
    width,
    height,
    mode,
    mirrorHorizontal,
    edgeThreshold,
    hatchCarvedAreas,
    labels,
    activePassIndex,
  } = params;
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);

  const srcIdx = (x: number, y: number) => {
    const mx = mirrorHorizontal ? width - 1 - x : x;
    return y * width + mx;
  };

  if (mode === 'full-tone' && !labels) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const s = srcIdx(x, y) * 4;
        const d = (y * width + x) * 4;
        out[d] = sourceRgba[s];
        out[d + 1] = sourceRgba[s + 1];
        out[d + 2] = sourceRgba[s + 2];
        out[d + 3] = 255;
      }
    }
    return out;
  }

  // If a reduction label map is provided, compute exact region boundaries & carve mask
  if (labels && labels.length === n) {
    const passIdx = activePassIndex ?? 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = srcIdx(x, y);
        const lbl = labels[p];
        const isKept = lbl !== 255 && lbl >= passIdx;

        // Detect boundary pixel (label changes or pass keep/carve boundary changes)
        let isBoundary = false;
        let isPassBoundary = false;
        const checkNeighbor = (nx: number, ny: number) => {
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) return;
          const np = srcIdx(nx, ny);
          const nLbl = labels[np];
          if (nLbl !== lbl) isBoundary = true;
          const nKept = nLbl !== 255 && nLbl >= passIdx;
          if (nKept !== isKept) isPassBoundary = true;
        };
        checkNeighbor(x + 1, y);
        checkNeighbor(x, y + 1);
        checkNeighbor(x - 1, y);
        checkNeighbor(x, y - 1);

        const d = (y * width + x) * 4;
        if (mode === 'full-tone') {
          if (isKept) {
            out[d] = 24;
            out[d + 1] = 24;
            out[d + 2] = 24;
          } else {
            out[d] = 255;
            out[d + 1] = 255;
            out[d + 2] = 255;
          }
          out[d + 3] = 255;
        } else if (mode === 'carving-outlines') {
          if (isPassBoundary) {
            // Bold solid black carving line
            out[d] = 16;
            out[d + 1] = 16;
            out[d + 2] = 16;
          } else if (isBoundary) {
            // Subtle inner-region guide line
            out[d] = 150;
            out[d + 1] = 158;
            out[d + 2] = 170;
          } else if (!isKept && hatchCarvedAreas && (x + y) % 10 === 0) {
            // Light diagonal hatch marks regions to carve away
            out[d] = 202;
            out[d + 1] = 212;
            out[d + 2] = 224;
          } else {
            out[d] = 255;
            out[d + 1] = 255;
            out[d + 2] = 255;
          }
          out[d + 3] = 255;
        } else {
          // ghost-trace: pale cyan-gray underlay + crisp black pass boundary
          const s = p * 4;
          const baseR = Math.round(255 - (255 - sourceRgba[s]) * 0.22);
          const baseG = Math.round(255 - (255 - sourceRgba[s + 1]) * 0.22);
          const baseB = Math.round(255 - (255 - sourceRgba[s + 2]) * 0.18);
          if (isPassBoundary) {
            out[d] = 18;
            out[d + 1] = 24;
            out[d + 2] = 36;
          } else if (isBoundary) {
            out[d] = 120;
            out[d + 1] = 140;
            out[d + 2] = 168;
          } else {
            out[d] = baseR;
            out[d + 1] = baseG;
            out[d + 2] = baseB;
          }
          out[d + 3] = 255;
        }
      }
    }
    return out;
  }

  // General RGB image: Sobel edge extraction for carving-outlines & ghost-trace
  const luma = new Float32Array(n);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = srcIdx(x, y) * 4;
      luma[y * width + x] =
        0.2126 * sourceRgba[s] + 0.7152 * sourceRgba[s + 1] + 0.0722 * sourceRgba[s + 2];
    }
  }

  const thresh = clamp(edgeThreshold, 5, 180);
  const threshSq = (thresh * 4) * (thresh * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let isEdge = false;
      if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        const idx = y * width + x;
        const gx =
          -luma[idx - width - 1] +
          luma[idx - width + 1] -
          2 * luma[idx - 1] +
          2 * luma[idx + 1] -
          luma[idx + width - 1] +
          luma[idx + width + 1];
        const gy =
          -luma[idx - width - 1] -
          2 * luma[idx - width] -
          luma[idx - width + 1] +
          luma[idx + width - 1] +
          2 * luma[idx + width] +
          luma[idx + width + 1];
        isEdge = gx * gx + gy * gy >= threshSq;
      }

      const d = (y * width + x) * 4;
      if (mode === 'carving-outlines') {
        if (isEdge) {
          out[d] = 18;
          out[d + 1] = 18;
          out[d + 2] = 18;
        } else if (hatchCarvedAreas && luma[y * width + x] < 70 && (x + y) % 9 === 0) {
          out[d] = 195;
          out[d + 1] = 205;
          out[d + 2] = 215;
        } else {
          out[d] = 255;
          out[d + 1] = 255;
          out[d + 2] = 255;
        }
      } else {
        // ghost-trace
        const s = srcIdx(x, y) * 4;
        if (isEdge) {
          out[d] = 20;
          out[d + 1] = 28;
          out[d + 2] = 44;
        } else {
          out[d] = Math.round(255 - (255 - sourceRgba[s]) * 0.22);
          out[d + 1] = Math.round(255 - (255 - sourceRgba[s + 1]) * 0.22);
          out[d + 2] = Math.round(255 - (255 - sourceRgba[s + 2]) * 0.16);
        }
      }
      out[d + 3] = 255;
    }
  }

  return out;
}

/** Build PDF drawing commands for the registration jig in world-mm mapped onto a given tile window. */
function buildJigCommandsForWindow(
  layout: PosterTileLayout,
  jigMode: RegistrationJigMode,
  worldX0: number,
  worldY0: number,
  pageOriginX: number,
  pageOriginY: number,
  scale: number
): PdfCommand[] {
  if (jigMode === 'none') return [];
  const cmds: PdfCommand[] = [];
  const toX = (wx: number) => pageOriginX + (wx - worldX0) * scale;
  const toY = (wy: number) => pageOriginY + (wy - worldY0) * scale;

  const ax0 = layout.jigMarginMm;
  const ay0 = layout.jigMarginMm;
  const ax1 = layout.jigMarginMm + layout.artworkWidthMm;
  const ay1 = layout.jigMarginMm + layout.artworkHeightMm;
  const m = layout.jigMarginMm;

  if (jigMode === 'ternes-burton') {
    // Two registration pins centered along top margin (6 in = 152.4 mm apart, or 60% of artwork width)
    const pinSpan = Math.min(152.4, Math.max(40, layout.artworkWidthMm * 0.65));
    const cx = (ax0 + ax1) * 0.5;
    const pinY = ay0 - Math.min(10, m * 0.55);
    const pins = [cx - pinSpan * 0.5, cx + pinSpan * 0.5];
    for (const px of pins) {
      const r = 3.175 * scale; // 0.25 in pin diameter
      cmds.push({
        type: 'circle',
        cxMm: toX(px),
        cyMm: toY(pinY),
        rMm: r,
        stroke: '#1d4ed8',
        strokeWidthMm: 0.35,
      });
      cmds.push({
        type: 'line',
        x1Mm: toX(px - 6),
        y1Mm: toY(pinY),
        x2Mm: toX(px + 6),
        y2Mm: toY(pinY),
        stroke: '#1d4ed8',
        strokeWidthMm: 0.2,
      });
      cmds.push({
        type: 'line',
        x1Mm: toX(px),
        y1Mm: toY(pinY - 6),
        x2Mm: toX(px),
        y2Mm: toY(pinY + 6),
        stroke: '#1d4ed8',
        strokeWidthMm: 0.2,
      });
    }
    // Pin bar baseline
    cmds.push({
      type: 'line',
      x1Mm: toX(pins[0] - 12),
      y1Mm: toY(pinY),
      x2Mm: toX(pins[1] + 12),
      y2Mm: toY(pinY),
      stroke: '#1d4ed8',
      strokeWidthMm: 0.2,
      dashMm: [2, 2],
    });
  } else if (jigMode === 'kento') {
    // Traditional Japanese kagi-kento (L-corner stop) at bottom-right + hikitsuke-kento (side stop) at bottom-left
    const kentoOut = Math.min(10, m * 0.55);
    const arm = 18;
    const notch = 4;
    // Kagi-kento (L-corner at bottom-right outside artwork)
    const kx = ax1 + kentoOut;
    const ky = ay1 + kentoOut;
    cmds.push(
      { type: 'line', x1Mm: toX(kx - arm), y1Mm: toY(ky), x2Mm: toX(kx), y2Mm: toY(ky), stroke: '#b91c1c', strokeWidthMm: 0.5 },
      { type: 'line', x1Mm: toX(kx), y1Mm: toY(ky), x2Mm: toX(kx), y2Mm: toY(ky - arm), stroke: '#b91c1c', strokeWidthMm: 0.5 },
      { type: 'rect', xMm: toX(kx), yMm: toY(ky - arm), wMm: notch * scale, hMm: (arm + notch) * scale, stroke: '#b91c1c', strokeWidthMm: 0.25 },
      { type: 'rect', xMm: toX(kx - arm), yMm: toY(ky), wMm: (arm + notch) * scale, hMm: notch * scale, stroke: '#b91c1c', strokeWidthMm: 0.25 }
    );
    // Hikitsuke-kento (straight guide along bottom-left)
    const hx = ax0 + Math.min(35, layout.artworkWidthMm * 0.22);
    cmds.push(
      { type: 'line', x1Mm: toX(hx - arm * 0.6), y1Mm: toY(ky), x2Mm: toX(hx + arm * 0.6), y2Mm: toY(ky), stroke: '#b91c1c', strokeWidthMm: 0.5 },
      { type: 'rect', xMm: toX(hx - arm * 0.6), yMm: toY(ky), wMm: arm * 1.2 * scale, hMm: notch * scale, stroke: '#b91c1c', strokeWidthMm: 0.25 }
    );
  } else if (jigMode === 'corner-crosshairs') {
    const off = Math.min(8, m * 0.5);
    const pts: Array<[number, number]> = [
      [ax0 - off, ay0 - off],
      [ax1 + off, ay0 - off],
      [ax0 - off, ay1 + off],
      [ax1 + off, ay1 + off],
    ];
    for (const [cx, cy] of pts) {
      cmds.push(
        { type: 'circle', cxMm: toX(cx), cyMm: toY(cy), rMm: 2.8 * scale, stroke: '#111111', strokeWidthMm: 0.25 },
        { type: 'line', x1Mm: toX(cx - 5), y1Mm: toY(cy), x2Mm: toX(cx + 5), y2Mm: toY(cy), stroke: '#111111', strokeWidthMm: 0.25 },
        { type: 'line', x1Mm: toX(cx), y1Mm: toY(cy - 5), x2Mm: toX(cx), y2Mm: toY(cy + 5), stroke: '#111111', strokeWidthMm: 0.25 }
      );
    }
  }

  return cmds;
}

/** Add a precision 100 mm calibration ruler (with 10 mm ticks) at (xMm, yMm). */
function buildCalibrationRulerCommands(xMm: number, yMm: number, lengthMm = 100): PdfCommand[] {
  const cmds: PdfCommand[] = [];
  cmds.push({
    type: 'line',
    x1Mm: xMm,
    y1Mm: yMm,
    x2Mm: xMm + lengthMm,
    y2Mm: yMm,
    stroke: '#111111',
    strokeWidthMm: 0.4,
  });
  for (let mm = 0; mm <= lengthMm; mm += 10) {
    const tickH = mm % 50 === 0 ? 4.5 : 2.8;
    cmds.push({
      type: 'line',
      x1Mm: xMm + mm,
      y1Mm: yMm,
      x2Mm: xMm + mm,
      y2Mm: yMm - tickH,
      stroke: '#111111',
      strokeWidthMm: mm % 50 === 0 ? 0.4 : 0.25,
    });
    if (mm % 50 === 0) {
      cmds.push({
        type: 'text',
        xMm: xMm + mm,
        yMm: yMm - tickH - 1.2,
        text: `${mm}mm`,
        fontSizePt: 7,
        color: '#111111',
        align: mm === 0 ? 'left' : mm === lengthMm ? 'right' : 'center',
      });
    }
  }
  cmds.push({
    type: 'text',
    xMm,
    yMm: yMm + 3.5,
    text: `100% Scale Check: verify this bar measures exactly ${lengthMm} mm (print at Actual Size / 100%, disable Fit-to-Page).`,
    fontSizePt: 7,
    color: '#555555',
  });
  return cmds;
}

/** Extract a sub-rectangle crop from an RGBA buffer for a single tile page. */
function cropRgbaRect(
  rgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(u0 * srcW)));
  const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(v0 * srcH)));
  const x1 = Math.max(x0 + 1, Math.min(srcW, Math.ceil(u1 * srcW)));
  const y1 = Math.max(y0 + 1, Math.min(srcH, Math.ceil(v1 * srcH)));
  const w = x1 - x0;
  const h = y1 - y0;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcStart = ((y0 + y) * srcW + x0) * 4;
    out.set(rgba.subarray(srcStart, srcStart + w * 4), y * w * 4);
  }
  return { rgba: out, width: w, height: h };
}

const OVERVIEW_MAX_DIM = 1000;

/** Fast box-average downsample for Page 1 assembly overview thumbnail (<= 1000px longest edge). */
function downsampleRgbaForOverview(
  rgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  maxDim = OVERVIEW_MAX_DIM
): { rgba: Uint8ClampedArray | Uint8Array; width: number; height: number } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxDim || srcW <= 0 || srcH <= 0) {
    return { rgba, width: srcW, height: srcH };
  }
  const scale = maxDim / longest;
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor((dy * srcH) / dstH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * srcH) / dstH));
    const dstRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor((dx * srcW) / dstW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * srcW) / dstW));
      let r = 0;
      let g = 0;
      let b = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const sRow = sy * srcW * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          const si = sRow + sx * 4;
          r += rgba[si];
          g += rgba[si + 1];
          b += rgba[si + 2];
          cnt++;
        }
      }
      const di = (dstRow + dx) * 4;
      const inv = 1 / Math.max(1, cnt);
      out[di] = (r * inv + 0.5) | 0;
      out[di + 1] = (g * inv + 0.5) | 0;
      out[di + 2] = (b * inv + 0.5) | 0;
      out[di + 3] = 255;
    }
  }
  return { rgba: out, width: dstW, height: dstH };
}

function encodePdfImageSpec(
  name: string,
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  allow1BitMono: boolean
): PdfRgbImage {
  if (allow1BitMono && isBinaryMonochromeRgba(rgba)) {
    return {
      name,
      width,
      height,
      rgbBytes: rgbaTo1BitGrayBytes(rgba, width, height, 128),
      colorSpace: 'DeviceGray',
      bitsPerComponent: 1,
    };
  }
  return {
    name,
    width,
    height,
    rgbBytes: rgbaToRgbBytes(rgba),
    colorSpace: 'DeviceRGB',
    bitsPerComponent: 8,
  };
}

export interface BuildTiledTransferPdfParams {
  title: string;
  transferRgba: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  config: BlockTransferConfig;
  layout: PosterTileLayout;
}

function buildTiledTransferPdfPages(
  params: BuildTiledTransferPdfParams,
  options: { allow1BitMono: boolean }
): PdfPageSpec[] {
  const { title, transferRgba, width, height, config, layout } = params;
  const allow1Bit =
    options.allow1BitMono &&
    (config.renderMode === 'carving-outlines' || config.renderMode === 'full-tone');
  const pages: PdfPageSpec[] = [];

  // Optional Page 1: Assembly Overview Map (downsampled <= 1000px) + 100 mm Printer Scale Ruler
  if (config.includeOverviewPage) {
    const cmds: PdfCommand[] = [];
    const pad = 16;
    cmds.push({
      type: 'text',
      xMm: pad,
      yMm: 16,
      text: `Block Transfer Assembly Map - ${title}`,
      fontSizePt: 13,
      bold: true,
      color: '#111111',
    });
    cmds.push({
      type: 'text',
      xMm: pad,
      yMm: 22,
      text: `Artwork: ${layout.artworkWidthMm} x ${layout.artworkHeightMm} mm | Sheet: ${
        TRANSFER_SHEETS[config.sheetId].shortLabel
      } (${layout.resolvedOrientation}) | Grid: ${layout.cols}x${layout.rows} (${
        layout.tiles.length
      } tiles) | Overlap: ${layout.overlapMm.toFixed(0)} mm | ${
        config.mirrorHorizontal ? 'MIRRORED' : 'Normal'
      }`,
      fontSizePt: 8,
      color: '#444444',
    });

    // Fit full preview box above the calibration ruler
    const availW = layout.sheetWidthMm - pad * 2;
    const availH = layout.sheetHeightMm - 64;
    const scale = Math.min(availW / layout.totalWidthMm, availH / layout.totalHeightMm);
    const drawW = layout.totalWidthMm * scale;
    const drawH = layout.totalHeightMm * scale;
    const ox = (layout.sheetWidthMm - drawW) * 0.5;
    const oy = 30;

    cmds.push({
      type: 'image',
      imageName: 'OverviewImg',
      xMm: ox + layout.jigMarginMm * scale,
      yMm: oy + layout.jigMarginMm * scale,
      wMm: layout.artworkWidthMm * scale,
      hMm: layout.artworkHeightMm * scale,
    });

    // Tile grid outlines + IDs
    for (const tile of layout.tiles) {
      const tx0 = ox + Math.max(0, tile.worldX0Mm) * scale;
      const ty0 = oy + Math.max(0, tile.worldY0Mm) * scale;
      const tx1 = ox + Math.min(layout.totalWidthMm, tile.worldX1Mm) * scale;
      const ty1 = oy + Math.min(layout.totalHeightMm, tile.worldY1Mm) * scale;
      cmds.push({
        type: 'rect',
        xMm: tx0,
        yMm: ty0,
        wMm: Math.max(1, tx1 - tx0),
        hMm: Math.max(1, ty1 - ty0),
        stroke: '#2563eb',
        strokeWidthMm: 0.3,
        dashMm: [2, 1.5],
      });
      cmds.push({
        type: 'text',
        xMm: (tx0 + tx1) * 0.5,
        yMm: (ty0 + ty1) * 0.5 + 2,
        text: tile.id,
        fontSizePt: 9,
        bold: true,
        color: '#2563eb',
        align: 'center',
      });
    }

    cmds.push(
      ...buildJigCommandsForWindow(layout, config.jigMode, 0, 0, ox, oy, scale)
    );

    // 100 mm Scale Calibration Ruler at bottom of overview page
    cmds.push(
      ...buildCalibrationRulerCommands(pad, layout.sheetHeightMm - 18, Math.min(100, availW))
    );

    const overview = downsampleRgbaForOverview(transferRgba, width, height, OVERVIEW_MAX_DIM);
    pages.push({
      widthMm: layout.sheetWidthMm,
      heightMm: layout.sheetHeightMm,
      commands: cmds,
      images: [
        encodePdfImageSpec('OverviewImg', overview.rgba, overview.width, overview.height, allow1Bit),
      ],
    });
  }

  // Exact-scale Tile Pages
  for (let i = 0; i < layout.tiles.length; i++) {
    const tile = layout.tiles[i];
    const cmds: PdfCommand[] = [];
    const images: PdfPageSpec['images'] = [];
    const m = layout.printerMarginMm;

    if (tile.hasArtwork) {
      const crop = cropRgbaRect(
        transferRgba,
        width,
        height,
        tile.u0,
        tile.v0,
        tile.u1,
        tile.v1
      );
      const imgName = `TileIm${i}`;
      images.push(encodePdfImageSpec(imgName, crop.rgba, crop.width, crop.height, allow1Bit));
      cmds.push({
        type: 'image',
        imageName: imgName,
        xMm: tile.pageArtXMm,
        yMm: tile.pageArtYMm,
        wMm: tile.pageArtWMm,
        hMm: tile.pageArtHMm,
      });
    }

    // Printable tile border & overlap trim guides
    cmds.push({
      type: 'rect',
      xMm: m,
      yMm: m,
      wMm: layout.printableWidthMm,
      hMm: layout.printableHeightMm,
      stroke: '#94a3b8',
      strokeWidthMm: 0.2,
      dashMm: [2, 2],
    });

    // Assembly crosshairs at printable corners for multi-tile taping
    if (layout.tiles.length > 1) {
      const corners: Array<[number, number]> = [
        [m, m],
        [m + layout.printableWidthMm, m],
        [m, m + layout.printableHeightMm],
        [m + layout.printableWidthMm, m + layout.printableHeightMm],
      ];
      for (const [cx, cy] of corners) {
        cmds.push(
          { type: 'line', x1Mm: cx - 3.5, y1Mm: cy, x2Mm: cx + 3.5, y2Mm: cy, stroke: '#0f172a', strokeWidthMm: 0.25 },
          { type: 'line', x1Mm: cx, y1Mm: cy - 3.5, x2Mm: cx, y2Mm: cy + 3.5, stroke: '#0f172a', strokeWidthMm: 0.25 }
        );
      }
    }

    // Registration jig lines mapped at exact 1:1 mm scale onto this tile
    cmds.push(
      ...buildJigCommandsForWindow(
        layout,
        config.jigMode,
        tile.worldX0Mm,
        tile.worldY0Mm,
        m,
        m,
        1.0
      )
    );

    // Tile footer header strip outside printable frame
    cmds.push({
      type: 'text',
      xMm: m,
      yMm: Math.max(6, m - 3),
      text: `${title} | Tile ${tile.id} (${i + 1}/${layout.tiles.length}) | ${
        config.mirrorHorizontal ? 'MIRRORED FOR TRANSFER' : 'RIGHT-READING'
      } | 100% Scale`,
      fontSizePt: 7.5,
      color: '#334155',
    });

    // Mini 50 mm scale check bar on first tile if overview page is disabled
    if (i === 0 && !config.includeOverviewPage) {
      cmds.push(...buildCalibrationRulerCommands(m, layout.sheetHeightMm - 5, 50));
    }

    pages.push({
      widthMm: layout.sheetWidthMm,
      heightMm: layout.sheetHeightMm,
      commands: cmds,
      images,
    });
  }

  return pages;
}

/**
 * Build a multi-page exact-scale PDF synchronously (uncompressed streams; OverviewImg downsampled <=1000px).
 */
export function buildTiledTransferPdf(params: BuildTiledTransferPdfParams): Uint8Array {
  return buildPdfDocument(buildTiledTransferPdfPages(params, { allow1BitMono: false }));
}

/**
 * Build a `FlateDecode`-compressed multi-page exact-scale PDF (`Uint8Array`), using 1-bit `/DeviceGray`
 * automatically for monochrome carving outlines and downsampling OverviewImg <= 1000px.
 */
export function buildTiledTransferPdfCompressed(
  params: BuildTiledTransferPdfParams
): Promise<Uint8Array> {
  return buildPdfDocumentCompressed(buildTiledTransferPdfPages(params, { allow1BitMono: true }));
}

/**
 * Build a `FlateDecode`-compressed multi-page exact-scale PDF `Blob` directly from chunks (zero `concatBytes`).
 */
export function buildTiledTransferPdfBlobCompressed(
  params: BuildTiledTransferPdfParams
): Promise<Blob> {
  return buildPdfDocumentBlobCompressed(
    buildTiledTransferPdfPages(params, { allow1BitMono: true })
  );
}

/** Export a standalone exact-mm Vector SVG of the registration jig + artwork frame + 100 mm ruler. */
export function buildRegistrationJigSvg(
  layout: PosterTileLayout,
  jigMode: RegistrationJigMode,
  title: string
): string {
  const fmt = (v: number) => (Math.round(v * 100) / 100).toString();
  const w = layout.totalWidthMm;
  const h = layout.totalHeightMm + 22;
  const m = layout.jigMarginMm;
  const ax0 = m;
  const ay0 = m;
  const aw = layout.artworkWidthMm;
  const ah = layout.artworkHeightMm;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(w)}mm" height="${fmt(h)}mm" viewBox="0 0 ${fmt(w)} ${fmt(h)}">`,
    `  <rect x="0" y="0" width="${fmt(w)}" height="${fmt(h)}" fill="#ffffff" />`,
    `  <!-- Artwork / Block Boundary -->`,
    `  <rect x="${fmt(ax0)}" y="${fmt(ay0)}" width="${fmt(aw)}" height="${fmt(ah)}" fill="none" stroke="#111111" stroke-width="0.35" stroke-dasharray="3 2" />`,
  ];

  const cmds = buildJigCommandsForWindow(layout, jigMode, 0, 0, 0, 0, 1.0);
  for (const cmd of cmds) {
    if (cmd.type === 'line') {
      const dash = cmd.dashMm ? ` stroke-dasharray="${cmd.dashMm.join(' ')}"` : '';
      lines.push(
        `  <line x1="${fmt(cmd.x1Mm)}" y1="${fmt(cmd.y1Mm)}" x2="${fmt(cmd.x2Mm)}" y2="${fmt(cmd.y2Mm)}" stroke="${cmd.stroke}" stroke-width="${cmd.strokeWidthMm ?? 0.3}"${dash} />`
      );
    } else if (cmd.type === 'rect') {
      lines.push(
        `  <rect x="${fmt(cmd.xMm)}" y="${fmt(cmd.yMm)}" width="${fmt(cmd.wMm)}" height="${fmt(cmd.hMm)}" fill="none" stroke="${cmd.stroke ?? '#111111'}" stroke-width="${cmd.strokeWidthMm ?? 0.3}" />`
      );
    } else if (cmd.type === 'circle') {
      lines.push(
        `  <circle cx="${fmt(cmd.cxMm)}" cy="${fmt(cmd.cyMm)}" r="${fmt(cmd.rMm)}" fill="none" stroke="${cmd.stroke ?? '#111111'}" stroke-width="${cmd.strokeWidthMm ?? 0.3}" />`
      );
    }
  }

  // 100 mm ruler at bottom
  const ry = layout.totalHeightMm + 12;
  const rulerLen = Math.min(100, Math.max(40, aw));
  lines.push(
    `  <line x1="${fmt(ax0)}" y1="${fmt(ry)}" x2="${fmt(ax0 + rulerLen)}" y2="${fmt(ry)}" stroke="#111111" stroke-width="0.4" />`
  );
  for (let mm = 0; mm <= rulerLen; mm += 10) {
    const th = mm % 50 === 0 ? 4.5 : 2.5;
    lines.push(
      `  <line x1="${fmt(ax0 + mm)}" y1="${fmt(ry)}" x2="${fmt(ax0 + mm)}" y2="${fmt(ry - th)}" stroke="#111111" stroke-width="0.3" />`
    );
  }
  lines.push(
    `  <text x="${fmt(ax0)}" y="${fmt(ry + 5)}" font-family="sans-serif" font-size="3.2" fill="#333333">${title.replace(
      /[<&>]/g,
      ''
    )} — ${fmt(aw)}×${fmt(ah)} mm (${jigMode}) · ${fmt(rulerLen)} mm scale bar</text>`
  );
  lines.push('</svg>');
  return lines.join('\n');
}
