import {
  quantizeImage,
  cleanLabelMap,
  type QuantizeRequestPayload,
  type QuantizeResultPayload,
} from '../lib/quantization';

export type QuantizeWorkerRequest =
  | ({
      type: 'quantize';
      requestId: number;
    } & QuantizeRequestPayload)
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

workerScope.onmessage = (event: MessageEvent<QuantizeWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'quantize') {
    const result = quantizeImage(msg);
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
