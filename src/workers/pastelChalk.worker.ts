import {
  generatePastelChalk,
  type PastelChalkParams,
  type PastelChalkResult,
  type PastelEngineCache,
  type PastelProgressFrame,
} from '../lib/pastelChalk';
import {
  buildPastelReductionBundle,
  type BuildPastelReductionBundleInput,
} from '../lib/pastelExport';
import type {
  NeocolorCalibrationLayout,
  NeocolorScanIngestionResult,
} from '../lib/pastelCalibration';
import {
  replayTouchUpOpsTiled,
  type PastelTouchUpOp,
  type PastelWorkingSurface,
  type TiledTouchUpHistoryEntry,
} from '../lib/pastelTouchUp';

export type PastelWorkerRequest =
  | {
      type: 'generate';
      requestId: number;
      imageVersion: number;
      width: number;
      height: number;
      /** Full-resolution source width when caller already pre-downsampled proxy pixels on canvas. */
      fullWidth?: number;
      /** Provided only when `imageVersion` changes (or after worker respawn). */
      pixels?: Uint8ClampedArray;
      params: PastelChalkParams;
      /** When true, synthesize a fast <=960px preview frame without overwriting full-res stage cache. */
      proxy?: boolean;
      proxyMaxDim?: number;
    }
  | {
      type: 'export-reduction-bundle';
      requestId: number;
      input: BuildPastelReductionBundleInput;
    }
  | {
      type: 'replay-touchup';
      requestId: number;
      baseResult: PastelChalkResult;
      ops: PastelTouchUpOp[];
      params: PastelChalkParams;
    }
  | {
      type: 'calibrate-scan';
      requestId: number;
      rgba: Uint8ClampedArray;
      width: number;
      height: number;
      layout: NeocolorCalibrationLayout;
      includeWarpedPreview?: boolean;
    }
  | {
      type: 'calibrate-synthetic';
      requestId: number;
      layout: NeocolorCalibrationLayout;
      paperHex: string;
      width?: number;
      distort?: boolean;
    }
  | {
      type: 'trim-cache';
    };

export type PastelWorkerResponse =
  | {
      kind: 'progress';
      requestId: number;
      progress: PastelProgressFrame;
    }
  | {
      kind: 'result';
      requestId: number;
      result: PastelChalkResult;
    }
  | {
      kind: 'proxy-done';
      requestId: number;
    }
  | {
      kind: 'export-result';
      requestId: number;
      zipBytes: Uint8Array;
      passCount: number;
    }
  | {
      kind: 'replay-result';
      requestId: number;
      surface: PastelWorkingSurface;
      history: TiledTouchUpHistoryEntry[];
    }
  | {
      kind: 'calibrate-result';
      requestId: number;
      result: NeocolorScanIngestionResult;
    }
  | {
      kind: 'error';
      requestId: number;
      error: string;
    };

// Persistent worker-side source & stage caches
let cachedImageVersion = -1;
let cachedWidth = 0;
let cachedHeight = 0;
let cachedPixels: Uint8ClampedArray | null = null;

let cachedProxyKey = '';
let cachedProxyWidth = 0;
let cachedProxyHeight = 0;
let cachedProxyPixels: Uint8ClampedArray | null = null;

let fullCache: PastelEngineCache = {};
let proxyCache: PastelEngineCache = {};

function downsampleRgbaBox(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxDim: number
): { width: number; height: number; pixels: Uint8ClampedArray } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxDim) {
    return { width: srcW, height: srcH, pixels: src };
  }
  const scale = maxDim / longest;
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor((dy * srcH) / dstH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * srcH) / dstH));
    const dstRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor((dx * srcW) / dstW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * srcW) / dstW));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const sRow = sy * srcW * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          const si = sRow + sx * 4;
          r += src[si];
          g += src[si + 1];
          b += src[si + 2];
          a += src[si + 3];
          cnt++;
        }
      }
      const di = (dstRow + dx) * 4;
      const inv = 1 / Math.max(1, cnt);
      out[di] = (r * inv + 0.5) | 0;
      out[di + 1] = (g * inv + 0.5) | 0;
      out[di + 2] = (b * inv + 0.5) | 0;
      out[di + 3] = (a * inv + 0.5) | 0;
    }
  }
  return { width: dstW, height: dstH, pixels: out };
}

function scaleParamsForProxy(
  params: PastelChalkParams,
  fullW: number,
  proxyW: number
): PastelChalkParams {
  if (params.physicalScaleLock || fullW <= 0 || proxyW >= fullW) return params;
  const ratio = proxyW / fullW;
  return {
    ...params,
    strokeWidth: Math.max(2, params.strokeWidth * ratio),
    strokeLength: Math.max(4, params.strokeLength * ratio),
  };
}

self.onmessage = async (event: MessageEvent<PastelWorkerRequest>) => {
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

  if (msg.type === 'export-reduction-bundle') {
    try {
      const bundle = await buildPastelReductionBundle(msg.input);
      workerSelf.postMessage(
        {
          kind: 'export-result',
          requestId: msg.requestId,
          zipBytes: bundle.zipBytes,
          passCount: bundle.passCount,
        } satisfies PastelWorkerResponse,
        [bundle.zipBytes.buffer]
      );
    } catch (err) {
      workerSelf.postMessage({
        kind: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'Pastel reduction export error.',
      } satisfies PastelWorkerResponse);
    }
    return;
  }

  if (msg.type === 'replay-touchup') {
    try {
      const replayed = replayTouchUpOpsTiled(msg.baseResult, msg.ops, msg.params);
      const transfers: Transferable[] = [
        replayed.surface.dryPigmentRgb.buffer,
        replayed.surface.dryDeposit.buffer,
        replayed.surface.wetPigmentRgb.buffer,
        replayed.surface.wetDeposit.buffer,
        replayed.surface.waterMap.buffer,
        replayed.surface.wetEdgeRing.buffer,
        replayed.surface.toothLoad.buffer,
        replayed.surface.impastoHeight.buffer,
        replayed.surface.pigmentRgb.buffer,
        replayed.surface.depositMap.buffer,
      ];
      workerSelf.postMessage(
        {
          kind: 'replay-result',
          requestId: msg.requestId,
          surface: replayed.surface,
          history: replayed.history,
        } satisfies PastelWorkerResponse,
        transfers
      );
    } catch (err) {
      workerSelf.postMessage({
        kind: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'Pastel touch-up replay error.',
      } satisfies PastelWorkerResponse);
    }
    return;
  }

  if (msg.type === 'calibrate-scan') {
    try {
      const { ingestNeocolorSwatchScan } = await import('../lib/pastelCalibration');
      const res = ingestNeocolorSwatchScan(msg.rgba, msg.width, msg.height, msg.layout, {
        includeWarpedPreview: msg.includeWarpedPreview ?? false,
      });
      const transfers: Transferable[] = res.warpedRgba ? [res.warpedRgba.buffer] : [];
      workerSelf.postMessage(
        {
          kind: 'calibrate-result',
          requestId: msg.requestId,
          result: res,
        } satisfies PastelWorkerResponse,
        transfers
      );
    } catch (err) {
      workerSelf.postMessage({
        kind: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'Pastel swatch calibration error.',
      } satisfies PastelWorkerResponse);
    }
    return;
  }

  if (msg.type === 'calibrate-synthetic') {
    try {
      const { generateSyntheticNeocolorScan, ingestNeocolorSwatchScan } = await import(
        '../lib/pastelCalibration'
      );
      const synth = generateSyntheticNeocolorScan(msg.layout, {
        width: msg.width ?? 900,
        paperHex: msg.paperHex,
        distort: msg.distort ?? true,
      });
      const res = ingestNeocolorSwatchScan(synth.rgba, synth.width, synth.height, msg.layout, {
        includeWarpedPreview: false,
      });
      workerSelf.postMessage({
        kind: 'calibrate-result',
        requestId: msg.requestId,
        result: res,
      } satisfies PastelWorkerResponse);
    } catch (err) {
      workerSelf.postMessage({
        kind: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'Synthetic swatch calibration error.',
      } satisfies PastelWorkerResponse);
    }
    return;
  }

  const { requestId, imageVersion, width, height, fullWidth, pixels, params, proxy } = msg;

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
        error: 'Pastel worker source cache miss.',
      } satisfies PastelWorkerResponse);
      return;
    }

    if (proxy) {
      const proxyMaxDim = Math.max(256, Math.round(msg.proxyMaxDim ?? 960));
      const pKey = `${imageVersion}|${width}x${height}|${proxyMaxDim}`;
      if (cachedProxyKey !== pKey || !cachedProxyPixels) {
        const down = downsampleRgbaBox(cachedPixels, width, height, proxyMaxDim);
        cachedProxyWidth = down.width;
        cachedProxyHeight = down.height;
        cachedProxyPixels = down.pixels;
        cachedProxyKey = pKey;
        proxyCache = {};
      }
      const proxyParams = scaleParamsForProxy(params, fullWidth ?? width, cachedProxyWidth);
      const proxyResult = generatePastelChalk(
        cachedProxyPixels,
        cachedProxyWidth,
        cachedProxyHeight,
        proxyParams,
        {
          cache: proxyCache,
          imageKey: `proxy:${pKey}`,
          previewOnly: true,
          skipLayerAnalysis: true,
        }
      );
      const frame: PastelProgressFrame = {
        width: proxyResult.width,
        height: proxyResult.height,
        rgba: proxyResult.compositeRgba,
        stage: 'Interactive preview · refining full res…',
        percent: 45,
      };
      workerSelf.postMessage(
        {
          kind: 'progress',
          requestId,
          progress: frame,
        } satisfies PastelWorkerResponse,
        [frame.rgba.buffer]
      );
      workerSelf.postMessage({
        kind: 'proxy-done',
        requestId,
      } satisfies PastelWorkerResponse);
      return;
    }

    const result = generatePastelChalk(cachedPixels, width, height, params, {
      cache: fullCache,
      imageKey: `full:${imageVersion}:${width}x${height}`,
      onProgress: (frame) => {
        workerSelf.postMessage(
          {
            kind: 'progress',
            requestId,
            progress: frame,
          } satisfies PastelWorkerResponse,
          [frame.rgba.buffer]
        );
      },
    });
    const transfers: Transferable[] = [
      result.compositeRgba.buffer,
      result.pigmentRgb.buffer,
      result.dryPigmentRgb.buffer,
      result.dryDeposit.buffer,
      result.wetPigmentRgb.buffer,
      result.wetDeposit.buffer,
      result.waterMap.buffer,
      result.wetEdgeRing.buffer,
      result.paperHeight.buffer,
      result.toothLoad.buffer,
      result.depositMap.buffer,
      result.impastoHeight.buffer,
      result.flowAngle.buffer,
      result.stickMap.buffer,
    ];
    workerSelf.postMessage(
      { kind: 'result', requestId, result } satisfies PastelWorkerResponse,
      transfers
    );
  } catch (err) {
    workerSelf.postMessage({
      kind: 'error',
      requestId,
      error: err instanceof Error ? err.message : 'Pastel worker error.',
    } satisfies PastelWorkerResponse);
  }
};
