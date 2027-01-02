import { describe, expect, it } from 'vitest';
import { simulateWatercolorFluidPass } from '../watercolorFluidSim';

function createFlatBuffers(w: number, h: number) {
  const n = w * h;
  return {
    paperHeight: new Float32Array(n).fill(0.5),
    maskingMap: new Float32Array(n),
    wetRgb: new Uint8ClampedArray(n * 3),
    wetMass: new Float32Array(n),
    wetWater: new Float32Array(n),
    wetGranulation: new Float32Array(n).fill(0.2),
    wetStain: new Float32Array(n).fill(0.3),
    outEdgeRing: new Float32Array(n),
  };
}

describe('watercolorFluidSim', () => {
  it('blends colliding wet yellow and blue puddles subtractively into green in 8-band K-M space', () => {
    const w = 32;
    const h = 24;
    const buf = createFlatBuffers(w, h);

    // Left puddle: Hansa Yellow (245, 215, 25); Right puddle: Phthalo Blue (20, 75, 195)
    for (let y = 6; y < 18; y++) {
      for (let x = 6; x < 16; x++) {
        const i = y * w + x;
        buf.wetRgb[i * 3] = 245;
        buf.wetRgb[i * 3 + 1] = 215;
        buf.wetRgb[i * 3 + 2] = 25;
        buf.wetMass[i] = 0.7;
        buf.wetWater[i] = 0.9;
      }
      for (let x = 16; x < 26; x++) {
        const i = y * w + x;
        buf.wetRgb[i * 3] = 20;
        buf.wetRgb[i * 3 + 1] = 75;
        buf.wetRgb[i * 3 + 2] = 195;
        buf.wetMass[i] = 0.7;
        buf.wetWater[i] = 0.9;
      }
    }

    simulateWatercolorFluidPass({
      width: w,
      height: h,
      ...buf,
      waterLoad: 0.85,
      boardTiltDeg: 0,
      coffeeRingStrength: 0.4,
      granulationBoost: 0.5,
      iterations: 6,
    });

    // On the yellow side of the seam (x = 15, y = 12), arriving blue shifts yellow subtractively into green (G > R and G > B)
    const yellowSideIdx = 12 * w + 15;
    const yr = buf.wetRgb[yellowSideIdx * 3];
    const yg = buf.wetRgb[yellowSideIdx * 3 + 1];
    const yb = buf.wetRgb[yellowSideIdx * 3 + 2];
    expect(yg).toBeGreaterThan(yr);
    expect(yg).toBeGreaterThan(yb);

    // On the blue side of the seam (x = 16, y = 12), arriving yellow shifts blue toward teal-green (G rises vs pure blue, R stays low — not muddy RGB gray)
    const blueSideIdx = 12 * w + 16;
    const br = buf.wetRgb[blueSideIdx * 3];
    const bg = buf.wetRgb[blueSideIdx * 3 + 1];
    expect(bg).toBeGreaterThan(80);
    expect(br).toBeLessThan(65);
  });

  it('concentrates pigment along puddle boundaries (coffee-ring drying)', () => {
    const w = 36;
    const h = 36;
    const buf = createFlatBuffers(w, h);

    // Uniform circular puddle centered at (18, 18) radius 9
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - 18, y - 18);
        if (d <= 9) {
          const i = y * w + x;
          buf.wetRgb[i * 3] = 45;
          buf.wetRgb[i * 3 + 1] = 95;
          buf.wetRgb[i * 3 + 2] = 175;
          buf.wetMass[i] = 0.55;
          buf.wetWater[i] = 0.85;
        }
      }
    }

    simulateWatercolorFluidPass({
      width: w,
      height: h,
      ...buf,
      waterLoad: 0.8,
      boardTiltDeg: 0,
      coffeeRingStrength: 0.9,
      granulationBoost: 0.4,
      iterations: 6,
    });

    let centerRing = 0;
    let centerCount = 0;
    let rimRing = 0;
    let rimCount = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - 18, y - 18);
        const i = y * w + x;
        if (d <= 3.5) {
          centerRing += buf.outEdgeRing[i];
          centerCount++;
        } else if (d >= 7.5 && d <= 9.5) {
          rimRing += buf.outEdgeRing[i];
          rimCount++;
        }
      }
    }

    expect(rimRing / rimCount).toBeGreaterThan((centerRing / centerCount) + 0.02);
  });

  it('drifts wet pigment downward more strongly when board tilt is increased', () => {
    const w = 28;
    const h = 36;
    const buf = createFlatBuffers(w, h);

    // Centered wet horizontal band y = 14..19
    for (let y = 14; y <= 19; y++) {
      for (let x = 8; x <= 20; x++) {
        const i = y * w + x;
        buf.wetRgb[i * 3] = 180;
        buf.wetRgb[i * 3 + 1] = 55;
        buf.wetRgb[i * 3 + 2] = 45;
        buf.wetMass[i] = 0.65;
        buf.wetWater[i] = 0.9;
      }
    }

    simulateWatercolorFluidPass({
      width: w,
      height: h,
      ...buf,
      waterLoad: 0.9,
      boardTiltDeg: 28,
      coffeeRingStrength: 0.3,
      granulationBoost: 0.3,
      iterations: 7,
    });

    let topMass = 0;
    let bottomMass = 0;
    for (let x = 8; x <= 20; x++) {
      for (let y = 10; y < 14; y++) topMass += buf.wetMass[y * w + x];
      for (let y = 20; y <= 23; y++) bottomMass += buf.wetMass[y * w + x];
    }
    expect(bottomMass).toBeGreaterThan(topMass);
  });

  it('traps more granulating mineral pigment in paper valleys than on peaks', () => {
    const w = 24;
    const h = 24;
    const buf = createFlatBuffers(w, h);
    buf.wetGranulation.fill(0.95);

    for (let y = 4; y < 20; y++) {
      for (let x = 4; x < 20; x++) {
        const i = y * w + x;
        // Alternating peaks (0.9) and valleys (0.1)
        buf.paperHeight[i] = ((x + y) & 1) === 0 ? 0.9 : 0.1;
        buf.wetRgb[i * 3] = 35;
        buf.wetRgb[i * 3 + 1] = 65;
        buf.wetRgb[i * 3 + 2] = 165;
        buf.wetMass[i] = 0.55;
        buf.wetWater[i] = 0.85;
      }
    }

    simulateWatercolorFluidPass({
      width: w,
      height: h,
      ...buf,
      waterLoad: 0.8,
      boardTiltDeg: 0,
      coffeeRingStrength: 0.3,
      granulationBoost: 1.5,
      iterations: 5,
    });

    let valleyMass = 0;
    let valleyCount = 0;
    let peakMass = 0;
    let peakCount = 0;
    for (let y = 7; y < 17; y++) {
      for (let x = 7; x < 17; x++) {
        const i = y * w + x;
        if (buf.paperHeight[i] < 0.5) {
          valleyMass += buf.wetMass[i];
          valleyCount++;
        } else {
          peakMass += buf.wetMass[i];
          peakCount++;
        }
      }
    }

    expect(valleyMass / valleyCount).toBeGreaterThan(peakMass / peakCount);
  });
});
