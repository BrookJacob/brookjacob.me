/**
 * QuantizationStudio Component
 *
 * Interactive browser studio simulating the reduction linocut workflows
 * developed in the GIMP 3.0 `prep_transfer_cumulative.py` Python plugin.
 *
 * State lives in `StudioProvider` (`./quantization/state/`).
 * Phase 3 shell: StudioHeader, ToolRail (vertical desktop / horizontal mobile),
 * CanvasStage (fit-to-stage within 80dvh or fullscreen), and Inspector
 * (SimplePanel or Pro Adjust/Layers/Carve tabs).
 *
 * @component
 */

import { Suspense, lazy, useState, type FC } from 'react';
import { StudioProvider } from './quantization/state/StudioProvider';
import { useStudio } from './quantization/state/useStudio';
import { FullscreenShell } from './studios/shared/FullscreenShell';
import { StudioHeader } from './quantization/layout/StudioHeader';
import { ToolRail } from './quantization/layout/ToolRail';
import { CanvasStage } from './quantization/layout/CanvasStage';
import { Inspector } from './quantization/layout/Inspector';
import { useContainerCompact } from './studios/shared/useContainerCompact';
import { ToastHost } from './quantization/overlays/ToastHost';
import { CoachMarks } from './quantization/overlays/CoachMarks';

const ExportDialog = lazy(() =>
  import('./quantization/overlays/ExportDialog').then((m) => ({ default: m.ExportDialog }))
);
const ImageEditorDialog = lazy(() =>
  import('./studios/shared/ImageEditorDialog').then((m) => ({ default: m.ImageEditorDialog }))
);

export interface QuantizationStudioProps {
  initialImageSrc?: string;
}

const QuantizationStudioShell: FC = () => {
  const { refs, snapshot, ui, image, io } = useStudio();
  const [shellEl, setShellEl] = useState<HTMLDivElement | null>(null);
  const isCompact = useContainerCompact(shellEl);

  return (
    <FullscreenShell
      isFullscreen={ui.isFullscreen}
      studioTitle="Quantization Studio"
      returnFocusRef={refs.fullscreenButtonRef}
      onElementChange={setShellEl}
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

      {/* Floating Radix Toasts (auto-dismiss notices, persistent errors, Undo action) */}
      <ToastHost />

      {/* One-time dismissible 3-step quick start guide */}
      <CoachMarks isCompact={isCompact} />

      {/* Unified Export & Import Radix Dialog (lazy-loaded on demand) */}
      {ui.isExportOpen && (
        <Suspense fallback={null}>
          <ExportDialog />
        </Suspense>
      )}

      {/* Non-destructive Crop & Edit Image Dialog (lazy-loaded on demand) */}
      {ui.isImageEditorOpen && (
        <Suspense fallback={null}>
          <ImageEditorDialog
            open={ui.isImageEditorOpen}
            onOpenChange={ui.setIsImageEditorOpen}
            getRawSource={image.getRawSource}
            transforms={image.transforms}
            maxDimension={snapshot.settings.maxDimension}
            onApply={image.applyTransforms}
          />
        </Suspense>
      )}

      {/* Main Workspace: Tool Rail + Canvas Stage + Inspector (BottomSheet when compact) */}
      <div className="relative flex-1 min-h-0 flex flex-col @2xl/studio:flex-row overflow-hidden min-w-0">
        <ToolRail orientation="vertical" className="hidden @2xl/studio:flex" />
        <CanvasStage isCompact={isCompact} />
        <Inspector isCompact={isCompact} />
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
