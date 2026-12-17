import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { quantizeImage } from '../quantization';
import { planStack } from '../overprint';

/**
 * Deterministic procedural 120x80 sunset scene (pure RGBA, no Canvas 2D dependency)
 * used as a repeatable golden fixture for the no-edits quantization + render pipeline.
 */
function buildSyntheticSunset(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  const cx = width * 0.5;
  const cy = height * 0.45;
  const sunR = width * 0.12;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r: number;
      let g: number;
      let b: number;

      if (y < height * 0.6) {
        const t = y / (height * 0.6);
        if (t < 0.5) {
          const u = t * 2;
          r = Math.round(0x1a + (0xb2 - 0x1a) * u);
          g = Math.round(0x2a + (0x1f - 0x2a) * u);
          b = Math.round(0x6c + (0x1f - 0x6c) * u);
        } else {
          const u = (t - 0.5) * 2;
          r = Math.round(0xb2 + (0xfd - 0xb2) * u);
          g = Math.round(0x1f + (0xbb - 0x1f) * u);
          b = Math.round(0x1f + (0x2d - 0x1f) * u);
        }

        // Sun circle
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= sunR * sunR) {
          r = 0xff;
          g = 0xf5;
          b = 0xc0;
        }

        // Back mountain triangle
        const m1Left = 0;
        const m1PeakX = width * 0.3;
        const m1PeakY = height * 0.35;
        const m1Right = width * 0.65;
        const m1BaseY = height * 0.6;
        if (y >= m1PeakY && y <= m1BaseY) {
          const frac = (y - m1PeakY) / (m1BaseY - m1PeakY);
          const lx = m1PeakX - (m1PeakX - m1Left) * frac;
          const rx = m1PeakX + (m1Right - m1PeakX) * frac;
          if (x >= lx && x <= rx) {
            r = 0x4a;
            g = 0x25;
            b = 0x45;
          }
        }

        // Front mountain triangle
        const m2Left = width * 0.25;
        const m2PeakX = width * 0.7;
        const m2PeakY = height * 0.28;
        const m2Right = width;
        const m2BaseY = height * 0.6;
        if (y >= m2PeakY && y <= m2BaseY) {
          const frac = (y - m2PeakY) / (m2BaseY - m2PeakY);
          const lx = m2PeakX - (m2PeakX - m2Left) * frac;
          const rx = m2PeakX + (m2Right - m2PeakX) * frac;
          if (x >= lx && x <= rx) {
            r = 0x1b;
            g = 0x1b;
            b = 0x2f;
          }
        }
      } else {
        const u = (y - height * 0.6) / (height * 0.4);
        r = Math.round(0x0f + (0x34 - 0x0f) * u);
        g = Math.round(0x34 + (0xe8 - 0x34) * u);
        b = Math.round(0x43 + (0x9e - 0x43) * u);
      }

      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

function sha256(bytes: Uint8Array | Uint8ClampedArray): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function renderRgbaFromLabels(
  indices: Uint8Array,
  swatches: ReturnType<typeof quantizeImage>['swatches'],
  step: number,
  cumulative: boolean
): Uint8ClampedArray {
  const plan = planStack(swatches, {
    overprintMode: 'opaque',
    inkOpacity: 100,
    paperHex: '#faf8f5',
  });
  const k = plan.stack.length;
  const stepIdx = Math.max(0, Math.min(step - 1, k - 1));
  const lutR = new Uint8Array(k);
  const lutG = new Uint8Array(k);
  const lutB = new Uint8Array(k);
  for (let j = 0; j < k; j++) {
    const c = cumulative
      ? plan.stack[Math.min(j, stepIdx)]
      : j <= stepIdx
      ? plan.stack[j]
      : plan.paper;
    lutR[j] = c.r;
    lutG[j] = c.g;
    lutB[j] = c.b;
  }
  const out = new Uint8ClampedArray(indices.length * 4);
  for (let p = 0, i = 0; p < indices.length; p++, i += 4) {
    const idx = indices[p];
    out[i] = lutR[idx];
    out[i + 1] = lutG[idx];
    out[i + 2] = lutB[idx];
    out[i + 3] = 255;
  }
  return out;
}

describe('Golden output baseline (no edits, no recolors, no recipes)', () => {
  it('produces identical label map and RGBA hashes for default 6-ink Lab quantization', () => {
    const width = 120;
    const height = 80;
    const pixels = buildSyntheticSunset(width, height);

    const res = quantizeImage({
      pixels,
      width,
      height,
      paletteSize: 6,
      motherMix: 0,
      motherHex: '#80828C',
      pinnedColors: [],
      colorSpace: 'lab',
      shapeSmoothing: 0,
      minIslandArea: 0,
      protectDarkestInk: false,
    });

    const rgbaFull = renderRgbaFromLabels(res.indices, res.swatches, res.swatches.length, true);
    const rgbaStep3Cum = renderRgbaFromLabels(res.indices, res.swatches, 3, true);
    const rgbaStep3Iso = renderRgbaFromLabels(res.indices, res.swatches, 3, false);

    expect(res.swatches.map((s) => s.hex)).toEqual([
      '#46b084',
      '#d97026',
      '#ac2925',
      '#76243e',
      '#1c3741',
      '#422756',
    ]);
    expect(sha256(res.rawIndices)).toBe(
      'a2df0351cf855c8d34f2ef5e4257239f2faa5322351b7fc17ca319a4e00342b2'
    );
    expect(sha256(res.indices)).toBe(
      'a2df0351cf855c8d34f2ef5e4257239f2faa5322351b7fc17ca319a4e00342b2'
    );
    expect(sha256(rgbaFull)).toBe(
      '71cd2992bdb88bd80e822754ce4996d83a27cde186c2ec820b76fdaef4ab7a57'
    );
    expect(sha256(rgbaStep3Cum)).toBe(
      '5297cd3bc2162ba0853167154ddaa3a20ea0e15c56c51e252df59d6b6ab475be'
    );
    expect(sha256(rgbaStep3Iso)).toBe(
      '991e76f9bdfb6e410d520244381cfe87da3c2edd2df668ebff61c530150e2def'
    );
  });
});
