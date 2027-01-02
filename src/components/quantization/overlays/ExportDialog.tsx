/**
 * ExportDialog
 *
 * Unified Radix Dialog consolidating every export and import action into four
 * tabs: Image (PNG), Palette (JSON / GPL / upload), Carving Script (preview,
 * copy, download .txt), and Settings (export / import JSON).
 */
import { useEffect, useMemo, useState, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import {
  keyBlockLineWidthMm,
  MAX_KEY_BLOCK_LINE_WIDTH_PX,
  MIN_KEY_BLOCK_LINE_WIDTH_PX,
  renderKeyBlockRgba,
} from '../../../lib/keyBlock';
import { useStudio } from '../state/useStudio';
import { buildCarvingScriptText } from '../state/studioFileUtils';
import { IconCheck, IconClose, IconCopy, IconExport, IconUpload } from '../../studios/shared/StudioIcons';
import { GooglePhotosExportButton } from '../../studios/shared/GooglePhotosExportButton';
import { SliderField } from '../../studios/shared/SliderField';
import { StudioTransferTileTab } from '../../studios/shared/StudioTransferTileTab';

const TAB_TRIGGER_CLS =
  'min-h-[36px] px-3 py-2 text-xs font-semibold border-b-2 border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text data-[state=active]:border-paper-accent dark:data-[state=active]:border-carbon-accent data-[state=active]:text-paper-text dark:data-[state=active]:text-carbon-text cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent';

export const ExportDialog: FC = () => {
  const { refs, snapshot, passes, view, ui, image, worker, io } = useStudio();
  const { settings, isMirrored, pinnedColors, rainbowRolls } = snapshot;
  const { inks, swatches, overprintPlan, hasOutput, isProcessing, imageSize } = worker;

  const [activeTab, setActiveTab] = useState<string>('image');
  const [transferSource, setTransferSource] = useState<'pass' | 'key-block'>('pass');

  // Default to Key Block tab when opening Export from Key Block view
  useEffect(() => {
    if (ui.isExportOpen) {
      if (view.canvasViewMode === 'key-block') {
        setActiveTab('key-block');
        setTransferSource('key-block');
      } else {
        setActiveTab('image');
      }
    }
  }, [ui.isExportOpen, view.canvasViewMode]);

  const physicalWidthMm = Math.round(ui.printWidthIn * 254) / 10;
  const keyBlockStrokeMm = keyBlockLineWidthMm(
    view.keyBlockLineWidth,
    imageSize.width,
    physicalWidthMm
  );
  const keyBlockPreviewDims = useMemo(() => {
    if (!hasOutput || imageSize.width === 0 || imageSize.height === 0) {
      return { width: imageSize.width, height: imageSize.height, scale: 1 as const };
    }
    const preview = worker.getFinalPreviewLabels();
    if (!preview) return { width: imageSize.width, height: imageSize.height, scale: 1 as const };
    return { width: preview.width, height: preview.height, scale: preview.scale };
  }, [hasOutput, imageSize.height, imageSize.width, worker.getFinalPreviewLabels, worker.revision]);

  const scriptPreview = useMemo(
    () =>
      swatches.length > 0
        ? buildCarvingScriptText(swatches, overprintPlan, settings, rainbowRolls, inks)
        : '',
    [swatches, overprintPlan, settings, rainbowRolls, inks]
  );

  const passLabel = `Pass 1–${passes.currentStep} of ${passes.totalPasses}`;
  const modeLabel =
    settings.overprintMode === 'opaque'
      ? 'Opaque'
      : settings.overprintMode === 'spectral-km'
      ? `Spectral K-M ${settings.inkOpacity}%`
      : `${settings.overprintMode === 'multiply' ? 'Multiply' : 'Blend'} ${settings.inkOpacity}%`;

  return (
    <Dialog.Root open={ui.isExportOpen} onOpenChange={ui.setIsExportOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-xs" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[100] w-[min(34rem,calc(100vw-1.5rem))] max-h-[85dvh] -translate-x-1/2 -translate-y-1/2 flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden focus:outline-none">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-paper-border dark:border-carbon-border shrink-0">
            <div>
              <Dialog.Title className="font-serif text-lg font-bold m-0 leading-tight">
                Export &amp; Import
              </Dialog.Title>
              <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 mb-0">
                Download artwork, palettes, carving instructions, or studio presets.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close export dialog"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/30 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
            >
              <IconClose className="w-4 h-4" />
            </Dialog.Close>
          </div>

          {/* Tabbed Body */}
          <Tabs.Root
            value={activeTab}
            onValueChange={setActiveTab}
            className="flex flex-col flex-1 min-h-0"
          >
            <Tabs.List
              aria-label="Export format categories"
              className="flex items-center gap-1 px-4 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 overflow-x-auto shrink-0"
            >
              <Tabs.Trigger value="image" className={TAB_TRIGGER_CLS}>
                Image
              </Tabs.Trigger>
              <Tabs.Trigger value="key-block" className={TAB_TRIGGER_CLS}>
                Key Block
              </Tabs.Trigger>
              <Tabs.Trigger value="palette" className={TAB_TRIGGER_CLS}>
                Palette
              </Tabs.Trigger>
              <Tabs.Trigger value="project" className={TAB_TRIGGER_CLS}>
                Project (.zip)
              </Tabs.Trigger>
              <Tabs.Trigger value="transfer" className={TAB_TRIGGER_CLS}>
                Transfer &amp; Tile
              </Tabs.Trigger>
              <Tabs.Trigger value="script" className={TAB_TRIGGER_CLS}>
                Carving script
              </Tabs.Trigger>
              <Tabs.Trigger value="settings" className={TAB_TRIGGER_CLS}>
                Settings
              </Tabs.Trigger>
            </Tabs.List>

            {/* 1. Image */}
            <Tabs.Content value="image" className="p-5 space-y-4 overflow-y-auto focus:outline-none">
              <dl className="grid grid-cols-2 gap-3 p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 text-xs m-0">
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                    Source
                  </dt>
                  <dd className="font-semibold mt-0.5">{image.selectedPresetLabel}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                    Resolution
                  </dt>
                  <dd className="font-mono font-semibold mt-0.5">
                    {imageSize.width}×{imageSize.height}px
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                    Visible Passes
                  </dt>
                  <dd className="font-semibold mt-0.5">{passLabel}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                    Ink Mode
                  </dt>
                  <dd className="font-semibold mt-0.5">
                    {modeLabel}
                    {isMirrored ? ' · Mirrored' : ''}
                  </dd>
                </div>
              </dl>

              <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                Saves the current rendered canvas as a PNG
                {isMirrored ? ', with horizontal block-transfer mirroring baked in.' : '.'}
              </p>

              <button
                type="button"
                disabled={!hasOutput || isProcessing}
                onClick={() => void io.handleSaveImage()}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {io.saveFeedback ? (
                  <>
                    <IconCheck className="w-4 h-4" />
                    <span>Saved PNG</span>
                  </>
                ) : (
                  <>
                    <IconExport className="w-4 h-4" />
                    <span>Download PNG</span>
                  </>
                )}
              </button>

              <GooglePhotosExportButton
                disabled={!hasOutput || isProcessing}
                getExportPayload={io.buildOutputPngPayload}
              />
            </Tabs.Content>

            {/* 1b. Key Block (All smoothed color-change boundaries uniformly black) */}
            <Tabs.Content value="key-block" className="p-5 space-y-4 overflow-y-auto focus:outline-none">
              <dl className="grid grid-cols-2 gap-3 p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 text-xs m-0">
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                    Raster Resolution
                  </dt>
                  <dd className="font-mono font-semibold mt-0.5">
                    {keyBlockPreviewDims.width}×{keyBlockPreviewDims.height}px
                    {keyBlockPreviewDims.scale === 2 ? ' (2× smoothed)' : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                    Physical Width
                  </dt>
                  <dd className="font-mono font-semibold mt-0.5">
                    {ui.printWidthIn}&quot; ({physicalWidthMm} mm)
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                    Line Thickness
                  </dt>
                  <dd className="font-mono font-semibold mt-0.5">
                    {view.keyBlockLineWidth}px
                    {keyBlockStrokeMm > 0 ? ` · ${keyBlockStrokeMm.toFixed(2)} mm` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
                    Boundaries
                  </dt>
                  <dd className="font-semibold mt-0.5">
                    All colors · #000000
                    {isMirrored ? ' · Mirrored' : ''}
                  </dd>
                </div>
              </dl>

              <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                Traces every color-to-color boundary from your smoothed image in uniform black.
                Exports reflect your current smoothing settings, manual edits
                {isMirrored ? ', and horizontal block-transfer mirroring.' : '.'}
              </p>

              <SliderField
                label="Line Thickness"
                value={view.keyBlockLineWidth}
                min={MIN_KEY_BLOCK_LINE_WIDTH_PX}
                max={MAX_KEY_BLOCK_LINE_WIDTH_PX}
                step={0.5}
                valueDisplay={`${view.keyBlockLineWidth}px${
                  keyBlockStrokeMm > 0 ? ` (${keyBlockStrokeMm.toFixed(2)} mm)` : ''
                }`}
                onChange={view.setKeyBlockLineWidth}
              />

              <SliderField
                label="Physical Print Width (for SVG mm)"
                value={ui.printWidthIn}
                min={2}
                max={36}
                step={0.5}
                valueDisplay={`${ui.printWidthIn}" (${physicalWidthMm} mm)`}
                onChange={ui.setPrintWidthIn}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!hasOutput || isProcessing}
                  onClick={() => void io.handleDownloadKeyBlockPng()}
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {io.keyBlockPngFeedback ? (
                    <>
                      <IconCheck className="w-4 h-4" />
                      <span>Saved Key Block PNG</span>
                    </>
                  ) : (
                    <>
                      <IconExport className="w-4 h-4" />
                      <span>Download PNG</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={!hasOutput || isProcessing}
                  onClick={() => io.handleDownloadKeyBlockSvg(physicalWidthMm)}
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg text-xs font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <IconExport className="w-4 h-4" />
                  <span>Download Vector SVG</span>
                </button>
              </div>

              <button
                type="button"
                disabled={!hasOutput || isProcessing}
                onClick={() => {
                  setTransferSource('key-block');
                  setActiveTab('transfer');
                }}
                className="w-full min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 cursor-pointer"
              >
                <IconExport className="w-3.5 h-3.5" />
                <span>Tile Key Block Across Printer Sheets (PDF / Jig)…</span>
              </button>

              <GooglePhotosExportButton
                disabled={!hasOutput || isProcessing}
                getExportPayload={io.buildKeyBlockPngPayload}
              />
            </Tabs.Content>

            {/* 2. Palette */}
            <Tabs.Content value="palette" className="p-5 space-y-4 overflow-y-auto focus:outline-none">
              {swatches.length > 0 && (
                <div className="flex flex-wrap gap-1.5" aria-label="Current palette swatches">
                  {swatches.map((s, idx) => {
                    const hex = overprintPlan?.inks[idx]?.hex ?? s.hex;
                    return (
                      <div
                        key={`${s.inkPass}-${s.hex}`}
                        title={`Pass ${s.inkPass}: ${hex.toUpperCase()}`}
                        className="flex items-center gap-1.5 px-2 py-1 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-mono"
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-xs border border-black/20 shrink-0"
                          style={{ backgroundColor: hex }}
                        />
                        <span>{hex.toUpperCase()}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!hasOutput}
                  onClick={() => io.handleDownloadPalette('json')}
                  className="min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 cursor-pointer"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  <span>Download JSON</span>
                </button>
                <button
                  type="button"
                  disabled={!hasOutput}
                  onClick={() => io.handleDownloadPalette('gpl')}
                  className="min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 cursor-pointer"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  <span>Download GIMP (.gpl)</span>
                </button>
              </div>

              <div className="pt-3 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-2">
                <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                  Import a <code className="font-mono text-[11px]">.json</code>,{' '}
                  <code className="font-mono text-[11px]">.gpl</code>, or hex list. Colors far from
                  the current image are skipped automatically.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    refs.paletteImportInputRef.current?.click();
                    ui.setIsExportOpen(false);
                  }}
                  className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  <IconUpload className="w-3.5 h-3.5" />
                  <span>Upload Palette File</span>
                </button>
              </div>
            </Tabs.Content>

            {/* 3. Project Bundle (.zip) for Reduction Proof Comparator */}
            <Tabs.Content value="project" className="p-5 space-y-4 overflow-y-auto focus:outline-none">
              <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                Packages this entire edition plan as a{' '}
                <code className="font-mono text-[11px]">linocut-project-v1</code> ZIP archive for
                the <strong>Reduction Proof Comparator</strong> and{' '}
                <strong>Ink Calibrator</strong> per-project mode.
              </p>

              <ul className="text-[11px] font-mono text-paper-muted dark:text-carbon-muted space-y-1 pl-4 m-0 list-disc">
                <li>
                  <span className="text-paper-text dark:text-carbon-text">project.json</span> — paper
                  ({(overprintPlan?.paper.hex ?? settings.paperHex).toUpperCase()}), {modeLabel},
                  pass order &amp; target/solved hexes
                </li>
                <li>
                  <span className="text-paper-text dark:text-carbon-text">reference.png</span> —
                  source artwork ({imageSize.width}×{imageSize.height}px)
                </li>
                <li>
                  <span className="text-paper-text dark:text-carbon-text">labels.png</span> —
                  lossless pass ownership map
                </li>
                <li>
                  <span className="text-paper-text dark:text-carbon-text">masks/pass-01…</span> —{' '}
                  {swatches.length} 1-bit cumulative reduction masks
                </li>
              </ul>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!hasOutput || isProcessing || io.bundleExporting}
                  onClick={() => void io.handleExportProjectBundle()}
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <IconExport className="w-4 h-4" />
                  <span>
                    {io.bundleExporting ? 'Building ZIP…' : 'Project Bundle (.zip)'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!hasOutput || isProcessing}
                  onClick={() => io.handleDownloadPassOutlineSvg(Math.round(ui.printWidthIn * 254) / 10)}
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 cursor-pointer"
                >
                  <IconExport className="w-4 h-4" />
                  <span>Pass {passes.currentStep} Outline SVG ({ui.printWidthIn}&quot;)</span>
                </button>
              </div>

              <div className="pt-3 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-2">
                <p className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
                  Direct Send to Studio (Zero Re-Upload)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={!hasOutput || isProcessing || io.bundleExporting}
                    onClick={() => void io.handleSendToStudio('proof-comparator')}
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer"
                  >
                    &rarr; Ink &amp; Proof (Proof)
                  </button>
                  <button
                    type="button"
                    disabled={!hasOutput || isProcessing || io.bundleExporting}
                    onClick={() => void io.handleSendToStudio('ink-calibrator')}
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer"
                  >
                    &rarr; Ink &amp; Proof (Batch)
                  </button>
                  <button
                    type="button"
                    disabled={!hasOutput || isProcessing || io.bundleExporting}
                    onClick={() => void io.handleSendToStudio('engraving-hatching')}
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer"
                  >
                    &rarr; Engraving Studio
                  </button>
                  <button
                    type="button"
                    disabled={!hasOutput || isProcessing || io.bundleExporting}
                    onClick={() => void io.handleSendToStudio('watercolor')}
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/20 disabled:opacity-40 cursor-pointer"
                  >
                    &rarr; Watercolor Studio
                  </button>
                </div>
              </div>
            </Tabs.Content>

            {/* 3b. Embedded Transfer & Poster Tiling PDF */}
            <Tabs.Content value="transfer" className="p-5 space-y-4 overflow-y-auto focus:outline-none">
              <div className="space-y-2 pb-3 border-b border-paper-border/70 dark:border-carbon-border/70">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-paper-text dark:text-carbon-text">
                    Transfer Artwork
                  </span>
                  <div
                    role="group"
                    aria-label="Transfer source artwork"
                    className="inline-flex rounded-lg border border-paper-border dark:border-carbon-border p-0.5 bg-paper-border/15 dark:bg-carbon-border/20 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => setTransferSource('pass')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        transferSource === 'pass'
                          ? 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xs'
                          : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                      }`}
                    >
                      Pass {passes.currentStep}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferSource('key-block')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        transferSource === 'key-block'
                          ? 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xs'
                          : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
                      }`}
                    >
                      Key Block
                    </button>
                  </div>
                </div>
                {transferSource === 'key-block' && (
                  <SliderField
                    label="Key Block Line Thickness"
                    value={view.keyBlockLineWidth}
                    min={MIN_KEY_BLOCK_LINE_WIDTH_PX}
                    max={MAX_KEY_BLOCK_LINE_WIDTH_PX}
                    step={0.5}
                    valueDisplay={`${view.keyBlockLineWidth}px`}
                    onChange={view.setKeyBlockLineWidth}
                  />
                )}
              </div>

              <StudioTransferTileTab
                key={transferSource}
                disabled={!hasOutput || isProcessing}
                sourceWidth={
                  transferSource === 'key-block' ? keyBlockPreviewDims.width : imageSize.width
                }
                sourceHeight={
                  transferSource === 'key-block' ? keyBlockPreviewDims.height : imageSize.height
                }
                defaultWidthIn={ui.printWidthIn}
                defaultMirrored={isMirrored || true}
                defaultRenderMode={
                  transferSource === 'key-block' ? 'full-tone' : 'carving-outlines'
                }
                lockRenderMode={transferSource === 'key-block' ? 'full-tone' : undefined}
                hasLabelMap={transferSource === 'pass'}
                resolveSource={() => {
                  if (transferSource === 'key-block') {
                    const preview = worker.getFinalPreviewLabels();
                    if (!preview || preview.width === 0 || preview.height === 0) return null;
                    const { rgba, width, height } = renderKeyBlockRgba({
                      labels: preview.labels,
                      width: preview.width,
                      height: preview.height,
                      scale: preview.scale,
                      lineWidthPx: view.keyBlockLineWidth,
                      mirrored: false, // StudioTransferTileTab applies mirrorHorizontal
                    });
                    return {
                      title: `${image.selectedPresetLabel} (Key Block ${view.keyBlockLineWidth}px)`,
                      width,
                      height,
                      rgba,
                    };
                  }
                  const orig = refs.originalCanvasRef.current;
                  const finalLabels = worker.getFinalLabels();
                  if (!orig || !finalLabels || imageSize.width === 0 || imageSize.height === 0) {
                    return null;
                  }
                  const tmp = document.createElement('canvas');
                  tmp.width = imageSize.width;
                  tmp.height = imageSize.height;
                  const ctx = tmp.getContext('2d', { willReadFrequently: true });
                  if (!ctx) return null;
                  ctx.drawImage(orig, 0, 0, imageSize.width, imageSize.height);
                  const rgba = new Uint8ClampedArray(
                    ctx.getImageData(0, 0, imageSize.width, imageSize.height).data
                  );
                  return {
                    title: `${image.selectedPresetLabel} (Pass ${passes.currentStep})`,
                    width: imageSize.width,
                    height: imageSize.height,
                    rgba,
                    labels: finalLabels,
                    activePassIndex: Math.max(0, passes.currentStep - 1),
                  };
                }}
                onOpenFullStudio={() => io.handleSendToStudio('block-transfer')}
              />
            </Tabs.Content>

            {/* 4. Carving script */}
            <Tabs.Content value="script" className="p-5 space-y-3 overflow-y-auto focus:outline-none">
              <pre className="p-3 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/15 dark:bg-carbon-border/20 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words max-h-56 overflow-y-auto m-0">
                {scriptPreview || 'No inks generated yet.'}
              </pre>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!hasOutput}
                  onClick={() => void io.handleCopyCarvingScript()}
                  className="min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {io.scriptCopyFeedback ? (
                    <>
                      <IconCheck className="w-3.5 h-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <IconCopy className="w-3.5 h-3.5" />
                      <span>Copy Script</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={!hasOutput}
                  onClick={io.handleDownloadCarvingScript}
                  className="min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-40 cursor-pointer"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  <span>Download (.txt)</span>
                </button>
              </div>
            </Tabs.Content>

            {/* 4. Settings */}
            <Tabs.Content value="settings" className="p-5 space-y-4 overflow-y-auto focus:outline-none">
              <p className="text-xs text-paper-muted dark:text-carbon-muted m-0">
                Save all quantization, cleanup, overprint, and pinned color settings (
                {pinnedColors.length} pinned) as a reusable JSON preset.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={io.handleExportSettingsJson}
                  className="min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  <IconExport className="w-3.5 h-3.5" />
                  <span>Export Settings JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    refs.settingsImportInputRef.current?.click();
                    ui.setIsExportOpen(false);
                  }}
                  className="min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer"
                >
                  <IconUpload className="w-3.5 h-3.5" />
                  <span>{io.importFeedback ? '✓ Imported' : 'Import Settings JSON'}</span>
                </button>
              </div>
            </Tabs.Content>
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
