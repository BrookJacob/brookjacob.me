import { describe, it, expect } from 'vitest';
import {
  PROJECT_BUNDLE_FORMAT,
  buildProjectBundleZip,
  parseProjectManifest,
  readStoreZipArchive,
  type LinocutProjectManifest,
} from '../projectExport';
import { encode1BitGrayscalePng } from '../pngExport';

describe('projectExport (linocut-project-v1 ZIP codec)', () => {
  it('round-trips a CRC32-verified project ZIP bundle', async () => {
    const maskBytes = await encode1BitGrayscalePng(new Uint8Array([255, 0, 255, 0]), 2, 2, 150);
    const dummyPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const manifest: LinocutProjectManifest = {
      format: PROJECT_BUNDLE_FORMAT,
      name: 'Test Print',
      exportedAt: '2026-01-01T00:00:00.000Z',
      width: 2,
      height: 2,
      paperHex: '#faf8f5',
      overprintMode: 'multiply',
      inkOpacity: 85,
      isMirrored: false,
      passes: [
        {
          pass: 1,
          id: 'ink-1',
          targetHex: '#f0c419',
          inkHex: '#f0c419',
          stackHex: '#f0c419',
          lightness: 80,
          coveragePercent: 50,
          maskFile: 'masks/pass-01.png',
        },
      ],
    };

    const zip = buildProjectBundleZip({
      manifest,
      referencePng: dummyPng,
      labelsPng: dummyPng,
      maskPngs: [{ fileName: 'masks/pass-01.png', bytes: maskBytes }],
    });

    const entries = readStoreZipArchive(zip);
    expect(entries.has('project.json')).toBe(true);
    expect(entries.has('reference.png')).toBe(true);
    expect(entries.has('labels.png')).toBe(true);
    expect(entries.has('masks/pass-01.png')).toBe(true);

    const parsed = parseProjectManifest(new TextDecoder().decode(entries.get('project.json')!));
    expect(parsed.name).toBe('Test Print');
    expect(parsed.overprintMode).toBe('multiply');
    expect(parsed.passes[0].coveragePercent).toBe(50);
  });
});
