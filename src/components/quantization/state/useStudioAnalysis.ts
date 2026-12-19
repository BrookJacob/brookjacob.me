/**
 * Review analysis: debounced adjacent-region contrast, speck detection,
 * deterministic insights, and the contrast/speck highlight overlay.
 */
import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { getInkDisplayColor, type GlobalColorAdjustments } from '../../../lib/color';
import {
  computeAdjacencyContrast,
  computeInkCoverage,
  detectIsolatedSpecks,
  type AdjacencyContrastResult,
  type Point2D,
} from '../../../lib/labels';
import { computeInsights, type Insight } from '../../../lib/insights';
import { getPairKey } from '../ContrastPanel';
import type { StudioSettings } from '../studioSettings';
import type { QuantizationWorkerApi } from './types';

const EMPTY_CONTRAST: AdjacencyContrastResult = {
  totalEdgeLength: 0,
  allPairs: [],
  flaggedPairs: [],
  flaggedEdgeShare: 0,
  summaryText: '0 weak boundaries (0.0% of edge length)',
};

export interface UseStudioAnalysisParams {
  worker: Pick<QuantizationWorkerApi, 'inks' | 'revision' | 'clusterAssignmentsRef' | 'getFinalLabels'>;
  settings: StudioSettings;
  globalAdjustments: GlobalColorAdjustments;
  overlayCanvasRef: RefObject<HTMLCanvasElement>;
  activeLassoRef: MutableRefObject<{ active: boolean; points: Point2D[] } | null>;
}

export const useStudioAnalysis = ({
  worker,
  settings,
  globalAdjustments,
  overlayCanvasRef,
  activeLassoRef,
}: UseStudioAnalysisParams) => {
  const { inks, revision, clusterAssignmentsRef, getFinalLabels } = worker;

  const [contrastResult, setContrastResult] = useState<AdjacencyContrastResult>(EMPTY_CONTRAST);
  const [showContrastOverlay, setShowContrastOverlay] = useState<boolean>(false);
  const [highlightedPairKey, setHighlightedPairKey] = useState<string | null>(null);
  const [showSpeckOverlay, setShowSpeckOverlay] = useState<boolean>(false);
  const [insights, setInsights] = useState<Insight[]>([]);

  const speckMaskRef = useRef<Uint8Array | null>(null);
  const prevLabelsSnapshotRef = useRef<{ labels: Uint8Array; width: number; height: number } | null>(null);
  const lastChangeMovedPctRef = useRef<number | null>(null);

  // Debounced adjacent-region contrast, speck detection, and deterministic insights
  useEffect(() => {
    if (inks.length === 0) {
      setContrastResult(EMPTY_CONTRAST);
      setInsights([]);
      speckMaskRef.current = null;
      return;
    }

    const timer = window.setTimeout(() => {
      const cache = clusterAssignmentsRef.current;
      const finalLabels = getFinalLabels();
      if (!cache || !finalLabels) return;

      // Track % of pixels that moved since the previous revision (same image dimensions)
      const prevSnap = prevLabelsSnapshotRef.current;
      if (
        prevSnap &&
        prevSnap.width === cache.width &&
        prevSnap.height === cache.height &&
        prevSnap.labels.length === finalLabels.length
      ) {
        let moved = 0;
        for (let p = 0; p < finalLabels.length; p++) {
          if (finalLabels[p] !== prevSnap.labels[p]) moved++;
        }
        if (moved > 0) {
          lastChangeMovedPctRef.current = (moved / finalLabels.length) * 100;
        }
      } else {
        lastChangeMovedPctRef.current = null;
      }
      prevLabelsSnapshotRef.current = {
        labels: new Uint8Array(finalLabels),
        width: cache.width,
        height: cache.height,
      };

      const displayColors = inks.map((ink) => getInkDisplayColor(ink, globalAdjustments));
      const res = computeAdjacencyContrast(finalLabels, cache.width, cache.height, displayColors);
      setContrastResult(res);

      const { coverage } = computeInkCoverage(finalLabels, inks.length);
      const { speckCount, speckPixelCount, speckMask } = detectIsolatedSpecks(
        finalLabels,
        cache.width,
        cache.height,
        25
      );
      speckMaskRef.current = speckMask;

      const nextInsights = computeInsights(
        {
          coverage,
          speckCount,
          speckPixelCount,
          totalPixels: finalLabels.length,
          contrastResult: res,
          lastChangeMovedPercent: lastChangeMovedPctRef.current,
        },
        {
          paletteSize: settings.paletteSize,
          motherMix: settings.motherMix,
          preFilterMode: settings.preFilterMode,
          minIslandArea: settings.minIslandArea,
        }
      );
      setInsights(nextInsights);
    }, 60);

    return () => window.clearTimeout(timer);
  }, [
    revision,
    inks,
    globalAdjustments,
    settings.paletteSize,
    settings.motherMix,
    settings.preFilterMode,
    settings.minIslandArea,
    clusterAssignmentsRef,
    getFinalLabels,
  ]);

  // Render contrast boundary and/or speck highlight overlay onto overlayCanvasRef
  useEffect(() => {
    const overlay = overlayCanvasRef.current;
    const cache = clusterAssignmentsRef.current;
    if (!overlay || !cache) return;
    if (activeLassoRef.current?.active) return;

    const shouldDrawContrast =
      (showContrastOverlay || highlightedPairKey !== null) && contrastResult.flaggedPairs.length > 0;
    const shouldDrawSpecks = showSpeckOverlay && Boolean(speckMaskRef.current);

    if (!shouldDrawContrast && !shouldDrawSpecks) {
      const ctx = overlay.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, overlay.width, overlay.height);
      return;
    }

    const finalLabels = getFinalLabels();
    if (!finalLabels) return;

    const { width, height } = cache;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
    const ctx = overlay.getContext('2d');
    if (!ctx) return;

    const imgData = ctx.createImageData(width, height);
    const data = imgData.data;

    const paintPixel = (p: number, rgb: [number, number, number], alpha = 235) => {
      const i = p * 4;
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = alpha;
    };

    if (shouldDrawSpecks && speckMaskRef.current && speckMaskRef.current.length === width * height) {
      const mask = speckMaskRef.current;
      for (let p = 0; p < mask.length; p++) {
        if (mask[p]) {
          paintPixel(p, [217, 70, 239], 220); // vivid fuchsia for specks < 25px
        }
      }
    }

    if (shouldDrawContrast) {
      const k = inks.length;
      const pairColor = new Map<number, [number, number, number]>();
      for (const pair of contrastResult.flaggedPairs) {
        const key = getPairKey(pair.inkA, pair.inkB);
        if (highlightedPairKey && key !== highlightedPairKey) continue;
        const code = pair.inkA * k + pair.inkB;
        if (highlightedPairKey === key) {
          pairColor.set(code, [37, 99, 235]); // vivid blue for focused highlight
        } else if (pair.severity === 'error') {
          pairColor.set(code, [239, 68, 68]); // red
        } else {
          pairColor.set(code, [245, 158, 11]); // amber
        }
      }

      if (pairColor.size > 0) {
        for (let y = 0; y < height; y++) {
          const rowOff = y * width;
          const hasBottom = y + 1 < height;
          const nextRowOff = rowOff + width;
          for (let x = 0; x < width; x++) {
            const p = rowOff + x;
            const a = finalLabels[p];

            if (x + 1 < width) {
              const b = finalLabels[p + 1];
              if (b !== a) {
                const lo = a < b ? a : b;
                const hi = a < b ? b : a;
                const rgb = pairColor.get(lo * k + hi);
                if (rgb) {
                  paintPixel(p, rgb);
                  paintPixel(p + 1, rgb);
                }
              }
            }
            if (hasBottom) {
              const b = finalLabels[nextRowOff + x];
              if (b !== a) {
                const lo = a < b ? a : b;
                const hi = a < b ? b : a;
                const rgb = pairColor.get(lo * k + hi);
                if (rgb) {
                  paintPixel(p, rgb);
                  paintPixel(nextRowOff + x, rgb);
                }
              }
            }
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }, [
    showContrastOverlay,
    showSpeckOverlay,
    highlightedPairKey,
    contrastResult,
    insights,
    inks.length,
    revision,
    clusterAssignmentsRef,
    getFinalLabels,
  ]);

  return {
    contrastResult,
    insights,
    showContrastOverlay,
    setShowContrastOverlay,
    highlightedPairKey,
    setHighlightedPairKey,
    showSpeckOverlay,
    setShowSpeckOverlay,
  };
};

export type StudioAnalysis = ReturnType<typeof useStudioAnalysis>;
