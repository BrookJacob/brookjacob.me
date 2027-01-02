import {
  generateWatercolor,
  type WatercolorEngineCache,
} from '../lib/watercolorEngine';
import {
  replayWatercolorTouchUpOps,
  type WatercolorTouchUpHistoryEntry,
  type WatercolorTouchUpOp,
  type WatercolorWorkingSurface,
} from '../lib/watercolorTouchUp';
import type {
  WatercolorParams,
  WatercolorProgressFrame,
  WatercolorResult,
} from '../lib/watercolorTypesAndComposite';

export type WatercolorWorkerRequest =
  | {
      type: 'generate';
      requestId: number;
      imageVersion: number;
      width: number;
      height: number;
      pixels?: Uint8ClampedArray;
      params: WatercolorParams;
      proxy?: boolean;
      proxyMaxDim?: number;
    }
  | {
      type: 'replay-touchup';
      requestId: number;
      baseResult: WatercolorResult;
      ops: WatercolorTouchUpOp[];
      params: WatercolorParams;
    }
  | {
      type: 'trim-cache';
    };

export type WatercolorWorkerResponse =
  | {
      kind: 'progress';
      requestId: number;
      progress: WatercolorProgressFrame;
    }
  | {
      kind: 'result';
      requestId: number;
      result: WatercolorResult;
    }
  | {
      kind: 'proxy-done';
      requestId: number;
    }
  | {
      kind: 'replay-result';
      requestId: number;
      surface: WatercolorWorkingSurface;
      history: WatercolorTouchUpHistoryEntry[];
    }
  | {
      kind: 'error';
      requestId: number;
      error: string;
    };

let cachedImageVersion = -1;
let cachedWidth = 0;
let cachedHeight = 0;
let cachedPixels: Uint8ClampedArray | null = null;

let cachedProxyKey = '';
let cachedProxyWidth = 0;
let cachedProxyHeight = 0;
let cachedProxyPixels: Uint8ClampedArray | null = null;

let fullCache: WatercolorEngineCache = {};
let proxyCache: WatercolorEngineCache = {};

function downsampleBox(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxDim: number
): { width: number; height: number; pixels: Uint8ClampedArray } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxDim) return { width: srcW, height: srcH, pixels: src };
  const scale = maxDim / longest;
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor((dy * srcH) / dstH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * srcH) / dstH));
    const dRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor((dx * srcW) / dstW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * srcW) / dstW));
      let r = 0, g = 0, b = 0, a = 0, cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const sRow = sy * srcW * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          const si = sRow + sx * 4;
          r += src[si]; g += src[si + 1]; b += src[si + 2]; a += src[si + 3];
          cnt++;
        }
      }
      const di = (dRow + dx) * 4;
      const inv = 1 / Math.max(1, cnt);
      out[di] = (r * inv + 0.5) | 0;
      out[di + 1] = (g * inv + 0.5) | 0;
      out[di + 2] = (b * inv + 0.5) | 0;
      out[di + 3] = (a * inv + 0.5) | 0;
    }
  }
  return { width: dstW, height: dstH, pixels: out };
}

self.onmessage = (event: MessageEvent<WatercolorWorkerRequest>) => {
  const msg = event.data;
  const workerSelf = self as unknown as Worker;

  if (msg.type === 'trim-cache') {
    cachedImageVersion = -1;
    cachedWidth = 0;
    cachedHeight = 0;
    cachedPixels = null;
    cachedProxyKey = '';
    cachedProxyWidth = 0;
    cachedProxyHeight = 0;
    cachedProxyPixels = null;
    fullCache = {};
    proxyCache = {};
    return;
  }

  if (msg.type === 'replay-touchup') {
    try {
      const replayed = replayWatercolorTouchUpOps(msg.baseResult, msg.ops, msg.params);
      const transfers: Transferable[] = [
        replayed.surface.pigmentRgb.buffer,
        replayed.surface.washDensity.buffer,
        replayed.surface.maskingMap.buffer,
        replayed.surface.stainMap.buffer,
        replayed.surface.granulationMap.buffer,
        replayed.surface.waterMap.buffer,
        replayed.surface.backrunMap.buffer,
        replayed.surface.glazeCountMap.buffer,
        replayed.surface.compositeRgba.buffer,
        replayed.surface.wetPreviewRgba.buffer,
      ];
      workerSelf.postMessage(
        {
          kind: 'replay-result',
          requestId: msg.requestId,
          surface: replayed.surface,
          history: replayed.history,
        } satisfies WatercolorWorkerResponse,
        transfers
      );
    } catch (err) {
      workerSelf.postMessage({
        kind: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'Watercolor touch-up replay error.',
      } satisfies WatercolorWorkerResponse);
    }
    return;
  }

  const { requestId, imageVersion, width, height, pixels, params, proxy } = msg;
  try {
    if (pixels) {
      cachedPixels = pixels;
      cachedWidth = width;
      cachedHeight = height;
      cachedImageVersion = imageVersion;
      cachedProxyKey = '';
      cachedProxyPixels = null;
      fullCache = {};
      proxyCache = {};
    } else if (
      !cachedPixels ||
      cachedImageVersion !== imageVersion ||
      cachedWidth !== width ||
      cachedHeight !== height
    ) {
      workerSelf.postMessage({
        kind: 'error',
        requestId,
        error: 'Watercolor worker source cache miss.',
      } satisfies WatercolorWorkerResponse);
      return;
    }

    if (proxy) {
      const proxyMaxDim = Math.max(256, Math.round(msg.proxyMaxDim ?? 900));
      const pKey = `${imageVersion}|${width}x${height}|${proxyMaxDim}`;
      if (cachedProxyKey !== pKey || !cachedProxyPixels) {
        const down = downsampleBox(cachedPixels, width, height, proxyMaxDim);
        cachedProxyWidth = down.width;
        cachedProxyHeight = down.height;
        cachedProxyPixels = down.pixels;
        cachedProxyKey = pKey;
        proxyCache = {};
      }
      const proxyRes = generateWatercolor(
        cachedProxyPixels,
        cachedProxyWidth,
        cachedProxyHeight,
        params,
        {
          cache: proxyCache,
          imageKey: `proxy:${pKey}`,
          previewOnly: true,
        }
      );
      const frame: WatercolorProgressFrame = {
        width: proxyRes.width,
        height: proxyRes.height,
        rgba: proxyRes.compositeRgba,
        stage: 'Interactive wash preview · refining full res…',
        percent: 55,
      };
      workerSelf.postMessage(
        { kind: 'progress', requestId, progress: frame } satisfies WatercolorWorkerResponse,
        [frame.rgba.buffer]
      );
      workerSelf.postMessage({ kind: 'proxy-done', requestId } satisfies WatercolorWorkerResponse);
      return;
    }

    const result = generateWatercolor(cachedPixels, width, height, params, {
      cache: fullCache,
      imageKey: `full:${imageVersion}:${width}x${height}`,
      onProgress: (frame) => {
        workerSelf.postMessage(
          { kind: 'progress', requestId, progress: frame } satisfies WatercolorWorkerResponse,
          [frame.rgba.buffer]
        );
      },
    });

    // Clone cached paperHeight before transferring so fullCache.paperHeight is never detached
    const paperHeightCopy = new Float32Array(result.paperHeight);
    const resultToSend: WatercolorResult = {
      ...result,
      paperHeight: paperHeightCopy,
    };

    const transfers: Transferable[] = [
      resultToSend.compositeRgba.buffer,
      resultToSend.wetPreviewRgba.buffer,
      resultToSend.threeValueRgba.buffer,
      resultToSend.underpaintingRgba.buffer,
      resultToSend.washShapesRgba.buffer,
      resultToSend.pigmentRgb.buffer,
      resultToSend.washDensity.buffer,
      resultToSend.paperHeight.buffer,
      resultToSend.maskingMap.buffer,
      resultToSend.stainMap.buffer,
      resultToSend.granulationMap.buffer,
      resultToSend.waterMap.buffer,
      resultToSend.backrunMap.buffer,
      resultToSend.glazeCountMap.buffer,
      resultToSend.pigmentMap.buffer,
    ];
    workerSelf.postMessage(
      { kind: 'result', requestId, result: resultToSend } satisfies WatercolorWorkerResponse,
      transfers
    );
  } catch (err) {
    workerSelf.postMessage({
      kind: 'error',
      requestId,
      error: err instanceof Error ? err.message : 'Watercolor synthesis error.',
    } satisfies WatercolorWorkerResponse);
  }
};
