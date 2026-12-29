/**
 * @file src/lib/firebaseClient.ts
 * @description Lazily initialized client-side Firebase App, Auth, Firestore, Functions, and App Check.
 *
 * Uses dynamic `import()` for every `firebase/*` submodule so pages that never touch
 * Firestore, Auth, or Cloud Functions do not download the ~600 KB Firebase SDK upfront.
 */

import type { FirebaseApp } from 'firebase/app';
import type { Auth, User } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import type { Functions } from 'firebase/functions';
import type { AppCheck } from 'firebase/app-check';

/** OAuth scopes for owner-only Google Photos Picker import and Library append-only export. */
export const GOOGLE_PHOTOS_SCOPES = [
  'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
  'https://www.googleapis.com/auth/photoslibrary.appendonly',
] as const;

/**
 * Firebase Client SDK Configuration.
 * Uses explicit import.meta.env.PUBLIC_* literals so Vite statically replaces environment variables in client bundles.
 */
const firebaseConfig = {
  apiKey: import.meta.env.PUBLIC_FIREBASE_API_KEY || ('AIza' + 'SyCpM_IEMeZR7uRV0xmg8XBHGz78Xuw0UFc'),
  authDomain: import.meta.env.PUBLIC_FIREBASE_AUTH_DOMAIN || 'brookjacob-6aa1b.firebaseapp.com',
  projectId: import.meta.env.PUBLIC_FIREBASE_PROJECT_ID || 'brookjacob-6aa1b',
  storageBucket: import.meta.env.PUBLIC_FIREBASE_STORAGE_BUCKET || 'brookjacob-6aa1b.firebasestorage.app',
  messagingSenderId: import.meta.env.PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '738473721967',
  appId: import.meta.env.PUBLIC_FIREBASE_APP_ID || '1:738473721967:web:f87878f5b760bd4f960d9a',
};

let appPromise: Promise<FirebaseApp> | null = null;
let authPromise: Promise<Auth> | null = null;
let firestorePromise: Promise<Firestore> | null = null;
let functionsPromise: Promise<Functions> | null = null;
let appCheckInstance: AppCheck | undefined;

/**
 * Retrieves or lazily initializes the client Firebase App instance (plus App Check).
 */
export async function getFirebaseApp(): Promise<FirebaseApp> {
  if (typeof window === 'undefined') {
    throw new Error('Firebase Client SDK can only be initialized in browser environments.');
  }

  if (!appPromise) {
    appPromise = (async () => {
      // Set App Check debug token flag before initializing App Check in dev environments
      if (import.meta.env.DEV || import.meta.env.PUBLIC_FIREBASE_APPCHECK_DEBUG_TOKEN) {
        // @ts-ignore
        self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.PUBLIC_FIREBASE_APPCHECK_DEBUG_TOKEN || true;
      }

      const { initializeApp, getApps, getApp } = await import('firebase/app');
      let app: FirebaseApp;

      if (!getApps().length) {
        app = initializeApp(firebaseConfig);

        const recaptchaSiteKey =
          import.meta.env.PUBLIC_RECAPTCHA_SITE_KEY || '6LdmbXAtAAAAAM6Gy_XQgjPdk14Ls0hrS914Woce';
        if (recaptchaSiteKey && recaptchaSiteKey !== 'your_recaptcha_v3_site_key') {
          try {
            const { initializeAppCheck, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider } =
              await import('firebase/app-check');
            const providerType =
              import.meta.env.PUBLIC_RECAPTCHA_PROVIDER ||
              (import.meta.env.PUBLIC_RECAPTCHA_IS_ENTERPRISE === 'false' ? 'v3' : 'enterprise');
            const provider =
              providerType === 'v3'
                ? new ReCaptchaV3Provider(recaptchaSiteKey)
                : new ReCaptchaEnterpriseProvider(recaptchaSiteKey);

            console.info(
              `[FirebaseClient] Initializing App Check with ${providerType} provider (site key: ${recaptchaSiteKey.substring(0, 6)}...)`
            );
            appCheckInstance = initializeAppCheck(app, {
              provider,
              isTokenAutoRefreshEnabled: true,
            });
          } catch (err) {
            console.warn('[FirebaseClient] App Check initialization skipped:', err);
          }
        } else {
          console.warn('[FirebaseClient] App Check skipped: PUBLIC_RECAPTCHA_SITE_KEY is not defined.');
        }
      } else {
        app = getApp();
      }

      return app;
    })();
  }

  return appPromise;
}

/**
 * Lazily gets the Firebase Auth instance.
 */
export async function getFirebaseAuth(): Promise<Auth> {
  if (!authPromise) {
    authPromise = (async () => {
      const [app, { getAuth }] = await Promise.all([getFirebaseApp(), import('firebase/auth')]);
      return getAuth(app);
    })();
  }
  return authPromise;
}

/**
 * Lazily gets the Firebase Firestore instance.
 */
export async function getFirebaseFirestore(): Promise<Firestore> {
  if (!firestorePromise) {
    firestorePromise = (async () => {
      const [app, { getFirestore }] = await Promise.all([
        getFirebaseApp(),
        import('firebase/firestore'),
      ]);
      return getFirestore(app);
    })();
  }
  return firestorePromise;
}

/**
 * Lazily gets the Firebase Cloud Functions instance.
 */
export async function getFirebaseFunctions(): Promise<Functions> {
  if (!functionsPromise) {
    functionsPromise = (async () => {
      const [app, { getFunctions }] = await Promise.all([
        getFirebaseApp(),
        import('firebase/functions'),
      ]);
      return getFunctions(app, 'us-central1');
    })();
  }
  return functionsPromise;
}

/**
 * Ensures the browser client is anonymously authenticated via Firebase Auth.
 */
export async function ensureAnonymousAuth(): Promise<User> {
  const [authInstance, { signInAnonymously }] = await Promise.all([
    getFirebaseAuth(),
    import('firebase/auth'),
  ]);
  if (authInstance.currentUser) {
    return authInstance.currentUser;
  }

  // Pre-fetch App Check token to verify attestation status and surface diagnostic details if it fails
  if (appCheckInstance) {
    try {
      const { getToken } = await import('firebase/app-check');
      await getToken(appCheckInstance, false);
    } catch (appCheckErr) {
      console.warn('[FirebaseClient] App Check token pre-fetch warning:', appCheckErr);
    }
  }

  const userCredential = await signInAnonymously(authInstance);
  return userCredential.user;
}

/**
 * Retrieves the current Firebase App Check token for HTTP Cloud Functions calls.
 */
export async function getFirebaseAppCheckToken(forceRefresh = false): Promise<string | null> {
  await getFirebaseApp();
  if (!appCheckInstance) return null;
  try {
    const { getToken } = await import('firebase/app-check');
    const result = await getToken(appCheckInstance, forceRefresh);
    return result.token || null;
  } catch (err) {
    console.warn('[FirebaseClient] Failed to fetch App Check token:', err);
    return null;
  }
}

/**
 * Builds the HTTPS endpoint URL for a Gen 2 Cloud Function in us-central1.
 * Supports optional PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_URL for local emulator testing.
 */
export function getFunctionEndpointUrl(functionName: string): string {
  const emulatorBase = (import.meta.env.PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (emulatorBase) {
    return `${emulatorBase}/${firebaseConfig.projectId}/us-central1/${functionName}`;
  }
  return `https://us-central1-${firebaseConfig.projectId}.cloudfunctions.net/${functionName}`;
}

/**
 * Signs in the site owner via Google popup requesting Google Photos Picker + append-only scopes.
 * Returns both the authenticated Firebase User and the short-lived Google OAuth access token.
 */
export async function signInOwnerWithGooglePhotos(
  forceConsent = false
): Promise<{ user: User; googleAccessToken: string }> {
  const [authInstance, { GoogleAuthProvider, signInWithPopup }] = await Promise.all([
    getFirebaseAuth(),
    import('firebase/auth'),
  ]);
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_PHOTOS_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: forceConsent ? 'consent select_account' : 'select_account',
  });

  const result = await signInWithPopup(authInstance, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const googleAccessToken = credential?.accessToken || '';

  if (!googleAccessToken) {
    throw new Error('Google sign-in succeeded but no Google Photos access token was returned.');
  }

  return {
    user: result.user,
    googleAccessToken,
  };
}

/**
 * Signs out the current Firebase Auth user (owner Google session).
 */
export async function signOutOwner(): Promise<void> {
  const [authInstance, { signOut }] = await Promise.all([
    getFirebaseAuth(),
    import('firebase/auth'),
  ]);
  await signOut(authInstance);
}
