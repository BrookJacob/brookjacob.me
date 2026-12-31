export type HelpTopicId =
  | 'paletteSize'
  | 'colorSpace'
  | 'samplingMethod'
  | 'motherMix'
  | 'motherHex'
  | 'preFilterMode'
  | 'preFilterRadius'
  | 'shapeSmoothing'
  | 'minIslandArea'
  | 'protectDarkestInk'
  | 'overprintMode'
  | 'inkOpacity'
  | 'paperHex'
  | 'pinnedColors'
  | 'cumulativeMode'
  | 'mirrorMode'
  | 'maxDimension'
  | 'brush'
  | 'regionFill'
  | 'lasso'
  | 'carve'
  | 'restore'
  | 'contrastCheck'
  | 'recolor'
  | 'globalAdjustments'
  | 'rainbowRoll';

export interface HelpEntry {
  label: string;
  body: string;
}

/**
 * Printmaking-oriented contextual help copy keyed by control ID.
 * Each entry is 1-2 sentences describing what the control does and how it affects carving or printing.
 */
export const HELP_TEXT: Record<HelpTopicId, HelpEntry> = {
  paletteSize: {
    label: 'Total Ink Colors',
    body: 'Sets how many ink passes the image is reduced to, ordered lightest to darkest. Fewer inks mean bolder shapes and fewer carving stages; more inks preserve subtle tone transitions.',
  },
  colorSpace: {
    label: 'Color Space',
    body: 'Chooses how the studio measures color similarity during clustering. CIELAB matches human perception best, sRGB groups numerically, and False CIELAB creates expressive color-shifted palettes.',
  },
  samplingMethod: {
    label: 'Color Sampling',
    body: 'Chooses how initial ink colors are extracted from the image. Wu + K-Means (Celebi) gives deterministic, globally balanced reductions; Accent-Preserving protects small highlights and vivid focal colors; K-Means++ Classic reproduces the original seeded sampler.',
  },
  motherMix: {
    label: 'Mother Color Undertone',
    body: 'Blends a small amount of one color into every ink so the whole print feels related. Higher values mean a more unified, less contrasty palette.',
  },
  motherHex: {
    label: 'Mother Color Tint',
    body: 'Picks the shared undertone mixed into unpinned inks. A warm earth tone pulls the edition toward cohesive sunlight; a cool slate quiets loud primaries.',
  },
  preFilterMode: {
    label: 'Pre-filter (CIELAB)',
    body: 'Softens image noise in perceptual Lab space before clustering so fine texture does not shatter into uncarvable confetti. Median and Kuwahara preserve crisp edges better than Gaussian.',
  },
  preFilterRadius: {
    label: 'Pre-blur Radius',
    body: 'Controls how wide the pre-filter smooths before inks are chosen. Larger radii simplify foliage and grain into broader, cleaner gouge shapes.',
  },
  shapeSmoothing: {
    label: 'Shape Smoothing',
    body: 'Rounds jagged pixel staircases along ink borders after clustering, like surface tension on a carving line. Higher values simplify tight corners into calmer curves.',
  },
  minIslandArea: {
    label: 'Smallest Speck',
    body: 'Merges isolated islands smaller than this pixel area into their longest neighboring ink. Raising it eliminates tiny floating dots that chip away on linoleum.',
  },
  protectDarkestInk: {
    label: 'Protect Darkest Ink',
    body: 'Shields the final dark key pass from being eroded by smoothing or speck removal. Keep this on when thin dark outlines carry the drawing.',
  },
  overprintMode: {
    label: 'Overprint Mode',
    body: 'Simulates how translucent relief inks stack on paper versus printing fully opaque. Transparent glazes let earlier passes shift the final hue without extra blocks.',
  },
  inkOpacity: {
    label: 'Ink Opacity',
    body: 'Controls how much each pass covers the ink beneath it in Blend or Multiply modes. Lower opacity creates richer optical mixing but narrows which bright targets can be reached.',
  },
  paperHex: {
    label: 'Paper Color',
    body: 'Sets the unprinted sheet tone revealed by Step 0 highlight cuts. Warm cream or toned paper also shifts how translucent Pass 1 inks appear.',
  },
  pinnedColors: {
    label: 'Pinned Target Colors',
    body: 'Locks specific colors into K-Means so the clustering builds around inks you already own or want. Unlike recoloring, pinning changes how pixels are grouped.',
  },
  cumulativeMode: {
    label: 'Cumulative View',
    body: 'Shows each pass as it would look on the paper after that printing, with earlier colors still visible where you have not carved yet.',
  },
  mirrorMode: {
    label: 'Mirror for Transfer',
    body: 'Flips the preview horizontally so you can trace directly onto the linoleum block and pull a right-reading print on the press.',
  },
  maxDimension: {
    label: 'Max Working Size',
    body: 'Caps the longest edge of uploaded artwork for clustering and export. Smaller sizes respond faster while experimenting; larger sizes preserve crisp transfer lines.',
  },
  brush: {
    label: 'Paint-to-Reassign Brush',
    body: 'Manually reassigns pixels to the selected ink pass without re-running clustering. Use it to clean stray edges, connect shapes, or simplify tricky carving areas.',
  },
  regionFill: {
    label: 'Region Fill',
    body: 'Flood-fills an entire connected shape of one ink into your active ink with a single click. Ideal for quickly dropping a small island into a neighboring pass.',
  },
  lasso: {
    label: 'Lasso Tool',
    body: 'Draws a freehand loop and reassigns everything inside to the active ink. Useful for blocking out large background areas or simplifying busy passages.',
  },
  carve: {
    label: 'Carve Back (Previous Pass)',
    body: 'Removes a region of color to reveal the previous pass behind it—or bare paper from Pass 1. Use Region to click whole shapes, Brush to peel back one pass per stroke, or Lasso to carve a custom area.',
  },
  restore: {
    label: 'Restore Tool',
    body: 'Paints edited pixels back to their automatic clustered assignment so you can undo local touch-ups without clearing the rest of your hand edits.',
  },
  contrastCheck: {
    label: 'Adjacent-Region Contrast',
    body: 'Checks every touching ink border for perceptual (ΔE2000) and value (ΔL*) separation. Borders that are too close often merge visually on paper, wasting a carve pass.',
  },
  recolor: {
    label: 'Recolor Ink',
    body: 'Repaints an ink pass instantly without changing pixel assignments or pass order. Use it to audition different tube mixes on your existing block plan.',
  },
  globalAdjustments: {
    label: 'Global Color Adjustments',
    body: 'Shifts hue, saturation, lightness, or warmth across all non-overridden inks in perceptual Lab/LCH space. Inks with a custom override stay locked.',
  },
  rainbowRoll: {
    label: 'Rainbow Roll (Split Fountain)',
    body: 'Blends a range of ink passes into one continuous spatial gradient across the block, like rolling side-by-side inks with a single brayer. Bands mode preserves each color band’s measured length along the gradient—drag the seam dividers on the ramp or tune Seam Blend to dial in the transition.',
  },
};
