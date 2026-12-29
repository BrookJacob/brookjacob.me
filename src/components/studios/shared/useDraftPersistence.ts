/**
 * Generic localStorage draft persistence helpers for boilerplate studios.
 * Handles SSR safety, storage quota errors, and schema validation cleanly.
 */
import { useEffect, useRef } from 'react';

export function loadDraft<T>(storageKey: string, validate: (raw: unknown) => T | null): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    return validate(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveDraft<T>(storageKey: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Ignore quota or private-browsing errors
  }
}

export function clearDraft(storageKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Debounced client-side auto-save of studio draft state to localStorage.
 * Flushes immediately on `pagehide` and when the tab becomes hidden so edits
 * made right before switching tabs or OS sleep are never dropped.
 */
export function useDraftAutoSave<T>(
  storageKey: string,
  value: T,
  enabled = true,
  delayMs = 350
): void {
  const latestRef = useRef({ storageKey, value, enabled });
  latestRef.current = { storageKey, value, enabled };
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    dirtyRef.current = true;
    const timer = window.setTimeout(() => {
      saveDraft(storageKey, value);
      dirtyRef.current = false;
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [storageKey, value, enabled, delayMs]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const flush = () => {
      const { storageKey: key, value: current, enabled: isEnabled } = latestRef.current;
      if (!isEnabled || !dirtyRef.current) return;
      saveDraft(key, current);
      dirtyRef.current = false;
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);
}
