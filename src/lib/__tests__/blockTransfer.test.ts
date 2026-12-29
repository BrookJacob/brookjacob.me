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
});
