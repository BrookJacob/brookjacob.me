/**
 * Scan Ingestion, Perspective Alignment, Quality Checks & Lighting Correction
 *
 * Pure TypeScript module (zero DOM requirement) supporting both:
 *   - Tool 1: Calibration card fiducial detection, patch ID reading, uneven lighting
 *     detection, bare-paper/gray correction, and trimmed-mean interior patch sampling.
 *   - Tool 2: Proof scan alignment (marks / sheet contour / manual 4-corner homography)
 *     and residual translation + rotation drift estimation.
 *
 * Color assumption: incoming RGBA pixels are treated as sRGB (D65) unless the caller
 * flags an embedded non-sRGB ICC profile via `detectImageIccProfile()`.
 */
import { linearToSrgb, rgbToHex, rgbToLab, srgbToLinear } from './colorMath';
import {
  decodePatchIdBits,
  type CalibrationCardLayout,
  type CardPatch,
} from './calibrationCard';

export interface Point2D {
  x: number;
  y: number;
}

/** Row-major 3x3 homography matrix `[h0..h8]` mapping (x, y, 1) -> (x', y', w). */
export type HomographyMatrix = [
  number, number, number,
  number, number, number,
  number, number, number,
];

/**
 * Solve A * x = b using Gaussian elimination with partial pivoting.
 * Mutates copies only; returns null for singular/ill-conditioned matrices.
 */
export function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > pivotAbs) {
        pivotAbs = v;
        pivotRow = r;
      }
    }
    if (pivotAbs < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const diag = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= diag;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Compute exact 4-point projective homography mapping `src[i] -> dst[i]`.
 * Points must be ordered consistently (e.g., TL, TR, BR, BL).
 */
export function computeHomography(
  src: ReadonlyArray<Point2D>,
  dst: ReadonlyArray<Point2D>
): HomographyMatrix | null {
  if (src.length < 4 || dst.length < 4) return null;
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const sol = solveLinearSystem(A, b);
  if (!sol) return null;
  return [sol[0], sol[1], sol[2], sol[3], sol[4], sol[5], sol[6], sol[7], 1];
}

export function applyHomography(H: HomographyMatrix, x: number, y: number): Point2D {
  const denom = H[6] * x + H[7] * y + H[8];
  if (Math.abs(denom) < 1e-12) return { x: 0, y: 0 };
  return {
    x: (H[0] * x + H[1] * y + H[2]) / denom,
    y: (H[3] * x + H[4] * y + H[5]) / denom,
  };
}

/**
 * Warp source RGBA image into a destination buffer via bilinear sampling using dst -> src homography.
 */
export function warpRgbaHomography(
  srcRgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  dstToSrc: HomographyMatrix,
  fillRgb: [number, number, number] = [250, 248, 245]
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = dstToSrc;

  for (let y = 0; y < dstH; y++) {
    const rowOff = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      const denom = h6 * x + h7 * y + h8;
      const oi = rowOff + x * 4;
      if (Math.abs(denom) < 1e-9) {
        out[oi] = fillRgb[0];
        out[oi + 1] = fillRgb[1];
        out[oi + 2] = fillRgb[2];
        out[oi + 3] = 255;
        continue;
      }
      const sx = (h0 * x + h1 * y + h2) / denom;
      const sy = (h3 * x + h4 * y + h5) / denom;

      if (sx < 0 || sy < 0 || sx >= srcW - 1 || sy >= srcH - 1) {
        out[oi] = fillRgb[0];
        out[oi + 1] = fillRgb[1];
        out[oi + 2] = fillRgb[2];
        out[oi + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcW * 4;
      const i11 = i01 + 4;

      out[oi] = Math.round(
        srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11
      );
      out[oi + 1] = Math.round(
        srcRgba[i00 + 1] * w00 +
          srcRgba[i10 + 1] * w10 +
          srcRgba[i01 + 1] * w01 +
          srcRgba[i11 + 1] * w11
      );
      out[oi + 2] = Math.round(
        srcRgba[i00 + 2] * w00 +
          srcRgba[i10 + 2] * w10 +
          srcRgba[i01 + 2] * w01 +
          srcRgba[i11 + 2] * w11
      );
      out[oi + 3] = 255;
    }
  }
  return out;
}

/**
 * Inspect PNG/JPEG raw file bytes for embedded non-sRGB ICC profile chunks.
 * Browser canvas decoding usually converts profiles to sRGB, so we flag this transparently.
 */
export function detectImageIccProfile(bytes: Uint8Array): {
  hasEmbeddedProfile: boolean;
  isLikelySrgb: boolean;
  note?: string;
} {
  if (bytes.length < 16) return { hasEmbeddedProfile: false, isLikelySrgb: true };

  // PNG signature check
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
    let offset = 8;
    let foundSrgbChunk = false;
    while (offset + 12 <= bytes.length) {
      const len =
        ((bytes[offset] << 24) |
          (bytes[offset + 1] << 16) |
          (bytes[offset + 2] << 8) |
          bytes[offset + 3]) >>>
        0;
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      if (type === 'sRGB') foundSrgbChunk = true;
      if (type === 'iCCP') {
        const end = Math.min(bytes.length, offset + 8 + Math.min(len, 64));
        let name = '';
        for (let i = offset + 8; i < end && bytes[i] !== 0; i++) {
          name += String.fromCharCode(bytes[i]);
        }
        const looksSrgb = /srgb/i.test(name);
        return {
          hasEmbeddedProfile: true,
          isLikelySrgb: looksSrgb,
          note: looksSrgb
            ? `Embedded sRGB ICC profile ("${name}").`
            : `Embedded ICC profile "${name || 'custom'}" detected. Browser decoding maps this into sRGB — verify scanner color management if accuracy drifts.`,
        };
      }
      if (type === 'IEND') break;
      offset += 12 + len;
    }
    return {
      hasEmbeddedProfile: foundSrgbChunk,
      isLikelySrgb: true,
      note: foundSrgbChunk ? 'Tagged sRGB PNG.' : undefined,
    };
  }

  // JPEG APP2 ICC_PROFILE check
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (marker === 0xe2 && segLen > 16) {
        const tag = String.fromCharCode(
          ...Array.from(bytes.slice(offset + 4, Math.min(bytes.length, offset + 15)))
        );
        if (tag === 'ICC_PROFILE') {
          return {
            hasEmbeddedProfile: true,
            isLikelySrgb: false,
            note: 'JPEG contains an embedded ICC profile. Colors are assumed to be decoded to sRGB (D65); export scans as sRGB for best accuracy.',
          };
        }
      }
      offset += 2 + segLen;
    }
  }

  return { hasEmbeddedProfile: false, isLikelySrgb: true };
}

/**
 * Estimate scan sharpness using variance of the 4-neighbor Laplacian on luma.
 * Higher values indicate crisper edges; very low values indicate blur/defocus.
 */
export function estimateSharpnessLaplacian(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): { variance: number; isBlurry: boolean; note?: string } {
  const step = Math.max(1, Math.floor(Math.max(width, height) / 480));
  const sw = Math.floor(width / step);
  const sh = Math.floor(height / step);
  if (sw < 10 || sh < 10) return { variance: 0, isBlurry: false };

  const luma = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const sy = y * step;
    for (let x = 0; x < sw; x++) {
      const i = (sy * width + x * step) * 4;
      luma[y * sw + x] = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    }
  }

  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < sh - 1; y++) {
    const row = y * sw;
    for (let x = 1; x < sw - 1; x++) {
      const p = row + x;
      const lap = luma[p - 1] + luma[p + 1] + luma[p - sw] + luma[p + sw] - 4 * luma[p];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }

  const mean = sum / Math.max(1, count);
  const variance = sumSq / Math.max(1, count) - mean * mean;
  const isBlurry = variance < 35;
  return {
    variance: Math.round(variance * 10) / 10,
    isBlurry,
    note: isBlurry
      ? 'Image appears soft or out of focus (low edge sharpness). Refocus camera or lay the print flat on a flatbed scanner.'
      : undefined,
  };
}

export interface FiducialDetectionResult {
  found: boolean;
  /** Ordered [TL, TR, BR, BL] in source pixel coordinates */
  corners: [Point2D, Point2D, Point2D, Point2D] | null;
  confidence: number;
  orientationDetected: boolean;
  candidatesFound: number;
  warnings: string[];
}

interface BlobInfo {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
  cx: number;
  cy: number;
  fillRatio: number;
  innerCoreRatio: number;
}

/**
 * Downsample RGBA to a compact grayscale buffer (max edge <= maxDim) for fast CV detection.
 */
function downsampleLuma(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  maxDim = 760
): { luma: Uint8Array; w: number; h: number; scaleX: number; scaleY: number } {
  const longest = Math.max(width, height);
  const scale = longest > maxDim ? maxDim / longest : 1;
  const w = Math.max(32, Math.round(width * scale));
  const h = Math.max(32, Math.round(height * scale));
  const luma = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    const sRow = sy * width;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale));
      const i = (sRow + sx) * 4;
      luma[y * w + x] = Math.round(
        0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]
      );
    }
  }
  return { luma, w, h, scaleX: width / w, scaleY: height / h };
}

/**
 * Adaptive threshold using a 2D summed-area table (handles strong uneven lighting gradients).
 */
function adaptiveThresholdDarkMask(luma: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const stride = w + 1;
  const sat = new Float64Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const lRow = y * w;
    const sRow = (y + 1) * stride;
    const pRow = y * stride;
    for (let x = 0; x < w; x++) {
      rowSum += luma[lRow + x];
      sat[sRow + x + 1] = sat[pRow + x + 1] + rowSum;
    }
  }

  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        sat[(y1 + 1) * stride + (x1 + 1)] -
        sat[y0 * stride + (x1 + 1)] -
        sat[(y1 + 1) * stride + x0] +
        sat[y0 * stride + x0];
      const localMean = sum / area;
      const val = luma[y * w + x];
      if (val < Math.min(135, localMean * 0.68) && localMean - val > 22) {
        mask[y * w + x] = 1;
      }
    }
  }
  return mask;
}

/**
 * Detect the 4 concentric-square fiducial registration marks printed on a calibration card.
 * Resolves TL / TR / BR / BL orientation automatically using the solid-large TL center square.
 */
export function detectCardFiducials(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): FiducialDetectionResult {
  const warnings: string[] = [];
  const { luma, w, h, scaleX, scaleY } = downsampleLuma(rgba, width, height, 720);
  const windowRadius = Math.max(12, Math.round(Math.min(w, h) * 0.045));
  const dark = adaptiveThresholdDarkMask(luma, w, h, windowRadius);

  const totalPixels = w * h;
  const minBlobArea = Math.max(30, totalPixels * 0.00018);
  const maxBlobArea = totalPixels * 0.055;

  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const candidates: BlobInfo[] = [];

  for (let p = 0; p < totalPixels; p++) {
    if (!dark[p] || visited[p]) continue;
    visited[p] = 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = p;

    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const curr = queue[head++];
      const y = (curr / w) | 0;
      const x = curr - y * w;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (x > 0 && dark[curr - 1] && !visited[curr - 1]) {
        visited[curr - 1] = 1;
        queue[tail++] = curr - 1;
      }
      if (x < w - 1 && dark[curr + 1] && !visited[curr + 1]) {
        visited[curr + 1] = 1;
        queue[tail++] = curr + 1;
      }
      if (y > 0 && dark[curr - w] && !visited[curr - w]) {
        visited[curr - w] = 1;
        queue[tail++] = curr - w;
      }
      if (y < h - 1 && dark[curr + w] && !visited[curr + w]) {
        visited[curr + w] = 1;
        queue[tail++] = curr + w;
      }
    }

    const area = tail;
    if (area < minBlobArea || area > maxBlobArea) continue;

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const aspect = bw / Math.max(1, bh);
    if (aspect < 0.6 || aspect > 1.65) continue;

    const boxArea = bw * bh;
    const fillRatio = area / boxArea;
    // Outer square ring alone fills ~45-62% of its bounding box
    if (fillRatio < 0.25 || fillRatio > 0.85) continue;

    // Inspect center region (middle 55%): fiducials have a WHITE moat + DARK inner shape!
    const ix0 = minX + Math.round(bw * 0.2);
    const ix1 = maxX - Math.round(bw * 0.2);
    const iy0 = minY + Math.round(bh * 0.2);
    const iy1 = maxY - Math.round(bh * 0.2);
    if (ix1 <= ix0 || iy1 <= iy0) continue;

    let innerDark = 0;
    let innerTotal = 0;
    for (let y = iy0; y <= iy1; y++) {
      for (let x = ix0; x <= ix1; x++) {
        innerDark += dark[y * w + x];
        innerTotal++;
      }
    }
    const innerRatio = innerDark / Math.max(1, innerTotal);
    // Reject solid squares (innerRatio > 0.82) and empty hollow boxes (innerRatio < 0.08)
    if (innerRatio < 0.08 || innerRatio > 0.82) continue;

    candidates.push({
      minX,
      minY,
      maxX,
      maxY,
      area,
      cx: sumX / area,
      cy: sumY / area,
      fillRatio,
      innerCoreRatio: innerRatio,
    });
  }

  if (candidates.length < 4) {
    return {
      found: false,
      corners: null,
      confidence: 0,
      orientationDetected: false,
      candidatesFound: candidates.length,
      warnings: [
        `Only found ${candidates.length} of 4 corner registration marks. Ensure all 4 corner targets are visible and evenly lit, or drag the 4 corners manually.`,
      ],
    };
  }

  // Pick the 4 extreme corner blobs maximizing distance from page center / diagonal projections
  const pickBest = (scoreFn: (b: BlobInfo) => number, exclude: Set<BlobInfo>): BlobInfo => {
    let best = candidates.find((c) => !exclude.has(c)) ?? candidates[0];
    let bestScore = -Infinity;
    for (const c of candidates) {
      if (exclude.has(c)) continue;
      const s = scoreFn(c);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    return best;
  };

  const chosen = new Set<BlobInfo>();
  const tlApprox = pickBest((b) => -b.cx - b.cy, chosen);
  chosen.add(tlApprox);
  const trApprox = pickBest((b) => b.cx - b.cy, chosen);
  chosen.add(trApprox);
  const brApprox = pickBest((b) => b.cx + b.cy, chosen);
  chosen.add(brApprox);
  const blApprox = pickBest((b) => -b.cx + b.cy, chosen);
  chosen.add(blApprox);

  const quad = [tlApprox, trApprox, brApprox, blApprox];
  // Compute signed shoelace area to reject collinear/degenerate selections
  let twiceArea = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    twiceArea += a.cx * b.cy - b.cx * a.cy;
  }
  const quadArea = Math.abs(twiceArea) / 2;
  if (quadArea < totalPixels * 0.15) {
    return {
      found: false,
      corners: null,
      confidence: 0.15,
      orientationDetected: false,
      candidatesFound: candidates.length,
      warnings: [
        'Detected marks do not span the card reliably. Crop closer to the card or adjust the 4 corner markers manually.',
      ],
    };
  }

  // Identify the top-left orientation mark (solid-large inner square => highest innerCoreRatio!)
  let tlIdx = 0;
  let maxCore = -1;
  let secondCore = -1;
  for (let i = 0; i < 4; i++) {
    if (quad[i].innerCoreRatio > maxCore) {
      secondCore = maxCore;
      maxCore = quad[i].innerCoreRatio;
      tlIdx = i;
    } else if (quad[i].innerCoreRatio > secondCore) {
      secondCore = quad[i].innerCoreRatio;
    }
  }
  const orientationDetected = maxCore - secondCore > 0.08;
  if (!orientationDetected) {
    warnings.push('Corner orientation mark contrast was low — double-check rotation before fitting.');
  }

  const rotated = orientationDetected
    ? [quad[tlIdx], quad[(tlIdx + 1) % 4], quad[(tlIdx + 2) % 4], quad[(tlIdx + 3) % 4]]
    : quad;

  // Map back to full-resolution source pixel coordinates
  const corners = rotated.map((b) => ({
    x: (b.cx + 0.5) * scaleX,
    y: (b.cy + 0.5) * scaleY,
  })) as [Point2D, Point2D, Point2D, Point2D];

  const confidence = Math.min(1, 0.55 + (orientationDetected ? 0.35 : 0.1) + (candidates.length === 4 ? 0.1 : 0));
  return {
    found: true,
    corners,
    confidence,
    orientationDetected,
    candidatesFound: candidates.length,
    warnings,
  };
}

/**
 * Fallback proof-sheet quad detection: finds the largest bright paper rectangle
 * against a darker tabletop/scanner lid when no fiducial marks are present.
 */
export function detectPaperSheetBounds(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Point2D[] | null {
  const { luma, w, h, scaleX, scaleY } = downsampleLuma(rgba, width, height, 420);
  // Estimate outer border background luminance
  let borderSum = 0;
  let borderCount = 0;
  for (let x = 0; x < w; x++) {
    borderSum += luma[x] + luma[(h - 1) * w + x];
    borderCount += 2;
  }
  for (let y = 0; y < h; y++) {
    borderSum += luma[y * w] + luma[y * w + w - 1];
    borderCount += 2;
  }
  const bgLuma = borderSum / Math.max(1, borderCount);
  const threshold = Math.min(235, Math.max(bgLuma + 28, 155));

  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  let brightCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (luma[y * w + x] >= threshold) {
        brightCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (brightCount < w * h * 0.25 || maxX <= minX + 10 || maxY <= minY + 10) {
    return null;
  }

  return [
    { x: minX * scaleX, y: minY * scaleY },
    { x: maxX * scaleX, y: minY * scaleY },
    { x: maxX * scaleX, y: maxY * scaleY },
    { x: minX * scaleX, y: maxY * scaleY },
  ];
}

export interface LightingCorrectionModel {
  /** Linear plane coefficients [a, b, c] for each RGB channel: field(u, v) = a + b*u + c*v where u,v in [0,1] */
  planes: [[number, number, number], [number, number, number], [number, number, number]];
  /** Target linear paper reflectance (default ~ warm rag #faf8f5) */
  targetPaperLinear: [number, number, number];
  /** Average measured bare-paper RGB (0..255) before correction */
  measuredWhiteRgb: [number, number, number];
  /** Optional gray-reference gamma exponent (1.0 = no tone-curve shift) */
  grayGamma: number;
  /** Measured neutral gray RGB (0..255) if present */
  measuredGrayRgb?: [number, number, number];
  /** Illumination uniformity status */
  uniformityStatus: 'ok' | 'warn' | 'reject';
  maxSpreadPercent: number;
  warning?: string;
}

/**
 * Fit an illumination/white-point correction field from sampled bare-paper reference patches
 * and optional neutral gray reference patch.
 */
export function fitLightingCorrectionModel(
  paperSamples: ReadonlyArray<{ u: number; v: number; rgb: [number, number, number] }>,
  targetPaperHex = '#faf8f5',
  graySampleRgb?: [number, number, number]
): LightingCorrectionModel {
  const clean = targetPaperHex.replace('#', '');
  const tn = parseInt(clean.length === 6 ? clean : 'faf8f5', 16);
  const targetPaperLinear: [number, number, number] = [
    srgbToLinear(((tn >> 16) & 255) / 255),
    srgbToLinear(((tn >> 8) & 255) / 255),
    srgbToLinear((tn & 255) / 255),
  ];

  if (paperSamples.length === 0) {
    return {
      planes: [
        [targetPaperLinear[0], 0, 0],
        [targetPaperLinear[1], 0, 0],
        [targetPaperLinear[2], 0, 0],
      ],
      targetPaperLinear,
      measuredWhiteRgb: [250, 248, 245],
      grayGamma: 1,
      uniformityStatus: 'warn',
      maxSpreadPercent: 0,
      warning: 'No bare-paper reference patches sampled — skipping automatic white-point correction.',
    };
  }

  let avgR = 0;
  let avgG = 0;
  let avgB = 0;
  let minLum = Infinity;
  let maxLum = -Infinity;

  const linSamples = paperSamples.map((s) => {
    avgR += s.rgb[0];
    avgG += s.rgb[1];
    avgB += s.rgb[2];
    const lr = srgbToLinear(s.rgb[0] / 255);
    const lg = srgbToLinear(s.rgb[1] / 255);
    const lb = srgbToLinear(s.rgb[2] / 255);
    const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
    return { u: s.u, v: s.v, lin: [lr, lg, lb] as [number, number, number] };
  });

  const n = paperSamples.length;
  const measuredWhiteRgb: [number, number, number] = [
    Math.round(avgR / n),
    Math.round(avgG / n),
    Math.round(avgB / n),
  ];
  const spreadPct = maxLum > 1e-6 ? ((maxLum - minLum) / maxLum) * 100 : 0;

  let uniformityStatus: 'ok' | 'warn' | 'reject' = 'ok';
  let warning: string | undefined;
  if (spreadPct > 35) {
    uniformityStatus = 'reject';
    warning = `Severe uneven lighting across bare-paper patches (${spreadPct.toFixed(0)}% drop). Rescan flat or photograph under diffuse even light.`;
  } else if (spreadPct > 12) {
    uniformityStatus = 'warn';
    warning = `Uneven lighting detected (${spreadPct.toFixed(0)}% variation). Applying linear illumination flattening — inspect corrected preview carefully.`;
  }

  const fitPlaneChannel = (ch: 0 | 1 | 2): [number, number, number] => {
    const meanVal = linSamples.reduce((acc, s) => acc + s.lin[ch], 0) / n;
    if (n === 1) return [Math.max(0.05, meanVal), 0, 0];
    if (n === 2) {
      const du = linSamples[1].u - linSamples[0].u;
      if (Math.abs(du) > 0.15) {
        const slope = (linSamples[1].lin[ch] - linSamples[0].lin[ch]) / du;
        const clampedSlope = Math.max(-0.5, Math.min(0.5, slope));
        const a = linSamples[0].lin[ch] - clampedSlope * linSamples[0].u;
        return [Math.max(0.05, a), clampedSlope, 0];
      }
      return [Math.max(0.05, meanVal), 0, 0];
    }

    // Least-squares plane fit: sum [1, u, v]^T [1, u, v] * [a, b, c]^T = sum [1, u, v]^T * y
    const M = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const rhs = [0, 0, 0];
    for (const s of linSamples) {
      const vec = [1, s.u, s.v];
      for (let i = 0; i < 3; i++) {
        rhs[i] += vec[i] * s.lin[ch];
        for (let j = 0; j < 3; j++) {
          M[i][j] += vec[i] * vec[j];
        }
      }
    }
    // Tiny ridge regularization to avoid blow-up if paper samples are nearly collinear
    M[1][1] += 1e-4;
    M[2][2] += 1e-4;
    const sol = solveLinearSystem(M, rhs);
    if (!sol) return [Math.max(0.05, meanVal), 0, 0];
    return [sol[0], Math.max(-0.6, Math.min(0.6, sol[1])), Math.max(-0.6, Math.min(0.6, sol[2]))];
  };

  const planes: [[number, number, number], [number, number, number], [number, number, number]] = [
    fitPlaneChannel(0),
    fitPlaneChannel(1),
    fitPlaneChannel(2),
  ];

  // Optional neutral 50% gray gamma check (target sRGB ~128 => linear ~0.2159)
  let grayGamma = 1.0;
  if (graySampleRgb) {
    const gr = srgbToLinear(graySampleRgb[0] / 255);
    const gg = srgbToLinear(graySampleRgb[1] / 255);
    const gb = srgbToLinear(graySampleRgb[2] / 255);
    // Normalize gray relative to average paper plane at center (0.5, 0.5)
    const pwR = Math.max(0.05, planes[0][0] + planes[0][1] * 0.5 + planes[0][2] * 0.5);
    const pwG = Math.max(0.05, planes[1][0] + planes[1][1] * 0.5 + planes[1][2] * 0.5);
    const pwB = Math.max(0.05, planes[2][0] + planes[2][1] * 0.5 + planes[2][2] * 0.5);
    const measGrayY =
      0.2126 * Math.min(0.95, (gr * targetPaperLinear[0]) / pwR) +
      0.7152 * Math.min(0.95, (gg * targetPaperLinear[1]) / pwG) +
      0.0722 * Math.min(0.95, (gb * targetPaperLinear[2]) / pwB);
    if (measGrayY > 0.03 && measGrayY < 0.85) {
      const targetGrayY = srgbToLinear(128 / 255); // ~0.2159
      grayGamma = Math.max(0.55, Math.min(1.85, Math.log(targetGrayY) / Math.log(measGrayY)));
    }
  }

  return {
    planes,
    targetPaperLinear,
    measuredWhiteRgb,
    grayGamma,
    measuredGrayRgb: graySampleRgb,
    uniformityStatus,
    maxSpreadPercent: Math.round(spreadPct * 10) / 10,
    warning,
  };
}

/**
 * Correct a single sRGB triple at normalized coordinates (u, v) in [0, 1].
 */
export function applyLightingCorrectionToRgb(
  rgb: [number, number, number],
  u: number,
  v: number,
  model: LightingCorrectionModel,
  whiteStrength = 1.0,
  grayStrength = 1.0
): [number, number, number] {
  const ws = Math.max(0, Math.min(1, whiteStrength));
  const gs = Math.max(0, Math.min(1, grayStrength));
  const gamma = 1 + (model.grayGamma - 1) * gs;

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const rawLin = srgbToLinear(rgb[c] / 255);
    const localWhite = Math.max(0.08, model.planes[c][0] + model.planes[c][1] * u + model.planes[c][2] * v);
    const gain = Math.max(0.4, Math.min(2.4, model.targetPaperLinear[c] / localWhite));
    const balanced = rawLin * (1 + (gain - 1) * ws);
    const clamped = Math.max(0, Math.min(1, balanced));
    const toneAdjusted = Math.abs(gamma - 1) > 0.005 ? Math.pow(clamped, gamma) : clamped;
    out[c] = Math.min(255, Math.max(0, Math.round(linearToSrgb(toneAdjusted) * 255)));
  }
  return out;
}

/**
 * Apply the lighting & gray correction model across an entire warped RGBA buffer.
 */
export function applyLightingCorrectionToRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  model: LightingCorrectionModel,
  whiteStrength = 1.0,
  grayStrength = 1.0
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const denomX = Math.max(1, width - 1);
  const denomY = Math.max(1, height - 1);

  for (let y = 0; y < height; y++) {
    const v = y / denomY;
    for (let x = 0; x < width; x++) {
      const u = x / denomX;
      const i = (y * width + x) * 4;
      const [r, g, b] = applyLightingCorrectionToRgb(
        [rgba[i], rgba[i + 1], rgba[i + 2]],
        u,
        v,
        model,
        whiteStrength,
        grayStrength
      );
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = 255;
    }
  }
  return out;
}

export interface PatchSample {
  patch: CardPatch;
  rawRgb: [number, number, number];
  correctedRgb: [number, number, number];
  correctedHex: string;
  lab: [number, number, number];
  /** RGB standard deviation inside the sampled interior (mottling indicator) */
  stdDev: number;
  idDecoded: number | null;
  idVerified: boolean | null;
  offsetMm: { dx: number; dy: number };
}

function sampleRegionTrimmedMean(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { rgb: [number, number, number]; stdDev: number } {
  const ix0 = Math.max(0, Math.floor(x0));
  const iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(width - 1, Math.floor(x1));
  const iy1 = Math.min(height - 1, Math.floor(y1));

  const samples: Array<{ r: number; g: number; b: number; luma: number }> = [];
  const stepX = Math.max(1, Math.floor((ix1 - ix0) / 24));
  const stepY = Math.max(1, Math.floor((iy1 - iy0) / 24));

  for (let y = iy0; y <= iy1; y += stepY) {
    for (let x = ix0; x <= ix1; x += stepX) {
      const i = (y * width + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      samples.push({ r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b });
    }
  }

  if (samples.length === 0) return { rgb: [128, 128, 128], stdDev: 0 };

  samples.sort((a, b) => a.luma - b.luma);
  const trim = Math.floor(samples.length * 0.1);
  const core = samples.slice(trim, Math.max(trim + 1, samples.length - trim));

  let sr = 0;
  let sg = 0;
  let sb = 0;
  for (const s of core) {
    sr += s.r;
    sg += s.g;
    sb += s.b;
  }
  const mr = sr / core.length;
  const mg = sg / core.length;
  const mb = sb / core.length;

  let varSum = 0;
  for (const s of core) {
    const dr = s.r - mr;
    const dg = s.g - mg;
    const db = s.b - mb;
    varSum += dr * dr + dg * dg + db * db;
  }

  return {
    rgb: [Math.round(mr), Math.round(mg), Math.round(mb)],
    stdDev: Math.round(Math.sqrt(varSum / (core.length * 3)) * 10) / 10,
  };
}

function readPatchIdBar(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  patch: CardPatch,
  pxPerMm: number,
  dxMm: number,
  dyMm: number
): number | null {
  const barW = Math.min(patch.wMm * 0.8, 12);
  const bitW = barW / 8;
  const barX = patch.xMm + dxMm + (patch.wMm - barW) / 2;
  const barY = patch.yMm + dyMm - 1.0; // vertical midpoint of the 1.0mm tall bar
  const bits: number[] = [];

  for (let b = 0; b < 8; b++) {
    const px = Math.round((barX + (b + 0.5) * bitW) * pxPerMm);
    const py = Math.round(barY * pxPerMm);
    if (px < 0 || py < 0 || px >= width || py >= height) return null;
    const i = (py * width + px) * 4;
    const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    bits.push(luma < 120 ? 1 : 0);
  }
  return decodePatchIdBits(bits);
}

/**
 * Sample every patch interior (central 50% × 50% excluding edges) from a warped card buffer,
 * fit the illumination/white-point model from the bare-paper & gray references, and return
 * both raw and corrected patch measurements plus micro-ID verification.
 */
export function ingestWarpedCard(
  warpedRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  layout: CalibrationCardLayout,
  options: {
    patchOffsets?: Record<number, { dx: number; dy: number }>;
    whiteStrength?: number;
    grayStrength?: number;
  } = {}
): {
  samples: PatchSample[];
  lighting: LightingCorrectionModel;
  idVerifiedCount: number;
  idTotalCheckable: number;
} {
  const pxPerMm = width / layout.widthMm;
  const offsets = options.patchOffsets ?? {};
  const whiteStrength = options.whiteStrength ?? 1.0;
  const grayStrength = options.grayStrength ?? 1.0;

  // Pass 1: raw trimmed-mean sampling
  const rawSamples = layout.patches.map((patch) => {
    const off = offsets[patch.patchNumber] ?? { dx: 0, dy: 0 };
    const cx = (patch.xMm + off.dx + patch.wMm / 2) * pxPerMm;
    const cy = (patch.yMm + off.dy + patch.hMm / 2) * pxPerMm;
    const halfCoreW = patch.wMm * 0.25 * pxPerMm;
    const halfCoreH = patch.hMm * 0.25 * pxPerMm;
    const { rgb, stdDev } = sampleRegionTrimmedMean(
      warpedRgba,
      width,
      height,
      cx - halfCoreW,
      cy - halfCoreH,
      cx + halfCoreW,
      cy + halfCoreH
    );
    const idDecoded = layout.carveFriendly
      ? null
      : readPatchIdBar(warpedRgba, width, height, patch, pxPerMm, off.dx, off.dy);
    return { patch, rawRgb: rgb, stdDev, idDecoded, offsetMm: off };
  });

  // Pass 2: fit lighting correction from bare-paper patches + optional neutral gray ref
  const paperRefs = rawSamples
    .filter((s) => s.patch.kind === 'paper')
    .map((s) => ({
      u: (s.patch.xMm + s.offsetMm.dx + s.patch.wMm / 2) / layout.widthMm,
      v: (s.patch.yMm + s.offsetMm.dy + s.patch.hMm / 2) / layout.heightMm,
      rgb: s.rawRgb,
    }));
  const grayRef = rawSamples.find((s) => s.patch.kind === 'gray-ref')?.rawRgb;
  const lighting = fitLightingCorrectionModel(paperRefs, layout.paperHex, grayRef);

  // Pass 3: apply lighting & gray correction per patch
  let idVerifiedCount = 0;
  let idTotalCheckable = 0;
  const samples: PatchSample[] = rawSamples.map((s) => {
    const u = (s.patch.xMm + s.offsetMm.dx + s.patch.wMm / 2) / layout.widthMm;
    const v = (s.patch.yMm + s.offsetMm.dy + s.patch.hMm / 2) / layout.heightMm;
    const correctedRgb = applyLightingCorrectionToRgb(
      s.rawRgb,
      u,
      v,
      lighting,
      whiteStrength,
      grayStrength
    );
    const idVerified = layout.carveFriendly
      ? null
      : s.idDecoded === s.patch.patchNumber;
    if (idVerified !== null) {
      idTotalCheckable++;
      if (idVerified) idVerifiedCount++;
    }
    return {
      patch: s.patch,
      rawRgb: s.rawRgb,
      correctedRgb,
      correctedHex: rgbToHex(correctedRgb[0], correctedRgb[1], correctedRgb[2]),
      lab: rgbToLab(correctedRgb[0], correctedRgb[1], correctedRgb[2]),
      stdDev: s.stdDev,
      idDecoded: s.idDecoded,
      idVerified,
      offsetMm: s.offsetMm,
    };
  });

  return { samples, lighting, idVerifiedCount, idTotalCheckable };
}

/**
 * Warp a scanned card directly into a canonical pixel buffer using detected corner centers
 * matched to the layout's known fiducial centers (in mm).
 */
export function warpCardScanToCanonical(
  srcRgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  layout: CalibrationCardLayout,
  detectedCorners: [Point2D, Point2D, Point2D, Point2D],
  dstMaxDim = 1100
): { rgba: Uint8ClampedArray; width: number; height: number; homography: HomographyMatrix } | null {
  const aspect = layout.widthMm / layout.heightMm;
  const dstW = aspect >= 1 ? dstMaxDim : Math.max(240, Math.round(dstMaxDim * aspect));
  const dstH = aspect >= 1 ? Math.max(240, Math.round(dstMaxDim / aspect)) : dstMaxDim;
  const pxPerMmX = dstW / layout.widthMm;
  const pxPerMmY = dstH / layout.heightMm;

  const dstMarkPts: Point2D[] = layout.marks.map((m) => ({
    x: m.cxMm * pxPerMmX,
    y: m.cyMm * pxPerMmY,
  }));

  // Map canonical dst pixel -> source scan pixel for inverse warping
  const dstToSrc = computeHomography(dstMarkPts, detectedCorners);
  if (!dstToSrc) return null;

  const rgba = warpRgbaHomography(srcRgba, srcW, srcH, dstW, dstH, dstToSrc);
  return { rgba, width: dstW, height: dstH, homography: dstToSrc };
}
