import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPORT_QUALITY,
  EXPORT_IMAGE_FORMAT_OPTIONS,
  GOOGLE_PHOTOS_MAX_UPLOAD_BYTES,
  clampExportQuality,
  evaluateUploadBudget,
  formatByteSize,
  getExtensionForFormat,
  getMimeForFormat,
  replaceImageExtension,
  transcodeImageBlob,
} from '../imageExport';

describe('imageExport utilities', () => {
  it('formats byte sizes cleanly across B, KB, and MB ranges', () => {
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(-10)).toBe('0 B');
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(1536)).toBe('1.5 KB');
    expect(formatByteSize(240 * 1024)).toBe('240 KB');
    expect(formatByteSize(4.25 * 1024 * 1024)).toBe('4.25 MB');
    expect(formatByteSize(18.6 * 1024 * 1024)).toBe('18.6 MB');
    expect(formatByteSize(25 * 1024 * 1024)).toBe('25.0 MB');
  });

  it('evaluates the 25 MB Google Photos upload budget accurately', () => {
    const safe = evaluateUploadBudget(5 * 1024 * 1024);
    expect(safe.exceedsLimit).toBe(false);
    expect(safe.nearLimit).toBe(false);
    expect(safe.pct).toBe(20);
    expect(safe.formattedMax).toBe('25.0 MB');

    const near = evaluateUploadBudget(22 * 1024 * 1024);
    expect(near.exceedsLimit).toBe(false);
    expect(near.nearLimit).toBe(true);

    const over = evaluateUploadBudget(GOOGLE_PHOTOS_MAX_UPLOAD_BYTES + 1024 * 1024);
    expect(over.exceedsLimit).toBe(true);
    expect(over.nearLimit).toBe(false);
    expect(over.formattedSize).toBe('26.0 MB');
  });

  it('clamps quality and resolves MIME types, extensions, and filenames', () => {
    expect(clampExportQuality(0.1)).toBe(0.5);
    expect(clampExportQuality(1.5)).toBe(1.0);
    expect(clampExportQuality(Number.NaN)).toBe(DEFAULT_EXPORT_QUALITY);
    expect(clampExportQuality(0.88)).toBe(0.88);

    expect(EXPORT_IMAGE_FORMAT_OPTIONS.map((o) => o.id)).toEqual(['png', 'webp', 'jpeg']);
    expect(getMimeForFormat('png')).toBe('image/png');
    expect(getMimeForFormat('webp')).toBe('image/webp');
    expect(getMimeForFormat('jpeg')).toBe('image/jpeg');

    expect(getExtensionForFormat('png')).toBe('png');
    expect(getExtensionForFormat('webp')).toBe('webp');
    expect(getExtensionForFormat('jpeg')).toBe('jpg');

    expect(replaceImageExtension('sunset-neocolor.png', 'webp')).toBe('sunset-neocolor.webp');
    expect(replaceImageExtension('sunset-neocolor.jpeg', 'png')).toBe('sunset-neocolor.png');
    expect(replaceImageExtension('sunset-neocolor', 'jpeg')).toBe('sunset-neocolor.jpg');
  });

  it('returns original PNG blob untouched when transcoding PNG to PNG', async () => {
    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const res = await transcodeImageBlob(pngBlob, { format: 'png', quality: 0.92 });
    expect(res.blob).toBe(pngBlob);
  });
});
