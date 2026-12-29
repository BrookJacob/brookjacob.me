import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BLOCK_TRANSFER_CONFIG,
  buildRegistrationJigSvg,
  buildTiledTransferPdf,
  buildTransferRgba,
  computePosterTileLayout,
} from '../blockTransfer';

describe('blockTransfer engine', () => {
  it('tiles an oversized 16x20 inch block across multiple Letter sheets cleanly', () => {
    const cfg = {
      ...DEFAULT_BLOCK_TRANSFER_CONFIG,
      artworkWidthMm: 406.4, // 16 in
      srcWidth: 400,
      srcHeight: 500, // 20 in tall
      sheetId: 'letter' as const,
      orientation: 'auto' as const,
      includeOverviewPage: true,
    };

    const layout = computePosterTileLayout(cfg);
    expect(layout.cols).toBeGreaterThanOrEqual(2);
    expect(layout.rows).toBeGreaterThanOrEqual(2);
    expect(layout.pageCount).toBe(layout.tiles.length + 1);
    expect(layout.tiles.every((t) => t.id.startsWith('R'))).toBe(true);
  });

  it('produces carving outlines from label map and exports valid PDF & Jig SVG', () => {
    const w = 64;
    const h = 48;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(200);
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        labels[y * w + x] = x > 32 ? 1 : 0;
      }
    }

    const transfer = buildTransferRgba({
      sourceRgba: rgba,
      width: w,
      height: h,
      mode: 'carving-outlines',
      mirrorHorizontal: true,
      edgeThreshold: 35,
      hatchCarvedAreas: true,
      labels,
      activePassIndex: 1,
    });

    expect(transfer.length).toBe(w * h * 4);
    // Boundary pixel near x=31..32 should be dark ink (16)
    let darkBoundaryCount = 0;
    for (let p = 0; p < w * h; p++) {
      if (transfer[p * 4] < 40) darkBoundaryCount++;
    }
    expect(darkBoundaryCount).toBeGreaterThan(20);

    const cfg = {
      ...DEFAULT_BLOCK_TRANSFER_CONFIG,
      artworkWidthMm: 220,
      srcWidth: w,
      srcHeight: h,
      jigMode: 'kento' as const,
    };
    const layout = computePosterTileLayout(cfg);
    const pdf = buildTiledTransferPdf({
      title: 'Test Block',
      transferRgba: transfer,
      width: w,
      height: h,
      config: cfg,
      layout,
    });
    const header = new TextDecoder('ascii').decode(pdf.subarray(0, 8));
    expect(header).toBe('%PDF-1.4');

    const svg = buildRegistrationJigSvg(layout, 'ternes-burton', 'Test Block');
    expect(svg).toContain('<svg');
    expect(svg).toContain('ternes-burton');
  });

  it('responds cleanly to width, overlap, margin, jig border, and edge threshold sliders', () => {
    const baseCfg = {
      ...DEFAULT_BLOCK_TRANSFER_CONFIG,
      artworkWidthMm: 320,
      srcWidth: 80,
      srcHeight: 60,
      jigMode: 'kento' as const,
      jigMarginMm: 16,
      overlapMm: 10,
      printerMarginMm: 10,
    };
    const baseLayout = computePosterTileLayout(baseCfg);
    const widerLayout = computePosterTileLayout({ ...baseCfg, artworkWidthMm: 520 });
    const moreOverlap = computePosterTileLayout({ ...baseCfg, overlapMm: 28 });
    const biggerJig = computePosterTileLayout({ ...baseCfg, jigMarginMm: 40 });

    expect(widerLayout.totalWidthMm).toBeGreaterThan(baseLayout.totalWidthMm);
    expect(moreOverlap.tiles[1]?.worldX0Mm).toBeLessThan(baseLayout.tiles[1]!.worldX0Mm);
    expect(biggerJig.totalWidthMm).toBeGreaterThan(baseLayout.totalWidthMm);

    // Edge threshold changes outline pixel density on a gradient image
    const w = 64;
    const h = 48;
    const grad = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const v = x > 24 && x < 40 ? Math.round(((x - 24) / 16) * 255) : x <= 24 ? 0 : 255;
        grad[i] = v;
        grad[i + 1] = v;
        grad[i + 2] = v;
        grad[i + 3] = 255;
      }
    }
    const lowThresh = buildTransferRgba({
      sourceRgba: grad,
      width: w,
      height: h,
      mode: 'carving-outlines',
      mirrorHorizontal: false,
      edgeThreshold: 12,
      hatchCarvedAreas: false,
    });
    const highThresh = buildTransferRgba({
      sourceRgba: grad,
      width: w,
      height: h,
      mode: 'carving-outlines',
      mirrorHorizontal: false,
      edgeThreshold: 100,
      hatchCarvedAreas: false,
    });
    const countDark = (buf: Uint8ClampedArray) => {
      let c = 0;
      for (let i = 0; i < buf.length; i += 4) if (buf[i] < 120) c++;
      return c;
    };
    expect(countDark(lowThresh)).toBeGreaterThan(countDark(highThresh));
  });
});
