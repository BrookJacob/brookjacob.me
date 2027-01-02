/**
 * Watercolor Studio Export & Printable Reference Card Helpers
 *
 *   1. Light-Pencil Contour & Masking Fluid Transfer Guide (`buildWatercolorTransferGuideRgba`)
 *      for 1:1 tracing onto 300gsm watercolor paper via StudioTransferTileTab or Block Transfer.
 *   2. Printable N×N Pigment Mixing Chart & Glazing Grid Studio Card (`renderWatercolorChartCardCanvas`)
 *      directly supporting Days 5-8 of `docs/Watercolor Crash Course.md`.
 */
import type { WatercolorPigmentDef } from './watercolorCatalog';
import {
  buildPigmentGlazingGrid,
  buildPigmentMixingChart,
} from './watercolorMixing';
import type { PaintConsistency, WatercolorResult } from './watercolorTypesAndComposite';

/**
 * Generates a crisp light-graphite pencil outline + reserved-white masking guide RGBA
 * image suitable for light-table tracing or 1:1 tiled transfer PDF printing.
 */
export function buildWatercolorTransferGuideRgba(result: WatercolorResult): Uint8ClampedArray {
  const { width, height, compositeRgba, maskingMap } = result;
  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    lum[i] = (0.2126 * compositeRgba[o] + 0.7152 * compositeRgba[o + 1] + 0.0722 * compositeRgba[o + 2]) / 255;
  }

  const out = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const o = p * 4;
      let r = 255;
      let g = 255;
      let b = 255;

      // Subtle dashed/tinted masking fluid boundary & zone
      const m = maskingMap[p];
      if (m > 0.35) {
        const nbM =
          (x > 0 ? maskingMap[p - 1] : m) +
          (x + 1 < width ? maskingMap[p + 1] : m) +
          (y > 0 ? maskingMap[p - width] : m) +
          (y + 1 < height ? maskingMap[p + width] : m);
        if (nbM < 3.4) {
          // Crisp warm amber-gold masking boundary
          r = 186; g = 132; b = 24;
        } else {
          // Soft hatched light-yellow fill inside reserved whites
          const hatch = ((x + y) & 7) === 0;
          r = hatch ? 236 : 254;
          g = hatch ? 216 : 251;
          b = hatch ? 168 : 238;
        }
      }

      // Light-pencil structural contours from Sobel edge gradient
      if (x > 0 && x + 1 < width && y > 0 && y + 1 < height) {
        const gx =
          -lum[p - width - 1] + lum[p - width + 1] -
          2 * lum[p - 1] + 2 * lum[p + 1] -
          lum[p + width - 1] + lum[p + width + 1];
        const gy =
          -lum[p - width - 1] - 2 * lum[p - width] - lum[p - width + 1] +
          lum[p + width - 1] + 2 * lum[p + width] + lum[p + width + 1];
        const mag = Math.sqrt(gx * gx + gy * gy);
        if (mag > 0.22) {
          const pencil = Math.min(1, (mag - 0.22) * 2.4);
          const ink = Math.round(255 - pencil * 190);
          r = Math.min(r, ink);
          g = Math.min(g, ink);
          b = Math.min(b, ink + 8);
        }
      }

      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Render a printable high-DPI studio reference card showing either the N×N Pigment Mixing
 * Chart (wet-on-wet) or directional Glazing Grid (wet-on-dry) onto an HTMLCanvasElement.
 */
export function renderWatercolorChartCardCanvas(
  pigments: ReadonlyArray<WatercolorPigmentDef>,
  mode: 'mixing' | 'glazing',
  paperHex = '#FAF7F0',
  consistency: PaintConsistency = 'milk'
): HTMLCanvasElement {
  const list = pigments.slice(0, 14); // keep printable card crisp & legible
  const count = Math.max(1, list.length);
  const cell = count <= 8 ? 84 : 62;
  const leftMargin = 196;
  const topMargin = 178;
  const pad = 42;
  const width = leftMargin + count * cell + pad;
  const height = topMargin + count * cell + pad + 44;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = paperHex;
  ctx.fillRect(0, 0, width, height);

  // Header
  ctx.fillStyle = '#1f2328';
  ctx.font = 'bold 22px Georgia, serif';
  ctx.fillText(
    mode === 'mixing'
      ? 'Watercolor Mixing Chart (Wet-on-Wet)'
      : 'Watercolor Glazing Grid (Row Glazed Over Column)',
    pad,
    52
  );
  ctx.fillStyle = '#57606a';
  ctx.font = '13px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(
    `${list.length} pigments · Consistency: ${consistency.toUpperCase()} · Paper: ${paperHex.toUpperCase()} · Brook Jacob Watercolor Studio`,
    pad,
    78
  );

  // Column headers
  ctx.save();
  ctx.font = 'bold 11px ui-monospace, SFMono-Regular, monospace';
  ctx.fillStyle = '#1f2328';
  for (let c = 0; c < count; c++) {
    const p = list[c];
    const cx = leftMargin + c * cell + cell * 0.5;
    ctx.save();
    ctx.translate(cx, topMargin - 12);
    ctx.rotate(-Math.PI / 4);
    ctx.fillText(`${p.pigmentCode} ${p.name.slice(0, 14)}`, 0, 0);
    ctx.restore();
  }
  ctx.restore();

  const mixGrid = mode === 'mixing' ? buildPigmentMixingChart(list, paperHex, consistency) : null;
  const glazeGrid = mode === 'glazing' ? buildPigmentGlazingGrid(list, paperHex, consistency) : null;

  for (let r = 0; r < count; r++) {
    const rowP = list[r];
    const y = topMargin + r * cell;

    // Row label
    ctx.fillStyle = '#1f2328';
    ctx.font = 'bold 11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`${rowP.pigmentCode}`, pad, y + cell * 0.44);
    ctx.fillStyle = '#4c5560';
    ctx.font = '11px Georgia, serif';
    ctx.fillText(rowP.name.slice(0, 18), pad, y + cell * 0.68);

    for (let c = 0; c < count; c++) {
      const x = leftMargin + c * cell;
      const swatchHex =
        mode === 'mixing' ? mixGrid![r][c].hex : glazeGrid![r][c].hex;

      ctx.fillStyle = swatchHex;
      ctx.fillRect(x + 3, y + 3, cell - 6, cell - 6);

      ctx.strokeStyle = r === c ? '#1f2328' : 'rgba(31,35,40,0.22)';
      ctx.lineWidth = r === c ? 2 : 1;
      ctx.strokeRect(x + 3, y + 3, cell - 6, cell - 6);

      if (mode === 'glazing') {
        const risk = glazeGrid![r][c].disturbanceRisk;
        if (risk === 'high' && r !== c) {
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          ctx.fillRect(x + cell - 20, y + 6, 14, 14);
          ctx.fillStyle = '#b45309';
          ctx.font = 'bold 11px ui-monospace, monospace';
          ctx.fillText('!', x + cell - 15, y + 17);
        }
      }
    }
  }

  ctx.fillStyle = '#57606a';
  ctx.font = '11px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(
    mode === 'mixing'
      ? 'Diagonal = pure pigment · Off-diagonal = 65% row + 35% column (Kubelka-Munk subtractive mix).'
      : '(!) Marks non-staining / granulating underlayer — dry completely and glaze in one light pass.',
    pad,
    height - 18
  );

  return canvas;
}
