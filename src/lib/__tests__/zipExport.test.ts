import { describe, it, expect } from 'vitest';
import { buildZipArchive } from '../zipExport';
import { crc32 } from '../pngExport';

describe('buildZipArchive', () => {
  it('builds a valid PKZip STORE archive with matching CRCs and entry data', () => {
    const a = new TextEncoder().encode('hello screen print');
    const b = new Uint8Array([0, 127, 255, 42]);

    const zip = buildZipArchive([
      { name: 'notes.txt', data: a },
      { name: 'plate.bin', data: b },
    ]);

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

    // Local file header signature for first entry
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(14, true)).toBe(crc32(a));
    expect(view.getUint32(18, true)).toBe(a.byteLength);

    // End of central directory record at end of archive
    const eocdOffset = zip.byteLength - 22;
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
    expect(view.getUint16(eocdOffset + 10, true)).toBe(2); // 2 entries

    // Verify first entry payload bytes
    const extracted = zip.subarray(30 + 'notes.txt'.length, 30 + 'notes.txt'.length + a.byteLength);
    expect(new TextDecoder().decode(extracted)).toBe('hello screen print');

    // Verify central directory signature
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    expect(view.getUint32(cdOffset, true)).toBe(0x02014b50);
  });
});
