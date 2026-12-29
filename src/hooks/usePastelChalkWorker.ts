import { useEffect, useRef, useState } from 'react';
import {
  generatePastelChalk,
  type PastelChalkParams,
  type PastelChalkResult,
} from '../lib/pastelChalk';
import type { PastelWorkerRequest, PastelWorkerResponse } from '../workers/pastelChalk.worker';

export function usePastelChalkWorker(
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageVersion: number,
  params: PastelChalkParams
) {
  const [result, setResult] = useState<PastelChalkResult | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(
      new URL('../workers/pastelChalk.worker.ts', import.meta.url),
      { type: 'module' }
    );
    worker.onmessage = (event: MessageEvent<PastelWorkerResponse>) => {
      const msg = event.data;
      if (msg.requestId !== reqIdRef.current) return;
      setIsProcessing(false);
      if (msg.error) {
        setError(msg.error);
      } else if (msg.result) {
        setError(null);
        setResult(msg.result);
      }
    };
    worker.onerror = (err) => {
      setIsProcessing(false);
      setError(err.message || 'Pastel worker failed.');
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const paramsKey = JSON.stringify(params);

  useEffect(() => {
    const canvas = sourceCanvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;

    const timer = window.setTimeout(() => {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const reqId = ++reqIdRef.current;
      setIsProcessing(true);

      if (workerRef.current) {
        const pixels = new Uint8ClampedArray(imgData.data);
        const msg: PastelWorkerRequest = {
          requestId: reqId,
          width: canvas.width,
          height: canvas.height,
          pixels,
          params,
        };
        workerRef.current.postMessage(msg, [pixels.buffer]);
      } else {
        try {
          const res = generatePastelChalk(imgData.data, canvas.width, canvas.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Pastel rendering failed.');
        } finally {
          setIsProcessing(false);
        }
      }
    }, 45);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, paramsKey]);

  return { result, isProcessing, error };
}
