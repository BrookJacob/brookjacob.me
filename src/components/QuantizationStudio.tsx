/**
 * QuantizationStudio Component
 *
 * Interactive browser studio simulating the reduction linocut workflows
 * developed in the GIMP 3.0 `prep_transfer_cumulative.py` Python plugin.
 *
 * Features:
 * - Web Worker K-Means++ Color Quantization with 5-bit Weighted Histogram (Up to 30 inks)
 * - Pinned Target Colors & Semi-Supervised K-Means (Eyedropper canvas picking)
 * - Linear-Light Overprint Engine (Opaque, Linear Lerp, Multiply) with Ink Solving & Reachability ΔE
 * - Cumulative Layer Reduction Transfer (Matching GIMP plugin pre-press logic)
 * - Press Mirror View (Horizontal Flip toggle for hand transfer registration)
 * - Label-Map Speckle Cleanup (Mode/Majority Filter + Min-Area Island Removal) & Mother Color Harmony
 * - Near-Duplicate ΔE Ink Warnings & Swatch Merging
 * - Automated CIELAB Lightness (L*) Linocut Carving Script Generator
 *
 * @component
 */

import {
  useState,
  useEffect,
  useRef,
  useId,
  useCallback,
  type FC,
  type MouseEvent,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  rgbToHex,
  NEAR_DUPLICATE_DELTA_E,
  type ColorSpaceMode,
} from '../lib/colorMath';
import type { OverprintMode } from '../lib/overprint';
import type { PreFilterMode } from '../lib/prefilter';
import { drawSampleImage, drawWaveImage, drawForestImage } from '../lib/studioPresets';
import { useQuantizationWorker } from '../hooks/useQuantizationWorker';
import {
  DEFAULT_STUDIO_SETTINGS,
  studioSettingsReducer,
  type StudioSettings,
} from './quantization/studioSettings';
import { useStudioHistory } from './quantization/useStudioHistory';
import { Toolbar, type PanelId } from './quantization/Toolbar';
import { StatusStrip } from './quantization/StatusStrip';
import { SidePanel } from './quantization/SidePanel';
import { SliderField } from './quantization/SliderField';
import { ColorField } from './quantization/ColorField';
import {
  CanvasViewTab,
  type CanvasViewMode,
  type SplitCompareBase,
} from './quantization/CanvasViewTab';
import { InkPaletteTab } from './quantization/InkPaletteTab';
import { CarvingScriptTab } from './quantization/CarvingScriptTab';

export interface QuantizationStudioProps {
  initialImageSrc?: string;
}

const sampleCanvasColor = (
  canvas: HTMLCanvasElement | null,
  clientX: number,
  clientY: number,
  isMirrored: boolean
): string | null => {
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  let x = Math.floor(((clientX - rect.left) / rect.width) * canvas.width);
  const y = Math.floor(((clientY - rect.top) / rect.height) * canvas.height);
  if (isMirrored) {
    x = canvas.width - 1 - x;
  }

  const clampedX = Math.max(0, Math.min(canvas.width - 1, x));
  const clampedY = Math.max(0, Math.min(canvas.height - 1, y));

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const pixel = ctx.getImageData(clampedX, clampedY, 1, 1).data;
  return rgbToHex(pixel[0], pixel[1], pixel[2]);
};

const PRESET_LABELS: Record<string, string> = {
  sunset: 'Sunset',
  wave: 'Wave',
  forest: 'Forest',
  initial: 'Artwork',
  custom: 'Custom',
};

export const QuantizationStudio: FC<QuantizationStudioProps> = ({ initialImageSrc }) => {
  const {
    state: historyState,
    canUndo,
    canRedo,
    dispatchSettings,
    updateSnapshot,
    undo,
    redo,
  } = useStudioHistory();

  const { settings, pinnedColors, isCumulativeMode, isMirrored } = historyState;

  const [currentStep, setCurrentStep] = useState<number>(DEFAULT_STUDIO_SETTINGS.paletteSize);
  const [activeTab, setActiveTab] = useState<'canvas' | 'script' | 'swatches'>('canvas');
  const [openPanel, setOpenPanel] = useState<PanelId | null>(null);
  const [imageVersion, setImageVersion] = useState<number>(0);
  const [selectedPreset, setSelectedPreset] = useState<string>(initialImageSrc ? 'initial' : 'sunset');

  const [customTargetSeed, setCustomTargetSeed] = useState<string>('#3b82f6');
  const [isEyedropperActive, setIsEyedropperActive] = useState<boolean>(false);
  const [showChangedOverlay, setShowChangedOverlay] = useState<boolean>(false);
  const [canvasViewMode, setCanvasViewMode] = useState<CanvasViewMode>('output');
  const [splitCompareBase, setSplitCompareBase] = useState<SplitCompareBase>('source');
  const [saveFeedback, setSaveFeedback] = useState<boolean>(false);
  const [scriptCopyFeedback, setScriptCopyFeedback] = useState<boolean>(false);
  const [importFeedback, setImportFeedback] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const rawOutputCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const settingsImportInputRef = useRef<HTMLInputElement>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const maxDimensionRef = useRef<number>(settings.maxDimension);
  maxDimensionRef.current = settings.maxDimension;
  const prevPaletteSizeRef = useRef<number>(settings.paletteSize);
  const toolbarButtonRefs = useRef<Record<PanelId, HTMLButtonElement | null>>({
    image: null,
    palette: null,
    carving: null,
    inks: null,
    export: null,
  });
  const tabRefs = useRef<Record<'canvas' | 'swatches' | 'script', HTMLButtonElement | null>>({
    canvas: null,
    swatches: null,
    script: null,
  });

  const fileInputId = useId();
  const presetSelectId = useId();
  const colorSpaceSelectId = useId();
  const preFilterModeSelectId = useId();
  const overprintModeSelectId = useId();
  const panelImageId = useId();
  const panelPaletteId = useId();
  const panelCarvingId = useId();
  const panelInksId = useId();
  const panelExportId = useId();
  const tabCanvasId = useId();
  const panelCanvasId = useId();
  const tabSwatchesId = useId();
  const panelSwatchesId = useId();
  const tabScriptId = useId();
  const panelScriptId = useId();

  const panelDomIds: Record<PanelId, string> = {
    image: panelImageId,
    palette: panelPaletteId,
    carving: panelCarvingId,
    inks: panelInksId,
    export: panelExportId,
  };

  const {
    swatches,
    overprintPlan,
    smoothingStats,
    isProcessing,
    setIsProcessing,
    hasOutput,
    nearDuplicatePairs,
    handleMergeSwatches,
    handleMergeAllNearDuplicates,
  } = useQuantizationWorker({
    originalCanvasRef,
    outputCanvasRef: canvasRef,
    rawOutputCanvasRef,
    paletteSize: settings.paletteSize,
    preFilterMode: settings.preFilterMode,
    preFilterRadius: settings.preFilterRadius,
    shapeSmoothing: settings.shapeSmoothing,
    minIslandArea: settings.minIslandArea,
    protectDarkestInk: settings.protectDarkestInk,
    motherMix: settings.motherMix,
    motherHex: settings.motherHex,
    pinnedColors,
    colorSpace: settings.colorSpace,
    imageVersion,
    currentStep,
    setCurrentStep,
    isCumulativeMode,
    overprintMode: settings.overprintMode,
    inkOpacity: settings.inkOpacity,
    paperHex: settings.paperHex,
    showChangedOverlay,
    renderRawComparison: canvasViewMode === 'split' && splitCompareBase === 'raw',
  });

  const closePanel = useCallback((returnFocus: boolean) => {
    setOpenPanel((prev) => {
      if (prev && returnFocus) {
        const trigger = toolbarButtonRefs.current[prev];
        window.requestAnimationFrame(() => trigger?.focus());
      }
      return null;
    });
  }, []);

  const handleTogglePanel = useCallback(
    (panel: PanelId) => {
      setOpenPanel((prev) => {
        if (prev === panel) {
          const trigger = toolbarButtonRefs.current[panel];
          window.requestAnimationFrame(() => trigger?.focus());
          return null;
        }
        return panel;
      });
    },
    []
  );

  // Draw a loaded HTMLImageElement onto the source canvas constrained to maxDim
  const drawLoadedImageToCanvas = useCallback(
    (img: HTMLImageElement, maxDim: number, skipIfSameSize = false) => {
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) return;
      const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      let w = img.width;
      let h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w > h) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
      }

      if (skipIfSameSize && origCanvas.width === w && origCanvas.height === h) {
        return;
      }

      origCanvas.width = w;
      origCanvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);
      setImageVersion((v) => v + 1);
    },
    []
  );

  // Load image from URL into the source canvas
  const loadImageFromUrl = (url: string) => {
    setLoadError(null);
    setIsProcessing(true);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loadedImageRef.current = img;
      drawLoadedImageToCanvas(img, maxDimensionRef.current);
    };
    img.onerror = () => {
      loadedImageRef.current = null;
      setLoadError('Could not load the requested image. Showing the default Mountain Sunset sample instead.');
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) {
        setIsProcessing(false);
        return;
      }
      const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setIsProcessing(false);
        return;
      }
      origCanvas.width = 600;
      origCanvas.height = 400;
      drawSampleImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    };
    img.src = url;
  };

  // Initialize sample canvas on mount
  useEffect(() => {
    if (initialImageSrc) {
      loadImageFromUrl(initialImageSrc);
    } else {
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) return;
      const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      origCanvas.width = 600;
      origCanvas.height = 400;
      drawSampleImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    }
  }, [initialImageSrc]);

  // Sync visible pass count whenever paletteSize changes (including Undo/Redo)
  useEffect(() => {
    if (prevPaletteSizeRef.current !== settings.paletteSize) {
      prevPaletteSizeRef.current = settings.paletteSize;
      setCurrentStep(settings.paletteSize);
    }
  }, [settings.paletteSize]);

  // Re-draw loaded image when maxDimension setting changes (debounced for slider drags)
  useEffect(() => {
    const img = loadedImageRef.current;
    if (!img) return;

    const timer = window.setTimeout(() => {
      drawLoadedImageToCanvas(img, settings.maxDimension, true);
    }, 200);

    return () => window.clearTimeout(timer);
  }, [settings.maxDimension, drawLoadedImageToCanvas]);

  // Keyboard shortcuts: Esc (eyedropper -> panel) and Undo/Redo (Ctrl/Cmd+Z, Ctrl+Y / Cmd+Shift+Z)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isEyedropperActive) {
          setIsEyedropperActive(false);
        } else if (openPanel !== null) {
          closePanel(true);
        }
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        const target = e.target as HTMLElement | null;
        const isTextInput =
          target &&
          (target.tagName === 'TEXTAREA' ||
            (target.tagName === 'INPUT' &&
              ['text', 'number', 'search', 'url', 'email'].includes(
                (target as HTMLInputElement).type
              )));
        if (isTextInput) return;

        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          undo();
        } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          redo();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEyedropperActive, openPanel, closePanel, undo, redo]);

  // Handle Save Image download process: encode PNG Blob on demand (baking in mirror flip if active)
  const handleSaveImage = async () => {
    const sourceCanvas = canvasRef.current;
    if (!sourceCanvas || !hasOutput || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return;

    const passSuffix = `pass-${currentStep}-of-${swatches.length || settings.paletteSize}`;
    const modeSuffix =
      settings.overprintMode === 'opaque'
        ? '-opaque'
        : `-${settings.overprintMode}${settings.inkOpacity}`;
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

    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);

    setSaveFeedback(true);
    setTimeout(() => setSaveFeedback(false), 2200);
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
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = `linocut-settings-${selectedPreset}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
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
        const parsed = JSON.parse(String(event.target?.result ?? ''));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Invalid root object');
        }

        const rawSettings: Partial<StudioSettings> =
          parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)
            ? parsed.settings
            : parsed;

        const validPinned: string[] | null = Array.isArray(parsed.pinnedColors)
          ? Array.from(
              new Set<string>(
                parsed.pinnedColors
                  .filter(
                    (c: unknown): c is string =>
                      typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)
                  )
                  .map((c: string) => c.toLowerCase())
              )
            )
          : null;

        updateSnapshot((prev) => ({
          settings: studioSettingsReducer(prev.settings, {
            type: 'LOAD_SETTINGS',
            settings: rawSettings,
          }),
          pinnedColors: validPinned ?? prev.pinnedColors,
          isCumulativeMode:
            typeof parsed.isCumulativeMode === 'boolean'
              ? parsed.isCumulativeMode
              : prev.isCumulativeMode,
          isMirrored:
            typeof parsed.isMirrored === 'boolean' ? parsed.isMirrored : prev.isMirrored,
        }));

        setImportFeedback(true);
        setTimeout(() => setImportFeedback(false), 2200);
      } catch {
        setLoadError('Could not import settings: please select a valid studio JSON file.');
      }
    };
    reader.readAsText(file);
  };

  // Copy plain-text carving script (using inkHex) to clipboard
  const handleCopyCarvingScript = async () => {
    if (swatches.length === 0) return;
    const paperHex = (overprintPlan?.paper.hex ?? settings.paperHex).toUpperCase();
    const lines = [
      '--- AUTOMATED REDUCTION CARVING INSTRUCTIONS ---',
      `Mode: ${settings.overprintMode === 'opaque' ? 'Opaque' : `${settings.overprintMode} ${settings.inkOpacity}%`} | Paper: ${paperHex}`,
      `Step 0 (Initial Highlight Carve): Carve away all paper highlight areas (${paperHex}) before printing Pass 1.`,
      ...swatches.map((swatch, idx) => {
        const inkHex = (overprintPlan?.inks[idx]?.hex ?? swatch.inkHex ?? swatch.hex).toUpperCase();
        const simHex = (overprintPlan?.stack[idx]?.hex ?? swatch.hex).toUpperCase();
        const note =
          idx < swatches.length - 1
            ? `After printing ink ${inkHex}, carve away all regions that should remain ${simHex}.`
            : `Final pass completed (ink ${inkHex}).`;
        return `Step ${idx + 1}: Print Ink Pass ${swatch.inkPass} (${inkHex}) — ${note}`;
      }),
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setScriptCopyFeedback(true);
      setTimeout(() => setScriptCopyFeedback(false), 2200);
    } catch {
      // Clipboard API may be unavailable in insecure contexts
    }
  };

  // Add custom pinned target color
  const addPinnedColor = (hex: string) => {
    const formatted = hex.toLowerCase();
    setCustomTargetSeed(formatted);
    let nextPaletteSize: number | null = null;
    updateSnapshot((prev) => {
      if (prev.pinnedColors.includes(formatted)) return prev;
      const updated = [...prev.pinnedColors, formatted];
      const nextSettings =
        prev.settings.paletteSize < updated.length
          ? { ...prev.settings, paletteSize: updated.length }
          : prev.settings;
      if (nextSettings.paletteSize !== prev.settings.paletteSize) {
        nextPaletteSize = nextSettings.paletteSize;
      }
      return {
        ...prev,
        pinnedColors: updated,
        settings: nextSettings,
      };
    });
    if (nextPaletteSize !== null) {
      setCurrentStep(nextPaletteSize);
    }
  };

  // Remove pinned target color
  const removePinnedColor = (hex: string) => {
    const target = hex.toLowerCase();
    updateSnapshot((prev) => ({
      ...prev,
      pinnedColors: prev.pinnedColors.filter((c) => c.toLowerCase() !== target),
    }));
  };

  // Eyedropper activation: tries native EyeDropper API first, falls back to in-canvas picker
  const handleToggleEyedropper = async () => {
    if (isEyedropperActive) {
      setIsEyedropperActive(false);
      return;
    }

    if (typeof window !== 'undefined' && 'EyeDropper' in window) {
      try {
        const eyeDropper = new (window as any).EyeDropper();
        const result = await eyeDropper.open();
        if (result?.sRGBHex) {
          addPinnedColor(result.sRGBHex);
          return;
        }
      } catch {
        return;
      }
    }

    setActiveTab('canvas');
    setIsEyedropperActive(true);
  };

  const handleSourceClick = (e: MouseEvent<HTMLElement>) => {
    if (!isEyedropperActive) return;
    const hex = sampleCanvasColor(originalCanvasRef.current, e.clientX, e.clientY, isMirrored);
    if (hex) {
      addPinnedColor(hex);
      setIsEyedropperActive(false);
    }
  };

  const handleOutputClick = (e: MouseEvent<HTMLElement>) => {
    if (!isEyedropperActive) return;
    const hex = sampleCanvasColor(canvasRef.current, e.clientX, e.clientY, isMirrored);
    if (hex) {
      addPinnedColor(hex);
      setIsEyedropperActive(false);
    }
  };

  // Handle custom image upload
  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoadError(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setLoadError('Could not read the selected file. Please try a different image.');
      setIsProcessing(false);
    };
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => {
        setLoadError('Could not decode the selected image. Please try a PNG, JPEG, or WebP file.');
        setIsProcessing(false);
      };
      img.onload = () => {
        loadedImageRef.current = img;
        drawLoadedImageToCanvas(img, maxDimensionRef.current);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Handle preset switching
  const handlePresetChange = (val: string) => {
    setSelectedPreset(val);
    setLoadError(null);
    const origCanvas = originalCanvasRef.current;
    if (!origCanvas) return;
    const ctx = origCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    origCanvas.width = 600;
    origCanvas.height = 400;
    if (val === 'sunset') {
      loadedImageRef.current = null;
      drawSampleImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    } else if (val === 'wave') {
      loadedImageRef.current = null;
      drawWaveImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    } else if (val === 'forest') {
      loadedImageRef.current = null;
      drawForestImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    } else if (val === 'initial' && initialImageSrc) {
      loadImageFromUrl(initialImageSrc);
    }
  };

  // Keyboard navigation for ARIA tablist (ArrowLeft, ArrowRight, Home, End)
  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const order: ('canvas' | 'swatches' | 'script')[] = ['canvas', 'swatches', 'script'];
    const currentIdx = order.indexOf(activeTab);
    let nextIdx = -1;

    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % order.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + order.length) % order.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = order.length - 1;

    if (nextIdx !== -1) {
      e.preventDefault();
      const nextTab = order[nextIdx];
      setActiveTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  const totalPasses = swatches.length || settings.paletteSize;
  const selectedPresetLabel = PRESET_LABELS[selectedPreset] ?? 'Custom';
  const hasSidePanel = openPanel !== null && openPanel !== 'export';

  return (
    <div className="w-full max-w-full overflow-clip bg-paper-bg dark:bg-carbon-bg border border-paper-border dark:border-carbon-border rounded-xl shadow-md p-3 sm:p-6 my-8 font-sans min-w-0">
      {/* 1. Title Row */}
      <div className="border-b border-paper-border dark:border-carbon-border pb-3 mb-4 min-w-0">
        <span className="text-xs font-mono uppercase tracking-widest font-semibold text-blue-600 dark:text-blue-400">
          Interactive Reduction Linocut Studio
        </span>
        <h2 className="font-serif text-2xl font-bold text-paper-text dark:text-carbon-text mt-0.5">
          Quantization &amp; Cumulative Transfer Engine
        </h2>
      </div>

      {/* 2. Toolbar */}
      <Toolbar
        openPanel={openPanel}
        onTogglePanel={handleTogglePanel}
        panelDomIds={panelDomIds}
        buttonRefs={toolbarButtonRefs}
        settings={settings}
        selectedPresetLabel={selectedPresetLabel}
        isCumulativeMode={isCumulativeMode}
        onToggleCumulative={() =>
          updateSnapshot((prev) => ({
            ...prev,
            isCumulativeMode: !prev.isCumulativeMode,
          }))
        }
        isMirrored={isMirrored}
        onToggleMirror={() =>
          updateSnapshot((prev) => ({
            ...prev,
            isMirrored: !prev.isMirrored,
          }))
        }
        isEyedropperActive={isEyedropperActive}
        onToggleEyedropper={handleToggleEyedropper}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        hasOutput={hasOutput}
        isProcessing={isProcessing}
        saveFeedback={saveFeedback}
        scriptCopyFeedback={scriptCopyFeedback}
        importFeedback={importFeedback}
        onSaveImage={handleSaveImage}
        onExportSettingsJson={handleExportSettingsJson}
        onImportSettingsJson={() => settingsImportInputRef.current?.click()}
        onCopyCarvingScript={handleCopyCarvingScript}
        onCloseExportMenu={() => closePanel(false)}
      />

      <input
        ref={settingsImportInputRef}
        type="file"
        accept="application/json,.json"
        onChange={handleImportSettingsFile}
        aria-label="Import studio settings JSON file"
        className="hidden"
      />

      {/* 3. Status Strip */}
      <StatusStrip
        settings={settings}
        pinnedCount={pinnedColors.length}
        isMirrored={isMirrored}
        isCumulativeMode={isCumulativeMode}
        onOpenPanel={(panel) => setOpenPanel(panel)}
        onToggleMirror={() =>
          updateSnapshot((prev) => ({ ...prev, isMirrored: !prev.isMirrored }))
        }
        onToggleCumulative={() =>
          updateSnapshot((prev) => ({
            ...prev,
            isCumulativeMode: !prev.isCumulativeMode,
          }))
        }
      />

      {/* Visible Image Load Error Banner */}
      {loadError && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200 text-xs flex items-center justify-between gap-3"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setLoadError(null)}
            aria-label="Dismiss image load error"
            className="px-2 py-0.5 rounded border border-red-500/40 hover:bg-red-500/20 text-[11px] font-semibold shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 4. Workspace: Main Canvas/Tabs Area + Docked Side Panel */}
      <div className="flex flex-col md:flex-row gap-4 items-start min-w-0">
        {/* Main Column */}
        <div className="flex-1 min-w-0 w-full">
          {/* Tab Navigation Controls */}
          <div
            role="tablist"
            aria-label="Quantization Studio Views"
            className="flex border-b border-paper-border dark:border-carbon-border mb-4 text-xs font-semibold overflow-x-auto whitespace-nowrap max-w-full min-w-0"
          >
            <button
              ref={(el) => {
                tabRefs.current.canvas = el;
              }}
              id={tabCanvasId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'canvas'}
              aria-controls={panelCanvasId}
              tabIndex={activeTab === 'canvas' ? 0 : -1}
              onClick={() => setActiveTab('canvas')}
              onKeyDown={handleTabKeyDown}
              className={`px-4 py-2 border-b-2 transition-colors shrink-0 cursor-pointer ${
                activeTab === 'canvas'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
                  : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
              }`}
            >
              Canvas
            </button>
            <button
              ref={(el) => {
                tabRefs.current.swatches = el;
              }}
              id={tabSwatchesId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'swatches'}
              aria-controls={panelSwatchesId}
              tabIndex={activeTab === 'swatches' ? 0 : -1}
              onClick={() => setActiveTab('swatches')}
              onKeyDown={handleTabKeyDown}
              className={`px-4 py-2 border-b-2 transition-colors shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'swatches'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
                  : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
              }`}
            >
              <span>Swatches ({swatches.length})</span>
              {nearDuplicatePairs.length > 0 && (
                <span
                  className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40"
                  title={`${nearDuplicatePairs.length} near-duplicate ink pair${nearDuplicatePairs.length === 1 ? '' : 's'} detected (ΔE < ${NEAR_DUPLICATE_DELTA_E})`}
                >
                  {nearDuplicatePairs.length} similar
                </span>
              )}
            </button>
            <button
              ref={(el) => {
                tabRefs.current.script = el;
              }}
              id={tabScriptId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'script'}
              aria-controls={panelScriptId}
              tabIndex={activeTab === 'script' ? 0 : -1}
              onClick={() => setActiveTab('script')}
              onKeyDown={handleTabKeyDown}
              className={`px-4 py-2 border-b-2 transition-colors shrink-0 cursor-pointer ${
                activeTab === 'script'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
                  : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
              }`}
            >
              Carving Guide
            </button>
          </div>

          {/* Tab Content Subcomponents */}
          <CanvasViewTab
            id={panelCanvasId}
            labelledBy={tabCanvasId}
            isActive={activeTab === 'canvas'}
            originalCanvasRef={originalCanvasRef}
            outputCanvasRef={canvasRef}
            rawOutputCanvasRef={rawOutputCanvasRef}
            splitCompareBase={splitCompareBase}
            onSplitCompareBaseChange={setSplitCompareBase}
            onViewModeChange={setCanvasViewMode}
            swatches={swatches}
            overprintPlan={overprintPlan}
            isEyedropperActive={isEyedropperActive}
            onCancelEyedropper={() => setIsEyedropperActive(false)}
            isMirrored={isMirrored}
            currentStep={currentStep}
            totalPasses={totalPasses}
            onStepChange={setCurrentStep}
            isProcessing={isProcessing}
            hasOutput={hasOutput}
            saveFeedback={saveFeedback}
            onSourceClick={handleSourceClick}
            onOutputClick={handleOutputClick}
            onSaveImage={handleSaveImage}
          />

          <InkPaletteTab
            id={panelSwatchesId}
            labelledBy={tabSwatchesId}
            isActive={activeTab === 'swatches'}
            swatches={swatches}
            overprintPlan={overprintPlan}
            coverage={smoothingStats?.coverage}
            currentStep={currentStep}
            nearDuplicatePairs={nearDuplicatePairs}
            onMergeSwatches={handleMergeSwatches}
            onMergeAllNearDuplicates={handleMergeAllNearDuplicates}
          />

          <CarvingScriptTab
            id={panelScriptId}
            labelledBy={tabScriptId}
            isActive={activeTab === 'script'}
            swatches={swatches}
            overprintPlan={overprintPlan}
          />
        </div>

        {/* Docked Side Panel (right on desktop, normal flow below sticky canvas on mobile) */}
        {hasSidePanel && (
          <>
            {openPanel === 'image' && (
              <SidePanel
                id={panelDomIds.image}
                title="Image Source"
                subtitle="Choose a built-in study or upload your own artwork"
                onClose={() => closePanel(true)}
              >
                <div className="space-y-2">
                  <label
                    htmlFor={presetSelectId}
                    className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                  >
                    Sample Preset
                  </label>
                  <select
                    id={presetSelectId}
                    value={selectedPreset === 'custom' ? '' : selectedPreset}
                    onChange={(e) => {
                      if (e.target.value) handlePresetChange(e.target.value);
                    }}
                    className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-medium cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {selectedPreset === 'custom' && (
                      <option value="">Custom Uploaded Image</option>
                    )}
                    <option value="sunset">Mountain Sunset Preset</option>
                    <option value="wave">Ocean Wave Preset</option>
                    <option value="forest">Foggy Pine Forest Preset</option>
                    {initialImageSrc && <option value="initial">Custom Studio Artwork</option>}
                  </select>
                </div>

                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-2">
                  <span className="block text-xs font-medium text-paper-text dark:text-carbon-text">
                    Upload Image
                  </span>
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={(e) => {
                      setSelectedPreset('custom');
                      handleFileUpload(e);
                    }}
                    accept="image/*"
                    className="hidden"
                    id={fileInputId}
                  />
                  <label
                    htmlFor={fileInputId}
                    className="cursor-pointer w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-paper-accent dark:bg-carbon-accent text-white hover:opacity-90 transition-opacity"
                  >
                    Choose Local Image File
                  </label>
                  <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
                    Processed locally in your browser.
                  </p>
                </div>

                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50">
                  <SliderField
                    label="Max Working Size"
                    value={settings.maxDimension}
                    min={200}
                    max={4068}
                    showNumberInput
                    numberSuffix="px"
                    hint="Longest edge for uploaded/loaded images (default 800px, max 4068px). Higher sizes preserve fine detail and export resolution, but take longer to cluster."
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_MAX_DIMENSION', value: val })
                    }
                  />
                </div>
              </SidePanel>
            )}

            {openPanel === 'palette' && (
              <SidePanel
                id={panelDomIds.palette}
                title="Palette & Color Science"
                subtitle="Clustering count, perceptual space, and mother harmony"
                onClose={() => closePanel(true)}
              >
                <SliderField
                  label="Total Ink Colors (K-Means)"
                  value={settings.paletteSize}
                  min={3}
                  max={30}
                  showNumberInput
                  numberSuffix="Inks"
                  hint="Up to 30 reduction layers, sorted lightest to darkest by CIELAB L*."
                  onChange={(val) => {
                    dispatchSettings({ type: 'SET_PALETTE_SIZE', value: val });
                    setCurrentStep(val);
                  }}
                />

                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-1.5">
                  <label
                    htmlFor={colorSpaceSelectId}
                    className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                  >
                    Color Space
                  </label>
                  <select
                    id={colorSpaceSelectId}
                    value={settings.colorSpace}
                    onChange={(e) =>
                      dispatchSettings({
                        type: 'SET_COLOR_SPACE',
                        value: e.target.value as ColorSpaceMode,
                      })
                    }
                    className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="lab">CIELAB Perceptual (GIMP Plugin Standard)</option>
                    <option value="false-lab">
                      Serendipitous False CIELAB (&quot;View From A Distance&quot;)
                    </option>
                    <option value="rgb">Standard sRGB</option>
                  </select>
                </div>

                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-3">
                  <SliderField
                    label="Mother Color Undertone"
                    value={settings.motherMix}
                    min={0}
                    max={30}
                    valueDisplay={settings.motherMix === 0 ? 'Off' : `${settings.motherMix}%`}
                    hint="Blends a shared undertone into all unpinned inks for cohesive harmony."
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_MOTHER_MIX', value: val })
                    }
                  />

                  <ColorField
                    label="Mother Color Tint"
                    value={settings.motherHex}
                    actionLabel="+ Set Color"
                    activeLabel="Active"
                    pickerAriaLabel="Mother Color Undertone Picker"
                    onCommit={(hex) =>
                      dispatchSettings({ type: 'SET_MOTHER_HEX', value: hex })
                    }
                  />
                </div>
              </SidePanel>
            )}

            {openPanel === 'carving' && (
              <SidePanel
                id={panelDomIds.carving}
                title="Carving Prep"
                subtitle="Lab pre-filtering, crisp label smoothing, and speck removal"
                onClose={() => closePanel(true)}
              >
                {/* Stage A: Pre-filter */}
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor={preFilterModeSelectId}
                      className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                    >
                      Pre-filter (CIELAB)
                    </label>
                    <select
                      id={preFilterModeSelectId}
                      value={settings.preFilterMode}
                      onChange={(e) =>
                        dispatchSettings({
                          type: 'SET_PRE_FILTER_MODE',
                          value: e.target.value as PreFilterMode,
                        })
                      }
                      className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="off">Off (Raw Image)</option>
                      <option value="gaussian">Gaussian (Separable)</option>
                      <option value="median">Median (Edge-Preserving)</option>
                      <option value="kuwahara">Kuwahara (Painterly Flat Regions)</option>
                    </select>
                  </div>

                  <SliderField
                    label="Pre-blur"
                    value={settings.preFilterRadius}
                    min={1}
                    max={60}
                    showNumberInput
                    numberSuffix="px"
                    disabled={settings.preFilterMode === 'off'}
                    hint={
                      settings.preFilterMode === 'off'
                        ? 'Select a pre-filter mode above to adjust radius.'
                        : 'Runs on the cached CIELAB buffer before palette sampling and assignment.'
                    }
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_PRE_FILTER_RADIUS', value: val })
                    }
                  />
                </div>

                {/* Stage B & C: Label-map Smoothing */}
                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-4">
                  <SliderField
                    label="Shape Smoothing"
                    value={settings.shapeSmoothing}
                    min={0}
                    max={32}
                    showNumberInput
                    numberSuffix="px"
                    hint="Gaussian-weighted majority vote on labels (surface tension: rounds sharp tips, keeps crisp boundaries with 2× edge preview)."
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_SHAPE_SMOOTHING', value: val })
                    }
                  />

                  <SliderField
                    label="Smallest Speck"
                    value={settings.minIslandArea}
                    min={0}
                    max={5000}
                    showNumberInput
                    numberSuffix="px"
                    hint="Minimum 4-connected region area. Smaller islands merge into the neighbor sharing the longest border."
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_MIN_ISLAND_AREA', value: val })
                    }
                  />

                  <label className="flex items-start gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={settings.protectDarkestInk}
                      onChange={(e) =>
                        dispatchSettings({
                          type: 'SET_PROTECT_DARKEST_INK',
                          value: e.target.checked,
                        })
                      }
                      className="mt-0.5 w-4 h-4 accent-blue-600 rounded cursor-pointer shrink-0"
                    />
                    <span className="text-xs text-paper-text dark:text-carbon-text leading-snug">
                      <span className="font-medium block">Protect darkest ink</span>
                      <span className="text-[11px] text-paper-muted dark:text-carbon-muted">
                        Prevents thin key-line detail in the darkest pass from being smoothed away.
                      </span>
                    </span>
                  </label>
                </div>

                {/* Planning Aids */}
                <div className="pt-3 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-2.5">
                  <span className="block text-xs font-semibold text-paper-text dark:text-carbon-text">
                    Planning Aids
                  </span>

                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showChangedOverlay}
                      onChange={(e) => setShowChangedOverlay(e.target.checked)}
                      className="w-4 h-4 accent-pink-600 rounded cursor-pointer shrink-0"
                    />
                    <span className="text-xs text-paper-text dark:text-carbon-text">
                      Show what changed (magenta highlight)
                    </span>
                  </label>

                  {smoothingStats && (
                    <div className="p-2.5 rounded-lg bg-paper-border/20 dark:bg-carbon-border/20 border border-paper-border/40 dark:border-carbon-border/40 text-[11px] text-paper-text dark:text-carbon-text leading-snug">
                      {smoothingStats.changedPixels > 0 || smoothingStats.specksRemoved > 0 ? (
                        <>
                          <strong>{smoothingStats.specksRemoved}</strong>{' '}
                          {smoothingStats.specksRemoved === 1 ? 'speck' : 'specks'} removed,{' '}
                          <strong>{smoothingStats.reassignedPercent.toFixed(1)}%</strong> of area
                          reassigned.
                          {smoothingStats.droppedInks > 0 && (
                            <span className="block mt-0.5 text-paper-muted dark:text-carbon-muted">
                              {smoothingStats.droppedInks} empty{' '}
                              {smoothingStats.droppedInks === 1 ? 'ink' : 'inks'} dropped.
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-paper-muted dark:text-carbon-muted">
                          0 specks removed, 0.0% of area reassigned.
                        </span>
                      )}
                    </div>
                  )}

                  <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
                    Tip: Switch Canvas to <strong>Split → Raw Labels</strong> for a before/after wipe.
                  </p>
                </div>
              </SidePanel>
            )}

            {openPanel === 'inks' && (
              <SidePanel
                id={panelDomIds.inks}
                title="Inks & Overprint"
                subtitle="Simulate translucent ink layers and pin target colors"
                onClose={() => closePanel(true)}
              >
                {/* Overprint Engine Controls */}
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor={overprintModeSelectId}
                      className="block text-xs font-medium text-paper-text dark:text-carbon-text"
                    >
                      Overprint Mode
                    </label>
                    <select
                      id={overprintModeSelectId}
                      value={settings.overprintMode}
                      onChange={(e) =>
                        dispatchSettings({
                          type: 'SET_OVERPRINT_MODE',
                          value: e.target.value as OverprintMode,
                        })
                      }
                      className="w-full text-xs px-2.5 py-2 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="opaque">Opaque (Full Coverage)</option>
                      <option value="lerp">Linear Blend (Semi-Opaque)</option>
                      <option value="multiply">Multiply (Transparent Glaze)</option>
                    </select>
                  </div>

                  <SliderField
                    label="Ink Opacity"
                    value={settings.inkOpacity}
                    min={0}
                    max={100}
                    valueDisplay={`${settings.inkOpacity}%`}
                    disabled={settings.overprintMode === 'opaque'}
                    hint={
                      settings.overprintMode === 'opaque'
                        ? 'Opaque mode ignores opacity and prints full coverage.'
                        : 'Global ink opacity in linear light. Updates instantly without re-clustering.'
                    }
                    onChange={(val) =>
                      dispatchSettings({ type: 'SET_INK_OPACITY', value: val })
                    }
                  />

                  <ColorField
                    label="Paper Color"
                    value={settings.paperHex}
                    actionLabel="Set Paper"
                    activeLabel="Active"
                    pickerAriaLabel="Paper Stock Color Picker"
                    hint="Base sheet tone used for unprinted highlights and Pass 1 overprint solving."
                    onCommit={(hex) =>
                      dispatchSettings({ type: 'SET_PAPER_HEX', value: hex })
                    }
                  />
                </div>

                {/* Pinned Target Colors Section */}
                <div className="pt-4 border-t border-paper-border/50 dark:border-carbon-border/50 space-y-3">
                  <div>
                    <h4 className="text-xs font-semibold text-paper-text dark:text-carbon-text">
                      Pinned Target Colors
                    </h4>
                    <p className="text-[11px] text-paper-muted dark:text-carbon-muted mt-0.5 leading-snug">
                      Pinned colors lock the <strong>target</strong> final printed appearance you want. In overprint modes, the studio solves the mix ink needed to reach each target.
                    </p>
                  </div>

                  <ColorField
                    value={customTargetSeed}
                    actionLabel="+ Lock Target"
                    disableWhenUnchanged={false}
                    pickerAriaLabel="Custom Target Color Picker"
                    onCommit={(hex) => addPinnedColor(hex)}
                  />

                  {pinnedColors.length > 0 ? (
                    <div className="space-y-1.5">
                      <span className="block text-[11px] font-semibold text-paper-muted dark:text-carbon-muted">
                        Locked Targets ({pinnedColors.length})
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {pinnedColors.map((hex) => (
                          <span
                            key={hex}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-2xs shrink-0"
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-black/20 inline-block"
                              style={{ backgroundColor: hex }}
                            />
                            <span>{hex.toUpperCase()}</span>
                            <button
                              type="button"
                              onClick={() => removePinnedColor(hex)}
                              aria-label={`Remove pinned target ${hex.toUpperCase()}`}
                              className="text-paper-muted hover:text-red-600 font-bold ml-1 transition-colors leading-none cursor-pointer"
                              title="Remove pinned target color"
                            >
                              &times;
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-paper-muted dark:text-carbon-muted italic">
                      No pinned targets yet. Use the picker above or the toolbar Eyedropper to lock a target color.
                    </p>
                  )}
                </div>
              </SidePanel>
            )}
          </>
        )}
      </div>
    </div>
  );
};
