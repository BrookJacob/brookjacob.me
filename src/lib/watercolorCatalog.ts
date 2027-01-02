/**
 * Watercolor Studio — Pigment Index Catalog, Split-Primary Starter Set & Neocolor II Liquid Adapter
 *
 * Pure TypeScript module (zero DOM dependencies) grounded in the artist-grade
 * split-primary + earths starter palette from `docs/Watercolor Crash Course.md`,
 * an optional 14-pigment studio expansion, and a liquid-wash adapter for the
 * Caran d'Ache Neocolor II Box of 30 (`neocolorCatalog.ts`).
 */
import { hexToRgb, rgbToLab } from './colorMath';
import { NEOCOLOR_II_30_SET, type NeocolorStickDefinition } from './neocolorCatalog';

export type WatercolorPaletteMode = 'starter-8' | 'studio-14' | 'neocolor-ii-liquid';
export type PigmentTemperature = 'warm' | 'cool' | 'earth' | 'neutral';
export type PigmentTransparency = 'transparent' | 'semi-transparent' | 'semi-opaque' | 'opaque';
export type PigmentStainingClass = 'non-staining' | 'low-staining' | 'staining' | 'heavy-staining';
export type WatercolorLightfastness = 1 | 2 | 3;

export interface WatercolorPigmentDef {
  id: string;
  /** Official Pigment Index code (e.g. 'PB29', 'PB15:3') or Neocolor code ('NC-140'). */
  pigmentCode: string;
  name: string;
  /** Pedagogical role (e.g. 'Cool Yellow', 'Warm Blue', 'Earth'). */
  role: string;
  temperature: PigmentTemperature;
  transparency: PigmentTransparency;
  /** Optical scattering/hiding factor: 0.14 (pure transparent glaze) .. 0.85 (opaque body). */
  opacityFactor: number;
  /** Cotton-fiber stain grip: 0.0 (lifts cleanly) .. 1.0 (locks into fibers). */
  staining: number;
  stainingClass: PigmentStainingClass;
  /** Mineral valley settling / flocculation tendency: 0.0 (smooth) .. 1.0 (heavy granulation). */
  granulation: number;
  /** Relative Kubelka-Munk tinting strength (0.55 = delicate yellow, 2.2 = dominant phthalo). */
  tintStrength: number;
  /** Lightfastness rating (3 = ASTM I Excellent, 2 = ASTM II Very Good, 1 = Good/Fugitive). */
  lightfastness: WatercolorLightfastness;
  /** Concentrated masstone hex (Cream / Butter consistency). */
  masstoneHex: string;
  /** Diluted wash undertone hex (Tea / Coffee glaze over bright cotton rag). */
  undertoneHex: string;
  r: number;
  g: number;
  b: number;
  undertoneRgb: readonly [number, number, number];
  lab: readonly [number, number, number];
  inStarter8: boolean;
  source: 'artist-tube' | 'neocolor-ii';
  notes: string;
}

interface RawArtistPigment {
  id: string;
  pigmentCode: string;
  name: string;
  role: string;
  temperature: PigmentTemperature;
  transparency: PigmentTransparency;
  opacityFactor: number;
  staining: number;
  granulation: number;
  tintStrength: number;
  lightfastness: WatercolorLightfastness;
  masstoneHex: string;
  undertoneHex: string;
  inStarter8: boolean;
  notes: string;
}

function classifyStaining(staining: number): PigmentStainingClass {
  if (staining >= 0.8) return 'heavy-staining';
  if (staining >= 0.55) return 'staining';
  if (staining >= 0.25) return 'low-staining';
  return 'non-staining';
}

const RAW_ARTIST_PIGMENTS: ReadonlyArray<RawArtistPigment> = [
  // ── Crash Course Starter 8 (Split Primary + 2 Earths) ─────────────────────
  {
    id: 'hansa-yellow-light',
    pigmentCode: 'PY3',
    name: 'Hansa Yellow Light',
    role: 'Cool Yellow',
    temperature: 'cool',
    transparency: 'transparent',
    opacityFactor: 0.24,
    staining: 0.35,
    granulation: 0.08,
    tintStrength: 0.62,
    lightfastness: 3,
    masstoneHex: '#F3D918',
    undertoneHex: '#FAF078',
    inStarter8: true,
    notes: 'Crisp lemon-leaning yellow; mixes electric greens with Phthalo Blue (PB15:3).',
  },
  {
    id: 'new-gamboge',
    pigmentCode: 'PY150',
    name: 'New Gamboge',
    role: 'Warm Yellow',
    temperature: 'warm',
    transparency: 'transparent',
    opacityFactor: 0.18,
    staining: 0.72,
    granulation: 0.06,
    tintStrength: 0.88,
    lightfastness: 3,
    masstoneHex: '#D9880C',
    undertoneHex: '#F8C63D',
    inStarter8: true,
    notes: 'Luminous golden glazing yellow; stays put well in warm sunlight underpaintings.',
  },
  {
    id: 'quinacridone-rose',
    pigmentCode: 'PV19',
    name: 'Quinacridone Rose',
    role: 'Cool Red',
    temperature: 'cool',
    transparency: 'transparent',
    opacityFactor: 0.16,
    staining: 0.78,
    granulation: 0.05,
    tintStrength: 1.42,
    lightfastness: 3,
    masstoneHex: '#B61A53',
    undertoneHex: '#E55A8E',
    inStarter8: true,
    notes: 'Staining transparent rose; mixes vivid violets with Ultramarine (PB29) and near-black with PG7.',
  },
  {
    id: 'pyrrole-scarlet',
    pigmentCode: 'PR255',
    name: 'Pyrrole Scarlet',
    role: 'Warm Red',
    temperature: 'warm',
    transparency: 'semi-transparent',
    opacityFactor: 0.34,
    staining: 0.68,
    granulation: 0.12,
    tintStrength: 1.32,
    lightfastness: 3,
    masstoneHex: '#D92B21',
    undertoneHex: '#F1684D',
    inStarter8: true,
    notes: 'Fiery orange-leaning red; mixes blazing oranges with New Gamboge and muted grays with cool blues.',
  },
  {
    id: 'ultramarine',
    pigmentCode: 'PB29',
    name: 'French Ultramarine',
    role: 'Warm Blue',
    temperature: 'warm',
    transparency: 'transparent',
    opacityFactor: 0.26,
    staining: 0.30,
    granulation: 0.86,
    tintStrength: 1.48,
    lightfastness: 3,
    masstoneHex: '#1A349B',
    undertoneHex: '#4E72D2',
    inStarter8: true,
    notes: 'Classic granulating warm blue; lifts gently and pairs with Burnt Sienna (PBr7) for luminous neutral grays.',
  },
  {
    id: 'phthalo-blue-gs',
    pigmentCode: 'PB15:3',
    name: 'Phthalo Blue (Green Shade)',
    role: 'Cool Blue',
    temperature: 'cool',
    transparency: 'transparent',
    opacityFactor: 0.15,
    staining: 0.96,
    granulation: 0.04,
    tintStrength: 2.15,
    lightfastness: 3,
    masstoneHex: '#0B3E7A',
    undertoneHex: '#1687C8',
    inStarter8: true,
    notes: 'Ultra-smooth, heavy-staining cool blue with high tinting strength; grips paper firmly under glazes.',
  },
  {
    id: 'burnt-sienna',
    pigmentCode: 'PBr7',
    name: 'Burnt Sienna',
    role: 'Warm Earth',
    temperature: 'earth',
    transparency: 'semi-transparent',
    opacityFactor: 0.36,
    staining: 0.42,
    granulation: 0.68,
    tintStrength: 1.18,
    lightfastness: 3,
    masstoneHex: '#8C3B1E',
    undertoneHex: '#CC7348',
    inStarter8: true,
    notes: 'Warm granulating iron-oxide earth; essential partner to Ultramarine for clean shadows and warm greys.',
  },
  {
    id: 'yellow-ochre',
    pigmentCode: 'PY43',
    name: 'Yellow Ochre',
    role: 'Muted Earth',
    temperature: 'earth',
    transparency: 'semi-opaque',
    opacityFactor: 0.56,
    staining: 0.34,
    granulation: 0.46,
    tintStrength: 0.84,
    lightfastness: 3,
    masstoneHex: '#B9842E',
    undertoneHex: '#E0B562',
    inStarter8: true,
    notes: 'Soft, earthy golden ochre for sunlit stone, foliage muting, and warm toned grounds.',
  },

  // ── Studio 14 Expansion ───────────────────────────────────────────────────
  {
    id: 'phthalo-green',
    pigmentCode: 'PG7',
    name: 'Phthalo Green (Blue Shade)',
    role: 'Cool Green',
    temperature: 'cool',
    transparency: 'transparent',
    opacityFactor: 0.16,
    staining: 0.95,
    granulation: 0.05,
    tintStrength: 2.05,
    lightfastness: 3,
    masstoneHex: '#0A5E42',
    undertoneHex: '#18A074',
    inStarter8: false,
    notes: 'Intense staining green; mix with Quinacridone Rose (PV19) for a rich transparent near-black.',
  },
  {
    id: 'cerulean-blue',
    pigmentCode: 'PB35',
    name: 'Cerulean Blue',
    role: 'Granulating Sky Blue',
    temperature: 'cool',
    transparency: 'semi-opaque',
    opacityFactor: 0.58,
    staining: 0.22,
    granulation: 0.92,
    tintStrength: 0.96,
    lightfastness: 3,
    masstoneHex: '#1B74B5',
    undertoneHex: '#63B4E2',
    inStarter8: false,
    notes: 'Heavy mineral sky blue; lifts easily and settles dramatically into rough/cold-press texture.',
  },
  {
    id: 'dioxazine-violet',
    pigmentCode: 'PV23',
    name: 'Dioxazine Violet',
    role: 'Shadow Violet',
    temperature: 'cool',
    transparency: 'transparent',
    opacityFactor: 0.20,
    staining: 0.88,
    granulation: 0.14,
    tintStrength: 1.85,
    lightfastness: 2,
    masstoneHex: '#351D69',
    undertoneHex: '#7A58B8',
    inStarter8: false,
    notes: 'Deep staining shadow violet; ideal for Shadows-First underpaintings and crisp focal darks.',
  },
  {
    id: 'raw-umber',
    pigmentCode: 'PBr7-RU',
    name: 'Raw Umber',
    role: 'Cool Earth',
    temperature: 'earth',
    transparency: 'semi-transparent',
    opacityFactor: 0.44,
    staining: 0.38,
    granulation: 0.62,
    tintStrength: 1.12,
    lightfastness: 3,
    masstoneHex: '#59452C',
    undertoneHex: '#9A8465',
    inStarter8: false,
    notes: 'Cool neutral-brown earth that quiets bright greens and builds woody stems and stonework.',
  },
  {
    id: 'quinacridone-gold',
    pigmentCode: 'PO48',
    name: 'Quinacridone Gold',
    role: 'Glowing Gold',
    temperature: 'warm',
    transparency: 'transparent',
    opacityFactor: 0.16,
    staining: 0.74,
    granulation: 0.10,
    tintStrength: 1.15,
    lightfastness: 3,
    masstoneHex: '#A65E0B',
    undertoneHex: '#F1BA3C',
    inStarter8: false,
    notes: 'Transparent amber-to-sunlight glow; unmatched for golden toned grounds and autumn foliage.',
  },
  {
    id: 'paynes-gray',
    pigmentCode: 'PBk11',
    name: "Payne's Gray",
    role: 'Neutral Dark',
    temperature: 'neutral',
    transparency: 'semi-transparent',
    opacityFactor: 0.38,
    staining: 0.64,
    granulation: 0.58,
    tintStrength: 1.65,
    lightfastness: 3,
    masstoneHex: '#253140',
    undertoneHex: '#63768C',
    inStarter8: false,
    notes: 'Convenient cool blue-charcoal for rapid 3-value monochrome studies and crisp dark accents.',
  },
];

export const WATERCOLOR_STUDIO_14_SET: ReadonlyArray<WatercolorPigmentDef> = RAW_ARTIST_PIGMENTS.map(
  (raw) => {
    const { r, g, b } = hexToRgb(raw.masstoneHex);
    const { r: ur, g: ug, b: ub } = hexToRgb(raw.undertoneHex);
    return {
      ...raw,
      stainingClass: classifyStaining(raw.staining),
      r,
      g,
      b,
      undertoneRgb: [ur, ug, ub] as const,
      lab: rgbToLab(r, g, b),
      source: 'artist-tube' as const,
    };
  }
);

export const WATERCOLOR_STARTER_8_SET: ReadonlyArray<WatercolorPigmentDef> =
  WATERCOLOR_STUDIO_14_SET.filter((p) => p.inStarter8);

function deriveNeocolorUndertone(r: number, g: number, b: number): [number, number, number] {
  // Diluted Neocolor II washes lift gently toward paper warmth with slightly boosted clarity
  return [
    Math.min(255, Math.round(r * 0.68 + 255 * 0.32)),
    Math.min(255, Math.round(g * 0.68 + 252 * 0.32)),
    Math.min(255, Math.round(b * 0.68 + 244 * 0.32)),
  ];
}

function classifyNeocolorTemp(def: NeocolorStickDefinition): PigmentTemperature {
  const name = def.name.toLowerCase();
  if (name.includes('ochre') || name.includes('umber') || name.includes('brown') || name.includes('russet') || name.includes('olive')) {
    return 'earth';
  }
  if (name.includes('white') || name.includes('grey') || name.includes('black')) {
    return 'neutral';
  }
  if (name.includes('blue') || name.includes('turquoise') || name.includes('green') || name.includes('violet') || name.includes('purple') || name.includes('lilac') || name.includes('carmine') || name.includes('lemon')) {
    return 'cool';
  }
  return 'warm';
}

/**
 * Adapter mapping the Caran d'Ache Neocolor II Box of 30 into palette-dissolved
 * watercolor wash profiles (excluding opaque White 001 from default transparent glazes
 * unless explicitly enabled, and modeling Neocolor II's semi-opaque wax-gum body).
 */
export const NEOCOLOR_LIQUID_PALETTE_SET: ReadonlyArray<WatercolorPigmentDef> = NEOCOLOR_II_30_SET.map(
  (stick) => {
    const isSemiTransparent = stick.opacity === 'semi-transparent';
    const isOpaque = stick.opacity === 'opaque';
    const opacityFactor = isOpaque ? 0.68 : isSemiTransparent ? 0.32 : 0.48;
    const transparency: PigmentTransparency = isOpaque
      ? 'semi-opaque'
      : isSemiTransparent
        ? 'semi-transparent'
        : 'semi-transparent';
    const staining = isSemiTransparent ? 0.72 : 0.46;
    const granulation = stick.code === '140' || stick.code === '049' || stick.code === '059' ? 0.52 : 0.24;
    const [ur, ug, ub] = deriveNeocolorUndertone(stick.r, stick.g, stick.b);
    const undertoneHex =
      '#' +
      [ur, ug, ub]
        .map((c) => c.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();

    return {
      id: `nc-${stick.code}`,
      pigmentCode: `NC-${stick.code}`,
      name: stick.name,
      role: `Neocolor II · ${stick.code}`,
      temperature: classifyNeocolorTemp(stick),
      transparency,
      opacityFactor,
      staining,
      stainingClass: classifyStaining(staining),
      granulation,
      tintStrength: stick.tintStrength,
      lightfastness: stick.lightfastness,
      masstoneHex: stick.hex,
      undertoneHex,
      r: stick.r,
      g: stick.g,
      b: stick.b,
      undertoneRgb: [ur, ug, ub] as const,
      lab: stick.lab,
      inStarter8: false,
      source: 'neocolor-ii' as const,
      notes: `Water-soluble wax pastel dissolved on palette (${stick.opacity}); pairs directly with dry Neocolor II highlights in Pastel Studio.`,
    };
  }
);

export const ALL_WATERCOLOR_PIGMENTS_BY_ID: ReadonlyMap<string, WatercolorPigmentDef> = new Map(
  [...WATERCOLOR_STUDIO_14_SET, ...NEOCOLOR_LIQUID_PALETTE_SET].map((p) => [p.id, p])
);

export function getPaletteForMode(mode: WatercolorPaletteMode): ReadonlyArray<WatercolorPigmentDef> {
  if (mode === 'starter-8') return WATERCOLOR_STARTER_8_SET;
  if (mode === 'studio-14') return WATERCOLOR_STUDIO_14_SET;
  // In liquid watercolor mode, exclude solid opaque White 001 by default (the paper is your white)
  return NEOCOLOR_LIQUID_PALETTE_SET.filter((p) => p.pigmentCode !== 'NC-001');
}

export function describeTransparency(t: PigmentTransparency): string {
  if (t === 'transparent') return 'Transparent (T)';
  if (t === 'semi-transparent') return 'Semi-Transparent (ST)';
  if (t === 'semi-opaque') return 'Semi-Opaque (SO)';
  return 'Opaque (O)';
}

export function describeStaining(s: PigmentStainingClass): string {
  if (s === 'heavy-staining') return 'Heavy Staining';
  if (s === 'staining') return 'Staining';
  if (s === 'low-staining') return 'Low Staining (Lifts)';
  return 'Non-Staining (Lifts Easily)';
}

export interface ClassicMixCallout {
  label: string;
  harmony: 'clean' | 'muted' | 'neutral' | 'mud-risk';
  note: string;
}

/**
 * Recognizes hallmark Crash Course Section 7 pigment pairings (clean split-primary
 * secondaries, Ultramarine + Burnt Sienna grays, Phthalo Green + Quin Rose near-black,
 * and muted natural greens).
 */
export function classifyPigmentPair(
  a: WatercolorPigmentDef,
  b: WatercolorPigmentDef
): ClassicMixCallout | null {
  if (a.id === b.id) return null;
  const pair = new Set([a.id, b.id]);

  if (pair.has('ultramarine') && pair.has('burnt-sienna')) {
    return {
      label: 'Classic Neutral Gray',
      harmony: 'neutral',
      note: 'Crash Course classic: Ultramarine (PB29) + Burnt Sienna (PBr7) yields granulating warm-to-cool shadow grays.',
    };
  }
  if (pair.has('phthalo-green') && pair.has('quinacridone-rose')) {
    return {
      label: 'Luminous Near-Black',
      harmony: 'neutral',
      note: 'Phthalo Green (PG7) + Cool Red (PV19) creates a deep transparent dark without dull chalky black.',
    };
  }
  if (pair.has('ultramarine') && pair.has('quinacridone-rose')) {
    return {
      label: 'Vivid Violet',
      harmony: 'clean',
      note: 'Both lean toward each other (warm blue + cool red) for a clean, vibrant violet.',
    };
  }
  if (pair.has('hansa-yellow-light') && pair.has('phthalo-blue-gs')) {
    return {
      label: 'Clean Electric Green',
      harmony: 'clean',
      note: 'Cool yellow + cool blue lean toward green—purest chroma before muting with a touch of red or earth.',
    };
  }
  if (pair.has('new-gamboge') && pair.has('pyrrole-scarlet')) {
    return {
      label: 'Vivid Orange',
      harmony: 'clean',
      note: 'Warm yellow + warm red lean toward orange for maximum sunlit brilliance.',
    };
  }
  if (pair.has('ultramarine') && pair.has('pyrrole-scarlet')) {
    return {
      label: 'Muted Violet / Warm Shadow',
      harmony: 'muted',
      note: 'Warm red pulls against Ultramarine—expect a softer, atmospheric gray-violet rather than bright purple.',
    };
  }
  if (pair.has('phthalo-blue-gs') && pair.has('burnt-sienna')) {
    return {
      label: 'Deep Pine / Stormy Teal',
      harmony: 'muted',
      note: 'Cool blue + warm earth neutralizes into organic shadowed pine and slate tones.',
    };
  }
  if (
    (pair.has('hansa-yellow-light') || pair.has('new-gamboge') || pair.has('yellow-ochre')) &&
    (pair.has('ultramarine') || pair.has('cerulean-blue'))
  ) {
    return {
      label: 'Natural Foliage Green',
      harmony: 'muted',
      note: 'Warm/granulating blue with yellow creates natural, organic foliage greens.',
    };
  }
  return null;
}
