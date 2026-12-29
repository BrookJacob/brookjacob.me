/**
 * Shared Tabbed Export Dialog & Reusable Recipe/Notes Tab
 *
 * Eliminates repeated Radix Dialog chrome and JSON/Notes export boilerplate
 * across StudioShell studios.
 */
import { useRef, type ChangeEvent, type FC, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import { IconClose, IconExport, IconUpload } from './StudioIcons';
import { exportPlainText, exportSettingsJson, parseSettingsJson } from './settingsIO';
import { STUDIO_TAB_TRIGGER_CLS } from './studioClasses';

export interface StudioExportTabSpec {
  id: string;
  label: string;
  content: ReactNode;
}

export interface StudioExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  tabs: ReadonlyArray<StudioExportTabSpec>;
  defaultTab?: string;
  footerNote?: string;
}

export const StudioExportDialog: FC<StudioExportDialogProps> = ({
  open,
  onOpenChange,
  title,
  description,
  tabs,
  defaultTab,
  footerNote = 'Draft settings auto-save locally in your browser.',
}) => (
  <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-xs" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[100] w-[min(34rem,calc(100vw-1.5rem))] max-h-[85dvh] -translate-x-1/2 -translate-y-1/2 flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden focus:outline-none">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-paper-border dark:border-carbon-border shrink-0">
          <div>
            <Dialog.Title className="font-serif text-lg font-bold m-0 leading-tight">
              {title}
            </Dialog.Title>
            <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 mb-0">
              {description}
            </Dialog.Description>
          </div>
          <Dialog.Close
            aria-label="Close export dialog"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-paper-muted hover:text-paper-text hover:bg-paper-border/30 cursor-pointer shrink-0"
          >
            <IconClose className="w-4 h-4" />
          </Dialog.Close>
        </div>

        <Tabs.Root defaultValue={defaultTab ?? tabs[0]?.id} className="flex flex-col flex-1 min-h-0">
          <Tabs.List
            aria-label="Export categories"
            className="flex items-center gap-1 px-4 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 overflow-x-auto shrink-0"
          >
            {tabs.map((tab) => (
              <Tabs.Trigger key={tab.id} value={tab.id} className={STUDIO_TAB_TRIGGER_CLS}>
                {tab.label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          {tabs.map((tab) => (
            <Tabs.Content
              key={tab.id}
              value={tab.id}
              className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0 text-xs focus:outline-none"
            >
              {tab.content}
            </Tabs.Content>
          ))}
        </Tabs.Root>

        <div className="px-5 py-3 border-t border-paper-border dark:border-carbon-border flex items-center justify-between gap-3 text-[11px] text-paper-muted shrink-0">
          <span>{footerNote}</span>
          <Dialog.Close asChild>
            <button
              type="button"
              className="px-3 py-1 rounded-lg border border-paper-border font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 cursor-pointer"
            >
              Done
            </button>
          </Dialog.Close>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
);

export interface StudioRecipeNotesTabProps<T> {
  studioId: string;
  fileStem: string;
  snapshot: T;
  notesText: string;
  validate: (raw: unknown) => T | null;
  onImport: (imported: T) => void;
  onNotify: (msg: string, variant?: 'info' | 'error') => void;
}

export function StudioRecipeNotesTab<T>({
  studioId,
  fileStem,
  snapshot,
  notesText,
  validate,
  onImport,
  onNotify,
}: StudioRecipeNotesTabProps<T>) {
  const importRef = useRef<HTMLInputElement>(null);

  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseSettingsJson(String(reader.result ?? ''), studioId, validate);
        onImport(parsed);
        onNotify('Imported studio recipe JSON.');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Could not import recipe JSON.', 'error');
      }
    };
    reader.readAsText(file);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => exportSettingsJson(studioId, 1, snapshot, `${fileStem}_${studioId}.json`)}
          className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold cursor-pointer"
        >
          <IconExport className="w-3.5 h-3.5" /> Export Settings JSON
        </button>
        <button
          type="button"
          onClick={() => importRef.current?.click()}
          className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border font-semibold hover:bg-paper-border/25 cursor-pointer"
        >
          <IconUpload className="w-3.5 h-3.5" /> Import Settings JSON
        </button>
        <button
          type="button"
          onClick={() => exportPlainText(notesText, `${fileStem}_print-notes.txt`)}
          className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border font-semibold hover:bg-paper-border/25 cursor-pointer"
        >
          <IconExport className="w-3.5 h-3.5" /> Download Notes (.txt)
        </button>
        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          onChange={handleFile}
          className="hidden"
        />
      </div>

      <pre className="p-3 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/15 font-mono text-[11px] whitespace-pre-wrap leading-relaxed m-0">
        {notesText}
      </pre>
    </>
  );
}
