import {
  quantizeImage,
  buildLabBuffer,
  type QuantizeRequestPayload,
  type QuantizeResultPayload,
  type ColorSwatch,
} from '../lib/quantization';
import {
  applyLabPreFilter,
  labBufferToRgba,
  type PreFilterMode,
} from '../lib/prefilter';
import {
  smoothLabelMap,
  type SmoothLabelMapResult,
} from '../lib/labelSmoothing';

export type QuantizeWorkerRequest =
  | ({
      type: 'quantize';
      requestId: number;
      imageVersion: number;
      preFilterMode: PreFilterMode;
      preFilterRadius: number;
      /** Provided only when `imageVersion` changes; cached in worker across parameter tweaks. */
      pixels?: Uint8ClampedArray;
    } & Omit<QuantizeRequestPayload, 'labBuffer' | 'pixels'>)
  | {
      type: 'smooth';
      requestId: number;
      rawIndices: Uint8Array;
      rawSwatches: ColorSwatch[];
      width: number;
      height: number;
      shapeSmoothing: number;
      minIslandArea: number;
      protectDarkestInk: boolean;
    }
  | {
      type: 'trim-cache';
    };

export type QuantizeWorkerResponse =
  | ({
      type: 'quantized';
      requestId: number;
    } & QuantizeResultPayload)
  | ({
      type: 'smoothed';
      requestId: number;
    } & SmoothLabelMapResult);

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<QuantizeWorkerRequest>) => void) | null;
  postMessage: (message: QuantizeWorkerResponse, transfer?: Transferable[]) => void;
};

// Stage A caches: raw RGBA pixels + base raw Lab buffer per imageVersion + filtered Lab/RGBA per (imageVersion, mode, radius)
let cachedPixelsImageVersion = -1;
let cachedRawPixels: Uint8ClampedArray | null = null;
let cachedRawWidth = 0;
let cachedRawHeight = 0;

let cachedBaseImageVersion = -1;
let cachedBaseLab: Float32Array | null = null;

let cachedFilterKey = '';
let cachedFilteredLab: Float32Array | null = null;
let cachedFilteredPixels: Uint8ClampedArray | null = null;

const collectUniqueTransfers = (arrays: Uint8Array[]): Transferable[] => {
  const seen = new Set<ArrayBufferLike>();
  const out: Transferable[] = [];
  for (const arr of arrays) {
    if (!seen.has(arr.buffer)) {
      seen.add(arr.buffer);
      out.push(arr.buffer);
    }
  }
  return out;
};

workerScope.onmessage = (event: MessageEvent<QuantizeWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'trim-cache') {
    cachedPixelsImageVersion = -1;
    cachedRawPixels = null;
    cachedRawWidth = 0;
    cachedRawHeight = 0;
    cachedBaseImageVersion = -1;
    cachedBaseLab = null;
    cachedFilterKey = '';
    cachedFilteredLab = null;
    cachedFilteredPixels = null;
    return;
  }

  if (msg.type === 'quantize') {
    const numPixels = msg.width * msg.height;
    if (msg.pixels) {
      cachedRawPixels = msg.pixels;
      cachedRawWidth = msg.width;
      cachedRawHeight = msg.height;
      cachedPixelsImageVersion = msg.imageVersion;
    }
    const rawPixels =
      cachedPixelsImageVersion === msg.imageVersion &&
      cachedRawWidth === msg.width &&
      cachedRawHeight === msg.height
        ? cachedRawPixels
        : null;
    if (!rawPixels) return;

    const usePreFilter = msg.preFilterMode !== 'off' && msg.preFilterRadius > 0;
    const needsBaseLab = msg.colorSpace === 'lab' || usePreFilter;

    if (needsBaseLab) {
      if (
        cachedBaseImageVersion !== msg.imageVersion ||
        !cachedBaseLab ||
        cachedBaseLab.length !== numPixels * 3
      ) {
        cachedBaseLab = buildLabBuffer(rawPixels, numPixels);
        cachedBaseImageVersion = msg.imageVersion;
        cachedFilterKey = '';
        cachedFilteredLab = null;
        cachedFilteredPixels = null;
      }
    } else if (cachedBaseImageVersion !== msg.imageVersion) {
      cachedBaseLab = null;
      cachedBaseImageVersion = -1;
      cachedFilterKey = '';
      cachedFilteredLab = null;
      cachedFilteredPixels = null;
    }

    let activeLab: Float32Array | undefined = cachedBaseLab ?? undefined;
    let sourcePixels: Uint8ClampedArray = rawPixels;

    if (usePreFilter && cachedBaseLab) {
      const key = `${msg.imageVersion}:${msg.preFilterMode}:${msg.preFilterRadius}`;
      if (cachedFilterKey !== key || !cachedFilteredLab || !cachedFilteredPixels) {
        cachedFilteredLab = applyLabPreFilter(
          cachedBaseLab,
          msg.width,
          msg.height,
          msg.preFilterMode,
          msg.preFilterRadius
        );
        cachedFilteredPixels = labBufferToRgba(cachedFilteredLab, numPixels);
        cachedFilterKey = key;
      }
      activeLab = cachedFilteredLab;
      sourcePixels = cachedFilteredPixels;
    }

    const result = quantizeImage({
      ...msg,
      pixels: sourcePixels,
      labBuffer: msg.colorSpace === 'lab' ? activeLab : undefined,
    });

    const transfer = collectUniqueTransfers([
      result.rawIndices,
      result.indices,
      result.previewIndices,
      result.changedMask,
    ]);

    workerScope.postMessage(
      {
        type: 'quantized',
        requestId: msg.requestId,
        ...result,
      },
      transfer
    );
    return;
  }

  if (msg.type === 'smooth') {
    const smoothed = smoothLabelMap(
      msg.rawIndices,
      msg.rawSwatches,
      msg.width,
      msg.height,
      {
        shapeSmoothing: msg.shapeSmoothing,
        minIslandArea: msg.minIslandArea,
        protectDarkestInk: msg.protectDarkestInk,
        enablePreview2x: true,
      }
    );

    // Ensure transferred arrays are distinct from rawIndices if no-op returned rawIndices directly
    const indices =
      smoothed.indices === msg.rawIndices ? new Uint8Array(smoothed.indices) : smoothed.indices;
    const previewIndices =
      smoothed.previewIndices === msg.rawIndices
        ? indices
        : smoothed.previewIndices;

    const transfer = collectUniqueTransfers([
      indices,
      previewIndices,
      smoothed.changedMask,
    ]);

    workerScope.postMessage(
      {
        type: 'smoothed',
        requestId: msg.requestId,
        ...smoothed,
        indices,
        previewIndices,
      },
      transfer
    );
  }
};
