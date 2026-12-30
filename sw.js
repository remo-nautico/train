/* ============================================================
   REMO · Service worker: la app abre aunque no haya señal
   ------------------------------------------------------------
   Primero intenta la red (así siempre está la última versión) y,
   si no hay conexión, usa la copia guardada. Los datos del club no
   pasan por acá: los guarda la app en IndexedDB (js/store.js).
   ============================================================ */
const CACHE = 'remo-app-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase y Gemini van directo
  if (url.pathname.endsWith('/version.json')) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    } catch (err) {
      const guardada = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }))
        || (req.mode === 'navigate' ? (await cache.match('./', { ignoreSearch: true })) || (await cache.match('index.html', { ignoreSearch: true })) : null);
      if (guardada) return guardada;
      throw err;
    }
  })());
});

// Al tocar una notificación, abre (o trae al frente) la app
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (ventanas.length) return ventanas[0].focus();
    return self.clients.openWindow('./');
  })());
});
