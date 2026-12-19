import { describe, it, expect } from 'vitest';
import {
  blendKubelkaMunkLayer,
  compositeSpectralLayersToRgba,
  hexToSpectrum,
  mixPigmentsKubelkaMunk,
  spectrumToLinearRgb,
  spectrumToSrgbBytes,
} from '../inkBlending';

describe('spectral Kubelka-Munk ink blending', () => {
  it('round-trips white and black substrates accurately', () => {
    const white = spectrumToSrgbBytes(hexToSpectrum('#ffffff'));
    expect(white[0]).toBeGreaterThanOrEqual(248);
    expect(white[1]).toBeGreaterThanOrEqual(248);
    expect(white[2]).toBeGreaterThanOrEqual(248);

    const black = spectrumToSrgbBytes(hexToSpectrum('#000000'));
    expect(black[0]).toBeLessThanOrEqual(15);
    expect(black[1]).toBeLessThanOrEqual(15);
    expect(black[2]).toBeLessThanOrEqual(15);
  });

  it('mixes yellow and blue pigments into physically realistic green (not muddy gray)', () => {
    const yellow = hexToSpectrum('#f4dc00');
    const blue = hexToSpectrum('#0052cc');
    const mixed = mixPigmentsKubelkaMunk(yellow, blue, 0.5);
    const [r, g, b] = spectrumToLinearRgb(mixed);

    // Green channel must strictly dominate both red and blue!
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });

  it('zero ink thickness/coverage preserves exact substrate reflectance', () => {
    const paper = hexToSpectrum('#faf8f5');
    const cyan = hexToSpectrum('#00a0e9');
    const result = blendKubelkaMunkLayer(paper, cyan, 0, 'transparent', 1.0);
    expect(Array.from(result)).toEqual(Array.from(paper));

    const kmZero = blendKubelkaMunkLayer(paper, cyan, 0, 'opaque-km', 1.0);
    expect(Array.from(kmZero)).toEqual(Array.from(paper));
  });

  it('opaque Kubelka-Munk ink hides black substrate when film thickness increases', () => {
    const black = hexToSpectrum('#0a0a0a');
    const whiteInk = hexToSpectrum('#f8f8f8');

    const thin = spectrumToLinearRgb(blendKubelkaMunkLayer(black, whiteInk, 1, 'opaque-km', 0.25));
    const thick = spectrumToLinearRgb(blendKubelkaMunkLayer(black, whiteInk, 1, 'opaque-km', 2.0));

    expect(thick[0]).toBeGreaterThan(thin[0]);
    expect(thick[1]).toBeGreaterThan(thin[1]);
    expect(thick[2]).toBeGreaterThan(thin[2]);
    expect(thick[0]).toBeGreaterThan(0.7);
  });

  it('composites transparent cyan + yellow over white paper into green', () => {
    const rgba = compositeSpectralLayersToRgba(
      '#ffffff',
      [
        { hex: '#00aeef', opacity: 1.0, optics: 'transparent' },
        { hex: '#fff200', opacity: 1.0, optics: 'transparent' },
      ],
      [
        new Uint8Array([0, 255, 0, 255]),
        new Uint8Array([0, 0, 255, 255]),
      ],
      4
    );

    // Pixel 0: paper white
    expect(rgba[0]).toBeGreaterThan(245);
    expect(rgba[1]).toBeGreaterThan(245);
    expect(rgba[2]).toBeGreaterThan(245);

    // Pixel 3: cyan + yellow overlap -> green dominates
    const r = rgba[12];
    const g = rgba[13];
    const b = rgba[14];
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });
});
