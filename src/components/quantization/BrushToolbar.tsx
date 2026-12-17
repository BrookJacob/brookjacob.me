import type { FC, ReactNode } from 'react';

export type PaintTool = 'none' | 'brush' | 'fill' | 'lasso' | 'sample' | 'restore';

export interface BrushToolbarProps {
  activeTool: PaintTool;
  onSelectTool: (tool: PaintTool) => void;
  brushSize: number;
  onBrushSizeChange: (size: number) => void;
  edgeAware: boolean;
  onEdgeAwareChange: (enabled: boolean) => void;
  showEditedOverlay: boolean;
  onToggleEditedOverlay: () => void;
  editedPixelCount: number;
  onClearAllEdits: () => void;
  /** Optional HelpTip slots injected in Phase 4 */
  brushHelpSlot?: ReactNode;
  fillHelpSlot?: ReactNode;
}

const TOOLS: { id: PaintTool; label: string; hotkey: string; title: string }[] = [
  { id: 'none', label: 'Pan', hotkey: 'V', title: 'Pan / View canvas (V)' },
  { id: 'brush', label: 'Brush', hotkey: 'B', title: 'Paint pixels to active ink (B)' },
  { id: 'fill', label: 'Fill', hotkey: 'F', title: 'Flood-fill a connected ink region (F)' },
  { id: 'lasso', label: 'Lasso', hotkey: 'L', title: 'Draw a freehand loop to reassign (L)' },
  { id: 'sample', label: 'Sample', hotkey: 'I', title: 'Pick active ink from canvas (I or Alt-click)' },
  { id: 'restore', label: 'Restore', hotkey: 'R', title: 'Restore painted pixels to automatic label (R)' },
];

export const BrushToolbar: FC<BrushToolbarProps> = ({
  activeTool,
  onSelectTool,
  brushSize,
  onBrushSizeChange,
  edgeAware,
  onEdgeAwareChange,
  showEditedOverlay,
  onToggleEditedOverlay,
  editedPixelCount,
  onClearAllEdits,
  brushHelpSlot,
  fillHelpSlot,
}) => {
  const showSizeControl = activeTool === 'brush' || activeTool === 'restore';

  return (
    <div
      role="toolbar"
      aria-label="Paint-to-Reassign Tools"
      className="mb-2 px-2.5 py-2 rounded-xl border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/10 dark:bg-carbon-border/10 flex flex-wrap items-center justify-between gap-2 text-xs min-w-0"
    >
      {/* Tool Selector Group */}
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <div role="group" aria-label="Canvas Tools" className="inline-flex flex-wrap items-center gap-1">
          {TOOLS.map((t) => {
            const active = activeTool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                title={t.title}
                onClick={() => onSelectTool(t.id)}
                className={`min-h-[26px] inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                    : 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/20 dark:hover:bg-carbon-border/20'
                }`}
              >
                <span>{t.label}</span>
                <kbd
                  className={`text-[9px] font-mono px-1 rounded ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-paper-border/30 dark:bg-carbon-border/30 text-paper-muted dark:text-carbon-muted'
                  }`}
                >
                  {t.hotkey}
                </kbd>
              </button>
            );
          })}
        </div>

        {brushHelpSlot}
        {fillHelpSlot}

        {/* Brush Size & Edge-Aware Controls */}
        {showSizeControl && (
          <>
            <span
              role="separator"
              aria-orientation="vertical"
              className="w-px h-4 bg-paper-border/70 dark:bg-carbon-border/70 hidden sm:inline-block"
            />
            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-paper-text dark:text-carbon-text">
              <span>Size</span>
              <input
                type="range"
                min={2}
                max={120}
                step={1}
                value={brushSize}
                aria-label="Brush diameter in image pixels"
                onChange={(e) => onBrushSizeChange(Number(e.target.value))}
                className="w-20 accent-blue-600 cursor-pointer"
              />
              <span className="font-mono text-[10px] w-8 text-paper-muted dark:text-carbon-muted">
                {brushSize}px
              </span>
            </label>

            {activeTool === 'brush' && (
              <label
                className="inline-flex items-center gap-1 text-[11px] text-paper-text dark:text-carbon-text cursor-pointer select-none"
                title="Only reassign pixels whose source color is close to where the stroke started"
              >
                <input
                  type="checkbox"
                  checked={edgeAware}
                  onChange={(e) => onEdgeAwareChange(e.target.checked)}
                  className="w-3.5 h-3.5 accent-blue-600 rounded cursor-pointer"
                />
                <span>Edge-aware</span>
              </label>
            )}
          </>
        )}
      </div>

      {/* Right: Edited Overlay & Clear Edits */}
      <div role="group" aria-label="Edit Layer Actions" className="flex flex-wrap items-center gap-1.5 shrink-0">
        <button
          type="button"
          aria-pressed={showEditedOverlay}
          onClick={onToggleEditedOverlay}
          title="Highlight manually painted pixels in cyan"
          className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${
            showEditedOverlay
              ? 'bg-sky-600 text-white border-sky-600'
              : 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/20'
          }`}
        >
          Edited pixels{editedPixelCount > 0 ? ` (${editedPixelCount.toLocaleString()})` : ''}
        </button>

        {editedPixelCount > 0 && (
          <button
            type="button"
            onClick={onClearAllEdits}
            className="px-2 py-1 rounded-lg border border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 text-[11px] font-semibold hover:bg-red-500/20 cursor-pointer"
          >
            Clear all edits
          </button>
        )}
      </div>
    </div>
  );
};
