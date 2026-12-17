import type { FC, MutableRefObject, ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import type { StudioSettings } from './studioSettings';
import { ToggleButton } from './ToggleButton';
import { HelpTip } from './HelpTip';

export type PanelId = 'image' | 'palette' | 'carving' | 'inks' | 'export';

export interface ToolbarProps {
  openPanel: PanelId | null;
  onTogglePanel: (panel: PanelId) => void;
  panelDomIds: Record<PanelId, string>;
  buttonRefs: MutableRefObject<Record<PanelId, HTMLButtonElement | null>>;
  settings: StudioSettings;
  selectedPresetLabel: string;
  isCumulativeMode: boolean;
  onToggleCumulative: () => void;
  isMirrored: boolean;
  onToggleMirror: () => void;
  isEyedropperActive: boolean;
  onToggleEyedropper: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  hasOutput: boolean;
  isProcessing: boolean;
  saveFeedback: boolean;
  scriptCopyFeedback: boolean;
  importFeedback: boolean;
  onSaveImage: () => void;
  onExportSettingsJson: () => void;
  onImportSettingsJson: () => void;
  onDownloadPaletteJson: () => void;
  onDownloadPaletteGpl: () => void;
  onUploadPalette: () => void;
  onCopyCarvingScript: () => void;
  onCloseExportMenu: () => void;
  recipeSlot?: ReactNode;
}

const formatOverprintBadge = (settings: StudioSettings): string => {
  if (settings.overprintMode === 'opaque') return 'Opaque';
  const label = settings.overprintMode === 'multiply' ? 'Multiply' : 'Lerp';
  return `${label} ${settings.inkOpacity}%`;
};

export const Toolbar: FC<ToolbarProps> = ({
  openPanel,
  onTogglePanel,
  panelDomIds,
  buttonRefs,
  settings,
  selectedPresetLabel,
  isCumulativeMode,
  onToggleCumulative,
  isMirrored,
  onToggleMirror,
  isEyedropperActive,
  onToggleEyedropper,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  hasOutput,
  isProcessing,
  saveFeedback,
  scriptCopyFeedback,
  importFeedback,
  onSaveImage,
  onExportSettingsJson,
  onImportSettingsJson,
  onDownloadPaletteJson,
  onDownloadPaletteGpl,
  onUploadPalette,
  onCopyCarvingScript,
  onCloseExportMenu,
  recipeSlot,
}) => {
  const panelButtons: { id: Exclude<PanelId, 'export'>; label: string; badge: string }[] = [
    { id: 'image', label: 'Image', badge: selectedPresetLabel },
    { id: 'palette', label: 'Palette', badge: String(settings.paletteSize) },
    {
      id: 'carving',
      label: 'Carving',
      badge:
        settings.preFilterMode === 'off' &&
        settings.shapeSmoothing === 0 &&
        settings.minIslandArea === 0
          ? 'Off'
          : [
              settings.preFilterMode !== 'off'
                ? `${settings.preFilterMode.slice(0, 4)} ${settings.preFilterRadius}`
                : null,
              settings.shapeSmoothing > 0 ? `S${settings.shapeSmoothing}` : null,
              settings.minIslandArea > 0 ? `${settings.minIslandArea}px` : null,
            ]
              .filter(Boolean)
              .join(' · '),
    },
    { id: 'inks', label: 'Inks', badge: formatOverprintBadge(settings) },
  ];

  return (
    <div
      role="toolbar"
      aria-label="Studio Controls"
      className="flex flex-wrap items-center justify-between gap-2 py-2.5 px-3 rounded-xl border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/15 dark:bg-carbon-border/15 mb-3 min-w-0"
    >
      {/* Left: Panel Toggle Buttons + Export Menu */}
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        {panelButtons.map(({ id, label, badge }) => {
          const isOpen = openPanel === id;
          return (
            <button
              key={id}
              ref={(el) => {
                buttonRefs.current[id] = el;
              }}
              type="button"
              aria-expanded={isOpen}
              aria-controls={panelDomIds[id]}
              onClick={() => onTogglePanel(id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer shrink-0 active:scale-95 ${
                isOpen
                  ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg border-paper-text dark:border-carbon-text shadow-2xs'
                  : 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/20 dark:hover:bg-carbon-border/20'
              }`}
            >
              <span>{label}</span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md leading-none ${
                  isOpen
                    ? 'bg-paper-bg/20 dark:bg-carbon-bg/20'
                    : 'bg-paper-border/30 dark:bg-carbon-border/30 text-paper-muted dark:text-carbon-muted'
                }`}
              >
                {badge}
              </span>
            </button>
          );
        })}

        {/* Export Action Menu (Portaled Radix DropdownMenu so it never clips at studio borders) */}
        {recipeSlot}
        <DropdownMenu.Root
          modal={false}
          open={openPanel === 'export'}
          onOpenChange={(nextOpen) => {
            if (nextOpen && openPanel !== 'export') onTogglePanel('export');
            else if (!nextOpen && openPanel === 'export') onCloseExportMenu();
          }}
        >
          <DropdownMenu.Trigger asChild>
            <button
              ref={(el) => {
                buttonRefs.current.export = el;
              }}
              type="button"
              aria-controls={panelDomIds.export}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer shrink-0 active:scale-95 ${
                openPanel === 'export'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                  : 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/20 dark:hover:bg-carbon-border/20'
              }`}
            >
              <span>Export</span>
              <span className="text-[10px] opacity-80" aria-hidden="true">
                ▾
              </span>
            </button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              id={panelDomIds.export}
              align="start"
              sideOffset={6}
              collisionPadding={12}
              aria-label="Export Actions"
              className="z-[100] w-60 max-w-[90vw] rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-1.5 flex flex-col gap-0.5 text-xs"
            >
              <DropdownMenu.Item
                disabled={!hasOutput || isProcessing}
                onSelect={() => {
                  onSaveImage();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{saveFeedback ? '✓ Saved PNG!' : 'Save Current Pass (PNG)'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.png</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                disabled={!hasOutput}
                onSelect={() => {
                  onDownloadPaletteJson();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Download Palette (JSON)</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                disabled={!hasOutput}
                onSelect={() => {
                  onDownloadPaletteGpl();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Download Palette (GIMP)</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.gpl</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onSelect={() => {
                  onUploadPalette();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Upload Palette</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json/.gpl</span>
              </DropdownMenu.Item>

              <DropdownMenu.Separator className="my-1 h-px bg-paper-border/50 dark:bg-carbon-border/50" />

              <DropdownMenu.Item
                onSelect={() => {
                  onExportSettingsJson();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Export Settings (JSON)</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onSelect={() => {
                  onImportSettingsJson();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{importFeedback ? '✓ Settings Imported!' : 'Import Settings (JSON)'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                disabled={!hasOutput}
                onSelect={() => {
                  onCopyCarvingScript();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25 focus:outline-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{scriptCopyFeedback ? '✓ Script Copied!' : 'Copy Carving Script'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">txt</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      {/* Right: Undo/Redo + One-Click Toggles & Modal Eyedropper Tool */}
      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        <div
          role="group"
          aria-label="History"
          className="inline-flex items-center rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-hidden shrink-0"
        >
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo (Ctrl+Z)"
            title="Undo (Ctrl+Z)"
            className="px-2 py-1.5 text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            ↶
          </button>
          <span className="w-px h-4 bg-paper-border/70 dark:bg-carbon-border/70" aria-hidden="true" />
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo (Ctrl+Y)"
            title="Redo (Ctrl+Y)"
            className="px-2 py-1.5 text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            ↷
          </button>
        </div>

        <span className="inline-flex items-center gap-1">
          <ToggleButton
            pressed={isCumulativeMode}
            onClick={onToggleCumulative}
            title="Toggle Cumulative Reduction Transfer Mode"
          >
            <span>Cumulative</span>
          </ToggleButton>
          <HelpTip topic="cumulativeMode" />
        </span>

        <span className="inline-flex items-center gap-1">
          <ToggleButton
            pressed={isMirrored}
            onClick={onToggleMirror}
            title="Flip canvas horizontally for linoleum block transfer"
          >
            <span>Mirror</span>
          </ToggleButton>
          <HelpTip topic="mirrorMode" />
        </span>

        <ToggleButton
          pressed={isEyedropperActive}
          onClick={onToggleEyedropper}
          variant="danger"
          title="Pick a target color directly from the canvas to pin it"
        >
          <span>{isEyedropperActive ? 'Picking… (Esc)' : 'Eyedropper'}</span>
        </ToggleButton>
      </div>
    </div>
  );
};
