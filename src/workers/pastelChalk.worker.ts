import {
  generatePastelChalk,
  type PastelChalkParams,
  type PastelChalkResult,
} from '../lib/pastelChalk';

export interface PastelWorkerRequest {
  requestId: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  params: PastelChalkParams;
}

export interface PastelWorkerResponse {
  requestId: number;
  result?: PastelChalkResult;
  error?: string;
}

self.onmessage = (event: MessageEvent<PastelWorkerRequest>) => {
  const { requestId, width, height, pixels, params } = event.data;
  try {
    const result = generatePastelChalk(pixels, width, height, params);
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
      result.depositMap.buffer,
      result.impastoHeight.buffer,
      result.flowAngle.buffer,
      result.stickMap.buffer,
    ];
    (self as unknown as Worker).postMessage(
      { requestId, result } satisfies PastelWorkerResponse,
      transfers
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      requestId,
      error: err instanceof Error ? err.message : 'Pastel worker error.',
    } satisfies PastelWorkerResponse);
  }
};
