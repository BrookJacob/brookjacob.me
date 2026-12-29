import { useEffect, useRef, useState } from 'react';
import {
  generateEngraving,
  type EngravingParams,
  type EngravingResult,
} from '../lib/engravingHatching';
import type {
  EngravingWorkerRequest,
  EngravingWorkerResponse,
} from '../workers/engravingHatching.worker';

export function useEngravingHatchingWorker(
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageVersion: number,
  params: EngravingParams
) {
  const [result, setResult] = useState<EngravingResult | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const busyRef = useRef(false);
  const pendingRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('../workers/engravingHatching.worker.ts', import.meta.url), {
      type: 'module',
    });
    const flushPending = () => {
      const next = pendingRef.current;
      pendingRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<EngravingWorkerResponse>) => {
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
      setError(err.message || 'Engraving worker failed.');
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

  // Only re-run geometry when geometry-relevant fields change (not ink/paper color or fragility overlay toggle)
  const geometryKey = JSON.stringify({
    pattern: params.pattern,
    lineSpacing: params.lineSpacing,
    minWidthRatio: params.minWidthRatio,
    maxWidthRatio: params.maxWidthRatio,
    angleDeg: params.angleDeg,
    waveAmplitude: params.waveAmplitude,
    waveFrequency: params.waveFrequency,
    crossHatchThreshold: params.crossHatchThreshold,
    enableSecondaryPass: params.enableSecondaryPass,
    gamma: params.gamma,
    contrast: params.contrast,
    invertTone: params.invertTone,
    focusX: params.focusX,
    focusY: params.focusY,
    spiralMode: params.spiralMode,
    flowSmoothRadius: params.flowSmoothRadius,
    voronoiIterations: params.voronoiIterations,
    guillocheStyle: params.guillocheStyle,
    guillocheStrands: params.guillocheStrands,
    guillocheLobes: params.guillocheLobes,
    guillochePhaseMod: params.guillochePhaseMod,
    printWidthIn: params.printWidthIn,
    medium: params.medium,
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
        const msg: EngravingWorkerRequest = {
          requestId: reqId,
          width: c.width,
          height: c.height,
          pixels,
          params,
        };
        workerRef.current.postMessage(msg, [pixels.buffer]);
      } else {
        try {
          const res = generateEngraving(imgData.data, c.width, c.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Engraving generation failed.');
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
  }, [sourceCanvasRef, imageVersion, geometryKey]);

  return { result, isProcessing, error };
}
