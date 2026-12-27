/**
 * GooglePhotosExportButton
 *
 * Owner-only button to save a rendered studio PNG/JPEG directly into
 * the owner's app-managed Google Photos album (`BrookJacob Studios`).
 *
 * Renders `null` for all public visitors.
 */
import { useState, type FC } from 'react';
import { useGooglePhotosOwner } from '../../../hooks/useGooglePhotosOwner';
import {
  GOOGLE_PHOTOS_DEFAULT_ALBUM,
  clearCachedGooglePhotosToken,
  exportBlobToGooglePhotos,
  type GooglePhotosExportResult,
} from '../../../lib/googlePhotosClient';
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
  onSuccess,
  onError,
}) => {
  const owner = useGooglePhotosOwner();
  const [isUploading, setIsUploading] = useState(false);
  const [savedResult, setSavedResult] = useState<GooglePhotosExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!owner.isOwnerUiVisible) {
    return null;
  }

  const handleExport = async () => {
    setErrorMsg(null);
    setSavedResult(null);
    setIsUploading(true);

    try {
      const payload = await getExportPayload();
      if (!payload) {
        throw new Error('Nothing ready to export yet.');
      }

      let token = await owner.ensureAccessToken();
      let result: GooglePhotosExportResult;
      try {
        result = await exportBlobToGooglePhotos(token, payload.blob, {
          fileName: payload.fileName,
          description: payload.description,
          albumTitle,
        });
      } catch (firstErr) {
        const errText = firstErr instanceof Error ? firstErr.message : '';
        if (/401|403|auth|token|expired/i.test(errText)) {
          clearCachedGooglePhotosToken();
          token = await owner.connect(false);
          result = await exportBlobToGooglePhotos(token, payload.blob, {
            fileName: payload.fileName,
            description: payload.description,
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

  return (
    <div className={`space-y-2 ${className}`.trim()}>
      <button
        type="button"
        disabled={disabled || isUploading || owner.isBusy}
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
            <span>{label}</span>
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
