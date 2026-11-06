/**
 * PWA REGISTRATION (Novelty 8).
 *
 * The service worker's job is the APP SHELL: cached static assets mean the
 * interface still loads with no network, so the operator sees the offline
 * state, the queued-changes badge and the cached data instead of the browser's
 * error page. API data is NOT cached here — that lives in IndexedDB behind the
 * read cache, where per-user scoping and TTL are enforced by app code the
 * worker cannot see.
 */
export function registerServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  // No service worker in dev — Vite serves modules fresh and a stale worker
  // would confuse more than it helps.
  if (import.meta.env.DEV) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err: unknown) => {
      // Registration failure must never break the app — it only means the
      // shell is not precached for the first fully-offline visit.
      console.warn('[pwa] service worker registration failed', err);
    });
  });
}