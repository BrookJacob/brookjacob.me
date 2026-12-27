/**
 * Google Photos Picker & Library API Server-Side Helpers
 *
 * All Google Photos REST calls run inside Firebase Cloud Functions v2 to:
 *   1. Enforce owner-only access (App Check + verified Firebase Auth email === GOOGLE_PHOTOS_OWNER_EMAIL).
 *   2. Bypass browser CORS restrictions on photospicker.googleapis.com, photoslibrary.googleapis.com,
 *      and authenticated *.googleusercontent.com media downloads.
 *   3. Enforce strict SSRF allowlisting and payload size caps on binary media transfers.
 */

const PICKER_API_BASE = 'https://photospicker.googleapis.com/v1';
const LIBRARY_API_BASE = 'https://photoslibrary.googleapis.com/v1';
const OWNER_CONFIG_DOC_PATH = 'owner_config/google_photos';

const MAX_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB
const DEFAULT_ALBUM_TITLE = 'BrookJacob Studios';
const ALLOWED_UPLOAD_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const GOOGLE_MEDIA_HOST_RE = /^(?:[a-z0-9-]+\.)*googleusercontent\.com$/;
const SIZE_SUFFIX_RE = /^(?:=d|=w\d{2,5}-h\d{2,5}(?:-no)?)$/;
const SESSION_ID_RE = /^[A-Za-z0-9._-]{4,200}$/;

/**
 * Verifies that a request comes from an attested app and matches the configured owner email.
 *
 * @param {object} params
 * @param {object|null|undefined} params.authToken - Decoded Firebase Auth ID token (or `request.auth.token`).
 * @param {boolean} params.appCheckPresent - Whether App Check verification succeeded.
 * @param {string} params.ownerEmail - Expected owner email from Cloud Secret Manager.
 * @returns {{ ok: true, email: string } | { ok: false, code: string, status: number, message: string }}
 */
function verifyOwnerIdentity({ authToken, appCheckPresent, ownerEmail }) {
  if (!appCheckPresent) {
    return {
      ok: false,
      code: 'failed-precondition',
      status: 401,
      message: 'App Check verification required.',
    };
  }

  const normalizedOwner = typeof ownerEmail === 'string' ? ownerEmail.trim().toLowerCase() : '';
  if (!normalizedOwner) {
    return {
      ok: false,
      code: 'failed-precondition',
      status: 503,
      message: 'Google Photos owner email is not configured on the server.',
    };
  }

  if (!authToken || typeof authToken.email !== 'string' || !authToken.email.trim()) {
    return {
      ok: false,
      code: 'unauthenticated',
      status: 401,
      message: 'Google sign-in is required.',
    };
  }

  if (authToken.email_verified !== true) {
    return {
      ok: false,
      code: 'permission-denied',
      status: 403,
      message: 'A verified Google account email is required.',
    };
  }

  const callerEmail = authToken.email.trim().toLowerCase();
  if (callerEmail !== normalizedOwner) {
    return {
      ok: false,
      code: 'permission-denied',
      status: 403,
      message: 'This Google Photos integration is restricted to the site owner.',
    };
  }

  return { ok: true, email: callerEmail };
}

/**
 * Checks whether an HTTP Origin header matches the allowed origin list.
 *
 * @param {string|undefined} origin
 * @param {Array<string|RegExp>} allowedOrigins
 * @returns {boolean}
 */
function isOriginAllowed(origin, allowedOrigins) {
  if (!origin || typeof origin !== 'string') return false;
  return allowedOrigins.some((rule) =>
    typeof rule === 'string' ? rule === origin : rule instanceof RegExp && rule.test(origin)
  );
}

/**
 * Validates and canonicalizes a Google Photos Picker baseUrl to prevent SSRF.
 *
 * @param {string} rawUrl
 * @param {string} [sizeSuffix='=w4096-h4096']
 * @returns {string}
 */
function validateGoogleMediaUrl(rawUrl, sizeSuffix = '=w4096-h4096') {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('A valid Google Photos baseUrl is required.');
  }
  if (typeof sizeSuffix !== 'string' || !SIZE_SUFFIX_RE.test(sizeSuffix)) {
    throw new Error('Invalid Google Photos image size suffix.');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Malformed media URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS Google media URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Media URL must not contain embedded credentials.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Media URL must use the default HTTPS port.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!GOOGLE_MEDIA_HOST_RE.test(host)) {
    throw new Error('Media URL host is not an allowed Google media domain.');
  }

  if (!parsed.pathname || parsed.pathname === '/' || parsed.pathname.includes('..')) {
    throw new Error('Invalid Google media URL path.');
  }

  // Strip any existing trailing sizing parameter if accidentally included
  const cleanPath = parsed.pathname.replace(/=(?:d|w\d+[^/]*)$/, '');
  return `${parsed.origin}${cleanPath}${sizeSuffix}`;
}

/**
 * Validates a Google Photos Picker session ID before interpolating into a path.
 *
 * @param {string} sessionId
 * @returns {string}
 */
function validatePickerSessionId(sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId.trim())) {
    throw new Error('Invalid Picker sessionId.');
  }
  return sessionId.trim();
}

/**
 * Sanitizes an export filename for Google Photos Library API.
 *
 * @param {string|undefined} rawName
 * @param {string} [fallback='studio-export.png']
 * @returns {string}
 */
function sanitizeHeaderFilename(rawName, fallback = 'studio-export.png') {
  if (typeof rawName !== 'string') return fallback;
  const cleaned = rawName
    .replace(/[\r\n\0<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (!cleaned) return fallback;
  return /\.(png|jpe?g|webp)$/i.test(cleaned) ? cleaned : `${cleaned}.png`;
}

/**
 * Sanitizes a photo description for Google Photos.
 *
 * @param {string|undefined} rawDesc
 * @returns {string}
 */
function sanitizeDescription(rawDesc) {
  if (typeof rawDesc !== 'string') return '';
  return rawDesc
    .replace(/[\0\r]+/g, ' ')
    .trim()
    .slice(0, 1000);
}

/**
 * Sanitizes a Google Photos album title.
 *
 * @param {string|undefined} rawTitle
 * @returns {string}
 */
function sanitizeAlbumTitle(rawTitle) {
  if (typeof rawTitle !== 'string') return DEFAULT_ALBUM_TITLE;
  const cleaned = rawTitle
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, 100);
  return cleaned || DEFAULT_ALBUM_TITLE;
}

/**
 * Reads a non-empty Google OAuth access token.
 *
 * @param {string|undefined} token
 * @returns {string}
 */
function requireGoogleAccessToken(token) {
  if (typeof token !== 'string' || token.trim().length < 20) {
    throw new Error('A valid Google Photos OAuth access token is required.');
  }
  return token.trim();
}

/**
 * Parses Google API error payloads into a concise message.
 *
 * @param {Response} response
 * @param {string} context
 * @returns {Promise<Error>}
 */
async function buildGoogleApiError(response, context) {
  let detail = '';
  try {
    const text = await response.text();
    if (text) {
      try {
        const parsed = JSON.parse(text);
        detail = parsed?.error?.message || text.slice(0, 240);
      } catch {
        detail = text.slice(0, 240);
      }
    }
  } catch {
    // Ignore body read error
  }
  const err = new Error(
    `${context} failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`
  );
  err.httpStatus = response.status;
  return err;
}

/**
 * Creates a Google Photos Picker API session.
 */
async function createPickerSession(googleAccessToken, maxItemCount = 1) {
  const token = requireGoogleAccessToken(googleAccessToken);
  const clampedCount = Math.max(1, Math.min(20, Math.floor(Number(maxItemCount) || 1)));
  const response = await fetch(`${PICKER_API_BASE}/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      pickingConfig: {
        maxItemCount: clampedCount,
      },
    }),
  });

  if (!response.ok) {
    throw await buildGoogleApiError(response, 'Google Photos createPickerSession');
  }
  return response.json();
}

/**
 * Polls an active Google Photos Picker API session.
 */
async function getPickerSession(googleAccessToken, sessionId) {
  const token = requireGoogleAccessToken(googleAccessToken);
  const cleanId = validatePickerSessionId(sessionId);
  const response = await fetch(`${PICKER_API_BASE}/sessions/${encodeURIComponent(cleanId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw await buildGoogleApiError(response, 'Google Photos getPickerSession');
  }
  return response.json();
}

/**
 * Lists media items picked in a completed Picker session.
 */
async function listPickerMediaItems(googleAccessToken, sessionId, pageSize = 25, pageToken = '') {
  const token = requireGoogleAccessToken(googleAccessToken);
  const cleanId = validatePickerSessionId(sessionId);
  const clampedPageSize = Math.max(1, Math.min(100, Math.floor(Number(pageSize) || 25)));
  const url = new URL(`${PICKER_API_BASE}/mediaItems`);
  url.searchParams.set('sessionId', cleanId);
  url.searchParams.set('pageSize', String(clampedPageSize));
  if (typeof pageToken === 'string' && pageToken.trim()) {
    url.searchParams.set('pageToken', pageToken.trim());
  }

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw await buildGoogleApiError(response, 'Google Photos listPickerMediaItems');
  }
  return response.json();
}

/**
 * Deletes a Google Photos Picker session once items have been fetched.
 */
async function deletePickerSession(googleAccessToken, sessionId) {
  const token = requireGoogleAccessToken(googleAccessToken);
  const cleanId = validatePickerSessionId(sessionId);
  const response = await fetch(`${PICKER_API_BASE}/sessions/${encodeURIComponent(cleanId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok && response.status !== 404) {
    throw await buildGoogleApiError(response, 'Google Photos deletePickerSession');
  }
  return { deleted: true };
}

/**
 * Fetches binary image bytes for a picked media item through the validated Google media host.
 */
async function fetchGoogleMediaBytes(googleAccessToken, rawBaseUrl, sizeSuffix = '=w4096-h4096') {
  const token = requireGoogleAccessToken(googleAccessToken);
  const targetUrl = validateGoogleMediaUrl(rawBaseUrl, sizeSuffix);

  const response = await fetch(targetUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw await buildGoogleApiError(response, 'Google Photos media download');
  }

  const contentType = (response.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
  if (!contentType.startsWith('image/')) {
    throw new Error(`Expected image media from Google Photos, received ${contentType}.`);
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_MEDIA_BYTES) {
    const err = new Error(`Selected image exceeds the ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB transfer limit.`);
    err.httpStatus = 413;
    throw err;
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength === 0) {
    throw new Error('Google Photos returned an empty image payload.');
  }
  if (arrayBuffer.byteLength > MAX_MEDIA_BYTES) {
    const err = new Error(`Selected image exceeds the ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB transfer limit.`);
    err.httpStatus = 413;
    throw err;
  }

  return {
    buffer: Buffer.from(arrayBuffer),
    contentType,
  };
}

/**
 * Step 1 of Library API upload: posts raw binary bytes to receive an uploadToken.
 */
async function uploadBytesToGooglePhotos(googleAccessToken, buffer, mimeType) {
  const token = requireGoogleAccessToken(googleAccessToken);
  const cleanMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(cleanMime)) {
    throw new Error(`Unsupported export MIME type: ${cleanMime || 'unknown'}.`);
  }
  if (!Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
    throw new Error('Export image payload is empty.');
  }
  if (buffer.byteLength > MAX_MEDIA_BYTES) {
    const err = new Error(`Export image exceeds the ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB limit.`);
    err.httpStatus = 413;
    throw err;
  }

  const response = await fetch(`${LIBRARY_API_BASE}/uploads`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/octet-stream',
      'X-Goog-Upload-Content-Type': cleanMime,
      'X-Goog-Upload-Protocol': 'raw',
    },
    body: buffer,
  });

  if (!response.ok) {
    throw await buildGoogleApiError(response, 'Google Photos byte upload');
  }

  const uploadToken = (await response.text()).trim();
  if (!uploadToken) {
    throw new Error('Google Photos did not return an upload token.');
  }
  return uploadToken;
}

/**
 * Creates a new app-managed album via photoslibrary.appendonly.
 */
async function createAppAlbum(googleAccessToken, albumTitle) {
  const token = requireGoogleAccessToken(googleAccessToken);
  const title = sanitizeAlbumTitle(albumTitle);
  const response = await fetch(`${LIBRARY_API_BASE}/albums`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ album: { title } }),
  });

  if (!response.ok) {
    throw await buildGoogleApiError(response, 'Google Photos album creation');
  }

  const data = await response.json();
  if (!data?.id) {
    throw new Error('Google Photos album creation returned no album ID.');
  }
  return data.id;
}

/**
 * Looks up a cached app-created album ID in Firestore (Admin SDK only),
 * or creates one and persists it.
 */
async function resolveOrCreateAlbumId(db, googleAccessToken, albumTitle, forceRecreate = false) {
  const title = sanitizeAlbumTitle(albumTitle);
  const docRef = db.doc(OWNER_CONFIG_DOC_PATH);

  if (!forceRecreate) {
    try {
      const snap = await docRef.get();
      const cached = snap.exists ? snap.data()?.albumsByTitle?.[title] : null;
      if (typeof cached === 'string' && cached.trim()) {
        return cached.trim();
      }
    } catch {
      // Fall through to creating an album if cache read fails
    }
  }

  const albumId = await createAppAlbum(googleAccessToken, title);
  try {
    await docRef.set(
      {
        albumsByTitle: {
          [title]: albumId,
        },
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch {
    // Non-fatal: item can still be added to the newly created album
  }

  return albumId;
}

/**
 * Step 2 of Library API upload: commits an uploadToken into the user's library/album.
 */
async function batchCreateMediaItem(googleAccessToken, { uploadToken, fileName, description, albumId }) {
  const token = requireGoogleAccessToken(googleAccessToken);
  const payload = {
    newMediaItems: [
      {
        description: sanitizeDescription(description),
        simpleMediaItem: {
          uploadToken,
          fileName: sanitizeHeaderFilename(fileName),
        },
      },
    ],
  };
  if (albumId) {
    payload.albumId = albumId;
  }

  const response = await fetch(`${LIBRARY_API_BASE}/mediaItems:batchCreate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw await buildGoogleApiError(response, 'Google Photos mediaItems:batchCreate');
  }

  const json = await response.json();
  const result = json?.newMediaItemResults?.[0];
  if (!result) {
    throw new Error('Google Photos returned an empty batchCreate result.');
  }

  // Google returns status.code === 0 or omitted on success
  if (result.status && result.status.code && result.status.code !== 0) {
    const err = new Error(
      `Google Photos rejected media item (${result.status.code}): ${result.status.message || 'Unknown error'}`
    );
    err.httpStatus = 400;
    throw err;
  }

  return {
    mediaItemId: result.mediaItem?.id || '',
    productUrl: result.mediaItem?.productUrl || '',
    fileName: result.mediaItem?.filename || sanitizeHeaderFilename(fileName),
  };
}

/**
 * Full 2-step export pipeline with automatic stale-album recovery.
 */
async function exportMediaToGooglePhotos(
  db,
  googleAccessToken,
  { buffer, mimeType, fileName, description, albumTitle }
) {
  const cleanAlbumTitle = sanitizeAlbumTitle(albumTitle);
  const uploadToken = await uploadBytesToGooglePhotos(googleAccessToken, buffer, mimeType);
  let albumId = await resolveOrCreateAlbumId(db, googleAccessToken, cleanAlbumTitle, false);

  try {
    const created = await batchCreateMediaItem(googleAccessToken, {
      uploadToken,
      fileName,
      description,
      albumId,
    });
    return { ...created, albumId, albumTitle: cleanAlbumTitle };
  } catch (err) {
    // If cached album was deleted in Google Photos, recreate album once and retry commit
    if (err && (err.httpStatus === 400 || err.httpStatus === 404)) {
      albumId = await resolveOrCreateAlbumId(db, googleAccessToken, cleanAlbumTitle, true);
      const created = await batchCreateMediaItem(googleAccessToken, {
        uploadToken,
        fileName,
        description,
        albumId,
      });
      return { ...created, albumId, albumTitle: cleanAlbumTitle };
    }
    throw err;
  }
}

module.exports = {
  MAX_MEDIA_BYTES,
  DEFAULT_ALBUM_TITLE,
  ALLOWED_UPLOAD_MIME_TYPES,
  verifyOwnerIdentity,
  isOriginAllowed,
  validateGoogleMediaUrl,
  validatePickerSessionId,
  sanitizeHeaderFilename,
  sanitizeDescription,
  sanitizeAlbumTitle,
  createPickerSession,
  getPickerSession,
  listPickerMediaItems,
  deletePickerSession,
  fetchGoogleMediaBytes,
  uploadBytesToGooglePhotos,
  exportMediaToGooglePhotos,
};
