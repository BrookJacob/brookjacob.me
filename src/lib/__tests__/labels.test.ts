import { describe, it, expect } from 'vitest';
import {
  clearAllEditsAsDiff,
  composeFinalLabels,
  computeAdjacencyContrast,
  detectIsolatedSpecks,
  fillLassoPolygon,
  floodFillRegion,
  replaceInkAsEdit,
  stampBrushSegment,
  type StrokeRecorder,
} from '../labels';
import { hexToRgbColor } from '../color';

describe('brush stamping (stampBrushSegment)', () => {
  it('interpolates along a segment with no gaps', () => {
    const w = 60;
    const h = 40;
    const editLayer = new Uint8Array(w * h);
    const recorder: StrokeRecorder = { originalValues: new Map(), newValue: 3 };

    const rect = stampBrushSegment(editLayer, w, h, 5, 20, 50, 20, 6, 3, recorder);
    expect(rect).not.toBeNull();
    // Every pixel along the horizontal centerline y=20 from x=5..50 must be painted
    for (let x = 5; x <= 50; x++) {
      expect(editLayer[20 * w + x]).toBe(3);
    }
    expect(recorder.originalValues.size).toBeGreaterThan(45);
  });

  it('completes a 100px brush stroke on an 800x800 image in under 16ms', () => {
    const w = 800;
    const h = 800;
    const editLayer = new Uint8Array(w * h);
    const recorder: StrokeRecorder = { originalValues: new Map(), newValue: 2 };

    const start = performance.now();
    const rect = stampBrushSegment(editLayer, w, h, 200, 200, 300, 260, 100, 2, recorder);
    const elapsed = performance.now() - start;

    expect(rect).not.toBeNull();
    expect(elapsed).toBeLessThan(16);
  });
});

describe('floodFillRegion', () => {
  it('fills only the 4-connected component of the clicked ink', () => {
    // 5x5 grid: ink 0 everywhere except a vertical divider of ink 1 at x=2
    const w = 5;
    const h = 5;
    const base = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      base[y * w + 2] = 1;
    }
    const editLayer = new Uint8Array(w * h);

    // Flood fill left side (x=0, y=0) with ink index 2 (editLayer value 3)
    const res = floodFillRegion(base, editLayer, w, h, 0, 0, 3);
    expect(res.indices.length).toBe(10); // 2 cols x 5 rows
    expect(res.dirtyRect).toEqual({ x: 0, y: 0, width: 2, height: 5 });

    const finalLabels = composeFinalLabels(base, editLayer, 4);
    expect(finalLabels[0]).toBe(2); // left side changed
    expect(finalLabels[2]).toBe(1); // divider untouched
    expect(finalLabels[4]).toBe(0); // right side untouched
  });
});

describe('fillLassoPolygon', () => {
  it('fills interior pixels of a square polygon', () => {
    const w = 20;
    const h = 20;
    const editLayer = new Uint8Array(w * h);
    const res = fillLassoPolygon(
      editLayer,
      w,
      h,
      [
        { x: 4, y: 4 },
        { x: 12, y: 4 },
        { x: 12, y: 12 },
        { x: 4, y: 12 },
      ],
      4
    );

    expect(res.indices.length).toBe(64); // 8x8 interior
    expect(editLayer[6 * w + 6]).toBe(4);
    expect(editLayer[2 * w + 2]).toBe(0);
  });
});

describe('replaceInkAsEdit & clearAllEditsAsDiff', () => {
  it('replaces all pixels of one ink and clears cleanly', () => {
    const base = new Uint8Array([0, 1, 1, 2, 0, 1]);
    const editLayer = new Uint8Array(base.length);

    const rep = replaceInkAsEdit(base, editLayer, 1, 2);
    expect(rep.indices.length).toBe(3);
    expect(Array.from(composeFinalLabels(base, editLayer, 3))).toEqual([0, 2, 2, 2, 0, 2]);

    const cleared = clearAllEditsAsDiff(editLayer);
    expect(cleared.indices.length).toBe(3);
    expect(Array.from(editLayer)).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

describe('computeAdjacencyContrast', () => {
  it('computes exact boundary length on vertical stripes and flags low contrast', () => {
    // 10x10 image: left half ink 0, right half ink 1 -> 10 vertical crossings
    const w = 10;
    const h = 10;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 5; x < w; x++) {
        labels[y * w + x] = 1;
      }
    }
    const colors = [hexToRgbColor('#445566'), hexToRgbColor('#48596a')]; // very close
    const res = computeAdjacencyContrast(labels, w, h, colors);
    expect(res.totalEdgeLength).toBe(10);
    expect(res.flaggedPairs.length).toBe(1);
    expect(res.flaggedPairs[0].severity).toBe('error');
    expect(res.flaggedPairs[0].boundaryLength).toBe(10);
    expect(res.summaryText).toContain('1 weak boundary (100.0% of edge length)');

    // Recoloring ink 1 to high-contrast yellow immediately clears the flag
    const fixed = computeAdjacencyContrast(labels, w, h, [
      hexToRgbColor('#445566'),
      hexToRgbColor('#f5e642'),
    ]);
    expect(fixed.flaggedPairs.length).toBe(0);
  });

  it('computes exact 4-neighbor boundaries on 2x2 quadrant blocks', () => {
    // 10x10 split into four 5x5 quadrants (0=TL, 1=TR, 2=BL, 3=BR)
    // Shared edges: (0,1)=5, (2,3)=5, (0,2)=5, (1,3)=5 -> total = 20
    const w = 10;
    const h = 10;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const q = (y >= 5 ? 2 : 0) + (x >= 5 ? 1 : 0);
        labels[y * w + x] = q;
      }
    }
    const colors = [
      hexToRgbColor('#ffffff'),
      hexToRgbColor('#222222'),
      hexToRgbColor('#d04040'),
      hexToRgbColor('#2080d0'),
    ];
    const res = computeAdjacencyContrast(labels, w, h, colors);
    expect(res.totalEdgeLength).toBe(20);
    expect(res.allPairs.length).toBe(4);
    for (const pair of res.allPairs) {
      expect(pair.boundaryLength).toBe(5);
      expect(pair.boundaryShare).toBeCloseTo(0.25, 5);
    }
  });

  it('ignores single-pixel noise whose boundary is under 0.5% of total edge length', () => {
    // 100x100 split horizontally (100 crossings) + 100 vertical stripes? Let's make 1000 crossings + 1 noise pixel (4 crossings = 0.4%)
    const w = 100;
    const h = 100;
    const labels = new Uint8Array(w * h);
    // 10 vertical stripes of ink 0 and ink 1 -> 9 * 100 = 900 crossings
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        labels[y * w + x] = Math.floor(x / 10) % 2;
      }
    }
    // Single noise pixel of ink 2 inside ink 0 -> 4 crossings (~0.44% < 0.5%)
    labels[50 * w + 5] = 2;

    const colors = [
      hexToRgbColor('#ffffff'),
      hexToRgbColor('#111111'),
      hexToRgbColor('#fefefe'), // nearly identical to ink 0, but <0.5% boundary share
    ];
    const res = computeAdjacencyContrast(labels, w, h, colors);
    expect(res.flaggedPairs.length).toBe(0);
  });

  it('runs in under 50ms on an 800x800 label map', () => {
    const w = 800;
    const h = 800;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        labels[y * w + x] = ((x >> 5) + (y >> 5)) % 6;
      }
    }
    const colors = [
      hexToRgbColor('#f5f0e0'),
      hexToRgbColor('#d9a050'),
      hexToRgbColor('#c05030'),
      hexToRgbColor('#507080'),
      hexToRgbColor('#304050'),
      hexToRgbColor('#151820'),
    ];
    const start = performance.now();
    const res = computeAdjacencyContrast(labels, w, h, colors);
    const elapsed = performance.now() - start;
    expect(res.totalEdgeLength).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(50);
  });
});

describe('detectIsolatedSpecks', () => {
  it('counts regions smaller than threshold and masks their pixels', () => {
    const w = 20;
    const h = 20;
    const labels = new Uint8Array(w * h); // all 0
    // Place two 1-pixel specks and one 3-pixel speck of ink 1
    labels[2 * w + 2] = 1;
    labels[5 * w + 10] = 1;
    labels[10 * w + 5] = 1;
    labels[10 * w + 6] = 1;
    labels[10 * w + 7] = 1;

    const { speckCount, speckPixelCount, speckMask } = detectIsolatedSpecks(labels, w, h, 25);
    expect(speckCount).toBe(3);
    expect(speckPixelCount).toBe(5);
    expect(speckMask[2 * w + 2]).toBe(1);
    expect(speckMask[0]).toBe(0);
  });
});
