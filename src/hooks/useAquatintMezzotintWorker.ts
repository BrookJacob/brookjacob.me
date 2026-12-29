import { useEffect, useRef, useState } from 'react';
import {
  generateAquatintMezzotint,
  type AquatintMezzotintParams,
  type AquatintMezzotintResult,
} from '../lib/aquatintMezzotint';
import type {
  AquatintWorkerRequest,
  AquatintWorkerResponse,
} from '../workers/aquatintMezzotint.worker';

export function useAquatintMezzotintWorker(
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageVersion: number,
  params: AquatintMezzotintParams
) {
  const [result, setResult] = useState<AquatintMezzotintResult | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(
      new URL('../workers/aquatintMezzotint.worker.ts', import.meta.url),
      { type: 'module' }
    );
    worker.onmessage = (event: MessageEvent<AquatintWorkerResponse>) => {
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
      setError(err.message || 'Aquatint worker failed.');
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Only re-run plate etching / rocker simulation when plate geometry fields change
  // (ink/paper hex, plate tone, wipe streaks, paper tooth, and platemark render instantly on main thread)
  const plateKey = JSON.stringify({
    process: params.process,
    biteSteps: params.biteSteps,
    stepSharpness: params.stepSharpness,
    grainSize: params.grainSize,
    rosinCoverage: params.rosinCoverage,
    foulBite: params.foulBite,
    rockerPasses: params.rockerPasses,
    rockerPitch: params.rockerPitch,
    burnishSoftness: params.burnishSoftness,
    toneSmoothing: params.toneSmoothing,
    contrast: params.contrast,
    gamma: params.gamma,
    invertTone: params.invertTone,
    seed: params.seed,
    plateWidthIn: params.plateWidthIn,
    mordant: params.mordant,
  });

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
        const msg: AquatintWorkerRequest = {
          requestId: reqId,
          width: canvas.width,
          height: canvas.height,
          pixels,
          params,
        };
        workerRef.current.postMessage(msg, [pixels.buffer]);
      } else {
        try {
          const res = generateAquatintMezzotint(imgData.data, canvas.width, canvas.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Intaglio plate generation failed.');
        } finally {
          setIsProcessing(false);
        }
      }
    }, 35);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, plateKey]);

  return { result, isProcessing, error };
}
