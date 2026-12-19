/**
 * Studio Registry
 *
 * Single typed source of truth for interactive browser studios hosted under /code/studios/*.
 */

export type StudioId = 'quantization' | 'rgb-dot-matrix';

export interface StudioMeta {
  id: StudioId;
  slug: string;
  title: string;
  shortTitle: string;
  tagline: string;
  outputSummary: string;
  techTags: string[];
  caseStudyPath?: string;
}

export const STUDIOS: StudioMeta[] = [
  {
    id: 'quantization',
    slug: 'quantization',
    title: 'Quantization Studio',
    shortTitle: 'Quantization',
    tagline:
      'Translate continuous-tone imagery into discrete reduction linocut ink passes, mother-color undertones, and step-by-step carving guides.',
    outputSummary: 'K-Means ink layers, overprint simulation, carving scripts & PNG/GPL exports',
    techTags: ['K-Means', 'CIELAB', 'Web Worker', 'Canvas 2D'],
    caseStudyPath: '/code/image-quantization',
  },
  {
    id: 'rgb-dot-matrix',
    slug: 'rgb-dot-matrix',
    title: 'RGB Dot Matrix Studio',
    shortTitle: 'RGB Dot Matrix',
    tagline:
      'Generate sub-pixel halftone RGB dot grids with integral-image averaging, quadrant placement, additive preview, and press-ready screen-printing plates.',
    outputSummary: 'DPI-tagged composite & inverted plate PNGs (8-bit or 1-bit), vector SVGs & registration marks',
    techTags: ['Integral Image', 'Web Worker', 'SVG', '1-bit PNG'],
  },
];
