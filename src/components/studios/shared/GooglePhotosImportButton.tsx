/**
 * GooglePhotosImportButton
 *
 * Owner-only button + Picker API status dialog for importing a photo or scan
 * directly from Google Photos into any interactive studio.
 *
 * Renders `null` for all public visitors.
 */
import { useCallback, useEffect, useRef, useState, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useGooglePhotosOwner } from '../../../hooks/useGooglePhotosOwner';
import {
  clearCachedGooglePhotosToken,
  createPickerSession,
  deletePickerSession,
  fetchPickedMediaAsFile,
  getPickerSession,
  listPickedMediaItems,
  parseDurationToMs,
} from '../../../lib/googlePhotosClient';
import { IconClose, IconExternalLink, IconPhotos, IconWarn } from './StudioIcons';

export interface GooglePhotosImportButtonProps {
  /** Called with the downloaded image File once the user finishes picking. */
  onSelectFile: (file: File) => void | Promise<void>;
  /** Optional longest-edge cap (`4096` for fast studio previews; omit for full-res `=d` scans). */
  maxDim?: number;
  label?: string;
  variant?: 'primary' | 'secondary' | 'compact';
  disabled?: boolean;
  className?: string;
  onError?: (message: string) => void;
}

type PickerPhase = 'idle' | 'authenticating' | 'picking' | 'downloading' | 'error';

const MAX_PICKER_WAIT_MS = 5 * 60 * 1000;

export const GooglePhotosImportButton: FC<GooglePhotosImportButtonProps> = ({
  onSelectFile,
  maxDim,
  label = 'Import from Google Photos',
  variant = 'secondary',
  disabled = false,
  className = '',
  onError,
}) => {
  const owner = useGooglePhotosOwner();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [phase, setPhase] = useState<PickerPhase>('idle');
  const [pickerUrl, setPickerUrl] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const cancelledRef = useRef(false);
  const activeSessionRef = useRef<{ sessionId: string; token: string } | null>(null);
  const popupRef = useRef<Window | null>(null);
  const timerRef = useRef<number | null>(null);

  const cleanupActiveSession = useCallback((closePopup = true) => {
    cancelledRef.current = true;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (closePopup && popupRef.current && !popupRef.current.closed) {
      try {
        popupRef.current.close();
      } catch {
        // Ignore cross-origin window close errors
      }
    }
    popupRef.current = null;

    const active = activeSessionRef.current;
    activeSessionRef.current = null;
    if (active) {
      void deletePickerSession(active.token, active.sessionId);
    }
  }, []);

  useEffect(() => {
    return () => cleanupActiveSession(false);
  }, [cleanupActiveSession]);

  if (!owner.isOwnerUiVisible) {
    return null;
  }

  const handleCancel = () => {
    cleanupActiveSession(true);
    setDialogOpen(false);
    setPhase('idle');
    setPickerUrl(null);
    setPopupBlocked(false);
    setStatusError(null);
  };

  const handleStartPicker = async () => {
    cleanupActiveSession(false);
    cancelledRef.current = false;
    setStatusError(null);
    setPopupBlocked(false);
    setPickerUrl(null);
    setDialogOpen(true);
    setPhase('authenticating');

    try {
      let token = await owner.ensureAccessToken();
      let session;
      try {
        session = await createPickerSession(token, 1);
      } catch (firstErr) {
        // Token may have expired early; clear cache and retry once via consent popup
        clearCachedGooglePhotosToken();
        token = await owner.connect(false);
        session = await createPickerSession(token, 1);
        void firstErr;
      }

      if (cancelledRef.current) {
        void deletePickerSession(token, session.id);
        return;
      }

      activeSessionRef.current = { sessionId: session.id, token };
      const autoCloseUrl = `${session.pickerUri.replace(/\/+$/, '')}/autoclose`;
      setPickerUrl(autoCloseUrl);
      setPhase('picking');

      const popup = window.open(
        autoCloseUrl,
        'brookjacob_google_photos_picker',
        'width=980,height=740,resizable=yes,scrollbars=yes'
      );
      if (!popup) {
        setPopupBlocked(true);
      } else {
        popupRef.current = popup;
        popup.focus();
      }

      const pollIntervalMs = parseDurationToMs(session.pollingConfig?.pollInterval, 3000);
      const deadline = Date.now() + MAX_PICKER_WAIT_MS;

      const pollOnce = async () => {
        if (cancelledRef.current) return;
        if (Date.now() > deadline) {
          cleanupActiveSession(true);
          const msg = 'Google Photos picker timed out. Please try again.';
          setStatusError(msg);
          setPhase('error');
          onError?.(msg);
          return;
        }

        try {
          const latest = await getPickerSession(token, session.id);
          if (cancelledRef.current) return;

          if (latest.mediaItemsSet) {
            if (popupRef.current && !popupRef.current.closed) {
              try {
                popupRef.current.close();
              } catch {
                // Ignore cross-origin close restrictions
              }
            }
            setPhase('downloading');
            const items = await listPickedMediaItems(token, session.id);
            if (cancelledRef.current) return;

            const chosen = items.find((it) => it.type !== 'VIDEO') ?? items[0];
            if (!chosen) {
              throw new Error('No photo was selected in Google Photos.');
            }
            if (chosen.type === 'VIDEO') {
              throw new Error('Videos are not supported here. Please pick a photo.');
            }

            const file = await fetchPickedMediaAsFile(token, chosen, maxDim);
            if (cancelledRef.current) return;

            cleanupActiveSession(true);
            setDialogOpen(false);
            setPhase('idle');
            await onSelectFile(file);
            return;
          }

          const nextDelay = parseDurationToMs(latest.pollingConfig?.pollInterval, pollIntervalMs);
          timerRef.current = window.setTimeout(() => {
            void pollOnce();
          }, nextDelay);
        } catch (pollErr) {
          if (cancelledRef.current) return;
          cleanupActiveSession(true);
          const msg =
            pollErr instanceof Error ? pollErr.message : 'Google Photos import failed.';
          setStatusError(msg);
          setPhase('error');
          onError?.(msg);
        }
      };

      timerRef.current = window.setTimeout(() => {
        void pollOnce();
      }, pollIntervalMs);
    } catch (err) {
      cleanupActiveSession(true);
      const msg =
        err instanceof Error ? err.message : 'Could not open Google Photos Picker.';
      setStatusError(msg);
      setPhase('error');
      onError?.(msg);
    }
  };

  const buttonClasses =
    variant === 'primary'
      ? 'w-full min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer transition-colors'
      : variant === 'compact'
        ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-medium hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer transition-colors'
        : 'w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer transition-colors';

  return (
    <>
      <button
        type="button"
        disabled={disabled || owner.isBusy}
        onClick={() => void handleStartPicker()}
        className={`${buttonClasses} ${className}`.trim()}
      >
        <IconPhotos className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </button>

      <Dialog.Root
        open={dialogOpen}
        onOpenChange={(next) => {
          if (!next) handleCancel();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/50 backdrop-blur-xs" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[120] w-[min(26rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg p-5 text-paper-text dark:text-carbon-text shadow-2xl space-y-4 focus:outline-none">
            <div className="flex items-start justify-between gap-3">
              <div>
                <Dialog.Title className="font-serif text-base font-bold m-0">
                  Import from Google Photos
                </Dialog.Title>
                <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 mb-0">
                  {phase === 'authenticating' && 'Verifying your owner Google Photos session…'}
                  {phase === 'picking' && 'Choose a photo in the Google Photos window and click Done.'}
                  {phase === 'downloading' && 'Downloading selected image into the studio…'}
                  {phase === 'error' && 'Something went wrong while importing from Google Photos.'}
                </Dialog.Description>
              </div>
              <Dialog.Close
                aria-label="Cancel Google Photos import"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-paper-muted hover:text-paper-text hover:bg-paper-border/25 cursor-pointer shrink-0"
              >
                <IconClose className="w-4 h-4" />
              </Dialog.Close>
            </div>

            {(phase === 'authenticating' || phase === 'picking' || phase === 'downloading') && (
              <div className="flex items-center gap-3 p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 text-xs">
                <span
                  className="w-4 h-4 rounded-full border-2 border-blue-600 dark:border-blue-400 border-t-transparent animate-spin shrink-0"
                  aria-hidden="true"
                />
                <span className="font-medium">
                  {phase === 'authenticating' && 'Waiting for Google sign-in…'}
                  {phase === 'picking' && 'Waiting for your selection in Google Photos…'}
                  {phase === 'downloading' && 'Fetching image bytes securely…'}
                </span>
              </div>
            )}

            {phase === 'picking' && pickerUrl && (
              <div className="space-y-2">
                {popupBlocked && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 m-0">
                    Your browser blocked the popup window. Click below to open Google Photos directly:
                  </p>
                )}
                <a
                  href={pickerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors"
                >
                  <span>Open Google Photos Picker</span>
                  <IconExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {phase === 'error' && statusError && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-xl border border-red-500/40 bg-red-500/10 text-xs text-red-700 dark:text-red-300"
              >
                <IconWarn className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{statusError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              {phase === 'error' && (
                <button
                  type="button"
                  onClick={() => void handleStartPicker()}
                  className="px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  Try Again
                </button>
              )}
              <button
                type="button"
                onClick={handleCancel}
                className="px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold hover:bg-paper-border/25 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
};
