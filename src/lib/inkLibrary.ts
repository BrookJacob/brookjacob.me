/**
 * Shared Ink Library Data Model, Schema Migrations & Typed API
 *
 * Local-only persistence schema shared between the Ink Calibrator / Recipe Studio
 * and the Reduction Proof Comparator. Zero DOM or IndexedDB dependencies here so
 * validation, migrations, and serialization are unit-testable in Node.
 */
import { ciede2000, isValidHexColor } from './color';
import { hexToRgb, rgbToHex, rgbToLab } from './colorMath';
import {
  SPECTRUM_BANDS,
  computeOpacityEstimate,
  hexToSpectrum,
  inferKSFromSpectrum,
  previewKSOnSubstrate,
} from './inkBlending';
import { DEFAULT_PAPER_HEX } from './overprint';

export const INK_LIBRARY_FORMAT = 'brookjacob-ink-library';
export const INK_LIBRARY_SCHEMA_VERSION = 1;

export type InkOpacityType = 'transparent' | 'semi-transparent' | 'opaque';

export interface PaperStockPreset {
  id: string;
  name: string;
  hex: string;
  dotGainBiasPct: number;
  absorbency: 'low' | 'medium' | 'high';
  notes: string;
}

export const PAPER_STOCK_PRESETS: ReadonlyArray<PaperStockPreset> = [
  {
    id: 'bfk-rives-white',
    name: 'BFK Rives White (250 gsm)',
    hex: '#faf8f5',
    dotGainBiasPct: 12,
    absorbency: 'medium',
    notes: '100% cotton rag, balanced sizing — standard relief & intaglio benchmark.',
  },
  {
    id: 'hosho-warm',
    name: 'Japanese Hosho (Warm)',
    hex: '#f4efe2',
    dotGainBiasPct: 16,
    absorbency: 'high',
    notes: 'Soft mulberry/kozo sheet ideal for hand baren burnishing; absorbs oil slightly faster.',
  },
  {
    id: 'kozo-natural',
    name: 'Kozo / Mulberry Natural',
    hex: '#ede3ce',
    dotGainBiasPct: 18,
    absorbency: 'high',
    notes: 'Warm unbleached fibers shift cool blues/cyans slightly warmer in glazes.',
  },
  {
    id: 'stonehenge-warm',
    name: 'Stonehenge Warm White',
    hex: '#f2ede1',
    dotGainBiasPct: 11,
    absorbency: 'medium',
    notes: 'Smooth vellum surface holding crisp fine lines and low dot gain.',
  },
  {
    id: 'stonehenge-black',
    name: 'Stonehenge Black Stock',
    hex: '#1e1e1c',
    dotGainBiasPct: 10,
    absorbency: 'medium',
    notes: 'Dark substrate requiring opaque pigments or white underbase passes.',
  },
  {
    id: 'newsprint-proof',
    name: 'Newsprint Proofing Sheet',
    hex: '#e2dccb',
    dotGainBiasPct: 22,
    absorbency: 'high',
    notes: 'High absorbency proof stock — inks dry noticeably duller/flatter than cotton rag.',
  },
];

export interface WetDryShiftRecord {
  wetHex: string;
  dryHex: string;
  deltaE: number;
  /** Positive = lightens on drying, negative = darkens on drying */
  deltaL: number;
  measuredAt: string;
  notes?: string;
}

/** Compute CIEDE2000 and CIELAB L* dry-down shift between a wet proof and cured dry print. */
export function computeWetDryShift(
  wetHex: string,
  dryHex: string,
  notes?: string
): WetDryShiftRecord {
  const wRgb = hexToRgb(wetHex);
  const dRgb = hexToRgb(dryHex);
  const wLab = rgbToLab(wRgb.r, wRgb.g, wRgb.b);
  const dLab = rgbToLab(dRgb.r, dRgb.g, dRgb.b);
  return {
    wetHex: wetHex.toLowerCase(),
    dryHex: dryHex.toLowerCase(),
    deltaE: Math.round(ciede2000(wLab, dLab) * 100) / 100,
    deltaL: Math.round((dLab[0] - wLab[0]) * 100) / 100,
    measuredAt: new Date().toISOString(),
    notes: notes?.trim() || undefined,
  };
}

export interface InkExtenderBehavior {
  /** Optional ID of a specific extender/base ink record in the library. */
  baseId?: string;
  /** Multiplier applied to S when diluted (default 1.0). */
  scatteringScale?: number;
  /** Multiplier applied to K when diluted (default 1.0). */
  absorptionScale?: number;
  /** Nonlinear dilution exponent for brayer film effects (default 1.0 = linear). */
  dilutionExponent?: number;
}

export interface ScanMetadata {
  width?: number;
  height?: number;
  dpi?: number;
  fileName?: string;
  whiteRefHex?: string;
  grayRefHex?: string;
  lightingWarning?: string;
}

export interface CalibrationHistoryEntry {
  id: string;
  date: string;
  source: 'card-scan' | 'proof-feedback' | 'manual' | 'synthetic';
  patchCount: number;
  meanDeltaE: number;
  maxDeltaE: number;
  fitModel: string;
  notes?: string;
  scanMetadata?: ScanMetadata;
}

export interface InkRecord {
  id: string;
  name: string;
  brand: string;
  notes?: string;
  type: InkOpacityType;
  /** Representative sRGB hex swatch (usually masstone over white paper). */
  nominalHex: string;
  /** Marks a transparent base / extender record used for tint steps & recipes. */
  isExtender?: boolean;
  /** 16-band absorption spectrum K(400..700 nm, 20 nm steps). */
  kSpectrum: number[];
  /** 16-band scattering spectrum S(400..700 nm, 20 nm steps). */
  sSpectrum: number[];
  /** Hiding power / contrast-ratio opacity estimate (0..1) at thickness = 1. */
  opacityEstimate: number;
  /** Relative tinting strength multiplier (default 1.0). */
  tintStrength: number;
  /** Optional behavior when extended with transparent base. */
  extenderBehavior?: InkExtenderBehavior;
  /** Optional specific gravity (g/mL) for volume-to-weight recipe conversions. */
  densityGPerMl?: number;
  /** Optional measured wet-to-dry curing shift record. */
  wetDryShift?: WetDryShiftRecord;
  /** Historical calibration runs (newest last). */
  calibrationHistory: CalibrationHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface RecipeIngredient {
  inkId: string;
  inkName: string;
  /** Normalized weight/volume fraction (sum of ingredients = 1). */
  ratio: number;
  isExtender?: boolean;
}

export interface SavedRecipe {
  id: string;
  name: string;
  edition?: string;
  passNumber?: number;
  substrateHex: string;
  substrateLabel?: string;
  targetHex: string;
  predictedHex: string;
  /** CIEDE2000 error between predictedHex and targetHex over substrateHex. */
  deltaE: number;
  ingredients: RecipeIngredient[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InkLibraryEnvelope {
  format: typeof INK_LIBRARY_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  inks: InkRecord[];
  recipes: SavedRecipe[];
}

export interface ImportLibraryResult {
  inksImported: number;
  recipesImported: number;
  warnings: string[];
}

export interface InkLibraryApi {
  list(): Promise<InkRecord[]>;
  get(id: string): Promise<InkRecord | null>;
  save(ink: InkRecord): Promise<InkRecord>;
  delete(id: string): Promise<void>;
  listRecipes(): Promise<SavedRecipe[]>;
  saveRecipe(recipe: SavedRecipe): Promise<SavedRecipe>;
  deleteRecipe(id: string): Promise<void>;
  exportJson(): Promise<string>;
  importJson(json: string, mode?: 'merge' | 'replace'): Promise<ImportLibraryResult>;
}

export function generateInkId(prefix = 'ink'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function normalizeHex(raw: unknown, fallback = '#333333'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return isValidHexColor(withHash) ? withHash.toLowerCase() : fallback;
}

function normalizeSpectrum(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length !== SPECTRUM_BANDS) return null;
  const out: number[] = [];
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const val = Number(raw[i]);
    if (!Number.isFinite(val)) return null;
    out.push(Math.max(0, val));
  }
  return out;
}

function normalizeOpacityType(raw: unknown): InkOpacityType {
  if (raw === 'transparent' || raw === 'semi-transparent' || raw === 'opaque') {
    return raw;
  }
  return 'semi-transparent';
}

/**
 * Create a complete uncalibrated InkRecord from nominal hex + opacity type.
 * Useful when adding a new ink before printing and scanning a test card.
 */
export function createUncalibratedInk(input: {
  id?: string;
  name: string;
  brand?: string;
  notes?: string;
  type: InkOpacityType;
  nominalHex: string;
  isExtender?: boolean;
  tintStrength?: number;
  densityGPerMl?: number;
  now?: string;
}): InkRecord {
  const now = input.now ?? new Date().toISOString();
  const hex = normalizeHex(input.nominalHex, '#444444');
  let kSpec: number[];
  let sSpec: number[];

  if (input.isExtender) {
    // Low absorption, very slight scattering transparent relief base
    kSpec = new Array(SPECTRUM_BANDS).fill(0.008);
    sSpec = new Array(SPECTRUM_BANDS).fill(0.02);
  } else {
    const spec = hexToSpectrum(hex);
    const derived = inferKSFromSpectrum(spec, 1.0, input.type);
    kSpec = Array.from(derived.k);
    sSpec = Array.from(derived.s);
  }

  return {
    id: input.id ?? generateInkId(input.isExtender ? 'ext' : 'ink'),
    name: input.name.trim() || 'Untitled Ink',
    brand: (input.brand ?? '').trim(),
    notes: input.notes?.trim() || undefined,
    type: input.type,
    nominalHex: hex,
    isExtender: input.isExtender || undefined,
    kSpectrum: kSpec.map((v) => Math.round(v * 100000) / 100000),
    sSpectrum: sSpec.map((v) => Math.round(v * 100000) / 100000),
    opacityEstimate: Math.round(computeOpacityEstimate(kSpec, sSpec, 1.0) * 1000) / 1000,
    tintStrength: Number.isFinite(input.tintStrength) && (input.tintStrength ?? 0) > 0 ? input.tintStrength! : 1.0,
    densityGPerMl:
      Number.isFinite(input.densityGPerMl) && (input.densityGPerMl ?? 0) > 0
        ? input.densityGPerMl!
        : input.isExtender
        ? 1.05
        : 1.15,
    calibrationHistory: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Compute the preview sRGB hex of an InkRecord over a substrate hex (defaults to warm rag).
 */
export function getInkPreviewHex(ink: InkRecord, substrateHex = DEFAULT_PAPER_HEX): string {
  if (ink.isExtender) return substrateHex;
  const [r, g, b] = previewKSOnSubstrate(ink.kSpectrum, ink.sSpectrum, substrateHex, 1.0);
  return rgbToHex(r, g, b);
}

/**
 * Validate and normalize a single InkRecord (supports v0 objects without spectra).
 */
export function normalizeInkRecord(raw: unknown, warnings: string[] = []): InkRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('Skipped non-object ink entry.');
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
  if (!name) {
    warnings.push('Skipped ink entry missing a valid name.');
    return null;
  }

  const now = new Date().toISOString();
  const type = normalizeOpacityType(obj.type);
  const nominalHex = normalizeHex(obj.nominalHex ?? obj.hex, '#555555');
  const isExtender = Boolean(obj.isExtender);

  let kSpectrum = normalizeSpectrum(obj.kSpectrum);
  let sSpectrum = normalizeSpectrum(obj.sSpectrum);

  if (!kSpectrum || !sSpectrum) {
    const fallback = createUncalibratedInk({
      name,
      type,
      nominalHex,
      isExtender,
      now,
    });
    kSpectrum = fallback.kSpectrum;
    sSpectrum = fallback.sSpectrum;
    warnings.push(`Ink "${name}" lacked 16-band K/S spectra; derived initial estimate from ${nominalHex}.`);
  }

  const computedOpacity = computeOpacityEstimate(kSpectrum, sSpectrum, 1.0);
  const opacityEstimate =
    typeof obj.opacityEstimate === 'number' && Number.isFinite(obj.opacityEstimate)
      ? Math.max(0, Math.min(1, obj.opacityEstimate))
      : Math.round(computedOpacity * 1000) / 1000;

  const history: CalibrationHistoryEntry[] = [];
  if (Array.isArray(obj.calibrationHistory)) {
    for (const h of obj.calibrationHistory) {
      if (!h || typeof h !== 'object') continue;
      const ho = h as Record<string, unknown>;
      if (typeof ho.date !== 'string') continue;
      history.push({
        id: typeof ho.id === 'string' ? ho.id : generateInkId('cal'),
        date: ho.date,
        source:
          ho.source === 'card-scan' ||
          ho.source === 'proof-feedback' ||
          ho.source === 'manual' ||
          ho.source === 'synthetic'
            ? ho.source
            : 'manual',
        patchCount: Number.isFinite(Number(ho.patchCount)) ? Number(ho.patchCount) : 0,
        meanDeltaE: Number.isFinite(Number(ho.meanDeltaE)) ? Number(ho.meanDeltaE) : 0,
        maxDeltaE: Number.isFinite(Number(ho.maxDeltaE)) ? Number(ho.maxDeltaE) : 0,
        fitModel: typeof ho.fitModel === 'string' ? ho.fitModel : 'unknown',
        notes: typeof ho.notes === 'string' ? ho.notes : undefined,
        scanMetadata:
          ho.scanMetadata && typeof ho.scanMetadata === 'object'
            ? (ho.scanMetadata as ScanMetadata)
            : undefined,
      });
    }
  }

  let extenderBehavior: InkExtenderBehavior | undefined;
  if (obj.extenderBehavior && typeof obj.extenderBehavior === 'object') {
    const eb = obj.extenderBehavior as Record<string, unknown>;
    extenderBehavior = {
      baseId: typeof eb.baseId === 'string' ? eb.baseId : undefined,
      scatteringScale:
        typeof eb.scatteringScale === 'number' && Number.isFinite(eb.scatteringScale)
          ? eb.scatteringScale
          : undefined,
      absorptionScale:
        typeof eb.absorptionScale === 'number' && Number.isFinite(eb.absorptionScale)
          ? eb.absorptionScale
          : undefined,
      dilutionExponent:
        typeof eb.dilutionExponent === 'number' && Number.isFinite(eb.dilutionExponent)
          ? eb.dilutionExponent
          : undefined,
    };
  }

  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : generateInkId('ink'),
    name,
    brand: typeof obj.brand === 'string' ? obj.brand.trim() : '',
    notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim() : undefined,
    type,
    nominalHex,
    isExtender: isExtender || undefined,
    kSpectrum,
    sSpectrum,
    opacityEstimate,
    tintStrength:
      typeof obj.tintStrength === 'number' && Number.isFinite(obj.tintStrength) && obj.tintStrength > 0
        ? obj.tintStrength
        : 1.0,
    extenderBehavior,
    densityGPerMl:
      typeof obj.densityGPerMl === 'number' && Number.isFinite(obj.densityGPerMl) && obj.densityGPerMl > 0
        ? obj.densityGPerMl
        : isExtender
        ? 1.05
        : 1.15,
    wetDryShift:
      obj.wetDryShift &&
      typeof obj.wetDryShift === 'object' &&
      typeof (obj.wetDryShift as Record<string, unknown>).wetHex === 'string' &&
      typeof (obj.wetDryShift as Record<string, unknown>).dryHex === 'string'
        ? computeWetDryShift(
            normalizeHex((obj.wetDryShift as Record<string, unknown>).wetHex),
            normalizeHex((obj.wetDryShift as Record<string, unknown>).dryHex),
            typeof (obj.wetDryShift as Record<string, unknown>).notes === 'string'
              ? String((obj.wetDryShift as Record<string, unknown>).notes)
              : undefined
          )
        : undefined,
    calibrationHistory: history,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
  };
}

/**
 * Validate and normalize a single SavedRecipe record.
 */
export function normalizeSavedRecipe(raw: unknown, warnings: string[] = []): SavedRecipe | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('Skipped non-object recipe entry.');
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
  if (!name) {
    warnings.push('Skipped recipe entry missing a name.');
    return null;
  }
  const ingredients: RecipeIngredient[] = [];
  if (Array.isArray(obj.ingredients)) {
    for (const ing of obj.ingredients) {
      if (!ing || typeof ing !== 'object') continue;
      const io = ing as Record<string, unknown>;
      const ratio = Number(io.ratio);
      if (typeof io.inkId !== 'string' || !Number.isFinite(ratio) || ratio < 0) continue;
      ingredients.push({
        inkId: io.inkId,
        inkName: typeof io.inkName === 'string' ? io.inkName : io.inkId,
        ratio,
        isExtender: Boolean(io.isExtender) || undefined,
      });
    }
  }
  if (ingredients.length === 0) {
    warnings.push(`Skipped recipe "${name}" with no valid ingredients.`);
    return null;
  }

  const now = new Date().toISOString();
  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : generateInkId('rec'),
    name,
    edition: typeof obj.edition === 'string' && obj.edition.trim() ? obj.edition.trim() : undefined,
    passNumber:
      typeof obj.passNumber === 'number' && Number.isFinite(obj.passNumber)
        ? Math.max(1, Math.round(obj.passNumber))
        : undefined,
    substrateHex: normalizeHex(obj.substrateHex, DEFAULT_PAPER_HEX),
    substrateLabel: typeof obj.substrateLabel === 'string' ? obj.substrateLabel : undefined,
    targetHex: normalizeHex(obj.targetHex, '#000000'),
    predictedHex: normalizeHex(obj.predictedHex, '#000000'),
    deltaE:
      typeof obj.deltaE === 'number' && Number.isFinite(obj.deltaE) ? Math.max(0, obj.deltaE) : 0,
    ingredients,
    notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim() : undefined,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
  };
}

/**
 * Migrate and validate any supported Ink Library JSON payload into the current v1 envelope.
 * Supports:
 * - v1 `{ format: 'brookjacob-ink-library', schemaVersion: 1, inks, recipes? }`
 * - v0 legacy `{ inks: [...] }` (no `schemaVersion`)
 * - v0 bare array `[inkRecord, ...]`
 */
export function migrateLibraryEnvelope(raw: unknown): {
  envelope: InkLibraryEnvelope;
  warnings: string[];
} {
  const warnings: string[] = [];
  if (!raw || (typeof raw !== 'object' && !Array.isArray(raw))) {
    throw new Error('Ink library JSON must be an object or array of inks.');
  }

  let rawInks: unknown[] = [];
  let rawRecipes: unknown[] = [];
  let sourceVersion = 0;

  if (Array.isArray(raw)) {
    rawInks = raw;
    warnings.push('Migrated v0 ink array format to schema v1.');
  } else {
    const obj = raw as Record<string, unknown>;
    if (obj.format !== undefined && obj.format !== INK_LIBRARY_FORMAT) {
      throw new Error(`Unsupported library format "${String(obj.format)}". Expected "${INK_LIBRARY_FORMAT}".`);
    }
    sourceVersion = typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 0;
    if (sourceVersion > INK_LIBRARY_SCHEMA_VERSION) {
      throw new Error(
        `Ink library schema v${sourceVersion} is newer than supported v${INK_LIBRARY_SCHEMA_VERSION}.`
      );
    }
    if (sourceVersion === 0) {
      warnings.push('Migrated unversioned (v0) ink library envelope to schema v1.');
    }
    if (Array.isArray(obj.inks)) {
      rawInks = obj.inks;
    } else if (obj.inks !== undefined) {
      throw new Error('Field "inks" must be an array.');
    }
    if (Array.isArray(obj.recipes)) {
      rawRecipes = obj.recipes;
    }
  }

  const inks: InkRecord[] = [];
  for (const entry of rawInks) {
    const norm = normalizeInkRecord(entry, warnings);
    if (norm) inks.push(norm);
  }

  const recipes: SavedRecipe[] = [];
  for (const entry of rawRecipes) {
    const norm = normalizeSavedRecipe(entry, warnings);
    if (norm) recipes.push(norm);
  }

  return {
    envelope: {
      format: INK_LIBRARY_FORMAT,
      schemaVersion: INK_LIBRARY_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      inks,
      recipes,
    },
    warnings,
  };
}

export function serializeLibraryEnvelope(
  inks: InkRecord[],
  recipes: SavedRecipe[] = []
): string {
  const envelope: InkLibraryEnvelope = {
    format: INK_LIBRARY_FORMAT,
    schemaVersion: INK_LIBRARY_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    inks,
    recipes,
  };
  return JSON.stringify(envelope, null, 2);
}

/**
 * Serialize saved recipes as RFC 4180-safe CSV for studio print sheets.
 */
export function serializeRecipesCsv(recipes: SavedRecipe[]): string {
  const escape = (val: string | number | undefined): string => {
    const str = val === undefined ? '' : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const header = [
    'Name',
    'Edition',
    'Pass',
    'Substrate',
    'Target Hex',
    'Predicted Hex',
    'DeltaE 2000',
    'Formula (Ratios)',
    'Notes',
    'Updated',
  ].join(',');
  const rows = recipes.map((r) => {
    const formula = r.ingredients
      .map((i) => `${i.inkName} ${(i.ratio * 100).toFixed(1)}%`)
      .join(' + ');
    return [
      r.name,
      r.edition ?? '',
      r.passNumber ?? '',
      r.substrateLabel ? `${r.substrateLabel} (${r.substrateHex})` : r.substrateHex,
      r.targetHex.toUpperCase(),
      r.predictedHex.toUpperCase(),
      r.deltaE.toFixed(2),
      formula,
      r.notes ?? '',
      r.updatedAt,
    ]
      .map(escape)
      .join(',');
  });
  return [header, ...rows].join('\n') + '\n';
}

/**
 * Cranfield Caligo Safe Wash Relief Ink Process Set (6 tubes: CMYK + Opaque White + Transparent Extender).
 * Initial uncalibrated Kubelka-Munk K/S estimates tagged with official pigment codes (CI) and BWS ratings;
 * scan a calibration card to replace estimates with measured studio press curves.
 */
export function createCranfieldCaligoProcessInks(): InkRecord[] {
  const now = '2026-01-01T00:00:00.000Z';
  const specs: Array<{
    id: string;
    name: string;
    brand: string;
    type: InkOpacityType;
    nominalHex: string;
    isExtender?: boolean;
    tintStrength: number;
    densityGPerMl: number;
    notes: string;
  }> = [
    {
      id: 'caligo-sw-extender',
      name: 'Caligo Safe Wash Transparent Extender',
      brand: 'Cranfield Caligo Safe Wash',
      type: 'transparent',
      nominalHex: '#f7f5f0',
      isExtender: true,
      tintStrength: 0.1,
      densityGPerMl: 1.06,
      notes: 'Process Set · PW18 Calcium Carbonate extender (WTC 83405). Reduces color strength without losing body or transparency.',
    },
    {
      id: 'caligo-sw-opaque-white',
      name: 'Caligo Safe Wash Opaque White',
      brand: 'Cranfield Caligo Safe Wash',
      type: 'opaque',
      nominalHex: '#f7f5f0',
      tintStrength: 1.2,
      densityGPerMl: 1.58,
      notes: 'Process Set · PW6 Titanium Dioxide (WTC 83391, BWS 8). High-hiding oil-based water-washable mixing white.',
    },
    {
      id: 'caligo-sw-process-yellow',
      name: 'Caligo Safe Wash Process Yellow',
      brand: 'Cranfield Caligo Safe Wash',
      type: 'transparent',
      nominalHex: '#f5d000',
      tintStrength: 0.85,
      densityGPerMl: 1.1,
      notes: 'Process Set · PY3 Monoazo / Hansa Yellow (YLC 91884, BWS 6–7). Cool transparent process yellow for clean greens & oranges.',
    },
    {
      id: 'caligo-sw-process-red',
      name: 'Caligo Safe Wash Process Red (Magenta)',
      brand: 'Cranfield Caligo Safe Wash',
      type: 'transparent',
      nominalHex: '#c81d66',
      tintStrength: 1.15,
      densityGPerMl: 1.12,
      notes: 'Process Set · PV19 Quinacridone (RDC 63827, BWS 7). Transparent process magenta for clean violets & warm reds.',
    },
    {
      id: 'caligo-sw-process-blue',
      name: 'Caligo Safe Wash Process Blue (Cyan)',
      brand: 'Cranfield Caligo Safe Wash',
      type: 'transparent',
      nominalHex: '#0076b6',
      tintStrength: 1.7,
      densityGPerMl: 1.14,
      notes: 'Process Set · PB15:3 Phthalocyanine Blue (BLC 25291, BWS 7). High-strength transparent process cyan.',
    },
    {
      id: 'caligo-sw-black',
      name: 'Caligo Safe Wash Black',
      brand: 'Cranfield Caligo Safe Wash',
      type: 'opaque',
      nominalHex: '#1c1b1a',
      tintStrength: 1.45,
      densityGPerMl: 1.18,
      notes: 'Process Set · PBk7 Carbon Black (BKC 1860, BWS 8). Dense neutral relief key-block black.',
    },
  ];

  return specs.map((s) =>
    createUncalibratedInk({
      id: s.id,
      name: s.name,
      brand: s.brand,
      type: s.type,
      nominalHex: s.nominalHex,
      isExtender: s.isExtender,
      tintStrength: s.tintStrength,
      densityGPerMl: s.densityGPerMl,
      notes: s.notes,
      now,
    })
  );
}

/**
 * Starter relief printmaking ink set (clearly marked uncalibrated synthetic estimates)
 * plus the Cranfield Caligo Safe Wash Process Set so users can test cards, fitting,
 * recipes, and proofing immediately before scanning real inks.
 */
export function createStarterInkLibrary(): InkRecord[] {
  const now = '2026-01-01T00:00:00.000Z';
  const specs: Array<{
    id: string;
    name: string;
    brand: string;
    type: InkOpacityType;
    nominalHex: string;
    isExtender?: boolean;
    tintStrength: number;
    densityGPerMl: number;
    notes: string;
  }> = [
    {
      id: 'starter-extender',
      name: 'Transparent Extender Base',
      brand: 'Starter (Uncalibrated)',
      type: 'transparent',
      nominalHex: '#f7f5f0',
      isExtender: true,
      tintStrength: 0.1,
      densityGPerMl: 1.05,
      notes: 'Clear relief base for tints and glazes. Replace with your real extender fit.',
    },
    {
      id: 'starter-titanium-white',
      name: 'Titanium White',
      brand: 'Starter (Uncalibrated)',
      type: 'opaque',
      nominalHex: '#f6f4ee',
      tintStrength: 1.2,
      densityGPerMl: 1.55,
      notes: 'High-hiding opaque mixing white (PW6 estimate).',
    },
    {
      id: 'starter-hansa-yellow',
      name: 'Hansa Yellow Medium',
      brand: 'Starter (Uncalibrated)',
      type: 'semi-transparent',
      nominalHex: '#f0c419',
      tintStrength: 0.9,
      densityGPerMl: 1.12,
      notes: 'Clean warm yellow (PY74 estimate).',
    },
    {
      id: 'starter-cad-red-hue',
      name: 'Permanent Red Light',
      brand: 'Starter (Uncalibrated)',
      type: 'opaque',
      nominalHex: '#c83e2b',
      tintStrength: 1.0,
      densityGPerMl: 1.22,
      notes: 'Warm opaque vermilion-red.',
    },
    {
      id: 'starter-quin-magenta',
      name: 'Quinacridone Magenta',
      brand: 'Starter (Uncalibrated)',
      type: 'transparent',
      nominalHex: '#9e2660',
      tintStrength: 1.1,
      densityGPerMl: 1.12,
      notes: 'Transparent cool red/violet glazer (PR122 estimate).',
    },
    {
      id: 'starter-phthalo-blue',
      name: 'Phthalo Blue (GS)',
      brand: 'Starter (Uncalibrated)',
      type: 'transparent',
      nominalHex: '#0b4f8a',
      tintStrength: 1.8,
      densityGPerMl: 1.14,
      notes: 'Very high tint strength transparent blue (PB15:3 estimate).',
    },
    {
      id: 'starter-burnt-umber',
      name: 'Burnt Umber',
      brand: 'Starter (Uncalibrated)',
      type: 'semi-transparent',
      nominalHex: '#5a3825',
      tintStrength: 1.0,
      densityGPerMl: 1.28,
      notes: 'Warm earth brown for muted shadows and mother tones.',
    },
    {
      id: 'starter-carbon-black',
      name: 'Carbon Black',
      brand: 'Starter (Uncalibrated)',
      type: 'opaque',
      nominalHex: '#1f1e1c',
      tintStrength: 1.4,
      densityGPerMl: 1.18,
      notes: 'Key-block neutral black (PBk7 estimate).',
    },
  ];

  const starters = specs.map((s) =>
    createUncalibratedInk({
      id: s.id,
      name: s.name,
      brand: s.brand,
      type: s.type,
      nominalHex: s.nominalHex,
      isExtender: s.isExtender,
      tintStrength: s.tintStrength,
      densityGPerMl: s.densityGPerMl,
      notes: s.notes,
      now,
    })
  );

  return [...createCranfieldCaligoProcessInks(), ...starters];
}

/**
 * Pure in-memory implementation of InkLibraryApi for Node tests and SSR fallback.
 */
export function createInMemoryInkLibrary(
  initialInks: InkRecord[] = [],
  initialRecipes: SavedRecipe[] = []
): InkLibraryApi {
  const inks = new Map<string, InkRecord>(initialInks.map((i) => [i.id, structuredClone(i)]));
  const recipes = new Map<string, SavedRecipe>(
    initialRecipes.map((r) => [r.id, structuredClone(r)])
  );

  return {
    async list() {
      return Array.from(inks.values()).map((i) => structuredClone(i));
    },
    async get(id) {
      const found = inks.get(id);
      return found ? structuredClone(found) : null;
    },
    async save(ink) {
      const warnings: string[] = [];
      const norm = normalizeInkRecord(
        { ...ink, updatedAt: new Date().toISOString() },
        warnings
      );
      if (!norm) {
        throw new Error(warnings.join(' ') || 'Invalid ink record.');
      }
      inks.set(norm.id, structuredClone(norm));
      return structuredClone(norm);
    },
    async delete(id) {
      inks.delete(id);
    },
    async listRecipes() {
      return Array.from(recipes.values()).map((r) => structuredClone(r));
    },
    async saveRecipe(recipe) {
      const warnings: string[] = [];
      const norm = normalizeSavedRecipe(
        { ...recipe, updatedAt: new Date().toISOString() },
        warnings
      );
      if (!norm) {
        throw new Error(warnings.join(' ') || 'Invalid recipe record.');
      }
      recipes.set(norm.id, structuredClone(norm));
      return structuredClone(norm);
    },
    async deleteRecipe(id) {
      recipes.delete(id);
    },
    async exportJson() {
      return serializeLibraryEnvelope(
        Array.from(inks.values()),
        Array.from(recipes.values())
      );
    },
    async importJson(json, mode = 'merge') {
      const parsed = JSON.parse(json) as unknown;
      const { envelope, warnings } = migrateLibraryEnvelope(parsed);
      if (mode === 'replace') {
        inks.clear();
        recipes.clear();
      }
      for (const ink of envelope.inks) {
        inks.set(ink.id, structuredClone(ink));
      }
      for (const rec of envelope.recipes) {
        recipes.set(rec.id, structuredClone(rec));
      }
      return {
        inksImported: envelope.inks.length,
        recipesImported: envelope.recipes.length,
        warnings,
      };
    },
  };
}
