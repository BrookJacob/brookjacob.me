import {
  generateAquatintMezzotint,
  type AquatintMezzotintParams,
  type AquatintMezzotintResult,
} from '../lib/aquatintMezzotint';

export interface AquatintWorkerRequest {
  requestId: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  params: AquatintMezzotintParams;
}

export interface AquatintWorkerResponse {
  requestId: number;
  result?: AquatintMezzotintResult;
  error?: string;
}

self.onmessage = (event: MessageEvent<AquatintWorkerRequest>) => {
  const { requestId, width, height, pixels, params } = event.data;
  try {
    const result = generateAquatintMezzotint(pixels, width, height, params);
    const transfers: Transferable[] = [
      result.inkRetention.buffer,
      result.stageMap.buffer,
      result.depthMap.buffer,
      result.binaryFilmMask.buffer,
    ];
    (self as unknown as Worker).postMessage(
      { requestId, result } satisfies AquatintWorkerResponse,
      transfers
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      requestId,
      error: err instanceof Error ? err.message : 'Aquatint/Mezzotint worker error.',
    } satisfies AquatintWorkerResponse);
  }
};
