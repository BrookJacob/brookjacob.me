/**
 * Minimal Zero-Dependency PDF 1.4 Writer
 *
 * Matches the repository's zero-dependency export style (`pngExport.ts`, `zipExport.ts`).
 * Accepts page geometry in top-left **millimeters** so calibration cards and proof
 * comparison reports match physical print dimensions exactly (1 in = 25.4 mm = 72 pt).
 *
 * Supports both synchronous uncompressed PDF assembly (`buildPdfDocument`) and
 * asynchronous `FlateDecode`-compressed assembly (`buildPdfDocumentCompressed` /
 * `buildPdfDocumentBlobCompressed`) with 1-bit `/DeviceGray` and 8-bit `/DeviceRGB` images.
 */

export const MM_TO_PT = 72 / 25.4;

export interface PdfRgbImage {
  name: string; // e.g. 'Im0'
  width: number;
  height: number;
  /** Tightly packed RGB bytes (width * height * 3) or 1-bit/8-bit DeviceGray bytes when colorSpace === 'DeviceGray'. */
  rgbBytes: Uint8Array;
  /** Color space for the PDF image XObject (defaults to 'DeviceRGB'). */
  colorSpace?: 'DeviceRGB' | 'DeviceGray';
  /** Bits per component (defaults to 8; use 1 with colorSpace='DeviceGray' for monochrome line/mask plates). */
  bitsPerComponent?: 1 | 8;
}

export type PdfCommand =
  | {
      type: 'rect';
      xMm: number;
      yMm: number;
      wMm: number;
      hMm: number;
      fill?: string;
      stroke?: string;
      strokeWidthMm?: number;
      dashMm?: number[];
    }
  | {
      type: 'line';
      x1Mm: number;
      y1Mm: number;
      x2Mm: number;
      y2Mm: number;
      stroke: string;
      strokeWidthMm?: number;
      dashMm?: number[];
    }
  | {
      type: 'circle';
      cxMm: number;
      cyMm: number;
      rMm: number;
      fill?: string;
      stroke?: string;
      strokeWidthMm?: number;
    }
  | {
      type: 'text';
      xMm: number;
      yMm: number;
      text: string;
      fontSizePt: number;
      color?: string;
      bold?: boolean;
      align?: 'left' | 'center' | 'right';
    }
  | {
      type: 'image';
      imageName: string;
      xMm: number;
      yMm: number;
      wMm: number;
      hMm: number;
    };

export interface PdfPageSpec {
  widthMm: number;
  heightMm: number;
  commands: PdfCommand[];
  images?: PdfRgbImage[];
}

function fmt(n: number): string {
  return Number.isFinite(n) ? (Math.round(n * 1000) / 1000).toString() : '0';
}

function parseHexToUnitRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [0, 0, 0];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function escapePdfText(text: string): string {
  // Strip non-WinAnsi glyphs safely to ASCII equivalents so standard Helvetica renders cleanly
  const safe = text
    .replace(/Δ/g, 'd')
    .replace(/×/g, 'x')
    .replace(/→/g, '->')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/°/g, ' deg')
    .replace(/[^\x20-\x7E]/g, '?');
  return safe.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function encodeAscii(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function zlibDeflatePdf(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    let blobPart: Uint8Array<ArrayBuffer>;
    if (
      raw.buffer instanceof ArrayBuffer &&
      raw.byteOffset === 0 &&
      raw.byteLength === raw.buffer.byteLength
    ) {
      blobPart = raw as Uint8Array<ArrayBuffer>;
    } else if (raw.buffer instanceof ArrayBuffer) {
      blobPart = raw.subarray(0, raw.byteLength) as Uint8Array<ArrayBuffer>;
    } else {
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      blobPart = copy;
    }
    const cs = new CompressionStream('deflate');
    const stream = new Blob([blobPart]).stream().pipeThrough(cs);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/** Estimate Helvetica string width in pt for simple center/right alignment. */
function estimateTextWidthPt(text: string, fontSizePt: number, bold: boolean): number {
  const factor = bold ? 0.56 : 0.52;
  return text.length * fontSizePt * factor;
}

function buildPageContentStream(page: PdfPageSpec): string {
  const hPt = page.heightMm * MM_TO_PT;
  const toX = (mm: number) => mm * MM_TO_PT;
  const toY = (mm: number) => hPt - mm * MM_TO_PT;

  const lines: string[] = [];

  for (const cmd of page.commands) {
    if (cmd.type === 'rect') {
      const x = toX(cmd.xMm);
      const w = cmd.wMm * MM_TO_PT;
      const h = cmd.hMm * MM_TO_PT;
      const y = hPt - (cmd.yMm + cmd.hMm) * MM_TO_PT;
      lines.push('q');
      if (cmd.dashMm && cmd.dashMm.length > 0) {
        lines.push(`[${cmd.dashMm.map((d) => fmt(d * MM_TO_PT)).join(' ')}] 0 d`);
      }
      if (cmd.fill) {
        const [r, g, b] = parseHexToUnitRgb(cmd.fill);
        lines.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
      }
      if (cmd.stroke) {
        const [r, g, b] = parseHexToUnitRgb(cmd.stroke);
        lines.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG`);
        lines.push(`${fmt((cmd.strokeWidthMm ?? 0.25) * MM_TO_PT)} w`);
      }
      const op = cmd.fill && cmd.stroke ? 'B' : cmd.fill ? 'f' : 'S';
      lines.push(`${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re ${op}`);
      lines.push('Q');
    } else if (cmd.type === 'line') {
      lines.push('q');
      if (cmd.dashMm && cmd.dashMm.length > 0) {
        lines.push(`[${cmd.dashMm.map((d) => fmt(d * MM_TO_PT)).join(' ')}] 0 d`);
      }
      const [r, g, b] = parseHexToUnitRgb(cmd.stroke);
      lines.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG`);
      lines.push(`${fmt((cmd.strokeWidthMm ?? 0.25) * MM_TO_PT)} w`);
      lines.push(`${fmt(toX(cmd.x1Mm))} ${fmt(toY(cmd.y1Mm))} m ${fmt(toX(cmd.x2Mm))} ${fmt(toY(cmd.y2Mm))} l S`);
      lines.push('Q');
    } else if (cmd.type === 'circle') {
      const cx = toX(cmd.cxMm);
      const cy = toY(cmd.cyMm);
      const rad = cmd.rMm * MM_TO_PT;
      const k = 0.55228475 * rad;
      lines.push('q');
      if (cmd.fill) {
        const [r, g, b] = parseHexToUnitRgb(cmd.fill);
        lines.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
      }
      if (cmd.stroke) {
        const [r, g, b] = parseHexToUnitRgb(cmd.stroke);
        lines.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG`);
        lines.push(`${fmt((cmd.strokeWidthMm ?? 0.25) * MM_TO_PT)} w`);
      }
      lines.push(
        `${fmt(cx + rad)} ${fmt(cy)} m`,
        `${fmt(cx + rad)} ${fmt(cy + k)} ${fmt(cx + k)} ${fmt(cy + rad)} ${fmt(cx)} ${fmt(cy + rad)} c`,
        `${fmt(cx - k)} ${fmt(cy + rad)} ${fmt(cx - rad)} ${fmt(cy + k)} ${fmt(cx - rad)} ${fmt(cy)} c`,
        `${fmt(cx - rad)} ${fmt(cy - k)} ${fmt(cx - k)} ${fmt(cy - rad)} ${fmt(cx)} ${fmt(cy - rad)} c`,
        `${fmt(cx + k)} ${fmt(cy - rad)} ${fmt(cx + rad)} ${fmt(cy - k)} ${fmt(cx + rad)} ${fmt(cy)} c`,
        cmd.fill && cmd.stroke ? 'B' : cmd.fill ? 'f' : 'S'
      );
      lines.push('Q');
    } else if (cmd.type === 'text') {
      const [r, g, b] = parseHexToUnitRgb(cmd.color ?? '#1c1b1a');
      const bold = Boolean(cmd.bold);
      const fontKey = bold ? '/F2' : '/F1';
      const safe = escapePdfText(cmd.text);
      const widthEst = estimateTextWidthPt(cmd.text, cmd.fontSizePt, bold);
      let xPt = toX(cmd.xMm);
      if (cmd.align === 'center') xPt -= widthEst / 2;
      else if (cmd.align === 'right') xPt -= widthEst;
      const yPt = toY(cmd.yMm);

      lines.push('BT');
      lines.push(`${fontKey} ${fmt(cmd.fontSizePt)} Tf`);
      lines.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
      lines.push(`1 0 0 1 ${fmt(xPt)} ${fmt(yPt)} Tm`);
      lines.push(`(${safe}) Tj`);
      lines.push('ET');
    } else if (cmd.type === 'image') {
      const x = toX(cmd.xMm);
      const w = cmd.wMm * MM_TO_PT;
      const h = cmd.hMm * MM_TO_PT;
      const y = hPt - (cmd.yMm + cmd.hMm) * MM_TO_PT;
      lines.push('q');
      lines.push(`${fmt(w)} 0 0 ${fmt(h)} ${fmt(x)} ${fmt(y)} cm`);
      lines.push(`/${cmd.imageName} Do`);
      lines.push('Q');
    }
  }

  return lines.join('\n') + '\n';
}

/**
 * Convert RGBA ImageData bytes to tightly packed DeviceRGB bytes for PDF embedding.
 */
export function rgbaToRgbBytes(rgba: Uint8ClampedArray | Uint8Array): Uint8Array {
  const count = Math.floor(rgba.length / 4);
  const out = new Uint8Array(count * 3);
  for (let p = 0, i = 0, j = 0; p < count; p++, i += 4, j += 3) {
    out[j] = rgba[i];
    out[j + 1] = rgba[i + 1];
    out[j + 2] = rgba[i + 2];
  }
  return out;
}

/**
 * Pack RGBA pixels into PDF 1-bit `/DeviceGray /BitsPerComponent 1` rows
 * (MSB first, byte-aligned per scanline: 1 = white, 0 = black).
 */
export function rgbaTo1BitGrayBytes(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  threshold = 128
): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const dstRow = y * rowBytes;
    const srcRow = y * width * 4;
    for (let x = 0; x < width; x++) {
      const si = srcRow + x * 4;
      const luma = 0.2126 * rgba[si] + 0.7152 * rgba[si + 1] + 0.0722 * rgba[si + 2];
      if (luma >= threshold) {
        out[dstRow + (x >> 3)] |= 1 << (7 - (x & 7));
      }
    }
  }
  return out;
}

/**
 * Check whether an RGBA buffer consists strictly of near-black & near-white pixels
 * so it can be encoded losslessly as 1-bit `/DeviceGray /BitsPerComponent 1` in PDF.
 */
export function isBinaryMonochromeRgba(rgba: Uint8ClampedArray | Uint8Array): boolean {
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const isDark = r <= 32 && g <= 32 && b <= 32;
    const isWhite = r >= 242 && g >= 242 && b >= 242;
    if (!isDark && !isWhite) return false;
  }
  return true;
}

const PDF_HEADER = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a,
  0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
]);

function buildPdfXObjectHeader(img: PdfRgbImage, byteLength: number, compressed: boolean): Uint8Array {
  const cs = img.colorSpace ?? 'DeviceRGB';
  const bpc = img.bitsPerComponent ?? 8;
  const filterPart = compressed ? ' /Filter /FlateDecode' : '';
  return encodeAscii(
    `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${cs} /BitsPerComponent ${bpc}${filterPart} /Length ${byteLength} >>\nstream\n`
  );
}

/**
 * Assemble a complete PDF 1.4 byte stream synchronously (uncompressed streams).
 * For vector calibration cards this stays compact (~10-40 KB) and works in Node & all browsers.
 */
export function buildPdfDocument(pages: ReadonlyArray<PdfPageSpec>): Uint8Array {
  const objects: Uint8Array[] = [];
  const addObject = (body: Uint8Array | string): number => {
    const id = objects.length + 1;
    const payload = typeof body === 'string' ? encodeAscii(body) : body;
    objects.push(
      concatBytes([encodeAscii(`${id} 0 obj\n`), payload, encodeAscii('\nendobj\n')])
    );
    return id;
  };

  // Placeholders for Catalog (1) and Pages (2)
  const catalogId = 1;
  const pagesId = 2;
  objects.push(new Uint8Array(0)); // slot 1
  objects.push(new Uint8Array(0)); // slot 2

  const fontRegularId = addObject(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  );
  const fontBoldId = addObject(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  );

  const pageIds: number[] = [];

  for (const page of pages) {
    const xObjectRefs: string[] = [];
    if (page.images && page.images.length > 0) {
      for (const img of page.images) {
        const header = buildPdfXObjectHeader(img, img.rgbBytes.byteLength, false);
        const footer = encodeAscii('\nendstream');
        const imgId = addObject(concatBytes([header, img.rgbBytes, footer]));
        xObjectRefs.push(`/${img.name} ${imgId} 0 R`);
      }
    }

    const contentStr = buildPageContentStream(page);
    const contentBytes = encodeAscii(contentStr);
    const contentId = addObject(
      concatBytes([
        encodeAscii(`<< /Length ${contentBytes.byteLength} >>\nstream\n`),
        contentBytes,
        encodeAscii('\nendstream'),
      ])
    );

    const wPt = fmt(page.widthMm * MM_TO_PT);
    const hPt = fmt(page.heightMm * MM_TO_PT);
    const xObjDict = xObjectRefs.length > 0 ? ` /XObject << ${xObjectRefs.join(' ')} >>` : '';
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >>${xObjDict} >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = encodeAscii(
    `1 0 obj\n<< /Type /Catalog /Pages ${pagesId} 0 R >>\nendobj\n`
  );
  objects[pagesId - 1] = encodeAscii(
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`
  );

  const chunks: Uint8Array[] = [PDF_HEADER];
  const offsets: number[] = [0];
  let byteOffset = PDF_HEADER.byteLength;

  for (const obj of objects) {
    offsets.push(byteOffset);
    chunks.push(obj);
    byteOffset += obj.byteLength;
  }

  const xrefOffset = byteOffset;
  const xrefLines = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer =
    xrefLines.join('\n') +
    `\ntrailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(encodeAscii(trailer));
  return concatBytes(chunks);
}

/**
 * Assemble chunked PDF 1.4 parts with `/Filter /FlateDecode` stream compression.
 * Keeps individual object chunks separate so callers can stream them straight into `new Blob(chunks)`
 * without allocating a single massive contiguous `Uint8Array`.
 */
async function buildPdfDocumentCompressedChunks(
  pages: ReadonlyArray<PdfPageSpec>
): Promise<Uint8Array[]> {
  // Each object is stored as a list of Uint8Array pieces (no per-object concatBytes for big image streams)
  const objectPieces: Uint8Array[][] = [];
  const addObjectPieces = (pieces: Uint8Array[]): number => {
    const id = objectPieces.length + 1;
    objectPieces.push([encodeAscii(`${id} 0 obj\n`), ...pieces, encodeAscii('\nendobj\n')]);
    return id;
  };
  const addObjectAscii = (body: string): number => addObjectPieces([encodeAscii(body)]);

  const catalogId = 1;
  const pagesId = 2;
  objectPieces.push([]); // slot 1
  objectPieces.push([]); // slot 2

  const fontRegularId = addObjectAscii(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  );
  const fontBoldId = addObjectAscii(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  );

  // Pre-compress all image & content streams concurrently in bounded batches
  const flatImages: Array<{ img: PdfRgbImage; pageIdx: number; imgIdx: number }> = [];
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const imgs = pages[pIdx].images;
    if (!imgs) continue;
    for (let iIdx = 0; iIdx < imgs.length; iIdx++) {
      flatImages.push({ img: imgs[iIdx], pageIdx: pIdx, imgIdx: iIdx });
    }
  }

  const compressedImages = new Map<string, { bytes: Uint8Array; compressed: boolean }>();
  const BATCH_SIZE = 4;
  for (let start = 0; start < flatImages.length; start += BATCH_SIZE) {
    const slice = flatImages.slice(start, start + BATCH_SIZE);
    await Promise.all(
      slice.map(async ({ img, pageIdx, imgIdx }) => {
        const deflated = await zlibDeflatePdf(img.rgbBytes);
        const useDeflated = Boolean(deflated && deflated.byteLength < img.rgbBytes.byteLength);
        compressedImages.set(`${pageIdx}:${imgIdx}`, {
          bytes: useDeflated ? deflated! : img.rgbBytes,
          compressed: useDeflated,
        });
      })
    );
  }

  const pageIds: number[] = [];
  const endstreamBytes = encodeAscii('\nendstream');

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    const xObjectRefs: string[] = [];
    if (page.images && page.images.length > 0) {
      for (let iIdx = 0; iIdx < page.images.length; iIdx++) {
        const img = page.images[iIdx];
        const entry = compressedImages.get(`${pIdx}:${iIdx}`)!;
        const header = buildPdfXObjectHeader(img, entry.bytes.byteLength, entry.compressed);
        const imgId = addObjectPieces([header, entry.bytes, endstreamBytes]);
        xObjectRefs.push(`/${img.name} ${imgId} 0 R`);
      }
    }

    const contentRaw = encodeAscii(buildPageContentStream(page));
    const contentDeflated = contentRaw.byteLength > 128 ? await zlibDeflatePdf(contentRaw) : null;
    const useContentDeflate = Boolean(
      contentDeflated && contentDeflated.byteLength < contentRaw.byteLength
    );
    const contentPayload = useContentDeflate ? contentDeflated! : contentRaw;
    const contentHeader = encodeAscii(
      useContentDeflate
        ? `<< /Filter /FlateDecode /Length ${contentPayload.byteLength} >>\nstream\n`
        : `<< /Length ${contentPayload.byteLength} >>\nstream\n`
    );
    const contentId = addObjectPieces([contentHeader, contentPayload, endstreamBytes]);

    const wPt = fmt(page.widthMm * MM_TO_PT);
    const hPt = fmt(page.heightMm * MM_TO_PT);
    const xObjDict = xObjectRefs.length > 0 ? ` /XObject << ${xObjectRefs.join(' ')} >>` : '';
    const pageId = addObjectAscii(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >>${xObjDict} >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objectPieces[catalogId - 1] = [
    encodeAscii(`1 0 obj\n<< /Type /Catalog /Pages ${pagesId} 0 R >>\nendobj\n`),
  ];
  objectPieces[pagesId - 1] = [
    encodeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`
    ),
  ];

  const chunks: Uint8Array[] = [PDF_HEADER];
  const offsets: number[] = [0];
  let byteOffset = PDF_HEADER.byteLength;

  for (const pieces of objectPieces) {
    offsets.push(byteOffset);
    for (const piece of pieces) {
      chunks.push(piece);
      byteOffset += piece.byteLength;
    }
  }

  const xrefOffset = byteOffset;
  const xrefLines = ['xref', `0 ${objectPieces.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i <= objectPieces.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer =
    xrefLines.join('\n') +
    `\ntrailer\n<< /Size ${objectPieces.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(encodeAscii(trailer));
  return chunks;
}

/**
 * Assemble a `FlateDecode`-compressed PDF 1.4 byte array (10×–40× smaller than uncompressed PDFs).
 */
export async function buildPdfDocumentCompressed(
  pages: ReadonlyArray<PdfPageSpec>
): Promise<Uint8Array> {
  const chunks = await buildPdfDocumentCompressedChunks(pages);
  return concatBytes(chunks);
}

/**
 * Assemble a `FlateDecode`-compressed PDF 1.4 `Blob` directly from chunks (zero `concatBytes` copy).
 */
export async function buildPdfDocumentBlobCompressed(
  pages: ReadonlyArray<PdfPageSpec>
): Promise<Blob> {
  const chunks = await buildPdfDocumentCompressedChunks(pages);
  const blobParts: Array<Uint8Array<ArrayBuffer>> = chunks.map((c) => {
    if (c.buffer instanceof ArrayBuffer) {
      return c.byteOffset === 0 && c.byteLength === c.buffer.byteLength
        ? (c as Uint8Array<ArrayBuffer>)
        : (c.subarray(0, c.byteLength) as Uint8Array<ArrayBuffer>);
    }
    const copy = new Uint8Array(c.byteLength);
    copy.set(c);
    return copy;
  });
  return new Blob(blobParts, { type: 'application/pdf' });
}
