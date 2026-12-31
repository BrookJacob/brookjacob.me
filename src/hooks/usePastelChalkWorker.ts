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
  const busyRef = useRef(false);
  const pendingRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(
      new URL('../workers/pastelChalk.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const flushPending = () => {
      const next = pendingRef.current;
      pendingRef.current = null;
      if (next) next();
    };
    worker.onmessage = (event: MessageEvent<PastelWorkerResponse>) => {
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
      setError(err.message || 'Pastel worker failed.');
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

  // Only re-run stroke synthesis when stroke/palette/substrate/wet-wash geometry changes.
  // Toned paper hex, oil impasto relief, and physical sheet width (when unlocked) update instantaneously on the main thread.
  const strokeKey = JSON.stringify({
    medium: params.medium,
    paperType: params.paperType,
    paperScale: params.paperScale,
    toothStrength: params.toothStrength,
    strokeWidth: params.strokeWidth,
    strokeLength: params.strokeLength,
    physicalScaleLock: params.physicalScaleLock,
    stickTipWidthMm: params.stickTipWidthMm,
    strokeLengthMm: params.strokeLengthMm,
    drawingWidthIn: params.physicalScaleLock ? params.drawingWidthIn : null,
    pressure: params.pressure,
    contourFollow: params.contourFollow,
    strokeAngleDeg: params.strokeAngleDeg,
    colorAngleSpreadDeg: params.colorAngleSpreadDeg ?? 0,
    stickAngles: params.stickAngles ?? {},
    smudgeAmount: params.smudgeAmount,
    chalkiness: params.chalkiness,
    waterWash: params.waterWash,
    waterLoad: params.waterLoad,
    vibrancy: params.vibrancy,
    trueStickColor: params.trueStickColor,
    stickCount: params.stickCount,
    disabledStickCodes: params.disabledStickCodes,
    calibratedPalette: params.calibratedPalette ?? null,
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
        const msg: PastelWorkerRequest = {
          requestId: reqId,
          width: c.width,
          height: c.height,
          pixels,
          params,
        };
        workerRef.current.postMessage(msg, [pixels.buffer]);
      } else {
        try {
          const res = generatePastelChalk(imgData.data, c.width, c.height, params);
          setResult(res);
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Pastel rendering failed.');
        } finally {
          setIsProcessing(false);
        }
      }
    };

    const timer = window.setTimeout(() => {
      if (workerRef.current && busyRef.current) {
        // Keep only the latest pending job while worker is busy (prevents drag backlog)
        pendingRef.current = dispatch;
        setIsProcessing(true);
      } else {
        dispatch();
      }
    }, 30);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceCanvasRef, imageVersion, strokeKey]);

  return { result, isProcessing, error };
}
