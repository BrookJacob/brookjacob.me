import { describe, expect, it } from 'vitest';
import { DEFAULT_PASTEL_PARAMS, generatePastelChalk } from '../pastelChalk';
import { buildPastelReductionBundle, buildPastelReductionPlan } from '../pastelExport';
import { parseProjectManifest, readStoreZipArchive } from '../projectExport';

function makeMultiToneImage(w: number, h: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const band = Math.floor((x / w) * 4);
      if (band === 0) {
        rgba[i] = 250; rgba[i + 1] = 245; rgba[i + 2] = 200; // bright yellow/white
      } else if (band === 1) {
        rgba[i] = 235; rgba[i + 1] = 130; rgba[i + 2] = 45; // orange
      } else if (band === 2) {
        rgba[i] = 35; rgba[i + 1] = 120; rgba[i + 2] = 185; // cobalt
      } else {
        rgba[i] = 28; rgba[i + 1] = 30; rgba[i + 2] = 35; // black/prussian
      }
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe('pastelExport (Light-to-Dark Reduction Layer Bundle)', () => {
  it('orders active Neocolor II sticks strictly lightest to darkest and builds a valid linocut-project-v1 ZIP', async () => {
    const w = 64;
    const h = 48;
    const rgba = makeMultiToneImage(w, h);
    const params = {
      ...DEFAULT_PASTEL_PARAMS,
      physicalScaleLock: false,
      stickCount: 8,
      waterWash: 0,
    };
    const res = generatePastelChalk(rgba, w, h, params);
    const plan = buildPastelReductionPlan(res);

    expect(plan.orderedSticks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < plan.orderedSticks.length; i++) {
      expect(plan.orderedSticks[i - 1].lightness).toBeGreaterThanOrEqual(
        plan.orderedSticks[i].lightness
      );
    }

    const mirrored = await buildPastelReductionBundle({
      name: 'Sunset Study',
      result: res,
      params,
      mirrorForTransfer: true,
    });
    const unmirrored = await buildPastelReductionBundle({
      name: 'Sunset Study',
      result: res,
      params,
      mirrorForTransfer: false,
    });

    expect(mirrored.manifest.isMirrored).toBe(true);
    expect(unmirrored.manifest.isMirrored).toBe(false);
    expect(mirrored.passCount).toBe(plan.orderedSticks.length);

    // Round-trip via readStoreZipArchive + parseProjectManifest
    const entries = readStoreZipArchive(mirrored.zipBytes);
    expect(entries.has('project.json')).toBe(true);
    expect(entries.has('reference.png')).toBe(true);
    expect(entries.has('labels.png')).toBe(true);
    // Avoids duplicating reference.png as final-simulated.png (~40-50% smaller ZIP)
    expect(entries.has('final-simulated.png')).toBe(false);

    const parsed = parseProjectManifest(new TextDecoder().decode(entries.get('project.json')!));
    expect(parsed.passes.length).toBe(plan.orderedSticks.length);
    for (const pass of parsed.passes) {
      expect(entries.has(pass.maskFile)).toBe(true);
      const maskBytes = entries.get(pass.maskFile)!;
      expect(maskBytes.byteLength).toBeGreaterThan(20);
      // Verify valid PNG signature (89 50 4E 47 0D 0A 1A 0A)
      expect(Array.from(maskBytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    }

    // Verify slim source payload matches legacy result+params output identically (PNG bytes + passes)
    const slim = await buildPastelReductionBundle({
      name: 'Sunset Study',
      source: {
        width: res.width,
        height: res.height,
        sticks: res.sticks,
        stickMap: res.stickMap,
        compositeRgba: res.compositeRgba,
        paperHex: params.paperHex,
      },
      mirrorForTransfer: true,
    });
    expect(slim.passCount).toBe(mirrored.passCount);
    const slimEntries = readStoreZipArchive(slim.zipBytes);
    expect(slimEntries.has('final-simulated.png')).toBe(false);
    expect(slimEntries.get('reference.png')).toEqual(entries.get('reference.png'));
    expect(slimEntries.get('labels.png')).toEqual(entries.get('labels.png'));
    for (const pass of slim.manifest.passes) {
      expect(slimEntries.get(pass.maskFile)).toEqual(entries.get(pass.maskFile));
    }
  });
});
