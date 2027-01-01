import {
  buildEngravingSvg,
  generateEngraving,
  renderEngravingPreviewRgba,
  type EngravingEngineCache,
  type EngravingParams,
  type EngravingResult,
} from '../lib/engravingHatching';

export type EngravingWorkerRequest =
  | {
      type?: 'generate';
      requestId: number;
      imageVersion: number;
      width: number;
      height: number;
      /** Provided only when `imageVersion` changes (or after worker respawn). */
      pixels?: Uint8ClampedArray;
      params: EngravingParams;
      proxy?: boolean;
      proxyMaxDim?: number;
    }
  | {
      type: 'export-svg';
      requestId: number;
      options: {
        inkHex: string;
        paperHex: string;
        includeBackground: boolean;
        mirrored: boolean;
        physicalWidthMm: number;
      };
    }
  | {
      type: 'trim-cache';
    };

export interface EngravingProgressFrame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  stage: string;
  percent: number;
}

export type EngravingWorkerResponse =
  | {
      kind: 'progress';
      requestId: number;
      progress: EngravingProgressFrame;
    }
  | {
      kind: 'proxy-done';
      requestId: number;
    }
  | {
      kind: 'result';
      requestId: number;
      result: EngravingResult;
    }
  | {
      kind: 'svg-result';
      requestId: number;
      svg: string;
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

let fullCache: EngravingEngineCache = {};
let proxyCache: EngravingEngineCache = {};
let lastFullPattern: EngravingParams['pattern'] = 'parallel';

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

self.onmessage = (event: MessageEvent<EngravingWorkerRequest>) => {
  const msg = event.data;
  const workerSelf = self as unknown as Worker;

  if (msg.type === 'trim-cache') {
    // Release source pixels & heavy intermediate buffers while retaining vectors/inkMask for SVG export
    cachedImageVersion = -1;
    cachedPixels = null;
    cachedProxyKey = '';
    cachedProxyWidth = 0;
    cachedProxyHeight = 0;
    cachedProxyPixels = null;
    proxyCache = {};
    fullCache = {
      polylines: fullCache.polylines,
      stipples: fullCache.stipples,
      inkMask: fullCache.inkMask,
    };
    return;
  }

  if (msg.type === 'export-svg') {
    try {
      if (!fullCache.polylines && !fullCache.stipples) {
        throw new Error('No engraving vectors cached in worker.');
      }
      const svg = buildEngravingSvg(
        {
          width: cachedWidth,
          height: cachedHeight,
          pattern: lastFullPattern,
          polylines: fullCache.polylines ?? [],
          stipples: fullCache.stipples ?? [],
          inkMask: fullCache.inkMask ?? new Uint8Array(0),
          fragileMask: new Uint8Array(0),
          strokeCount: (fullCache.polylines?.length ?? 0) + (fullCache.stipples?.length ?? 0),
          preflight: {
            medium: 'battleship-lino',
            minBridgeMm: 1.5,
            minBridgePx: 1.5,
            physicalWidthMm: msg.options.physicalWidthMm,
            physicalHeightMm: msg.options.physicalWidthMm,
            pxPerMm: 1,
            inkCoveragePct: 0,
            fragilePixelCount: 0,
            fragileSharePct: 0,
            estimatedMinFeatureMm: 1.5,
            status: 'safe',
          },
        },
        msg.options
      );
      workerSelf.postMessage({
        kind: 'svg-result',
        requestId: msg.requestId,
        svg,
      } satisfies EngravingWorkerResponse);
    } catch (err) {
      workerSelf.postMessage({
        kind: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'SVG export failed.',
      } satisfies EngravingWorkerResponse);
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
        error: 'Engraving worker source cache miss.',
      } satisfies EngravingWorkerResponse);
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
      const proxyParams: EngravingParams = {
        ...params,
        lineSpacing: Math.max(3, params.lineSpacing * ratio),
        waveAmplitude: params.waveAmplitude * ratio,
      };
      const proxyRes = generateEngraving(
        cachedProxyPixels,
        cachedProxyWidth,
        cachedProxyHeight,
        proxyParams,
        {
          cache: proxyCache,
          imageKey: `proxy:${pKey}`,
          skipPreflight: !params.showFragilityOverlay,
          omitPolylines: true,
        }
      );
      const rgba = renderEngravingPreviewRgba(
        proxyRes,
        params.inkHex,
        params.paperHex,
        params.showFragilityOverlay
      );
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
        } satisfies EngravingWorkerResponse,
        [rgba.buffer]
      );
      workerSelf.postMessage({ kind: 'proxy-done', requestId } satisfies EngravingWorkerResponse);
      return;
    }

    lastFullPattern = params.pattern;
    // Retain polylines & stipples in worker `fullCache` and export SVG on demand (avoids cloning 10k-60k TypedArrays every render)
    const result = generateEngraving(cachedPixels, width, height, params, {
      cache: fullCache,
      imageKey: `full:${imageVersion}:${width}x${height}`,
      omitPolylines: true,
    });
    const transfers: Transferable[] = [
      result.inkMask.buffer,
      result.fragileMask.buffer,
    ];
    workerSelf.postMessage(
      { kind: 'result', requestId, result } satisfies EngravingWorkerResponse,
      transfers
    );
  } catch (err) {
    workerSelf.postMessage({
      kind: 'error',
      requestId,
      error: err instanceof Error ? err.message : 'Engraving worker error.',
    } satisfies EngravingWorkerResponse);
  }
};
