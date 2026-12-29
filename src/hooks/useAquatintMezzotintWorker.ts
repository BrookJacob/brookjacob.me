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
  const busyRef = useRef(false);
  const pendingRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(
      new URL('../workers/aquatintMezzotint.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const flushPending = () => {
      const next = pendingRef.current;
      pendingRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<AquatintWorkerResponse>) => {
      const msg = event.data;
      busyRef.current = false;
      if (msg.requestId === reqIdRef.current) {
        if (msg.error) {
          setError(msg.error);
        } else if (msg.result) {
          setError(null);
          setResult(msg.result);
        }
        if (!pendingRef.current) setIsProcessing(false);
      }
      flushPending();
    };
    worker.onerror = (err) => {
      busyRef.current = false;
      setIsProcessing(false);
      setError(err.message || 'Aquatint worker failed.');
      flushPending();
    };
    workerRef.current = worker;
    return () => {
      pendingRef.current = null;
      busyRef.current = false;
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Only re-run plate etching / rocker simulation when plate geometry fields change.
  // Ink/paper hex, plate tone, wipe streaks, paper tooth, platemark, plate width, and mordant schedule update instantaneously on the main thread.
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
  });

  useEffect(() => {
    const canvas = sourceCanvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;

    const dispatch = () => {
      const c = sourceCanvasRef.current;
      if (!c || c.width === 0 || c.height === 0) return;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      const imgData = ctx.getImageData(0, 0, c.width, c.height);
      const reqId = ++reqIdRef.current;
      setIsProcessing(true);

      if (workerRef.current) {
        busyRef.current = true;
        const pixels = new Uint8ClampedArray(imgData.data);
        const msg: AquatintWorkerRequest = {
          requestId: reqId,
          width: c.width,
          height: c.height,
          pixels,
          params,
        };
        workerRef.current.postMessage(msg, [pixels.buffer]);
      } else {
        try {
          const res = generateAquatintMezzotint(imgData.data, c.width, c.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Intaglio plate generation failed.');
        } finally {
          setIsProcessing(false);
        }
      }
    };

    const timer = window.setTimeout(() => {
      if (workerRef.current && busyRef.current) {
        pendingRef.current = dispatch;
        setIsProcessing(true);
      } else {
        dispatch();
      }
    }, 25);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, plateKey]);

  return { result, isProcessing, error };
}
