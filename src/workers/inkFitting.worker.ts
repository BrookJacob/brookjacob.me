/**
 * Web Worker for Ink Calibrator & Recipe Studio
 *
 * Offloads heavy work off the main thread with progress reporting and cancellation:
 *   - Corner fiducial detection, homography warp & patch sampling (handles 20+ MP scans)
 *   - Regularized 16-band Kubelka-Munk fitting
 *   - Ranked recipe solving & per-project sequential pass solving
 */
import { type CalibrationCardLayout } from '../lib/calibrationCard';
import {
  fitInksFromObservations,
  type FitObservation,
  type FitReport,
} from '../lib/inkFitting';
import type { InkRecord } from '../lib/inkLibrary';
import {
  solveInkRecipes,
  solveProjectPassRecipes,
  type ProjectPassRecipe,
  type RecipeCandidate,
  type RecipeSolverConstraints,
} from '../lib/recipeSolver';
import {
  detectCardFiducials,
  estimateSharpnessLaplacian,
  ingestWarpedCard,
  warpCardScanToCanonical,
  type FiducialDetectionResult,
  type LightingCorrectionModel,
  type PatchSample,
  type Point2D,
} from '../lib/scanAlignment';

export type InkStudioWorkerRequest =
  | {
      type: 'fit';
      requestId: number;
      inks: InkRecord[];
      observations: FitObservation[];
      extender?: InkRecord;
      outerPasses?: number;
      innerIterations?: number;
    }
  | {
      type: 'detectCard';
      requestId: number;
      rgba: Uint8ClampedArray;
      width: number;
      height: number;
      layout: CalibrationCardLayout;
      manualCorners?: [Point2D, Point2D, Point2D, Point2D];
      patchOffsets?: Record<number, { dx: number; dy: number }>;
      whiteStrength?: number;
      grayStrength?: number;
    }
  | {
      type: 'solveRecipes';
      requestId: number;
      targetHex: string;
      substrateHex: string;
      inks: InkRecord[];
      constraints: RecipeSolverConstraints;
    }
  | {
      type: 'solveProject';
      requestId: number;
      passTargets: Array<{ pass: number; hex: string }>;
      paperHex: string;
      inks: InkRecord[];
      constraints: RecipeSolverConstraints;
    }
  | {
      type: 'cancel';
      requestId: number;
    };

export type InkStudioWorkerResponse =
  | {
      type: 'progress';
      requestId: number;
      progress: number;
      stage: string;
    }
  | {
      type: 'fitted';
      requestId: number;
      report: FitReport;
    }
  | {
      type: 'cardDetected';
      requestId: number;
      detection: FiducialDetectionResult;
      sharpness: { variance: number; isBlurry: boolean; note?: string };
      warped?: { rgba: Uint8ClampedArray; width: number; height: number };
      samples?: PatchSample[];
      lighting?: LightingCorrectionModel;
      idVerifiedCount?: number;
      idTotalCheckable?: number;
    }
  | {
      type: 'recipesSolved';
      requestId: number;
      recipes: RecipeCandidate[];
    }
  | {
      type: 'projectSolved';
      requestId: number;
      plan: ProjectPassRecipe[];
    }
  | {
      type: 'error';
      requestId: number;
      message: string;
    };

const cancelledIds = new Set<number>();

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<InkStudioWorkerRequest>) => void) | null;
  postMessage: (message: InkStudioWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<InkStudioWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'cancel') {
    cancelledIds.add(msg.requestId);
    return;
  }

  try {
    if (msg.type === 'fit') {
      const report = fitInksFromObservations(msg.inks, msg.observations, {
        extender: msg.extender,
        outerPasses: msg.outerPasses,
        innerIterations: msg.innerIterations,
        shouldCancel: () => cancelledIds.has(msg.requestId),
        onProgress: (ev) => {
          workerScope.postMessage({
            type: 'progress',
            requestId: msg.requestId,
            progress: ev.progress,
            stage: ev.stage,
          });
        },
      });
      cancelledIds.delete(msg.requestId);
      workerScope.postMessage({ type: 'fitted', requestId: msg.requestId, report });
      return;
    }

    if (msg.type === 'detectCard') {
      if (cancelledIds.has(msg.requestId)) {
        cancelledIds.delete(msg.requestId);
        return;
      }
      workerScope.postMessage({
        type: 'progress',
        requestId: msg.requestId,
        progress: 0.2,
        stage: 'Checking scan sharpness & fiducials…',
      });
      const sharpness = estimateSharpnessLaplacian(msg.rgba, msg.width, msg.height);
      const detection: FiducialDetectionResult = msg.manualCorners
        ? {
            found: true,
            corners: msg.manualCorners,
            confidence: 1,
            orientationDetected: true,
            candidatesFound: 4,
            warnings: [],
          }
        : detectCardFiducials(msg.rgba, msg.width, msg.height);

      if (cancelledIds.has(msg.requestId)) {
        cancelledIds.delete(msg.requestId);
        return;
      }

      if (!detection.found || !detection.corners) {
        workerScope.postMessage({
          type: 'cardDetected',
          requestId: msg.requestId,
          detection,
          sharpness,
        });
        return;
      }

      workerScope.postMessage({
        type: 'progress',
        requestId: msg.requestId,
        progress: 0.6,
        stage: 'Correcting perspective & sampling patches…',
      });
      const warped = warpCardScanToCanonical(
        msg.rgba,
        msg.width,
        msg.height,
        msg.layout,
        detection.corners,
        1000
      );
      if (cancelledIds.has(msg.requestId)) {
        cancelledIds.delete(msg.requestId);
        return;
      }
      if (!warped) {
        workerScope.postMessage({
          type: 'cardDetected',
          requestId: msg.requestId,
          detection: {
            ...detection,
            found: false,
            warnings: [...detection.warnings, 'Corners are degenerate — drag corners apart manually.'],
          },
          sharpness,
        });
        return;
      }

      const ingested = ingestWarpedCard(warped.rgba, warped.width, warped.height, msg.layout, {
        patchOffsets: msg.patchOffsets,
        whiteStrength: msg.whiteStrength ?? 1.0,
        grayStrength: msg.grayStrength ?? 1.0,
      });

      workerScope.postMessage(
        {
          type: 'cardDetected',
          requestId: msg.requestId,
          detection,
          sharpness,
          warped: { rgba: warped.rgba, width: warped.width, height: warped.height },
          samples: ingested.samples,
          lighting: ingested.lighting,
          idVerifiedCount: ingested.idVerifiedCount,
          idTotalCheckable: ingested.idTotalCheckable,
        },
        [warped.rgba.buffer]
      );
      return;
    }

    if (msg.type === 'solveRecipes') {
      const recipes = solveInkRecipes(
        msg.targetHex,
        msg.substrateHex,
        msg.inks,
        msg.constraints
      );
      workerScope.postMessage({ type: 'recipesSolved', requestId: msg.requestId, recipes });
      return;
    }

    if (msg.type === 'solveProject') {
      const plan = solveProjectPassRecipes(
        msg.passTargets,
        msg.paperHex,
        msg.inks,
        msg.constraints
      );
      workerScope.postMessage({ type: 'projectSolved', requestId: msg.requestId, plan });
      return;
    }
  } catch (err) {
    cancelledIds.delete(msg.requestId);
    workerScope.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : 'Worker task failed unexpectedly.',
    });
  }
};
