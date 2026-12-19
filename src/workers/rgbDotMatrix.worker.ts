/**
 * Stateless Web Worker for RGB Dot Matrix geometry generation.
 *
 * Accepts raw RGBA pixels + geometry parameters and transfers all 9
 * Float32Array coordinate/radius buffers back zero-copy.
 */
import {
  generateDotMatrix,
  type DotGeometryParams,
  type DotMatrixResult,
} from '../lib/rgbDotMatrix';

export interface RgbDotMatrixWorkerRequest {
  type: 'generate';
  requestId: number;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  params: DotGeometryParams;
}

export interface RgbDotMatrixWorkerResponse {
  type: 'generated';
  requestId: number;
  result: DotMatrixResult;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<RgbDotMatrixWorkerRequest>) => void) | null;
  postMessage: (message: RgbDotMatrixWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<RgbDotMatrixWorkerRequest>) => {
  const msg = event.data;
  if (msg.type !== 'generate') return;

  const result = generateDotMatrix(msg.pixels, msg.width, msg.height, msg.params);

  const transfer: Transferable[] = [
    result.r.x.buffer,
    result.r.y.buffer,
    result.r.radius.buffer,
    result.g.x.buffer,
    result.g.y.buffer,
    result.g.radius.buffer,
    result.b.x.buffer,
    result.b.y.buffer,
    result.b.radius.buffer,
  ];

  workerScope.postMessage(
    {
      type: 'generated',
      requestId: msg.requestId,
      result,
    },
    transfer
  );
};
