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
import { studioSettingsReducer, type StudioSettings } from '../studioSettings';
import type { StudioSnapshot } from '../useStudioHistory';
import { buildCarvingScriptText, downloadBlob, parseSettingsImport } from './studioFileUtils';
import type { QuantizationWorkerApi } from './types';

const FEEDBACK_MS = 2200;

export interface UseStudioIOParams {
  outputCanvasRef: RefObject<HTMLCanvasElement>;
  originalCanvasRef: RefObject<HTMLCanvasElement>;
  worker: Pick<QuantizationWorkerApi, 'hasOutput' | 'swatches' | 'overprintPlan'>;
  settings: StudioSettings;
  pinnedColors: string[];
  isCumulativeMode: boolean;
  isMirrored: boolean;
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
  isCumulativeMode,
  isMirrored,
  currentStep,
  setCurrentStep,
  selectedPreset,
  selectedPresetLabel,
  updateSnapshot,
  setLoadError,
  showNotice,
  announce,
}: UseStudioIOParams) => {
  const { hasOutput, swatches, overprintPlan } = worker;
  const [saveFeedback, setSaveFeedback] = useState<boolean>(false);
  const [scriptCopyFeedback, setScriptCopyFeedback] = useState<boolean>(false);
  const [importFeedback, setImportFeedback] = useState<boolean>(false);

  // Encode PNG Blob on demand (baking in mirror flip if active)
  const handleSaveImage = async () => {
    const sourceCanvas = outputCanvasRef.current;
    if (!sourceCanvas || !hasOutput || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return;

    const passSuffix = `pass-${currentStep}-of-${swatches.length || settings.paletteSize}`;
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
    if (!blob) return;

    downloadBlob(blob, fileName);
    flash(setSaveFeedback);
    showNotice(`Saved ${fileName}.`);
  };

  // Download current displayed palette as JSON or GIMP (.gpl)
  const handleDownloadPalette = (format: 'json' | 'gpl') => {
    if (swatches.length === 0) return;
    const title = `Linocut ${selectedPresetLabel}`;
    const content =
      format === 'gpl' ? serializePaletteGpl(swatches, title) : serializePaletteJson(swatches, title);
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
      await navigator.clipboard.writeText(buildCarvingScriptText(swatches, overprintPlan, settings));
      flash(setScriptCopyFeedback);
      showNotice('Carving script copied to clipboard.');
    } catch {
      setLoadError('Could not copy to clipboard in this browser context. Try downloading the .txt file instead.');
    }
  };

  // Download plain-text carving script
  const handleDownloadCarvingScript = () => {
    if (swatches.length === 0) return;
    const text = buildCarvingScriptText(swatches, overprintPlan, settings);
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `linocut-carving-script-${selectedPreset}.txt`);
    showNotice('Downloaded carving script (.txt).');
  };

  return {
    saveFeedback,
    scriptCopyFeedback,
    importFeedback,
    handleSaveImage,
    handleDownloadPalette,
    handleUploadPaletteFile,
    handleExportSettingsJson,
    handleImportSettingsFile,
    handleCopyCarvingScript,
    handleDownloadCarvingScript,
  };
};

export type StudioIO = ReturnType<typeof useStudioIO>;
