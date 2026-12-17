import { useEffect, useRef, type FC, type MutableRefObject, type ReactNode } from 'react';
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
  onCopyCarvingScript,
  onCloseExportMenu,
  recipeSlot,
}) => {
  const exportContainerRef = useRef<HTMLDivElement>(null);

  // Close export dropdown on outside click
  useEffect(() => {
    if (openPanel !== 'export') return;
    const handlePointerDown = (e: MouseEvent) => {
      if (exportContainerRef.current && !exportContainerRef.current.contains(e.target as Node)) {
        onCloseExportMenu();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [openPanel, onCloseExportMenu]);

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

        {/* Export Action Menu */}
        {recipeSlot}
        <div ref={exportContainerRef} className="relative shrink-0">
          <button
            ref={(el) => {
              buttonRefs.current.export = el;
            }}
            type="button"
            aria-haspopup="menu"
            aria-expanded={openPanel === 'export'}
            aria-controls={panelDomIds.export}
            onClick={() => onTogglePanel('export')}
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

          {openPanel === 'export' && (
            <div
              id={panelDomIds.export}
              role="menu"
              aria-label="Export Actions"
              className="absolute left-0 mt-1.5 w-56 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-lg p-1.5 z-40 flex flex-col gap-0.5 text-xs"
            >
              <button
                type="button"
                role="menuitem"
                disabled={!hasOutput || isProcessing}
                onClick={() => {
                  onSaveImage();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{saveFeedback ? '✓ Saved PNG!' : 'Save Current Pass (PNG)'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.png</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onExportSettingsJson();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>Export Settings (JSON)</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onImportSettingsJson();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{importFeedback ? '✓ Settings Imported!' : 'Import Settings (JSON)'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">.json</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!hasOutput}
                onClick={() => {
                  onCopyCarvingScript();
                  onCloseExportMenu();
                }}
                className="w-full text-left px-3 py-2 rounded-lg font-medium text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center justify-between gap-2"
              >
                <span>{scriptCopyFeedback ? '✓ Script Copied!' : 'Copy Carving Script'}</span>
                <span className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">txt</span>
              </button>
            </div>
          )}
        </div>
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
