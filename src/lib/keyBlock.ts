/**
 * Key Block Generator for Smoothed Quantized Label Maps
 *
 * Pure TypeScript module (zero DOM dependencies) that extracts every color-region
 * boundary from a smoothed quantized label map into:
 *   - Uniform black-on-white raster RGBA (`renderKeyBlockRgba`) with exact
 *     Euclidean circular stroke dilation for adjustable line thickness.
 *   - Smooth physical-mm Vector SVG (`buildKeyBlockSvg`) using lattice chain
 *     tracing, junction-preserving Chaikin smoothing, and Ramer-Douglas-Peucker
 *     simplification.
 */
import { resolvePixelLabel } from './labels';

export const MIN_KEY_BLOCK_LINE_WIDTH_PX = 1;
export const MAX_KEY_BLOCK_LINE_WIDTH_PX = 12;
export const DEFAULT_KEY_BLOCK_LINE_WIDTH_PX = 2;

export interface ComposedPreviewLabels {
  labels: Uint8Array;
  width: number;
  height: number;
  baseWidth: number;
  baseHeight: number;
  /** 2 when using 2x edge-smoothed previewIndices, 1 otherwise */
  scale: 1 | 2;
}

export interface KeyBlockRasterOptions {
  labels: Uint8Array;
  width: number;
  height: number;
  /** Scale factor of `labels` relative to 1x image pixels (1 or 2). Defaults to 1. */
  scale?: 1 | 2;
  /** Stroke thickness in 1x image pixels (clamped to 1..12). Defaults to 2. */
  lineWidthPx?: number;
  /** Mirror horizontally for direct block transfer. Defaults to false. */
  mirrored?: boolean;
}

export interface KeyBlockRasterResult {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  inkPixelCount: number;
  coveragePct: number;
}

export interface KeyBlockSvgOptions {
  labels: Uint8Array;
  width: number;
  height: number;
  /** Scale factor of `labels` relative to 1x image pixels (1 or 2). Defaults to 1. */
  scale?: 1 | 2;
  /** Physical print width in millimeters. */
  physicalWidthMm: number;
  /** Stroke thickness in 1x image pixels (clamped to 1..12). Defaults to 2. */
  lineWidthPx?: number;
  /** Mirror horizontally for direct block transfer. Defaults to false. */
  mirrored?: boolean;
  /** Smooth pixel-grid staircases with junction-preserving Chaikin subdivision. Defaults to true. */
  smoothPaths?: boolean;
}

const EDT_INF = 1e20;

export function clampKeyBlockLineWidth(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_KEY_BLOCK_LINE_WIDTH_PX;
  const clamped = Math.max(MIN_KEY_BLOCK_LINE_WIDTH_PX, Math.min(MAX_KEY_BLOCK_LINE_WIDTH_PX, px));
  return Math.round(clamped * 2) / 2;
}

/**
 * Convert a 1x-pixel key block stroke width into physical millimeters for a given
 * physical print width and 1x image width.
 */
export function keyBlockLineWidthMm(
  lineWidthPx: number,
  baseWidthPx: number,
  physicalWidthMm: number
): number {
  if (baseWidthPx <= 0 || physicalWidthMm <= 0) return 0;
  return (clampKeyBlockLineWidth(lineWidthPx) * physicalWidthMm) / baseWidthPx;
}

/**
 * Compose the smoothed preview label map (1x or 2x supersampled) with any sparse
 * 1x manual `editLayer` edits so the Key Block matches the live canvas exactly.
 */
export function composePreviewLabels(
  previewIndices: Uint8Array,
  previewWidth: number,
  previewHeight: number,
  editLayer: Uint8Array | null,
  baseWidth: number,
  baseHeight: number,
  numInks: number
): ComposedPreviewLabels {
  const is2x = previewWidth === baseWidth * 2 && previewHeight === baseHeight * 2;
  const scale: 1 | 2 = is2x ? 2 : 1;

  if (!editLayer || editLayer.length !== baseWidth * baseHeight) {
    return {
      labels: previewIndices,
      width: previewWidth,
      height: previewHeight,
      baseWidth,
      baseHeight,
      scale,
    };
  }

  const out = new Uint8Array(previewWidth * previewHeight);
  for (let y = 0; y < previewHeight; y++) {
    const by = is2x ? y >> 1 : y;
    const baseRow = by * baseWidth;
    const row = y * previewWidth;
    for (let x = 0; x < previewWidth; x++) {
      const editVal = editLayer[baseRow + (is2x ? x >> 1 : x)];
      out[row + x] = resolvePixelLabel(previewIndices[row + x], editVal, numInks);
    }
  }

  return {
    labels: out,
    width: previewWidth,
    height: previewHeight,
    baseWidth,
    baseHeight,
    scale,
  };
}

/**
 * Exact 1D squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher 2012).
 * Linear O(n), safe against all-INF inputs.
 */
function edt1d(
  f: Float32Array,
  out: Float32Array,
  n: number,
  v: Int32Array,
  z: Float32Array
): void {
  let first = -1;
  for (let q = 0; q < n; q++) {
    if (f[q] < EDT_INF) {
      first = q;
      break;
    }
  }
  if (first === -1) {
    for (let q = 0; q < n; q++) out[q] = EDT_INF;
    return;
  }

  let k = 0;
  v[0] = first;
  z[0] = -Infinity;
  z[1] = Infinity;

  for (let q = first + 1; q < n; q++) {
    const fq = f[q];
    if (fq >= EDT_INF) continue;
    let s: number;
    while (true) {
      const vk = v[k];
      s = (fq + q * q - (f[vk] + vk * vk)) / (2 * (q - vk));
      if (s <= z[k]) {
        k--;
      } else {
        break;
      }
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    out[q] = dx * dx + f[v[k]];
  }
}

/**
 * Compute a binary 0/1 mask of all color-change boundaries dilated to exact
 * uniform Euclidean thickness `lineWidthPx` (in 1x image pixels).
 */
export function computeKeyBlockMask(options: KeyBlockRasterOptions): {
  mask: Uint8Array;
  inkPixelCount: number;
} {
  const {
    labels,
    width,
    height,
    scale = 1,
    lineWidthPx = DEFAULT_KEY_BLOCK_LINE_WIDTH_PX,
    mirrored = false,
  } = options;
  const n = width * height;
  const mask = new Uint8Array(n);
  if (width <= 0 || height <= 0 || labels.length < n) {
    return { mask, inkPixelCount: 0 };
  }

  const wGrid = Math.max(1, Math.round(clampKeyBlockLineWidth(lineWidthPx) * scale));
  const useTwoSided = wGrid % 2 === 0;
  const radius = useTwoSided ? (wGrid - 2) / 2 : (wGrid - 1) / 2;

  const at = (x: number, y: number): number => {
    const mx = mirrored ? width - 1 - x : x;
    return labels[y * width + mx];
  };

  let seedCount = 0;
  if (useTwoSided) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const lbl = at(x, y);
        if (
          (x + 1 < width && at(x + 1, y) !== lbl) ||
          (x > 0 && at(x - 1, y) !== lbl) ||
          (y + 1 < height && at(x, y + 1) !== lbl) ||
          (y > 0 && at(x, y - 1) !== lbl)
        ) {
          mask[row + x] = 1;
          seedCount++;
        }
      }
    }
  } else {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const lbl = at(x, y);
        if (
          (x + 1 < width && at(x + 1, y) !== lbl) ||
          (y + 1 < height && at(x, y + 1) !== lbl)
        ) {
          mask[row + x] = 1;
          seedCount++;
        }
      }
    }
  }

  if (seedCount === 0 || radius <= 0) {
    return { mask, inkPixelCount: seedCount };
  }

  // Exact 2D squared Euclidean Distance Transform using Float32Array (2× less RAM & faster cache bandwidth)
  const maxDim = Math.max(width, height);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);
  const tmp = new Float32Array(n);

  // Vertical pass
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      f[y] = mask[y * width + x] ? 0 : EDT_INF;
    }
    edt1d(f, d, height, v, z);
    for (let y = 0; y < height; y++) {
      tmp[y * width + x] = d[y];
    }
  }

  // Horizontal pass + threshold
  const rSq = radius * radius + 1e-9;
  let inkPixelCount = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      f[x] = tmp[row + x];
    }
    edt1d(f, d, width, v, z);
    for (let x = 0; x < width; x++) {
      if (d[x] <= rSq) {
        mask[row + x] = 1;
        inkPixelCount++;
      } else {
        mask[row + x] = 0;
      }
    }
  }

  return { mask, inkPixelCount };
}

/**
 * Render uniform black-on-white Key Block RGBA pixels from a smoothed label map.
 */
export function renderKeyBlockRgba(options: KeyBlockRasterOptions): KeyBlockRasterResult {
  const { width, height } = options;
  const n = Math.max(0, width * height);
  const rgba = new Uint8ClampedArray(n * 4);
  if (n === 0) {
    return { rgba, width, height, inkPixelCount: 0, coveragePct: 0 };
  }

  const { mask, inkPixelCount } = computeKeyBlockMask(options);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const c = mask[p] ? 0 : 255;
    rgba[i] = c;
    rgba[i + 1] = c;
    rgba[i + 2] = c;
    rgba[i + 3] = 255;
  }

  return {
    rgba,
    width,
    height,
    inkPixelCount,
    coveragePct: (inkPixelCount / n) * 100,
  };
}

interface TracedChain {
  /** Interleaved [x0, y0, x1, y1, ...] in grid vertex coordinates */
  pts: number[];
  closed: boolean;
}

/**
 * Trace all label-boundary edges on the `(width + 1) x (height + 1)` lattice into
 * connected open chains (pinned at junctions/borders) and closed loops.
 */
function traceBoundaryChains(
  labels: Uint8Array,
  width: number,
  height: number,
  mirrored: boolean
): TracedChain[] {
  const vw = width + 1;
  const vh = height + 1;
  const hEdge = new Uint8Array(vh * width);
  const vEdge = new Uint8Array(height * vw);
  const degree = new Uint8Array(vh * vw);

  const at = (x: number, y: number): number => {
    const mx = mirrored ? width - 1 - x : x;
    return labels[y * width + mx];
  };

  // Horizontal cracks between row y-1 and y
  for (let y = 1; y < height; y++) {
    const hRow = y * width;
    const vRow = y * vw;
    for (let x = 0; x < width; x++) {
      if (at(x, y) !== at(x, y - 1)) {
        hEdge[hRow + x] = 1;
        degree[vRow + x]++;
        degree[vRow + x + 1]++;
      }
    }
  }

  // Vertical cracks between col x-1 and x
  for (let y = 0; y < height; y++) {
    const vRow = y * vw;
    const vRowNext = (y + 1) * vw;
    for (let x = 1; x < width; x++) {
      if (at(x, y) !== at(x - 1, y)) {
        vEdge[vRow + x] = 1;
        degree[vRow + x]++;
        degree[vRowNext + x]++;
      }
    }
  }

  // Pop any single unvisited incident edge from vertex (vx, vy)
  const takeNext = (vx: number, vy: number): [number, number] | null => {
    if (vx < width) {
      const idx = vy * width + vx;
      if (hEdge[idx]) {
        hEdge[idx] = 0;
        return [vx + 1, vy];
      }
    }
    if (vy < height) {
      const idx = vy * vw + vx;
      if (vEdge[idx]) {
        vEdge[idx] = 0;
        return [vx, vy + 1];
      }
    }
    if (vx > 0) {
      const idx = vy * width + (vx - 1);
      if (hEdge[idx]) {
        hEdge[idx] = 0;
        return [vx - 1, vy];
      }
    }
    if (vy > 0) {
      const idx = (vy - 1) * vw + vx;
      if (vEdge[idx]) {
        vEdge[idx] = 0;
        return [vx, vy - 1];
      }
    }
    return null;
  };

  const chains: TracedChain[] = [];

  // Pass 1: Walk all chains starting at junction / border vertices (degree !== 2)
  for (let vy = 0; vy < vh; vy++) {
    const vRow = vy * vw;
    for (let vx = 0; vx < vw; vx++) {
      const deg = degree[vRow + vx];
      if (deg === 0 || deg === 2) continue;

      let step = takeNext(vx, vy);
      while (step !== null) {
        const pts: number[] = [vx, vy, step[0], step[1]];
        let cx = step[0];
        let cy = step[1];
        while (degree[cy * vw + cx] === 2) {
          const next = takeNext(cx, cy);
          if (next === null) break;
          cx = next[0];
          cy = next[1];
          pts.push(cx, cy);
        }
        chains.push({ pts, closed: false });
        step = takeNext(vx, vy);
      }
    }
  }

  // Pass 2: Walk remaining pure closed loops (every vertex has degree === 2)
  for (let y = 1; y < height; y++) {
    const hRow = y * width;
    for (let x = 0; x < width; x++) {
      const idx = hRow + x;
      if (!hEdge[idx]) continue;
      hEdge[idx] = 0;

      const pts: number[] = [x, y, x + 1, y];
      let cx = x + 1;
      let cy = y;
      while (!(cx === x && cy === y)) {
        const next = takeNext(cx, cy);
        if (next === null) break;
        cx = next[0];
        cy = next[1];
        pts.push(cx, cy);
      }
      chains.push({ pts, closed: true });
    }
  }

  return chains;
}

/** Remove collinear interior points along an unsmoothed grid chain. */
function collapseCollinear(pts: number[], closed: boolean): number[] {
  const count = pts.length >> 1;
  if (count <= 2) return pts;

  const out: number[] = [];
  if (closed) {
    // Drop duplicate closing point if present
    const m =
      pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1]
        ? count - 1
        : count;
    if (m < 3) return pts;
    for (let i = 0; i < m; i++) {
      const prev = ((i - 1 + m) % m) * 2;
      const curr = i * 2;
      const next = ((i + 1) % m) * 2;
      const dx1 = pts[curr] - pts[prev];
      const dy1 = pts[curr + 1] - pts[prev + 1];
      const dx2 = pts[next] - pts[curr];
      const dy2 = pts[next + 1] - pts[curr + 1];
      if (Math.abs(dx1 * dy2 - dy1 * dx2) > 1e-9) {
        out.push(pts[curr], pts[curr + 1]);
      }
    }
    return out.length >= 6 ? out : pts.slice(0, m * 2);
  }

  out.push(pts[0], pts[1]);
  for (let i = 1; i < count - 1; i++) {
    const prev = (i - 1) * 2;
    const curr = i * 2;
    const next = (i + 1) * 2;
    const dx1 = pts[curr] - pts[prev];
    const dy1 = pts[curr + 1] - pts[prev + 1];
    const dx2 = pts[next] - pts[curr];
    const dy2 = pts[next + 1] - pts[curr + 1];
    if (Math.abs(dx1 * dy2 - dy1 * dx2) > 1e-9) {
      out.push(pts[curr], pts[curr + 1]);
    }
  }
  out.push(pts[pts.length - 2], pts[pts.length - 1]);
  return out;
}

/**
 * Chaikin corner-cutting subdivision.
 * Preserves exact endpoints on open chains so T/X junctions never open gaps.
 */
function chaikinSmooth(pts: number[], closed: boolean, iterations: number): number[] {
  let cur = pts;
  if (closed) {
    const count = cur.length >> 1;
    if (
      count > 2 &&
      cur[0] === cur[cur.length - 2] &&
      cur[1] === cur[cur.length - 1]
    ) {
      cur = cur.slice(0, cur.length - 2);
    }
  }

  for (let iter = 0; iter < iterations; iter++) {
    const m = cur.length >> 1;
    if (m < 3) break;
    const next: number[] = [];
    if (closed) {
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        const x0 = cur[i * 2];
        const y0 = cur[i * 2 + 1];
        const x1 = cur[j * 2];
        const y1 = cur[j * 2 + 1];
        next.push(
          0.75 * x0 + 0.25 * x1,
          0.75 * y0 + 0.25 * y1,
          0.25 * x0 + 0.75 * x1,
          0.25 * y0 + 0.75 * y1
        );
      }
    } else {
      // Pin start endpoint
      next.push(cur[0], cur[1]);
      for (let i = 0; i < m - 1; i++) {
        const x0 = cur[i * 2];
        const y0 = cur[i * 2 + 1];
        const x1 = cur[(i + 1) * 2];
        const y1 = cur[(i + 1) * 2 + 1];
        if (i > 0) {
          next.push(0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1);
        }
        if (i < m - 2) {
          next.push(0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1);
        }
      }
      // Pin end endpoint
      next.push(cur[(m - 1) * 2], cur[(m - 1) * 2 + 1]);
    }
    cur = next;
  }
  return cur;
}

/** Iterative Ramer-Douglas-Peucker simplification for an open polyline. */
function simplifyRdpOpen(pts: number[], epsilon: number): number[] {
  const m = pts.length >> 1;
  if (m <= 2) return pts;

  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(m);
  keep[0] = 1;
  keep[m - 1] = 1;

  const stack: number[] = [0, m - 1];
  while (stack.length > 0) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    if (end - start <= 1) continue;

    const ax = pts[start * 2];
    const ay = pts[start * 2 + 1];
    const bx = pts[end * 2];
    const by = pts[end * 2 + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    let maxDistSq = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const px = pts[i * 2];
      const py = pts[i * 2 + 1];
      let distSq: number;
      if (lenSq <= 1e-12) {
        distSq = (px - ax) * (px - ax) + (py - ay) * (py - ay);
      } else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
        const projX = ax + t * dx;
        const projY = ay + t * dy;
        distSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      }
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        maxIdx = i;
      }
    }

    if (maxDistSq > epsSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push(start, maxIdx, maxIdx, end);
    }
  }

  const out: number[] = [];
  for (let i = 0; i < m; i++) {
    if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
  }
  return out;
}

/** Simplify a closed polygon while preserving closure without seam artifacts. */
function simplifyRdpClosed(pts: number[], epsilon: number): number[] {
  const m = pts.length >> 1;
  if (m <= 3) return pts;

  // Split at the vertex farthest from vertex 0 so RDP never collapses the loop
  const x0 = pts[0];
  const y0 = pts[1];
  let farIdx = 1;
  let farDistSq = -1;
  for (let i = 1; i < m; i++) {
    const dx = pts[i * 2] - x0;
    const dy = pts[i * 2 + 1] - y0;
    const d2 = dx * dx + dy * dy;
    if (d2 > farDistSq) {
      farDistSq = d2;
      farIdx = i;
    }
  }

  const half1: number[] = [];
  for (let i = 0; i <= farIdx; i++) half1.push(pts[i * 2], pts[i * 2 + 1]);
  const half2: number[] = [];
  for (let i = farIdx; i < m; i++) half2.push(pts[i * 2], pts[i * 2 + 1]);
  half2.push(x0, y0);

  const s1 = simplifyRdpOpen(half1, epsilon);
  const s2 = simplifyRdpOpen(half2, epsilon);
  // Join without duplicating farIdx or closing vertex 0
  return [...s1.slice(0, s1.length - 2), ...s2.slice(0, s2.length - 2)];
}

/**
 * Trace every color-change boundary in a smoothed label map into a physical-mm
 * Vector SVG with uniform black stroke of exact physical thickness.
 */
export function buildKeyBlockSvg(options: KeyBlockSvgOptions): string {
  const {
    labels,
    width,
    height,
    scale = 1,
    physicalWidthMm,
    lineWidthPx = DEFAULT_KEY_BLOCK_LINE_WIDTH_PX,
    mirrored = false,
    smoothPaths = true,
  } = options;

  if (width <= 0 || height <= 0 || physicalWidthMm <= 0 || labels.length < width * height) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>';
  }

  const mmPerGridPx = physicalWidthMm / width;
  const physicalHeightMm = height * mmPerGridPx;
  const baseWidth = width / scale;
  const strokeWidthMm = Math.max(
    0.05,
    keyBlockLineWidthMm(lineWidthPx, baseWidth, physicalWidthMm)
  );
  const fmt = (v: number): string => (Math.round(v * 100) / 100).toString();

  const chains = traceBoundaryChains(labels, width, height, mirrored);
  const pathParts: string[] = [];
  const rdpEpsilon = 0.22 * scale;

  for (const chain of chains) {
    const processed = smoothPaths
      ? chain.closed
        ? simplifyRdpClosed(chaikinSmooth(chain.pts, true, 2), rdpEpsilon)
        : simplifyRdpOpen(chaikinSmooth(chain.pts, false, 2), rdpEpsilon)
      : collapseCollinear(chain.pts, chain.closed);

    const m = processed.length >> 1;
    if (m < 2) continue;

    let cmd = `M${fmt(processed[0] * mmPerGridPx)},${fmt(processed[1] * mmPerGridPx)}`;
    for (let i = 1; i < m; i++) {
      cmd += `L${fmt(processed[i * 2] * mmPerGridPx)},${fmt(processed[i * 2 + 1] * mmPerGridPx)}`;
    }
    if (chain.closed) cmd += 'Z';
    pathParts.push(cmd);
  }

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(physicalWidthMm)}mm" height="${fmt(
      physicalHeightMm
    )}mm" viewBox="0 0 ${fmt(physicalWidthMm)} ${fmt(physicalHeightMm)}">`,
    `  <rect x="0" y="0" width="${fmt(physicalWidthMm)}" height="${fmt(
      physicalHeightMm
    )}" fill="#ffffff" />`,
  ];
  if (pathParts.length > 0) {
    lines.push(
      `  <path d="${pathParts.join('')}" fill="none" stroke="#000000" stroke-width="${fmt(
        strokeWidthMm
      )}" stroke-linecap="round" stroke-linejoin="round" />`
    );
  }
  lines.push('</svg>');
  return lines.join('\n');
}
