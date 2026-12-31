import { describe, expect, it } from 'vitest';
import { computeAccentBinWeight, wuQuantizeBins, type WuHistogramBin } from '../wuQuantizer';
import { quantizeImage } from '../quantization';
import { labDistSq, rgbToLab } from '../colorMath';

function makeSolidPatchImage(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number]
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

function minDeltaEToPalette(
  targetRgb: [number, number, number],
  swatches: { r: number; g: number; b: number }[]
): number {
  const targetLab = rgbToLab(targetRgb[0], targetRgb[1], targetRgb[2]);
  let best = Infinity;
  for (const s of swatches) {
    const d = Math.sqrt(labDistSq(targetLab, rgbToLab(s.r, s.g, s.b)));
    if (d < best) best = d;
  }
  return best;
}

describe('wuQuantizeBins & computeAccentBinWeight', () => {
  it('handles empty inputs and maxColors <= 0 gracefully', () => {
    expect(wuQuantizeBins([], 6)).toEqual([]);
    const bin: WuHistogramBin = {
      r5: 10,
      g5: 15,
      b5: 20,
      avgR: 84,
      avgG: 124,
      avgB: 164,
      weight: 50,
    };
    expect(wuQuantizeBins([bin], 0)).toEqual([]);
    expect(wuQuantizeBins([bin], 4)).toEqual([{ r: 84, g: 124, b: 164, weight: 50 }]);
  });

  it('deterministically recovers distinct RGB clusters', () => {
    const clusters: Array<[number, number, number, number]> = [
      [240, 40, 40, 500],
      [30, 210, 80, 400],
      [35, 65, 220, 300],
      [245, 235, 190, 200],
      [25, 25, 35, 150],
    ];
    const bins: WuHistogramBin[] = clusters.map(([r, g, b, weight]) => ({
      r5: r >> 3,
      g5: g >> 3,
      b5: b >> 3,
      avgR: r,
      avgG: g,
      avgB: b,
      weight,
    }));

    // Add slight neighbors around each cluster so bins.length > maxColors
    for (const [r, g, b, weight] of clusters) {
      const nr = Math.min(255, r + 8);
      bins.push({
        r5: nr >> 3,
        g5: g >> 3,
        b5: b >> 3,
        avgR: nr,
        avgG: g,
        avgB: b,
        weight: weight * 0.25,
      });
    }

    const first = wuQuantizeBins(bins, 5);
    const second = wuQuantizeBins(bins, 5);
    expect(first).toEqual(second);
    expect(first).toHaveLength(5);

    for (const [r, g, b] of clusters) {
      const minDist = Math.min(
        ...first.map((c) => Math.hypot(c.r - r, c.g - g, c.b - b))
      );
      expect(minDist).toBeLessThan(8);
    }
  });

  it('compresses large counts sublinearly and boosts chroma and tonal extremities', () => {
    const smallNeutral = computeAccentBinWeight(100, 50, 0, 0);
    const hugeNeutral = computeAccentBinWeight(10000, 50, 0, 0);
    // 100x more pixels should produce far less than 100x weight
    expect(hugeNeutral / smallNeutral).toBeLessThan(20);
    expect(hugeNeutral).toBeGreaterThan(smallNeutral);

    const vividSameCount = computeAccentBinWeight(100, 50, 65, 45);
    expect(vividSameCount).toBeGreaterThan(smallNeutral * 1.5);

    const highlightSameCount = computeAccentBinWeight(100, 96, 0, 0);
    const shadowSameCount = computeAccentBinWeight(100, 4, 0, 0);
    expect(highlightSameCount).toBeGreaterThan(smallNeutral * 1.3);
    expect(shadowSameCount).toBeGreaterThan(smallNeutral * 1.3);
  });
});

describe('quantizeImage sampling methods (wu-kmeans & accent-wu-kmeans)', () => {
  const buildAccentScene = (width: number, height: number): Uint8ClampedArray =>
    makeSolidPatchImage(width, height, (x, y) => {
      // Small bright pale yellow sun (~2.5% of image)
      const dx1 = x - width * 0.25;
      const dy1 = y - height * 0.25;
      if (dx1 * dx1 + dy1 * dy1 <= 64) {
        return [255, 245, 192];
      }
      // Small vivid crimson focal accent (~2.5% of image)
      const dx2 = x - width * 0.75;
      const dy2 = y - height * 0.65;
      if (dx2 * dx2 + dy2 * dy2 <= 64) {
        return [224, 34, 46];
      }
      // Remaining ~95% is a broad cool slate-to-navy gradient
      const t = y / Math.max(1, height - 1);
      return [
        Math.round(30 + 60 * t),
        Math.round(45 + 75 * t),
        Math.round(70 + 85 * t),
      ];
    });

  it('produces deterministic, L*-sorted swatches for wu-kmeans and accent-wu-kmeans', () => {
    const width = 100;
    const height = 80;
    const pixels = buildAccentScene(width, height);

    for (const samplingMethod of ['wu-kmeans', 'accent-wu-kmeans'] as const) {
      const a = quantizeImage({
        pixels,
        width,
        height,
        paletteSize: 5,
        motherMix: 0,
        motherHex: '#80828C',
        pinnedColors: [],
        colorSpace: 'lab',
        samplingMethod,
        shapeSmoothing: 0,
        minIslandArea: 0,
        protectDarkestInk: false,
      });
      const b = quantizeImage({
        pixels,
        width,
        height,
        paletteSize: 5,
        motherMix: 0,
        motherHex: '#80828C',
        pinnedColors: [],
        colorSpace: 'lab',
        samplingMethod,
        shapeSmoothing: 0,
        minIslandArea: 0,
        protectDarkestInk: false,
      });

      expect(a.swatches).toEqual(b.swatches);
      expect(a.rawIndices).toEqual(b.rawIndices);
      expect(a.swatches.length).toBeGreaterThanOrEqual(4);
      for (let i = 1; i < a.swatches.length; i++) {
        expect(a.swatches[i - 1].lightness).toBeGreaterThanOrEqual(a.swatches[i].lightness);
      }
    }
  });

  it('preserves small focal highlights and vivid accents in accent-wu-kmeans mode', () => {
    const width = 100;
    const height = 80;
    const pixels = buildAccentScene(width, height);

    const res = quantizeImage({
      pixels,
      width,
      height,
      paletteSize: 4,
      motherMix: 0,
      motherHex: '#80828C',
      pinnedColors: [],
      colorSpace: 'lab',
      samplingMethod: 'accent-wu-kmeans',
      shapeSmoothing: 0,
      minIslandArea: 0,
      protectDarkestInk: false,
    });

    // Both the ~2.5% pale yellow sun and ~2.5% vivid crimson accent survive with tight perceptual accuracy
    expect(minDeltaEToPalette([255, 245, 192], res.swatches)).toBeLessThan(8);
    expect(minDeltaEToPalette([224, 34, 46], res.swatches)).toBeLessThan(8);
  });

  it('honors pinnedColors without duplicating them across wu-kmeans and accent-wu-kmeans', () => {
    const width = 80;
    const height = 60;
    const pixels = buildAccentScene(width, height);
    const pinnedColors = ['#ff00aa', '#00cc88'];

    for (const samplingMethod of ['wu-kmeans', 'accent-wu-kmeans'] as const) {
      const res = quantizeImage({
        pixels,
        width,
        height,
        paletteSize: 5,
        motherMix: 0,
        motherHex: '#80828C',
        pinnedColors,
        colorSpace: 'lab',
        samplingMethod,
        shapeSmoothing: 0,
        minIslandArea: 0,
        protectDarkestInk: false,
      });

      const rawHexes = res.rawSwatches.map((s) => s.hex.toLowerCase());
      expect(rawHexes).toContain('#ff00aa');
      expect(rawHexes).toContain('#00cc88');
      expect(res.rawSwatches.filter((s) => s.isPinned)).toHaveLength(2);
      expect(res.rawSwatches.length).toBe(5);
    }
  });

  it('handles all color spaces and low-color edge cases cleanly', () => {
    const solid = makeSolidPatchImage(24, 24, () => [120, 90, 60]);
    for (const samplingMethod of ['wu-kmeans', 'accent-wu-kmeans'] as const) {
      for (const colorSpace of ['lab', 'false-lab', 'rgb'] as const) {
        const res = quantizeImage({
          pixels: solid,
          width: 24,
          height: 24,
          paletteSize: 6,
          motherMix: 0,
          motherHex: '#80828C',
          pinnedColors: [],
          colorSpace,
          samplingMethod,
          shapeSmoothing: 0,
          minIslandArea: 0,
          protectDarkestInk: false,
        });
        expect(res.swatches.length).toBe(1);
        expect(res.indices.length).toBe(24 * 24);
      }
    }
  });
});
