/**
 * Pastel & Chalk Studio -> Block Transfer Light-to-Dark Reduction Layer Exporter
 *
 * Pure TypeScript module (zero DOM requirement) that converts a Neocolor II
 * `PastelChalkResult` into a standard `linocut-project-v1` ZIP bundle ordered
 * strictly lightest -> darkest by CIELAB L*, ready for Block Transfer Studio
 * (multi-pass carving outlines, registration jigs, tiled PDFs, and mirroring).
 */
import { rgbToLab } from './colorMath';
import {
  encode1BitGrayscalePng,
  makePhysChunk,
  makePngChunk,
} from './pngExport';
import {
  PROJECT_BUNDLE_FORMAT,
  buildProjectBundleZip,
  type LinocutProjectManifest,
  type ProjectPassMeta,
} from './projectExport';
import type { PastelChalkParams, PastelChalkResult, PastelStickSwatch } from './pastelChalk';

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function writeU32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

async function zlibDeflate(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('CompressionStream is unavailable in this environment.');
  }
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const cs = new CompressionStream('deflate');
  const stream = new Blob([copy]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function encodePng(
  width: number,
  height: number,
  colorType: 0 | 2,
  scanlines: Uint8Array,
  dpi = 150
): Promise<Uint8Array> {
  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = colorType; // 0 = grayscale, 2 = truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = await zlibDeflate(scanlines);
  const chunks = [
    PNG_SIGNATURE,
    makePngChunk('IHDR', ihdr),
    makePhysChunk(dpi),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', new Uint8Array(0)),
  ];
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const ch of chunks) {
    out.set(ch, cursor);
    cursor += ch.length;
  }
  return out;
}

async function encode8BitGrayscalePng(
  gray: Uint8Array,
  width: number,
  height: number,
  dpi = 150
): Promise<Uint8Array> {
  const scanlines = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstRow = y * (width + 1);
    scanlines[dstRow] = 0;
    scanlines.set(gray.subarray(y * width, (y + 1) * width), dstRow + 1);
  }
  return encodePng(width, height, 0, scanlines, dpi);
}

async function encodeRgbPngFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  dpi = 150
): Promise<Uint8Array> {
  const rowBytes = width * 3;
  const scanlines = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowBytes + 1);
    scanlines[dstRow] = 0;
    const srcRow = y * width * 4;
    for (let x = 0; x < width; x++) {
      const si = srcRow + x * 4;
      const di = dstRow + 1 + x * 3;
      scanlines[di] = rgba[si];
      scanlines[di + 1] = rgba[si + 1];
      scanlines[di + 2] = rgba[si + 2];
    }
  }
  return encodePng(width, height, 2, scanlines, dpi);
}

export interface PastelReductionLayerPlan {
  /** Sticks ordered strictly lightest -> darkest (Pass 1 .. Pass K) with non-zero primary pixels. */
  orderedSticks: Array<{
    pass: number;
    stick: PastelStickSwatch;
    lightness: number;
    pixelCount: number;
    coveragePercent: number;
  }>;
  /** Light-to-dark label map: 0 = lightest stick .. K-1 = darkest stick, 255 = bare paper. */
  labels: Uint8Array;
}

/**
 * Derive the light-to-dark reduction pass order and pixel label map from a `PastelChalkResult`.
 * Only sticks that own at least one primary pixel in `stickMap` produce a reduction pass so
 * every block-transfer pass contains real carveable geometry.
 */
export function buildPastelReductionPlan(
  result: Pick<PastelChalkResult, 'width' | 'height' | 'sticks' | 'stickMap' | 'depositMap'>,
  options: { excludeBarePaper?: boolean; barePaperThreshold?: number } = {}
): PastelReductionLayerPlan {
  const { width, height, sticks, stickMap, depositMap } = result;
  const n = width * height;
  const excludeBare = options.excludeBarePaper ?? false;
  const bareThresh = options.barePaperThreshold ?? 0.08;

  const primaryCounts = new Uint32Array(sticks.length);
  for (let p = 0; p < n; p++) {
    if (excludeBare && depositMap[p] < bareThresh) continue;
    const sIdx = stickMap[p];
    if (sIdx < sticks.length) primaryCounts[sIdx]++;
  }

  // Collect sticks with non-zero pixels and sort strictly lightest -> darkest by CIELAB L*
  const active = sticks
    .map((stick, origIdx) => ({
      origIdx,
      stick,
      lightness: rgbToLab(stick.r, stick.g, stick.b)[0],
      pixelCount: primaryCounts[origIdx],
    }))
    .filter((item) => item.pixelCount > 0)
    .sort((a, b) => b.lightness - a.lightness || a.stick.code.localeCompare(b.stick.code));

  const origToPass = new Int16Array(sticks.length).fill(-1);
  active.forEach((item, passIdx) => {
    origToPass[item.origIdx] = passIdx;
  });

  const labels = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (excludeBare && depositMap[p] < bareThresh) {
      labels[p] = 255;
      continue;
    }
    const mapped = origToPass[stickMap[p]];
    labels[p] = mapped >= 0 ? mapped : 255;
  }

  const orderedSticks = active.map((item, idx) => ({
    pass: idx + 1,
    stick: item.stick,
    lightness: Math.round(item.lightness * 10) / 10,
    pixelCount: item.pixelCount,
    coveragePercent: n > 0 ? Math.round((item.pixelCount / n) * 1000) / 10 : 0,
  }));

  return { orderedSticks, labels };
}

export interface BuildPastelReductionBundleInput {
  name: string;
  result: PastelChalkResult;
  params: PastelChalkParams;
  /** Optional rendered composite RGBA (defaults to result.compositeRgba). */
  compositeRgba?: Uint8ClampedArray;
  /** Mirror layers horizontally for toner/carbon transfer onto a block or sheet. */
  mirrorForTransfer: boolean;
  /** Optional: leave bare paper pixels (low deposit) as unprinted pass 255. */
  excludeBarePaper?: boolean;
}

/**
 * Package every active Neocolor II stick as a light-to-dark reduction pass inside a
 * `linocut-project-v1` STORE ZIP archive compatible with Block Transfer Studio.
 */
export async function buildPastelReductionBundle(
  input: BuildPastelReductionBundleInput
): Promise<{ zipBytes: Uint8Array; manifest: LinocutProjectManifest; passCount: number }> {
  const { name, result, params, mirrorForTransfer, excludeBarePaper } = input;
  const { width, height } = result;
  const plan = buildPastelReductionPlan(result, { excludeBarePaper });

  if (plan.orderedSticks.length === 0) {
    throw new Error('No active pastel stick layers to export.');
  }

  const composite = input.compositeRgba ?? result.compositeRgba;
  const referencePng = await encodeRgbPngFromRgba(composite, width, height, 150);
  const labelsPng = await encode8BitGrayscalePng(plan.labels, width, height, 150);

  const maskPngs: Array<{ fileName: string; bytes: Uint8Array }> = [];
  const passes: ProjectPassMeta[] = [];

  for (let pIdx = 0; pIdx < plan.orderedSticks.length; pIdx++) {
    const entry = plan.orderedSticks[pIdx];
    const maskGray = new Uint8Array(width * height);
    for (let p = 0; p < plan.labels.length; p++) {
      // Standard light-to-dark reduction progression: keep all pixels belonging to pass >= pIdx
      maskGray[p] = plan.labels[p] !== 255 && plan.labels[p] >= pIdx ? 255 : 0;
    }
    const fileName = `masks/pass-${String(entry.pass).padStart(2, '0')}-${entry.stick.code}.png`;
    const bytes = await encode1BitGrayscalePng(maskGray, width, height, 150);
    maskPngs.push({ fileName, bytes });

    passes.push({
      pass: entry.pass,
      id: `${entry.stick.code} ${entry.stick.name}`,
      targetHex: entry.stick.hex.toLowerCase(),
      inkHex: entry.stick.hex.toLowerCase(),
      stackHex: entry.stick.hex.toLowerCase(),
      lightness: entry.lightness,
      coveragePercent: entry.coveragePercent,
      maskFile: fileName,
    });
  }

  const manifest: LinocutProjectManifest = {
    format: PROJECT_BUNDLE_FORMAT,
    name: `${name} (Neocolor II Layers)`,
    exportedAt: new Date().toISOString(),
    width,
    height,
    paperHex: params.paperHex.toLowerCase(),
    overprintMode: 'opaque',
    inkOpacity: 0.9,
    isMirrored: mirrorForTransfer,
    passes,
  };

  const zipBytes = buildProjectBundleZip({
    manifest,
    referencePng,
    labelsPng,
    maskPngs,
    finalSimulatedPng: referencePng,
  });

  return { zipBytes, manifest, passCount: passes.length };
}
