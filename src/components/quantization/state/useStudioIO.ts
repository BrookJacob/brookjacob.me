/**
 * Studio import/export actions: PNG save, palette download/upload,
 * settings JSON export/import, and carving script copy.
 */
import { useState, type ChangeEvent, type RefObject } from 'react';
import {
  DEFAULT_PALETTE_MATCH_MAX_DELTA_E,
  filterPaletteForImage,
  parsePaletteText,
  serializePaletteGpl,
  serializePaletteJson,
} from '../../../lib/paletteIO';
import { computeInkCoverage, PAPER_LABEL } from '../../../lib/labels';
import { encode1BitGrayscalePng, injectPngDpi } from '../../../lib/pngExport';
import {
  PROJECT_BUNDLE_FORMAT,
  buildProjectBundleZip,
  type LinocutProjectManifest,
} from '../../../lib/projectExport';
import { buildPassOutlineSvg } from '../../../lib/quantizationPreflight';
import { buildKeyBlockSvg, renderKeyBlockRgba } from '../../../lib/keyBlock';
import { buildHandoffUrl, saveStudioHandoff } from '../../../lib/studioHandoff';
import { getStudioUrl } from '../../../lib/urls';
import type { StudioId } from '../../studios/studioRegistry';
import type { RainbowRoll } from '../../../lib/rainbowRoll';
import { studioSettingsReducer, type StudioSettings } from '../studioSettings';
import type { StudioSnapshot } from '../useStudioHistory';
import { buildCarvingScriptText, downloadBlob, parseSettingsImport } from './studioFileUtils';
import type { QuantizationWorkerApi } from './types';

const FEEDBACK_MS = 2200;

export interface UseStudioIOParams {
  outputCanvasRef: RefObject<HTMLCanvasElement>;
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  worker: Pick<
    QuantizationWorkerApi,
    | 'hasOutput'
    | 'swatches'
    | 'overprintPlan'
    | 'inks'
    | 'clusterAssignmentsRef'
    | 'getFinalLabels'
    | 'getFinalPreviewLabels'
    | 'imageSize'
  >;
  settings: StudioSettings;
  pinnedColors: string[];
  rainbowRolls: RainbowRoll[];
  isCumulativeMode: boolean;
  isMirrored: boolean;
  keyBlockLineWidth: number;
  currentStep: number;
  setCurrentStep: (step: number) => void;
  selectedPreset: string;
  selectedPresetLabel: string;
  updateSnapshot: (updater: (prev: StudioSnapshot) => StudioSnapshot, coalesceKey?: string) => void;
  setLoadError: (msg: string | null) => void;
  showNotice: (msg: string) => void;
  announce: (msg: string) => void;
}

/** Briefly flip a boolean feedback flag on. */
const flash = (set: (v: boolean) => void) => {
  set(true);
  setTimeout(() => set(false), FEEDBACK_MS);
};

export const useStudioIO = ({
  outputCanvasRef,
  originalCanvasRef,
  worker,
  settings,
  pinnedColors,
  rainbowRolls,
  isCumulativeMode,
  isMirrored,
  keyBlockLineWidth,
  currentStep,
  setCurrentStep,
  selectedPreset,
  selectedPresetLabel,
  updateSnapshot,
  setLoadError,
  showNotice,
  announce,
}: UseStudioIOParams) => {
  const { hasOutput, swatches, overprintPlan, inks, clusterAssignmentsRef, getFinalLabels, getFinalPreviewLabels } = worker;
  const [saveFeedback, setSaveFeedback] = useState<boolean>(false);
  const [keyBlockPngFeedback, setKeyBlockPngFeedback] = useState<boolean>(false);
  const [scriptCopyFeedback, setScriptCopyFeedback] = useState<boolean>(false);
  const [importFeedback, setImportFeedback] = useState<boolean>(false);
  const [bundleExporting, setBundleExporting] = useState<boolean>(false);

  // Build PNG Blob + metadata on demand (baking in mirror flip if active)
  const buildOutputPngPayload = async (): Promise<{
    blob: Blob;
    fileName: string;
    description: string;
  } | null> => {
    const sourceCanvas = outputCanvasRef.current;
    if (!sourceCanvas || !hasOutput || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) {
      return null;
    }

    const totalPasses = swatches.length || settings.paletteSize;
    const passSuffix = `pass-${currentStep}-of-${totalPasses}`;
    const modeSuffix =
      settings.overprintMode === 'opaque' ? '-opaque' : `-${settings.overprintMode}${settings.inkOpacity}`;
    const mirrorSuffix = isMirrored ? '-mirrored' : '';
    const fileName = `linocut-${selectedPreset}-${passSuffix}${modeSuffix}${mirrorSuffix}.png`;

    let exportCanvas: HTMLCanvasElement = sourceCanvas;
    if (isMirrored) {
      const mirrorCanvas = document.createElement('canvas');
      mirrorCanvas.width = sourceCanvas.width;
      mirrorCanvas.height = sourceCanvas.height;
      const mCtx = mirrorCanvas.getContext('2d');
      if (mCtx) {
        mCtx.save();
        mCtx.translate(sourceCanvas.width, 0);
        mCtx.scale(-1, 1);
        mCtx.drawImage(sourceCanvas, 0, 0);
        mCtx.restore();
        exportCanvas = mirrorCanvas;
      }
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      exportCanvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!blob) return null;

    const modeDesc =
      settings.overprintMode === 'opaque'
        ? 'Opaque'
        : `${settings.overprintMode} ${settings.inkOpacity}%`;
    const description = `Quantization Studio · ${selectedPresetLabel} · Pass 1–${currentStep} of ${totalPasses} · ${modeDesc}${isMirrored ? ' · Mirrored' : ''}`;

    return { blob, fileName, description };
  };

  // Encode PNG Blob on demand and trigger local download
  const handleSaveImage = async () => {
    const payload = await buildOutputPngPayload();
    if (!payload) return;

    downloadBlob(payload.blob, payload.fileName);
    flash(setSaveFeedback);
    showNotice(`Saved ${payload.fileName}.`);
  };

  // Download current displayed palette as JSON or GIMP (.gpl)
  const handleDownloadPalette = (format: 'json' | 'gpl') => {
    if (swatches.length === 0) return;
    const title = `Linocut ${selectedPresetLabel}`;
    const content =
      format === 'gpl'
        ? serializePaletteGpl(swatches, title)
        : serializePaletteJson(swatches, title, {
            paperHex: settings.paperHex,
            overprintMode: settings.overprintMode,
            inkOpacity: settings.inkOpacity,
          });
    const mime = format === 'gpl' ? 'text/plain' : 'application/json';
    downloadBlob(new Blob([content], { type: mime }), `linocut-palette-${selectedPreset}.${format}`);
    showNotice(`Downloaded ${swatches.length}-color palette (.${format}).`);
    announce(`Downloaded ${swatches.length}-color palette as .${format}`);
  };

  // Upload a palette (.json, .gpl, or hex list), avoiding colors not close to the current photo
  const handleUploadPaletteFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLoadError(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setLoadError('Could not read the selected palette file.');
    };
    reader.onload = (event) => {
      const text = String(event.target?.result ?? '');
      const parsedHexes = parsePaletteText(text);
      if (parsedHexes.length === 0) {
        setLoadError('No valid hex colors found in the uploaded palette file (.json, .gpl, or hex list).');
        return;
      }

      const origCanvas = originalCanvasRef.current;
      let matched = parsedHexes.slice(0, 30);
      let avoidedHexes: string[] = [];
      let usedFallback = false;

      if (origCanvas && origCanvas.width > 0 && origCanvas.height > 0) {
        const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const imgData = ctx.getImageData(0, 0, origCanvas.width, origCanvas.height);
          const filtered = filterPaletteForImage(parsedHexes, imgData.data, DEFAULT_PALETTE_MATCH_MAX_DELTA_E);
          matched = filtered.matched.slice(0, 30);
          avoidedHexes = filtered.avoided.map((a) => a.hex.toUpperCase());
          usedFallback = filtered.usedFallbackClosest;
        }
      }

      if (matched.length === 0) {
        setLoadError('Uploaded palette could not be applied.');
        return;
      }

      const nextPaletteSize = Math.max(2, Math.min(30, matched.length));
      updateSnapshot((prev) => ({
        ...prev,
        pinnedColors: matched,
        inkOverrides: {},
        rainbowRolls: [],
        settings: studioSettingsReducer(prev.settings, {
          type: 'SET_PALETTE_SIZE',
          value: nextPaletteSize,
        }),
      }));
      setCurrentStep(nextPaletteSize);

      let msg: string;
      if (usedFallback) {
        msg = `No uploaded colors were within ΔE ${DEFAULT_PALETTE_MATCH_MAX_DELTA_E} of this photo — applied the ${matched.length} closest (${matched.map((h) => h.toUpperCase()).join(', ')}) and avoided ${avoidedHexes.length}.`;
      } else if (avoidedHexes.length > 0) {
        const preview = avoidedHexes.slice(0, 4).join(', ');
        const suffix = avoidedHexes.length > 4 ? ` +${avoidedHexes.length - 4} more` : '';
        msg = `Loaded ${matched.length} of ${parsedHexes.length} palette colors (avoided ${avoidedHexes.length} with no close match in this photo: ${preview}${suffix}).`;
      } else {
        msg = `Loaded all ${matched.length} colors from palette.`;
      }
      showNotice(msg);
      announce(msg);
    };
    reader.readAsText(file);
  };

  // Export studio settings as JSON
  const handleExportSettingsJson = () => {
    const payload = {
      preset: selectedPreset,
      settings,
      pinnedColors,
      isCumulativeMode,
      isMirrored,
    };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `linocut-settings-${selectedPreset}.json`
    );
    showNotice('Exported studio settings (.json).');
  };

  // Import studio settings from an exported JSON file (single atomic undoable snapshot)
  const handleImportSettingsFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLoadError(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setLoadError('Could not read the selected settings file.');
    };
    reader.onload = (event) => {
      try {
        const parsed = parseSettingsImport(String(event.target?.result ?? ''));
        updateSnapshot((prev) => ({
          ...prev,
          settings: studioSettingsReducer(prev.settings, {
            type: 'LOAD_SETTINGS',
            settings: parsed.settings,
          }),
          pinnedColors: parsed.pinnedColors ?? prev.pinnedColors,
          isCumulativeMode: parsed.isCumulativeMode ?? prev.isCumulativeMode,
          isMirrored: parsed.isMirrored ?? prev.isMirrored,
        }));
        flash(setImportFeedback);
        showNotice('Imported studio settings.');
      } catch {
        setLoadError('Could not import settings: please select a valid studio JSON file.');
      }
    };
    reader.readAsText(file);
  };

  // Copy plain-text carving script (using inkHex) to clipboard
  const handleCopyCarvingScript = async () => {
    if (swatches.length === 0) return;
    try {
      await navigator.clipboard.writeText(
        buildCarvingScriptText(swatches, overprintPlan, settings, rainbowRolls, inks)
      );
      flash(setScriptCopyFeedback);
      showNotice('Carving script copied to clipboard.');
    } catch {
      setLoadError('Could not copy to clipboard in this browser context. Try downloading the .txt file instead.');
    }
  };

  // Download plain-text carving script
  const handleDownloadCarvingScript = () => {
    if (swatches.length === 0) return;
    const text = buildCarvingScriptText(swatches, overprintPlan, settings, rainbowRolls, inks);
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `linocut-carving-script-${selectedPreset}.txt`);
    showNotice('Downloaded carving script (.txt).');
  };

  // Build full Reduction Proof Comparator project bundle bytes (.zip)
  const buildProjectBundleBytes = async (): Promise<Uint8Array | null> => {
    const cache = clusterAssignmentsRef.current;
    const origCanvas = originalCanvasRef.current;
    const outCanvas = outputCanvasRef.current;
    const finalLabels = getFinalLabels();
    if (!cache || !origCanvas || !finalLabels || swatches.length === 0) return null;

    const { width, height } = cache;
    const toPngBytes = async (canvas: HTMLCanvasElement): Promise<Uint8Array> => {
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png')
      );
      return injectPngDpi(new Uint8Array(await blob.arrayBuffer()), 150);
    };

    const refCanvas = document.createElement('canvas');
    refCanvas.width = width;
    refCanvas.height = height;
    const refCtx = refCanvas.getContext('2d');
    if (!refCtx) throw new Error('Canvas context unavailable.');
    refCtx.drawImage(origCanvas, 0, 0, width, height);
    const referencePng = await toPngBytes(refCanvas);

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = width;
    labelCanvas.height = height;
    const lCtx = labelCanvas.getContext('2d');
    if (!lCtx) throw new Error('Canvas context unavailable.');
    const lImg = lCtx.createImageData(width, height);
    for (let p = 0, i = 0; p < finalLabels.length; p++, i += 4) {
      const v = finalLabels[p];
      lImg.data[i] = v;
      lImg.data[i + 1] = v;
      lImg.data[i + 2] = v;
      lImg.data[i + 3] = 255;
    }
    lCtx.putImageData(lImg, 0, 0);
    const labelsPng = await toPngBytes(labelCanvas);

    const maskPngs: Array<{ fileName: string; bytes: Uint8Array }> = [];
    for (let pIdx = 0; pIdx < swatches.length; pIdx++) {
      const maskGray = new Uint8Array(width * height);
      for (let p = 0; p < finalLabels.length; p++) {
        maskGray[p] = finalLabels[p] !== PAPER_LABEL && finalLabels[p] >= pIdx ? 255 : 0;
      }
      const fileName = `masks/pass-${String(pIdx + 1).padStart(2, '0')}.png`;
      const bytes = await encode1BitGrayscalePng(maskGray, width, height, 150);
      maskPngs.push({ fileName, bytes });
    }

    let finalSimulatedPng: Uint8Array | undefined;
    if (outCanvas && outCanvas.width > 0 && outCanvas.height > 0) {
      const simCanvas = document.createElement('canvas');
      simCanvas.width = width;
      simCanvas.height = height;
      const sCtx = simCanvas.getContext('2d');
      if (sCtx) {
        sCtx.drawImage(outCanvas, 0, 0, width, height);
        finalSimulatedPng = await toPngBytes(simCanvas);
      }
    }

    const { coverage } = computeInkCoverage(finalLabels, swatches.length);
    const manifest: LinocutProjectManifest = {
      format: PROJECT_BUNDLE_FORMAT,
      name: `Linocut ${selectedPresetLabel}`,
      exportedAt: new Date().toISOString(),
      width,
      height,
      paperHex: (overprintPlan?.paper.hex ?? settings.paperHex).toLowerCase(),
      overprintMode: settings.overprintMode,
      inkOpacity: settings.inkOpacity,
      isMirrored,
      passes: swatches.map((s, idx) => ({
        pass: idx + 1,
        id: inks[idx]?.id ?? `pass-${idx + 1}`,
        targetHex: s.hex.toLowerCase(),
        inkHex: (overprintPlan?.inks[idx]?.hex ?? s.inkHex ?? s.hex).toLowerCase(),
        stackHex: (overprintPlan?.stack[idx]?.hex ?? s.hex).toLowerCase(),
        lightness: Math.round(s.lightness * 10) / 10,
        coveragePercent: Math.round((coverage[idx] ?? 0) * 10) / 10,
        maskFile: maskPngs[idx].fileName,
      })),
    };

    return buildProjectBundleZip({
      manifest,
      referencePng,
      labelsPng,
      maskPngs,
      finalSimulatedPng,
    });
  };

  // Export full Reduction Proof Comparator project bundle (.zip)
  const handleExportProjectBundle = async () => {
    setBundleExporting(true);
    setLoadError(null);
    try {
      const zipBytes = await buildProjectBundleBytes();
      if (!zipBytes) return;
      const copy = new Uint8Array(zipBytes.byteLength);
      copy.set(zipBytes);
      const fileName = `linocut-project-${selectedPreset}.zip`;
      downloadBlob(new Blob([copy], { type: 'application/zip' }), fileName);
      showNotice(`Exported project bundle ${fileName} (${swatches.length} pass masks).`);
      announce(`Exported project bundle with ${swatches.length} pass masks`);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not export project bundle.');
    } finally {
      setBundleExporting(false);
    }
  };

  // Export lightweight physical-mm vector carving outline SVG for the active pass
  const handleDownloadPassOutlineSvg = (physicalWidthMm = 203.2) => {
    const cache = clusterAssignmentsRef.current;
    const finalLabels = getFinalLabels();
    if (!cache || !finalLabels || swatches.length === 0) return;
    const passIdx = Math.max(0, Math.min(swatches.length - 1, currentStep - 1));
    const svg = buildPassOutlineSvg({
      labels: finalLabels,
      width: cache.width,
      height: cache.height,
      passIndex: passIdx,
      physicalWidthMm,
      mirrored: isMirrored,
      includeAllBoundaries: true,
    });
    const fileName = `linocut-${selectedPreset}-pass-${passIdx + 1}-outline${isMirrored ? '-mirrored' : ''}.svg`;
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), fileName);
    showNotice(`Downloaded vector carving outline SVG (${fileName}).`);
  };

  // Build smoothed Key Block PNG payload (all color boundaries uniformly black)
  const buildKeyBlockPngPayload = async (): Promise<{
    blob: Blob;
    fileName: string;
    description: string;
  } | null> => {
    const preview = getFinalPreviewLabels();
    if (!preview || !hasOutput || preview.width <= 0 || preview.height <= 0) {
      return null;
    }

    const { rgba, width, height } = renderKeyBlockRgba({
      labels: preview.labels,
      width: preview.width,
      height: preview.height,
      scale: preview.scale,
      lineWidthPx: keyBlockLineWidth,
      mirrored: isMirrored,
    });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!blob) return null;

    const widthTag = String(keyBlockLineWidth).replace('.', '_');
    const mirrorSuffix = isMirrored ? '-mirrored' : '';
    const fileName = `linocut-${selectedPreset}-key-block-${widthTag}px${mirrorSuffix}.png`;
    const description = `Quantization Studio Key Block · ${selectedPresetLabel} · ${keyBlockLineWidth}px line${
      isMirrored ? ' · Mirrored' : ''
    }`;

    return { blob, fileName, description };
  };

  // Download smoothed Key Block PNG
  const handleDownloadKeyBlockPng = async () => {
    const payload = await buildKeyBlockPngPayload();
    if (!payload) return;
    downloadBlob(payload.blob, payload.fileName);
    flash(setKeyBlockPngFeedback);
    showNotice(`Downloaded Key Block PNG (${payload.fileName}).`);
    announce(`Downloaded Key Block PNG`);
  };

  // Download smoothed Key Block Vector SVG (physical mm, uniform black stroke)
  const handleDownloadKeyBlockSvg = (physicalWidthMm = 203.2) => {
    const preview = getFinalPreviewLabels();
    if (!preview || !hasOutput || swatches.length === 0) return;

    const svg = buildKeyBlockSvg({
      labels: preview.labels,
      width: preview.width,
      height: preview.height,
      scale: preview.scale,
      physicalWidthMm,
      lineWidthPx: keyBlockLineWidth,
      mirrored: isMirrored,
      smoothPaths: true,
    });
    const widthTag = String(keyBlockLineWidth).replace('.', '_');
    const mirrorSuffix = isMirrored ? '-mirrored' : '';
    const fileName = `linocut-${selectedPreset}-key-block-${widthTag}px${mirrorSuffix}.svg`;
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), fileName);
    showNotice(`Downloaded Key Block SVG (${fileName}).`);
    announce(`Downloaded Key Block SVG`);
  };

  // Direct cross-studio handoff via IndexedDB (zero manual download/re-upload)
  const handleSendToStudio = async (
    targetStudio: Extract<
      StudioId,
      'proof-comparator' | 'block-transfer' | 'ink-calibrator' | 'engraving-hatching' | 'watercolor'
    >
  ) => {
    setBundleExporting(true);
    setLoadError(null);
    try {
      if (targetStudio === 'engraving-hatching' || targetStudio === 'watercolor') {
        const payload = await buildOutputPngPayload();
        if (!payload) return;
        const bytes = new Uint8Array(await payload.blob.arrayBuffer());
        await saveStudioHandoff({
          sourceStudio: 'quantization',
          targetStudio,
          kind: 'image',
          name: `Linocut ${selectedPresetLabel}`,
          bytes,
        });
      } else {
        const zipBytes = await buildProjectBundleBytes();
        if (!zipBytes) return;
        await saveStudioHandoff({
          sourceStudio: 'quantization',
          targetStudio,
          kind: 'linocut-project-zip',
          name: `Linocut ${selectedPresetLabel}`,
          bytes: zipBytes,
        });
      }
      if (targetStudio === 'proof-comparator') {
        window.location.href = buildHandoffUrl(`${getStudioUrl('ink-calibrator')}?tab=proof`);
      } else {
        window.location.href = buildHandoffUrl(getStudioUrl(targetStudio));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : `Could not hand off to ${targetStudio}.`);
    } finally {
      setBundleExporting(false);
    }
  };

  return {
    saveFeedback,
    keyBlockPngFeedback,
    scriptCopyFeedback,
    importFeedback,
    bundleExporting,
    buildOutputPngPayload,
    buildKeyBlockPngPayload,
    handleSaveImage,
    handleDownloadPalette,
    handleUploadPaletteFile,
    handleExportSettingsJson,
    handleImportSettingsFile,
    handleCopyCarvingScript,
    handleDownloadCarvingScript,
    handleExportProjectBundle,
    handleDownloadPassOutlineSvg,
    handleDownloadKeyBlockPng,
    handleDownloadKeyBlockSvg,
    handleSendToStudio,
  };
};

export type StudioIO = ReturnType<typeof useStudioIO>;
