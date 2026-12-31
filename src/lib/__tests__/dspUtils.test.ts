import { describe, expect, it } from 'vitest';
import { boxBlurFloat, boxBlurFloatInto } from '../dspUtils';

function referenceBoxBlur(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const win = 2 * r + 1;
  const tmp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dx = -r; dx <= r; dx++) {
        const cx = Math.max(0, Math.min(width - 1, x + dx));
        sum += src[y * width + cx];
      }
      tmp[y * width + x] = sum / win;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = -r; dy <= r; dy++) {
        const cy = Math.max(0, Math.min(height - 1, y + dy));
        sum += tmp[cy * width + x];
      }
      dst[y * width + x] = sum / win;
    }
  }
  return dst;
}

describe('dspUtils.boxBlurFloat', () => {
  it('matches naive separable reference blur within 1e-5 across rectangular and prime grids', () => {
    const cases: Array<[number, number, number]> = [
      [17, 13, 2],
      [64, 48, 5],
      [1, 19, 3],
      [23, 1, 4],
    ];

    for (const [w, h, r] of cases) {
      const src = new Float32Array(w * h);
      for (let i = 0; i < src.length; i++) {
        src[i] = ((i * 73) % 101) / 100;
      }
      const actual = boxBlurFloat(src, w, h, r);
      const expected = referenceBoxBlur(src, w, h, r);
      expect(actual.length).toBe(expected.length);
      for (let i = 0; i < expected.length; i++) {
        expect(Math.abs(actual[i] - expected[i])).toBeLessThan(1e-5);
      }
    }
  });

  it('keeps non-negative inputs free of negative drift or NaN in boxBlurFloatInto', () => {
    const w = 96;
    const h = 72;
    const src = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        src[y * w + x] = x < 30 ? 0 : (x - 30) / w;
      }
    }
    const tmp = new Float32Array(w * h);
    const dst = new Float32Array(w * h);
    boxBlurFloatInto(src, w, h, 3, tmp, dst);
    for (let i = 0; i < dst.length; i++) {
      expect(Number.isFinite(dst[i])).toBe(true);
      expect(dst[i]).toBeGreaterThanOrEqual(0);
    }
  });
});
