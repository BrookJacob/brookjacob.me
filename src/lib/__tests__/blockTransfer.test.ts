import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BLOCK_TRANSFER_CONFIG,
  buildRegistrationJigSvg,
  buildTiledTransferPdf,
  buildTiledTransferPdfBlobCompressed,
  buildTiledTransferPdfCompressed,
  buildTransferRgba,
  computePassCoverage,
  computePosterTileLayout,
  pickInitialPassIndex,
} from '../blockTransfer';
import { DEFAULT_PASTEL_PARAMS, generatePastelChalk } from '../pastelChalk';
import { buildPastelReductionPlan } from '../pastelExport';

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

  it('picks Pass 2 when Pass 1 has no bare-paper cutouts and Pass 1 when bare paper exists', () => {
    const noPaper = new Uint8Array([0, 0, 1, 1, 2, 2]);
    expect(pickInitialPassIndex(noPaper, 3)).toBe(1);
    expect(computePassCoverage(noPaper, 0)).toEqual({
      keptPercent: 100,
      carvedPercent: 0,
      isUncarvedBase: true,
    });
    expect(computePassCoverage(noPaper, 1)).toEqual({
      keptPercent: 66.7,
      carvedPercent: 33.3,
      isUncarvedBase: false,
    });

    const withPaper = new Uint8Array([255, 0, 1, 2]);
    expect(pickInitialPassIndex(withPaper, 3)).toBe(0);
    expect(computePassCoverage(withPaper, 0)).toEqual({
      keptPercent: 75,
      carvedPercent: 25,
      isUncarvedBase: false,
    });

    expect(pickInitialPassIndex(noPaper, 1)).toBe(0);
  });

  it('renders non-black transfer output for Pastel reduction layers in both full-tone and carving-outlines modes', () => {
    const w = 64;
    const h = 48;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const band = Math.floor((x / w) * 4);
        rgba[i] = band === 0 ? 250 : band === 1 ? 235 : band === 2 ? 35 : 28;
        rgba[i + 1] = band === 0 ? 245 : band === 1 ? 130 : band === 2 ? 120 : 30;
        rgba[i + 2] = band === 0 ? 200 : band === 1 ? 45 : band === 2 ? 185 : 35;
        rgba[i + 3] = 255;
      }
    }
    const pastel = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: false,
      stickCount: 6,
      waterWash: 0,
    });
    const plan = buildPastelReductionPlan(pastel);
    const initialPass = pickInitialPassIndex(plan.labels, plan.orderedSticks.length);
    expect(initialPass).toBe(1);

    const fullTone = buildTransferRgba({
      sourceRgba: pastel.compositeRgba,
      width: w,
      height: h,
      mode: 'full-tone',
      mirrorHorizontal: true,
      edgeThreshold: 38,
      hatchCarvedAreas: true,
      labels: plan.labels,
      activePassIndex: initialPass,
    });
    let dark = 0;
    let light = 0;
    for (let p = 0; p < w * h; p++) {
      if (fullTone[p * 4] < 128) dark++;
      else light++;
    }
    expect(dark).toBeGreaterThan(0);
    expect(light).toBeGreaterThan(0);

    const outlines = buildTransferRgba({
      sourceRgba: pastel.compositeRgba,
      width: w,
      height: h,
      mode: 'carving-outlines',
      mirrorHorizontal: true,
      edgeThreshold: 38,
      hatchCarvedAreas: true,
      labels: plan.labels,
      activePassIndex: initialPass,
    });
    let boldLines = 0;
    let whitePaper = 0;
    for (let p = 0; p < w * h; p++) {
      const r = outlines[p * 4];
      if (r <= 24) boldLines++;
      else if (r >= 250) whitePaper++;
    }
    expect(boldLines).toBeGreaterThan(0);
    expect(whitePaper).toBeGreaterThan(0);
  });

  it('produces FlateDecode-compressed PDFs with 1-bit DeviceGray for monochrome outlines and smaller byte size', async () => {
    const w = 160;
    const h = 120;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const isDark = x >= 40 && x <= 120 && y >= 30 && y <= 90;
        const v = isDark ? 10 : 250;
        rgba[i] = v;
        rgba[i + 1] = v;
        rgba[i + 2] = v;
        rgba[i + 3] = 255;
      }
    }

    const transfer = buildTransferRgba({
      sourceRgba: rgba,
      width: w,
      height: h,
      mode: 'carving-outlines',
      mirrorHorizontal: true,
      edgeThreshold: 38,
      hatchCarvedAreas: false,
    });

    const cfg = {
      ...DEFAULT_BLOCK_TRANSFER_CONFIG,
      artworkWidthMm: 280,
      srcWidth: w,
      srcHeight: h,
      renderMode: 'carving-outlines' as const,
      hatchCarvedAreas: false,
      includeOverviewPage: true,
    };
    const layout = computePosterTileLayout(cfg);

    const rawPdf = buildTiledTransferPdf({
      title: 'Compression Test',
      transferRgba: transfer,
      width: w,
      height: h,
      config: cfg,
      layout,
    });
    const compPdf = await buildTiledTransferPdfCompressed({
      title: 'Compression Test',
      transferRgba: transfer,
      width: w,
      height: h,
      config: cfg,
      layout,
    });
    const compBlob = await buildTiledTransferPdfBlobCompressed({
      title: 'Compression Test',
      transferRgba: transfer,
      width: w,
      height: h,
      config: cfg,
      layout,
    });

    const ascii = new TextDecoder('latin1').decode(compPdf);
    expect(ascii.startsWith('%PDF-1.4')).toBe(true);
    expect(ascii).toContain('/Filter /FlateDecode');
    expect(ascii).toContain('/ColorSpace /DeviceGray /BitsPerComponent 1');
    expect(compPdf.byteLength).toBeLessThan(rawPdf.byteLength * 0.25);
    expect(compBlob.type).toBe('application/pdf');
    expect(compBlob.size).toBe(compPdf.byteLength);
  });
});
