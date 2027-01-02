import { describe, expect, it } from 'vitest';
import { generateWatercolor } from '../watercolorEngine';
import {
  DEFAULT_WATERCOLOR_PARAMS,
  type WatercolorStyleMode,
  type WatercolorUnderpaintingType,
  type WatercolorWashGeometry,
} from '../watercolorTypesAndComposite';

function makeTestImage(width = 64, height = 48): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      // Top-left bright highlight (should reserve white), middle colorful form, bottom-right deep shadow
      if (x < 18 && y < 14) {
        rgba[o] = 252; rgba[o + 1] = 251; rgba[o + 2] = 246;
      } else if (x > 42 && y > 30) {
        rgba[o] = 28; rgba[o + 1] = 36; rgba[o + 2] = 74;
      } else {
        rgba[o] = Math.round(90 + (x / width) * 120);
        rgba[o + 1] = Math.round(145 - (y / height) * 65);
        rgba[o + 2] = Math.round(60 + (y / height) * 110);
      }
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

describe('watercolorEngine', () => {
  it('preserves bare paper whites inside maskingMap and dries lighter than wet preview', () => {
    const src = makeTestImage();
    const res = generateWatercolor(src, 64, 48, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: true,
      reserveWhiteThreshold: 0.9,
      dryingShift: 0.18,
    });

    // Top-left highlight pixel should remain masked and near bare paper
    const hiIdx = 4 * 64 + 4;
    expect(res.maskingMap[hiIdx]).toBeGreaterThan(0.5);

    // Mean dried luminance must be strictly brighter than wetPreviewRgba on painted pixels
    let drySum = 0;
    let wetSum = 0;
    for (let i = 0; i < 64 * 48; i++) {
      if (res.washDensity[i] > 0.25) {
        const o = i * 4;
        drySum += res.compositeRgba[o] + res.compositeRgba[o + 1] + res.compositeRgba[o + 2];
        wetSum += res.wetPreviewRgba[o] + res.wetPreviewRgba[o + 1] + res.wetPreviewRgba[o + 2];
      }
    }
    expect(drySum).toBeGreaterThan(wetSum);
  });

  it('produces distinct underpainting outputs across all 5 Crash Course types', () => {
    const src = makeTestImage();
    const types: WatercolorUnderpaintingType[] = [
      'value-monochrome',
      'temperature',
      'toned-ground',
      'complementary',
      'shadows-first',
    ];
    const signatures = new Set<string>();
    for (const underpaintingType of types) {
      const res = generateWatercolor(src, 64, 48, {
        ...DEFAULT_WATERCOLOR_PARAMS,
        tapeBorderPct: 0,
        underpaintingType,
      });
      // Sample representative pixels across the isolated underpainting buffer
      const sig = [
        res.underpaintingRgba[(24 * 64 + 24) * 4],
        res.underpaintingRgba[(24 * 64 + 24) * 4 + 1],
        res.underpaintingRgba[(24 * 64 + 24) * 4 + 2],
        res.underpaintingRgba[(40 * 64 + 54) * 4],
        res.underpaintingRgba[(40 * 64 + 54) * 4 + 2],
      ].join(',');
      signatures.add(sig);
    }
    expect(signatures.size).toBe(5);
  });

  it('triggers Crash Course Section 12 preflight cautions for damp blooms and >2 texture tricks', () => {
    const src = makeTestImage();
    const res = generateWatercolor(src, 64, 48, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      paperWetness: 'damp',
      consistency: 'tea',
      paperFiber: 'cellulose',
      textures: {
        salt: 0.5,
        alcohol: 0.5,
        plasticWrap: 0.5,
        spatter: 0,
        deliberateBlooms: 0,
      },
    });
    expect(res.preflight.status).toBe('caution');
    expect(res.preflight.warnings.some((w) => w.includes('Damp paper danger zone'))).toBe(true);
    expect(res.preflight.warnings.some((w) => w.includes('texture tricks active'))).toBe(true);
    expect(res.preflight.warnings.some((w) => w.includes('Streaky wash risk'))).toBe(true);
  });

  it('detailLevel controls wash simplification (low detail smooths high-frequency texture more than fine detail)', () => {
    // High-frequency checkerboard noise image
    const w = 64;
    const h = 48;
    const noisy = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const hi = ((x + y) & 1) === 0;
        noisy[o] = hi ? 210 : 45;
        noisy[o + 1] = hi ? 180 : 60;
        noisy[o + 2] = hi ? 70 : 155;
        noisy[o + 3] = 255;
      }
    }

    const loose = generateWatercolor(noisy, w, h, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      detailLevel: 0.05,
    });
    const fine = generateWatercolor(noisy, w, h, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      detailLevel: 0.98,
    });

    const meanAdjDiff = (rgba: Uint8ClampedArray) => {
      let sum = 0;
      let cnt = 0;
      for (let y = 4; y < h - 4; y++) {
        for (let x = 4; x < w - 5; x++) {
          const a = (y * w + x) * 4;
          const b = a + 4;
          sum += Math.abs(rgba[a] - rgba[b]) + Math.abs(rgba[a + 1] - rgba[b + 1]) + Math.abs(rgba[a + 2] - rgba[b + 2]);
          cnt++;
        }
      }
      return sum / cnt;
    };

    expect(meanAdjDiff(loose.compositeRgba)).toBeLessThan(meanAdjDiff(fine.compositeRgba));
  });

  it('produces distinct painterly results across all 4 WatercolorStyleModes and populates washShapesRgba', () => {
    const src = makeTestImage(64, 48);
    const styles: WatercolorStyleMode[] = [
      'layered-glaze',
      'loose-alla-prima',
      'line-and-wash',
      'botanical-crisp',
    ];
    const signatures = new Set<string>();

    for (const styleMode of styles) {
      const res = generateWatercolor(src, 64, 48, {
        ...DEFAULT_WATERCOLOR_PARAMS,
        tapeBorderPct: 0,
        styleMode,
      });
      expect(res.washShapesRgba.length).toBe(64 * 48 * 4);
      // Sample across highlight, midtone, edge, and shadow
      const pts = [
        (16 * 64 + 28) * 4,
        (24 * 64 + 34) * 4,
        (32 * 64 + 42) * 4,
        (38 * 64 + 52) * 4,
      ];
      const sig = pts
        .map((o) => `${res.compositeRgba[o]},${res.compositeRgba[o + 1]},${res.compositeRgba[o + 2]}`)
        .join('|');
      signatures.add(sig);
    }

    expect(signatures.size).toBe(4);
  });

  it('streams progressive frames via onProgress across wash passes', () => {
    const src = makeTestImage(64, 48);
    const stages: string[] = [];
    let previewCount = 0;

    generateWatercolor(
      src,
      64,
      48,
      {
        ...DEFAULT_WATERCOLOR_PARAMS,
        tapeBorderPct: 0,
        glazePasses: 3,
      },
      {
        onProgress: (progress) => {
          stages.push(progress.stage);
          if (progress.rgba && progress.rgba.length === 64 * 48 * 4) {
            previewCount++;
          }
        },
      }
    );

    expect(stages.length).toBeGreaterThanOrEqual(3);
    expect(previewCount).toBeGreaterThanOrEqual(2);
  });

  it('merges uniform flat color areas into a unified wash shape without hexagonal cell borders', () => {
    const w = 64;
    const h = 48;
    const flat = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      flat[o] = 110;
      flat[o + 1] = 158;
      flat[o + 2] = 198;
      flat[o + 3] = 255;
    }

    const res = generateWatercolor(flat, w, h, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
      styleMode: 'layered-glaze',
    });

    // In washShapesRgba, internal borders between unmerged superpixels darken RGB by 0.72x.
    // A uniform sky must merge into 1 wash shape so interior pixels have identical RGB (zero internal hex seams).
    const refO = (24 * w + 32) * 4;
    const refR = res.washShapesRgba[refO];
    const refG = res.washShapesRgba[refO + 1];
    const refB = res.washShapesRgba[refO + 2];
    let seamPixels = 0;
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const o = (y * w + x) * 4;
        if (
          res.washShapesRgba[o] !== refR ||
          res.washShapesRgba[o + 1] !== refG ||
          res.washShapesRgba[o + 2] !== refB
        ) {
          seamPixels++;
        }
      }
    }
    expect(seamPixels).toBe(0);
  });

  it('produces distinct wash cell structures across organic, faceted, and hexagonal washGeometry modes', () => {
    const src = makeTestImage(64, 48);
    const geometries: WatercolorWashGeometry[] = ['organic', 'faceted', 'hexagonal'];
    const signatures = new Set<string>();

    for (const washGeometry of geometries) {
      const res = generateWatercolor(src, 64, 48, {
        ...DEFAULT_WATERCOLOR_PARAMS,
        tapeBorderPct: 0,
        maskingFluidEnabled: false,
        washGeometry,
      });
      // Count border-shaded pixels in washShapesRgba and sample representative pixels
      let borderHash = 0;
      for (let i = 0; i < 64 * 48 * 4; i += 17) {
        borderHash = (borderHash * 31 + res.washShapesRgba[i]) | 0;
      }
      signatures.add(String(borderHash));
    }

    expect(signatures.size).toBe(3);
  });

  it('keeps bright sunlit colors luminous instead of crushing them dark, and responds to vibrancy', () => {
    const w = 48;
    const h = 48;
    // Bright sunlit cyan sky + golden sunlit yellow lower half
    const sunny = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (y < h / 2) {
          sunny[o] = 115; sunny[o + 1] = 190; sunny[o + 2] = 240;
        } else {
          sunny[o] = 245; sunny[o + 1] = 205; sunny[o + 2] = 55;
        }
        sunny[o + 3] = 255;
      }
    }

    const muted = generateWatercolor(sunny, w, h, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
      vibrancy: 0.75,
    });
    const vibrant = generateWatercolor(sunny, w, h, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
      vibrancy: 1.45,
    });

    const measureStats = (rgba: Uint8ClampedArray) => {
      let lumSum = 0;
      let satSum = 0;
      const n = w * h;
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        const r = rgba[o];
        const g = rgba[o + 1];
        const b = rgba[o + 2];
        lumSum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        satSum += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      }
      return { meanLum: lumSum / n, meanSat: satSum / n };
    };

    const mStats = measureStats(muted.compositeRgba);
    const vStats = measureStats(vibrant.compositeRgba);

    // Sunlit painting must stay genuinely bright (mean luminance > 0.62, not dark mud)
    expect(vStats.meanLum).toBeGreaterThan(0.62);
    // Higher vibrancy produces visibly richer pigment chroma
    expect(vStats.meanSat).toBeGreaterThan(mStats.meanSat + 0.06);
  });

  it('auto-limits active pigments strictly to maxPigments (e.g. Limited Triad = 3)', () => {
    const src = makeTestImage(64, 48);
    const triad = generateWatercolor(src, 64, 48, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      paletteMode: 'studio-14',
      maxPigments: 3,
      tapeBorderPct: 0,
    });
    expect(triad.pigments.length).toBe(3);

    const duo = generateWatercolor(src, 64, 48, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      paletteMode: 'starter-8',
      maxPigments: 2,
      tapeBorderPct: 0,
    });
    expect(duo.pigments.length).toBe(2);
  });

  it('distinguishes dominant-hue vs cross-edge average sampling on hexagonal edge cells', () => {
    const w = 64;
    const h = 48;
    // Sharp diagonal split of bright yellow vs deep blue so boundary hexagons straddle both colors!
    const split = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (x + y < 56) {
          split[o] = 248; split[o + 1] = 222; split[o + 2] = 32;
        } else {
          split[o] = 22; split[o + 1] = 72; split[o + 2] = 205;
        }
        split[o + 3] = 255;
      }
    }

    const dom = generateWatercolor(split, w, h, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
      washGeometry: 'hexagonal',
      washColorSampling: 'dominant',
      detailLevel: 0.95,
      brushScale: 1.4,
    });
    const avg = generateWatercolor(split, w, h, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
      washGeometry: 'hexagonal',
      washColorSampling: 'average',
      detailLevel: 0.95,
      brushScale: 1.4,
    });

    // Along the diagonal seam, dominant-hue sampling snaps boundary hexagons to pure yellow or blue,
    // whereas cross-edge averaging blends them into a green/gray intermediate mix
    let seamDiff = 0;
    for (let y = 4; y < h - 4; y++) {
      for (let x = 4; x < w - 4; x++) {
        const o = (y * w + x) * 4;
        seamDiff +=
          Math.abs(dom.washShapesRgba[o] - avg.washShapesRgba[o]) +
          Math.abs(dom.washShapesRgba[o + 1] - avg.washShapesRgba[o + 1]) +
          Math.abs(dom.washShapesRgba[o + 2] - avg.washShapesRgba[o + 2]);
      }
    }
    expect(seamDiff).toBeGreaterThan(200);
  });

  it('preserves distinct blue sky, forest green valley, and warm autumn foliage hues without collapsing into gray', () => {
    const w = 96;
    const h = 72;
    const landscape = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (y < 24) {
          // Bright blue sky
          landscape[o] = 112;
          landscape[o + 1] = 178;
          landscape[o + 2] = 242;
        } else if (y < 48) {
          // Muted olive/forest green valley
          landscape[o] = 86;
          landscape[o + 1] = 118;
          landscape[o + 2] = 74;
        } else {
          // Warm crimson/burnt-orange autumn trees
          landscape[o] = 158;
          landscape[o + 1] = 68;
          landscape[o + 2] = 36;
        }
        landscape[o + 3] = 255;
      }
    }

    const res = generateWatercolor(landscape, w, h, {
      ...DEFAULT_WATERCOLOR_PARAMS,
      tapeBorderPct: 0,
      maskingFluidEnabled: false,
    });

    const bandAvg = (y0: number, y1: number) => {
      let r = 0, g = 0, b = 0, cnt = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = 8; x < w - 8; x++) {
          const o = (y * w + x) * 4;
          r += res.compositeRgba[o];
          g += res.compositeRgba[o + 1];
          b += res.compositeRgba[o + 2];
          cnt++;
        }
      }
      return { r: r / cnt, g: g / cnt, b: b / cnt };
    };

    const sky = bandAvg(4, 20);
    const valley = bandAvg(28, 44);
    const trees = bandAvg(52, 68);

    // Sky must stay visibly blue (not washed out to blank white)
    expect(sky.b - sky.r).toBeGreaterThan(25);
    // Green forest valley must retain green dominance (not collapse into purple/gray)
    expect(valley.g).toBeGreaterThan(valley.r + 4);
    expect(valley.g).toBeGreaterThan(valley.b + 4);
    // Foreground autumn trees must remain distinctly warm red-orange
    expect(trees.r - trees.b).toBeGreaterThan(35);

    // Multiple pigment families should be active (not >85% collapsed to Ultramarine + Burnt Sienna)
    const activeCount = res.pigments.filter((p) => p.coveragePct >= 5).length;
    expect(activeCount).toBeGreaterThanOrEqual(3);
  });

  it('produces seamless cold-press paper grain across the 512px tile boundary', () => {
    const w = 528;
    const h = 32;
    const flat = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      flat[o] = 140;
      flat[o + 1] = 175;
      flat[o + 2] = 215;
      flat[o + 3] = 255;
    }

    const res = generateWatercolor(
      flat,
      w,
      h,
      {
        ...DEFAULT_WATERCOLOR_PARAMS,
        paperFinish: 'cold-press',
        tapeBorderPct: 0,
        maskingFluidEnabled: false,
      },
      { previewOnly: true }
    );

    // Compare mean step across x = 511 -> 512 against neighboring interior column steps
    let seamStep = 0;
    let interiorStep = 0;
    for (let y = 2; y < h - 2; y++) {
      const row = y * w;
      seamStep += Math.abs(res.paperHeight[row + 512] - res.paperHeight[row + 511]);
      interiorStep += Math.abs(res.paperHeight[row + 510] - res.paperHeight[row + 509]);
    }
    const avgSeam = seamStep / (h - 4);
    const avgInterior = interiorStep / (h - 4);
    expect(avgSeam).toBeLessThan(avgInterior * 1.45 + 0.02);
  });
});
