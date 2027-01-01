/**
 * Pastel & Chalk Studio -> Block Transfer Light-to-Dark Reduction Layer Exporter
 *
 * Pure TypeScript module (zero DOM requirement) that converts a Neocolor II
 * `PastelChalkResult` (or slim `PastelReductionBundleSource`) into a standard
 * `linocut-project-v1` ZIP bundle ordered strictly lightest -> darkest by
 * CIELAB L*, ready for Block Transfer Studio (multi-pass carving outlines,
 * registration jigs, tiled PDFs, and mirroring).
 */
import { rgbToLab } from './colorMath';
import { makePhysChunk, makePngChunk } from './pngExport';
import {
  PROJECT_BUNDLE_FORMAT,
  buildProjectBundleZip,
  type LinocutProjectManifest,
  type ProjectPassMeta,
} from './projectExport';
import type {
  PastelChalkParams,
  PastelChalkResult,
  PastelStickSwatch,
} from './pastelTypesAndComposite';

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const MASK_ENCODE_BATCH_SIZE = 6;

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
  let blobPart: Uint8Array<ArrayBuffer>;
  if (
    raw.buffer instanceof ArrayBuffer &&
    raw.byteOffset === 0 &&
    raw.byteLength === raw.buffer.byteLength
  ) {
    blobPart = raw as Uint8Array<ArrayBuffer>;
  } else if (raw.buffer instanceof ArrayBuffer) {
    blobPart = raw.subarray(0, raw.byteLength) as Uint8Array<ArrayBuffer>;
  } else {
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    blobPart = copy;
  }
  const cs = new CompressionStream('deflate');
  const stream = new Blob([blobPart]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function encodePng(
  width: number,
  height: number,
  bitDepth: 1 | 8,
  colorType: 0 | 2,
  scanlines: Uint8Array,
  dpi = 150
): Promise<Uint8Array> {
  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = bitDepth;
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
  return encodePng(width, height, 8, 0, scanlines, dpi);
}

/**
 * Encode an 8-bit RGB PNG using PNG Sub filter (`1`) for faster deflate and smaller output
 * on smooth pastel tonal gradients.
 */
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
    scanlines[dstRow] = 1; // PNG Sub filter
    const srcRow = y * width * 4;
    let prevR = 0;
    let prevG = 0;
    let prevB = 0;
    for (let x = 0; x < width; x++) {
      const si = srcRow + x * 4;
      const di = dstRow + 1 + x * 3;
      const r = rgba[si];
      const g = rgba[si + 1];
      const b = rgba[si + 2];
      scanlines[di] = (r - prevR) & 0xff;
      scanlines[di + 1] = (g - prevG) & 0xff;
      scanlines[di + 2] = (b - prevB) & 0xff;
      prevR = r;
      prevG = g;
      prevB = b;
    }
  }
  return encodePng(width, height, 8, 2, scanlines, dpi);
}

/**
 * Pack a 1-bit reduction pass mask PNG directly from `labels` (`label !== 255 && label >= passIdx`)
 * without allocating an intermediate full-size 8-bit `maskGray` buffer (8× less memory).
 */
async function encode1BitReductionMaskPng(
  labels: Uint8Array,
  width: number,
  height: number,
  passIdx: number,
  dpi = 150
): Promise<Uint8Array> {
  const rowBytes = Math.ceil(width / 8);
  const scanlines = new Uint8Array((rowBytes + 1) * height);

  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowBytes + 1);
    scanlines[dstRow] = 0; // filter type: None
    const srcRow = y * width;
    for (let x = 0; x < width; x++) {
      const lbl = labels[srcRow + x];
      if (lbl !== 255 && lbl >= passIdx) {
        scanlines[dstRow + 1 + (x >> 3)] |= 1 << (7 - (x & 7));
      }
    }
  }

  return encodePng(width, height, 1, 0, scanlines, dpi);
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
 * Derive the light-to-dark reduction pass order and pixel label map from a `PastelChalkResult`
 * or slim source payload. Only sticks that own at least one primary pixel in `stickMap` produce
 * a reduction pass so every block-transfer pass contains real carveable geometry.
 */
export function buildPastelReductionPlan(
  result: Pick<PastelChalkResult, 'width' | 'height' | 'sticks' | 'stickMap'> & {
    depositMap?: Float32Array;
  },
  options: { excludeBarePaper?: boolean; barePaperThreshold?: number } = {}
): PastelReductionLayerPlan {
  const { width, height, sticks, stickMap, depositMap } = result;
  const n = width * height;
  const excludeBare = Boolean(options.excludeBarePaper && depositMap);
  const bareThresh = options.barePaperThreshold ?? 0.08;

  const primaryCounts = new Uint32Array(sticks.length);
  for (let p = 0; p < n; p++) {
    if (excludeBare && depositMap![p] < bareThresh) continue;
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
    if (excludeBare && depositMap![p] < bareThresh) {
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

/** Slim transfer payload avoiding cloning unused 4K pigment/height/flow buffers to the worker. */
export interface PastelReductionBundleSource {
  width: number;
  height: number;
  sticks: PastelStickSwatch[];
  stickMap: Uint8Array;
  /** Optional: only required when `excludeBarePaper` is true. */
  depositMap?: Float32Array;
  compositeRgba: Uint8ClampedArray;
  paperHex: string;
}

export type BuildPastelReductionBundleInput =
  | {
      name: string;
      source: PastelReductionBundleSource;
      /** Mirror layers horizontally for toner/carbon transfer onto a block or sheet. */
      mirrorForTransfer: boolean;
      /** Optional: leave bare paper pixels (low deposit) as unprinted pass 255. */
      excludeBarePaper?: boolean;
    }
  | {
      name: string;
      result: PastelChalkResult;
      params: PastelChalkParams;
      /** Optional rendered composite RGBA (defaults to result.compositeRgba). */
      compositeRgba?: Uint8ClampedArray;
      /** Mirror layers horizontally for toner/carbon transfer onto a block or sheet. */
      mirrorForTransfer: boolean;
      /** Optional: leave bare paper pixels (low deposit) as unprinted pass 255. */
      excludeBarePaper?: boolean;
    };

/**
 * Package every active Neocolor II stick as a light-to-dark reduction pass inside a
 * `linocut-project-v1` STORE ZIP archive compatible with Block Transfer Studio.
 */
export async function buildPastelReductionBundle(
  input: BuildPastelReductionBundleInput
): Promise<{ zipBytes: Uint8Array; manifest: LinocutProjectManifest; passCount: number }> {
  const { name, mirrorForTransfer, excludeBarePaper } = input;
  const source: PastelReductionBundleSource =
    'source' in input
      ? input.source
      : {
          width: input.result.width,
          height: input.result.height,
          sticks: input.result.sticks,
          stickMap: input.result.stickMap,
          depositMap: excludeBarePaper ? input.result.depositMap : undefined,
          compositeRgba: input.compositeRgba ?? input.result.compositeRgba,
          paperHex: input.params.paperHex,
        };

  const { width, height } = source;
  const plan = buildPastelReductionPlan(source, { excludeBarePaper });

  if (plan.orderedSticks.length === 0) {
    throw new Error('No active pastel stick layers to export.');
  }

  // Encode reference RGB PNG and 8-bit labels PNG concurrently
  const [referencePng, labelsPng] = await Promise.all([
    encodeRgbPngFromRgba(source.compositeRgba, width, height, 150),
    encode8BitGrayscalePng(plan.labels, width, height, 150),
  ]);

  const passes: ProjectPassMeta[] = plan.orderedSticks.map((entry) => {
    const fileName = `masks/pass-${String(entry.pass).padStart(2, '0')}-${entry.stick.code}.png`;
    return {
      pass: entry.pass,
      id: `${entry.stick.code} ${entry.stick.name}`,
      targetHex: entry.stick.hex.toLowerCase(),
      inkHex: entry.stick.hex.toLowerCase(),
      stackHex: entry.stick.hex.toLowerCase(),
      lightness: entry.lightness,
      coveragePercent: entry.coveragePercent,
      maskFile: fileName,
    };
  });

  // Compress 1-bit pass masks concurrently in bounded batches to saturate deflate without spiking RAM
  const maskPngs: Array<{ fileName: string; bytes: Uint8Array }> = new Array(
    plan.orderedSticks.length
  );
  for (let start = 0; start < plan.orderedSticks.length; start += MASK_ENCODE_BATCH_SIZE) {
    const end = Math.min(plan.orderedSticks.length, start + MASK_ENCODE_BATCH_SIZE);
    const batch: Promise<void>[] = [];
    for (let pIdx = start; pIdx < end; pIdx++) {
      const fileName = passes[pIdx].maskFile;
      batch.push(
        encode1BitReductionMaskPng(plan.labels, width, height, pIdx, 150).then((bytes) => {
          maskPngs[pIdx] = { fileName, bytes };
        })
      );
    }
    await Promise.all(batch);
  }

  const manifest: LinocutProjectManifest = {
    format: PROJECT_BUNDLE_FORMAT,
    name: `${name} (Neocolor II Layers)`,
    exportedAt: new Date().toISOString(),
    width,
    height,
    paperHex: source.paperHex.toLowerCase(),
    overprintMode: 'opaque',
    inkOpacity: 0.9,
    isMirrored: mirrorForTransfer,
    passes,
  };

  // Omit duplicate `finalSimulatedPng: referencePng`: decodeProjectZipBundle already falls back to `reference.png`
  const zipBytes = buildProjectBundleZip({
    manifest,
    referencePng,
    labelsPng,
    maskPngs,
  });

  return { zipBytes, manifest, passCount: passes.length };
}
