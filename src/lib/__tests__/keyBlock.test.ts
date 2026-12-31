import { describe, expect, it } from 'vitest';
import {
  buildKeyBlockSvg,
  clampKeyBlockLineWidth,
  composePreviewLabels,
  computeKeyBlockMask,
  keyBlockLineWidthMm,
  renderKeyBlockRgba,
} from '../keyBlock';
import { PAPER_EDIT_VALUE, PAPER_LABEL } from '../labels';

describe('keyBlock', () => {
  it('returns an all-white raster and path-free SVG when image has a single color', () => {
    const w = 16;
    const h = 12;
    const labels = new Uint8Array(w * h).fill(0);

    const raster = renderKeyBlockRgba({ labels, width: w, height: h, lineWidthPx: 2 });
    expect(raster.inkPixelCount).toBe(0);
    expect(raster.coveragePct).toBe(0);
    for (let i = 0; i < raster.rgba.length; i += 4) {
      expect(raster.rgba[i]).toBe(255);
      expect(raster.rgba[i + 1]).toBe(255);
      expect(raster.rgba[i + 2]).toBe(255);
      expect(raster.rgba[i + 3]).toBe(255);
    }

    const svg = buildKeyBlockSvg({
      labels,
      width: w,
      height: h,
      physicalWidthMm: 160,
      lineWidthPx: 2,
    });
    expect(svg).toContain('<svg');
    expect(svg).not.toContain('<path');
  });

  it('produces exact line widths across odd & even pixel sizes at 1x and 2x scales', () => {
    // Vertical split at x = 20 on a 40x20 image (1x)
    const w1 = 40;
    const h1 = 20;
    const labels1x = new Uint8Array(w1 * h1);
    for (let y = 0; y < h1; y++) {
      for (let x = 0; x < w1; x++) {
        labels1x[y * w1 + x] = x < 20 ? 0 : 1;
      }
    }

    for (const thickness of [1, 2, 3, 4, 5, 6]) {
      const { mask } = computeKeyBlockMask({
        labels: labels1x,
        width: w1,
        height: h1,
        scale: 1,
        lineWidthPx: thickness,
      });
      // Measure ink width along middle row y = 10
      let rowInk = 0;
      for (let x = 0; x < w1; x++) {
        if (mask[10 * w1 + x]) rowInk++;
      }
      expect(rowInk).toBe(thickness);
    }

    // Same split at 2x preview scale (80x40, split at x = 40)
    const w2 = 80;
    const h2 = 40;
    const labels2x = new Uint8Array(w2 * h2);
    for (let y = 0; y < h2; y++) {
      for (let x = 0; x < w2; x++) {
        labels2x[y * w2 + x] = x < 40 ? 0 : 1;
      }
    }

    for (const thickness of [1, 1.5, 2, 3, 4]) {
      const { mask } = computeKeyBlockMask({
        labels: labels2x,
        width: w2,
        height: h2,
        scale: 2,
        lineWidthPx: thickness,
      });
      let rowInk = 0;
      for (let x = 0; x < w2; x++) {
        if (mask[20 * w2 + x]) rowInk++;
      }
      expect(rowInk).toBe(Math.round(thickness * 2));
    }
  });

  it('draws every color-to-color transition uniformly in pure black (#000000)', () => {
    // 4-color vertical stripes: 0 | 1 | 2 | 3
    const w = 40;
    const h = 10;
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        labels[y * w + x] = Math.floor(x / 10);
      }
    }

    const res = renderKeyBlockRgba({ labels, width: w, height: h, lineWidthPx: 2 });
    // Boundaries at x=9..10, x=19..20, x=29..30 -> 6 black pixels per row
    for (const bx of [9, 10, 19, 20, 29, 30]) {
      const i = (5 * w + bx) * 4;
      expect(res.rgba[i]).toBe(0);
      expect(res.rgba[i + 1]).toBe(0);
      expect(res.rgba[i + 2]).toBe(0);
    }
    // Interior pixels stay pure white
    for (const wx of [4, 14, 24, 34]) {
      const i = (5 * w + wx) * 4;
      expect(res.rgba[i]).toBe(255);
      expect(res.rgba[i + 1]).toBe(255);
      expect(res.rgba[i + 2]).toBe(255);
    }
  });

  it('mirrors horizontally when mirrored is true (raster and SVG)', () => {
    const w = 30;
    const h = 10;
    const labels = new Uint8Array(w * h);
    // Boundary at x = 6 (left side) -> mirrored should move to x = 24 (right side)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        labels[y * w + x] = x < 6 ? 0 : 1;
      }
    }

    const normal = computeKeyBlockMask({ labels, width: w, height: h, lineWidthPx: 2, mirrored: false });
    const flipped = computeKeyBlockMask({ labels, width: w, height: h, lineWidthPx: 2, mirrored: true });
    expect(normal.mask[5 * w + 5]).toBe(1);
    expect(normal.mask[5 * w + 24]).toBe(0);
    expect(flipped.mask[5 * w + 24]).toBe(1);
    expect(flipped.mask[5 * w + 5]).toBe(0);

    const svgNormal = buildKeyBlockSvg({
      labels,
      width: w,
      height: h,
      physicalWidthMm: 30,
      lineWidthPx: 1,
      mirrored: false,
      smoothPaths: false,
    });
    const svgFlipped = buildKeyBlockSvg({
      labels,
      width: w,
      height: h,
      physicalWidthMm: 30,
      lineWidthPx: 1,
      mirrored: true,
      smoothPaths: false,
    });
    expect(svgNormal).toContain('M6,0');
    expect(svgFlipped).toContain('M24,0');
  });

  it('composes 2x smoothed preview labels with sparse 1x manual edits and paper cuts', () => {
    const baseW = 4;
    const baseH = 4;
    const preview = new Uint8Array(8 * 8).fill(0);
    const editLayer = new Uint8Array(baseW * baseH);
    editLayer[1 * baseW + 1] = 2; // ink index 1
    editLayer[2 * baseW + 2] = PAPER_EDIT_VALUE;

    const composed = composePreviewLabels(preview, 8, 8, editLayer, baseW, baseH, 3);
    expect(composed.scale).toBe(2);
    expect(composed.width).toBe(8);
    expect(composed.height).toBe(8);
    // Base (1,1) covers 2x block (2..3, 2..3)
    expect(composed.labels[2 * 8 + 2]).toBe(1);
    expect(composed.labels[3 * 8 + 3]).toBe(1);
    // Base (2,2) covers 2x block (4..5, 4..5) -> PAPER_LABEL
    expect(composed.labels[4 * 8 + 4]).toBe(PAPER_LABEL);
    expect(composed.labels[5 * 8 + 5]).toBe(PAPER_LABEL);
    // Unedited stays 0
    expect(composed.labels[0]).toBe(0);
  });

  it('traces smooth closed loops and T-junctions into uniform black physical-mm SVG', () => {
    // 20x20 image with an inner island (closed loop) + 3-color T-junction on the right
    const w = 20;
    const h = 20;
    const labels = new Uint8Array(w * h).fill(0);
    // Closed island of label 1 at x=3..7, y=3..7
    for (let y = 3; y <= 7; y++) {
      for (let x = 3; x <= 7; x++) {
        labels[y * w + x] = 1;
      }
    }
    // Right half split horizontally into label 2 (top) and label 3 (bottom) -> T-junction at (12, 10)
    for (let y = 0; y < h; y++) {
      for (let x = 12; x < w; x++) {
        labels[y * w + x] = y < 10 ? 2 : 3;
      }
    }

    const svg = buildKeyBlockSvg({
      labels,
      width: w,
      height: h,
      scale: 1,
      physicalWidthMm: 200,
      lineWidthPx: 3,
      smoothPaths: true,
    });

    expect(svg).toContain('width="200mm"');
    expect(svg).toContain('height="200mm"');
    expect(svg).toContain('stroke="#000000"');
    // 3px out of 20px width at 200mm physical width = 30mm stroke width
    expect(svg).toContain('stroke-width="30"');
    // Closed island produces a Z-closed loop path
    expect(svg).toContain('Z');
    // T-junction endpoint (12, 10) -> (120mm, 100mm) is pinned exact
    expect(svg).toContain('120,100');
  });

  it('clamps line width and converts px to physical mm accurately', () => {
    expect(clampKeyBlockLineWidth(0)).toBe(1);
    expect(clampKeyBlockLineWidth(99)).toBe(12);
    expect(clampKeyBlockLineWidth(2.4)).toBe(2.5);
    expect(keyBlockLineWidthMm(2, 800, 200)).toBeCloseTo(0.5, 5);
  });
});
