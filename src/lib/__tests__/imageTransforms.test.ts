import { describe, expect, it } from 'vitest';
import {
  applyHdrToneMapToRgba,
  applyStylizeFilterToRgba,
  applyToneAdjustmentsToRgba,
  clampCropRect,
  computeHdrLuminanceBase,
  computeStraightenFillScale,
  DEFAULT_IMAGE_TRANSFORMS,
  fitCropToAspectRatio,
  flipTransforms,
  getOrientedDimensions,
  getTransformedDimensions,
  hasStylizeFilter,
  imageTransformsEqual,
  isDefaultImageTransforms,
  MIN_CROP_FRACTION,
  resizeCropRect,
  rotateTransforms90,
  summarizeImageTransforms,
  validateImageTransforms,
  type ImageStylizeMode,
  type ImageTransforms,
} from '../imageTransforms';

describe('imageTransforms', () => {
  it('identifies default transforms cleanly', () => {
    expect(isDefaultImageTransforms(DEFAULT_IMAGE_TRANSFORMS)).toBe(true);
    expect(summarizeImageTransforms(DEFAULT_IMAGE_TRANSFORMS)).toBeNull();

    const edited: ImageTransforms = {
      ...DEFAULT_IMAGE_TRANSFORMS,
      rotate90: 90,
      brightness: 15,
    };
    expect(isDefaultImageTransforms(edited)).toBe(false);
    expect(summarizeImageTransforms(edited)).toBe('90° · Tone');
  });

  it('validates and clamps untrusted draft payloads', () => {
    const parsed = validateImageTransforms({
      crop: { x: -0.5, y: 0.98, width: 2, height: 0.001 },
      rotate90: 270,
      straightenDeg: 99,
      flipX: true,
      flipY: 'yes',
      brightness: 200,
      contrast: -150,
      saturation: 22.6,
      hdr: 140,
      shadows: 120,
      highlights: -130,
    });

    expect(parsed.rotate90).toBe(270);
    expect(parsed.straightenDeg).toBe(45);
    expect(parsed.flipX).toBe(true);
    expect(parsed.flipY).toBe(false);
    expect(parsed.brightness).toBe(100);
    expect(parsed.contrast).toBe(-100);
    expect(parsed.saturation).toBe(23);
    expect(parsed.hdr).toBe(100);
    expect(parsed.shadows).toBe(100);
    expect(parsed.highlights).toBe(-100);
    expect(parsed.crop.x).toBe(0);
    expect(parsed.crop.width).toBe(1);
    expect(parsed.crop.height).toBe(MIN_CROP_FRACTION);
    expect(parsed.crop.y).toBeCloseTo(1 - MIN_CROP_FRACTION, 5);

    expect(imageTransformsEqual(validateImageTransforms(null), DEFAULT_IMAGE_TRANSFORMS)).toBe(true);
  });

  it('swaps oriented dimensions for 90 and 270 degree turns', () => {
    expect(getOrientedDimensions(600, 400, 0)).toEqual({ width: 600, height: 400 });
    expect(getOrientedDimensions(600, 400, 90)).toEqual({ width: 400, height: 600 });
    expect(getOrientedDimensions(600, 400, 180)).toEqual({ width: 600, height: 400 });
    expect(getOrientedDimensions(600, 400, 270)).toEqual({ width: 400, height: 600 });
  });

  it('computes exact straighten zoom-to-fill scale so no corners go blank', () => {
    expect(computeStraightenFillScale(600, 400, 0)).toBe(1);
    // Square rotated 45° requires sqrt(2)
    expect(computeStraightenFillScale(100, 100, 45)).toBeCloseTo(Math.SQRT2, 5);
    // Symmetric for positive and negative angles
    expect(computeStraightenFillScale(600, 400, -12)).toBeCloseTo(
      computeStraightenFillScale(600, 400, 12),
      6
    );
    // Rectangular image at 10°
    const rad = (10 * Math.PI) / 180;
    const expected = Math.cos(rad) + (600 / 400) * Math.sin(rad);
    expect(computeStraightenFillScale(600, 400, 10)).toBeCloseTo(expected, 6);
  });

  it('composes 90° rotations and flips visually while preserving crop selection', () => {
    const start: ImageTransforms = {
      ...DEFAULT_IMAGE_TRANSFORMS,
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      straightenDeg: 8,
    };

    // Four CW rotations return to start
    let cur = start;
    for (let i = 0; i < 4; i++) cur = rotateTransforms90(cur, 'cw');
    expect(imageTransformsEqual(cur, start)).toBe(true);

    // CW then CCW returns to start
    const cwThenCcw = rotateTransforms90(rotateTransforms90(start, 'cw'), 'ccw');
    expect(imageTransformsEqual(cwThenCcw, start)).toBe(true);

    // Flip X mirrors crop X and negates straighten angle; flipping twice restores start
    const flippedX = flipTransforms(start, 'x');
    expect(flippedX.flipX).toBe(true);
    expect(flippedX.straightenDeg).toBe(-8);
    expect(flippedX.crop.x).toBeCloseTo(0.6, 5);
    expect(flippedX.crop.y).toBeCloseTo(0.2, 5);
    expect(imageTransformsEqual(flipTransforms(flippedX, 'x'), start)).toBe(true);

    // Flip X then Rotate 90 CW swaps flipX into flipY
    const flippedThenRotated = rotateTransforms90(flippedX, 'cw');
    expect(flippedThenRotated.flipX).toBe(false);
    expect(flippedThenRotated.flipY).toBe(true);
    expect(flippedThenRotated.rotate90).toBe(90);
  });

  it('fits crop rectangle to exact pixel aspect ratio within bounds', () => {
    // 600x400 landscape image -> 1:1 square crop should be 400x400 (w = 2/3, h = 1)
    const sq = fitCropToAspectRatio(DEFAULT_IMAGE_TRANSFORMS.crop, 600, 400, 1);
    expect(sq.height).toBeCloseTo(1, 4);
    expect(sq.width).toBeCloseTo(400 / 600, 4);
    expect(sq.x).toBeCloseTo((1 - 400 / 600) / 2, 4);
    expect((sq.width * 600) / (sq.height * 400)).toBeCloseTo(1, 4);

    // 4:5 portrait crop on 600x400 landscape image -> height 400, width 320
    const portrait = fitCropToAspectRatio(DEFAULT_IMAGE_TRANSFORMS.crop, 600, 400, 4 / 5);
    expect((portrait.width * 600) / (portrait.height * 400)).toBeCloseTo(4 / 5, 4);
  });

  it('resizes and moves crop rects while preserving bounds and optional aspect ratio', () => {
    const start = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };

    // Move clamps to [0, 1 - size]
    const moved = resizeCropRect(start, 'move', 0.8, -0.5, 600, 400, null);
    expect(moved.x).toBeCloseTo(0.6, 5);
    expect(moved.y).toBeCloseTo(0, 5);
    expect(moved.width).toBeCloseTo(0.4, 5);
    expect(moved.height).toBeCloseTo(0.4, 5);

    // Freeform SE resize keeps NW anchored
    const freeSe = resizeCropRect(start, 'se', 0.1, 0.2, 600, 400, null);
    expect(freeSe.x).toBeCloseTo(0.2, 5);
    expect(freeSe.y).toBeCloseTo(0.2, 5);
    expect(freeSe.width).toBeCloseTo(0.5, 5);
    expect(freeSe.height).toBeCloseTo(0.6, 5);

    // Locked 1:1 square on 600x400 image: SE resize anchors NW and preserves 1:1 pixel aspect
    const sqStart = fitCropToAspectRatio({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, 600, 400, 1);
    const sqResized = resizeCropRect(sqStart, 'se', 0.25, 0.05, 600, 400, 1);
    expect(sqResized.x).toBeCloseTo(sqStart.x, 4);
    expect(sqResized.y).toBeCloseTo(sqStart.y, 4);
    expect((sqResized.width * 600) / (sqResized.height * 400)).toBeCloseTo(1, 3);
    expect(sqResized.x + sqResized.width).toBeLessThanOrEqual(1 + 1e-5);
    expect(sqResized.y + sqResized.height).toBeLessThanOrEqual(1 + 1e-5);
  });

  it('computes cropped native and working dimensions accurately', () => {
    const t: ImageTransforms = {
      ...DEFAULT_IMAGE_TRANSFORMS,
      rotate90: 90,
      crop: { x: 0.25, y: 0, width: 0.5, height: 0.5 },
    };
    // Raw 2000x1000 rotated 90° => base 1000x2000; crop 0.5x0.5 => native 500x1000; maxDim 800 => 400x800
    const dims = getTransformedDimensions(2000, 1000, t, 800);
    expect(dims).toEqual({
      baseWidth: 1000,
      baseHeight: 2000,
      nativeWidth: 500,
      nativeHeight: 1000,
      workingWidth: 400,
      workingHeight: 800,
    });
  });

  it('applies brightness, contrast, and saturation to RGBA pixels deterministically', () => {
    // Neutral is a strict no-op
    const neutral = new Uint8ClampedArray([100, 150, 200, 255]);
    applyToneAdjustmentsToRgba(neutral, 0, 0, 0);
    expect(Array.from(neutral)).toEqual([100, 150, 200, 255]);

    // Saturation -100 converts to Rec.709 grayscale and preserves alpha
    const gray = new Uint8ClampedArray([255, 0, 0, 180]);
    applyToneAdjustmentsToRgba(gray, 0, 0, -100);
    expect(gray[0]).toBe(gray[1]);
    expect(gray[1]).toBe(gray[2]);
    expect(gray[0]).toBe(Math.round(0.2126 * 255));
    expect(gray[3]).toBe(180);

    // Brightness +50 scales RGB up by 1.5x (clamped at 255)
    const bright = new Uint8ClampedArray([100, 200, 50, 255]);
    applyToneAdjustmentsToRgba(bright, 50, 0, 0);
    expect(Array.from(bright)).toEqual([150, 255, 75, 255]);

    // Contrast -100 collapses all channels to 128
    const flat = new Uint8ClampedArray([10, 200, 250, 255]);
    applyToneAdjustmentsToRgba(flat, 0, -100, 0);
    expect(Array.from(flat)).toEqual([128, 128, 128, 255]);
  });

  it('applies edge-preserving HDR, Shadows, and Highlights tone mapping cleanly', () => {
    const w = 48;
    const h = 32;
    const makeTestPatch = () => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          // Left third: dark shadow (36); middle third: midtone with fine stripes (128 ± 14); right third: bright highlight (224)
          let v = 128;
          if (x < w / 3) {
            v = y === 0 && x === 0 ? 0 : 36;
          } else if (x < (w * 2) / 3) {
            v = 128 + ((x + y) % 2 === 0 ? 14 : -14);
          } else {
            v = 224;
          }
          data[i] = v;
          data[i + 1] = v;
          data[i + 2] = v;
          data[i + 3] = 210;
        }
      }
      return data;
    };

    const sampleLuma = (buf: Uint8ClampedArray, x: number, y: number) =>
      buf[(y * w + x) * 4];

    // Neutral (0, 0, 0) is a strict no-op
    const neutral = makeTestPatch();
    const beforeNeutral = new Uint8ClampedArray(neutral);
    applyHdrToneMapToRgba(neutral, w, h, 0, 0, 0);
    expect(Array.from(neutral)).toEqual(Array.from(beforeNeutral));

    // Shadows +80 lifts dark shadow region significantly, leaves highlights nearly untouched, preserves pure black & alpha
    const lifted = makeTestPatch();
    applyHdrToneMapToRgba(lifted, w, h, 0, 80, 0);
    expect(sampleLuma(lifted, 6, 16)).toBeGreaterThan(60);
    expect(Math.abs(sampleLuma(lifted, w - 6, 16) - 224)).toBeLessThan(6);
    expect(sampleLuma(lifted, 0, 0)).toBe(0);
    expect(lifted[(16 * w + 6) * 4 + 3]).toBe(210);

    // Highlights -80 pulls down bright highlights while leaving dark shadows nearly untouched
    const recovered = makeTestPatch();
    applyHdrToneMapToRgba(recovered, w, h, 0, 0, -80);
    expect(sampleLuma(recovered, w - 6, 16)).toBeLessThan(195);
    expect(Math.abs(sampleLuma(recovered, 6, 16) - 36)).toBeLessThan(6);

    // HDR 80 boosts fine midtone detail contrast AND compresses shadow/highlight extremes
    const hdrBuf = makeTestPatch();
    applyHdrToneMapToRgba(hdrBuf, w, h, 80, 0, 0);
    const midEven = sampleLuma(hdrBuf, Math.floor(w / 2), 16);
    const midOdd = sampleLuma(hdrBuf, Math.floor(w / 2) + 1, 16);
    expect(Math.abs(midEven - midOdd)).toBeGreaterThan(34); // original diff was 28
    expect(sampleLuma(hdrBuf, 6, 16)).toBeGreaterThan(48);
    expect(sampleLuma(hdrBuf, w - 6, 16)).toBeLessThan(214);

    // Summary badge reports HDR separately and combined with Tone
    expect(summarizeImageTransforms({ ...DEFAULT_IMAGE_TRANSFORMS, hdr: 45 })).toBe('HDR');
    expect(
      summarizeImageTransforms({ ...DEFAULT_IMAGE_TRANSFORMS, hdr: 45, shadows: 30 })
    ).toBe('HDR · Tone');
  });

  it('runs Fast Guided Filter HDR cleanly on >= 256px frames without edge halos', () => {
    const w = 320;
    const h = 260;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const v = x < 100 ? 34 : x < 220 ? 128 + ((x + y) % 2 === 0 ? 12 : -12) : 226;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
    applyHdrToneMapToRgba(data, w, h, 75, 40, -40);
    // Shadow region lifted, highlight region pulled down, midtone micro-contrast boosted
    expect(data[(130 * w + 40) * 4]).toBeGreaterThan(55);
    expect(data[(130 * w + 280) * 4]).toBeLessThan(205);
    const m0 = data[(130 * w + 160) * 4];
    const m1 = data[(130 * w + 161) * 4];
    expect(Math.abs(m0 - m1)).toBeGreaterThan(28);
  });

  it('reuses precomputed HdrLuminanceBase identically to uncached HDR tone mapping', () => {
    const w = 64;
    const h = 48;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        src[i] = Math.round((x / (w - 1)) * 255);
        src[i + 1] = Math.round((y / (h - 1)) * 255);
        src[i + 2] = Math.round(((x + y) / (w + h - 2)) * 255);
        src[i + 3] = 255;
      }
    }
    const uncached = new Uint8ClampedArray(src);
    const cached = new Uint8ClampedArray(src);
    const hdrBase = computeHdrLuminanceBase(src, w, h);

    applyHdrToneMapToRgba(uncached, w, h, 65, 35, -45);
    applyHdrToneMapToRgba(cached, w, h, 65, 35, -45, hdrBase);
    expect(Array.from(cached)).toEqual(Array.from(uncached));
  });

  it('clamps degenerate crop rects safely', () => {
    const clamped = clampCropRect({ x: Number.NaN, y: 2, width: -1, height: 0 });
    expect(clamped.width).toBe(MIN_CROP_FRACTION);
    expect(clamped.height).toBe(MIN_CROP_FRACTION);
    expect(clamped.x).toBe(0);
    expect(clamped.y).toBeCloseTo(1 - MIN_CROP_FRACTION, 5);
  });

  it('validates, summarizes, and renders all 4 Stylize & Shapes filters distinctly', () => {
    const parsed = validateImageTransforms({
      stylizeMode: 'hex-cells',
      stylizeScale: 150,
      stylizeOutline: -20,
    });
    expect(parsed.stylizeMode).toBe('hex-cells');
    expect(parsed.stylizeScale).toBe(100);
    expect(parsed.stylizeOutline).toBe(0);
    expect(hasStylizeFilter(parsed)).toBe(true);
    expect(isDefaultImageTransforms(parsed)).toBe(false);
    expect(summarizeImageTransforms(parsed)).toBe('Hex');

    const w = 64;
    const h = 48;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        src[o] = Math.round((x / (w - 1)) * 235 + 10);
        src[o + 1] = Math.round((y / (h - 1)) * 220 + 15);
        src[o + 2] = Math.round((((x * 3 + y * 5) % 64) / 63) * 200 + 25);
        src[o + 3] = 255;
      }
    }

    const modes: ImageStylizeMode[] = ['hex-cells', 'voronoi-facets', 'posterize', 'kuwahara'];
    const signatures = new Set<string>();
    for (const mode of modes) {
      const copy = new Uint8ClampedArray(src);
      applyStylizeFilterToRgba(copy, w, h, mode, 45, 50);
      expect(Array.from(copy)).not.toEqual(Array.from(src));
      const sample = [
        (10 * w + 12) * 4,
        (24 * w + 32) * 4,
        (36 * w + 48) * 4,
      ]
        .map((o) => `${copy[o]},${copy[o + 1]},${copy[o + 2]}`)
        .join('|');
      signatures.add(sample);
    }
    expect(signatures.size).toBe(4);
  });
});
