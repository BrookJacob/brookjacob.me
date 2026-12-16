/**
 * QuantizationStudio Component
 *
 * Interactive browser studio simulating the reduction linocut workflows
 * developed in the GIMP 3.0 `prep_transfer_cumulative.py` Python plugin.
 *
 * Features:
 * - Web Worker K-Means++ Color Quantization with 5-bit Weighted Histogram (Up to 30 inks)
 * - Pinned Custom Colors & Semi-Supervised K-Means (Eyedropper canvas picking)
 * - Cumulative Layer Reduction Transfer (Matching GIMP plugin pre-press logic)
 * - Press Mirror View (Horizontal Flip toggle for hand transfer registration)
 * - Label-Map Speckle Cleanup (Mode/Majority Filter + Min-Area Island Removal) & Mother Color Harmony
 * - Near-Duplicate ΔE Ink Warnings & Swatch Merging
 * - Automated CIELAB Lightness (L*) Linocut Carving Script Generator
 *
 * @component
 */

import { useState, useEffect, useRef, useId, type FC, type MouseEvent, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  rgbToHex,
  NEAR_DUPLICATE_DELTA_E,
  type ColorSpaceMode,
} from '../lib/colorMath';
import { getMinIslandArea } from '../lib/quantization';
import { drawSampleImage, drawWaveImage, drawForestImage } from '../lib/studioPresets';
import { useQuantizationWorker } from '../hooks/useQuantizationWorker';
import { CanvasViewTab } from './quantization/CanvasViewTab';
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

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const pixel = ctx.getImageData(clampedX, clampedY, 1, 1).data;
  return rgbToHex(pixel[0], pixel[1], pixel[2]);
};

export const QuantizationStudio: FC<QuantizationStudioProps> = ({ initialImageSrc }) => {
  const [paletteSize, setPaletteSize] = useState<number>(6);
  const [speckleCleanup, setSpeckleCleanup] = useState<number>(0);
  const [motherMix, setMotherMix] = useState<number>(10);
  const [motherHex, setMotherHex] = useState<string>('#80828C');
  const [pendingMotherHex, setPendingMotherHex] = useState<string>('#80828C');
  const [currentStep, setCurrentStep] = useState<number>(6);
  const [activeTab, setActiveTab] = useState<'canvas' | 'script' | 'swatches'>('canvas');
  const [imageVersion, setImageVersion] = useState<number>(0);
  const [selectedPreset, setSelectedPreset] = useState<string>(initialImageSrc ? 'initial' : 'sunset');

  const [pinnedColors, setPinnedColors] = useState<string[]>([]);
  const [pendingCustomColor, setPendingCustomColor] = useState<string>('#3b82f6');
  const [isEyedropperActive, setIsEyedropperActive] = useState<boolean>(false);
  const [isCumulativeMode, setIsCumulativeMode] = useState<boolean>(true);
  const [isMirrored, setIsMirrored] = useState<boolean>(false);
  const [colorSpace, setColorSpace] = useState<ColorSpaceMode>('lab');
  const [saveFeedback, setSaveFeedback] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Record<'canvas' | 'swatches' | 'script', HTMLButtonElement | null>>({
    canvas: null,
    swatches: null,
    script: null,
  });

  const kSliderId = useId();
  const cleanupSliderId = useId();
  const motherMixSliderId = useId();
  const motherColorPickerId = useId();
  const stepSliderId = useId();
  const fileInputId = useId();
  const presetSelectId = useId();
  const customColorInputId = useId();
  const colorSpaceSelectId = useId();
  const tabCanvasId = useId();
  const panelCanvasId = useId();
  const tabSwatchesId = useId();
  const panelSwatchesId = useId();
  const tabScriptId = useId();
  const panelScriptId = useId();

  const {
    swatches,
    isProcessing,
    setIsProcessing,
    hasOutput,
    nearDuplicatePairs,
    handleMergeSwatches,
    handleMergeAllNearDuplicates,
  } = useQuantizationWorker({
    originalCanvasRef,
    outputCanvasRef: canvasRef,
    paletteSize,
    speckleCleanup,
    motherMix,
    motherHex,
    pinnedColors,
    colorSpace,
    imageVersion,
    currentStep,
    setCurrentStep,
    isCumulativeMode,
  });

  // Load image from URL into the source canvas
  const loadImageFromUrl = (url: string) => {
    setLoadError(null);
    setIsProcessing(true);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) return;
      const ctx = origCanvas.getContext('2d');
      if (!ctx) return;

      const maxDim = 800;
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

      origCanvas.width = w;
      origCanvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);
      setImageVersion((v) => v + 1);
    };
    img.onerror = () => {
      setLoadError('Could not load the requested image. Showing the default Mountain Sunset sample instead.');
      const origCanvas = originalCanvasRef.current;
      if (!origCanvas) {
        setIsProcessing(false);
        return;
      }
      const ctx = origCanvas.getContext('2d');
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
      const ctx = origCanvas.getContext('2d');
      if (!ctx) return;

      origCanvas.width = 600;
      origCanvas.height = 400;
      drawSampleImage(ctx, 600, 400);
      setImageVersion((v) => v + 1);
    }
  }, [initialImageSrc]);

  // Synchronize pending mother color when active motherHex changes
  useEffect(() => {
    setPendingMotherHex(motherHex);
  }, [motherHex]);

  // Handle Esc key to cancel active eyedropper
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isEyedropperActive) {
        setIsEyedropperActive(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEyedropperActive]);

  // Handle Save Image download process: encode PNG Blob on demand (baking in mirror flip if active)
  const handleSaveImage = async () => {
    const sourceCanvas = canvasRef.current;
    if (!sourceCanvas || !hasOutput || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return;

    const passSuffix = `pass-${currentStep}-of-${swatches.length || paletteSize}`;
    const mirrorSuffix = isMirrored ? '-mirrored' : '';
    const fileName = `linocut-${selectedPreset}-${passSuffix}${mirrorSuffix}.png`;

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

  // Add custom pinned locked color
  const addPinnedColor = (hex: string) => {
    const formatted = hex.toLowerCase();
    if (!pinnedColors.includes(formatted)) {
      const updated = [...pinnedColors, formatted];
      setPinnedColors(updated);
      if (paletteSize < updated.length) {
        setPaletteSize(updated.length);
        setCurrentStep(updated.length);
      }
    }
  };

  // Remove pinned color
  const removePinnedColor = (hex: string) => {
    setPinnedColors(pinnedColors.filter((c) => c.toLowerCase() !== hex.toLowerCase()));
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
        const origCanvas = originalCanvasRef.current;
        if (!origCanvas) return;
        const ctx = origCanvas.getContext('2d');
        if (!ctx) return;

        const maxDim = 800;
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

        origCanvas.width = w;
        origCanvas.height = h;
        ctx.drawImage(img, 0, 0, w, h);
        setImageVersion((v) => v + 1);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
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

  const totalPasses = swatches.length || paletteSize;

  return (
    <div className="w-full max-w-full overflow-hidden bg-paper-bg dark:bg-carbon-bg border border-paper-border dark:border-carbon-border rounded-xl shadow-md p-3 sm:p-6 my-8 font-sans min-w-0">

      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b border-paper-border dark:border-carbon-border pb-4 mb-6 gap-3 min-w-0">
        <div>
          <span className="text-xs font-mono uppercase tracking-widest font-semibold text-blue-600 dark:text-blue-400">
            Interactive Reduction Linocut Studio
          </span>
          <h2 className="font-serif text-2xl font-bold text-paper-text dark:text-carbon-text mt-1">
            Quantization & Cumulative Transfer Engine
          </h2>
        </div>

        {/* Preset Select & Upload Custom File Controls */}
        <div className="flex flex-wrap items-center gap-2 max-w-full min-w-0">
          <select
            id={presetSelectId}
            aria-label="Choose Image Preset"
            value={selectedPreset}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedPreset(val);
              setLoadError(null);
              const origCanvas = originalCanvasRef.current;
              if (origCanvas) {
                const ctx = origCanvas.getContext('2d');
                if (ctx) {
                  origCanvas.width = 600;
                  origCanvas.height = 400;
                  if (val === 'sunset') {
                    drawSampleImage(ctx, 600, 400);
                    setImageVersion((v) => v + 1);
                  } else if (val === 'wave') {
                    drawWaveImage(ctx, 600, 400);
                    setImageVersion((v) => v + 1);
                  } else if (val === 'forest') {
                    drawForestImage(ctx, 600, 400);
                    setImageVersion((v) => v + 1);
                  } else if (val === 'initial' && initialImageSrc) {
                    loadImageFromUrl(initialImageSrc);
                  }
                }
              }
            }}
            className="text-xs px-2.5 py-1.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text font-medium cursor-pointer max-w-full truncate min-w-0"
          >
            <option value="sunset">Mountain Sunset Preset</option>
            <option value="wave">Ocean Wave Preset</option>
            <option value="forest">Foggy Pine Forest Preset</option>
            {initialImageSrc && <option value="initial">Custom Studio Artwork</option>}
          </select>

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
            className="cursor-pointer inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded bg-paper-accent dark:bg-carbon-accent text-white hover:opacity-90 transition-opacity shrink-0"
          >
            Upload Custom Image
          </label>
        </div>
      </div>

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

      {/* Control Sliders Grid (Extended up to 30 Inks) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 mb-4 bg-paper-border/20 dark:bg-carbon-border/20 p-4 rounded-lg text-xs min-w-0">

        {/* Palette Size Slider & Number Text Box (3 to 30 Inks) */}
        <div className="min-w-0 flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center font-medium mb-1 gap-1.5">
              <label htmlFor={kSliderId} className="truncate" title="Total Ink Colors (K-Means Clusters)">
                Total Ink Colors (K-Means):
              </label>
              <div className="flex items-center gap-1 shrink-0">
                <input
                  type="number"
                  min="3"
                  max="30"
                  value={paletteSize}
                  onChange={(e) => {
                    const val = parseInt(e.target.value);
                    if (!isNaN(val)) {
                      const clamped = Math.min(30, Math.max(3, val));
                      setPaletteSize(clamped);
                      setCurrentStep(clamped);
                    }
                  }}
                  aria-label="Total Ink Colors (K-Means Clusters)"
                  className="w-12 px-1 py-0.5 text-xs text-center font-mono font-bold rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-blue-600 dark:text-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <span className="font-mono font-bold text-blue-600 dark:text-blue-400">Inks</span>
              </div>
            </div>
            <input
              id={kSliderId}
              type="range"
              min="3"
              max="30"
              value={paletteSize}
              onChange={(e) => {
                const val = parseInt(e.target.value);
                setPaletteSize(val);
                setCurrentStep(val);
              }}
              className="w-full accent-blue-600 min-w-0 cursor-pointer"
            />
          </div>
          <div className="text-[10px] text-paper-muted dark:text-carbon-muted mt-2 pt-1 border-t border-paper-border/30 dark:border-carbon-border/30 truncate">
            Up to 30 reduction layers
          </div>
        </div>

        {/* Label-Map Speckle Cleanup Slider */}
        <div className="min-w-0 flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center font-medium mb-1">
              <label htmlFor={cleanupSliderId}>Speckle Cleanup:</label>
              <span className="font-mono font-bold">
                {speckleCleanup === 0 ? 'Off' : `${getMinIslandArea(speckleCleanup)}px min`}
              </span>
            </div>
            <input
              id={cleanupSliderId}
              type="range"
              min="0"
              max="25"
              value={speckleCleanup}
              onChange={(e) => setSpeckleCleanup(parseInt(e.target.value))}
              className="w-full accent-blue-600 min-w-0 cursor-pointer"
            />
          </div>
          <div className="text-[10px] text-paper-muted dark:text-carbon-muted mt-2 pt-1 border-t border-paper-border/30 dark:border-carbon-border/30 truncate">
            Majority filter + removes uncarvable islands
          </div>
        </div>

        {/* Mother Color Mix Slider & Staged Picker */}
        <div className="min-w-0 flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center font-medium mb-1">
              <label htmlFor={motherMixSliderId}>Mother Color Undertone:</label>
              <span className="font-mono font-bold">{motherMix}%</span>
            </div>
            <input
              id={motherMixSliderId}
              type="range"
              min="0"
              max="30"
              value={motherMix}
              onChange={(e) => setMotherMix(parseInt(e.target.value))}
              className="w-full accent-blue-600 min-w-0 cursor-pointer"
            />
          </div>

          {/* Staged Mother Color Selector with explicit Set Color button */}
          <div className="flex items-center justify-between gap-1.5 mt-2 pt-1 border-t border-paper-border/30 dark:border-carbon-border/30">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shrink-0">
              <input
                id={motherColorPickerId}
                type="color"
                aria-label="Mother Color Undertone Picker"
                value={pendingMotherHex}
                onChange={(e) => setPendingMotherHex(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setMotherHex(pendingMotherHex);
                  }
                }}
                className="w-4 h-4 rounded cursor-pointer border-none bg-transparent p-0 block"
                title="Select Mother Color undertone tint"
              />
              <span className="font-mono text-[11px] uppercase font-semibold text-paper-muted dark:text-carbon-muted">
                {pendingMotherHex}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMotherHex(pendingMotherHex)}
              disabled={pendingMotherHex.toLowerCase() === motherHex.toLowerCase()}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-all shrink-0 ${
                pendingMotherHex.toLowerCase() !== motherHex.toLowerCase()
                  ? 'bg-paper-accent dark:bg-carbon-accent text-white hover:opacity-90 active:scale-95 shadow-xs cursor-pointer'
                  : 'bg-paper-border/30 dark:bg-carbon-border/30 text-paper-muted dark:text-carbon-muted opacity-50 cursor-not-allowed'
              }`}
              title={
                pendingMotherHex.toLowerCase() !== motherHex.toLowerCase()
                  ? 'Apply this undertone to palette'
                  : 'Undertone is already active'
              }
            >
              {pendingMotherHex.toLowerCase() !== motherHex.toLowerCase() ? '+ Set Color' : 'Active'}
            </button>
          </div>
        </div>

        {/* Ink Pass Stepper Slider (Smooth Draggable) */}
        <div className="min-w-0 flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center font-medium mb-1">
              <label htmlFor={stepSliderId}>Print Pass Stepper:</label>
              <span className="font-mono font-bold text-green-600 dark:text-green-400">
                Pass {currentStep} of {totalPasses}
              </span>
            </div>
            <input
              id={stepSliderId}
              type="range"
              min="1"
              max={totalPasses}
              value={currentStep}
              onChange={(e) => setCurrentStep(parseInt(e.target.value))}
              className="w-full accent-green-600 min-w-0 cursor-pointer"
            />
          </div>
          <div className="text-[10px] text-paper-muted dark:text-carbon-muted mt-2 pt-1 border-t border-paper-border/30 dark:border-carbon-border/30 truncate">
            Drag to step through reduction cuts
          </div>
        </div>

      </div>

      {/* Settings & Inks Controls Toolbar */}
      <div className="bg-paper-border/15 dark:bg-carbon-border/15 border border-paper-border/30 dark:border-carbon-border/30 rounded-xl p-4 mb-6 space-y-4 text-xs min-w-0">

        {/* Row 1: Engine Color Science & Press Transfer Settings */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-paper-border/20 dark:border-carbon-border/20 min-w-0">

          {/* Color Space Selector */}
          <div className="flex items-center gap-2 min-w-0 flex-wrap sm:flex-nowrap">
            <label htmlFor={colorSpaceSelectId} className="font-semibold text-paper-muted dark:text-carbon-muted shrink-0">
              Color Space:
            </label>
            <select
              id={colorSpaceSelectId}
              aria-label="Color Space"
              value={colorSpace}
              onChange={(e) => setColorSpace(e.target.value as ColorSpaceMode)}
              className="text-xs px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text cursor-pointer font-medium max-w-full sm:max-w-xs truncate min-w-0 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="lab">CIELAB Perceptual (GIMP Plugin Standard)</option>
              <option value="false-lab">Serendipitous False CIELAB ("View From A Distance")</option>
              <option value="rgb">Standard sRGB</option>
            </select>
          </div>

          {/* Toggle Switches: Cumulative Mode & Press Mirror */}
          <div className="flex items-center gap-4 font-medium flex-wrap shrink-0">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isCumulativeMode}
                onChange={(e) => setIsCumulativeMode(e.target.checked)}
                className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
              />
              <span className="text-paper-text dark:text-carbon-text">Cumulative Transfer Mode</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isMirrored}
                onChange={(e) => setIsMirrored(e.target.checked)}
                className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
              />
              <span className="text-paper-text dark:text-carbon-text">Press Mirror</span>
            </label>
          </div>
        </div>

        {/* Row 2: Eyedropper & Staged Custom Ink Picker */}
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
            <button
              type="button"
              onClick={handleToggleEyedropper}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 shadow-xs active:scale-95 ${
                isEyedropperActive
                  ? 'bg-red-600 text-white ring-2 ring-red-400 animate-pulse'
                  : 'bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg hover:opacity-90'
              }`}
              title="Pick a color from either image to lock it into your ink palette"
            >
              <span>{isEyedropperActive ? 'Click Image to Pick (Esc to Cancel)' : 'Eyedropper (Pick Color)'}</span>
            </button>

            {/* Staged Custom Color Picker with explicit Add button */}
            <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shrink-0">
              <input
                id={customColorInputId}
                type="color"
                value={pendingCustomColor}
                onChange={(e) => setPendingCustomColor(e.target.value)}
                className="w-5 h-5 rounded cursor-pointer border-none bg-transparent p-0 block"
                title="Select a custom color to lock"
              />
              <span className="font-mono text-[11px] uppercase font-semibold text-paper-muted dark:text-carbon-muted">
                {pendingCustomColor}
              </span>
              <button
                type="button"
                onClick={() => addPinnedColor(pendingCustomColor)}
                className="px-2 py-0.5 rounded text-[11px] font-semibold bg-paper-accent dark:bg-carbon-accent text-white hover:opacity-90 active:scale-95 transition-all"
                title="Lock this color into the palette"
              >
                + Lock Color
              </button>
            </div>
          </div>

          {/* Pinned Swatches Chips */}
          {pinnedColors.length > 0 ? (
            <div className="flex items-center gap-1.5 flex-wrap min-w-0 pl-1 border-l border-paper-border/30 dark:border-carbon-border/30">
              <span className="text-[11px] font-semibold text-paper-muted dark:text-carbon-muted shrink-0">
                Locked Inks ({pinnedColors.length}):
              </span>
              {pinnedColors.map((hex) => (
                <span
                  key={hex}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-2xs shrink-0"
                >
                  <span className="w-2.5 h-2.5 rounded-full border border-black/20 inline-block" style={{ backgroundColor: hex }} />
                  <span>{hex.toUpperCase()}</span>
                  <button
                    type="button"
                    onClick={() => removePinnedColor(hex)}
                    className="text-paper-muted hover:text-red-600 font-bold ml-1 transition-colors leading-none"
                    title="Remove locked color"
                  >
                    &times;
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <span className="text-[11px] text-paper-muted dark:text-carbon-muted italic shrink-0">
              No locked colors. Click Eyedropper or + Custom Color to lock specific inks.
            </span>
          )}
        </div>

        {/* Eyedropper Active Banner */}
        {isEyedropperActive && (
          <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 font-medium text-xs flex items-center justify-between gap-2">
            <span>Click or tap anywhere on either image below to lock that exact color into your ink palette.</span>
            <button
              type="button"
              onClick={() => setIsEyedropperActive(false)}
              className="px-2 py-0.5 rounded border border-red-500/40 hover:bg-red-500/20 text-[11px] font-semibold shrink-0"
            >
              Cancel (Esc)
            </button>
          </div>
        )}

      </div>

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
          className={`px-4 py-2 border-b-2 transition-colors shrink-0 ${
            activeTab === 'canvas'
              ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
              : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
          }`}
        >
          Studio Canvas View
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
          className={`px-4 py-2 border-b-2 transition-colors shrink-0 inline-flex items-center gap-1.5 ${
            activeTab === 'swatches'
              ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
              : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
          }`}
        >
          <span>Ink Palette ({swatches.length})</span>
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
          className={`px-4 py-2 border-b-2 transition-colors shrink-0 ${
            activeTab === 'script'
              ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
              : 'border-transparent text-paper-muted dark:text-carbon-muted hover:text-paper-text'
          }`}
        >
          Carving Script Guide
        </button>
      </div>

      {/* Tab Content Subcomponents */}
      <CanvasViewTab
        id={panelCanvasId}
        labelledBy={tabCanvasId}
        isActive={activeTab === 'canvas'}
        originalCanvasRef={originalCanvasRef}
        outputCanvasRef={canvasRef}
        isEyedropperActive={isEyedropperActive}
        isMirrored={isMirrored}
        currentStep={currentStep}
        totalPasses={totalPasses}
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
      />

    </div>
  );
};
