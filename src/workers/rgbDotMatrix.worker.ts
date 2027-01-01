/**
 * Stateful Web Worker for multi-channel halftone geometry generation & off-thread
 * 16-band Spectral Kubelka-Munk compositing.
 *
 * - Caches source pixels and Float64Array summed-area tables (`IntegralRgb`, ~400 MB at 4068px)
 *   by `imageVersion` so slider drags never re-read pixels or rebuild integral images.
 * - Rasterizes channel dot masks via `OffscreenCanvas` and executes `compositeSpectralLayersToRgba`
 *   off the main thread when `blendMode === 'spectral-km'`.
 */
import {
  DEFAULT_INK_COLORS,
  buildIntegralRgb,
  drawChannelDots,
  generateDotMatrix,
  type ChannelKey,
  type DotGeometryParams,
  type DotMatrixResult,
  type IntegralRgb,
} from '../lib/rgbDotMatrix';
import {
  compositeSpectralLayersToRgba,
  type InkOpticsMode,
  type SpectralInkSpec,
} from '../lib/inkBlending';

export type RgbDotMatrixWorkerRequest =
  | {
      type: 'generate';
      requestId: number;
      /** Optional imageVersion for live preview caching; omit for standalone one-off export jobs. */
      imageVersion?: number;
      pixels?: Uint8ClampedArray;
      width: number;
      height: number;
      params: DotGeometryParams;
    }
  | {
      type: 'composite-spectral';
      requestId: number;
      /** Geometry revision ID so the worker reuses cached rasterized alphaMasks across color/thickness drags. */
      geometryId?: number;
      /** Only required on the first spectral composite for a given `geometryId`. */
      result?: DotMatrixResult;
      substrateHex: string;
      inkColors: Record<ChannelKey, string>;
      inkThickness: number;
      alphaEnabled: boolean;
      opacityPercent: number;
    }
  | {
      type: 'trim-cache';
    };

export type RgbDotMatrixWorkerResponse =
  | {
      type: 'generated';
      requestId: number;
      result: DotMatrixResult;
    }
  | {
      type: 'spectral-composited';
      requestId: number;
      width: number;
      height: number;
      rgba: Uint8ClampedArray;
    }
  | {
      type: 'spectral-unsupported';
      requestId: number;
    };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<RgbDotMatrixWorkerRequest>) => void) | null;
  postMessage: (message: RgbDotMatrixWorkerResponse, transfer?: Transferable[]) => void;
};

let cachedImageVersion = -1;
let cachedWidth = 0;
let cachedHeight = 0;
let cachedPixels: Uint8ClampedArray | null = null;
let cachedIntegral: IntegralRgb | null = null;
let reusableOffscreen: OffscreenCanvas | null = null;

// Cached rasterized dot alpha masks keyed by geometryId (eliminates OffscreenCanvas re-rasterization on ink color/thickness drags)
let cachedSpectralGeomId = -1;
let cachedSpectralWidth = 0;
let cachedSpectralHeight = 0;
let cachedSpectralColorModel: DotMatrixResult['colorModel'] = 'cmyk';
let cachedSpectralChannels: ChannelKey[] = [];
let cachedSpectralMasks: Uint8Array[] = [];

workerScope.onmessage = (event: MessageEvent<RgbDotMatrixWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'trim-cache') {
    cachedImageVersion = -1;
    cachedWidth = 0;
    cachedHeight = 0;
    cachedPixels = null;
    cachedIntegral = null;
    reusableOffscreen = null;
    cachedSpectralGeomId = -1;
    cachedSpectralWidth = 0;
    cachedSpectralHeight = 0;
    cachedSpectralChannels = [];
    cachedSpectralMasks = [];
    return;
  }

  if (msg.type === 'composite-spectral') {
    if (typeof OffscreenCanvas === 'undefined') {
      workerScope.postMessage({ type: 'spectral-unsupported', requestId: msg.requestId });
      return;
    }
    const { geometryId, result, substrateHex, inkColors, inkThickness, alphaEnabled, opacityPercent } = msg;

    const canReuseMasks =
      typeof geometryId === 'number' &&
      geometryId === cachedSpectralGeomId &&
      cachedSpectralMasks.length > 0 &&
      cachedSpectralWidth > 0 &&
      cachedSpectralHeight > 0;

    let w = cachedSpectralWidth;
    let h = cachedSpectralHeight;
    let colorModel = cachedSpectralColorModel;
    let activeChannels = cachedSpectralChannels;
    let alphaMasks = cachedSpectralMasks;

    if (!canReuseMasks) {
      if (!result) {
        workerScope.postMessage({ type: 'spectral-unsupported', requestId: msg.requestId });
        return;
      }
      w = result.width;
      h = result.height;
      colorModel = result.colorModel;
      if (w <= 0 || h <= 0) {
        workerScope.postMessage({
          type: 'spectral-composited',
          requestId: msg.requestId,
          width: 0,
          height: 0,
          rgba: new Uint8ClampedArray(0),
        });
        return;
      }

      if (!reusableOffscreen || reusableOffscreen.width !== w || reusableOffscreen.height !== h) {
        reusableOffscreen = new OffscreenCanvas(w, h);
      }
      const lctx = reusableOffscreen.getContext('2d', { willReadFrequently: true });
      if (!lctx) {
        workerScope.postMessage({ type: 'spectral-unsupported', requestId: msg.requestId });
        return;
      }

      alphaMasks = [];
      activeChannels = [];
      for (const ch of result.channelOrder) {
        const geom = result.channels[ch];
        if (!geom) continue;
        lctx.clearRect(0, 0, w, h);
        drawChannelDots(lctx, geom, '#000000', result.dotShape);
        const data = lctx.getImageData(0, 0, w, h).data;
        const mask = new Uint8Array(w * h);
        for (let p = 0, i = 3; p < mask.length; p++, i += 4) {
          mask[p] = data[i];
        }
        alphaMasks.push(mask);
        activeChannels.push(ch);
      }

      if (typeof geometryId === 'number') {
        cachedSpectralGeomId = geometryId;
        cachedSpectralWidth = w;
        cachedSpectralHeight = h;
        cachedSpectralColorModel = colorModel;
        cachedSpectralChannels = activeChannels;
        cachedSpectralMasks = alphaMasks;
      }
    }

    const optics: InkOpticsMode =
      colorModel === 'cmyk' || colorModel === 'spot' ? 'transparent' : 'opaque-km';
    const thickness = alphaEnabled ? inkThickness * (opacityPercent / 100) : inkThickness;
    const inkSpecs: SpectralInkSpec[] = activeChannels.map((ch) => ({
      hex: inkColors[ch] ?? DEFAULT_INK_COLORS[ch],
      opacity: ch === 'w' ? Math.max(1.5, thickness * 1.6) : thickness,
      optics: ch === 'w' ? 'opaque-km' : optics,
    }));

    const rgba = compositeSpectralLayersToRgba(substrateHex, inkSpecs, alphaMasks, w * h);
    workerScope.postMessage(
      {
        type: 'spectral-composited',
        requestId: msg.requestId,
        width: w,
        height: h,
        rgba,
      },
      [rgba.buffer]
    );
    return;
  }

  if (msg.type !== 'generate') return;

  const isPreviewCacheable = typeof msg.imageVersion === 'number';
  let activePixels: Uint8ClampedArray | null = msg.pixels ?? null;
  let activeIntegral: IntegralRgb | null = null;

  if (isPreviewCacheable) {
    if (msg.pixels) {
      cachedPixels = msg.pixels;
      cachedWidth = msg.width;
      cachedHeight = msg.height;
      cachedImageVersion = msg.imageVersion!;
      cachedIntegral = null;
    } else if (
      cachedPixels &&
      cachedImageVersion === msg.imageVersion &&
      cachedWidth === msg.width &&
      cachedHeight === msg.height
    ) {
      activePixels = cachedPixels;
    }

    if (!activePixels) return;

    const needsIntegral =
      msg.params.samplingMode === 'cell-average' || msg.params.placementMode === 'subsample';
    if (needsIntegral) {
      if (
        !cachedIntegral ||
        cachedIntegral.width !== msg.width ||
        cachedIntegral.height !== msg.height
      ) {
        cachedIntegral = buildIntegralRgb(activePixels, msg.width, msg.height);
      }
      activeIntegral = cachedIntegral;
    }
  }

  if (!activePixels) return;

  const result = generateDotMatrix(
    activePixels,
    msg.width,
    msg.height,
    msg.params,
    activeIntegral
  );

  const transfer: Transferable[] = [];
  for (const ch of result.channelOrder) {
    const geom = result.channels[ch];
    if (!geom) continue;
    transfer.push(geom.x.buffer, geom.y.buffer, geom.radius.buffer);
  }

  workerScope.postMessage(
    {
      type: 'generated',
      requestId: msg.requestId,
      result,
    },
    transfer
  );
};
