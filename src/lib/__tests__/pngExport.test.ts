import { describe, it, expect } from 'vitest';
import {
  crc32,
  encode1BitGrayscalePng,
  encode1BitGrayscalePngFromPredicate,
  encode1BitGrayscalePngFromRgbaRect,
  grayToRgba,
  injectPngDpi,
  readPngDpi,
  thresholdRgbaToGray,
} from '../pngExport';

describe('pngExport utilities', () => {
  it('matches standard IEEE CRC32 check vector', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('thresholds RGBA pixels strictly into binary 0 or 255 values', () => {
    const rgba = new Uint8ClampedArray([
      0, 0, 0, 255,
      127, 127, 127, 255,
      128, 128, 128, 255,
      255, 255, 255, 255,
    ]);
    const gray = thresholdRgbaToGray(rgba, 128);
    expect(Array.from(gray)).toEqual([0, 0, 255, 255]);

    const back = grayToRgba(gray);
    expect(back.length).toBe(16);
    expect(Array.from(back.subarray(0, 4))).toEqual([0, 0, 0, 255]);
    expect(Array.from(back.subarray(12, 16))).toEqual([255, 255, 255, 255]);
  });

  it('encodes a valid 1-bit grayscale PNG with pHYs DPI metadata', async () => {
    const width = 10;
    const height = 4;
    const gray = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        gray[y * width + x] = (x + y) % 2 === 0 ? 255 : 0;
      }
    }

    const png = await encode1BitGrayscalePng(gray, width, height, 300);

    // Check PNG signature
    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

    // Check IHDR bitDepth = 1 and colorType = 0 (grayscale)
    const ihdrType = String.fromCharCode(png[12], png[13], png[14], png[15]);
    expect(ihdrType).toBe('IHDR');
    expect(png[24]).toBe(1); // bit depth
    expect(png[25]).toBe(0); // color type

    // Verify pHYs round-trips to 300 DPI
    expect(readPngDpi(png)).toBe(300);

    // Replacing DPI via injectPngDpi replaces existing pHYs without duplicating
    const updated = injectPngDpi(png, 600);
    expect(readPngDpi(updated)).toBe(600);
    expect(updated.length).toBe(png.length);

    // Predicate & direct RGBA sub-rect 1-bit encoders match encode1BitGrayscalePng bit-for-bit
    const predPng = await encode1BitGrayscalePngFromPredicate(
      width,
      height,
      300,
      (x, y) => (x + y) % 2 === 0
    );
    expect(predPng).toEqual(png);

    const rgba = grayToRgba(gray);
    const rectPng = await encode1BitGrayscalePngFromRgbaRect(
      rgba,
      width,
      0,
      0,
      width,
      height,
      300,
      128
    );
    expect(rectPng).toEqual(png);
  });
});
