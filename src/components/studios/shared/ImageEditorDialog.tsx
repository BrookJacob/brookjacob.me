/**
 * ImageEditorDialog
 *
 * Shared, non-destructive source image editor built on the native `<dialog>`
 * element (`showModal()` top-layer rendering, inert background, native Esc
 * dismissal, and focus return).
 *
 * Features:
 * - Interactive crop box with 8 corner/edge handles (pointer capture + arrow-key
 *   keyboard resizing), rule-of-thirds overlay, and print/photo aspect presets
 *   with Portrait/Landscape orientation toggle.
 * - 90° CW/CCW rotation, Horizontal/Vertical flip, and fine Straighten (-45°..+45°)
 *   with automatic zoom-to-fill so corners never turn blank.
 * - Brightness, Contrast, Saturation, HDR local tone mapping, Shadows, and
 *   Highlights adjustments applied locally before studio processing.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ASPECT_RATIO_PRESETS,
  DEFAULT_CROP_RECT,
  DEFAULT_IMAGE_TRANSFORMS,
  IMAGE_STYLIZE_OPTIONS,
  MAX_STRAIGHTEN_DEG,
  applyHdrToneMapToRgba,
  applyStylizeFilterToRgba,
  applyToneAdjustmentsToRgba,
  computeHdrLuminanceBase,
  fitCropToAspectRatio,
  flipTransforms,
  getOrientedDimensions,
  getTransformedDimensions,
  hasHdrAdjustments,
  hasStylizeFilter,
  hasToneAdjustments,
  isDefaultCrop,
  isDefaultImageTransforms,
  renderOrientedGeometryToCanvas,
  resizeCropRect,
  rotateTransforms90,
  type AspectRatioPresetId,
  type CropHandle,
  type HdrLuminanceBase,
  type ImageStylizeMode,
  type ImageTransforms,
  type NormalizedCropRect,
} from '../../../lib/imageTransforms';
import { SliderField } from './SliderField';
import {
  IconClose,
  IconFlipHorizontal,
  IconFlipVertical,
  IconReset,
  IconRotateCcw,
  IconRotateCw,
  IconSwap,
} from './StudioIcons';

export interface RawImageSourceInfo {
  source: CanvasImageSource;
  width: number;
  height: number;
}

export interface ImageEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Returns the untouched full/preset raw image source to edit non-destructively. */
  getRawSource: () => RawImageSourceInfo | null;
  /** Current committed transforms for this studio's active image. */
  transforms: ImageTransforms;
  /** Working maxDimension so we can show exact resulting working dimensions. */
  maxDimension: number;
  /** Called when the user clicks Apply. */
  onApply: (next: ImageTransforms) => void;
}

interface DragState {
  handle: CropHandle;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startCrop: NormalizedCropRect;
  stageWidth: number;
  stageHeight: number;
}

const HANDLE_META: ReadonlyArray<{
  id: Exclude<CropHandle, 'move'>;
  label: string;
  cursor: string;
  posStyle: CSSProperties;
  kind: 'corner' | 'h-edge' | 'v-edge';
}> = [
  {
    id: 'nw',
    label: 'Resize top-left crop corner. Use arrow keys to adjust.',
    cursor: 'cursor-nwse-resize',
    posStyle: { left: 0, top: 0, transform: 'translate(-50%, -50%)' },
    kind: 'corner',
  },
  {
    id: 'n',
    label: 'Resize top crop edge. Use up and down arrow keys to adjust.',
    cursor: 'cursor-ns-resize',
    posStyle: { left: '50%', top: 0, transform: 'translate(-50%, -50%)' },
    kind: 'h-edge',
  },
  {
    id: 'ne',
    label: 'Resize top-right crop corner. Use arrow keys to adjust.',
    cursor: 'cursor-nesw-resize',
    posStyle: { left: '100%', top: 0, transform: 'translate(-50%, -50%)' },
    kind: 'corner',
  },
  {
    id: 'e',
    label: 'Resize right crop edge. Use left and right arrow keys to adjust.',
    cursor: 'cursor-ew-resize',
    posStyle: { left: '100%', top: '50%', transform: 'translate(-50%, -50%)' },
    kind: 'v-edge',
  },
  {
    id: 'se',
    label: 'Resize bottom-right crop corner. Use arrow keys to adjust.',
    cursor: 'cursor-nwse-resize',
    posStyle: { left: '100%', top: '100%', transform: 'translate(-50%, -50%)' },
    kind: 'corner',
  },
  {
    id: 's',
    label: 'Resize bottom crop edge. Use up and down arrow keys to adjust.',
    cursor: 'cursor-ns-resize',
    posStyle: { left: '50%', top: '100%', transform: 'translate(-50%, -50%)' },
    kind: 'h-edge',
  },
  {
    id: 'sw',
    label: 'Resize bottom-left crop corner. Use arrow keys to adjust.',
    cursor: 'cursor-nesw-resize',
    posStyle: { left: 0, top: '100%', transform: 'translate(-50%, -50%)' },
    kind: 'corner',
  },
  {
    id: 'w',
    label: 'Resize left crop edge. Use left and right arrow keys to adjust.',
    cursor: 'cursor-ew-resize',
    posStyle: { left: 0, top: '50%', transform: 'translate(-50%, -50%)' },
    kind: 'v-edge',
  },
];

const NO_SELECT_STYLE: CSSProperties = {
  WebkitUserSelect: 'none',
  userSelect: 'none',
  touchAction: 'none',
};

export const ImageEditorDialog: FC<ImageEditorDialogProps> = ({
  open,
  onOpenChange,
  getRawSource,
  transforms,
  maxDimension,
  onApply,
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const geomCacheRef = useRef<{
    key: string;
    source: CanvasImageSource;
    width: number;
    height: number;
    baseData: Uint8ClampedArray;
    scratch: ImageData;
    hdrBase: HdrLuminanceBase | null;
  } | null>(null);
  const previewRafRef = useRef<number | null>(null);

  const [draft, setDraft] = useState<ImageTransforms>(transforms);
  const [rawSize, setRawSize] = useState<{ width: number; height: number }>({
    width: 600,
    height: 400,
  });
  const [aspectPreset, setAspectPreset] = useState<AspectRatioPresetId>('free');
  const [ratioSwapped, setRatioSwapped] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isStraightening, setIsStraightening] = useState<boolean>(false);
  const [isComparingOriginal, setIsComparingOriginal] = useState<boolean>(false);
  const [announcement, setAnnouncement] = useState<string>('');

  const announce = useCallback((msg: string) => {
    setAnnouncement(msg);
  }, []);

  // Sync native <dialog> top-layer modal open/close state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setDraft({ ...transforms, crop: { ...transforms.crop } });
      setAspectPreset('free');
      setRatioSwapped(false);
      setIsComparingOriginal(false);
      const raw = getRawSource();
      if (raw && raw.width > 0 && raw.height > 0) {
        setRawSize({ width: raw.width, height: raw.height });
      }
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, transforms, getRawSource]);

  const orientedSize = useMemo(
    () => getOrientedDimensions(rawSize.width, rawSize.height, draft.rotate90),
    [rawSize.width, rawSize.height, draft.rotate90]
  );

  // Resolve active locked pixel aspect ratio (width / height) or null for freeform
  const lockedAspectRatio = useMemo<number | null>(() => {
    if (aspectPreset === 'free') return null;
    if (aspectPreset === 'original') {
      const base = orientedSize.width / Math.max(1, orientedSize.height);
      return ratioSwapped ? 1 / base : base;
    }
    const preset = ASPECT_RATIO_PRESETS.find((p) => p.id === aspectPreset);
    if (!preset?.ratio) return null;
    return ratioSwapped ? 1 / preset.ratio : preset.ratio;
  }, [aspectPreset, orientedSize.width, orientedSize.height, ratioSwapped]);

  const outputDims = useMemo(
    () => getTransformedDimensions(rawSize.width, rawSize.height, draft, maxDimension),
    [rawSize.width, rawSize.height, draft, maxDimension]
  );

  // Render live preview canvas (rAF-coalesced, caching oriented geometry pixels across tone/HDR slider drags)
  useEffect(() => {
    if (!open) {
      geomCacheRef.current = null;
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
      return;
    }

    const paint = () => {
      previewRafRef.current = null;
      const canvas = previewCanvasRef.current;
      const raw = getRawSource();
      if (!canvas || !raw || raw.width <= 0 || raw.height <= 0) return;

      const previewTransforms = isComparingOriginal ? DEFAULT_IMAGE_TRANSFORMS : draft;
      const geomKey = `${raw.width}x${raw.height}|${previewTransforms.rotate90}|${previewTransforms.straightenDeg}|${previewTransforms.flipX ? 1 : 0}|${previewTransforms.flipY ? 1 : 0}`;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      let cache = geomCacheRef.current;
      if (!cache || cache.key !== geomKey || cache.source !== raw.source) {
        const dims = renderOrientedGeometryToCanvas(
          raw.source,
          raw.width,
          raw.height,
          canvas,
          previewTransforms,
          1000
        );
        const captured = ctx.getImageData(0, 0, dims.width, dims.height);
        cache = {
          key: geomKey,
          source: raw.source,
          width: dims.width,
          height: dims.height,
          baseData: new Uint8ClampedArray(captured.data),
          scratch: captured,
          hdrBase: null,
        };
        geomCacheRef.current = cache;
      }

      if (canvas.width !== cache.width) canvas.width = cache.width;
      if (canvas.height !== cache.height) canvas.height = cache.height;

      cache.scratch.data.set(cache.baseData);
      if (hasToneAdjustments(previewTransforms)) {
        if (hasHdrAdjustments(previewTransforms)) {
          if (!cache.hdrBase) {
            cache.hdrBase = computeHdrLuminanceBase(cache.baseData, cache.width, cache.height);
          }
          applyHdrToneMapToRgba(
            cache.scratch.data,
            cache.width,
            cache.height,
            previewTransforms.hdr,
            previewTransforms.shadows,
            previewTransforms.highlights,
            cache.hdrBase
          );
        }
        applyToneAdjustmentsToRgba(
          cache.scratch.data,
          previewTransforms.brightness,
          previewTransforms.contrast,
          previewTransforms.saturation
        );
      }
      if (hasStylizeFilter(previewTransforms)) {
        applyStylizeFilterToRgba(
          cache.scratch.data,
          cache.width,
          cache.height,
          previewTransforms.stylizeMode,
          previewTransforms.stylizeScale,
          previewTransforms.stylizeOutline
        );
      }
      ctx.putImageData(cache.scratch, 0, 0);
    };

    if (previewRafRef.current !== null) {
      window.cancelAnimationFrame(previewRafRef.current);
    }
    previewRafRef.current = window.requestAnimationFrame(paint);

    return () => {
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
        previewRafRef.current = null;
      }
    };
  }, [
    open,
    draft.rotate90,
    draft.straightenDeg,
    draft.flipX,
    draft.flipY,
    draft.brightness,
    draft.contrast,
    draft.saturation,
    draft.hdr,
    draft.shadows,
    draft.highlights,
    draft.stylizeMode,
    draft.stylizeScale,
    draft.stylizeOutline,
    isComparingOriginal,
    getRawSource,
  ]);

  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  const handleApply = useCallback(() => {
    onApply(draft);
    onOpenChange(false);
  }, [draft, onApply, onOpenChange]);

  const handleSelectAspect = useCallback(
    (presetId: AspectRatioPresetId) => {
      setAspectPreset(presetId);
      setRatioSwapped(false);
      if (presetId === 'free') {
        announce('Aspect ratio set to freeform.');
        return;
      }

      let ratio: number | null = null;
      if (presetId === 'original') {
        ratio = orientedSize.width / Math.max(1, orientedSize.height);
      } else {
        ratio = ASPECT_RATIO_PRESETS.find((p) => p.id === presetId)?.ratio ?? null;
      }

      if (ratio && ratio > 0) {
        setDraft((prev) => ({
          ...prev,
          crop: fitCropToAspectRatio(prev.crop, orientedSize.width, orientedSize.height, ratio!),
        }));
        announce(`Aspect ratio locked to ${presetId}.`);
      }
    },
    [orientedSize.width, orientedSize.height, announce]
  );

  const handleSwapRatioOrientation = useCallback(() => {
    if (aspectPreset === 'free' || aspectPreset === '1:1') return;
    const nextSwapped = !ratioSwapped;
    setRatioSwapped(nextSwapped);

    let baseRatio: number | null = null;
    if (aspectPreset === 'original') {
      baseRatio = orientedSize.width / Math.max(1, orientedSize.height);
    } else {
      baseRatio = ASPECT_RATIO_PRESETS.find((p) => p.id === aspectPreset)?.ratio ?? null;
    }

    if (baseRatio && baseRatio > 0) {
      const targetRatio = nextSwapped ? 1 / baseRatio : baseRatio;
      setDraft((prev) => ({
        ...prev,
        crop: fitCropToAspectRatio(prev.crop, orientedSize.width, orientedSize.height, targetRatio),
      }));
      announce(targetRatio >= 1 ? 'Switched crop to landscape.' : 'Switched crop to portrait.');
    }
  }, [aspectPreset, ratioSwapped, orientedSize.width, orientedSize.height, announce]);

  const handleRotate = useCallback(
    (dir: 'cw' | 'ccw') => {
      setDraft((prev) => rotateTransforms90(prev, dir));
      if (aspectPreset !== 'free' && aspectPreset !== '1:1' && aspectPreset !== 'original') {
        setRatioSwapped((s) => !s);
      }
      announce(dir === 'cw' ? 'Rotated 90 degrees clockwise.' : 'Rotated 90 degrees counter-clockwise.');
    },
    [aspectPreset, announce]
  );

  const handleFlip = useCallback(
    (axis: 'x' | 'y') => {
      setDraft((prev) => flipTransforms(prev, axis));
      announce(axis === 'x' ? 'Flipped horizontally.' : 'Flipped vertically.');
    },
    [announce]
  );

  const handleResetCrop = useCallback(() => {
    setAspectPreset('free');
    setRatioSwapped(false);
    setDraft((prev) => ({ ...prev, crop: { ...DEFAULT_CROP_RECT } }));
    announce('Crop reset to full frame.');
  }, [announce]);

  const handleResetTone = useCallback(() => {
    setDraft((prev) => ({
      ...prev,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      hdr: 0,
      shadows: 0,
      highlights: 0,
    }));
    announce('Tone and HDR adjustments reset.');
  }, [announce]);

  const handleResetAll = useCallback(() => {
    setAspectPreset('free');
    setRatioSwapped(false);
    setDraft({ ...DEFAULT_IMAGE_TRANSFORMS, crop: { ...DEFAULT_CROP_RECT } });
    announce('All image edits reset to original.');
  }, [announce]);

  // ---------------------------------------------------------------------------
  // Pointer drag handlers for crop box & 8 resize handles
  // ---------------------------------------------------------------------------
  const startCropDrag = useCallback(
    (handle: CropHandle, e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || isComparingOriginal) return;
      const overlay = overlayRef.current;
      if (!overlay) return;
      const rect = overlay.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);

      dragRef.current = {
        handle,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startCrop: { ...draft.crop },
        stageWidth: rect.width,
        stageHeight: rect.height,
      };
      setIsDragging(true);
    },
    [draft.crop, isComparingOriginal]
  );

  const handleCropPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      const dx = (e.clientX - drag.startClientX) / drag.stageWidth;
      const dy = (e.clientY - drag.startClientY) / drag.stageHeight;

      const nextCrop = resizeCropRect(
        drag.startCrop,
        drag.handle,
        dx,
        dy,
        orientedSize.width,
        orientedSize.height,
        lockedAspectRatio
      );
      setDraft((prev) => ({ ...prev, crop: nextCrop }));
    },
    [orientedSize.width, orientedSize.height, lockedAspectRatio]
  );

  const endCropDrag = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
  }, []);

  // Keyboard arrow-key movement / resizing for accessibility
  const handleHandleKeyDown = useCallback(
    (handle: CropHandle, e: ReactKeyboardEvent<HTMLElement>) => {
      const step = e.shiftKey ? 0.05 : 0.01;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;

      e.preventDefault();
      e.stopPropagation();

      setDraft((prev) => {
        const nextCrop = resizeCropRect(
          prev.crop,
          handle,
          dx,
          dy,
          orientedSize.width,
          orientedSize.height,
          lockedAspectRatio
        );
        const wPx = Math.max(1, Math.round(nextCrop.width * orientedSize.width));
        const hPx = Math.max(1, Math.round(nextCrop.height * orientedSize.height));
        announce(
          handle === 'move'
            ? `Moved crop region (${wPx} by ${hPx} pixels).`
            : `Crop resized to ${wPx} by ${hPx} pixels.`
        );
        return { ...prev, crop: nextCrop };
      });
    },
    [orientedSize.width, orientedSize.height, lockedAspectRatio, announce]
  );

  const cropBoxStyle: CSSProperties = {
    left: `${draft.crop.x * 100}%`,
    top: `${draft.crop.y * 100}%`,
    width: `${draft.crop.width * 100}%`,
    height: `${draft.crop.height * 100}%`,
    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)',
    ...NO_SELECT_STYLE,
  };

  const displayOrientedSize = isComparingOriginal ? rawSize : orientedSize;

  const isUntouched = isDefaultImageTransforms(draft);
  const canSwapRatio = aspectPreset !== 'free' && aspectPreset !== '1:1';
  const showCropOverlay = !isComparingOriginal;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleClose}
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      className="hidden open:flex fixed inset-0 m-auto w-[min(64rem,calc(100vw-1.5rem))] h-[min(46rem,calc(100dvh-1.5rem))] max-w-none max-h-none flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden p-0"
    >
      {/* Screen-reader live region inside dialog (outside inert page) */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* Header */}
      <header className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-paper-border dark:border-carbon-border shrink-0">
        <div className="min-w-0">
          <h1 id={titleId} className="font-serif text-lg font-bold m-0 leading-tight truncate">
            Crop &amp; Edit Image
          </h1>
          <p className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 mb-0">
            Non-destructive edits — re-open anytime to adjust or restore the original.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isUntouched}
            onPointerDown={() => setIsComparingOriginal(true)}
            onPointerUp={() => setIsComparingOriginal(false)}
            onPointerLeave={() => setIsComparingOriginal(false)}
            onPointerCancel={() => setIsComparingOriginal(false)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') setIsComparingOriginal(true);
            }}
            onKeyUp={() => setIsComparingOriginal(false)}
            onBlur={() => setIsComparingOriginal(false)}
            aria-pressed={isComparingOriginal}
            className="min-h-[32px] px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            {isComparingOriginal ? 'Showing Original' : 'Hold Original'}
          </button>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close image editor"
            className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 dark:hover:bg-carbon-border/30 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            <IconClose className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Split Body: Interactive Stage (left) + Controls Sidebar (right) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Interactive Crop Canvas Stage */}
        <div className="relative flex-1 min-h-[240px] bg-neutral-950/92 flex items-center justify-center p-5 sm:p-8 overflow-hidden select-none">
          {/* Aspect-locked stage wrapper matching the preview canvas exact dimensions */}
          <div
            ref={overlayRef}
            className="relative max-w-full max-h-full flex items-center justify-center"
            style={{
              aspectRatio: `${displayOrientedSize.width} / ${displayOrientedSize.height}`,
            }}
          >
            <canvas
              ref={previewCanvasRef}
              aria-label="Source image preview for cropping and tone editing"
              className="block max-w-full max-h-[calc(100dvh-20rem)] lg:max-h-[calc(min(46rem,100dvh-1.5rem)-12rem)] w-auto h-auto rounded-xs shadow-2xl"
            />

            {/* Interactive Crop Frame */}
            {showCropOverlay && (
              <div className="absolute inset-0 overflow-hidden rounded-xs pointer-events-none">
                <div
                  style={cropBoxStyle}
                  className="absolute border border-white/95 pointer-events-auto"
                >
                  {/* Move Region Handle (native button semantics for keyboard + screen reader) */}
                  <button
                    type="button"
                    aria-label="Move crop selection. Use arrow keys to nudge; hold Shift for larger steps."
                    onPointerDown={(e) => startCropDrag('move', e)}
                    onPointerMove={handleCropPointerMove}
                    onPointerUp={endCropDrag}
                    onLostPointerCapture={endCropDrag}
                    onKeyDown={(e) => handleHandleKeyDown('move', e)}
                    style={NO_SELECT_STYLE}
                    className="absolute inset-0 w-full h-full bg-transparent border-0 p-0 cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
                  >
                    {/* Rule-of-thirds / Straighten grid */}
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 transition-opacity ${
                        isDragging || isStraightening ? 'opacity-85' : 'opacity-45'
                      }`}
                    >
                      <span className="border-r border-b border-white/60" />
                      <span className="border-r border-b border-white/60" />
                      <span className="border-b border-white/60" />
                      <span className="border-r border-b border-white/60" />
                      <span className="border-r border-b border-white/60" />
                      <span className="border-b border-white/60" />
                      <span className="border-r border-white/60" />
                      <span className="border-r border-white/60" />
                      <span />
                    </span>

                    {/* Extra center horizon crosshairs when straightening */}
                    {isStraightening && (
                      <span aria-hidden="true" className="pointer-events-none absolute inset-0">
                        <span className="absolute left-0 right-0 top-1/2 h-px bg-amber-300/80" />
                        <span className="absolute top-0 bottom-0 left-1/2 w-px bg-amber-300/80" />
                      </span>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* 8 Resize Handles rendered outside overflow-hidden so corner grips never clip */}
            {showCropOverlay && (
              <div
                className="absolute pointer-events-none"
                style={{
                  left: `${draft.crop.x * 100}%`,
                  top: `${draft.crop.y * 100}%`,
                  width: `${draft.crop.width * 100}%`,
                  height: `${draft.crop.height * 100}%`,
                }}
              >
                {HANDLE_META.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    aria-label={h.label}
                    onPointerDown={(e) => startCropDrag(h.id, e)}
                    onPointerMove={handleCropPointerMove}
                    onPointerUp={endCropDrag}
                    onLostPointerCapture={endCropDrag}
                    onKeyDown={(e) => handleHandleKeyDown(h.id, e)}
                    style={{ ...h.posStyle, ...NO_SELECT_STYLE }}
                    className={`pointer-events-auto absolute min-w-[28px] min-h-[28px] pointer-coarse:min-w-[36px] pointer-coarse:min-h-[36px] flex items-center justify-center bg-transparent border-0 p-0 ${h.cursor} group focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-400 rounded-full`}
                  >
                    {h.kind === 'corner' ? (
                      <span
                        aria-hidden="true"
                        className="w-3.5 h-3.5 rounded-full bg-white border-2 border-neutral-900 shadow-md group-hover:scale-115 transition-transform"
                      />
                    ) : h.kind === 'h-edge' ? (
                      <span
                        aria-hidden="true"
                        className="w-6 h-1.5 rounded-full bg-white border border-neutral-900/70 shadow-sm group-hover:scale-110 transition-transform"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-6 rounded-full bg-white border border-neutral-900/70 shadow-sm group-hover:scale-110 transition-transform"
                      />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Live output size readout */}
          <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2 text-[11px] font-mono text-white/85">
            <span className="px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-xs">
              {outputDims.nativeWidth} × {outputDims.nativeHeight} px
              {(outputDims.workingWidth !== outputDims.nativeWidth ||
                outputDims.workingHeight !== outputDims.nativeHeight) && (
                <span className="text-white/60">
                  {' '}
                  (working {outputDims.workingWidth}×{outputDims.workingHeight})
                </span>
              )}
            </span>
            {isComparingOriginal && (
              <span className="px-2 py-0.5 rounded-md bg-amber-500/90 text-neutral-950 font-semibold">
                Original Source
              </span>
            )}
          </div>
        </div>

        {/* Right / Bottom Controls Panel */}
        <aside
          aria-label="Image transform controls"
          className="w-full lg:w-[290px] xl:w-[310px] shrink-0 border-t lg:border-t-0 lg:border-l border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg overflow-y-auto p-4 space-y-5 max-h-[38dvh] lg:max-h-none"
        >
          {/* 1. Crop Aspect Ratio */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
                Crop Aspect Ratio
              </h2>
              {!isDefaultCrop(draft.crop) && (
                <button
                  type="button"
                  onClick={handleResetCrop}
                  className="text-[11px] font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
                >
                  Reset crop
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Aspect ratio presets">
              {ASPECT_RATIO_PRESETS.map((preset) => {
                const active = aspectPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectAspect(preset.id)}
                    className={`min-h-[30px] px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
                      active
                        ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg border-paper-text dark:border-carbon-text'
                        : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {canSwapRatio && (
              <button
                type="button"
                onClick={handleSwapRatioOrientation}
                className="w-full min-h-[32px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer"
              >
                <IconSwap className="w-3.5 h-3.5 rotate-90" />
                <span>
                  Swap Orientation ({lockedAspectRatio && lockedAspectRatio >= 1 ? 'Landscape' : 'Portrait'})
                </span>
              </button>
            )}
          </section>

          {/* 2. Rotate, Flip & Straighten */}
          <section className="pt-4 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
                Rotate &amp; Flip
              </h2>
              {(draft.rotate90 !== 0 || draft.flipX || draft.flipY || draft.straightenDeg !== 0) && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      rotate90: 0,
                      straightenDeg: 0,
                      flipX: false,
                      flipY: false,
                    }))
                  }
                  className="text-[11px] font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Rotate and flip controls">
              <button
                type="button"
                onClick={() => handleRotate('ccw')}
                aria-label="Rotate 90 degrees counter-clockwise"
                title="Rotate 90° left"
                className="min-h-[36px] flex flex-col items-center justify-center gap-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer"
              >
                <IconRotateCcw className="w-4 h-4" />
                <span>−90°</span>
              </button>
              <button
                type="button"
                onClick={() => handleRotate('cw')}
                aria-label="Rotate 90 degrees clockwise"
                title="Rotate 90° right"
                className="min-h-[36px] flex flex-col items-center justify-center gap-0.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-semibold hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer"
              >
                <IconRotateCw className="w-4 h-4" />
                <span>+90°</span>
              </button>
              <button
                type="button"
                onClick={() => handleFlip('x')}
                aria-label="Flip image horizontally"
                aria-pressed={draft.flipX}
                title="Flip horizontal"
                className={`min-h-[36px] flex flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] font-semibold cursor-pointer transition-colors ${
                  draft.flipX
                    ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg border-paper-text dark:border-carbon-text'
                    : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
                }`}
              >
                <IconFlipHorizontal className="w-4 h-4" />
                <span>Flip H</span>
              </button>
              <button
                type="button"
                onClick={() => handleFlip('y')}
                aria-label="Flip image vertically"
                aria-pressed={draft.flipY}
                title="Flip vertical"
                className={`min-h-[36px] flex flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] font-semibold cursor-pointer transition-colors ${
                  draft.flipY
                    ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg border-paper-text dark:border-carbon-text'
                    : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
                }`}
              >
                <IconFlipVertical className="w-4 h-4" />
                <span>Flip V</span>
              </button>
            </div>

            <div
              onPointerDown={() => setIsStraightening(true)}
              onPointerUp={() => setIsStraightening(false)}
              onPointerLeave={() => setIsStraightening(false)}
              onPointerCancel={() => setIsStraightening(false)}
            >
              <SliderField
                label="Straighten"
                value={draft.straightenDeg}
                min={-MAX_STRAIGHTEN_DEG}
                max={MAX_STRAIGHTEN_DEG}
                step={0.5}
                valueDisplay={`${draft.straightenDeg > 0 ? '+' : ''}${draft.straightenDeg.toFixed(1)}°`}
                hint="Auto-zooms to keep corners filled."
                onChange={(val) => setDraft((prev) => ({ ...prev, straightenDeg: val }))}
              />
            </div>
          </section>

          {/* 3. Basic Tone Adjustments */}
          <section className="pt-4 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
                Tone Adjustments
              </h2>
              {hasToneAdjustments(draft) && (
                <button
                  type="button"
                  onClick={handleResetTone}
                  className="text-[11px] font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
                >
                  Reset tone
                </button>
              )}
            </div>

            <SliderField
              label="HDR"
              value={draft.hdr}
              min={0}
              max={100}
              step={1}
              valueDisplay={`${draft.hdr}%`}
              hint="Halo-free local detail & dynamic-range balance."
              onChange={(val) => setDraft((prev) => ({ ...prev, hdr: val }))}
            />

            <SliderField
              label="Shadows"
              value={draft.shadows}
              min={-100}
              max={100}
              step={1}
              valueDisplay={`${draft.shadows > 0 ? '+' : ''}${draft.shadows}`}
              onChange={(val) => setDraft((prev) => ({ ...prev, shadows: val }))}
            />

            <SliderField
              label="Highlights"
              value={draft.highlights}
              min={-100}
              max={100}
              step={1}
              valueDisplay={`${draft.highlights > 0 ? '+' : ''}${draft.highlights}`}
              onChange={(val) => setDraft((prev) => ({ ...prev, highlights: val }))}
            />

            <SliderField
              label="Brightness"
              value={draft.brightness}
              min={-100}
              max={100}
              step={1}
              valueDisplay={`${draft.brightness > 0 ? '+' : ''}${draft.brightness}`}
              onChange={(val) => setDraft((prev) => ({ ...prev, brightness: val }))}
            />

            <SliderField
              label="Contrast"
              value={draft.contrast}
              min={-100}
              max={100}
              step={1}
              valueDisplay={`${draft.contrast > 0 ? '+' : ''}${draft.contrast}`}
              onChange={(val) => setDraft((prev) => ({ ...prev, contrast: val }))}
            />

            <SliderField
              label="Saturation"
              value={draft.saturation}
              min={-100}
              max={100}
              step={1}
              valueDisplay={`${draft.saturation > 0 ? '+' : ''}${draft.saturation}`}
              onChange={(val) => setDraft((prev) => ({ ...prev, saturation: val }))}
            />
          </section>

          {/* 4. Stylize & Shapes Pre-Filter */}
          <section className="pt-4 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted m-0">
                Stylize &amp; Shapes
              </h2>
              {hasStylizeFilter(draft) && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      stylizeMode: 'none',
                      stylizeScale: DEFAULT_IMAGE_TRANSFORMS.stylizeScale,
                      stylizeOutline: 0,
                    }))
                  }
                  className="text-[11px] font-semibold text-paper-accent dark:text-carbon-accent hover:underline cursor-pointer"
                >
                  Reset shapes
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Shape stylize filter">
              {IMAGE_STYLIZE_OPTIONS.map((opt) => {
                const active = draft.stylizeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setDraft((prev) => ({ ...prev, stylizeMode: opt.id as ImageStylizeMode }))
                    }
                    className={`min-h-[30px] px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent ${
                      active
                        ? 'bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg border-paper-text dark:border-carbon-text'
                        : 'border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 leading-snug">
              {IMAGE_STYLIZE_OPTIONS.find((opt) => opt.id === draft.stylizeMode)?.description}
            </p>

            {draft.stylizeMode !== 'none' && (
              <>
                <SliderField
                  label={
                    draft.stylizeMode === 'posterize'
                      ? 'Tone Simplification'
                      : draft.stylizeMode === 'kuwahara'
                        ? 'Brush Radius'
                        : 'Cell Size'
                  }
                  value={draft.stylizeScale}
                  min={1}
                  max={100}
                  step={1}
                  valueDisplay={
                    draft.stylizeMode === 'posterize'
                      ? `${Math.max(2, Math.min(12, Math.round(12 - (draft.stylizeScale / 100) * 10)))} levels`
                      : draft.stylizeMode === 'kuwahara'
                        ? `${Math.max(2, Math.min(10, Math.round(2 + (draft.stylizeScale / 100) * 8)))} px`
                        : `${draft.stylizeScale}%`
                  }
                  onChange={(val) => setDraft((prev) => ({ ...prev, stylizeScale: val }))}
                />

                {(draft.stylizeMode === 'hex-cells' || draft.stylizeMode === 'voronoi-facets') && (
                  <SliderField
                    label="Cell Outlines"
                    value={draft.stylizeOutline}
                    min={0}
                    max={100}
                    step={2}
                    valueDisplay={draft.stylizeOutline === 0 ? 'Off' : `${draft.stylizeOutline}%`}
                    hint="Adds subtle stained-glass / geometric seams along cell boundaries."
                    onChange={(val) => setDraft((prev) => ({ ...prev, stylizeOutline: val }))}
                  />
                )}
              </>
            )}
          </section>
        </aside>
      </div>

      {/* Footer Actions */}
      <footer className="flex items-center justify-between gap-3 px-5 py-3 border-t border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shrink-0">
        <button
          type="button"
          disabled={isUntouched}
          onClick={handleResetAll}
          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <IconReset className="w-3.5 h-3.5" />
          <span>Reset All</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[36px] px-4 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="min-h-[36px] px-4 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            Apply Changes
          </button>
        </div>
      </footer>
    </dialog>
  );
};
