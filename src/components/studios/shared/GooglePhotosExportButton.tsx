/**
 * GooglePhotosExportButton
 *
 * Owner-only export control to save a rendered studio image directly into
 * the owner's app-managed Google Photos album (`BrookJacob Studios`).
 *
 * Includes live encoded file-size estimation against the 25 MB upload limit
 * and PNG / WebP / JPEG compression controls (or accepts controlled format,
 * quality, and size props when a studio already renders shared export controls).
 *
 * Renders `null` for all public visitors.
 */
import { useEffect, useRef, useState, type FC } from 'react';
import { useGooglePhotosOwner } from '../../../hooks/useGooglePhotosOwner';
import {
  GOOGLE_PHOTOS_DEFAULT_ALBUM,
  MAX_CLIENT_UPLOAD_BYTES,
  clearCachedGooglePhotosToken,
  exportBlobToGooglePhotos,
  type GooglePhotosExportResult,
} from '../../../lib/googlePhotosClient';
import {
  DEFAULT_EXPORT_QUALITY,
  EXPORT_IMAGE_FORMAT_OPTIONS,
  clampExportQuality,
  evaluateUploadBudget,
  formatByteSize,
  replaceImageExtension,
  transcodeImageBlob,
  type ExportImageFormat,
} from '../../../lib/imageExport';
import { IconCheck, IconCloudUpload, IconExternalLink } from './StudioIcons';

export interface GooglePhotosExportPayload {
  blob: Blob;
  fileName: string;
  description?: string;
}

export interface GooglePhotosExportButtonProps {
  getExportPayload: () => Promise<GooglePhotosExportPayload | null>;
  albumTitle?: string;
  label?: string;
  variant?: 'full' | 'compact';
  disabled?: boolean;
  className?: string;
  /** Optional controlled export format (defaults to internal state starting at `defaultFormat`). */
  format?: ExportImageFormat;
  /** Optional controlled lossy quality in [0.5, 1.0]. */
  quality?: number;
  onFormatChange?: (format: ExportImageFormat) => void;
  onQualityChange?: (quality: number) => void;
  defaultFormat?: ExportImageFormat;
  defaultQuality?: number;
  /** Hide built-in format/quality selector when the parent dialog already provides shared controls. */
  hideCompressionControls?: boolean;
  /** Optional externally-measured byte size to display without duplicating canvas encoding. */
  previewSizeBytes?: number | null;
  /** True while external preview size is being measured. */
  isEstimatingSize?: boolean;
  onSuccess?: (result: GooglePhotosExportResult) => void;
  onError?: (message: string) => void;
}

export const GooglePhotosExportButton: FC<GooglePhotosExportButtonProps> = ({
  getExportPayload,
  albumTitle = GOOGLE_PHOTOS_DEFAULT_ALBUM,
  label = 'Save to Google Photos',
  variant = 'full',
  disabled = false,
  className = '',
  format: controlledFormat,
  quality: controlledQuality,
  onFormatChange,
  onQualityChange,
  defaultFormat = 'png',
  defaultQuality = DEFAULT_EXPORT_QUALITY,
  hideCompressionControls = false,
  previewSizeBytes,
  isEstimatingSize = false,
  onSuccess,
  onError,
}) => {
  const owner = useGooglePhotosOwner();
  const [internalFormat, setInternalFormat] = useState<ExportImageFormat>(defaultFormat);
  const [internalQuality, setInternalQuality] = useState<number>(
    clampExportQuality(defaultQuality)
  );
  const [isUploading, setIsUploading] = useState(false);
  const [isInternalEstimating, setIsInternalEstimating] = useState(false);
  const [internalSizeBytes, setInternalSizeBytes] = useState<number | null>(null);
  const [savedResult, setSavedResult] = useState<GooglePhotosExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeFormat = controlledFormat ?? internalFormat;
  const activeQuality = clampExportQuality(controlledQuality ?? internalQuality);

  const setFormat = (next: ExportImageFormat) => {
    setSavedResult(null);
    setErrorMsg(null);
    if (onFormatChange) onFormatChange(next);
    else setInternalFormat(next);
  };

  const setQuality = (next: number) => {
    const clamped = clampExportQuality(next);
    setSavedResult(null);
    setErrorMsg(null);
    if (onQualityChange) onQualityChange(clamped);
    else setInternalQuality(clamped);
  };

  // Cache source payload & decoded canvas for instant re-encoding while dragging quality slider
  const sourceCacheRef = useRef<{
    getExportPayload: GooglePhotosExportButtonProps['getExportPayload'];
    payload: GooglePhotosExportPayload;
    canvas: HTMLCanvasElement | null;
  } | null>(null);
  const encodedCacheRef = useRef<{
    format: ExportImageFormat;
    quality: number;
    blob: Blob;
    fileName: string;
    description?: string;
  } | null>(null);

  const useExternalSize = previewSizeBytes !== undefined;
  const shouldEstimateInternally =
    owner.isOwnerUiVisible && variant === 'full' && !disabled && !useExternalSize;

  useEffect(() => {
    if (!shouldEstimateInternally) return;
    let cancelled = false;

    const timer = window.setTimeout(() => {
      void (async () => {
        setIsInternalEstimating(true);
        try {
          let cached = sourceCacheRef.current;
          if (!cached || cached.getExportPayload !== getExportPayload) {
            const payload = await getExportPayload();
            if (cancelled) return;
            if (!payload) {
              sourceCacheRef.current = null;
              encodedCacheRef.current = null;
              setInternalSizeBytes(null);
              return;
            }
            cached = { getExportPayload, payload, canvas: null };
            sourceCacheRef.current = cached;
          }

          const { blob, canvas } = await transcodeImageBlob(
            cached.payload.blob,
            { format: activeFormat, quality: activeQuality },
            cached.canvas
          );
          if (cancelled) return;
          if (canvas) cached.canvas = canvas;
          encodedCacheRef.current = {
            format: activeFormat,
            quality: activeQuality,
            blob,
            fileName: replaceImageExtension(cached.payload.fileName, activeFormat),
            description: cached.payload.description,
          };
          setInternalSizeBytes(blob.size);
        } catch {
          if (!cancelled) {
            setInternalSizeBytes(null);
          }
        } finally {
          if (!cancelled) setIsInternalEstimating(false);
        }
      })();
    }, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [shouldEstimateInternally, getExportPayload, activeFormat, activeQuality]);

  if (!owner.isOwnerUiVisible) {
    return null;
  }

  const resolvedSizeBytes = useExternalSize ? previewSizeBytes : internalSizeBytes;
  const estimating = useExternalSize ? isEstimatingSize : isInternalEstimating;
  const budget =
    typeof resolvedSizeBytes === 'number' && resolvedSizeBytes > 0
      ? evaluateUploadBudget(resolvedSizeBytes, MAX_CLIENT_UPLOAD_BYTES)
      : null;

  const handleExport = async () => {
    setErrorMsg(null);
    setSavedResult(null);
    setIsUploading(true);

    try {
      let uploadBlob: Blob;
      let uploadFileName: string;
      let uploadDescription: string | undefined;

      const enc = encodedCacheRef.current;
      if (
        !useExternalSize &&
        enc &&
        sourceCacheRef.current?.getExportPayload === getExportPayload &&
        enc.format === activeFormat &&
        Math.abs(enc.quality - activeQuality) < 0.001
      ) {
        uploadBlob = enc.blob;
        uploadFileName = enc.fileName;
        uploadDescription = enc.description;
      } else {
        const payload = await getExportPayload();
        if (!payload) {
          throw new Error('Nothing ready to export yet.');
        }
        // When controlled externally (e.g. Pastel Studio), `getExportPayload` already encodes in `activeFormat`/`activeQuality`.
        if (useExternalSize) {
          uploadBlob = payload.blob;
          uploadFileName = payload.fileName;
          uploadDescription = payload.description;
        } else {
          const { blob } = await transcodeImageBlob(
            payload.blob,
            { format: activeFormat, quality: activeQuality },
            sourceCacheRef.current?.canvas
          );
          uploadBlob = blob;
          uploadFileName = replaceImageExtension(payload.fileName, activeFormat);
          uploadDescription = payload.description;
        }
      }

      if (uploadBlob.size > MAX_CLIENT_UPLOAD_BYTES) {
        throw new Error(
          `Image is ${formatByteSize(uploadBlob.size)}, exceeding the ${formatByteSize(MAX_CLIENT_UPLOAD_BYTES)} Google Photos upload limit. Switch to WebP or JPEG, or lower quality.`
        );
      }

      let token = await owner.ensureAccessToken();
      let result: GooglePhotosExportResult;
      try {
        result = await exportBlobToGooglePhotos(token, uploadBlob, {
          fileName: uploadFileName,
          description: uploadDescription,
          albumTitle,
        });
      } catch (firstErr) {
        const errText = firstErr instanceof Error ? firstErr.message : '';
        if (/401|403|auth|token|expired/i.test(errText)) {
          clearCachedGooglePhotosToken();
          token = await owner.connect(false);
          result = await exportBlobToGooglePhotos(token, uploadBlob, {
            fileName: uploadFileName,
            description: uploadDescription,
            albumTitle,
          });
        } else {
          throw firstErr;
        }
      }

      setSavedResult(result);
      onSuccess?.(result);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not save image to Google Photos.';
      setErrorMsg(msg);
      onError?.(msg);
    } finally {
      setIsUploading(false);
    }
  };

  if (variant === 'compact') {
    return (
      <div className={`inline-flex items-center gap-1.5 ${className}`.trim()}>
        <button
          type="button"
          disabled={disabled || isUploading || owner.isBusy}
          onClick={() => void handleExport()}
          className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer transition-colors"
        >
          {isUploading ? (
            <span
              className="w-3 h-3 rounded-full border-2 border-current border-t-transparent animate-spin"
              aria-hidden="true"
            />
          ) : savedResult ? (
            <IconCheck className="w-3.5 h-3.5" />
          ) : (
            <IconCloudUpload className="w-3.5 h-3.5" />
          )}
          <span>{isUploading ? 'Saving…' : savedResult ? 'Saved' : label}</span>
        </button>

        {savedResult?.productUrl && (
          <a
            href={savedResult.productUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
          >
            <span>Open</span>
            <IconExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    );
  }

  const overLimit = Boolean(budget?.exceedsLimit);
  const activeFormatOption =
    EXPORT_IMAGE_FORMAT_OPTIONS.find((o) => o.id === activeFormat) ??
    EXPORT_IMAGE_FORMAT_OPTIONS[0];

  return (
    <div
      className={`space-y-2 ${hideCompressionControls ? '' : 'p-2.5 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 dark:bg-carbon-border/10'} ${className}`.trim()}
    >
      {!hideCompressionControls && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div
              className="inline-flex items-center gap-0.5 p-0.5 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
              role="group"
              aria-label="Google Photos export format"
            >
              {EXPORT_IMAGE_FORMAT_OPTIONS.map((opt) => {
                const selected = opt.id === activeFormat;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    title={opt.hint}
                    onClick={() => setFormat(opt.id)}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                      selected
                        ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg'
                        : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>

            <span
              className={`font-mono text-[10px] ${
                overLimit
                  ? 'text-red-600 dark:text-red-400 font-semibold'
                  : budget?.nearLimit
                    ? 'text-amber-700 dark:text-amber-300 font-semibold'
                    : 'text-paper-muted dark:text-carbon-muted'
              }`}
            >
              {estimating
                ? 'Measuring size…'
                : budget
                  ? `${budget.formattedSize} / ${budget.formattedMax}${overLimit ? ' · Over limit' : ''}`
                  : 'Limit 25 MB'}
            </span>
          </div>

          {budget && (
            <div className="w-full h-1.5 rounded-full bg-paper-border/40 dark:bg-carbon-border/40 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  overLimit
                    ? 'bg-red-500'
                    : budget.nearLimit
                      ? 'bg-amber-500'
                      : 'bg-emerald-500/80'
                }`}
                style={{ width: `${Math.min(100, Math.max(2, budget.pct))}%` }}
              />
            </div>
          )}

          {activeFormatOption.lossy && (
            <label className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-paper-muted dark:text-carbon-muted shrink-0">
                {activeFormatOption.shortLabel} Quality
              </span>
              <input
                type="range"
                min={50}
                max={100}
                step={2}
                value={Math.round(activeQuality * 100)}
                onChange={(e) => setQuality(Number(e.target.value) / 100)}
                className="flex-1 accent-paper-accent cursor-pointer"
              />
              <span className="font-mono text-[10px] w-9 text-right">
                {Math.round(activeQuality * 100)}%
              </span>
            </label>
          )}

          {overLimit && activeFormat === 'png' && (
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md bg-red-500/10 border border-red-500/30 text-[11px] text-red-700 dark:text-red-300">
              <span>
                Lossless PNG ({budget?.formattedSize}) exceeds the 25 MB cap.
              </span>
              <button
                type="button"
                onClick={() => setFormat('webp')}
                className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold text-[10px] shrink-0 hover:bg-red-700 cursor-pointer"
              >
                Use WebP
              </button>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        disabled={disabled || isUploading || owner.isBusy || overLimit}
        onClick={() => void handleExport()}
        className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
      >
        {isUploading ? (
          <>
            <span
              className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin"
              aria-hidden="true"
            />
            <span>Uploading to Google Photos…</span>
          </>
        ) : savedResult ? (
          <>
            <IconCheck className="w-4 h-4" />
            <span>Saved to “{savedResult.albumTitle}”</span>
          </>
        ) : (
          <>
            <IconCloudUpload className="w-4 h-4" />
            <span>
              {overLimit
                ? `Too Large (${budget?.formattedSize} > 25 MB)`
                : budget
                  ? `${label} (${activeFormatOption.shortLabel} · ${budget.formattedSize})`
                  : label}
            </span>
          </>
        )}
      </button>

      {savedResult?.productUrl && (
        <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-300 px-1">
          <span>Uploaded {savedResult.fileName}</span>
          <a
            href={savedResult.productUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold underline"
          >
            <span>Open in Google Photos</span>
            <IconExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}

      {errorMsg && (
        <p role="alert" className="text-[11px] text-red-600 dark:text-red-400 m-0 px-1">
          {errorMsg}
        </p>
      )}
    </div>
  );
};
