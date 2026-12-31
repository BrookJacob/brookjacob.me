/**
 * Embedded Transfer & Poster Tiling Export Tab
 *
 * Plugs directly into the Export Dialog of Quantization, RGB Dot Matrix, and
 * Engraving & Hatching studios so printmakers can immediately download
 * exact-scale multi-page transfer PDFs (with 100 mm verification ruler,
 * carving outlines, and Japanese kento / Ternes-Burton registration jigs)
 * without navigating away to a separate studio.
 */
import { useMemo, useState, type FC } from 'react';
import {
  DEFAULT_BLOCK_TRANSFER_CONFIG,
  TRANSFER_SHEET_LIST,
  TRANSFER_SHEETS,
  buildRegistrationJigSvg,
  buildTiledTransferPdf,
  buildTransferRgba,
  computePosterTileLayout,
  type BlockTransferConfig,
  type RegistrationJigMode,
  type SheetOrientation,
  type TransferRenderMode,
  type TransferSheetId,
} from '../../../lib/blockTransfer';
import { encode1BitGrayscalePng, thresholdRgbaToGray } from '../../../lib/pngExport';
import { buildZipArchive, type ZipEntry } from '../../../lib/zipExport';
import { IconExport } from './StudioIcons';
import { SliderField } from './SliderField';
import { StudioPreflightCard, type PreflightMetric } from './StudioPreflightCard';
import { downloadBlob, getFilenameStem } from './downloadUtils';
import { STUDIO_SELECT_CLS } from './studioClasses';

export interface TransferTileSource {
  title: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Optional Quantization reduction label map for exact carving-boundary tracing */
  labels?: Uint8Array;
  activePassIndex?: number;
}

export interface StudioTransferTileTabProps {
  disabled?: boolean;
  /** Live source aspect/dimensions for instant tile-grid preflight without reading pixels until export */
  sourceWidth: number;
  sourceHeight: number;
  defaultWidthIn?: number;
  defaultMirrored?: boolean;
  defaultRenderMode?: TransferRenderMode;
  /** When set, locks the transfer render mode (e.g. 'full-tone' for pre-rendered key-block line art) */
  lockRenderMode?: TransferRenderMode;
  hasLabelMap?: boolean;
  /** Lazily extracts RGBA (+ optional label map) when the user clicks export */
  resolveSource: () => Promise<TransferTileSource | null> | TransferTileSource | null;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
  /** Optional button to open the full interactive Block Transfer canvas with this artwork */
  onOpenFullStudio?: () => Promise<void> | void;
}

export const StudioTransferTileTab: FC<StudioTransferTileTabProps> = ({
  disabled = false,
  sourceWidth,
  sourceHeight,
  defaultWidthIn = 10,
  defaultMirrored = true,
  defaultRenderMode = 'carving-outlines',
  lockRenderMode,
  hasLabelMap = false,
  resolveSource,
  onNotify,
  onOpenFullStudio,
}) => {
  const [unit, setUnit] = useState<'in' | 'mm'>('in');
  const [artworkWidthMm, setArtworkWidthMm] = useState<number>(
    Math.round(Math.max(2, defaultWidthIn) * 25.4)
  );
  const [sheetId, setSheetId] = useState<TransferSheetId>(DEFAULT_BLOCK_TRANSFER_CONFIG.sheetId);
  const [orientation, setOrientation] = useState<SheetOrientation>('auto');
  const [overlapMm, setOverlapMm] = useState<number>(DEFAULT_BLOCK_TRANSFER_CONFIG.overlapMm);
  const [mirrorHorizontal, setMirrorHorizontal] = useState<boolean>(defaultMirrored);
  const [renderMode, setRenderMode] = useState<TransferRenderMode>(
    lockRenderMode ?? defaultRenderMode
  );
  const effectiveRenderMode = lockRenderMode ?? renderMode;
  const [hatchCarvedAreas, setHatchCarvedAreas] = useState<boolean>(true);
  const [jigMode, setJigMode] = useState<RegistrationJigMode>('kento');
  const [includeOverviewPage, setIncludeOverviewPage] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);

  const fullConfig = useMemo<BlockTransferConfig>(
    () => ({
      ...DEFAULT_BLOCK_TRANSFER_CONFIG,
      artworkWidthMm,
      srcWidth: Math.max(1, sourceWidth),
      srcHeight: Math.max(1, sourceHeight),
      sheetId,
      orientation,
      overlapMm,
      mirrorHorizontal,
      renderMode: effectiveRenderMode,
      hatchCarvedAreas,
      jigMode,
      includeOverviewPage,
    }),
    [
      artworkWidthMm,
      sourceWidth,
      sourceHeight,
      sheetId,
      orientation,
      overlapMm,
      mirrorHorizontal,
      effectiveRenderMode,
      hatchCarvedAreas,
      jigMode,
      includeOverviewPage,
    ]
  );

  const layout = useMemo(() => computePosterTileLayout(fullConfig), [fullConfig]);

  const displayW =
    unit === 'in'
      ? `${(layout.artworkWidthMm / 25.4).toFixed(2)} in`
      : `${layout.artworkWidthMm.toFixed(1)} mm`;
  const displayH =
    unit === 'in'
      ? `${(layout.artworkHeightMm / 25.4).toFixed(2)} in`
      : `${layout.artworkHeightMm.toFixed(1)} mm`;

  const metrics: PreflightMetric[] = [
    { label: 'Physical Block', value: `${displayW} × ${displayH}` },
    {
      label: 'Tile Grid',
      value: `${layout.cols}×${layout.rows} (${layout.tiles.length} ${TRANSFER_SHEETS[sheetId].shortLabel} ${layout.resolvedOrientation})`,
    },
    { label: 'PDF Output', value: `${layout.pageCount} page${layout.pageCount === 1 ? '' : 's'} · 100 mm scale bar` },
  ];

  const handleExportPdf = async () => {
    setBusy(true);
    try {
      const src = await resolveSource();
      if (!src) throw new Error('Artwork is not ready to export yet.');
      const cfg: BlockTransferConfig = { ...fullConfig, srcWidth: src.width, srcHeight: src.height };
      const exactLayout = computePosterTileLayout(cfg);
      const transferRgba = buildTransferRgba({
        sourceRgba: src.rgba,
        width: src.width,
        height: src.height,
        mode: effectiveRenderMode,
        mirrorHorizontal,
        edgeThreshold: cfg.edgeThreshold,
        hatchCarvedAreas,
        labels: src.labels,
        activePassIndex: src.activePassIndex,
      });
      const pdfBytes = buildTiledTransferPdf({
        title: src.title,
        transferRgba,
        width: src.width,
        height: src.height,
        config: cfg,
        layout: exactLayout,
      });
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      downloadBlob(
        new Blob([copy], { type: 'application/pdf' }),
        `${getFilenameStem(src.title)}-transfer-${exactLayout.cols}x${exactLayout.rows}-${sheetId}.pdf`
      );
      onNotify?.(`Exported ${exactLayout.pageCount}-page exact-scale transfer PDF.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'PDF export failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExportTileZip = async () => {
    setBusy(true);
    try {
      const src = await resolveSource();
      if (!src) throw new Error('Artwork is not ready to export yet.');
      const cfg: BlockTransferConfig = { ...fullConfig, srcWidth: src.width, srcHeight: src.height };
      const exactLayout = computePosterTileLayout(cfg);
      const transferRgba = buildTransferRgba({
        sourceRgba: src.rgba,
        width: src.width,
        height: src.height,
        mode: effectiveRenderMode,
        mirrorHorizontal,
        edgeThreshold: cfg.edgeThreshold,
        hatchCarvedAreas,
        labels: src.labels,
        activePassIndex: src.activePassIndex,
      });
      const entries: ZipEntry[] = [];
      for (const tile of exactLayout.tiles) {
        if (!tile.hasArtwork) continue;
        const x0 = Math.max(0, Math.floor(tile.u0 * src.width));
        const y0 = Math.max(0, Math.floor(tile.v0 * src.height));
        const x1 = Math.max(x0 + 1, Math.min(src.width, Math.ceil(tile.u1 * src.width)));
        const y1 = Math.max(y0 + 1, Math.min(src.height, Math.ceil(tile.v1 * src.height)));
        const tw = x1 - x0;
        const th = y1 - y0;
        const crop = new Uint8ClampedArray(tw * th * 4);
        for (let y = 0; y < th; y++) {
          const srcOff = ((y0 + y) * src.width + x0) * 4;
          crop.set(transferRgba.subarray(srcOff, srcOff + tw * 4), y * tw * 4);
        }
        entries.push({
          name: `tile-${tile.id}.png`,
          data: await encode1BitGrayscalePng(thresholdRgbaToGray(crop, 200), tw, th, 300),
        });
      }
      const zipBytes = buildZipArchive(entries);
      const copy = new Uint8Array(zipBytes.byteLength);
      copy.set(zipBytes);
      downloadBlob(
        new Blob([copy], { type: 'application/zip' }),
        `${getFilenameStem(src.title)}-tiles-${exactLayout.cols}x${exactLayout.rows}.zip`
      );
      onNotify?.(`Exported ${entries.length} 1-bit tile PNGs (.zip).`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Tile ZIP export failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExportJigSvg = () => {
    const svg = buildRegistrationJigSvg(layout, jigMode, 'Block Transfer');
    downloadBlob(
      new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
      `registration-jig-${jigMode}-${Math.round(layout.artworkWidthMm)}mm.svg`
    );
    onNotify?.('Exported exact-mm registration jig SVG.');
  };

  return (
    <div className="space-y-3.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="text-paper-muted dark:text-carbon-muted m-0">
          Tile directly across printer sheets with a 100 mm scale bar &amp; registration jig.
        </p>
        <div className="inline-flex rounded-md border border-paper-border dark:border-carbon-border text-[10px] font-mono overflow-hidden shrink-0">
          {(['in', 'mm'] as const).map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => setUnit(u)}
              className={`px-2 py-0.5 cursor-pointer ${
                unit === u
                  ? 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg'
                  : 'text-paper-muted'
              }`}
            >
              {u}
            </button>
          ))}
        </div>
      </div>

      <SliderField
        label="Target Block Width"
        value={unit === 'in' ? Math.round((artworkWidthMm / 25.4) * 2) / 2 : Math.round(artworkWidthMm)}
        min={unit === 'in' ? 3 : 80}
        max={unit === 'in' ? 36 : 900}
        step={unit === 'in' ? 0.5 : 10}
        valueDisplay={displayW}
        onChange={(v) => setArtworkWidthMm(unit === 'in' ? v * 25.4 : v)}
      />

      <div className="grid grid-cols-2 gap-2.5">
        <label className="space-y-1">
          <span className="font-medium">Printer Sheet</span>
          <select
            value={sheetId}
            onChange={(e) => setSheetId(e.target.value as TransferSheetId)}
            className={STUDIO_SELECT_CLS}
          >
            {TRANSFER_SHEET_LIST.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="font-medium">Orientation</span>
          <select
            value={orientation}
            onChange={(e) => setOrientation(e.target.value as SheetOrientation)}
            className={STUDIO_SELECT_CLS}
          >
            <option value="auto">Auto (Fewest Pages)</option>
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
        </label>
        {!lockRenderMode && (
          <label className="space-y-1">
            <span className="font-medium">Transfer Style</span>
            <select
              value={renderMode}
              onChange={(e) => setRenderMode(e.target.value as TransferRenderMode)}
              className={STUDIO_SELECT_CLS}
            >
              <option value="carving-outlines">
                Carving Outlines {hasLabelMap ? '(Exact Pass)' : '(Edges)'}
              </option>
              <option value="ghost-trace">Ghost Trace Underlay</option>
              <option value="full-tone">Solid / Full-Tone</option>
            </select>
          </label>
        )}
        <label className="space-y-1">
          <span className="font-medium">Registration Jig</span>
          <select
            value={jigMode}
            onChange={(e) => setJigMode(e.target.value as RegistrationJigMode)}
            className={STUDIO_SELECT_CLS}
          >
            <option value="kento">Japanese Kento</option>
            <option value="ternes-burton">Ternes-Burton Pins</option>
            <option value="corner-crosshairs">4-Corner Crosshairs</option>
            <option value="none">None</option>
          </select>
        </label>
      </div>

      <SliderField
        label="Tile Tape Overlap"
        value={overlapMm}
        min={0}
        max={30}
        step={2}
        valueDisplay={`${overlapMm} mm`}
        onChange={setOverlapMm}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={mirrorHorizontal}
            onChange={(e) => setMirrorHorizontal(e.target.checked)}
            className="accent-paper-accent cursor-pointer"
          />
          <span>Mirror for block transfer</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={includeOverviewPage}
            onChange={(e) => setIncludeOverviewPage(e.target.checked)}
            className="accent-paper-accent cursor-pointer"
          />
          <span>Overview + 100 mm ruler</span>
        </label>
        {effectiveRenderMode === 'carving-outlines' && (
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={hatchCarvedAreas}
              onChange={(e) => setHatchCarvedAreas(e.target.checked)}
              className="accent-paper-accent cursor-pointer"
            />
            <span>Hatch carve-away regions</span>
          </label>
        )}
      </div>

      <StudioPreflightCard metrics={metrics} />

      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => void handleExportPdf()}
        className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
      >
        <IconExport className="w-4 h-4" />
        <span>{busy ? 'Building PDF…' : `Download Tiled Transfer PDF (${layout.pageCount} pg)`}</span>
      </button>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => void handleExportTileZip()}
          className="min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
        >
          <IconExport className="w-3.5 h-3.5" />
          <span>1-Bit Tile PNGs (.zip)</span>
        </button>
        <button
          type="button"
          disabled={disabled || busy}
          onClick={handleExportJigSvg}
          className="min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border font-semibold hover:bg-paper-border/20 disabled:opacity-40 cursor-pointer"
        >
          <IconExport className="w-3.5 h-3.5" />
          <span>Jig Template SVG</span>
        </button>
      </div>

      {onOpenFullStudio && (
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => void onOpenFullStudio()}
          className="w-full text-[11px] font-mono text-paper-muted hover:text-blue-600 dark:hover:text-blue-400 underline text-center cursor-pointer disabled:opacity-40"
        >
          Need interactive tile inspection? Open standalone Block Transfer Studio &rarr;
        </button>
      )}
    </div>
  );
};
