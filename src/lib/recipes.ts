import type { StudioSettings } from '../components/quantization/studioSettings';

export interface StartingRecipe {
  id: string;
  name: string;
  whenToUse: string;
  expectedResult: string;
  settings: Partial<StudioSettings>;
  isCumulativeMode?: boolean;
}

export const STARTING_RECIPES: StartingRecipe[] = [
  {
    id: 'bold-poster',
    name: 'Bold 3-ink poster',
    whenToUse: 'High-impact graphics, landscapes with clear silhouettes, or quick first reductions.',
    expectedResult: 'Three strong value planes with simplified shapes and a subtle 10% unifying undertone.',
    settings: {
      paletteSize: 3,
      preFilterMode: 'gaussian',
      preFilterRadius: 3,
      shapeSmoothing: 2,
      minIslandArea: 25,
      motherMix: 10,
      motherHex: '#80828C',
      colorSpace: 'lab',
    },
    isCumulativeMode: true,
  },
  {
    id: 'portrait',
    name: 'Portrait',
    whenToUse: 'Faces and figures where smooth skin transitions and warm harmony matter.',
    expectedResult: 'Five perceptually spaced inks pulled together by a 15% warm sienna mother color.',
    settings: {
      paletteSize: 5,
      preFilterMode: 'gaussian',
      preFilterRadius: 2,
      shapeSmoothing: 1,
      minIslandArea: 20,
      motherMix: 15,
      motherHex: '#b87a56',
      colorSpace: 'lab',
    },
    isCumulativeMode: true,
  },
  {
    id: 'landscape',
    name: 'Landscape',
    whenToUse: 'Skies, water, and layered hills needing atmospheric depth without too many passes.',
    expectedResult: 'Six balanced passes with gentle pre-blur and a cool slate undertone for distance.',
    settings: {
      paletteSize: 6,
      preFilterMode: 'gaussian',
      preFilterRadius: 2,
      shapeSmoothing: 1,
      minIslandArea: 15,
      motherMix: 12,
      motherHex: '#5a7896',
      colorSpace: 'lab',
    },
    isCumulativeMode: true,
  },
  {
    id: 'max-detail',
    name: 'Maximum detail',
    whenToUse: 'Complex multi-block studies or reference breakdowns before simplifying by hand.',
    expectedResult: 'Ten crisp, unfiltered inks preserving fine highlights and shadows.',
    settings: {
      paletteSize: 10,
      preFilterMode: 'off',
      preFilterRadius: 1,
      shapeSmoothing: 0,
      minIslandArea: 0,
      motherMix: 0,
      colorSpace: 'lab',
    },
    isCumulativeMode: true,
  },
  {
    id: 'two-ink',
    name: 'Two-ink and paper',
    whenToUse: 'Classic minimal relief prints relying on paper highlights plus two ink passes.',
    expectedResult: 'High-contrast two-pass plan with clean shapes and fast carving.',
    settings: {
      paletteSize: 2,
      preFilterMode: 'gaussian',
      preFilterRadius: 2,
      shapeSmoothing: 2,
      minIslandArea: 30,
      motherMix: 0,
      colorSpace: 'lab',
    },
    isCumulativeMode: true,
  },
];
