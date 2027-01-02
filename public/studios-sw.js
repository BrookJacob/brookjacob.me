/**
 * Interactive Studios Offline-First Service Worker
 *
 * Build-time placeholders below are populated by scripts/prepare-firebase-deploy.js
 * for developer.brookjacob.studio so every studio HTML route, JS/CSS bundle,
 * Web Worker chunk, and icon is precached for 100% offline operation.
 */

const CACHE_VERSION = /*__PWA_CACHE_VERSION__*/'dev-v1'/*__END__*/;
const PRECACHE_URLS = /*__PWA_PRECACHE_URLS__*/[]/*__END__*/;

const PRECACHE_NAME = `studios-precache-${CACHE_VERSION}`;
const RUNTIME_NAME = `studios-runtime-${CACHE_VERSION}`;
const FONTS_NAME = `studios-fonts-${CACHE_VERSION}`;

const NETWORK_ONLY_HOSTS = [
  'firestore.googleapis.com',
  'firebase.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'photospicker.googleapis.com',
  'photoslibrary.googleapis.com',
  'accounts.google.com',
  'oauth2.googleapis.com',
  'hygraph.com',
  'graphassets.com',
  'google-analytics.com',
];

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

function isNetworkOnlyUrl(url) {
  return NETWORK_ONLY_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

function isFontUrl(url) {
  return FONT_HOSTS.some((host) => url.hostname === host);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (!Array.isArray(PRECACHE_URLS) || PRECACHE_URLS.length === 0) return;
      const cache = await caches.open(PRECACHE_NAME);
      const uniqueUrls = Array.from(new Set(PRECACHE_URLS));

      // Cache in small concurrent batches so all studio chunks & workers warm quickly
      const BATCH_SIZE = 12;
      for (let i = 0; i < uniqueUrls.length; i += BATCH_SIZE) {
        const slice = uniqueUrls.slice(i, i + BATCH_SIZE);
        await Promise.all(
          slice.map(async (assetUrl) => {
            try {
              const req = new Request(assetUrl, { cache: 'reload' });
              const res = await fetch(req);
              if (res.ok) {
                await cache.put(assetUrl, res);
              }
            } catch {
              // Skip individual optional failures so offline install remains resilient
            }
          })
        );
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  const expected = new Set([PRECACHE_NAME, RUNTIME_NAME, FONTS_NAME]);
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('studios-') && !expected.has(name))
          .map((name) => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function matchNavigationFromCache(url) {
  const pathname = url.pathname;
  const trimmed = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const candidates = [
    pathname,
    trimmed,
    `${trimmed}/`,
    pathname.endsWith('/') ? `${pathname}index.html` : `${pathname}/index.html`,
  ];

  for (const candidate of candidates) {
    const hit = await caches.match(candidate, { ignoreSearch: true });
    if (hit) return hit;
  }
  return null;
}

async function handleNavigation(request) {
  const url = new URL(request.url);
  const cached = await matchNavigationFromCache(url);
  if (cached) {
    // Revalidate in the background when online so unversioned HTML stays fresh
    fetch(request)
      .then(async (res) => {
        if (res && res.ok) {
          const cache = await caches.open(RUNTIME_NAME);
          await cache.put(url.pathname, res.clone());
        }
      })
      .catch(() => {});
    return cached;
  }

  try {
    const networkRes = await fetch(request);
    if (networkRes && networkRes.ok) {
      const cache = await caches.open(RUNTIME_NAME);
      await cache.put(url.pathname, networkRes.clone());
    }
    return networkRes;
  } catch {
    const fallback =
      (await caches.match('/studios/index.html', { ignoreSearch: true })) ||
      (await caches.match('/studios/', { ignoreSearch: true })) ||
      (await caches.match('/code/studios/index.html', { ignoreSearch: true })) ||
      (await caches.match('/code/studios/', { ignoreSearch: true }));
    if (fallback) return fallback;
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>Offline — Studios</title><body style="font-family:system-ui,sans-serif;padding:2rem;background:#FBF9F5;color:#1C1B1A"><h1>Studios Offline</h1><p>This page has not been cached yet. Return to <a href="/studios/">All Studios</a>.</p></body>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then(async (res) => {
      if (res && (res.ok || res.type === 'opaque')) {
        await cache.put(request, res.clone());
      }
      return res;
    })
    .catch(() => null);

  if (cached) return cached;
  const fresh = await networkPromise;
  return fresh || new Response('', { status: 504 });
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res && res.ok) {
    const cache = await caches.open(cacheName);
    await cache.put(request, res.clone());
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isNetworkOnlyUrl(url)) return;

  if (isFontUrl(url)) {
    event.respondWith(staleWhileRevalidate(request, FONTS_NAME));
    return;
  }

  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (
    url.pathname.startsWith('/_astro/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/favicon.ico' ||
    url.pathname === '/studios-manifest.webmanifest'
  ) {
    event.respondWith(cacheFirst(request, RUNTIME_NAME));
    return;
  }

  event.respondWith(staleWhileRevalidate(request, RUNTIME_NAME));
});
