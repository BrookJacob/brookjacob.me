/**
 * Minimal Zero-Dependency ZIP Archive Builder (STORE method, CRC32-verified)
 *
 * Ideal for bundling already-compressed PNG plates plus SVGs and recipe notes
 * into a single click download without shipping a ~100 KB zip dependency.
 */
import { crc32 } from './pngExport';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function writeU16LE(view: DataView, offset: number, val: number): void {
  view.setUint16(offset, val & 0xffff, true);
}

function writeU32LE(view: DataView, offset: number, val: number): void {
  view.setUint32(offset, val >>> 0, true);
}

function encodeUtf8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

/** Build a valid PKZip archive using STORE (uncompressed) entries with UTF-8 filenames. */
export function buildZipArchive(entries: ReadonlyArray<ZipEntry>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  // Fixed DOS timestamp (2026-01-01 00:00:00) for deterministic archives
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const nameBytes = encodeUtf8(entry.name);
    const data = entry.data;
    const checksum = crc32(data);
    const size = data.byteLength;

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lfv = new DataView(lfh.buffer);
    writeU32LE(lfv, 0, 0x04034b50); // signature
    writeU16LE(lfv, 4, 20);         // version needed (2.0)
    writeU16LE(lfv, 6, 0x0800);     // general purpose bit flag: UTF-8
    writeU16LE(lfv, 8, 0);          // compression: STORE (0)
    writeU16LE(lfv, 10, dosTime);
    writeU16LE(lfv, 12, dosDate);
    writeU32LE(lfv, 14, checksum);
    writeU32LE(lfv, 18, size);
    writeU32LE(lfv, 22, size);
    writeU16LE(lfv, 26, nameBytes.length);
    writeU16LE(lfv, 28, 0);         // extra length
    lfh.set(nameBytes, 30);

    localParts.push(lfh, data);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cdh.buffer);
    writeU32LE(cdv, 0, 0x02014b50); // signature
    writeU16LE(cdv, 4, 20);         // version made by
    writeU16LE(cdv, 6, 20);         // version needed
    writeU16LE(cdv, 8, 0x0800);     // UTF-8 flag
    writeU16LE(cdv, 10, 0);         // STORE
    writeU16LE(cdv, 12, dosTime);
    writeU16LE(cdv, 14, dosDate);
    writeU32LE(cdv, 16, checksum);
    writeU32LE(cdv, 20, size);
    writeU32LE(cdv, 24, size);
    writeU16LE(cdv, 28, nameBytes.length);
    writeU16LE(cdv, 30, 0);         // extra length
    writeU16LE(cdv, 32, 0);         // comment length
    writeU16LE(cdv, 34, 0);         // disk number
    writeU16LE(cdv, 36, 0);         // internal attrs
    writeU32LE(cdv, 38, 0);         // external attrs
    writeU32LE(cdv, 42, localOffset);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    localOffset += lfh.byteLength + data.byteLength;
  }

  const centralDirOffset = localOffset;
  let centralDirSize = 0;
  for (const c of centralParts) centralDirSize += c.byteLength;

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdv = new DataView(eocd.buffer);
  writeU32LE(eocdv, 0, 0x06054b50);
  writeU16LE(eocdv, 4, 0);
  writeU16LE(eocdv, 6, 0);
  writeU16LE(eocdv, 8, entries.length);
  writeU16LE(eocdv, 10, entries.length);
  writeU32LE(eocdv, 12, centralDirSize);
  writeU32LE(eocdv, 16, centralDirOffset);
  writeU16LE(eocdv, 20, 0);

  const totalSize = centralDirOffset + centralDirSize + eocd.byteLength;
  const archive = new Uint8Array(totalSize);
  let cursor = 0;
  for (const p of localParts) {
    archive.set(p, cursor);
    cursor += p.byteLength;
  }
  for (const p of centralParts) {
    archive.set(p, cursor);
    cursor += p.byteLength;
  }
  archive.set(eocd, cursor);

  return archive;
}
