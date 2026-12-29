/**
 * IndexedDB Adapter for the Local-Only Ink Library
 *
 * Implements `InkLibraryApi` with versioned schema migrations. Everything stays
 * strictly in the browser's IndexedDB — no data ever leaves the device.
 */
import {
  createCranfieldCaligoProcessInks,
  createInMemoryInkLibrary,
  createStarterInkLibrary,
  migrateLibraryEnvelope,
  normalizeInkRecord,
  normalizeSavedRecipe,
  serializeLibraryEnvelope,
  type ImportLibraryResult,
  type InkLibraryApi,
  type InkRecord,
  type SavedRecipe,
} from './inkLibrary';

const DB_NAME = 'brookjacob-ink-library';
const DB_VERSION = 1;
const STORE_INKS = 'inks';
const STORE_RECIPES = 'recipes';
const STORE_META = 'meta';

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

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion;

      // Version 1 initial schema (future migrations branch on oldVersion < 2, etc.)
      if (oldVersion < 1) {
        if (!db.objectStoreNames.contains(STORE_INKS)) {
          const inkStore = db.createObjectStore(STORE_INKS, { keyPath: 'id' });
          inkStore.createIndex('byName', 'name', { unique: false });
          inkStore.createIndex('byBrand', 'brand', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_RECIPES)) {
          const recStore = db.createObjectStore(STORE_RECIPES, { keyPath: 'id' });
          recStore.createIndex('byEdition', 'edition', { unique: false });
          recStore.createIndex('byUpdated', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB ink library'));
    req.onblocked = () =>
      reject(new Error('Ink Library database upgrade blocked by another open tab.'));
  });
}

let singletonApi: InkLibraryApi | null = null;

/**
 * Return the browser's shared Ink Library API backed by IndexedDB.
 * Falls back cleanly to an in-memory seeded store in SSR / environments without IndexedDB.
 * Seeds starter uncalibrated relief inks once on first open so users can test immediately.
 */
export function getInkLibrary(): InkLibraryApi {
  if (singletonApi) return singletonApi;

  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    singletonApi = createInMemoryInkLibrary(createStarterInkLibrary());
    return singletonApi;
  }

  let dbPromise: Promise<IDBDatabase> | null = null;
  let seeded = false;

  const ensureDb = async (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = openLibraryDb();
    }
    const db = await dbPromise;

    if (!seeded) {
      seeded = true;
      const metaTx = db.transaction([STORE_META, STORE_INKS], 'readwrite');
      const metaStore = metaTx.objectStore(STORE_META);
      const inkStore = metaTx.objectStore(STORE_INKS);
      const marker = await requestToPromise(metaStore.get('seeded-v1'));
      if (!marker) {
        const existingCount = await requestToPromise(inkStore.count());
        if (existingCount === 0) {
          for (const starter of createStarterInkLibrary()) {
            inkStore.put(starter);
          }
        }
        metaStore.put({ key: 'seeded-v1', value: new Date().toISOString() });
        metaStore.put({ key: 'seeded-caligo-process-v1', value: new Date().toISOString() });
      } else {
        const caligoMarker = await requestToPromise(metaStore.get('seeded-caligo-process-v1'));
        if (!caligoMarker) {
          for (const caligoInk of createCranfieldCaligoProcessInks()) {
            const existing = await requestToPromise(inkStore.get(caligoInk.id));
            if (!existing) {
              inkStore.put(caligoInk);
            }
          }
          metaStore.put({ key: 'seeded-caligo-process-v1', value: new Date().toISOString() });
        }
      }
      await txDone(metaTx);
    }

    return db;
  };

  singletonApi = {
    async list(): Promise<InkRecord[]> {
      const db = await ensureDb();
      const tx = db.transaction(STORE_INKS, 'readonly');
      const all = (await requestToPromise(tx.objectStore(STORE_INKS).getAll())) as InkRecord[];
      return all.sort((a, b) => {
        if (Boolean(a.isExtender) !== Boolean(b.isExtender)) return a.isExtender ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    },

    async get(id: string): Promise<InkRecord | null> {
      const db = await ensureDb();
      const tx = db.transaction(STORE_INKS, 'readonly');
      const item = (await requestToPromise(tx.objectStore(STORE_INKS).get(id))) as
        | InkRecord
        | undefined;
      return item ?? null;
    },

    async save(ink: InkRecord): Promise<InkRecord> {
      const warnings: string[] = [];
      const normalized = normalizeInkRecord(
        { ...ink, updatedAt: new Date().toISOString() },
        warnings
      );
      if (!normalized) {
        throw new Error(warnings.join(' ') || 'Invalid ink record.');
      }
      const db = await ensureDb();
      const tx = db.transaction(STORE_INKS, 'readwrite');
      tx.objectStore(STORE_INKS).put(normalized);
      await txDone(tx);
      return normalized;
    },

    async delete(id: string): Promise<void> {
      const db = await ensureDb();
      const tx = db.transaction(STORE_INKS, 'readwrite');
      tx.objectStore(STORE_INKS).delete(id);
      await txDone(tx);
    },

    async listRecipes(): Promise<SavedRecipe[]> {
      const db = await ensureDb();
      const tx = db.transaction(STORE_RECIPES, 'readonly');
      const all = (await requestToPromise(tx.objectStore(STORE_RECIPES).getAll())) as SavedRecipe[];
      return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async saveRecipe(recipe: SavedRecipe): Promise<SavedRecipe> {
      const warnings: string[] = [];
      const normalized = normalizeSavedRecipe(
        { ...recipe, updatedAt: new Date().toISOString() },
        warnings
      );
      if (!normalized) {
        throw new Error(warnings.join(' ') || 'Invalid recipe record.');
      }
      const db = await ensureDb();
      const tx = db.transaction(STORE_RECIPES, 'readwrite');
      tx.objectStore(STORE_RECIPES).put(normalized);
      await txDone(tx);
      return normalized;
    },

    async deleteRecipe(id: string): Promise<void> {
      const db = await ensureDb();
      const tx = db.transaction(STORE_RECIPES, 'readwrite');
      tx.objectStore(STORE_RECIPES).delete(id);
      await txDone(tx);
    },

    async exportJson(): Promise<string> {
      const [inks, recipes] = await Promise.all([this.list(), this.listRecipes()]);
      return serializeLibraryEnvelope(inks, recipes);
    },

    async importJson(
      json: string,
      mode: 'merge' | 'replace' = 'merge'
    ): Promise<ImportLibraryResult> {
      let parsed: unknown;
      try {
        parsed = JSON.parse(json);
      } catch {
        throw new Error('Could not parse JSON file. Check for syntax errors.');
      }
      const { envelope, warnings } = migrateLibraryEnvelope(parsed);
      const db = await ensureDb();
      const tx = db.transaction([STORE_INKS, STORE_RECIPES], 'readwrite');
      const inkStore = tx.objectStore(STORE_INKS);
      const recStore = tx.objectStore(STORE_RECIPES);
      if (mode === 'replace') {
        inkStore.clear();
        recStore.clear();
      }
      for (const ink of envelope.inks) inkStore.put(ink);
      for (const rec of envelope.recipes) recStore.put(rec);
      await txDone(tx);
      return {
        inksImported: envelope.inks.length,
        recipesImported: envelope.recipes.length,
        warnings,
      };
    },
  };

  return singletonApi;
}
