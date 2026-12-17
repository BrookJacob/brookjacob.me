import { describe, it, expect } from 'vitest';
import {
  filterPaletteForImage,
  parsePaletteText,
  serializePaletteGpl,
  serializePaletteJson,
} from '../paletteIO';
import type { ColorSwatch } from '../color';

const sampleSwatches: ColorSwatch[] = [
  { r: 245, g: 236, b: 216, hex: '#f5ecd8', lightness: 93.4, inkPass: 1 },
  { r: 44, g: 93, b: 99, hex: '#2c5d63', lightness: 36.7, inkPass: 2 },
  { r: 27, g: 27, b: 47, hex: '#1b1b2f', lightness: 12.1, inkPass: 3 },
];

describe('paletteIO serialization & parsing', () => {
  it('round-trips linocut-palette-v1 JSON', () => {
    const json = serializePaletteJson(sampleSwatches, 'Wave');
    expect(parsePaletteText(json)).toEqual(['#f5ecd8', '#2c5d63', '#1b1b2f']);
  });

  it('round-trips GIMP Palette (.gpl)', () => {
    const gpl = serializePaletteGpl(sampleSwatches, 'Wave');
    expect(gpl).toContain('GIMP Palette');
    expect(parsePaletteText(gpl)).toEqual(['#f5ecd8', '#2c5d63', '#1b1b2f']);
  });

  it('parses plain JSON arrays and raw hex lists, deduplicating', () => {
    expect(parsePaletteText('["#FFF", "#ffffff", "#2c5d63"]')).toEqual(['#ffffff', '#2c5d63']);
    expect(parsePaletteText('ink1: #112233, ink2: #aabbcc')).toEqual(['#112233', '#aabbcc']);
  });
});

describe('filterPaletteForImage', () => {
  it('keeps colors close to the image and avoids distant colors', () => {
    // 10x10 image containing only dark navy (#1b1b2f) and warm cream (#f5ecd8)
    const pixels = new Uint8ClampedArray(10 * 10 * 4);
    for (let i = 0; i < 100; i++) {
      const off = i * 4;
      if (i < 50) {
        pixels[off] = 0x1b;
        pixels[off + 1] = 0x1b;
        pixels[off + 2] = 0x2f;
      } else {
        pixels[off] = 0xf5;
        pixels[off + 1] = 0xec;
        pixels[off + 2] = 0xd8;
      }
      pixels[off + 3] = 255;
    }

    const res = filterPaletteForImage(
      ['#f5ecd8', '#1b1b2f', '#ff00aa', '#00ff44'],
      pixels,
      25
    );
    expect(res.matched).toEqual(['#f5ecd8', '#1b1b2f']);
    expect(res.avoided.map((a) => a.hex)).toEqual(['#ff00aa', '#00ff44']);
    expect(res.usedFallbackClosest).toBe(false);
  });

  it('falls back to the closest 2 colors when no uploaded color is within threshold', () => {
    // Pure white image
    const pixels = new Uint8ClampedArray(4 * 4);
    pixels.fill(255);

    const res = filterPaletteForImage(['#111111', '#444444', '#999999'], pixels, 5);
    expect(res.usedFallbackClosest).toBe(true);
    expect(res.matched).toEqual(['#999999', '#444444']);
    expect(res.avoided.map((a) => a.hex)).toEqual(['#111111']);
  });
});
