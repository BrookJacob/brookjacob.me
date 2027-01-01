import {
  generateAquatintMezzotint,
  renderIntaglioPreviewRgba,
  type AquatintEngineCache,
  type AquatintMezzotintParams,
  type AquatintMezzotintResult,
  type IntaglioRenderOptions,
} from '../lib/aquatintMezzotint';

export type AquatintWorkerRequest =
  | {
      type?: 'generate';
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
  | {
      type: 'render-preview';
      requestId: number;
      options: IntaglioRenderOptions;
    }
  | {
      type: 'trim-cache';
    };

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
      kind: 'preview-rgba';
      requestId: number;
      width: number;
      height: number;
      rgba: Uint8ClampedArray;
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
/** Retained full-res result in worker so wipe/tooth/plate-tone/ink preview renders run completely off-thread. */
let cachedFullResult: AquatintMezzotintResult | null = null;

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
  const msg = event.data;
  const workerSelf = self as unknown as Worker;

  if (msg.type === 'trim-cache') {
    // Release heavy source/stage scratch caches while keeping cachedFullResult for instant proof tweaks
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

  if (msg.type === 'render-preview') {
    try {
      if (!cachedFullResult || cachedFullResult.width === 0) {
        workerSelf.postMessage({
          kind: 'error',
          requestId: msg.requestId,
          error: 'No cached intaglio plate in worker.',
        } satisfies AquatintWorkerResponse);
        return;
      }
      const rgba = renderIntaglioPreviewRgba(cachedFullResult, msg.options);
      workerSelf.postMessage(
        {
          kind: 'preview-rgba',
          requestId: msg.requestId,
          width: cachedFullResult.width,
          height: cachedFullResult.height,
          rgba,
        } satisfies AquatintWorkerResponse,
        [rgba.buffer]
      );
    } catch (err) {
      workerSelf.postMessage({
        kind: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'Intaglio preview render failed.',
      } satisfies AquatintWorkerResponse);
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
      cachedFullResult = null;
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
      const proxyMaxDim = Math.max(256, Math.round(msg.proxyMaxDim ?? 960));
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
        { cache: proxyCache, imageKey: `proxy:${pKey}`, skipDepthClone: true }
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
      skipDepthClone: true,
    });
    // Retain full-res buffers in worker for off-thread `render-preview`; send slim export masks + stageCounts to main thread
    cachedFullResult = result;
    const stageMapCopy = new Uint8Array(result.stageMap);
    const filmCopy = new Uint8Array(result.binaryFilmMask);
    const stageCountsCopy = result.stageCounts ? new Uint32Array(result.stageCounts) : undefined;
    const mainThreadResult: AquatintMezzotintResult = {
      width: result.width,
      height: result.height,
      process: result.process,
      biteSteps: result.biteSteps,
      inkRetention: new Float32Array(0),
      depthMap: new Float32Array(0),
      stageMap: stageMapCopy,
      binaryFilmMask: filmCopy,
      stageCounts: stageCountsCopy,
      schedule: result.schedule,
      preflight: result.preflight,
    };
    const transfers: Transferable[] = [stageMapCopy.buffer, filmCopy.buffer];
    if (stageCountsCopy) transfers.push(stageCountsCopy.buffer);
    workerSelf.postMessage(
      { kind: 'result', requestId, result: mainThreadResult } satisfies AquatintWorkerResponse,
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
