/**
 * Stateless Web Worker for multi-channel halftone geometry generation
 * (supports RGB, RGB + White Underbase, and CMYK with rotated screen angles).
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
