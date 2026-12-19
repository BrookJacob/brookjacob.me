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
      'Convert images into CMYK or RGB (+ White Underbase) halftone plates using 16-band Kubelka-Munk spectral ink blending, rotated screen angles, mesh preflight, and press-ready films.',
    outputSummary: 'DPI PNG (8-bit or 1-bit), vector SVG, sheet presets (Letter/Tabloid/13×19"), mirror exposure, step wedge & registration marks',
    techTags: ['Kubelka-Munk', 'CMYK / RGB+W', 'Web Worker', '1-bit PNG / SVG'],
  },
];
