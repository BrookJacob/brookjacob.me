/**
 * Shared client-side image export encoding, compression, and upload-budget helpers.
 *
 * Pure formatting/budget functions have zero DOM dependencies so they are unit-testable
 * in Node; browser canvas encoding supports PNG (lossless), WebP, and JPEG (with alpha
 * flattened onto a solid paper/white background).
 */

export type ExportImageFormat = 'png' | 'webp' | 'jpeg';

export interface ExportImageOptions {
  format: ExportImageFormat;
  /** Compression quality in [0.5, 1.0] (applies to 'webp' and 'jpeg'; ignored for 'png'). */
  quality: number;
  /** Background hex used when flattening transparency for JPEG (default '#ffffff'). */
  jpegBackgroundHex?: string;
}

export interface ExportFormatOption {
  id: ExportImageFormat;
  label: string;
  shortLabel: string;
  mimeType: 'image/png' | 'image/webp' | 'image/jpeg';
  extension: 'png' | 'webp' | 'jpg';
  lossy: boolean;
  hint: string;
}

export const GOOGLE_PHOTOS_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const DEFAULT_EXPORT_QUALITY = 0.92;
export const MIN_EXPORT_QUALITY = 0.5;
export const MAX_EXPORT_QUALITY = 1.0;

export const EXPORT_IMAGE_FORMAT_OPTIONS: ReadonlyArray<ExportFormatOption> = [
  {
    id: 'png',
    label: 'PNG (Lossless)',
    shortLabel: 'PNG',
    mimeType: 'image/png',
    extension: 'png',
    lossy: false,
    hint: 'Lossless archival file with DPI metadata; largest file size.',
  },
  {
    id: 'webp',
    label: 'WebP (Compact)',
    shortLabel: 'WebP',
    mimeType: 'image/webp',
    extension: 'webp',
    lossy: true,
    hint: 'Sharp, much smaller file size at 85–95% quality; supported by Google Photos.',
  },
  {
    id: 'jpeg',
    label: 'JPEG (Universal)',
    shortLabel: 'JPEG',
    mimeType: 'image/jpeg',
    extension: 'jpg',
    lossy: true,
    hint: 'Compact and universally compatible; ideal for large textured pastel exports.',
  },
];

export function clampExportQuality(quality: number): number {
  if (!Number.isFinite(quality)) return DEFAULT_EXPORT_QUALITY;
  return Math.min(MAX_EXPORT_QUALITY, Math.max(MIN_EXPORT_QUALITY, quality));
}

export function getFormatOption(format: ExportImageFormat): ExportFormatOption {
  return (
    EXPORT_IMAGE_FORMAT_OPTIONS.find((opt) => opt.id === format) ??
    EXPORT_IMAGE_FORMAT_OPTIONS[0]
  );
}

export function getMimeForFormat(
  format: ExportImageFormat
): 'image/png' | 'image/webp' | 'image/jpeg' {
  return getFormatOption(format).mimeType;
}

export function getExtensionForFormat(format: ExportImageFormat): 'png' | 'webp' | 'jpg' {
  return getFormatOption(format).extension;
}

export function replaceImageExtension(fileName: string, format: ExportImageFormat): string {
  const ext = getExtensionForFormat(format);
  const trimmed = fileName.trim() || `studio-export.${ext}`;
  if (/\.(png|jpe?g|webp)$/i.test(trimmed)) {
    return trimmed.replace(/\.(png|jpe?g|webp)$/i, `.${ext}`);
  }
  return `${trimmed}.${ext}`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}

export interface UploadBudgetStatus {
  bytes: number;
  maxBytes: number;
  ratio: number;
  pct: number;
  exceedsLimit: boolean;
  nearLimit: boolean;
  formattedSize: string;
  formattedMax: string;
}

export function evaluateUploadBudget(
  bytes: number,
  maxBytes = GOOGLE_PHOTOS_MAX_UPLOAD_BYTES
): UploadBudgetStatus {
  const safeBytes = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  const safeMax = Math.max(1, maxBytes);
  const ratio = safeBytes / safeMax;
  return {
    bytes: safeBytes,
    maxBytes: safeMax,
    ratio,
    pct: Math.round(ratio * 1000) / 10,
    exceedsLimit: safeBytes > safeMax,
    nearLimit: safeBytes <= safeMax && ratio >= 0.8,
    formattedSize: formatByteSize(safeBytes),
    formattedMax: formatByteSize(safeMax),
  };
}

function canvasToBlobWithMime(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Failed to encode image as ${mimeType}.`));
      },
      mimeType,
      quality
    );
  });
}

/**
 * Encode an HTMLCanvasElement to PNG (lossless), WebP, or JPEG at the requested quality.
 * For JPEG, flattens transparent pixels onto `jpegBackgroundHex` (default white).
 */
export async function encodeCanvasToBlob(
  canvas: HTMLCanvasElement,
  options: ExportImageOptions
): Promise<Blob> {
  const quality = clampExportQuality(options.quality);

  if (options.format === 'png') {
    return canvasToBlobWithMime(canvas, 'image/png');
  }

  if (options.format === 'jpeg') {
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const ctx = flat.getContext('2d');
    if (ctx) {
      ctx.fillStyle = options.jpegBackgroundHex || '#ffffff';
      ctx.fillRect(0, 0, flat.width, flat.height);
      ctx.drawImage(canvas, 0, 0);
      return canvasToBlobWithMime(flat, 'image/jpeg', quality);
    }
    return canvasToBlobWithMime(canvas, 'image/jpeg', quality);
  }

  // WebP: verify the browser actually encoded WebP (Safari <16 fell back silently to PNG)
  const webpBlob = await canvasToBlobWithMime(canvas, 'image/webp', quality);
  if (webpBlob.type === 'image/webp') {
    return webpBlob;
  }
  return encodeCanvasToBlob(canvas, { ...options, format: 'jpeg' });
}

/** Decode an existing image Blob (e.g. lossless PNG) into an offscreen HTMLCanvasElement once. */
export async function decodeBlobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas context unavailable.');
      ctx.drawImage(bitmap, 0, 0);
      return canvas;
    } finally {
      bitmap.close();
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image blob for compression.'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable.');
    ctx.drawImage(img, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Re-encode a source image Blob (or cached decoded canvas) into the requested format & quality.
 * When `format === 'png'` and `sourceBlob` is already a PNG, returns `sourceBlob` without re-encoding.
 */
export async function transcodeImageBlob(
  sourceBlob: Blob,
  options: ExportImageOptions,
  cachedCanvas?: HTMLCanvasElement | null
): Promise<{ blob: Blob; canvas: HTMLCanvasElement | null }> {
  if (
    options.format === 'png' &&
    (!sourceBlob.type || sourceBlob.type === 'image/png')
  ) {
    return { blob: sourceBlob, canvas: cachedCanvas ?? null };
  }
  const canvas = cachedCanvas ?? (await decodeBlobToCanvas(sourceBlob));
  const blob = await encodeCanvasToBlob(canvas, options);
  return { blob, canvas };
}
