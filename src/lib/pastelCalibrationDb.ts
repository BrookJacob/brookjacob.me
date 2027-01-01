/**
 * Local IndexedDB Persistence for Neocolor II Swatch Calibration Profiles
 *
 * Keeps scanned dry & wet Neocolor II swatch profiles strictly local in the
 * browser (with an in-memory fallback for SSR / Vitest environments).
 */
import type { NeocolorCalibrationProfile } from './pastelCalibration';

const DB_NAME = 'brookjacob-pastel-calibration';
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
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open pastel calibration DB'));
    };
  });
  return dbPromise;
}

const memoryProfiles = new Map<string, NeocolorCalibrationProfile>();

export async function listCalibrationProfiles(): Promise<NeocolorCalibrationProfile[]> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return [...memoryProfiles.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PROFILES, 'readonly');
    const items = (await reqToPromise(tx.objectStore(STORE_PROFILES).getAll())) as NeocolorCalibrationProfile[];
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export async function saveCalibrationProfile(
  profile: NeocolorCalibrationProfile
): Promise<NeocolorCalibrationProfile> {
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

export async function deleteCalibrationProfile(id: string): Promise<void> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    memoryProfiles.delete(id);
    return;
  }
  const db = await openDb();
  const tx = db.transaction(STORE_PROFILES, 'readwrite');
  tx.objectStore(STORE_PROFILES).delete(id);
  await txDone(tx);
}

/** Validate an imported calibration profile JSON object cleanly. */
export function parseCalibrationProfileJson(jsonText: string): NeocolorCalibrationProfile | null {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !parsed.entries || typeof parsed.entries !== 'object') {
      return null;
    }
    const id =
      typeof parsed.id === 'string' && parsed.id.trim()
        ? parsed.id.trim()
        : `nc2-cal-${Date.now().toString(36)}`;
    const name =
      typeof parsed.name === 'string' && parsed.name.trim()
        ? parsed.name.trim()
        : 'Imported Neocolor II Profile';
    const paperName =
      typeof parsed.paperName === 'string' && parsed.paperName.trim()
        ? parsed.paperName.trim()
        : 'Custom Paper';
    const paperHex =
      typeof parsed.paperHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.paperHex)
        ? parsed.paperHex
        : '#f5f1e8';
    const setSize =
      parsed.setSize === 10 || parsed.setSize === 15 || parsed.setSize === 30 ? parsed.setSize : 30;
    return {
      id,
      name,
      paperName,
      paperHex,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
      setSize,
      entries: parsed.entries as NeocolorCalibrationProfile['entries'],
    };
  } catch {
    return null;
  }
}
