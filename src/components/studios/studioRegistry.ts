/**
 * Studio Registry
 *
 * Single typed source of truth for interactive browser studios hosted under /code/studios/*.
 * Condensed into 4 primary studios grouped by printmaking phase:
 *   - Block & Plate Design: Quantization, RGB Dot Matrix, Engraving & Hatching
 *     (all include embedded exact-scale Transfer & Poster Tiling PDF export)
 *   - Press & Calibration: Ink & Proof Lab (unified Ink Calibrator + Proof Comparator)
 */

export type StudioId =
  | 'quantization'
  | 'rgb-dot-matrix'
  | 'engraving-hatching'
  | 'aquatint-mezzotint'
  | 'pastel-chalk'
  | 'watercolor'
  | 'block-transfer'
  | 'ink-calibrator'
  | 'proof-comparator';

export type StudioCategory = 'design' | 'pressroom';

export interface StudioMeta {
  id: StudioId;
  slug: string;
  category: StudioCategory;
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
    category: 'design',
    title: 'Quantization Studio',
    shortTitle: 'Quantization',
    tagline:
      'Translate continuous-tone imagery into discrete reduction linocut ink passes, spectral K-M overprints, rainbow rolls, mm carving preflight, and exact-scale tiled transfer PDFs.',
    outputSummary:
      'K-Means ink layers, Spectral K-M simulation, carving script, pass outline SVG, tiled transfer PDF & project ZIP',
    techTags: ['K-Means', 'Kubelka-Munk', 'Web Worker', 'Canvas 2D / PDF'],
    caseStudyPath: '/code/image-quantization',
  },
  {
    id: 'rgb-dot-matrix',
    slug: 'rgb-dot-matrix',
    category: 'design',
    title: 'RGB & Spot Dot Matrix Studio',
    shortTitle: 'Dot Matrix',
    tagline:
      'Convert images into CMYK, RGB (+ White Underbase), or custom Spot-Color Duotone/Tritone AM & FM halftone plates using 16-band Kubelka-Munk optics, mesh & TAC preflight, and press-ready films.',
    outputSummary:
      'DPI PNG (8-bit/1-bit), vector SVG, TAC heatmap, sheet presets, tiled transfer PDF, step wedge & registration marks',
    techTags: ['Kubelka-Munk', 'CMYK / Spot / FM', 'Web Worker', '1-bit PNG / SVG'],
  },
  {
    id: 'engraving-hatching',
    slug: 'engraving-hatching',
    category: 'design',
    title: 'Engraving & Hatching Studio',
    shortTitle: 'Engraving',
    tagline:
      'Convert continuous-tone imagery into contour-following flow-field woodcut lines, cross-hatching, banknote guilloché weaves, spirals, and Weighted Voronoi stippling with real-mm Euclidean thin-ridge carving preflight.',
    outputSummary:
      'Structure-tensor flow lines, Weighted Voronoi stipples, guilloché weaves, mm fragility overlay, 1-bit DPI PNG, physical-mm SVG & tiled transfer PDF',
    techTags: ['Structure Tensor', 'Weighted Voronoi', 'Guilloché', 'Euclidean EDT'],
  },
  {
    id: 'aquatint-mezzotint',
    slug: 'aquatint-mezzotint',
    category: 'design',
    title: 'Aquatint & Mezzotint Studio',
    shortTitle: 'Aquatint',
    tagline:
      'Simulate stepped rosin aquatint acid baths, multi-pass rocked copper mezzotint burnishing, and hybrid intaglio with 16-band Kubelka-Munk proofing, tarlatan plate tone, bevelled platemarks, and stop-out stencil kits.',
    outputSummary:
      'Worley rosin grain, 4/6/8-pass rocker burr, mordant bath timers, 1-bit UV film, Stop-Out Kit ZIP & tiled transfer PDF',
    techTags: ['Worley Rosin', 'Mezzotint Burr', 'Kubelka-Munk', 'Stop-Out ZIP'],
  },
  {
    id: 'pastel-chalk',
    slug: 'pastel-chalk',
    category: 'design',
    title: 'Pastel & Chalk Studio',
    shortTitle: 'Pastel',
    tagline:
      'Emulate dry Soft/Chalk Pastel catching laid or sanded paper tooth or buttery Oil/Wax Impasto strictly using the Caran d’Ache Neocolor II Box of 30 (7500.330) with CIELAB stick matching and printable swatch cards.',
    outputSummary:
      'Caran d’Ache Neocolor II 30-set matching, laid/sanded/canvas heightmaps, impasto relief, 300 DPI PNG & stick card',
    techTags: ['Neocolor II (30)', 'Soft & Oil Pastel', 'Paper Tooth', 'Structure Tensor'],
  },
  {
    id: 'watercolor',
    slug: 'watercolor',
    category: 'design',
    title: 'Watercolor Studio',
    shortTitle: 'Watercolor',
    tagline:
      'Plan and simulate transparent watercolor washes with split-primary Pigment Index tubes or Neocolor II liquid palettes, Tea-to-Butter water control, 5 underpainting types, granulation & staining physics, and printable mixing & glazing grids.',
    outputSummary:
      'Transparent K-M glazes, 3-Value Thumbnail, Masking Whites transfer PDF, Mixing/Glazing cards & Pastel Studio handoff',
    techTags: ['Kubelka-Munk Glazes', 'Split-Primary / NC-II', 'Granulation & Lift', '3-Value Plan'],
  },
  {
    id: 'ink-calibrator',
    slug: 'ink-calibrator',
    category: 'pressroom',
    title: 'Ink & Proof Lab',
    shortTitle: 'Ink & Proof Lab',
    tagline:
      'Unified pressroom lab: profile relief inks & papers with 16-band Kubelka-Munk K/S fitting, track wet-vs.-dry shift, calculate edition gram/mL batch mixes, and diagnose scanned reduction proofs with ΔE heatmaps and press pressure maps.',
    outputSummary:
      'IndexedDB Ink & Paper Library, PDF/SVG test cards, edition batch CSV, ΔE2000 & pressure maps, live K/S feedback & re-planning',
    techTags: ['Kubelka-Munk K/S', 'Homography', 'CIEDE2000', 'IndexedDB / PDF'],
  },
];
