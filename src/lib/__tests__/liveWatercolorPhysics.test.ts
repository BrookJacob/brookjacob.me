import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIVE_CONTROLS_NEOCOLOR,
  DEFAULT_LIVE_CONTROLS_WATERCOLOR,
  DEFAULT_LIVE_PHYSICS_CONFIG,
} from '../liveWatercolorConfig';
import {
  applyLiveStrokeSegment,
  captureLiveAfterPatch,
  compositeLiveWatercolor,
  computeLiveConservationTotals,
  createLiveCowSnapshot,
  createLiveWatercolorState,
  dryLiveWatercolorNow,
  finalizeLivePatchFromCow,
  restoreLiveTiledPatch,
  stepLiveWatercolorSim,
  type LivePigmentSpec,
} from '../liveWatercolorPhysics';

const YELLOW_PIGMENT: LivePigmentSpec = {
  r: 248,
  g: 224,
  b: 20,
  opacity: 0.72,
  solubility: 0.88,
  staining: 0.3,
  granulation: 0.1,
};

const BLUE_PIGMENT: LivePigmentSpec = {
  r: 18,
  g: 72,
  b: 196,
  opacity: 0.58,
  solubility: 0.88,
  staining: 0.35,
  granulation: 0.25,
};

const HIGH_STAIN_BLUE: LivePigmentSpec = {
  r: 12,
  g: 68,
  b: 165,
  opacity: 0.18,
  solubility: 0.9,
  staining: 0.94,
  granulation: 0.05,
};

const WHITE_NEOCOLOR: LivePigmentSpec = {
  r: 255,
  g: 255,
  b: 255,
  opacity: 0.96,
  solubility: 0.82,
  staining: 0.2,
  granulation: 0.1,
};

describe('liveWatercolorPhysics (Section 15 Behavioral & Engineering Spec)', () => {
  it('1 & 2: water over a light stroke mostly dissolves into tint, while heavy stroke keeps stronger color and surviving line', () => {
    const lightState = createLiveWatercolorState({ fullWidth: 48, fullHeight: 48, simScale: 1, seed: 42 });
    const heavyState = createLiveWatercolorState({ fullWidth: 48, fullHeight: 48, simScale: 1, seed: 42 });

    // Draw identical horizontal dry strokes at light (0.22) vs heavy (0.95) pressure
    applyLiveStrokeSegment(lightState, 10, 24, 38, 24, {
      tool: 'dry-stick',
      radiusFullPx: 5,
      pressure: 0.22,
      waterLoad: 0,
      agitation: 0,
      pigment: BLUE_PIGMENT,
    });
    applyLiveStrokeSegment(heavyState, 10, 24, 38, 24, {
      tool: 'dry-stick',
      radiusFullPx: 5,
      pressure: 0.95,
      waterLoad: 0,
      agitation: 0,
      pigment: BLUE_PIGMENT,
    });

    const lightInitialDry = computeLiveConservationTotals(lightState).dryPigment;
    const heavyInitialDry = computeLiveConservationTotals(heavyState).dryPigment;
    expect(lightInitialDry).toBeGreaterThan(0.1);
    expect(heavyInitialDry).toBeGreaterThan(lightInitialDry * 2.5);

    // Brush identical water load & moderate agitation over both
    for (const s of [lightState, heavyState]) {
      applyLiveStrokeSegment(s, 8, 24, 40, 24, {
        tool: 'wet-brush',
        radiusFullPx: 7,
        pressure: 0.75,
        waterLoad: 0.75,
        agitation: 0.35,
      });
      stepLiveWatercolorSim(s, { ...DEFAULT_LIVE_CONTROLS_NEOCOLOR, tiltDeg: 0 }, DEFAULT_LIVE_PHYSICS_CONFIG, 14);
    }

    const lightAfter = computeLiveConservationTotals(lightState);
    const heavyAfter = computeLiveConservationTotals(heavyState);

    const lightSurvivingRatio = lightAfter.dryPigment / lightInitialDry;
    const heavySurvivingRatio = heavyAfter.dryPigment / heavyInitialDry;

    // Light stroke dissolves almost completely into wash; heavy stroke retains a higher surviving dry line ratio & much more dry wax
    expect(lightSurvivingRatio).toBeLessThan(0.35);
    expect(heavySurvivingRatio).toBeGreaterThan(lightSurvivingRatio + 0.15);
    expect(heavyAfter.dryPigment).toBeGreaterThan(lightAfter.dryPigment * 4);
    expect(heavyAfter.totalPigment).toBeGreaterThan(lightAfter.totalPigment * 2.5);
  });

  it('3: drop of water into a damp wash creates an irregular bloom with paler center and darker rim', () => {
    const state = createLiveWatercolorState({
      fullWidth: 48,
      fullHeight: 48,
      simScale: 1,
      paperFinish: 'rough',
      paperTextureStrength: 1.2,
      seed: 99,
    });

    // Lay a uniform wet wash and let it reach damp state (absorbed sat > 0, thin surface water)
    for (let y = 6; y < 42; y++) {
      for (let x = 6; x < 42; x++) {
        applyLiveStrokeSegment(state, x, y, x, y, {
          tool: 'wash-brush',
          radiusFullPx: 1.2,
          pressure: 0.55,
          waterLoad: 0.45,
          agitation: 0.1,
          pigment: BLUE_PIGMENT,
        });
      }
    }
    // Step into damp regime
    stepLiveWatercolorSim(
      state,
      { ...DEFAULT_LIVE_CONTROLS_WATERCOLOR, tiltDeg: 0, dryingSpeed: 1.2, absorbency: 0.85 },
      DEFAULT_LIVE_PHYSICS_CONFIG,
      20
    );
    // Ensure uniform damp paper condition (low surface water, meaningful paper saturation, settled pigment)
    for (let y = 6; y < 42; y++) {
      for (let x = 6; x < 42; x++) {
        const p = y * 48 + x;
        state.water[p] = 0.025;
        state.sat[p] = 0.36;
      }
    }

    // Drop clean water at the center (24, 24)
    applyLiveStrokeSegment(state, 24, 24, 24, 24, {
      tool: 'water-drop',
      radiusFullPx: 5,
      pressure: 1.0,
      waterLoad: 1.0,
      agitation: 0.4,
    });

    stepLiveWatercolorSim(
      state,
      { ...DEFAULT_LIVE_CONTROLS_WATERCOLOR, tiltDeg: 0, dryingSpeed: 1.1, absorbency: 0.55 },
      DEFAULT_LIVE_PHYSICS_CONFIG,
      35
    );

    let centerMass = 0;
    let centerCount = 0;
    let rimMass = 0;
    let rimCount = 0;
    const rimSamples: number[] = [];

    for (let y = 6; y < 42; y++) {
      for (let x = 6; x < 42; x++) {
        const d = Math.hypot(x - 24, y - 24);
        const p = y * 48 + x;
        const m = state.depMass[p] + state.suspMass[p];
        if (d <= 2.6) {
          centerMass += m;
          centerCount++;
        } else if (d >= 5.0 && d <= 9.5) {
          rimMass += m;
          rimCount++;
          rimSamples.push(m);
        }
      }
    }

    const avgCenter = centerMass / Math.max(1, centerCount);
    const avgRim = rimMass / Math.max(1, rimCount);
    const maxRim = Math.max(...rimSamples);
    const minRim = Math.min(...rimSamples);

    // Paler center pushed outward into a darker, irregular bloom rim
    expect(avgRim).toBeGreaterThan(avgCenter * 1.08);
    expect(maxRim - minRim).toBeGreaterThan(0.02);
  });

  it('4: wet blue touching wet yellow mixes into soft green in 8-band Kubelka-Munk space', () => {
    const state = createLiveWatercolorState({ fullWidth: 40, fullHeight: 32, simScale: 1, seed: 7 });

    // Left wet yellow wash (x = 8..19)
    for (let y = 10; y <= 22; y += 2) {
      applyLiveStrokeSegment(state, 10, y, 18, y, {
        tool: 'wash-brush',
        radiusFullPx: 3.5,
        pressure: 0.85,
        waterLoad: 0.9,
        agitation: 0.2,
        pigment: YELLOW_PIGMENT,
      });
    }
    // Right wet blue wash (x = 21..30), touching yellow at x = 19..21
    for (let y = 10; y <= 22; y += 2) {
      applyLiveStrokeSegment(state, 22, y, 30, y, {
        tool: 'wash-brush',
        radiusFullPx: 3.5,
        pressure: 0.85,
        waterLoad: 0.9,
        agitation: 0.2,
        pigment: BLUE_PIGMENT,
      });
    }

    stepLiveWatercolorSim(
      state,
      { ...DEFAULT_LIVE_CONTROLS_WATERCOLOR, tiltDeg: 0, dryingSpeed: 0.4 },
      DEFAULT_LIVE_PHYSICS_CONFIG,
      12
    );

    const rgba = new Uint8ClampedArray(40 * 32 * 4);
    compositeLiveWatercolor(state, '#FAF7F0', rgba, { showWetSheen: false });

    // Inspect the seam (x = 20) and yellow-leaning transition (x = 19):
    // Both must be subtractively shifted to green/teal (G > R and G > B, never muddy sRGB gray)
    const seamIdx = (16 * 40 + 20) * 4;
    expect(rgba[seamIdx + 1]).toBeGreaterThan(rgba[seamIdx] + 15);
    expect(rgba[seamIdx + 1]).toBeGreaterThan(rgba[seamIdx + 2]);

    const greenIdx = (16 * 40 + 19) * 4;
    expect(rgba[greenIdx + 1]).toBeGreaterThan(rgba[greenIdx] + 10);
    expect(rgba[greenIdx + 1]).toBeGreaterThan(rgba[greenIdx + 2] + 15);
  });

  it('5: two wet shapes separated by dry paper do not bleed across the dry gap', () => {
    const state = createLiveWatercolorState({ fullWidth: 48, fullHeight: 32, simScale: 1, seed: 12 });

    // Left wet puddle centered at x = 10 (r = 5 -> x in 5..15)
    applyLiveStrokeSegment(state, 10, 16, 10, 16, {
      tool: 'wash-brush',
      radiusFullPx: 5,
      pressure: 0.9,
      waterLoad: 0.9,
      agitation: 0.2,
      pigment: YELLOW_PIGMENT,
    });
    // Right wet puddle centered at x = 36 (r = 5 -> x in 31..41), leaving a wide dry paper gap x = 16..30
    applyLiveStrokeSegment(state, 36, 16, 36, 16, {
      tool: 'wash-brush',
      radiusFullPx: 5,
      pressure: 0.9,
      waterLoad: 0.9,
      agitation: 0.2,
      pigment: BLUE_PIGMENT,
    });

    stepLiveWatercolorSim(
      state,
      { ...DEFAULT_LIVE_CONTROLS_WATERCOLOR, tiltDeg: 0, dryingSpeed: 0.5 },
      DEFAULT_LIVE_PHYSICS_CONFIG,
      25
    );

    // Middle of the dry gap (x = 22..25) must remain completely dry and pigment-free
    for (let y = 10; y <= 22; y++) {
      for (let x = 22; x <= 25; x++) {
        const p = y * 48 + x;
        expect(state.water[p]).toBe(0);
        expect(state.suspMass[p]).toBe(0);
        expect(state.depMass[p]).toBe(0);
      }
    }
  });

  it('6: tilted board gathers water and pigment toward the low edge', () => {
    const state = createLiveWatercolorState({ fullWidth: 36, fullHeight: 48, simScale: 1, seed: 3 });

    // Paint a vertical wet strip from y = 12 to y = 34
    applyLiveStrokeSegment(state, 18, 14, 18, 32, {
      tool: 'wash-brush',
      radiusFullPx: 6,
      pressure: 0.85,
      waterLoad: 0.95,
      agitation: 0.15,
      pigment: BLUE_PIGMENT,
    });

    stepLiveWatercolorSim(
      state,
      { ...DEFAULT_LIVE_CONTROLS_WATERCOLOR, tiltDeg: 28, tiltDirection: 'bottom', dryingSpeed: 0.3 },
      DEFAULT_LIVE_PHYSICS_CONFIG,
      20
    );

    let topHalfPigment = 0;
    let bottomHalfPigment = 0;
    for (let x = 10; x <= 26; x++) {
      for (let y = 8; y < 23; y++) {
        const p = y * 36 + x;
        topHalfPigment += state.suspMass[p] + state.depMass[p];
      }
      for (let y = 24; y <= 39; y++) {
        const p = y * 36 + x;
        bottomHalfPigment += state.suspMass[p] + state.depMass[p];
      }
    }

    expect(bottomHalfPigment).toBeGreaterThan(topHalfPigment * 1.15);
  });

  it('7: glaze over a dry staining layer lets the lower layer show through optically with limited lifting', () => {
    const state = createLiveWatercolorState({ fullWidth: 40, fullHeight: 40, simScale: 1, seed: 21 });

    // Layer 1: High-staining Phthalo Blue wash, then dry completely
    applyLiveStrokeSegment(state, 20, 20, 20, 20, {
      tool: 'wash-brush',
      radiusFullPx: 9,
      pressure: 0.75,
      waterLoad: 0.75,
      agitation: 0.15,
      pigment: HIGH_STAIN_BLUE,
    });
    dryLiveWatercolorNow(state, { ...DEFAULT_LIVE_CONTROLS_WATERCOLOR, tiltDeg: 0 });

    const center = 20 * 40 + 20;
    const depBeforeGlaze = state.depMass[center];
    expect(depBeforeGlaze).toBeGreaterThan(0.15);

    // Layer 2: Gentle transparent yellow glaze over the dried blue wash
    applyLiveStrokeSegment(state, 20, 20, 20, 20, {
      tool: 'wash-brush',
      radiusFullPx: 9,
      pressure: 0.65,
      waterLoad: 0.7,
      agitation: 0.08,
      pigment: { ...YELLOW_PIGMENT, opacity: 0.18 },
    });
    stepLiveWatercolorSim(
      state,
      { ...DEFAULT_LIVE_CONTROLS_WATERCOLOR, tiltDeg: 0, dryingSpeed: 1.0 },
      DEFAULT_LIVE_PHYSICS_CONFIG,
      6
    );

    // High-staining blue underlayer stayed mostly locked in dep (>80% retained)
    expect(state.depMass[center]).toBeGreaterThan(depBeforeGlaze * 0.8);

    // Optical glaze of yellow over blue renders green (G > R and G > B)
    const rgba = new Uint8ClampedArray(40 * 40 * 4);
    compositeLiveWatercolor(state, '#FAF7F0', rgba, { showWetSheen: false });
    const o = center * 4;
    expect(rgba[o + 1]).toBeGreaterThan(rgba[o]);
    expect(rgba[o + 1]).toBeGreaterThan(rgba[o + 2]);
  });

  it('8: closed system without evaporation conserves total water and pigment with zero negatives', () => {
    const state = createLiveWatercolorState({ fullWidth: 40, fullHeight: 40, simScale: 1, seed: 55 });

    applyLiveStrokeSegment(state, 12, 16, 26, 22, {
      tool: 'dry-stick',
      radiusFullPx: 5,
      pressure: 0.7,
      waterLoad: 0,
      agitation: 0,
      pigment: YELLOW_PIGMENT,
    });
    applyLiveStrokeSegment(state, 14, 18, 28, 24, {
      tool: 'wash-brush',
      radiusFullPx: 6,
      pressure: 0.8,
      waterLoad: 0.9,
      agitation: 0.5,
      pigment: BLUE_PIGMENT,
    });

    const before = computeLiveConservationTotals(state);
    expect(before.totalWater).toBeGreaterThan(1);
    expect(before.totalPigment).toBeGreaterThan(1);

    stepLiveWatercolorSim(
      state,
      { ...DEFAULT_LIVE_CONTROLS_NEOCOLOR, tiltDeg: 18, dryingSpeed: 0 },
      DEFAULT_LIVE_PHYSICS_CONFIG,
      30
    );

    const after = computeLiveConservationTotals(state);

    // Exact mass conservation (within float32 accumulation tolerance) and strictly non-negative
    expect(Math.abs(after.totalWater - before.totalWater)).toBeLessThan(1e-3);
    expect(Math.abs(after.totalPigment - before.totalPigment)).toBeLessThan(1e-3);
    expect(after.minWater).toBeGreaterThanOrEqual(0);
    expect(after.minPigment).toBeGreaterThanOrEqual(0);
  });

  it('is deterministically repeatable with the same seed and restores bit-exact state on sparse tile undo', () => {
    const run = () => {
      const s = createLiveWatercolorState({ fullWidth: 64, fullHeight: 64, simScale: 2, seed: 777 });
      applyLiveStrokeSegment(s, 14, 20, 48, 42, {
        tool: 'dry-stick',
        radiusFullPx: 8,
        pressure: 0.75,
        waterLoad: 0,
        agitation: 0,
        pigment: YELLOW_PIGMENT,
      });
      applyLiveStrokeSegment(s, 18, 24, 46, 38, {
        tool: 'wet-brush',
        radiusFullPx: 10,
        pressure: 0.8,
        waterLoad: 0.8,
        agitation: 0.5,
      });
      stepLiveWatercolorSim(s, DEFAULT_LIVE_CONTROLS_NEOCOLOR, DEFAULT_LIVE_PHYSICS_CONFIG, 10);
      const out = new Uint8ClampedArray(64 * 64 * 4);
      compositeLiveWatercolor(s, '#FAF7F0', out);
      return out;
    };

    expect(run()).toEqual(run());

    // Sparse tile undo/redo test
    const s = createLiveWatercolorState({ fullWidth: 64, fullHeight: 64, simScale: 2, seed: 777 });
    const rgbaBefore = new Uint8ClampedArray(64 * 64 * 4);
    compositeLiveWatercolor(s, '#FAF7F0', rgbaBefore);

    const cow = createLiveCowSnapshot(s);
    applyLiveStrokeSegment(
      s,
      10,
      10,
      26,
      24,
      {
        tool: 'wash-brush',
        radiusFullPx: 8,
        pressure: 0.85,
        waterLoad: 0.8,
        agitation: 0.3,
        pigment: BLUE_PIGMENT,
      },
      cow
    );
    const beforePatch = finalizeLivePatchFromCow(cow);
    const afterPatch = captureLiveAfterPatch(s, beforePatch);
    const rgbaAfter = new Uint8ClampedArray(64 * 64 * 4);
    compositeLiveWatercolor(s, '#FAF7F0', rgbaAfter);
    expect(rgbaAfter).not.toEqual(rgbaBefore);

    // Undo restores exact pixels
    restoreLiveTiledPatch(s, beforePatch);
    const rgbaUndone = new Uint8ClampedArray(64 * 64 * 4);
    compositeLiveWatercolor(s, '#FAF7F0', rgbaUndone);
    expect(rgbaUndone).toEqual(rgbaBefore);

    // Redo restores painted stroke
    restoreLiveTiledPatch(s, afterPatch);
    const rgbaRedone = new Uint8ClampedArray(64 * 64 * 4);
    compositeLiveWatercolor(s, '#FAF7F0', rgbaRedone);
    expect(rgbaRedone).toEqual(rgbaAfter);
  });

  it('supports opaque light dry Neocolor II covering dark dry wash and wax resist blocking water', () => {
    const state = createLiveWatercolorState({ fullWidth: 40, fullHeight: 40, simScale: 1, seed: 5 });

    // Paint dark blue wash and dry
    applyLiveStrokeSegment(state, 20, 20, 20, 20, {
      tool: 'wash-brush',
      radiusFullPx: 10,
      pressure: 0.95,
      waterLoad: 0.8,
      agitation: 0.2,
      pigment: HIGH_STAIN_BLUE,
    });
    dryLiveWatercolorNow(state, DEFAULT_LIVE_CONTROLS_NEOCOLOR);

    const rgbaDark = new Uint8ClampedArray(40 * 40 * 4);
    compositeLiveWatercolor(state, '#FAF7F0', rgbaDark, { showWetSheen: false });
    const cOff = (20 * 40 + 20) * 4;
    const darkLum = 0.2126 * rgbaDark[cOff] + 0.7152 * rgbaDark[cOff + 1] + 0.0722 * rgbaDark[cOff + 2];

    // Draw opaque White Neocolor II dry over dark blue
    applyLiveStrokeSegment(state, 20, 20, 20, 20, {
      tool: 'dry-stick',
      radiusFullPx: 5,
      pressure: 0.95,
      waterLoad: 0,
      agitation: 0,
      pigment: WHITE_NEOCOLOR,
    });
    const rgbaLightOverDark = new Uint8ClampedArray(40 * 40 * 4);
    compositeLiveWatercolor(state, '#FAF7F0', rgbaLightOverDark, { showWetSheen: false });
    const lightLum =
      0.2126 * rgbaLightOverDark[cOff] +
      0.7152 * rgbaLightOverDark[cOff + 1] +
      0.0722 * rgbaLightOverDark[cOff + 2];
    expect(lightLum).toBeGreaterThan(darkLum + 25);

    // Wax resist repels water on a clean area
    const resState = createLiveWatercolorState({ fullWidth: 32, fullHeight: 32, simScale: 1, seed: 8 });
    applyLiveStrokeSegment(resState, 16, 16, 16, 16, {
      tool: 'resist',
      radiusFullPx: 4,
      pressure: 1.0,
      waterLoad: 0,
      agitation: 0,
      resistAdd: true,
    });
    applyLiveStrokeSegment(resState, 16, 16, 16, 16, {
      tool: 'wash-brush',
      radiusFullPx: 6,
      pressure: 0.9,
      waterLoad: 0.9,
      agitation: 0.2,
      pigment: BLUE_PIGMENT,
    });
    expect(resState.water[16 * 32 + 16]).toBeLessThan(0.05);
    expect(resState.suspMass[16 * 32 + 16]).toBeLessThan(0.05);
  });
});
