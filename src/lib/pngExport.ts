/**
 * Press-Ready PNG Metadata & 1-Bit Encoding Utilities
 *
 * Pure, zero-dependency, stateless helpers:
 *   - CRC32 computation for PNG chunks
 *   - `pHYs` DPI chunk injection / replacement (pixels per meter)
 *   - Binary B&W thresholding (eliminates gray halos on film plates)
 *   - True 1-bit grayscale PNG encoding (colorType=0, bitDepth=1) using native CompressionStream
 */

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const METERS_PER_INCH = 0.0254;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** Compute standard IEEE 802.3 CRC32 used by PNG chunks. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeU32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i);
  }
  return out;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/** Build a complete CRC-verified PNG chunk. */
export function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  const typeBytes = asciiBytes(type);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  writeU32BE(chunk, 8 + data.length, crc32(crcInput));
  return chunk;
}

/** Build a `pHYs` chunk encoding square pixels at the given DPI. */
export function makePhysChunk(dpi: number): Uint8Array {
  const ppm = Math.max(1, Math.round(dpi / METERS_PER_INCH));
  const data = new Uint8Array(9);
  writeU32BE(data, 0, ppm);
  writeU32BE(data, 4, ppm);
  data[8] = 1; // unit specifier: meter
  return makePngChunk('pHYs', data);
}

/**
 * Insert or replace the `pHYs` DPI chunk right after `IHDR` inside a PNG byte array.
 * Returns a new Uint8Array without mutating the input.
 */
export function injectPngDpi(pngBytes: Uint8Array, dpi: number): Uint8Array {
  if (!hasPngSignature(pngBytes)) {
    throw new Error('Input is not a valid PNG byte stream.');
  }

  const physChunk = makePhysChunk(dpi);
  const chunks: Uint8Array[] = [PNG_SIGNATURE];
  let inserted = false;
  let offset = 8;

  while (offset + 12 <= pngBytes.length) {
    const length = readU32BE(pngBytes, offset);
    const totalChunkLen = 12 + length;
    if (offset + totalChunkLen > pngBytes.length) break;

    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7]
    );

    if (type !== 'pHYs') {
      chunks.push(pngBytes.subarray(offset, offset + totalChunkLen));
    }

    if (type === 'IHDR' && !inserted) {
      chunks.push(physChunk);
      inserted = true;
    }

    offset += totalChunkLen;
  }

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  return out;
}

/** Read back DPI from a PNG's `pHYs` chunk (returns null if absent). */
export function readPngDpi(pngBytes: Uint8Array): number | null {
  if (!hasPngSignature(pngBytes)) return null;
  let offset = 8;
  while (offset + 12 <= pngBytes.length) {
    const length = readU32BE(pngBytes, offset);
    if (offset + 12 + length > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7]
    );
    if (type === 'pHYs' && length === 9 && pngBytes[offset + 16] === 1) {
      const ppm = readU32BE(pngBytes, offset + 8);
      return Math.round(ppm * METERS_PER_INCH);
    }
    offset += 12 + length;
  }
  return null;
}

/** Threshold RGBA pixels into binary grayscale bytes (exact 0 or 255). */
export function thresholdRgbaToGray(rgba: Uint8ClampedArray | Uint8Array, threshold = 128): Uint8Array {
  const safeT = Math.max(0, Math.min(255, threshold));
  const pixelCount = Math.floor(rgba.length / 4);
  const out = new Uint8Array(pixelCount);

  for (let i = 0, p = 0; p < pixelCount; p++, i += 4) {
    const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    out[p] = luma >= safeT ? 255 : 0;
  }

  return out;
}

/** Expand grayscale bytes (0 or 255) back into opaque RGBA for 8-bit canvas fallback. */
export function grayToRgba(gray: Uint8Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length * 4);
  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    const v = gray[p];
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

async function zlibCompress(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('CompressionStream is unavailable in this environment.');
  }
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
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

async function finalize1BitPngFromScanlines(
  scanlines: Uint8Array,
  width: number,
  height: number,
  dpi: number
): Promise<Uint8Array> {
  const ihdrData = new Uint8Array(13);
  writeU32BE(ihdrData, 0, width);
  writeU32BE(ihdrData, 4, height);
  ihdrData[8] = 1; // bit depth: 1
  ihdrData[9] = 0; // color type: grayscale
  ihdrData[10] = 0; // compression: deflate
  ihdrData[11] = 0; // filter: adaptive
  ihdrData[12] = 0; // interlace: none

  const compressed = await zlibCompress(scanlines);

  const ihdrChunk = makePngChunk('IHDR', ihdrData);
  const physChunk = makePhysChunk(dpi);
  const idatChunk = makePngChunk('IDAT', compressed);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(
    PNG_SIGNATURE.length + ihdrChunk.length + physChunk.length + idatChunk.length + iendChunk.length
  );
  let cursor = 0;
  for (const part of [PNG_SIGNATURE, ihdrChunk, physChunk, idatChunk, iendChunk]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

/**
 * Encode binary grayscale bytes (0 = black, >=128 = white) as a genuine
 * 1-bit grayscale PNG (`colorType = 0`, `bitDepth = 1`) with `pHYs` DPI metadata.
 */
export async function encode1BitGrayscalePng(
  gray: Uint8Array,
  width: number,
  height: number,
  dpi: number
): Promise<Uint8Array> {
  const rowBytes = Math.ceil(width / 8);
  const scanlines = new Uint8Array((rowBytes + 1) * height);

  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowBytes + 1);
    scanlines[dstRow] = 0; // filter type: None
    const srcRow = y * width;

    for (let x = 0; x < width; x++) {
      if (gray[srcRow + x] >= 128) {
        const byteIdx = dstRow + 1 + (x >> 3);
        const bitPos = 7 - (x & 7);
        scanlines[byteIdx] |= 1 << bitPos;
      }
    }
  }

  return finalize1BitPngFromScanlines(scanlines, width, height, dpi);
}

/**
 * Encode a 1-bit grayscale PNG directly from a `(x, y) => boolean` white-pixel predicate
 * without allocating an intermediate full-size 8-bit grayscale mask buffer.
 */
export async function encode1BitGrayscalePngFromPredicate(
  width: number,
  height: number,
  dpi: number,
  isWhiteAt: (x: number, y: number) => boolean
): Promise<Uint8Array> {
  const rowBytes = Math.ceil(width / 8);
  const scanlines = new Uint8Array((rowBytes + 1) * height);

  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowBytes + 1);
    scanlines[dstRow] = 0; // filter type: None
    for (let x = 0; x < width; x++) {
      if (isWhiteAt(x, y)) {
        scanlines[dstRow + 1 + (x >> 3)] |= 1 << (7 - (x & 7));
      }
    }
  }

  return finalize1BitPngFromScanlines(scanlines, width, height, dpi);
}

/**
 * Encode a 1-bit grayscale PNG directly from a sub-rectangle of an RGBA buffer
 * (avoids allocating both an RGBA crop buffer and an intermediate 8-bit gray mask).
 */
export async function encode1BitGrayscalePngFromRgbaRect(
  rgba: Uint8ClampedArray | Uint8Array,
  srcWidth: number,
  x0: number,
  y0: number,
  width: number,
  height: number,
  dpi: number,
  threshold = 128
): Promise<Uint8Array> {
  const safeT = Math.max(0, Math.min(255, threshold));
  const rowBytes = Math.ceil(width / 8);
  const scanlines = new Uint8Array((rowBytes + 1) * height);

  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowBytes + 1);
    scanlines[dstRow] = 0;
    const srcRow = ((y0 + y) * srcWidth + x0) * 4;
    for (let x = 0; x < width; x++) {
      const si = srcRow + x * 4;
      const luma = 0.2126 * rgba[si] + 0.7152 * rgba[si + 1] + 0.0722 * rgba[si + 2];
      if (luma >= safeT) {
        scanlines[dstRow + 1 + (x >> 3)] |= 1 << (7 - (x & 7));
      }
    }
  }

  return finalize1BitPngFromScanlines(scanlines, width, height, dpi);
}
