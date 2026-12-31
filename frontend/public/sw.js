/* Service worker — app shell only (Novelty 8).
 *
 * Scope of this file, deliberately:
 *   - cache-first for same-origin STATIC assets (hashed JS/CSS, images, fonts)
 *   - network-first (fallback: cached shell) for navigations
 *   - API requests are NEVER handled here: /api/* passes straight through so
 *     auth, freshness and per-user scoping stay in the app's IndexedDB layer.
 */

const SHELL_CACHE = 'rms-shell-v2';
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg', '/icons.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .catch(() => undefined) // partial precache is fine; runtime caching fills gaps
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // API passthrough — never cached by the worker.
  if (url.pathname.startsWith('/api/')) return;

  // Navigations: network first, fall back to the cached shell so an offline
  // operator still gets the app (which then renders its own offline state).
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html').then((cached) => cached ?? Response.error())),
    );
    return;
  }

  // Static assets: cache first, refresh in the background.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        void fetch(request)
          .then((response) => {
            if (response.ok) {
              void caches.open(SHELL_CACHE).then((cache) => cache.put(request, response.clone()));
            }
          })
          .catch(() => undefined);
        return cached;
      }
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          void caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});