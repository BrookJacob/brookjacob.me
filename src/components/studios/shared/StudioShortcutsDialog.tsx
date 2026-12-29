/**
 * Keyboard shortcut cheat-sheet dialog (`?` key) shared by boilerplate studios.
 */
import type { FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { IconClose } from './StudioIcons';

export interface StudioShortcutItem {
  keys: string;
  action: string;
  group?: string;
}

export interface StudioShortcutsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  studioTitle: string;
  shortcuts: ReadonlyArray<StudioShortcutItem>;
}

export const StudioShortcutsDialog: FC<StudioShortcutsDialogProps> = ({
  open,
  onOpenChange,
  studioTitle,
  shortcuts,
}) => (
  <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/50 backdrop-blur-xs" />
      <Dialog.Content className="fixed top-1/2 left-1/2 z-[120] -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-2rem)] max-w-md max-h-[80dvh] flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden overscroll-contain focus:outline-none">
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-paper-border dark:border-carbon-border">
          <div>
            <Dialog.Title className="font-serif text-base font-bold m-0">
              Keyboard Shortcuts
            </Dialog.Title>
            <Dialog.Description className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
              {studioTitle}
            </Dialog.Description>
          </div>
          <Dialog.Close asChild>
            <button
              type="button"
              aria-label="Close shortcuts dialog"
              className="p-1.5 rounded-lg text-paper-muted hover:text-paper-text hover:bg-paper-border/30 cursor-pointer"
            >
              <IconClose className="w-4 h-4" />
            </button>
          </Dialog.Close>
        </div>

        <ul className="flex-1 min-h-0 overflow-y-auto p-4 m-0 list-none divide-y divide-paper-border/50 dark:divide-carbon-border/50 text-xs">
          {shortcuts.map((s) => (
            <li key={`${s.keys}-${s.action}`} className="flex items-center justify-between gap-4 py-2">
              <span className="text-paper-text dark:text-carbon-text">{s.action}</span>
              <kbd className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-paper-border dark:border-carbon-border bg-paper-border/20 dark:bg-carbon-border/25 text-paper-text dark:text-carbon-text shrink-0">
                {s.keys}
              </kbd>
            </li>
          ))}
        </ul>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
);
