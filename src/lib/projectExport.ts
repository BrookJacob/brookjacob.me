/**
 * Reduction Linocut Project Bundle (`linocut-project-v1`) Codec
 *
 * Zero-dependency ZIP reader & manifest builder extending `zipExport.ts` and
 * `pngExport.ts` so Quantization Studio can export complete project bundles:
 *   - project.json  (metadata, paper, overprint mode/opacity, pass order & colors)
 *   - reference.png (source artwork at working resolution)
 *   - labels.png    (lossless grayscale label map: pixel value = pass index 0..K-1)
 *   - masks/pass-01.png ... pass-NN.png (1-bit PNG: white = printed on this pass, black = carved)
 *   - final-simulated.png (optional preview)
 */
import type { OverprintMode } from './overprint';
import { crc32 } from './pngExport';
import { buildZipArchive, type ZipEntry } from './zipExport';

export const PROJECT_BUNDLE_FORMAT = 'linocut-project-v1';

export interface ProjectPassMeta {
  /** 1-based pass order */
  pass: number;
  id: string;
  targetHex: string;
  inkHex?: string;
  stackHex: string;
  lightness: number;
  coveragePercent: number;
  maskFile: string;
}

export interface LinocutProjectManifest {
  format: typeof PROJECT_BUNDLE_FORMAT;
  name: string;
  exportedAt: string;
  width: number;
  height: number;
  paperHex: string;
  overprintMode: OverprintMode;
  inkOpacity: number;
  isMirrored: boolean;
  passes: ProjectPassMeta[];
}

export interface BuildProjectBundleInput {
  manifest: LinocutProjectManifest;
  referencePng: Uint8Array;
  labelsPng: Uint8Array;
  maskPngs: Array<{ fileName: string; bytes: Uint8Array }>;
  finalSimulatedPng?: Uint8Array;
}

/** Build a CRC32-verified STORE ZIP bundle for `linocut-project-v1`. */
export function buildProjectBundleZip(input: BuildProjectBundleInput): Uint8Array {
  const entries: ZipEntry[] = [
    {
      name: 'project.json',
      data: new TextEncoder().encode(JSON.stringify(input.manifest, null, 2)),
    },
    { name: 'reference.png', data: input.referencePng },
    { name: 'labels.png', data: input.labelsPng },
    ...input.maskPngs.map((m) => ({ name: m.fileName, data: m.bytes })),
  ];
  if (input.finalSimulatedPng) {
    entries.push({ name: 'final-simulated.png', data: input.finalSimulatedPng });
  }
  return buildZipArchive(entries);
}

/**
 * Parse a STORE-method PKZip archive (matching `buildZipArchive`) into a map of filename -> bytes.
 * Verifies CRC32 checksums on every entry.
 */
export function readStoreZipArchive(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, Uint8Array>();

  let offset = 0;
  while (offset + 30 <= bytes.byteLength) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break; // reached central directory

    const method = view.getUint16(offset + 8, true);
    const expectedCrc = view.getUint32(offset + 14, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);

    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;

    if (dataEnd > bytes.byteLength) {
      throw new Error('Project ZIP archive is truncated or corrupted.');
    }

    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    if (method !== 0) {
      throw new Error(
        `ZIP entry "${name}" uses compression method ${method}. Only STORE (uncompressed) Quantization Studio project ZIPs are supported — try manual file upload instead.`
      );
    }

    const data = bytes.slice(dataStart, dataEnd);
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC checksum mismatch for "${name}" inside project ZIP.`);
    }

    entries.set(name, data);
    offset = dataEnd;
  }

  return entries;
}

/** Validate a parsed `project.json` manifest cleanly. */
export function parseProjectManifest(jsonText: string): LinocutProjectManifest {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || parsed.format !== PROJECT_BUNDLE_FORMAT) {
    throw new Error(`Invalid project manifest. Expected format "${PROJECT_BUNDLE_FORMAT}".`);
  }
  const width = Number(parsed.width);
  const height = Number(parsed.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Project manifest has invalid image dimensions.');
  }
  if (!Array.isArray(parsed.passes) || parsed.passes.length === 0) {
    throw new Error('Project manifest contains no passes.');
  }
  return parsed as unknown as LinocutProjectManifest;
}
