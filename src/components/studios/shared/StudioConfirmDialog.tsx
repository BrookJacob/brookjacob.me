/**
 * Shared Radix Primitive Alert & Confirmation Modal
 *
 * Replaces native `window.alert` / `window.confirm` dialogs with an accessible
 * modal built on `@radix-ui/react-dialog` using `role="alertdialog"` semantics:
 * - Focuses the safe Cancel action (or acknowledge button for alerts) on open
 * - Traps focus, restores focus on close, and supports `Esc` dismissal
 * - Blocks accidental backdrop clicks so destructive actions require explicit choice
 */
import { useRef, type FC, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { IconClose, IconWarn } from './StudioIcons';

export interface StudioConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  /** Optional extra content rendered below the description (kept outside `aria-describedby`). */
  children?: ReactNode;
  /** Visual tone: `'danger'` styles the confirm button destructively and displays a warning icon. */
  variant?: 'danger' | 'default';
  confirmLabel?: string;
  /** Pass `null` for a single-action alert modal with no Cancel button. */
  cancelLabel?: string | null;
  /** Disables actions and prevents dismissal while an async confirmation handler is running. */
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
}

const FOCUS_RING_CLS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent';

export const StudioConfirmDialog: FC<StudioConfirmDialogProps> = ({
  open,
  onOpenChange,
  title,
  description,
  children,
  variant = 'default',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  busy = false,
  onConfirm,
}) => {
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const hasCancel = cancelLabel !== null;
  const isDanger = variant === 'danger';

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    onOpenChange(next);
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/50 backdrop-blur-xs" />
        <Dialog.Content
          role="alertdialog"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (hasCancel) {
              cancelBtnRef.current?.focus();
            } else {
              confirmBtnRef.current?.focus();
            }
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
          className="fixed left-1/2 top-1/2 z-[120] w-[min(26rem,calc(100vw-1.5rem))] max-h-[85dvh] -translate-x-1/2 -translate-y-1/2 flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden overscroll-contain focus:outline-none"
        >
          <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
            <div className="flex items-start gap-3 min-w-0">
              {isDanger && (
                <span
                  aria-hidden="true"
                  className="mt-0.5 w-8 h-8 rounded-lg border border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300 flex items-center justify-center shrink-0"
                >
                  <IconWarn className="w-4 h-4" />
                </span>
              )}
              <div className="min-w-0">
                <Dialog.Title className="font-serif text-base font-bold m-0 leading-snug">
                  {title}
                </Dialog.Title>
                <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-1 mb-0 leading-relaxed">
                  {description}
                </Dialog.Description>
              </div>
            </div>

            <Dialog.Close asChild>
              <button
                type="button"
                disabled={busy}
                aria-label="Close dialog"
                className={`min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-paper-muted hover:text-paper-text dark:text-carbon-muted dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/30 disabled:opacity-40 cursor-pointer shrink-0 ${FOCUS_RING_CLS}`}
              >
                <IconClose className="w-4 h-4" />
              </button>
            </Dialog.Close>
          </div>

          {children && (
            <div className="px-5 pb-3 overflow-y-auto text-xs">
              {children}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15">
            {hasCancel && (
              <Dialog.Close asChild>
                <button
                  ref={cancelBtnRef}
                  type="button"
                  disabled={busy}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/20 dark:hover:bg-carbon-border/25 disabled:opacity-50 cursor-pointer ${FOCUS_RING_CLS}`}
                >
                  {cancelLabel}
                </button>
              </Dialog.Close>
            )}
            <button
              ref={confirmBtnRef}
              type="button"
              disabled={busy}
              onClick={() => void onConfirm()}
              className={
                isDanger
                  ? 'min-h-[36px] px-4 py-1.5 rounded-lg bg-red-600 dark:bg-red-500 text-white text-xs font-semibold hover:bg-red-700 dark:hover:bg-red-600 disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 dark:focus-visible:outline-red-400'
                  : `min-h-[36px] px-4 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer ${FOCUS_RING_CLS}`
              }
            >
              {confirmLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
