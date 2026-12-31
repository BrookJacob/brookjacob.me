/**
 * IndexedDB Draft Persistence for Interactive Studios
 *
 * Stores two local-only object stores per studio inside `brookjacob-studio-drafts`:
 *   1. `photoDrafts`: active source image (`preset` ID or uploaded/imported `Blob` + filename)
 *      so photos survive Chrome Memory Saver tab discards, renderer restarts, and reloads.
 *   2. `outputPreviews`: lightweight WebP/PNG preview of the last rendered output canvas
 *      painted immediately on reload while the Web Worker recomputes full interactive buffers.
 *
 * Everything stays strictly local in the browser — nothing leaves the device.
 */

const DB_NAME = 'brookjacob-studio-drafts';
const DB_VERSION = 2;
const STORE_PHOTOS = 'photoDrafts';
const STORE_PREVIEWS = 'outputPreviews';

export type StudioPhotoDraftRecord =
  | {
      studioKey: string;
      kind: 'preset';
      presetId: string;
      updatedAt: number;
    }
  | {
      studioKey: string;
      kind: 'file';
      blob: Blob;
      fileName: string;
      updatedAt: number;
    };

export interface StudioOutputPreviewRecord {
  studioKey: string;
  blob: Blob;
  /** Logical output canvas width in pixels (used to fit the viewport without layout shift). */
  width: number;
  /** Logical output canvas height in pixels (used to fit the viewport without layout shift). */
  height: number;
  updatedAt: number;
}

export interface StudioPhotoDraftStore {
  load(studioKey: string): Promise<StudioPhotoDraftRecord | null>;
  savePreset(studioKey: string, presetId: string): Promise<void>;
  saveFile(studioKey: string, blob: Blob, fileName: string): Promise<void>;
  clear(studioKey: string): Promise<void>;
}

export interface StudioOutputPreviewStore {
  load(studioKey: string): Promise<StudioOutputPreviewRecord | null>;
  save(studioKey: string, blob: Blob, width: number, height: number): Promise<void>;
  clear(studioKey: string): Promise<void>;
}

export function isValidOutputPreviewRecord(raw: unknown): raw is StudioOutputPreviewRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.studioKey !== 'string' || obj.studioKey.length === 0) return false;
  if (typeof obj.updatedAt !== 'number' || !Number.isFinite(obj.updatedAt)) return false;
  if (typeof obj.width !== 'number' || !Number.isFinite(obj.width) || obj.width <= 0) return false;
  if (typeof obj.height !== 'number' || !Number.isFinite(obj.height) || obj.height <= 0) return false;
  return typeof Blob !== 'undefined' && obj.blob instanceof Blob && obj.blob.size > 0;
}

export function isValidPhotoDraftRecord(raw: unknown): raw is StudioPhotoDraftRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.studioKey !== 'string' || obj.studioKey.length === 0) return false;
  if (typeof obj.updatedAt !== 'number' || !Number.isFinite(obj.updatedAt)) return false;

  if (obj.kind === 'preset') {
    return typeof obj.presetId === 'string' && obj.presetId.length > 0;
  }
  if (obj.kind === 'file') {
    const isBlob = typeof Blob !== 'undefined' && obj.blob instanceof Blob && obj.blob.size > 0;
    return isBlob && typeof obj.fileName === 'string';
  }
  return false;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDraftsDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        db.createObjectStore(STORE_PHOTOS, { keyPath: 'studioKey' });
      }
      if (!db.objectStoreNames.contains(STORE_PREVIEWS)) {
        db.createObjectStore(STORE_PREVIEWS, { keyPath: 'studioKey' });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open studio drafts IndexedDB'));
    };

    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('Studio drafts database upgrade blocked by another tab.'));
    };
  });

  return dbPromise;
}

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof indexedDB !== 'undefined';
}

export async function loadPhotoDraft(studioKey: string): Promise<StudioPhotoDraftRecord | null> {
  if (!studioKey || !hasIndexedDb()) return null;
  try {
    const db = await openDraftsDb();
    const tx = db.transaction(STORE_PHOTOS, 'readonly');
    const record = await requestToPromise(tx.objectStore(STORE_PHOTOS).get(studioKey));
    return isValidPhotoDraftRecord(record) ? record : null;
  } catch {
    return null;
  }
}

export async function savePresetPhotoDraft(studioKey: string, presetId: string): Promise<void> {
  if (!studioKey || !presetId || !hasIndexedDb()) return;
  try {
    const db = await openDraftsDb();
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    const record: StudioPhotoDraftRecord = {
      studioKey,
      kind: 'preset',
      presetId,
      updatedAt: Date.now(),
    };
    tx.objectStore(STORE_PHOTOS).put(record);
    await txDone(tx);
  } catch {
    // Ignore quota, private-browsing, or storage errors
  }
}

export async function saveFilePhotoDraft(
  studioKey: string,
  blob: Blob,
  fileName: string
): Promise<void> {
  if (!studioKey || !blob || blob.size <= 0 || !hasIndexedDb()) return;
  try {
    const db = await openDraftsDb();
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    const record: StudioPhotoDraftRecord = {
      studioKey,
      kind: 'file',
      blob,
      fileName: fileName || 'custom-image',
      updatedAt: Date.now(),
    };
    tx.objectStore(STORE_PHOTOS).put(record);
    await txDone(tx);
  } catch {
    // Ignore quota, private-browsing, or storage errors
  }
}

export async function clearPhotoDraft(studioKey: string): Promise<void> {
  if (!studioKey || !hasIndexedDb()) return;
  try {
    const db = await openDraftsDb();
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    tx.objectStore(STORE_PHOTOS).delete(studioKey);
    await txDone(tx);
  } catch {
    // Ignore storage errors
  }
}

export async function loadOutputPreview(
  studioKey: string
): Promise<StudioOutputPreviewRecord | null> {
  if (!studioKey || !hasIndexedDb()) return null;
  try {
    const db = await openDraftsDb();
    if (!db.objectStoreNames.contains(STORE_PREVIEWS)) return null;
    const tx = db.transaction(STORE_PREVIEWS, 'readonly');
    const record = await requestToPromise(tx.objectStore(STORE_PREVIEWS).get(studioKey));
    return isValidOutputPreviewRecord(record) ? record : null;
  } catch {
    return null;
  }
}

export async function saveOutputPreview(
  studioKey: string,
  blob: Blob,
  width: number,
  height: number
): Promise<void> {
  const safeW = Math.round(width);
  const safeH = Math.round(height);
  if (!studioKey || !blob || blob.size <= 0 || safeW <= 0 || safeH <= 0 || !hasIndexedDb()) {
    return;
  }
  try {
    const db = await openDraftsDb();
    if (!db.objectStoreNames.contains(STORE_PREVIEWS)) return;
    const tx = db.transaction(STORE_PREVIEWS, 'readwrite');
    const record: StudioOutputPreviewRecord = {
      studioKey,
      blob,
      width: safeW,
      height: safeH,
      updatedAt: Date.now(),
    };
    tx.objectStore(STORE_PREVIEWS).put(record);
    await txDone(tx);
  } catch {
    // Ignore quota, private-browsing, or storage errors
  }
}

export async function clearOutputPreview(studioKey: string): Promise<void> {
  if (!studioKey || !hasIndexedDb()) return;
  try {
    const db = await openDraftsDb();
    if (!db.objectStoreNames.contains(STORE_PREVIEWS)) return;
    const tx = db.transaction(STORE_PREVIEWS, 'readwrite');
    tx.objectStore(STORE_PREVIEWS).delete(studioKey);
    await txDone(tx);
  } catch {
    // Ignore storage errors
  }
}

/** In-memory adapter matching the IndexedDB output preview contract, useful for unit tests. */
export function createInMemoryOutputPreviewStore(): StudioOutputPreviewStore {
  const map = new Map<string, StudioOutputPreviewRecord>();
  return {
    async load(studioKey: string): Promise<StudioOutputPreviewRecord | null> {
      const rec = map.get(studioKey);
      return isValidOutputPreviewRecord(rec) ? rec : null;
    },
    async save(studioKey: string, blob: Blob, width: number, height: number): Promise<void> {
      const safeW = Math.round(width);
      const safeH = Math.round(height);
      if (!studioKey || !blob || blob.size <= 0 || safeW <= 0 || safeH <= 0) return;
      map.set(studioKey, {
        studioKey,
        blob,
        width: safeW,
        height: safeH,
        updatedAt: Date.now(),
      });
    },
    async clear(studioKey: string): Promise<void> {
      map.delete(studioKey);
    },
  };
}

/** In-memory adapter matching the IndexedDB contract, useful for unit tests. */
export function createInMemoryPhotoDraftStore(): StudioPhotoDraftStore {
  const map = new Map<string, StudioPhotoDraftRecord>();
  return {
    async load(studioKey: string): Promise<StudioPhotoDraftRecord | null> {
      const rec = map.get(studioKey);
      return isValidPhotoDraftRecord(rec) ? rec : null;
    },
    async savePreset(studioKey: string, presetId: string): Promise<void> {
      if (!studioKey || !presetId) return;
      map.set(studioKey, {
        studioKey,
        kind: 'preset',
        presetId,
        updatedAt: Date.now(),
      });
    },
    async saveFile(studioKey: string, blob: Blob, fileName: string): Promise<void> {
      if (!studioKey || !blob || blob.size <= 0) return;
      map.set(studioKey, {
        studioKey,
        kind: 'file',
        blob,
        fileName: fileName || 'custom-image',
        updatedAt: Date.now(),
      });
    },
    async clear(studioKey: string): Promise<void> {
      map.delete(studioKey);
    },
  };
}
