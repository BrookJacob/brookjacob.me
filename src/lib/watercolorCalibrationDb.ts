/**
 * Local IndexedDB Persistence for Watercolor Swatch Calibration Profiles
 *
 * Stores scanned watercolor masstone, Tea undertone & staining calibration profiles
 * locally in the browser with an in-memory fallback for SSR / Vitest environments.
 */
import type { WatercolorCalibrationProfile } from './watercolorCalibration';

const DB_NAME = 'brookjacob-watercolor-calibration';
const DB_VERSION = 1;
const STORE_PROFILES = 'profiles';

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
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

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        db.createObjectStore(STORE_PROFILES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open watercolor calibration DB'));
    };
  });
  return dbPromise;
}

const memoryProfiles = new Map<string, WatercolorCalibrationProfile>();

export async function listWatercolorCalibrationProfiles(): Promise<WatercolorCalibrationProfile[]> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return [...memoryProfiles.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PROFILES, 'readonly');
    const items = (await reqToPromise(tx.objectStore(STORE_PROFILES).getAll())) as WatercolorCalibrationProfile[];
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export async function saveWatercolorCalibrationProfile(
  profile: WatercolorCalibrationProfile
): Promise<WatercolorCalibrationProfile> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    memoryProfiles.set(profile.id, profile);
    return profile;
  }
  const db = await openDb();
  const tx = db.transaction(STORE_PROFILES, 'readwrite');
  tx.objectStore(STORE_PROFILES).put(profile);
  await txDone(tx);
  return profile;
}

export async function deleteWatercolorCalibrationProfile(id: string): Promise<void> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    memoryProfiles.delete(id);
    return;
  }
  const db = await openDb();
  const tx = db.transaction(STORE_PROFILES, 'readwrite');
  tx.objectStore(STORE_PROFILES).delete(id);
  await txDone(tx);
}
