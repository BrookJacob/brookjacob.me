/**
 * Pure helpers for studio file I/O: blob downloads, image fitting,
 * carving script text, settings import parsing, and canvas sampling.
 */
import { rgbToHex, type ColorSwatch } from '../../../lib/colorMath';
import type { Ink } from '../../../lib/color';
import type { OverprintPlan } from '../../../lib/overprint';
import { DEFAULT_BLEND_SOFTNESS, formatPassRangeLabel, type RainbowRoll } from '../../../lib/rainbowRoll';
import type { ImageCoord } from '../../../lib/viewport';
import type { StudioSettings } from '../studioSettings';

export {
  PRESET_LABELS,
  downloadBlob,
  fitWithin,
} from '../../studios/shared/downloadUtils';

export const sampleCanvasAtCoord = (
  canvas: HTMLCanvasElement | null,
  coord: ImageCoord,
  baseWidth: number,
  baseHeight: number
): string | null => {
  if (!canvas || !coord.inBounds || canvas.width <= 0 || canvas.height <= 0) return null;
  const scaleX = baseWidth > 0 ? canvas.width / baseWidth : 1;
  const scaleY = baseHeight > 0 ? canvas.height / baseHeight : 1;
  const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(coord.x * scaleX)));
  const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(coord.y * scaleY)));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const pixel = ctx.getImageData(px, py, 1, 1).data;
  return rgbToHex(pixel[0], pixel[1], pixel[2]);
};

/** Plain-text reduction carving instructions (uses solved ink hexes when available). */
export const buildCarvingScriptText = (
  swatches: ColorSwatch[],
  overprintPlan: OverprintPlan | null,
  settings: Pick<StudioSettings, 'paperHex' | 'overprintMode' | 'inkOpacity'>,
  rainbowRolls: RainbowRoll[] = [],
  inks: Ink[] = []
): string => {
  const paperHex = (overprintPlan?.paper.hex ?? settings.paperHex).toUpperCase();
  const idToIdx = new Map<string, number>();
  inks.forEach((ink, i) => idToIdx.set(ink.id, i));

  const rollNotes: string[] = [];
  const passRollMap = new Map<number, { roll: RainbowRoll; indices: number[] }>();
  for (const roll of rainbowRolls) {
    const indices = roll.inkIds
      .map((id) => idToIdx.get(id))
      .filter((i): i is number => i !== undefined && i < swatches.length)
      .sort((a, b) => a - b);
    if (indices.length < 2) continue;
    const hexes = indices.map((i) =>
      (overprintPlan?.inks[i]?.hex ?? swatches[i].inkHex ?? swatches[i].hex).toUpperCase()
    );
    const orderedHexes = roll.reversed ? [...hexes].reverse() : hexes;
    const modeTag =
      roll.stopSpacing === 'bands'
        ? ` · Bands (${Math.round(roll.blendSoftness ?? DEFAULT_BLEND_SOFTNESS)}% blend)`
        : '';
    rollNotes.push(
      `Rainbow Roll (${formatPassRangeLabel(indices)} · ${roll.angle}° · ${roll.colorSpace.toUpperCase()}${modeTag}): ${orderedHexes.join(' → ')}`
    );
    for (const idx of indices) {
      passRollMap.set(idx, { roll, indices });
    }
  }

  const lines = [
    '--- AUTOMATED REDUCTION CARVING INSTRUCTIONS ---',
    `Mode: ${settings.overprintMode === 'opaque' ? 'Opaque' : `${settings.overprintMode} ${settings.inkOpacity}%`} | Paper: ${paperHex}`,
    ...(rollNotes.length > 0 ? ['Split-Fountain Rainbow Rolls:', ...rollNotes.map((n) => `  - ${n}`)] : []),
    `Step 0 (Initial Highlight Carve): Carve away all paper highlight areas (${paperHex}) before printing Pass 1.`,
    ...swatches.map((swatch, idx) => {
      const inkHex = (overprintPlan?.inks[idx]?.hex ?? swatch.inkHex ?? swatch.hex).toUpperCase();
      const simHex = (overprintPlan?.stack[idx]?.hex ?? swatch.hex).toUpperCase();
      const rollEntry = passRollMap.get(idx);
      const rollTag = rollEntry
        ? ` [Rainbow Roll ${formatPassRangeLabel(rollEntry.indices)} @ ${rollEntry.roll.angle}°]`
        : '';
      const note =
        idx < swatches.length - 1
          ? `After printing ink ${inkHex}, carve away all regions that should remain ${simHex}.`
          : `Final pass completed (ink ${inkHex}).`;
      return `Step ${idx + 1}: Print Ink Pass ${swatch.inkPass} (${inkHex})${rollTag} — ${note}`;
    }),
  ];
  return lines.join('\n');
};

export interface ParsedSettingsImport {
  settings: Partial<StudioSettings>;
  pinnedColors: string[] | null;
  isCumulativeMode: boolean | null;
  isMirrored: boolean | null;
}

/** Parse an exported studio settings JSON file. Throws on invalid input. */
export const parseSettingsImport = (text: string): ParsedSettingsImport => {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid root object');
  }

  const settings: Partial<StudioSettings> =
    parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)
      ? parsed.settings
      : parsed;

  const pinnedColors: string[] | null = Array.isArray(parsed.pinnedColors)
    ? Array.from(
        new Set<string>(
          parsed.pinnedColors
            .filter(
              (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)
            )
            .map((c: string) => c.toLowerCase())
        )
      )
    : null;

  return {
    settings,
    pinnedColors,
    isCumulativeMode: typeof parsed.isCumulativeMode === 'boolean' ? parsed.isCumulativeMode : null,
    isMirrored: typeof parsed.isMirrored === 'boolean' ? parsed.isMirrored : null,
  };
};
