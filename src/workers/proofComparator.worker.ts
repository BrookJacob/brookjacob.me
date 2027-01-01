/**
 * Web Worker for Reduction Proof Comparator
 *
 * Offloads simulation, fused CIEDE2000 ΔE + discrepancy analysis, fast cached
 * heatmap recoloring, pressure/roll-up map computation, edition spread maps,
 * and remaining-pass re-planning off the main thread.
 */
import type { InkRecord } from '../lib/inkLibrary';
import {
  analyzeProofDiscrepancy,
  computeEditionSpread,
  computePressureRollupMap,
  renderDeltaEHeatmapRgba,
  replanRemainingPasses,
  simulateProofState,
  type ComparatorPassConfig,
  type DiscrepancySummary,
  type PressureRollupDiagnostic,
  type ProofSimulationOptions,
  type ReplanPassSuggestion,
} from '../lib/proofComparator';

export type ProofWorkerRequest =
  | {
      type: 'compare';
      requestId: number;
      simOptions: Omit<ProofSimulationOptions, 'inksById'> & { libraryInks: InkRecord[] };
      scanRgba: Uint8ClampedArray;
      scanDpi: number;
      heatmapScale: number;
      includePressureMap?: boolean;
      marginSwatch?: { expectedHex: string; measuredRgb: [number, number, number] };
    }
  | {
      type: 'recolorHeatmap';
      requestId: number;
      heatmapScale: number;
      includePressureMap?: boolean;
    }
  | {
      type: 'simulate';
      requestId: number;
      simOptions: Omit<ProofSimulationOptions, 'inksById'> & { libraryInks: InkRecord[] };
    }
  | {
      type: 'spread';
      requestId: number;
      alignedScans: Uint8ClampedArray[];
      width: number;
      height: number;
      heatmapScale: number;
    }
  | {
      type: 'replan';
      requestId: number;
      passes: ComparatorPassConfig[];
      completedPass: number;
      measuredPassRegionHex: string;
      libraryInks: InkRecord[];
      maxInks: 1 | 2 | 3;
      allowExtender: boolean;
    };

export type ProofWorkerResponse =
  | {
      type: 'simulated';
      requestId: number;
      simRgba: Uint8ClampedArray;
      passResultRgb: Array<[number, number, number]>;
      paperRgb: [number, number, number];
      inkedMask: Uint8Array;
    }
  | {
      type: 'compared';
      requestId: number;
      simRgba: Uint8ClampedArray;
      heatmapRgba: Uint8ClampedArray;
      summary: DiscrepancySummary;
      pressureDiagnostic?: PressureRollupDiagnostic;
    }
  | {
      type: 'heatmapRecolored';
      requestId: number;
      heatmapRgba: Uint8ClampedArray;
      pressureDiagnostic?: PressureRollupDiagnostic;
    }
  | {
      type: 'spreadComputed';
      requestId: number;
      spreadRgba: Uint8ClampedArray;
      meanSpreadDeltaE: number;
      p95SpreadDeltaE: number;
    }
  | {
      type: 'replanned';
      requestId: number;
      suggestions: ReplanPassSuggestion[];
      originalFinalMeanDeltaE: number;
      suggestedFinalMeanDeltaE: number;
    }
  | {
      type: 'error';
      requestId: number;
      message: string;
    };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<ProofWorkerRequest>) => void) | null;
  postMessage: (message: ProofWorkerResponse, transfer?: Transferable[]) => void;
};

// Cached latest comparison buffers so dragging heatmapScale or toggling Pressure Map is instant
let cachedCompareW = 0;
let cachedCompareH = 0;
let cachedDeMap: Float32Array | null = null;
let cachedSimRgba: Uint8ClampedArray | null = null;
let cachedScanRgba: Uint8ClampedArray | null = null;

workerScope.onmessage = (event: MessageEvent<ProofWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'simulate') {
      const inksById = new Map(msg.simOptions.libraryInks.map((i) => [i.id, i]));
      const res = simulateProofState({ ...msg.simOptions, inksById });
      workerScope.postMessage(
        {
          type: 'simulated',
          requestId: msg.requestId,
          simRgba: res.rgba,
          passResultRgb: res.passResultRgb,
          paperRgb: res.paperRgb,
          inkedMask: res.inkedMask,
        },
        [res.rgba.buffer, res.inkedMask.buffer]
      );
      return;
    }

    if (msg.type === 'recolorHeatmap') {
      if (!cachedDeMap || cachedCompareW <= 0 || cachedCompareH <= 0) return;
      const heatmapRgba = renderDeltaEHeatmapRgba(
        cachedDeMap,
        cachedCompareW,
        cachedCompareH,
        msg.heatmapScale
      );
      const transfers: Transferable[] = [heatmapRgba.buffer];
      let pressureDiagnostic: PressureRollupDiagnostic | undefined;
      if (msg.includePressureMap && cachedSimRgba && cachedScanRgba) {
        pressureDiagnostic = computePressureRollupMap(
          cachedSimRgba,
          cachedScanRgba,
          cachedCompareW,
          cachedCompareH,
          msg.heatmapScale * 0.7
        );
        transfers.push(pressureDiagnostic.pressureMapRgba.buffer);
      }
      workerScope.postMessage(
        {
          type: 'heatmapRecolored',
          requestId: msg.requestId,
          heatmapRgba,
          pressureDiagnostic,
        },
        transfers
      );
      return;
    }

    if (msg.type === 'compare') {
      const inksById = new Map(msg.simOptions.libraryInks.map((i) => [i.id, i]));
      const sim = simulateProofState({ ...msg.simOptions, inksById });
      const { width, height } = msg.simOptions;
      const deMap = new Float32Array(width * height);
      // Fused single-pass Lab conversion computes both `deMap` and `DiscrepancySummary` together
      const summary = analyzeProofDiscrepancy({
        simRgba: sim.rgba,
        scanRgba: msg.scanRgba,
        outDeltaEMap: deMap,
        labels: msg.simOptions.labels,
        inkedMask: sim.inkedMask,
        paperRgb: sim.paperRgb,
        passes: msg.simOptions.passes,
        width,
        height,
        scanDpi: msg.scanDpi,
        marginSwatch: msg.marginSwatch,
      });
      const heatmapRgba = renderDeltaEHeatmapRgba(deMap, width, height, msg.heatmapScale);

      cachedCompareW = width;
      cachedCompareH = height;
      cachedDeMap = deMap;
      cachedSimRgba = new Uint8ClampedArray(sim.rgba);
      cachedScanRgba = msg.scanRgba;

      const transfers: Transferable[] = [sim.rgba.buffer, heatmapRgba.buffer];
      let pressureDiagnostic: PressureRollupDiagnostic | undefined;
      if (msg.includePressureMap) {
        pressureDiagnostic = computePressureRollupMap(
          cachedSimRgba,
          cachedScanRgba,
          width,
          height,
          msg.heatmapScale * 0.7
        );
        transfers.push(pressureDiagnostic.pressureMapRgba.buffer);
      }

      workerScope.postMessage(
        {
          type: 'compared',
          requestId: msg.requestId,
          simRgba: sim.rgba,
          heatmapRgba,
          summary,
          pressureDiagnostic,
        },
        transfers
      );
      return;
    }

    if (msg.type === 'spread') {
      const spread = computeEditionSpread(msg.alignedScans, msg.width, msg.height);
      const spreadRgba = renderDeltaEHeatmapRgba(
        spread.spreadMap,
        msg.width,
        msg.height,
        Math.max(4, msg.heatmapScale * 0.6)
      );
      workerScope.postMessage(
        {
          type: 'spreadComputed',
          requestId: msg.requestId,
          spreadRgba,
          meanSpreadDeltaE: spread.meanSpreadDeltaE,
          p95SpreadDeltaE: spread.p95SpreadDeltaE,
        },
        [spreadRgba.buffer]
      );
      return;
    }

    if (msg.type === 'replan') {
      const res = replanRemainingPasses({
        passes: msg.passes,
        completedPass: msg.completedPass,
        measuredPassRegionHex: msg.measuredPassRegionHex,
        libraryInks: msg.libraryInks,
        maxInks: msg.maxInks,
        allowExtender: msg.allowExtender,
      });
      workerScope.postMessage({
        type: 'replanned',
        requestId: msg.requestId,
        ...res,
      });
    }
  } catch (err) {
    workerScope.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : 'Proof comparison failed.',
    });
  }
};
