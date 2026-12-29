/**
 * @file src/hooks/useGooglePhotosOwner.ts
 * @description Shared browser store + React hook synchronizing owner-only Google Photos visibility,
 * Firebase Auth Google session, and short-lived Google OAuth access tokens across Astro React islands.
 *
 * Public visitors never see any Google Photos UI unless they explicitly unlock owner mode
 * (`?owner=1` URL param or `Ctrl/Cmd+Shift+Alt+P`) AND pass server-side owner verification.
 */

import { useEffect, useSyncExternalStore } from 'react';
import {
  clearCachedGooglePhotosToken,
  getCachedGooglePhotosToken,
  setCachedGooglePhotosToken,
  verifyOwnerWithServer,
} from '../lib/googlePhotosClient';

const OWNER_UI_STORAGE_KEY = 'brookjacob:owner-photos-ui';

export interface GooglePhotosOwnerState {
  isOwnerUiVisible: boolean;
  isSignedIn: boolean;
  isVerifiedOwner: boolean;
  userEmail: string | null;
  hasActiveToken: boolean;
  isBusy: boolean;
  error: string | null;
}

const DEFAULT_STATE: GooglePhotosOwnerState = {
  isOwnerUiVisible: false,
  isSignedIn: false,
  isVerifiedOwner: false,
  userEmail: null,
  hasActiveToken: false,
  isBusy: false,
  error: null,
};

let state: GooglePhotosOwnerState = { ...DEFAULT_STATE };
const listeners = new Set<() => void>();
let initialized = false;
let authSubscriptionStarted = false;
let verifyInFlight: Promise<boolean> | null = null;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function setState(patch: Partial<GooglePhotosOwnerState>) {
  state = { ...state, ...patch };
  emit();
}

function readStoredOwnerUiFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(OWNER_UI_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredOwnerUiFlag(enabled: boolean) {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.localStorage.setItem(OWNER_UI_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(OWNER_UI_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function syncUrlOwnerFlag(): boolean {
  if (typeof window === 'undefined') return false;
  let stored = readStoredOwnerUiFlag();
  try {
    const url = new URL(window.location.href);
    const param = url.searchParams.get('owner');
    if (param === '1' || param === 'true') {
      stored = true;
      writeStoredOwnerUiFlag(true);
      url.searchParams.delete('owner');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } else if (param === '0' || param === 'false') {
      stored = false;
      writeStoredOwnerUiFlag(false);
      url.searchParams.delete('owner');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  } catch {
    // Ignore URL parse errors
  }
  return stored;
}

async function runOwnerVerification(email: string | null): Promise<boolean> {
  if (verifyInFlight) return verifyInFlight;
  verifyInFlight = (async () => {
    try {
      const result = await verifyOwnerWithServer();
      if (result?.verified) {
        setState({
          isOwnerUiVisible: true,
          isSignedIn: true,
          isVerifiedOwner: true,
          userEmail: result.email || email,
          hasActiveToken: Boolean(getCachedGooglePhotosToken()),
          error: null,
        });
        return true;
      }
      throw new Error('Account is not authorized as the site owner.');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'This account is not authorized for Google Photos.';
      clearCachedGooglePhotosToken();
      await import('../lib/firebaseClient')
        .then((m) => m.signOutOwner())
        .catch(() => {});
      setState({
        isSignedIn: false,
        isVerifiedOwner: false,
        userEmail: null,
        hasActiveToken: false,
        error: message,
      });
      return false;
    } finally {
      verifyInFlight = null;
    }
  })();
  return verifyInFlight;
}

/**
 * Lazily subscribes to Firebase Auth state only once owner mode has been unlocked
 * (`?owner=1`, persisted owner flag, keyboard shortcut, or explicit sign-in).
 * Keeps public studio visitors at 0 KB of Firebase Auth JS.
 */
function ensureAuthSubscription() {
  if (authSubscriptionStarted || typeof window === 'undefined') return;
  authSubscriptionStarted = true;

  void (async () => {
    try {
      const [{ onAuthStateChanged }, { getFirebaseAuth }] = await Promise.all([
        import('firebase/auth'),
        import('../lib/firebaseClient'),
      ]);
      const auth = await getFirebaseAuth();
      onAuthStateChanged(auth, (user) => {
        if (user && !user.isAnonymous && user.email) {
          writeStoredOwnerUiFlag(true);
          setState({
            isOwnerUiVisible: true,
            isSignedIn: true,
            userEmail: user.email,
            hasActiveToken: Boolean(getCachedGooglePhotosToken()),
          });
          if (!state.isVerifiedOwner) {
            void runOwnerVerification(user.email);
          }
        } else {
          clearCachedGooglePhotosToken();
          setState({
            isSignedIn: false,
            isVerifiedOwner: false,
            userEmail: null,
            hasActiveToken: false,
          });
        }
      });
    } catch {
      // Firebase client unavailable during SSR or misconfigured env
    }
  })();
}

function ensureInitialized() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const unlocked = syncUrlOwnerFlag();
  if (unlocked) {
    setState({
      isOwnerUiVisible: true,
      hasActiveToken: Boolean(getCachedGooglePhotosToken()),
    });
    ensureAuthSubscription();
  }

  // Secret keyboard shortcut: Ctrl+Shift+Alt+P (or Cmd+Shift+Opt+P on macOS)
  // Check `e.code === 'KeyP'` because macOS Option+Shift+P emits '∏' for `e.key`.
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.altKey &&
        (e.code === 'KeyP' || e.key.toLowerCase() === 'p')
      ) {
        e.preventDefault();
        const next = !state.isOwnerUiVisible;
        writeStoredOwnerUiFlag(next);
        setState({
          isOwnerUiVisible: next,
          error: null,
          hasActiveToken: Boolean(getCachedGooglePhotosToken()),
        });
        if (next) {
          ensureAuthSubscription();
        }
      }
    },
    true
  );
}

/**
 * Signs in with Google Photos scopes, verifies owner eligibility on the server,
 * and returns a fresh Google OAuth access token.
 */
export async function connectOwnerGooglePhotos(forceConsent = false): Promise<string> {
  ensureInitialized();
  ensureAuthSubscription();
  setState({ isBusy: true, error: null });
  try {
    const { signInOwnerWithGooglePhotos } = await import('../lib/firebaseClient');
    const { user, googleAccessToken } = await signInOwnerWithGooglePhotos(forceConsent);
    setCachedGooglePhotosToken(googleAccessToken);
    const verified = await runOwnerVerification(user.email);
    if (!verified) {
      throw new Error('This Google account is not authorized as the site owner.');
    }
    setState({
      isBusy: false,
      hasActiveToken: true,
      error: null,
    });
    return googleAccessToken;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Google Photos sign-in was cancelled or failed.';
    setState({ isBusy: false, error: message });
    throw err;
  }
}

/**
 * Ensures the owner is signed in, verified, and holds an unexpired Google Photos OAuth token.
 */
export async function ensureOwnerGooglePhotosToken(): Promise<string> {
  ensureInitialized();
  const cached = getCachedGooglePhotosToken();
  if (cached && state.isSignedIn && state.isVerifiedOwner) {
    return cached;
  }
  return connectOwnerGooglePhotos(false);
}

/**
 * Signs out of Google Auth, clears ephemeral tokens, and hides owner UI controls.
 */
export async function disconnectOwnerGooglePhotos(hideUi = true): Promise<void> {
  clearCachedGooglePhotosToken();
  if (hideUi) {
    writeStoredOwnerUiFlag(false);
  }
  if (authSubscriptionStarted) {
    await import('../lib/firebaseClient')
      .then((m) => m.signOutOwner())
      .catch(() => {});
  }
  setState({
    isOwnerUiVisible: hideUi ? false : state.isOwnerUiVisible,
    isSignedIn: false,
    isVerifiedOwner: false,
    userEmail: null,
    hasActiveToken: false,
    isBusy: false,
    error: null,
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): GooglePhotosOwnerState {
  return state;
}

function getServerSnapshot(): GooglePhotosOwnerState {
  return DEFAULT_STATE;
}

/**
 * React hook for reading and controlling owner-only Google Photos integration state.
 */
export function useGooglePhotosOwner() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    ensureInitialized();
  }, []);

  return {
    ...snapshot,
    connect: connectOwnerGooglePhotos,
    ensureAccessToken: ensureOwnerGooglePhotosToken,
    disconnectAndHide: () => disconnectOwnerGooglePhotos(true),
    disconnect: () => disconnectOwnerGooglePhotos(false),
    clearError: () => setState({ error: null }),
  };
}
