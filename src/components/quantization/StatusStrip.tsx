import type { FC } from 'react';
import type { StudioSettings } from './studioSettings';
import type { PanelId } from './Toolbar';

export interface StatusStripProps {
  settings: StudioSettings;
  pinnedCount: number;
  isMirrored: boolean;
  isCumulativeMode: boolean;
  onOpenPanel: (panel: PanelId) => void;
  onToggleMirror: () => void;
  onToggleCumulative: () => void;
}

const colorSpaceLabel = (mode: StudioSettings['colorSpace']): string => {
  if (mode === 'lab') return 'CIELAB';
  if (mode === 'false-lab') return 'False LAB';
  return 'sRGB';
};

export const StatusStrip: FC<StatusStripProps> = ({
  settings,
  pinnedCount,
  isMirrored,
  isCumulativeMode,
  onOpenPanel,
  onToggleMirror,
  onToggleCumulative,
}) => {
  const chipClass =
    'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border border-paper-border/70 dark:border-carbon-border/70 bg-paper-bg dark:bg-carbon-bg text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:border-paper-text/40 dark:hover:border-carbon-text/40 transition-colors cursor-pointer shrink-0';

  const overprintLabel =
    settings.overprintMode === 'opaque'
      ? 'Opaque'
      : `${settings.overprintMode} ${settings.inkOpacity}%`;

  return (
    <div
      aria-label="Active Studio Settings"
      className="flex flex-wrap items-center gap-1.5 mb-4 text-xs min-w-0"
    >
      <button
        type="button"
        onClick={() => onOpenPanel('image')}
        className={chipClass}
        title="Open Image & Resolution settings"
      >
        <span className="font-mono">{settings.maxDimension}px</span>
      </button>

      <button
        type="button"
        onClick={() => onOpenPanel('palette')}
        className={chipClass}
        title="Open Palette settings"
      >
        <span className="font-mono font-semibold text-paper-text dark:text-carbon-text">
          {settings.paletteSize}
        </span>
        <span>inks</span>
      </button>

      <button
        type="button"
        onClick={() => onOpenPanel('palette')}
        className={chipClass}
        title="Open Color Space setting in Palette panel"
      >
        <span>{colorSpaceLabel(settings.colorSpace)}</span>
      </button>

      {settings.preFilterMode !== 'off' && (
        <button
          type="button"
          onClick={() => onOpenPanel('carving')}
          className={chipClass}
          title="Open Pre-filter settings in Carving panel"
        >
          <span className="capitalize">
            {settings.preFilterMode} {settings.preFilterRadius}px
          </span>
        </button>
      )}

      <button
        type="button"
        onClick={() => onOpenPanel('carving')}
        className={chipClass}
        title="Open Shape Smoothing & Speckle settings in Carving panel"
      >
        <span>
          Smooth {settings.shapeSmoothing === 0 ? 'Off' : `${settings.shapeSmoothing}px`}
        </span>
      </button>

      {settings.minIslandArea > 0 && (
        <button
          type="button"
          onClick={() => onOpenPanel('carving')}
          className={chipClass}
          title="Open Smallest Speck setting in Carving panel"
        >
          <span>Speck {settings.minIslandArea}px</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => onOpenPanel('palette')}
        className={chipClass}
        title="Open Mother Color setting in Palette panel"
      >
        {settings.motherMix > 0 && (
          <span
            className="w-2.5 h-2.5 rounded-full border border-black/20 inline-block shrink-0"
            style={{ backgroundColor: settings.motherHex }}
          />
        )}
        <span>Mother {settings.motherMix === 0 ? 'Off' : `${settings.motherMix}%`}</span>
      </button>

      <button
        type="button"
        onClick={() => onOpenPanel('inks')}
        className={chipClass}
        title="Open Overprint & Ink settings"
      >
        <span className="capitalize">{overprintLabel}</span>
      </button>

      <button
        type="button"
        onClick={() => onOpenPanel('inks')}
        className={chipClass}
        title="Open Paper Color setting in Inks panel"
      >
        <span
          className="w-2.5 h-2.5 rounded-full border border-black/20 inline-block shrink-0"
          style={{ backgroundColor: settings.paperHex }}
        />
        <span className="font-mono uppercase">{settings.paperHex}</span>
      </button>

      {pinnedCount > 0 && (
        <button
          type="button"
          onClick={() => onOpenPanel('inks')}
          className={chipClass}
          title="Manage pinned target colors in Inks panel"
        >
          <span>Pinned {pinnedCount}</span>
        </button>
      )}

      {isMirrored && (
        <button
          type="button"
          onClick={onToggleMirror}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 transition-colors cursor-pointer shrink-0"
          title="Press Mirror is active — click to disable"
        >
          <span>Mirrored</span>
        </button>
      )}

      {!isCumulativeMode && (
        <button
          type="button"
          onClick={onToggleCumulative}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer shrink-0"
          title="Single-pass preview active — click to enable Cumulative Mode"
        >
          <span>Single-Pass</span>
        </button>
      )}
    </div>
  );
};
