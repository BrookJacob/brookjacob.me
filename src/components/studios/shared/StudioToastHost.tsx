/**
 * Shared floating Radix Toast notification host for boilerplate studios.
 */
import type { FC } from 'react';
import * as Toast from '@radix-ui/react-toast';
import { IconClose } from './StudioIcons';

export interface StudioNotice {
  id: number;
  message: string;
  variant: 'info' | 'error' | 'notice';
  actionLabel?: string;
  onAction?: () => void;
}

export interface StudioToastHostProps {
  notices: ReadonlyArray<StudioNotice>;
  onDismiss: (id: number) => void;
}

export const StudioToastHost: FC<StudioToastHostProps> = ({ notices, onDismiss }) => (
  <>
    {notices.map((notice) => (
      <Toast.Root
        key={notice.id}
        open
        onOpenChange={(open) => {
          if (!open) onDismiss(notice.id);
        }}
        duration={notice.variant === 'error' ? 2_147_483_647 : 4500}
        type={notice.variant === 'error' ? 'foreground' : 'background'}
        className={`pointer-events-auto flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-xl border shadow-lg text-xs ${
          notice.variant === 'error'
            ? 'border-red-500/50 bg-paper-bg dark:bg-carbon-bg text-red-900 dark:text-red-200'
            : notice.variant === 'notice'
            ? 'border-amber-500/45 bg-paper-bg dark:bg-carbon-bg text-amber-950 dark:text-amber-100'
            : 'border-paper-accent/50 dark:border-carbon-accent/50 bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text'
        }`}
      >
        <div className="flex-1 min-w-0 space-y-1">
          <Toast.Description className="m-0 leading-snug">{notice.message}</Toast.Description>
          {notice.actionLabel && notice.onAction && (
            <Toast.Action asChild altText={notice.actionLabel}>
              <button
                type="button"
                onClick={notice.onAction}
                className="text-[11px] font-semibold underline text-paper-accent dark:text-carbon-accent cursor-pointer"
              >
                {notice.actionLabel}
              </button>
            </Toast.Action>
          )}
        </div>
        <Toast.Close
          aria-label="Dismiss notification"
          className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
        >
          <IconClose className="w-3.5 h-3.5" />
        </Toast.Close>
      </Toast.Root>
    ))}

    <Toast.Viewport className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[min(340px,calc(100vw-2rem))] max-w-full list-none m-0 p-0 outline-none pointer-events-none" />
  </>
);
