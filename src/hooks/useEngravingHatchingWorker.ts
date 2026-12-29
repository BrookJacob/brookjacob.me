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

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('../workers/engravingHatching.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<EngravingWorkerResponse>) => {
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
      setError(err.message || 'Engraving worker failed.');
    };
    workerRef.current = worker;
    return () => {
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

    const timer = window.setTimeout(() => {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const reqId = ++reqIdRef.current;
      setIsProcessing(true);

      if (workerRef.current) {
        const pixels = new Uint8ClampedArray(imgData.data);
        const msg: EngravingWorkerRequest = {
          requestId: reqId,
          width: canvas.width,
          height: canvas.height,
          pixels,
          params,
        };
        workerRef.current.postMessage(msg, [pixels.buffer]);
      } else {
        try {
          const res = generateEngraving(imgData.data, canvas.width, canvas.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Engraving generation failed.');
        } finally {
          setIsProcessing(false);
        }
      }
    }, 35);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, geometryKey]);

  return { result, isProcessing, error };
}
