import { labDistSq, rgbToLab } from './colorMath';
import { ciede2000, type RgbColor } from './color';

export interface DirtyRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface StrokeRecorder {
  /** Map from pixel index -> original editLayer value before stroke began */
  originalValues: Map<number, number>;
  /** Target editLayer value being painted (0 = restore, otherwise inkIndex + 1) */
  newValue: number;
}

export interface EdgeAwareContext {
  /** Source RGBA pixels (width * height * 4) */
  sourceRgba: Uint8ClampedArray;
  /** CIELAB triple of the pixel where the stroke started */
  seedLab: [number, number, number];
  /** Squared CIELAB tolerance (e.g. 18^2 = 324) */
  toleranceSq: number;
}

/** Sentinel label value representing bare unprinted paper (Step 0 highlight cut). */
export const PAPER_LABEL = 255;
/** Sentinel editLayer value representing bare unprinted paper (Step 0 highlight cut). */
export const PAPER_EDIT_VALUE = 255;

/**
 * Resolve a single pixel's effective label from baseLabels + editLayer.
 * Returns `PAPER_LABEL` (255) for carved-to-paper pixels, otherwise `0..numInks-1`.
 */
export const resolvePixelLabel = (
  baseLabel: number,
  editVal: number,
  numInks: number
): number => {
  if (editVal === PAPER_EDIT_VALUE) return PAPER_LABEL;
  if (editVal > 0) {
    const idx = editVal - 1;
    return idx < numInks ? idx : baseLabel;
  }
  return baseLabel;
};

/**
 * Compute the editLayer value for stepping a pixel back one pass in the reduction stack
 * (revealing the previous pass, or bare Paper when stepping back from Pass 1).
 * Returns `null` if the pixel is already bare paper or not visible at `maxVisiblePassIndex`
 * in non-cumulative mode.
 */
export const stepBackLabelToEditValue = (
  currentLabel: number,
  maxVisiblePassIndex: number,
  isCumulativeMode: boolean
): number | null => {
  if (currentLabel === PAPER_LABEL) return null;
  if (!isCumulativeMode) {
    if (currentLabel > maxVisiblePassIndex) return null;
    const prev = currentLabel - 1;
    return prev >= 0 ? prev + 1 : PAPER_EDIT_VALUE;
  }
  const visiblePass = Math.min(currentLabel, maxVisiblePassIndex);
  const prev = visiblePass - 1;
  return prev >= 0 ? prev + 1 : PAPER_EDIT_VALUE;
};

/**
 * Compose final labels from baseLabels + sparse editLayer.
 * editLayer encoding: 0 = unedited (use baseLabels[p]), 1..K = inkIndex + 1, 255 = bare paper.
 * When editLayer is null/empty, returns baseLabels directly (zero-copy fast path).
 */
export const composeFinalLabels = (
  baseLabels: Uint8Array,
  editLayer: Uint8Array | null,
  numInks: number
): Uint8Array => {
  if (!editLayer || editLayer.length !== baseLabels.length) {
    return baseLabels;
  }
  const out = new Uint8Array(baseLabels.length);
  for (let p = 0; p < baseLabels.length; p++) {
    out[p] = resolvePixelLabel(baseLabels[p], editLayer[p], numInks);
  }
  return out;
};

/**
 * Compute per-ink pixel counts and coverage percentages (0..100) from a label map.
 */
export const computeInkCoverage = (
  labels: Uint8Array,
  numInks: number
): { counts: Uint32Array; coverage: number[] } => {
  const counts = new Uint32Array(numInks);
  const total = labels.length;
  for (let p = 0; p < total; p++) {
    const idx = labels[p];
    if (idx < numInks) {
      counts[idx]++;
    }
  }
  const coverage: number[] = new Array(numInks);
  for (let i = 0; i < numInks; i++) {
    coverage[i] = total > 0 ? (counts[i] / total) * 100 : 0;
  }
  return { counts, coverage };
};

/**
 * Remap an editLayer across a palette recompute using an indexMap from remapByNearestColor.
 * Pixels whose old ink mapped to -1 are cleared back to 0 (unedited) and counted in droppedPixels.
 */
export const remapEditLayer = (
  editLayer: Uint8Array | null,
  indexMap: Int16Array
): { nextEditLayer: Uint8Array | null; droppedPixels: number; hasEdits: boolean } => {
  if (!editLayer) {
    return { nextEditLayer: null, droppedPixels: 0, hasEdits: false };
  }
  const next = new Uint8Array(editLayer.length);
  let droppedPixels = 0;
  let hasEdits = false;
  for (let p = 0; p < editLayer.length; p++) {
    const e = editLayer[p];
    if (e === PAPER_EDIT_VALUE) {
      next[p] = PAPER_EDIT_VALUE;
      hasEdits = true;
    } else if (e > 0) {
      const oldIdx = e - 1;
      const newIdx = oldIdx < indexMap.length ? indexMap[oldIdx] : -1;
      if (newIdx >= 0) {
        next[p] = newIdx + 1;
        hasEdits = true;
      } else {
        droppedPixels++;
      }
    }
  }
  return {
    nextEditLayer: hasEdits ? next : null,
    droppedPixels,
    hasEdits,
  };
};

/**
 * Count how many non-zero edited pixels exist in editLayer.
 */
export const countEditedPixels = (editLayer: Uint8Array | null): number => {
  if (!editLayer) return 0;
  let count = 0;
  for (let p = 0; p < editLayer.length; p++) {
    if (editLayer[p] > 0) count++;
  }
  return count;
};

/**
 * Stamp a circular brush onto editLayer at (cx, cy) with diameter `diameterPx`.
 * Mutates editLayer in place and records original values into `recorder` (if provided).
 * Returns the dirty rectangle in image pixels, or null if nothing was in bounds.
 */
export const stampBrushCircle = (
  editLayer: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  diameterPx: number,
  newValue: number,
  recorder?: StrokeRecorder,
  edgeAware?: EdgeAwareContext
): DirtyRect | null => {
  const radius = Math.max(0.5, diameterPx / 2);
  const rSq = radius * radius;
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius));

  if (minX > maxX || minY > maxY) return null;

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dySq = dy * dy;
    const rowOff = y * width;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      if (dx * dx + dySq > rSq) continue;

      const p = rowOff + x;
      const prev = editLayer[p];
      if (prev === newValue) continue;

      if (edgeAware) {
        const i = p * 4;
        const pixLab = rgbToLab(
          edgeAware.sourceRgba[i],
          edgeAware.sourceRgba[i + 1],
          edgeAware.sourceRgba[i + 2]
        );
        if (labDistSq(pixLab, edgeAware.seedLab) > edgeAware.toleranceSq) {
          continue;
        }
      }

      if (recorder && !recorder.originalValues.has(p)) {
        recorder.originalValues.set(p, prev);
      }
      editLayer[p] = newValue;
    }
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
};

/**
 * Interpolate between (x0, y0) and (x1, y1) by stamping circles spaced at <= max(1, radius * 0.35)
 * so fast pointer movements never leave gaps. Returns the union dirty rect.
 */
export const stampBrushSegment = (
  editLayer: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  diameterPx: number,
  newValue: number,
  recorder?: StrokeRecorder,
  edgeAware?: EdgeAwareContext
): DirtyRect | null => {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(1, diameterPx * 0.25);
  const steps = Math.max(1, Math.ceil(dist / step));

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;
    const rect = stampBrushCircle(
      editLayer,
      width,
      height,
      cx,
      cy,
      diameterPx,
      newValue,
      recorder,
      edgeAware
    );
    if (rect) {
      if (rect.x < minX) minX = rect.x;
      if (rect.y < minY) minY = rect.y;
      const rx = rect.x + rect.width - 1;
      const ry = rect.y + rect.height - 1;
      if (rx > maxX) maxX = rx;
      if (ry > maxY) maxY = ry;
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
};

/**
 * 4-connected flood-fill of a single ink region starting at (startX, startY).
 * Reads current final labels (base + edits) to determine region connectivity,
 * writes `newEditValue` (0 = restore, or inkIndex + 1) to `editLayer`,
 * and returns the sparse pixel changes and dirty rect.
 */
export const floodFillRegion = (
  baseLabels: Uint8Array,
  editLayer: Uint8Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
  newEditValue: number
): {
  indices: Uint32Array;
  oldValues: Uint8Array;
  newValues: Uint8Array;
  dirtyRect: DirtyRect | null;
} => {
  if (startX < 0 || startX >= width || startY < 0 || startY >= height) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
      dirtyRect: null,
    };
  }

  const numPixels = width * height;
  const startP = startY * width + startX;
  const getLabel = (p: number) =>
    editLayer[p] === PAPER_EDIT_VALUE
      ? PAPER_LABEL
      : editLayer[p] > 0
      ? editLayer[p] - 1
      : baseLabels[p];
  const targetLabel = getLabel(startP);

  // If filling with the exact same ink AND already matches, still allow if editLayer differs (e.g. restore)
  const visited = new Uint8Array(numPixels);
  const queue = new Int32Array(numPixels);
  let head = 0;
  let tail = 0;

  visited[startP] = 1;
  queue[tail++] = startP;

  const changedIdx: number[] = [];
  const changedOld: number[] = [];

  let minX = startX;
  let maxX = startX;
  let minY = startY;
  let maxY = startY;

  while (head < tail) {
    const p = queue[head++];
    const y = (p / width) | 0;
    const x = p - y * width;

    const prevEdit = editLayer[p];
    if (prevEdit !== newEditValue) {
      changedIdx.push(p);
      changedOld.push(prevEdit);
      editLayer[p] = newEditValue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    if (x > 0) {
      const n = p - 1;
      if (!visited[n] && getLabel(n) === targetLabel) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (x < width - 1) {
      const n = p + 1;
      if (!visited[n] && getLabel(n) === targetLabel) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y > 0) {
      const n = p - width;
      if (!visited[n] && getLabel(n) === targetLabel) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y < height - 1) {
      const n = p + width;
      if (!visited[n] && getLabel(n) === targetLabel) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  const count = changedIdx.length;
  if (count === 0) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
      dirtyRect: null,
    };
  }

  const indices = new Uint32Array(count);
  const oldValues = new Uint8Array(count);
  const newValues = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    indices[i] = changedIdx[i];
    oldValues[i] = changedOld[i];
    newValues[i] = newEditValue;
  }

  return {
    indices,
    oldValues,
    newValues,
    dirtyRect: {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    },
  };
};

/**
 * Scanline polygon fill for the Lasso tool.
 * Fills all pixels inside the closed polygon `points` with `newEditValue`.
 */
export const fillLassoPolygon = (
  editLayer: Uint8Array,
  width: number,
  height: number,
  points: Point2D[],
  newEditValue: number
): {
  indices: Uint32Array;
  oldValues: Uint8Array;
  newValues: Uint8Array;
  dirtyRect: DirtyRect | null;
} => {
  if (points.length < 3) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
      dirtyRect: null,
    };
  }

  let minY = height;
  let maxY = 0;
  let minX = width;
  let maxX = 0;

  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(height - 1, Math.ceil(maxY));
  const xClampMin = Math.max(0, Math.floor(minX));
  const xClampMax = Math.min(width - 1, Math.ceil(maxX));

  if (yStart > yEnd || xClampMin > xClampMax) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
      dirtyRect: null,
    };
  }

  const changedIdx: number[] = [];
  const changedOld: number[] = [];
  const n = points.length;
  const intersections: number[] = [];

  for (let y = yStart; y <= yEnd; y++) {
    const scanY = y + 0.5;
    intersections.length = 0;

    for (let i = 0, j = n - 1; i < n; j = i++) {
      const pi = points[i];
      const pj = points[j];
      if ((pi.y > scanY) !== (pj.y > scanY)) {
        const xInt = ((pj.x - pi.x) * (scanY - pi.y)) / (pj.y - pi.y) + pi.x;
        intersections.push(xInt);
      }
    }

    intersections.sort((a, b) => a - b);
    const rowOff = y * width;

    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(intersections[k] - 0.5));
      const x1 = Math.min(width - 1, Math.floor(intersections[k + 1] - 0.5));
      for (let x = x0; x <= x1; x++) {
        const p = rowOff + x;
        const prev = editLayer[p];
        if (prev !== newEditValue) {
          changedIdx.push(p);
          changedOld.push(prev);
          editLayer[p] = newEditValue;
        }
      }
    }
  }

  const count = changedIdx.length;
  if (count === 0) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
      dirtyRect: null,
    };
  }

  const indices = new Uint32Array(count);
  const oldValues = new Uint8Array(count);
  const newValues = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    indices[i] = changedIdx[i];
    oldValues[i] = changedOld[i];
    newValues[i] = newEditValue;
  }

  return {
    indices,
    oldValues,
    newValues,
    dirtyRect: {
      x: xClampMin,
      y: yStart,
      width: xClampMax - xClampMin + 1,
      height: yEnd - yStart + 1,
    },
  };
};

/**
 * Reassign every pixel currently showing `fromInkIndex` to `toInkIndex` as a full-ink edit.
 * Used for keyboard-accessible "Replace ink A with B" and ContrastPanel "Merge B into A".
 */
export const replaceInkAsEdit = (
  baseLabels: Uint8Array,
  editLayer: Uint8Array,
  fromInkIndex: number,
  toInkIndex: number
): {
  indices: Uint32Array;
  oldValues: Uint8Array;
  newValues: Uint8Array;
} => {
  if (fromInkIndex === toInkIndex) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
    };
  }

  const newEditVal = toInkIndex + 1;
  const changedIdx: number[] = [];
  const changedOld: number[] = [];

  for (let p = 0; p < baseLabels.length; p++) {
    const curLabel =
      editLayer[p] === PAPER_EDIT_VALUE
        ? PAPER_LABEL
        : editLayer[p] > 0
        ? editLayer[p] - 1
        : baseLabels[p];
    if (curLabel === fromInkIndex && editLayer[p] !== newEditVal) {
      changedIdx.push(p);
      changedOld.push(editLayer[p]);
      editLayer[p] = newEditVal;
    }
  }

  const count = changedIdx.length;
  const indices = new Uint32Array(count);
  const oldValues = new Uint8Array(count);
  const newValues = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    indices[i] = changedIdx[i];
    oldValues[i] = changedOld[i];
    newValues[i] = newEditVal;
  }
  return { indices, oldValues, newValues };
};

/**
 * 4-connected region carve-back: removes a contiguous color region and reveals the
 * previous pass behind it (or bare paper when carving back Pass 1).
 *
 * - In Cumulative mode, clicking a pixel whose pass is `>= maxVisiblePassIndex` carves
 *   the connected region currently displayed as Pass `maxVisiblePassIndex + 1` down to
 *   `maxVisiblePassIndex - 1` (or paper).
 * - In Non-Cumulative mode, only passes `<= maxVisiblePassIndex` are visible; clicking
 *   a future/unprinted pass or bare paper is a no-op.
 */
export const carveRegionToPreviousPass = (
  baseLabels: Uint8Array,
  editLayer: Uint8Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
  numInks: number,
  maxVisiblePassIndex: number,
  isCumulativeMode: boolean
): {
  indices: Uint32Array;
  oldValues: Uint8Array;
  newValues: Uint8Array;
  dirtyRect: DirtyRect | null;
  fromPass: number;
  toPass: number;
} => {
  const empty = {
    indices: new Uint32Array(0),
    oldValues: new Uint8Array(0),
    newValues: new Uint8Array(0),
    dirtyRect: null,
    fromPass: -1,
    toPass: -1,
  };
  if (startX < 0 || startX >= width || startY < 0 || startY >= height || numInks <= 0) {
    return empty;
  }

  const numPixels = width * height;
  const startP = startY * width + startX;
  const startLabel = resolvePixelLabel(baseLabels[startP], editLayer[startP], numInks);
  const newEditValue = stepBackLabelToEditValue(startLabel, maxVisiblePassIndex, isCumulativeMode);
  if (newEditValue === null) {
    return empty;
  }

  const matchTopClamped = isCumulativeMode && startLabel >= maxVisiblePassIndex;
  const fromPass = matchTopClamped ? maxVisiblePassIndex : startLabel;
  const toPass = newEditValue === PAPER_EDIT_VALUE ? -1 : newEditValue - 1;

  const matches = (p: number): boolean => {
    const lbl = resolvePixelLabel(baseLabels[p], editLayer[p], numInks);
    if (matchTopClamped) {
      return lbl !== PAPER_LABEL && lbl >= maxVisiblePassIndex;
    }
    return lbl === startLabel;
  };

  const visited = new Uint8Array(numPixels);
  const queue = new Int32Array(numPixels);
  let head = 0;
  let tail = 0;

  visited[startP] = 1;
  queue[tail++] = startP;

  const changedIdx: number[] = [];
  const changedOld: number[] = [];

  let minX = startX;
  let maxX = startX;
  let minY = startY;
  let maxY = startY;

  while (head < tail) {
    const p = queue[head++];
    const y = (p / width) | 0;
    const x = p - y * width;

    const prevEdit = editLayer[p];
    if (prevEdit !== newEditValue) {
      changedIdx.push(p);
      changedOld.push(prevEdit);
      editLayer[p] = newEditValue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    if (x > 0) {
      const n = p - 1;
      if (!visited[n] && matches(n)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (x < width - 1) {
      const n = p + 1;
      if (!visited[n] && matches(n)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y > 0) {
      const n = p - width;
      if (!visited[n] && matches(n)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y < height - 1) {
      const n = p + width;
      if (!visited[n] && matches(n)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  const count = changedIdx.length;
  if (count === 0) return empty;

  const indices = new Uint32Array(count);
  const oldValues = new Uint8Array(count);
  const newValues = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    indices[i] = changedIdx[i];
    oldValues[i] = changedOld[i];
    newValues[i] = newEditValue;
  }

  return {
    indices,
    oldValues,
    newValues,
    dirtyRect: {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    },
    fromPass,
    toPass,
  };
};

/**
 * Stamp a circular carve-back brush at (cx, cy). Each pixel is stepped back at most once
 * per stroke (tracked via `recorder.originalValues`) so dragging across an area peels
 * exactly one pass away rather than drilling through to paper in a single stroke.
 */
export const stampCarveBrushCircle = (
  baseLabels: Uint8Array,
  editLayer: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  diameterPx: number,
  numInks: number,
  maxVisiblePassIndex: number,
  isCumulativeMode: boolean,
  recorder: StrokeRecorder
): DirtyRect | null => {
  const radius = Math.max(0.5, diameterPx / 2);
  const rSq = radius * radius;
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius));

  if (minX > maxX || minY > maxY || numInks <= 0) return null;

  let dirtyMinX = width;
  let dirtyMaxX = -1;
  let dirtyMinY = height;
  let dirtyMaxY = -1;

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dySq = dy * dy;
    const rowOff = y * width;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      if (dx * dx + dySq > rSq) continue;

      const p = rowOff + x;
      if (recorder.originalValues.has(p)) continue;

      const curLabel = resolvePixelLabel(baseLabels[p], editLayer[p], numInks);
      const nextEditVal = stepBackLabelToEditValue(curLabel, maxVisiblePassIndex, isCumulativeMode);
      if (nextEditVal === null || nextEditVal === editLayer[p]) continue;

      recorder.originalValues.set(p, editLayer[p]);
      editLayer[p] = nextEditVal;
      if (x < dirtyMinX) dirtyMinX = x;
      if (x > dirtyMaxX) dirtyMaxX = x;
      if (y < dirtyMinY) dirtyMinY = y;
      if (y > dirtyMaxY) dirtyMaxY = y;
    }
  }

  if (dirtyMaxX < dirtyMinX || dirtyMaxY < dirtyMinY) return null;
  return {
    x: dirtyMinX,
    y: dirtyMinY,
    width: dirtyMaxX - dirtyMinX + 1,
    height: dirtyMaxY - dirtyMinY + 1,
  };
};

/**
 * Interpolate a carve-back brush stroke between (x0, y0) and (x1, y1).
 */
export const stampCarveBrushSegment = (
  baseLabels: Uint8Array,
  editLayer: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  diameterPx: number,
  numInks: number,
  maxVisiblePassIndex: number,
  isCumulativeMode: boolean,
  recorder: StrokeRecorder
): DirtyRect | null => {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(1, diameterPx * 0.25);
  const steps = Math.max(1, Math.ceil(dist / step));

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;
    const rect = stampCarveBrushCircle(
      baseLabels,
      editLayer,
      width,
      height,
      cx,
      cy,
      diameterPx,
      numInks,
      maxVisiblePassIndex,
      isCumulativeMode,
      recorder
    );
    if (rect) {
      if (rect.x < minX) minX = rect.x;
      if (rect.y < minY) minY = rect.y;
      const rx = rect.x + rect.width - 1;
      const ry = rect.y + rect.height - 1;
      if (rx > maxX) maxX = rx;
      if (ry > maxY) maxY = ry;
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
};

/**
 * Scanline polygon carve-back: steps every visible pixel inside `points` back one pass
 * in the reduction stack (revealing the previous pass, or bare paper from Pass 1).
 */
export const carveLassoPolygonToPreviousPass = (
  baseLabels: Uint8Array,
  editLayer: Uint8Array,
  width: number,
  height: number,
  points: Point2D[],
  numInks: number,
  maxVisiblePassIndex: number,
  isCumulativeMode: boolean
): {
  indices: Uint32Array;
  oldValues: Uint8Array;
  newValues: Uint8Array;
  dirtyRect: DirtyRect | null;
} => {
  if (points.length < 3 || numInks <= 0) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
      dirtyRect: null,
    };
  }

  let minY = height;
  let maxY = 0;
  let minX = width;
  let maxX = 0;

  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(height - 1, Math.ceil(maxY));
  const xClampMin = Math.max(0, Math.floor(minX));
  const xClampMax = Math.min(width - 1, Math.ceil(maxX));

  if (yStart > yEnd || xClampMin > xClampMax) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
      dirtyRect: null,
    };
  }

  const changedIdx: number[] = [];
  const changedOld: number[] = [];
  const changedNew: number[] = [];
  const n = points.length;
  const intersections: number[] = [];

  for (let y = yStart; y <= yEnd; y++) {
    const scanY = y + 0.5;
    intersections.length = 0;

    for (let i = 0, j = n - 1; i < n; j = i++) {
      const pi = points[i];
      const pj = points[j];
      if ((pi.y > scanY) !== (pj.y > scanY)) {
        const xInt = ((pj.x - pi.x) * (scanY - pi.y)) / (pj.y - pi.y) + pi.x;
        intersections.push(xInt);
      }
    }

    intersections.sort((a, b) => a - b);
    const rowOff = y * width;

    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(intersections[k] - 0.5));
      const x1 = Math.min(width - 1, Math.floor(intersections[k + 1] - 0.5));
      for (let x = x0; x <= x1; x++) {
        const p = rowOff + x;
        const curLabel = resolvePixelLabel(baseLabels[p], editLayer[p], numInks);
        const nextEditVal = stepBackLabelToEditValue(
          curLabel,
          maxVisiblePassIndex,
          isCumulativeMode
        );
        if (nextEditVal === null || nextEditVal === editLayer[p]) continue;
        changedIdx.push(p);
        changedOld.push(editLayer[p]);
        changedNew.push(nextEditVal);
        editLayer[p] = nextEditVal;
      }
    }
  }

  const count = changedIdx.length;
  if (count === 0) {
    return {
      indices: new Uint32Array(0),
      oldValues: new Uint8Array(0),
      newValues: new Uint8Array(0),
      dirtyRect: null,
    };
  }

  const indices = new Uint32Array(count);
  const oldValues = new Uint8Array(count);
  const newValues = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    indices[i] = changedIdx[i];
    oldValues[i] = changedOld[i];
    newValues[i] = changedNew[i];
  }

  return {
    indices,
    oldValues,
    newValues,
    dirtyRect: {
      x: xClampMin,
      y: yStart,
      width: xClampMax - xClampMin + 1,
      height: yEnd - yStart + 1,
    },
  };
};

/**
 * Build a sparse diff that clears all non-zero entries in editLayer back to 0.
 */
export const clearAllEditsAsDiff = (
  editLayer: Uint8Array
): {
  indices: Uint32Array;
  oldValues: Uint8Array;
  newValues: Uint8Array;
} => {
  const changedIdx: number[] = [];
  const changedOld: number[] = [];
  for (let p = 0; p < editLayer.length; p++) {
    if (editLayer[p] > 0) {
      changedIdx.push(p);
      changedOld.push(editLayer[p]);
      editLayer[p] = 0;
    }
  }
  const count = changedIdx.length;
  const indices = new Uint32Array(count);
  const oldValues = new Uint8Array(count);
  const newValues = new Uint8Array(count); // all zeros
  for (let i = 0; i < count; i++) {
    indices[i] = changedIdx[i];
    oldValues[i] = changedOld[i];
  }
  return { indices, oldValues, newValues };
};

export const CONTRAST_CONFIG = {
  /** ΔE2000 < 6: "will likely read as one shape" (red) */
  severeDeltaE: 6,
  /** 6 <= ΔE2000 < 12: "weak" (amber) */
  weakDeltaE: 12,
  /** ΔL* < 8: low value contrast */
  lowValueDeltaL: 8,
  /** Ignore pairs whose shared boundary is < 0.5% of total edge length */
  minBoundaryShare: 0.005,
} as const;

export type ContrastSeverity = 'error' | 'warn' | 'ok';

export interface AdjacentContrastPair {
  inkA: number;
  inkB: number;
  colorA: RgbColor;
  colorB: RgbColor;
  boundaryLength: number;
  boundaryShare: number; // 0..1
  deltaE: number; // CIEDE2000
  deltaL: number; // |L*A - L*B|
  severity: ContrastSeverity;
  lowValueContrast: boolean;
  reason: string;
}

export interface AdjacencyContrastResult {
  totalEdgeLength: number;
  allPairs: AdjacentContrastPair[];
  flaggedPairs: AdjacentContrastPair[];
  flaggedEdgeShare: number; // 0..1
  summaryText: string;
}

/**
 * Single O(N) pass over the label map to compute 4-neighbor shared boundaries
 * plus CIEDE2000 and ΔL* between display colors.
 */
export const computeAdjacencyContrast = (
  labels: Uint8Array,
  width: number,
  height: number,
  displayColors: RgbColor[]
): AdjacencyContrastResult => {
  const k = displayColors.length;
  if (k < 2 || width <= 0 || height <= 0 || labels.length < width * height) {
    return {
      totalEdgeLength: 0,
      allPairs: [],
      flaggedPairs: [],
      flaggedEdgeShare: 0,
      summaryText: '0 weak boundaries (0.0% of edge length)',
    };
  }

  const pairCounts = new Uint32Array(k * k);
  let totalEdgeLength = 0;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    const hasBottom = y + 1 < height;
    const nextRowOff = rowOff + width;
    for (let x = 0; x < width; x++) {
      const p = rowOff + x;
      const a = labels[p];
      if (a >= k) continue;

      // Right 4-neighbor
      if (x + 1 < width) {
        const b = labels[p + 1];
        if (b !== a && b < k) {
          const lo = a < b ? a : b;
          const hi = a < b ? b : a;
          pairCounts[lo * k + hi]++;
          totalEdgeLength++;
        }
      }

      // Bottom 4-neighbor
      if (hasBottom) {
        const b = labels[nextRowOff + x];
        if (b !== a && b < k) {
          const lo = a < b ? a : b;
          const hi = a < b ? b : a;
          pairCounts[lo * k + hi]++;
          totalEdgeLength++;
        }
      }
    }
  }

  if (totalEdgeLength === 0) {
    return {
      totalEdgeLength: 0,
      allPairs: [],
      flaggedPairs: [],
      flaggedEdgeShare: 0,
      summaryText: '0 weak boundaries (0.0% of edge length)',
    };
  }

  const labs = displayColors.map((c) => rgbToLab(c.r, c.g, c.b));
  const allPairs: AdjacentContrastPair[] = [];
  const flaggedPairs: AdjacentContrastPair[] = [];

  for (let a = 0; a < k; a++) {
    for (let b = a + 1; b < k; b++) {
      const len = pairCounts[a * k + b];
      if (len === 0) continue;

      const share = len / totalEdgeLength;
      if (share < CONTRAST_CONFIG.minBoundaryShare) continue;

      const dE = ciede2000(labs[a], labs[b]);
      const dL = Math.abs(labs[a][0] - labs[b][0]);
      const lowValueContrast = dL < CONTRAST_CONFIG.lowValueDeltaL;

      let severity: ContrastSeverity = 'ok';
      let reason = 'Good separation';

      if (dE < CONTRAST_CONFIG.severeDeltaE) {
        severity = 'error';
        reason = 'Will likely read as one shape';
      } else if (dE < CONTRAST_CONFIG.weakDeltaE) {
        severity = 'warn';
        reason = lowValueContrast ? 'Weak contrast & low value separation' : 'Weak separation';
      } else if (lowValueContrast) {
        severity = 'warn';
        reason = 'Low value contrast (ΔL* < 8)';
      }

      const pair: AdjacentContrastPair = {
        inkA: a,
        inkB: b,
        colorA: displayColors[a],
        colorB: displayColors[b],
        boundaryLength: len,
        boundaryShare: share,
        deltaE: dE,
        deltaL: dL,
        severity,
        lowValueContrast,
        reason,
      };
      allPairs.push(pair);
      if (severity !== 'ok') {
        flaggedPairs.push(pair);
      }
    }
  }

  const severityWeight = (p: AdjacentContrastPair): number =>
    p.severity === 'error' ? 3 : p.severity === 'warn' ? (p.deltaE < CONTRAST_CONFIG.weakDeltaE ? 2 : 1) : 0;

  flaggedPairs.sort(
    (p1, p2) => severityWeight(p2) * p2.boundaryLength - severityWeight(p1) * p1.boundaryLength
  );

  const flaggedEdgeShare = flaggedPairs.reduce((acc, p) => acc + p.boundaryShare, 0);
  const summaryText = `${flaggedPairs.length} weak ${
    flaggedPairs.length === 1 ? 'boundary' : 'boundaries'
  } (${(flaggedEdgeShare * 100).toFixed(1)}% of edge length)`;

  return {
    totalEdgeLength,
    allPairs,
    flaggedPairs,
    flaggedEdgeShare,
    summaryText,
  };
};

/**
 * Find 4-connected regions strictly smaller than `maxAreaPx` (specks).
 * Returns count of speck regions and a 1x mask (1 = pixel belongs to a speck).
 */
export const detectIsolatedSpecks = (
  labels: Uint8Array,
  width: number,
  height: number,
  maxAreaPx: number = 25
): { speckCount: number; speckPixelCount: number; speckMask: Uint8Array } => {
  const numPixels = width * height;
  const visited = new Uint8Array(numPixels);
  const speckMask = new Uint8Array(numPixels);
  const queue = new Int32Array(numPixels);
  let speckCount = 0;
  let speckPixelCount = 0;

  for (let p = 0; p < numPixels; p++) {
    if (visited[p]) continue;
    const label = labels[p];
    if (label === PAPER_LABEL) {
      visited[p] = 1;
      continue;
    }
    visited[p] = 1;
    queue[0] = p;
    let head = 0;
    let tail = 1;

    while (head < tail) {
      const curr = queue[head++];
      const y = (curr / width) | 0;
      const x = curr - y * width;

      if (x > 0) {
        const n = curr - 1;
        if (!visited[n] && labels[n] === label) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (x < width - 1) {
        const n = curr + 1;
        if (!visited[n] && labels[n] === label) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (y > 0) {
        const n = curr - width;
        if (!visited[n] && labels[n] === label) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (y < height - 1) {
        const n = curr + width;
        if (!visited[n] && labels[n] === label) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    if (tail < maxAreaPx) {
      speckCount++;
      speckPixelCount += tail;
      for (let i = 0; i < tail; i++) {
        speckMask[queue[i]] = 1;
      }
    }
  }

  return { speckCount, speckPixelCount, speckMask };
};

