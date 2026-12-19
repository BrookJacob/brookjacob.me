import { ciede2000, hexToRgb, rgbToHex, rgbToLab, type ColorSwatch } from './color';

export interface PaletteColorEntry {
  pass: number;
  hex: string;
  inkHex?: string;
  lightness: number;
}

export interface ExportedPalette {
  format: 'linocut-palette-v1';
  name: string;
  exportedAt: string;
  /** Optional metadata for Ink Calibrator per-project mode (backwards-compatible). */
  paperHex?: string;
  overprintMode?: string;
  inkOpacity?: number;
  colors: PaletteColorEntry[];
}

export interface PaletteFilterResult {
  matched: string[];
  avoided: Array<{ hex: string; minDeltaE: number }>;
  usedFallbackClosest: boolean;
}

export const DEFAULT_PALETTE_MATCH_MAX_DELTA_E = 25;

const normalizeHex = (raw: string): string | null => {
  const trimmed = raw.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) {
    return withHash.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const r = withHash[1];
    const g = withHash[2];
    const b = withHash[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
};

/**
 * Serialize current displayed swatches to our JSON palette format.
 */
export const serializePaletteJson = (
  swatches: ColorSwatch[],
  name: string,
  meta?: { paperHex?: string; overprintMode?: string; inkOpacity?: number }
): string => {
  const payload: ExportedPalette = {
    format: 'linocut-palette-v1',
    name,
    exportedAt: new Date().toISOString(),
    ...(meta?.paperHex ? { paperHex: meta.paperHex.toLowerCase() } : {}),
    ...(meta?.overprintMode ? { overprintMode: meta.overprintMode } : {}),
    ...(meta?.inkOpacity !== undefined ? { inkOpacity: meta.inkOpacity } : {}),
    colors: swatches.map((s, idx) => ({
      pass: idx + 1,
      hex: s.hex.toLowerCase(),
      ...(s.inkHex && s.inkHex.toLowerCase() !== s.hex.toLowerCase()
        ? { inkHex: s.inkHex.toLowerCase() }
        : {}),
      lightness: Math.round(s.lightness * 10) / 10,
    })),
  };
  return JSON.stringify(payload, null, 2);
};

/**
 * Serialize current displayed swatches to GIMP Palette (.gpl) format.
 */
export const serializePaletteGpl = (swatches: ColorSwatch[], name: string): string => {
  const lines = [
    'GIMP Palette',
    `Name: ${name}`,
    `Columns: ${Math.min(6, Math.max(1, swatches.length))}`,
    '# Exported from Reduction Linocut Studio',
    ...swatches.map((s, idx) => {
      const r = String(s.r).padStart(3, ' ');
      const g = String(s.g).padStart(3, ' ');
      const b = String(s.b).padStart(3, ' ');
      return `${r} ${g} ${b}\tPass ${idx + 1} (${s.hex.toUpperCase()})`;
    }),
  ];
  return lines.join('\n') + '\n';
};

/**
 * Parse an uploaded palette file into deduplicated lowercase `#rrggbb` hex strings.
 * Supports:
 * - `linocut-palette-v1` JSON (`{ colors: [{ hex }] }` or `{ colors: ["#..."] }`)
 * - Plain JSON array of hex strings (`["#...", ...]`)
 * - GIMP Palette (`.gpl`) files
 * - Plain text / CSV lists of hex codes
 */
export const parsePaletteText = (text: string): string[] => {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const unique = new Set<string>();
  const add = (hex: string | null) => {
    if (hex) unique.add(hex);
  };

  // 1. Try JSON
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string') add(normalizeHex(item));
          else if (item && typeof item === 'object' && typeof item.hex === 'string') {
            add(normalizeHex(item.hex));
          }
        }
        return Array.from(unique);
      }
      if (parsed && typeof parsed === 'object') {
        const list = Array.isArray(parsed.colors)
          ? parsed.colors
          : Array.isArray(parsed.pinnedColors)
          ? parsed.pinnedColors
          : null;
        if (list) {
          for (const item of list) {
            if (typeof item === 'string') add(normalizeHex(item));
            else if (item && typeof item === 'object' && typeof item.hex === 'string') {
              add(normalizeHex(item.hex));
            }
          }
          return Array.from(unique);
        }
      }
    } catch {
      // Fall through to text/GPL parsing
    }
  }

  // 2. Try GIMP Palette (.gpl)
  if (trimmed.startsWith('GIMP Palette')) {
    const lines = trimmed.split(/\r?\n/);
    for (const line of lines) {
      const l = line.trim();
      if (!l || l.startsWith('#') || l.startsWith('GIMP') || l.startsWith('Name:') || l.startsWith('Columns:')) {
        continue;
      }
      const match = l.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\b/);
      if (match) {
        const r = Math.min(255, Math.max(0, Number(match[1])));
        const g = Math.min(255, Math.max(0, Number(match[2])));
        const b = Math.min(255, Math.max(0, Number(match[3])));
        add(rgbToHex(r, g, b).toLowerCase());
      }
    }
    return Array.from(unique);
  }

  // 3. Fallback: extract hex tokens from plain text / CSS / CSV
  const hexMatches = trimmed.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g);
  if (hexMatches) {
    for (const m of hexMatches) {
      add(normalizeHex(m));
    }
  }

  return Array.from(unique);
};

/**
 * Filter an uploaded palette against the current photo's RGBA pixels using CIEDE2000.
 * Any palette color whose closest pixel in the image exceeds `maxDeltaE` is avoided.
 * Uses a 5-bit RGB histogram so even 800x800+ images run in a few milliseconds.
 */
export const filterPaletteForImage = (
  hexColors: string[],
  pixels: Uint8ClampedArray,
  maxDeltaE: number = DEFAULT_PALETTE_MATCH_MAX_DELTA_E
): PaletteFilterResult => {
  if (hexColors.length === 0 || pixels.length < 4) {
    return { matched: [], avoided: [], usedFallbackClosest: false };
  }

  // Build 5-bit per channel histogram (32,768 bins) of actual colors present in the image
  const binCounts = new Uint32Array(32768);
  const binSumR = new Uint32Array(32768);
  const binSumG = new Uint32Array(32768);
  const binSumB = new Uint32Array(32768);

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const binIdx = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    binCounts[binIdx]++;
    binSumR[binIdx] += r;
    binSumG[binIdx] += g;
    binSumB[binIdx] += b;
  }

  const imageLabs: Array<[number, number, number]> = [];
  for (let binIdx = 0; binIdx < 32768; binIdx++) {
    const count = binCounts[binIdx];
    if (count > 0) {
      imageLabs.push(
        rgbToLab(binSumR[binIdx] / count, binSumG[binIdx] / count, binSumB[binIdx] / count)
      );
    }
  }

  const scored: Array<{ hex: string; minDeltaE: number }> = hexColors.map((hex) => {
    const { r, g, b } = hexToRgb(hex);
    const pLab = rgbToLab(r, g, b);
    let minDeltaE = Infinity;
    for (let i = 0; i < imageLabs.length; i++) {
      const d = ciede2000(pLab, imageLabs[i]);
      if (d < minDeltaE) {
        minDeltaE = d;
        if (minDeltaE <= 1) break;
      }
    }
    return { hex, minDeltaE };
  });

  const matched: string[] = [];
  const avoided: Array<{ hex: string; minDeltaE: number }> = [];

  for (const item of scored) {
    if (item.minDeltaE <= maxDeltaE) {
      matched.push(item.hex);
    } else {
      avoided.push(item);
    }
  }

  // Guard: if nothing matched within threshold, keep the closest 2 (or 1) so the studio never has an empty palette
  if (matched.length === 0 && scored.length > 0) {
    const byClosest = [...scored].sort((a, b) => a.minDeltaE - b.minDeltaE);
    const keepCount = Math.min(2, byClosest.length);
    return {
      matched: byClosest.slice(0, keepCount).map((s) => s.hex),
      avoided: byClosest.slice(keepCount),
      usedFallbackClosest: true,
    };
  }

  return { matched, avoided, usedFallbackClosest: false };
};
