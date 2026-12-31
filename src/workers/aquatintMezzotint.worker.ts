import {
  generateAquatintMezzotint,
  renderIntaglioPreviewRgba,
  type AquatintEngineCache,
  type AquatintMezzotintParams,
  type AquatintMezzotintResult,
} from '../lib/aquatintMezzotint';

export interface AquatintWorkerRequest {
  requestId: number;
  imageVersion: number;
  width: number;
  height: number;
  /** Provided only when `imageVersion` changes (or after worker respawn). */
  pixels?: Uint8ClampedArray;
  params: AquatintMezzotintParams;
  proxy?: boolean;
  proxyMaxDim?: number;
}

export interface AquatintProgressFrame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  stage: string;
  percent: number;
}

export type AquatintWorkerResponse =
  | {
      kind: 'progress';
      requestId: number;
      progress: AquatintProgressFrame;
    }
  | {
      kind: 'proxy-done';
      requestId: number;
    }
  | {
      kind: 'result';
      requestId: number;
      result: AquatintMezzotintResult;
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

let fullCache: AquatintEngineCache = {};
let proxyCache: AquatintEngineCache = {};

function downsampleRgba(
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
    const sy = Math.min(srcH - 1, Math.floor(((dy + 0.5) * srcH) / dstH));
    const sRow = sy * srcW * 4;
    const dRow = dy * dstW * 4;
    for (let dx = 0; dx < dstW; dx++) {
      const sx = Math.min(srcW - 1, Math.floor(((dx + 0.5) * srcW) / dstW));
      const si = sRow + sx * 4;
      const di = dRow + dx * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = src[si + 3];
    }
  }
  return { width: dstW, height: dstH, pixels: out };
}

self.onmessage = (event: MessageEvent<AquatintWorkerRequest>) => {
  const { requestId, imageVersion, width, height, pixels, params, proxy } = event.data;
  const workerSelf = self as unknown as Worker;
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
        error: 'Aquatint worker source cache miss.',
      } satisfies AquatintWorkerResponse);
      return;
    }

    if (proxy) {
      const proxyMaxDim = Math.max(256, Math.round(event.data.proxyMaxDim ?? 960));
      const pKey = `${imageVersion}|${width}x${height}|${proxyMaxDim}`;
      if (cachedProxyKey !== pKey || !cachedProxyPixels) {
        const down = downsampleRgba(cachedPixels, width, height, proxyMaxDim);
        cachedProxyWidth = down.width;
        cachedProxyHeight = down.height;
        cachedProxyPixels = down.pixels;
        cachedProxyKey = pKey;
        proxyCache = {};
      }
      const ratio = cachedProxyWidth / Math.max(1, width);
      const proxyParams: AquatintMezzotintParams = {
        ...params,
        grainSize: Math.max(1.4, params.grainSize * ratio),
        rockerPitch: Math.max(2.0, params.rockerPitch * ratio),
      };
      const proxyRes = generateAquatintMezzotint(
        cachedProxyPixels,
        cachedProxyWidth,
        cachedProxyHeight,
        proxyParams,
        { cache: proxyCache, imageKey: `proxy:${pKey}` }
      );
      const rgba = renderIntaglioPreviewRgba(proxyRes, {
        viewMode: 'composite',
        activeStage: 1,
        inkHex: params.inkHex,
        paperHex: params.paperHex,
        plateTone: params.plateTone,
        wipeStreakStrength: params.wipeStreakStrength,
        wipeAngleDeg: params.wipeAngleDeg,
        paperTooth: params.paperTooth,
        showPlatemark: params.showPlatemark,
      });
      workerSelf.postMessage(
        {
          kind: 'progress',
          requestId,
          progress: {
            width: proxyRes.width,
            height: proxyRes.height,
            rgba,
            stage: 'Interactive preview · refining full res…',
            percent: 45,
          },
        } satisfies AquatintWorkerResponse,
        [rgba.buffer]
      );
      workerSelf.postMessage({ kind: 'proxy-done', requestId } satisfies AquatintWorkerResponse);
      return;
    }

    const result = generateAquatintMezzotint(cachedPixels, width, height, params, {
      cache: fullCache,
      imageKey: `full:${imageVersion}:${width}x${height}`,
    });
    const transfers: Transferable[] = [
      result.inkRetention.buffer,
      result.stageMap.buffer,
      result.depthMap.buffer,
      result.binaryFilmMask.buffer,
    ];
    workerSelf.postMessage(
      { kind: 'result', requestId, result } satisfies AquatintWorkerResponse,
      transfers
    );
  } catch (err) {
    workerSelf.postMessage({
      kind: 'error',
      requestId,
      error: err instanceof Error ? err.message : 'Aquatint/Mezzotint worker error.',
    } satisfies AquatintWorkerResponse);
  }
};
