/**
 * Generic localStorage draft persistence helpers for boilerplate studios.
 * Handles SSR safety, storage quota errors, and schema validation cleanly.
 */
import { useEffect } from 'react';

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

/** Debounced client-side auto-save of studio draft state to localStorage. */
export function useDraftAutoSave<T>(
  storageKey: string,
  value: T,
  enabled = true,
  delayMs = 350
): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      saveDraft(storageKey, value);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [storageKey, value, enabled, delayMs]);
}
