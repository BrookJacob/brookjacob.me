import {
  generateEngraving,
  type EngravingParams,
  type EngravingResult,
} from '../lib/engravingHatching';

export interface EngravingWorkerRequest {
  requestId: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  params: EngravingParams;
}

export interface EngravingWorkerResponse {
  requestId: number;
  result?: EngravingResult;
  error?: string;
}

self.onmessage = (event: MessageEvent<EngravingWorkerRequest>) => {
  const { requestId, width, height, pixels, params } = event.data;
  try {
    const result = generateEngraving(pixels, width, height, params);
    const transfers: Transferable[] = [
      result.inkMask.buffer,
      result.fragileMask.buffer,
    ];
    for (const pl of result.polylines) {
      transfers.push(pl.points.buffer, pl.widths.buffer);
    }
    (self as unknown as Worker).postMessage(
      { requestId, result } satisfies EngravingWorkerResponse,
      transfers
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      requestId,
      error: err instanceof Error ? err.message : 'Engraving worker error.',
    } satisfies EngravingWorkerResponse);
  }
};
