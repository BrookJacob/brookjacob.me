import { describe, it, expect } from 'vitest';
import {
  blendKubelkaMunkKS,
  blendKubelkaMunkLayer,
  compositeSpectralLayersToRgba,
  computeOpacityEstimate,
  hexToSpectrum,
  inferKSFromSpectrum,
  kmInfiniteReflectance,
  kmReflectanceFromKS,
  mixKubelkaMunkKS,
  mixPigmentsKubelkaMunk,
  spectrumToLab,
  spectrumToLinearRgb,
  spectrumToSrgbBytes,
  SPECTRUM_BANDS,
} from '../inkBlending';
import { ciede2000 } from '../color';
import { rgbToLab } from '../colorMath';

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

  it('satisfies exact two-flux Kubelka-Munk invariants and substrate independence', () => {
    // 1. Zero thickness returns exact substrate
    expect(kmReflectanceFromKS(0.6, 0.4, 0.37, 0)).toBeCloseTo(0.37, 6);

    // 2. Over R_inf substrate, reflectance equals R_inf at ANY thickness
    const rInf = kmInfiniteReflectance(0.45, 0.8);
    expect(kmReflectanceFromKS(0.45, 0.8, rInf, 0.2)).toBeCloseTo(rInf, 5);
    expect(kmReflectanceFromKS(0.45, 0.8, rInf, 1.5)).toBeCloseTo(rInf, 5);

    // 3. Purely transparent limit (S = 0) matches Beer-Lambert exp(-2*K*X)
    expect(kmReflectanceFromKS(0.5, 0, 0.8, 1.0)).toBeCloseTo(0.8 * Math.exp(-1.0), 5);

    // 4. Pure scattering limit (K = 0) brightens dark substrate monotonically
    const rThin = kmReflectanceFromKS(0, 0.5, 0.05, 0.5);
    const rThick = kmReflectanceFromKS(0, 0.5, 0.05, 3.0);
    expect(rThick).toBeGreaterThan(rThin);
    expect(rThin).toBeGreaterThan(0.05);

    // 5. Large thickness converges to R_inf regardless of substrate
    expect(kmReflectanceFromKS(0.3, 1.2, 0.05, 10)).toBeCloseTo(kmInfiniteReflectance(0.3, 1.2), 4);
    expect(kmReflectanceFromKS(0.3, 1.2, 0.95, 10)).toBeCloseTo(kmInfiniteReflectance(0.3, 1.2), 4);
  });

  it('round-trips inferKSFromSpectrum identically to blendKubelkaMunkLayer', () => {
    const paper = hexToSpectrum('#faf8f5');
    const inkSpec = hexToSpectrum('#0b649c');

    // Transparent Beer-Lambert equivalence
    const transLayer = blendKubelkaMunkLayer(paper, inkSpec, 1, 'transparent', 0.9);
    const transKS = inferKSFromSpectrum(inkSpec, 0.9, 'transparent');
    const transOut = blendKubelkaMunkKS(paper, transKS.k, transKS.s, 1.0);
    const dETrans = ciede2000(spectrumToLab(transLayer), spectrumToLab(transOut));
    expect(dETrans).toBeLessThan(1.5);

    // Opaque K-M equivalence
    const opaqueLayer = blendKubelkaMunkLayer(paper, inkSpec, 1, 'opaque-km', 1.1);
    const opaqueKS = inferKSFromSpectrum(inkSpec, 1.1, 'opaque');
    const opaqueOut = blendKubelkaMunkKS(paper, opaqueKS.k, opaqueKS.s, 1.0);
    const dEOpaque = ciede2000(spectrumToLab(opaqueLayer), spectrumToLab(opaqueOut));
    expect(dEOpaque).toBeLessThan(2.5);
  });

  it('mixes pigments linearly in K/S and orders hiding power accurately', () => {
    const ySpec = hexToSpectrum('#f0c419');
    const bSpec = hexToSpectrum('#0b4f8a');
    const yKS = inferKSFromSpectrum(ySpec, 1, 'semi-transparent');
    const bKS = inferKSFromSpectrum(bSpec, 1, 'transparent');
    const mixed = mixKubelkaMunkKS([
      { k: yKS.k, s: yKS.s, weight: 0.5 },
      { k: bKS.k, s: bKS.s, weight: 0.5 },
    ]);
    const [r, g, b] = spectrumToLinearRgb(
      blendKubelkaMunkKS(hexToSpectrum('#faf8f5'), mixed.k, mixed.s, 1.0)
    );
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);

    const opaqueWhite = inferKSFromSpectrum(hexToSpectrum('#f6f4ee'), 1.5, 'opaque');
    const clearExtender = {
      k: new Float32Array(SPECTRUM_BANDS).fill(0.008),
      s: new Float32Array(SPECTRUM_BANDS).fill(0.02),
    };
    const opOpaque = computeOpacityEstimate(opaqueWhite.k, opaqueWhite.s, 1.0);
    const opClear = computeOpacityEstimate(clearExtender.k, clearExtender.s, 1.0);
    expect(opOpaque).toBeGreaterThan(0.7);
    expect(opClear).toBeLessThan(0.2);

    // spectrumToLab matches rgbToLab for neutral white paper closely
    const paperLabSpec = spectrumToLab(hexToSpectrum('#faf8f5'));
    const paperLabRgb = rgbToLab(250, 248, 245);
    expect(ciede2000(paperLabSpec, paperLabRgb)).toBeLessThan(1.5);
  });
});
