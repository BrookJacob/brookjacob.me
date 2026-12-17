import { useState, useEffect, type FC } from 'react';
import {
  getInkDisplayColor,
  isValidHexColor,
  type GlobalColorAdjustments,
  type Ink,
} from '../../lib/color';

export interface InkStripProps {
  inks: Ink[];
  globalAdjustments: GlobalColorAdjustments;
  coverage?: number[];
  activeInkIndex: number;
  onSelectActiveInk: (index: number) => void;
  onSetInkOverride: (inkId: string, hex: string | null) => void;
  onRemoveUnusedInks?: () => void;
  /** Optional: allow opening the color editor directly from a strip chip */
  editingInkId?: string | null;
  onEditingInkIdChange?: (id: string | null) => void;
}

export const InkStrip: FC<InkStripProps> = ({
  inks,
  globalAdjustments,
  coverage,
  activeInkIndex,
  onSelectActiveInk,
  onSetInkOverride,
  onRemoveUnusedInks,
  editingInkId: controlledEditId,
  onEditingInkIdChange,
}) => {
  const [internalEditId, setInternalEditId] = useState<string | null>(null);
  const editingId = controlledEditId !== undefined ? controlledEditId : internalEditId;
  const setEditingId = onEditingInkIdChange ?? setInternalEditId;

  const editingInk = inks.find((ink) => ink.id === editingId) ?? null;
  const editingDisplay = editingInk ? getInkDisplayColor(editingInk, globalAdjustments) : null;
  const [hexDraft, setHexDraft] = useState<string>(editingDisplay?.hex ?? '#000000');

  useEffect(() => {
    if (editingDisplay) {
      setHexDraft(editingDisplay.hex);
    }
  }, [editingDisplay?.hex, editingId]);

  if (inks.length === 0) return null;

  const unusedCount = coverage ? coverage.filter((c) => c <= 0).length : 0;

  return (
    <div className="mb-2 space-y-2 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-xl border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/10 dark:bg-carbon-border/10 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-semibold text-paper-muted dark:text-carbon-muted mr-1">
            Inks (1–{Math.min(9, inks.length)}):
          </span>

          {inks.map((ink, idx) => {
            const dc = getInkDisplayColor(ink, globalAdjustments);
            const isActive = idx === activeInkIndex;
            const isOverridden = Boolean(ink.overrideColor);
            const isUnused = coverage && coverage[idx] !== undefined && coverage[idx] <= 0;
            const isEditing = editingId === ink.id;

            return (
              <div key={ink.id} className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => onSelectActiveInk(idx)}
                  aria-pressed={isActive}
                  aria-label={`Select Pass ${idx + 1} ink ${dc.hex.toUpperCase()}${
                    isOverridden ? ' (recolored)' : ''
                  }${isUnused ? ' (unused)' : ''}`}
                  title={`Pass ${idx + 1} (${dc.hex.toUpperCase()})${
                    idx < 9 ? ` — key ${idx + 1}` : ''
                  }${isOverridden ? ' • Recolored' : ''}${isUnused ? ' • Unused (0%)' : ''}`}
                  className={`relative w-7 h-7 rounded-lg border transition-all cursor-pointer shrink-0 flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${
                    isActive
                      ? 'ring-2 ring-blue-600 dark:ring-blue-400 ring-offset-1 ring-offset-paper-bg dark:ring-offset-carbon-bg border-black/50 scale-105'
                      : 'border-black/25 hover:scale-105'
                  } ${isUnused ? 'opacity-45 border-dashed' : ''}`}
                  style={{ backgroundColor: dc.hex }}
                >
                  <span
                    className={`text-[10px] font-mono font-bold leading-none ${
                      ink.lightness > 58 ? 'text-black/80' : 'text-white/95'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  {isOverridden && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-blue-600 border border-white shadow-2xs"
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(isEditing ? null : ink.id)}
                  aria-expanded={isEditing}
                  aria-label={`Recolor Pass ${idx + 1} ink`}
                  title={`Recolor Pass ${idx + 1} without re-clustering`}
                  className={`px-1 py-1 rounded text-[10px] leading-none cursor-pointer transition-colors ${
                    isEditing
                      ? 'bg-blue-600 text-white'
                      : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30'
                  }`}
                >
                  ✎
                </button>
              </div>
            );
          })}
        </div>

        {unusedCount > 0 && onRemoveUnusedInks && (
          <button
            type="button"
            onClick={onRemoveUnusedInks}
            className="px-2 py-1 rounded-md text-[11px] font-semibold bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-500/40 hover:bg-amber-500/25 cursor-pointer shrink-0"
          >
            Remove {unusedCount} unused {unusedCount === 1 ? 'ink' : 'inks'}
          </button>
        )}
      </div>

      {/* Inline Fast-Tier Recolor Editor */}
      {editingInk && editingDisplay && (
        <div
          role="region"
          aria-label={`Recolor Pass ${editingInk.passIndex + 1}`}
          className="p-2.5 rounded-xl border border-blue-500/40 bg-blue-500/5 text-xs flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-paper-text dark:text-carbon-text">
              Recolor Pass {editingInk.passIndex + 1}
            </span>
            <input
              type="color"
              aria-label={`Color picker for Pass ${editingInk.passIndex + 1}`}
              value={editingDisplay.hex}
              onChange={(e) => {
                setHexDraft(e.target.value);
                onSetInkOverride(editingInk.id, e.target.value);
              }}
              className="w-8 h-7 rounded border border-paper-border dark:border-carbon-border cursor-pointer bg-transparent"
            />
            <input
              type="text"
              aria-label={`Hex value for Pass ${editingInk.passIndex + 1}`}
              value={hexDraft}
              onChange={(e) => {
                const val = e.target.value;
                setHexDraft(val);
                const normalized = val.startsWith('#') ? val : `#${val}`;
                if (isValidHexColor(normalized)) {
                  onSetInkOverride(editingInk.id, normalized.toLowerCase());
                }
              }}
              className="w-24 px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono text-xs uppercase text-paper-text dark:text-carbon-text"
              maxLength={7}
            />
            <span className="text-[11px] text-paper-muted dark:text-carbon-muted">
              Repaints only (no re-clustering). Original: {editingInk.targetColor.hex.toUpperCase()}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {editingInk.overrideColor && (
              <button
                type="button"
                onClick={() => onSetInkOverride(editingInk.id, null)}
                className="px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[11px] font-semibold hover:bg-paper-border/20 cursor-pointer"
              >
                Reset ink
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="px-2 py-1 rounded-md bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg text-[11px] font-semibold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
