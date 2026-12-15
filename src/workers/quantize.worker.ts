import {
  quantizeImage,
  cleanLabelMap,
  buildLabBuffer,
  type QuantizeRequestPayload,
  type QuantizeResultPayload,
} from '../lib/quantization';

export type QuantizeWorkerRequest =
  | ({
      type: 'quantize';
      requestId: number;
      imageVersion: number;
    } & Omit<QuantizeRequestPayload, 'labBuffer'>)
  | {
      type: 'cleanup';
      requestId: number;
      rawIndices: Uint8Array;
      width: number;
      height: number;
      numLabels: number;
      speckleCleanup: number;
    };

export type QuantizeWorkerResponse =
  | ({
      type: 'quantized';
      requestId: number;
    } & QuantizeResultPayload)
  | {
      type: 'cleaned';
      requestId: number;
      indices: Uint8Array;
    };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<QuantizeWorkerRequest>) => void) | null;
  postMessage: (message: QuantizeWorkerResponse, transfer?: Transferable[]) => void;
};

// Cached per-image CIELAB Float32Array buffer (invalidated only when source imageVersion changes)
let cachedImageVersion = -1;
let cachedLabBuffer: Float32Array | null = null;

workerScope.onmessage = (event: MessageEvent<QuantizeWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'quantize') {
    const numPixels = msg.width * msg.height;
    let labBuffer: Float32Array | undefined;

    if (msg.colorSpace === 'lab') {
      if (
        cachedImageVersion !== msg.imageVersion ||
        !cachedLabBuffer ||
        cachedLabBuffer.length !== numPixels * 3
      ) {
        cachedLabBuffer = buildLabBuffer(msg.pixels, numPixels);
        cachedImageVersion = msg.imageVersion;
      }
      labBuffer = cachedLabBuffer;
    } else if (cachedImageVersion !== msg.imageVersion) {
      // Release stale Lab buffer when source image changes
      cachedLabBuffer = null;
      cachedImageVersion = -1;
    }

    const result = quantizeImage({
      ...msg,
      labBuffer,
    });
    const transfer: Transferable[] = [result.rawIndices.buffer];
    if (result.indices.buffer !== result.rawIndices.buffer) {
      transfer.push(result.indices.buffer);
    }
    workerScope.postMessage(
      {
        type: 'quantized',
        requestId: msg.requestId,
        ...result,
      },
      transfer
    );
    return;
  }

  if (msg.type === 'cleanup') {
    const cleaned = cleanLabelMap(
      msg.rawIndices,
      msg.width,
      msg.height,
      msg.numLabels,
      msg.speckleCleanup
    );
    const indices = cleaned === msg.rawIndices ? new Uint8Array(msg.rawIndices) : cleaned;
    workerScope.postMessage(
      {
        type: 'cleaned',
        requestId: msg.requestId,
        indices,
      },
      [indices.buffer]
    );
  }
};
