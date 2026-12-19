/**
 * Generic Settings Recipe JSON Export / Import helpers for boilerplate studios.
 */
import { downloadBlob } from './downloadUtils';

export interface StudioSettingsEnvelope<T> {
  studioId: string;
  version: number;
  exportedAt: string;
  settings: T;
}

export function exportSettingsJson<T>(
  studioId: string,
  version: number,
  settings: T,
  fileName: string
): void {
  const envelope: StudioSettingsEnvelope<T> = {
    studioId,
    version,
    exportedAt: new Date().toISOString(),
    settings,
  };
  const json = JSON.stringify(envelope, null, 2);
  downloadBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), fileName);
}

export function parseSettingsJson<T>(
  text: string,
  expectedStudioId: string,
  validate: (raw: unknown) => T | null
): T {
  const parsed = JSON.parse(text) as Partial<StudioSettingsEnvelope<unknown>> | unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid settings JSON file.');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.studioId && obj.studioId !== expectedStudioId) {
    throw new Error(`This recipe belongs to "${String(obj.studioId)}", not "${expectedStudioId}".`);
  }
  const payload = 'settings' in obj ? obj.settings : obj;
  const validated = validate(payload);
  if (!validated) {
    throw new Error('Settings JSON does not match expected fields.');
  }
  return validated;
}

export function exportPlainText(text: string, fileName: string): void {
  downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), fileName);
}
