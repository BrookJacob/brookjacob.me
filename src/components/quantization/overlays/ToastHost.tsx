/**
 * ToastHost
 *
 * Floating Radix Toast stack anchored to the canvas corner inside the studio
 * shell. Auto-dismisses notices, keeps errors until dismissed, supports an Undo
 * action button, and never shifts the surrounding layout.
 */
import type { FC } from 'react';
import * as Toast from '@radix-ui/react-toast';
import { useToasts, type ToastVariant } from './useToasts';
import { IconClose } from '../../studios/shared/StudioIcons';

const VARIANT_CLASSES: Record<ToastVariant, string> = {
  error:
    'border-red-500/50 bg-paper-bg dark:bg-carbon-bg text-red-900 dark:text-red-200',
  info:
    'border-paper-accent/50 dark:border-carbon-accent/50 bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text',
  notice:
    'border-amber-500/45 bg-paper-bg dark:bg-carbon-bg text-amber-950 dark:text-amber-100',
};

export const ToastHost: FC = () => {
  const toasts = useToasts();

  return (
    <Toast.Provider swipeDirection="right" label="Studio notifications">
      {toasts.map((toast) => (
        <Toast.Root
          key={toast.id}
          open
          type={toast.type}
          duration={toast.duration}
          onOpenChange={(open) => {
            if (!open) toast.onDismiss();
          }}
          className={`pointer-events-auto rounded-xl border shadow-lg p-3 flex items-start gap-2.5 text-xs leading-snug transition-opacity motion-reduce:transition-none data-[swipe=cancel]:translate-x-0 data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=end]:opacity-0 ${VARIANT_CLASSES[toast.variant]}`}
        >
          <div className="flex-1 min-w-0 space-y-0.5">
            <Toast.Title className="font-semibold text-[11px] uppercase tracking-wider opacity-80">
              {toast.title}
            </Toast.Title>
            <Toast.Description className="text-xs break-words">
              {toast.description}
            </Toast.Description>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {toast.actionLabel && toast.onAction && (
              <Toast.Action altText={toast.actionLabel} asChild>
                <button
                  type="button"
                  onClick={toast.onAction}
                  className="px-2 py-1 rounded-md bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-[11px] font-semibold hover:opacity-90 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
                >
                  {toast.actionLabel}
                </button>
              </Toast.Action>
            )}
            <Toast.Close
              aria-label="Dismiss notification"
              className="w-6 h-6 rounded-md flex items-center justify-center opacity-70 hover:opacity-100 hover:bg-paper-border/30 dark:hover:bg-carbon-border/30 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <IconClose className="w-3.5 h-3.5" />
            </Toast.Close>
          </div>
        </Toast.Root>
      ))}

      <Toast.Viewport
        aria-label="Notifications"
        className="pointer-events-none absolute top-14 right-2.5 z-40 flex flex-col gap-2 w-[min(21rem,calc(100%-1.25rem))] list-none p-0 m-0 outline-none"
      />
    </Toast.Provider>
  );
};
