/**
 * @file src/lib/googlePhotosClient.ts
 * @description Client SDK for owner-only Google Photos Picker API import and Library API export
 * via Firebase Cloud Functions v2.
 *
 * Dynamically imports Firebase submodules on demand so public visitors never download them.
 */

import { getFunctionEndpointUrl } from './firebaseClient';
import { formatByteSize, GOOGLE_PHOTOS_MAX_UPLOAD_BYTES } from './imageExport';

export const GOOGLE_PHOTOS_DEFAULT_ALBUM = 'BrookJacob Studios';
const TOKEN_STORAGE_KEY = 'brookjacob:gphotos-token-v1';
const DEFAULT_TOKEN_TTL_MS = 50 * 60 * 1000; // 50 minutes (Google tokens expire at ~60 min)
export const MAX_CLIENT_UPLOAD_BYTES = GOOGLE_PHOTOS_MAX_UPLOAD_BYTES;

export interface PickerPollingConfig {
  pollInterval?: string;
  timeoutIn?: string;
}

export interface PickerSession {
  id: string;
  pickerUri: string;
  pollingConfig?: PickerPollingConfig;
  expireTime?: string;
  mediaItemsSet?: boolean;
}

export interface PickedMediaFile {
  baseUrl: string;
  mimeType?: string;
  filename?: string;
  mediaFileMetadata?: {
    width?: number;
    height?: number;
  };
}

export interface PickedMediaItem {
  id: string;
  createTime?: string;
  type?: 'PHOTO' | 'VIDEO' | 'TYPE_UNSPECIFIED';
  mediaFile: PickedMediaFile;
}

export interface GooglePhotosExportOptions {
  fileName: string;
  description?: string;
  albumTitle?: string;
}

export interface GooglePhotosExportResult {
  mediaItemId: string;
  productUrl?: string;
  fileName: string;
  albumTitle: string;
  albumId?: string;
}

interface CachedTokenRecord {
  token: string;
  expiresAt: number;
}

let memoryToken: CachedTokenRecord | null = null;

/**
 * Parses Google Protobuf JSON duration strings (e.g. "5s", "2.5s") into clamped milliseconds.
 */
export function parseDurationToMs(
  duration: string | undefined,
  fallbackMs: number,
  minMs = 2000,
  maxMs = 15000
): number {
  if (typeof duration !== 'string') return fallbackMs;
  const match = duration.trim().match(/^(\d+(?:\.\d+)?)s$/i);
  if (!match) return fallbackMs;
  const ms = Math.round(Number(match[1]) * 1000);
  if (!Number.isFinite(ms)) return fallbackMs;
  return Math.max(minMs, Math.min(maxMs, ms));
}

/**
 * Builds the sizing suffix passed to googlePhotosFetchMedia (`=d` for full original,
 * or `=w{N}-h{N}` for bounded resolution).
 */
export function buildPickerDownloadSuffix(maxDim?: number): string {
  if (!maxDim || !Number.isFinite(maxDim) || maxDim <= 0) {
    return '=d';
  }
  const clamped = Math.max(256, Math.min(16384, Math.round(maxDim)));
  return `=w${clamped}-h${clamped}`;
}

/**
 * Produces a clean image filename for both imported and exported files.
 */
export function sanitizePhotosFileName(
  rawName: string | undefined,
  fallback = 'google-photo.png'
): string {
  if (typeof rawName !== 'string') return fallback;
  const cleaned = rawName
    .replace(/[\r\n\0<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (!cleaned) return fallback;
  return /\.(png|jpe?g|webp|gif|bmp)$/i.test(cleaned) ? cleaned : `${cleaned}.png`;
}

/**
 * Reads an unexpired short-lived Google OAuth access token from memory or sessionStorage.
 * Stored in sessionStorage (never localStorage) so tab-level StudioSwitcher navigation stays connected.
 */
export function getCachedGooglePhotosToken(nowMs = Date.now()): string | null {
  if (memoryToken && memoryToken.expiresAt > nowMs) {
    return memoryToken.token;
  }
  if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CachedTokenRecord>;
        if (
          typeof parsed.token === 'string' &&
          parsed.token.length >= 20 &&
          typeof parsed.expiresAt === 'number' &&
          parsed.expiresAt > nowMs
        ) {
          memoryToken = { token: parsed.token, expiresAt: parsed.expiresAt };
          return parsed.token;
        }
        window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage read errors
    }
  }
  memoryToken = null;
  return null;
}

/**
 * Caches a fresh short-lived Google OAuth access token for the current browser tab session.
 */
export function setCachedGooglePhotosToken(
  token: string,
  ttlMs = DEFAULT_TOKEN_TTL_MS,
  nowMs = Date.now()
): void {
  const record: CachedTokenRecord = {
    token,
    expiresAt: nowMs + Math.max(60_000, ttlMs),
  };
  memoryToken = record;
  if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
    try {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(record));
    } catch {
      // Ignore storage write errors (e.g. private browsing quota)
    }
  }
}

/**
 * Clears the cached Google OAuth access token from memory and sessionStorage.
 */
export function clearCachedGooglePhotosToken(): void {
  memoryToken = null;
  if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
    try {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

async function callPickerFunction<T>(payload: Record<string, unknown>): Promise<T> {
  const [{ httpsCallable }, { getFirebaseFunctions }] = await Promise.all([
    import('firebase/functions'),
    import('./firebaseClient'),
  ]);
  const functions = await getFirebaseFunctions();
  const callable = httpsCallable<Record<string, unknown>, T>(functions, 'googlePhotosPicker');
  const result = await callable(payload);
  return result.data;
}

async function getOwnerAuthHeaders(googleAccessToken: string): Promise<Record<string, string>> {
  const { getFirebaseAppCheckToken, getFirebaseAuth } = await import('./firebaseClient');
  const auth = await getFirebaseAuth();
  const user = auth.currentUser;
  if (!user || user.isAnonymous) {
    throw new Error('Please sign in with your owner Google account first.');
  }
  const [idToken, appCheckToken] = await Promise.all([
    user.getIdToken(),
    getFirebaseAppCheckToken(),
  ]);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    'X-Photos-Access-Token': googleAccessToken,
  };
  if (appCheckToken) {
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }
  return headers;
}

/**
 * Verifies with the backend that the signed-in Firebase user matches GOOGLE_PHOTOS_OWNER_EMAIL.
 */
export async function verifyOwnerWithServer(): Promise<{ verified: boolean; email: string }> {
  return callPickerFunction<{ verified: boolean; email: string }>({
    action: 'verifyOwner',
  });
}

/**
 * Creates a Google Photos Picker API session via the owner-protected Cloud Function.
 */
export async function createPickerSession(
  googleAccessToken: string,
  maxItemCount = 1
): Promise<PickerSession> {
  return callPickerFunction<PickerSession>({
    action: 'createSession',
    googleAccessToken,
    maxItemCount,
  });
}

/**
 * Polls an active Picker session until `mediaItemsSet` becomes true.
 */
export async function getPickerSession(
  googleAccessToken: string,
  sessionId: string
): Promise<PickerSession> {
  return callPickerFunction<PickerSession>({
    action: 'getSession',
    googleAccessToken,
    sessionId,
  });
}

/**
 * Lists the picked photo items for a completed Picker session.
 */
export async function listPickedMediaItems(
  googleAccessToken: string,
  sessionId: string
): Promise<PickedMediaItem[]> {
  const data = await callPickerFunction<{ mediaItems?: PickedMediaItem[] }>({
    action: 'listItems',
    googleAccessToken,
    sessionId,
    pageSize: 25,
  });
  return Array.isArray(data?.mediaItems) ? data.mediaItems : [];
}

/**
 * Deletes a finished or cancelled Picker session on Google's servers (best-effort).
 */
export async function deletePickerSession(
  googleAccessToken: string,
  sessionId: string
): Promise<void> {
  try {
    await callPickerFunction({
      action: 'deleteSession',
      googleAccessToken,
      sessionId,
    });
  } catch {
    // Cleanup errors are non-fatal
  }
}

async function fetchMediaBytesWithSuffix(
  googleAccessToken: string,
  baseUrl: string,
  sizeSuffix: string
): Promise<Response> {
  const headers = await getOwnerAuthHeaders(googleAccessToken);
  return fetch(getFunctionEndpointUrl('googlePhotosFetchMedia'), {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ baseUrl, sizeSuffix, googleAccessToken }),
  });
}

/**
 * Downloads a picked Google Photos media item via the owner-only binary proxy and returns a `File`.
 * If a full-resolution (`=d`) scan exceeds the 25 MB proxy cap, automatically retries at 4096px.
 */
export async function fetchPickedMediaAsFile(
  googleAccessToken: string,
  item: PickedMediaItem,
  maxDim?: number
): Promise<File> {
  const baseUrl = item.mediaFile?.baseUrl;
  if (!baseUrl) {
    throw new Error('Selected Google Photos item did not include a media URL.');
  }

  const initialSuffix = buildPickerDownloadSuffix(maxDim);
  let response = await fetchMediaBytesWithSuffix(googleAccessToken, baseUrl, initialSuffix);

  if (response.status === 413 && initialSuffix === '=d') {
    response = await fetchMediaBytesWithSuffix(googleAccessToken, baseUrl, '=w4096-h4096');
  }

  if (response.status === 401 || response.status === 403) {
    clearCachedGooglePhotosToken();
  }

  if (!response.ok) {
    let msg = `Could not download photo from Google Photos (HTTP ${response.status}).`;
    try {
      const json = (await response.json()) as { error?: string };
      if (json?.error) msg = json.error;
    } catch {
      // Ignore JSON parse errors
    }
    throw new Error(msg);
  }

  const blob = await response.blob();
  const mimeType = blob.type || item.mediaFile?.mimeType || 'image/jpeg';
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
  const fileName = sanitizePhotosFileName(
    item.mediaFile?.filename,
    `google-photo-${item.id.slice(0, 8)}.${ext}`
  );

  return new File([blob], fileName, {
    type: mimeType,
    lastModified: Date.now(),
  });
}

/**
 * Exports a rendered studio PNG/JPEG Blob to Google Photos into the owner's app-managed album.
 */
export async function exportBlobToGooglePhotos(
  googleAccessToken: string,
  blob: Blob,
  options: GooglePhotosExportOptions
): Promise<GooglePhotosExportResult> {
  if (blob.size === 0) {
    throw new Error('Cannot export an empty image to Google Photos.');
  }
  if (blob.size > MAX_CLIENT_UPLOAD_BYTES) {
    throw new Error(
      `Image is ${formatByteSize(blob.size)}, exceeding the ${formatByteSize(MAX_CLIENT_UPLOAD_BYTES)} Google Photos upload limit. Switch to WebP or JPEG, or lower quality.`
    );
  }

  const headers = await getOwnerAuthHeaders(googleAccessToken);
  const cleanFileName = sanitizePhotosFileName(options.fileName, 'studio-export.png');
  const cleanAlbumTitle = (options.albumTitle || GOOGLE_PHOTOS_DEFAULT_ALBUM).trim();
  const cleanDescription = (options.description || '').trim();
  const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/png';

  const response = await fetch(getFunctionEndpointUrl('googlePhotosExportMedia'), {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': mimeType,
      'X-File-Name': encodeURIComponent(cleanFileName),
      'X-Description': encodeURIComponent(cleanDescription),
      'X-Album-Title': encodeURIComponent(cleanAlbumTitle),
    },
    body: blob,
  });

  if (response.status === 401 || response.status === 403) {
    clearCachedGooglePhotosToken();
  }

  if (!response.ok) {
    let msg = `Could not save image to Google Photos (HTTP ${response.status}).`;
    try {
      const json = (await response.json()) as { error?: string };
      if (json?.error) msg = json.error;
    } catch {
      // Ignore JSON parse errors
    }
    throw new Error(msg);
  }

  return (await response.json()) as GooglePhotosExportResult;
}
