/**
 * QuantizationStudio Component
 *
 * Interactive browser studio simulating the reduction linocut workflows
 * developed in the GIMP 3.0 `prep_transfer_cumulative.py` Python plugin.
 *
 * State lives in `StudioProvider` (`./quantization/state/`).
 * Phase 2 shell: StudioHeader, ToolRail (vertical desktop / horizontal mobile),
 * CanvasStage (fit-to-stage within 80dvh or fullscreen), and InspectorSkeleton
 * slotting existing panels until Phase 3-5 replace them.
 *
 * @component
 */

import type { FC } from 'react';
import { StudioProvider } from './quantization/state/StudioProvider';
import { useStudio } from './quantization/state/useStudio';
import { FullscreenShell } from './quantization/layout/FullscreenShell';
import { StudioHeader } from './quantization/layout/StudioHeader';
import { ToolRail } from './quantization/layout/ToolRail';
import { CanvasStage } from './quantization/layout/CanvasStage';
import { InspectorSkeleton } from './quantization/layout/InspectorSkeleton';

export interface QuantizationStudioProps {
  initialImageSrc?: string;
}

const QuantizationStudioShell: FC = () => {
  const { refs, history, ui, image, io } = useStudio();

  return (
    <FullscreenShell
      isFullscreen={ui.isFullscreen}
      returnFocusRef={refs.fullscreenButtonRef}
    >
      {/* Hidden file inputs for import actions */}
      <input
        ref={refs.settingsImportInputRef}
        type="file"
        accept="application/json,.json"
        onChange={io.handleImportSettingsFile}
        aria-label="Import studio settings JSON file"
        className="hidden"
      />
      <input
        ref={refs.paletteImportInputRef}
        type="file"
        accept=".json,.gpl,.txt,application/json,text/plain"
        onChange={io.handleUploadPaletteFile}
        aria-label="Upload color palette file"
        className="hidden"
      />

      {/* Screen-reader live region kept outside toolbars */}
      <p role="status" aria-live="polite" className="sr-only">
        {ui.liveAnnouncement}
      </p>

      {/* Top Studio Header */}
      <StudioHeader />

      {/* Floating notices corner (no layout shift; upgraded to Radix Toast in Phase 4) */}
      {(image.loadError || ui.appliedRecipeBanner || ui.remapToast) && (
        <div className="pointer-events-none absolute top-14 right-2.5 z-40 flex flex-col gap-2 w-[min(20rem,calc(100%-1.25rem))]">
          {image.loadError && (
            <div
              role="alert"
              className="pointer-events-auto p-2.5 rounded-lg border border-red-500/40 bg-paper-bg dark:bg-carbon-bg shadow-lg text-red-800 dark:text-red-200 text-xs flex items-start justify-between gap-2"
            >
              <span>{image.loadError}</span>
              <button
                type="button"
                onClick={() => image.setLoadError(null)}
                aria-label="Dismiss image load error"
                className="px-1.5 py-0.5 rounded border border-red-500/40 hover:bg-red-500/15 text-[10px] font-semibold shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {ui.appliedRecipeBanner && (
            <div
              role="status"
              className="pointer-events-auto p-2.5 rounded-lg border border-paper-accent/50 dark:border-carbon-accent/50 bg-paper-bg dark:bg-carbon-bg shadow-lg text-paper-text dark:text-carbon-text text-xs flex items-start justify-between gap-2"
            >
              <span>
                Applied recipe <strong>{ui.appliedRecipeBanner}</strong>.
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    history.undo();
                    ui.setAppliedRecipeBanner(null);
                  }}
                  className="px-1.5 py-0.5 rounded bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-[10px] font-semibold hover:opacity-90 cursor-pointer"
                >
                  Undo
                </button>
                <button
                  type="button"
                  onClick={() => ui.setAppliedRecipeBanner(null)}
                  aria-label="Dismiss recipe notification"
                  className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border hover:bg-paper-border/25 text-[10px] font-semibold cursor-pointer"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {ui.remapToast && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto p-2.5 rounded-lg border border-amber-500/40 bg-paper-bg dark:bg-carbon-bg shadow-lg text-amber-900 dark:text-amber-200 text-xs flex items-start justify-between gap-2"
            >
              <span>{ui.remapToast}</span>
              <button
                type="button"
                onClick={() => ui.setRemapToast(null)}
                aria-label="Dismiss notification"
                className="px-1.5 py-0.5 rounded border border-amber-500/40 hover:bg-amber-500/15 text-[10px] font-semibold shrink-0 cursor-pointer"
              >
                ×
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Workspace: Tool Rail + Canvas Stage + Inspector */}
      <div className="flex-1 min-h-0 flex flex-col @2xl/studio:flex-row overflow-hidden min-w-0">
        <ToolRail orientation="vertical" className="hidden @2xl/studio:flex" />
        <CanvasStage />
        <InspectorSkeleton />
      </div>

      {/* Mobile / Narrow Bottom Tool Bar */}
      <ToolRail orientation="horizontal" className="flex @2xl/studio:hidden" />
    </FullscreenShell>
  );
};

export const QuantizationStudio: FC<QuantizationStudioProps> = ({ initialImageSrc }) => (
  <StudioProvider initialImageSrc={initialImageSrc}>
    <QuantizationStudioShell />
  </StudioProvider>
);
