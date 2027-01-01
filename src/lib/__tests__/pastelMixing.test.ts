import { describe, expect, it } from 'vitest';
import { rgbToLab } from '../colorMath';
import {
  DEFAULT_PASTEL_PARAMS,
  NEOCOLOR_II_30_SET,
  applyWetBrushSimulation,
  buildPastelRecipeNotes,
  generatePastelChalk,
} from '../pastelChalk';
import {
  mixRgbSubtractiveFast,
  simulatePastelMix,
  solvePastelRecipes,
} from '../pastelMixing';
import {
  applyTouchUpOpWithDelta,
  cloneWorkingSurface,
  restoreSurfacePatch,
} from '../pastelTouchUp';

describe('pastelMixing — Kubelka-Munk spectral pastel mixing', () => {
  it('encodes valid opacity and tintStrength physics metadata on all 30 Neocolor II sticks', () => {
    expect(NEOCOLOR_II_30_SET.length).toBe(30);
    for (const st of NEOCOLOR_II_30_SET) {
      expect(['opaque', 'semi-opaque', 'semi-transparent']).toContain(st.opacity);
      expect(st.opacityFactor).toBeGreaterThanOrEqual(0.45);
      expect(st.opacityFactor).toBeLessThanOrEqual(0.98);
      expect(st.tintStrength).toBeGreaterThanOrEqual(0.4);
      expect(st.tintStrength).toBeLessThanOrEqual(2.5);
    }
    const prussian = NEOCOLOR_II_30_SET.find((s) => s.code === '159')!;
    const yellow = NEOCOLOR_II_30_SET.find((s) => s.code === '010')!;
    const white = NEOCOLOR_II_30_SET.find((s) => s.code === '001')!;
    expect(prussian.tintStrength).toBeGreaterThan(yellow.tintStrength * 2.5);
    expect(white.opacity).toBe('opaque');
    expect(prussian.opacity).toBe('semi-transparent');
  });

  it('preserves exact endpoints in mixRgbSubtractiveFast and mixes Yellow + Blue to authentic green', () => {
    // Endpoint exactness (zero Smits round-trip drift)
    expect(mixRgbSubtractiveFast(255, 224, 0, 36, 73, 154, 0)).toEqual([255, 224, 0]);
    expect(mixRgbSubtractiveFast(255, 224, 0, 36, 73, 154, 1)).toEqual([36, 73, 154]);
    expect(mixRgbSubtractiveFast(36, 73, 154, 36, 73, 154, 0.5)).toEqual([36, 73, 154]);

    // Yellow (010) + Cobalt Blue (160) -> authentic green (G dominates R & B, negative Lab a*)
    const [r, g, b] = mixRgbSubtractiveFast(255, 224, 0, 30, 114, 185, 0.45);
    expect(g).toBeGreaterThan(r + 20);
    expect(g).toBeGreaterThan(b + 15);
    const [, aLab] = rgbToLab(r, g, b);
    expect(aLab).toBeLessThan(-18);
  });

  it('accounts for real tinting strength dominance and substrate opacity in simulatePastelMix', () => {
    const withPhysics = simulatePastelMix(
      [
        { code: '010', weight: 80 }, // Yellow (0.62x tint)
        { code: '159', weight: 20 }, // Prussian Blue (1.95x tint)
      ],
      { paperHex: '#f5f1e8', medium: 'neocolor-ii', usePigmentPhysics: true }
    )!;
    const uniformTint = simulatePastelMix(
      [
        { code: '010', weight: 80 },
        { code: '159', weight: 20 },
      ],
      { paperHex: '#f5f1e8', medium: 'neocolor-ii', usePigmentPhysics: false }
    )!;

    expect(withPhysics).not.toBeNull();
    // 20% physical Prussian Blue exerts > 40% effective tint share due to 3.1x tinting strength
    const prussianIng = withPhysics.ingredients.find((i) => i.code === '159')!;
    expect(prussianIng.effectiveTintShare).toBeGreaterThan(0.4);
    // High-tinting Prussian Blue pulls the 80/20 mix significantly darker than equal-strength mixing
    const [lPhys, aPhys] = rgbToLab(...withPhysics.dryBlendedRgb);
    const [lUnif] = rgbToLab(...uniformTint.dryBlendedRgb);
    expect(lPhys).toBeLessThan(lUnif - 5);
    expect(aPhys).toBeLessThan(-10); // Still clearly green!
    expect(withPhysics.subtractiveShiftDeltaE).toBeGreaterThan(10);
    expect(withPhysics.physicalNotes.some((n) => n.includes('tinting power'))).toBe(true);

    // Wet-activated glaze has lower scattering S, so substrate tone (dark vs. light paper) shows through strongly
    const wetOnLight = simulatePastelMix([{ code: '010', weight: 100 }], {
      paperHex: '#f5f1e8',
      medium: 'neocolor-ii',
      pressure: 0.5,
    })!;
    const wetOnDark = simulatePastelMix([{ code: '010', weight: 100 }], {
      paperHex: '#20242a',
      medium: 'neocolor-ii',
      pressure: 0.5,
    })!;
    const [lWetLight] = rgbToLab(...wetOnLight.wetGlazeRgb);
    const [lWetDark] = rgbToLab(...wetOnDark.wetGlazeRgb);
    expect(lWetLight).toBeGreaterThan(lWetDark + 20);
    expect(wetOnLight.opacityEstimate).toBeGreaterThan(0.5);
    expect(wetOnLight.opacityEstimate).toBeLessThanOrEqual(1);
  });

  it('solves green target colors from a limited primary tin (no green sticks) and suggests missing sticks when gamut-limited', () => {
    // Only 5 classic primaries/neutrals enabled — NO green sticks!
    const primaryTin = ['001', '009', '010', '070', '140', '160'];
    const greenSolve = solvePastelRecipes('#3e8e4d', primaryTin, {
      paperHex: '#f5f1e8',
      medium: 'neocolor-ii',
      maxSticks: 2,
      topK: 5,
    });

    expect(greenSolve.recipes.length).toBeGreaterThan(0);
    const best = greenSolve.recipes[0];
    expect(best.ingredients.length).toBe(2);
    const codes = best.ingredients.map((i) => i.code);
    expect(codes).toContain('010'); // Yellow
    expect(codes.some((c) => c === '140' || c === '160')).toBe(true); // Blue
    expect(best.deltaE).toBeLessThan(8);

    // Severely gamut-limited tin trying to hit vibrant Scarlet (#E2242A)
    const limitedTin = ['001', '009', '010'];
    const redSolve = solvePastelRecipes('#e2242a', limitedTin, {
      paperHex: '#f5f1e8',
      medium: 'neocolor-ii',
      maxSticks: 2,
    });
    expect(redSolve.gamutStatus).toBe('out-of-gamut');
    expect(redSolve.suggestedMissingStick).toBeDefined();
    expect(redSolve.suggestedMissingStick!.improvedDeltaE).toBeLessThan(redSolve.bestDeltaE - 15);
  });

  it('renders genuine green from only Yellow + Ultramarine sticks via 2-stick Kubelka-Munk matching & reports mix recipes', () => {
    const w = 56;
    const h = 56;
    // Solid leaf green image
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 62;
      rgba[i + 1] = 142;
      rgba[i + 2] = 74;
      rgba[i + 3] = 255;
    }

    // Enable ONLY 010 Yellow and 140 Ultramarine
    const disabled = NEOCOLOR_II_30_SET.filter(
      (s) => s.code !== '010' && s.code !== '140'
    ).map((s) => s.code);

    const kmRes = generatePastelChalk(rgba, w, h, {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii',
      physicalScaleLock: false,
      strokeWidth: 6,
      strokeLength: 18,
      toothStrength: 0,
      pressure: 1.0,
      smudgeAmount: 0.2,
      waterWash: 0,
      vibrancy: 1.0,
      chalkiness: 0,
      trueStickColor: true,
      subtractiveMixing: true,
      allowStickMixes: true,
      mixBlendStrength: 0.85,
      stickCount: 2,
      disabledStickCodes: disabled,
    });

    // Discovers the 010 Yellow + 140 Ultramarine mix recipe and includes it in printable notes
    expect(kmRes.mixRecipes.length).toBeGreaterThan(0);
    const topMix = kmRes.mixRecipes[0];
    const mixCodes = [topMix.primaryCode, topMix.secondaryCode].sort();
    expect(mixCodes).toEqual(['010', '140']);
    expect(topMix.coveragePct).toBeGreaterThan(50);

    const notes = buildPastelRecipeNotes('forest', DEFAULT_PASTEL_PARAMS, kmRes);
    expect(notes).toContain('2-STICK SUBTRACTIVE MIX RECIPES');
    expect(notes).toContain('010');
    expect(notes).toContain('140');

    // Average rendered pigment across covered pixels must be genuinely green (negative Lab a*, G > R & B)
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let count = 0;
    for (let p = 0; p < w * h; p++) {
      if (kmRes.depositMap[p] < 0.7) continue;
      sumR += kmRes.pigmentRgb[p * 3];
      sumG += kmRes.pigmentRgb[p * 3 + 1];
      sumB += kmRes.pigmentRgb[p * 3 + 2];
      count++;
    }
    expect(count).toBeGreaterThan(w * h * 0.5);
    const avgR = sumR / count;
    const avgG = sumG / count;
    const avgB = sumB / count;
    expect(avgG).toBeGreaterThan(avgR + 10);
    expect(avgG).toBeGreaterThan(avgB + 10);
    const [, avgA] = rgbToLab(avgR, avgG, avgB);
    expect(avgA).toBeLessThan(-10);
  });

  it('mixes Yellow and Blue wet washes subtractively to green in capillary valleys', () => {
    const w = 32;
    const h = 32;
    const n = w * h;
    const paperHeight = new Float32Array(n);
    const dryPigmentRgb = new Uint8ClampedArray(n * 3);
    const dryDeposit = new Float32Array(n).fill(0.9);
    const wetPigmentRgb = new Uint8ClampedArray(n * 3);
    const wetDeposit = new Float32Array(n);
    const waterMap = new Float32Array(n).fill(0.9);
    const wetEdgeRing = new Float32Array(n);
    const impastoHeight = new Float32Array(n).fill(0.4);

    // Left half Yellow, right half Cobalt Blue, central vertical valley at x = 15..16
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        paperHeight[p] = x === 15 || x === 16 ? 0.05 : 0.85;
        const j = p * 3;
        if (x < 16) {
          dryPigmentRgb[j] = 255;
          dryPigmentRgb[j + 1] = 224;
          dryPigmentRgb[j + 2] = 0;
        } else {
          dryPigmentRgb[j] = 30;
          dryPigmentRgb[j + 1] = 114;
          dryPigmentRgb[j + 2] = 185;
        }
      }
    }

    applyWetBrushSimulation({
      width: w,
      height: h,
      paperHeight,
      dryPigmentRgb,
      dryDeposit,
      wetPigmentRgb,
      wetDeposit,
      waterMap,
      wetEdgeRing,
      impastoHeight,
      medium: 'neocolor-ii',
      waterLoad: 0.9,
      subtractiveMixing: true,
    });

    // At the seam valley (x = 15..16, y = 16), yellow + blue wash pooled into green
    const pSeam = 16 * w + 16;
    const r = wetPigmentRgb[pSeam * 3];
    const g = wetPigmentRgb[pSeam * 3 + 1];
    const b = wetPigmentRgb[pSeam * 3 + 2];
    expect(g).toBeGreaterThan(r + 10);
    expect(g).toBeGreaterThan(b + 5);
    const [, aLab] = rgbToLab(r, g, b);
    expect(aLab).toBeLessThan(-10);
  });

  it('supports subtractive manual paint overlap, mixed-stick brush, smudge, and dirty-rect undo', () => {
    const w = 48;
    const h = 48;
    // Start with a solid Yellow (010) base canvas
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 255;
      rgba[i + 1] = 224;
      rgba[i + 2] = 0;
      rgba[i + 3] = 255;
    }

    const baseParams = {
      ...DEFAULT_PASTEL_PARAMS,
      medium: 'neocolor-ii' as const,
      physicalScaleLock: false,
      toothStrength: 0,
      pressure: 1.0,
      smudgeAmount: 0,
      waterWash: 0,
      trueStickColor: true,
      subtractiveMixing: true,
      stickCount: 1,
      disabledStickCodes: NEOCOLOR_II_30_SET.filter((s) => s.code !== '010').map((s) => s.code),
    };
    const base = generatePastelChalk(rgba, w, h, baseParams);
    const surface = cloneWorkingSurface(base);

    // Paint Cobalt Blue (160) lightly over Yellow -> should blend subtractively to green
    const entry = applyTouchUpOpWithDelta(
      surface,
      {
        id: 'blue-over-yellow',
        tool: 'paint',
        stickCode: '160',
        brushRadiusPx: 8,
        strength: 0.4,
        waterLoad: 0.5,
        points: [{ x: 24, y: 24 }],
      },
      baseParams
    );
    expect(entry).not.toBeNull();
    const pCenter = 24 * w + 24;
    const [, aOverlap] = rgbToLab(
      surface.dryPigmentRgb[pCenter * 3],
      surface.dryPigmentRgb[pCenter * 3 + 1],
      surface.dryPigmentRgb[pCenter * 3 + 2]
    );
    expect(aOverlap).toBeLessThan(-10);

    // Dirty-rect undo restores pure yellow cleanly
    restoreSurfacePatch(surface, entry!.before);
    expect(surface.dryPigmentRgb[pCenter * 3]).toBe(255);
    expect(surface.dryPigmentRgb[pCenter * 3 + 1]).toBe(224);
    expect(surface.dryPigmentRgb[pCenter * 3 + 2]).toBe(0);

    // Paint with a 2-stick mixed brush (010 Yellow 60% + 160 Cobalt Blue 40%)
    const mixEntry = applyTouchUpOpWithDelta(
      surface,
      {
        id: 'mixed-brush',
        tool: 'paint',
        stickCode: '010',
        mixStickCode: '160',
        mixRatio: 0.4,
        brushRadiusPx: 8,
        strength: 0.9,
        waterLoad: 0.5,
        points: [{ x: 16, y: 16 }],
      },
      baseParams
    );
    expect(mixEntry).not.toBeNull();
    const pMix = 16 * w + 16;
    const [, aMix] = rgbToLab(
      surface.dryPigmentRgb[pMix * 3],
      surface.dryPigmentRgb[pMix * 3 + 1],
      surface.dryPigmentRgb[pMix * 3 + 2]
    );
    expect(aMix).toBeLessThan(-12);
  });

  it('solves 3-stick recipes cleanly across all 30 sticks with deterministic ranked output', () => {
    const all30 = NEOCOLOR_II_30_SET.map((s) => s.code);
    const res1 = solvePastelRecipes('#6b8e78', all30, {
      paperHex: '#f5f1e8',
      medium: 'neocolor-ii',
      maxSticks: 3,
      topK: 5,
    });
    const res2 = solvePastelRecipes('#6b8e78', all30, {
      paperHex: '#f5f1e8',
      medium: 'neocolor-ii',
      maxSticks: 3,
      topK: 5,
    });

    expect(res1.recipes.length).toBe(5);
    expect(res1.bestDeltaE).toBeLessThan(4.5);
    expect(res1).toEqual(res2);
    for (let i = 1; i < res1.recipes.length; i++) {
      expect(res1.recipes[i].score).toBeGreaterThanOrEqual(res1.recipes[i - 1].score);
    }
  });
});
