/**
 * Shared pure file & dimension helpers for interactive browser studios.
 */

export const PRESET_LABELS: Record<string, string> = {
  sunset: 'Sunset',
  wave: 'Wave',
  forest: 'Forest',
  initial: 'Artwork',
  custom: 'Custom',
};

/** Trigger a browser download for a Blob and revoke the object URL shortly after. */
export const downloadBlob = (blob: Blob, fileName: string): void => {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
};

/** Scale (w, h) down so the longest edge is at most maxDim, preserving aspect ratio. */
export const fitWithin = (w: number, h: number, maxDim: number): { width: number; height: number } => {
  if (w <= maxDim && h <= maxDim) return { width: w, height: h };
  if (w > h) return { width: maxDim, height: Math.max(1, Math.round((h * maxDim) / w)) };
  return { width: Math.max(1, Math.round((w * maxDim) / h)), height: maxDim };
};

/** Strip directory path and extension from a filename for clean export stems. */
export const getFilenameStem = (fileName: string): string => {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dotIdx = base.lastIndexOf('.');
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  const sanitized = stem.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return sanitized || 'artwork';
};
