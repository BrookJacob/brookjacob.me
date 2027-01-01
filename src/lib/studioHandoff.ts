/**
 * Cross-Studio Local Handoff Bridge (IndexedDB)
 *
 * Enables seamless zero-upload handoffs between interactive studios (e.g.
 * Quantization -> Proof Comparator / Ink Calibrator / Block Transfer / Engraving,
 * or Engraving / RGB Dot Matrix -> Block Transfer) without forcing users to
 * manually download and re-upload ZIP or PNG files.
 */
import type { StudioId } from '../components/studios/studioRegistry';

export type HandoffPayloadKind = 'image' | 'linocut-project-zip';

export interface StudioHandoffPayload {
  id: string;
  sourceStudio: StudioId;
  targetStudio: StudioId;
  kind: HandoffPayloadKind;
  name: string;
  createdAt: string;
  /** Encoded PNG bytes (when kind === 'image') or STORE ZIP bytes (when kind === 'linocut-project-zip'). */
  bytes: Uint8Array;
  width?: number;
  height?: number;
  physicalWidthIn?: number;
  meta?: Record<string, unknown>;
}

const DB_NAME = 'brookjacob-studio-handoff';
const DB_VERSION = 1;
const STORE_NAME = 'handoffs';
const MAX_AGE_MS = 1000 * 60 * 60 * 24; // 24 hours

let handoffDbPromise: Promise<IDBDatabase> | null = null;

function openHandoffDb(): Promise<IDBDatabase> {
  if (handoffDbPromise) return handoffDbPromise;
  handoffDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'targetStudio' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        handoffDbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        handoffDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      handoffDbPromise = null;
      reject(req.error ?? new Error('Failed to open studio handoff DB'));
    };
  });
  return handoffDbPromise;
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txPromise(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

// In-memory fallback for non-browser tests / SSR
const memoryStore = new Map<StudioId, StudioHandoffPayload>();

/** Save a handoff payload addressed to `targetStudio`. Overwrites any previous pending handoff for that target. */
export async function saveStudioHandoff(
  input: Omit<StudioHandoffPayload, 'id' | 'createdAt'>
): Promise<StudioHandoffPayload> {
  const payload: StudioHandoffPayload = {
    ...input,
    id: `ho-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    bytes: input.bytes,
  };

  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    memoryStore.set(payload.targetStudio, payload);
    return payload;
  }

  const db = await openHandoffDb();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  tx.objectStore(STORE_NAME).put(payload);
  await txPromise(tx);
  return payload;
}

/** Peek a pending handoff for `targetStudio` without deleting it (expires after 24h). */
export async function peekStudioHandoff(
  targetStudio: StudioId
): Promise<StudioHandoffPayload | null> {
  let raw: StudioHandoffPayload | undefined;
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    raw = memoryStore.get(targetStudio);
  } else {
    try {
      const db = await openHandoffDb();
      const tx = db.transaction(STORE_NAME, 'readonly');
      raw = (await reqPromise(tx.objectStore(STORE_NAME).get(targetStudio))) as
        | StudioHandoffPayload
        | undefined;
    } catch {
      return null;
    }
  }
  if (!raw) return null;
  const age = Date.now() - Date.parse(raw.createdAt);
  if (Number.isFinite(age) && age > MAX_AGE_MS) {
    await clearStudioHandoff(targetStudio);
    return null;
  }
  return raw;
}

/** Consume (read + clear) a pending handoff for `targetStudio`. */
export async function consumeStudioHandoff(
  targetStudio: StudioId
): Promise<StudioHandoffPayload | null> {
  const item = await peekStudioHandoff(targetStudio);
  if (item) {
    await clearStudioHandoff(targetStudio);
  }
  return item;
}

/** Remove any pending handoff for `targetStudio`. */
export async function clearStudioHandoff(targetStudio: StudioId): Promise<void> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    memoryStore.delete(targetStudio);
    return;
  }
  try {
    const db = await openHandoffDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(targetStudio);
    await txPromise(tx);
  } catch {
    // Ignore cleanup errors
  }
}

/** Helper to encode an HTMLCanvasElement to PNG Uint8Array for handoff. */
export async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode canvas to PNG for studio handoff.');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Build the target studio URL with `?handoff=1` appended cleanly. */
export function buildHandoffUrl(baseUrl: string): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}handoff=1`;
}
