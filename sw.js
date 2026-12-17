/* ClipDrop · Service Worker
   - App shell precacheado (funciona offline tras la primera visita)
   - Navegación: red primero, con respaldo offline
   - Solo archivos de la app; el build genera VERSION a partir del contenido. */
const VERSION = 'clipdrop-pwa-v8';
const SHELL = VERSION + '-shell';
const RUNTIME = VERSION + '-runtime';
const SHELL_FILES = ['./', './index.html', './app.js', './config.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './maskable-512.png', './apple-touch-icon.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('clipdrop-pwa-') && !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || /^\/(api|spotify|file)(\/|$)/.test(url.pathname)) return;   // proxy del backend si se sirve bajo el mismo origen: nunca se cachea

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(SHELL).then((c) => c.put('./index.html', copy)).catch(() => {})); }
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // JS y CSS de la app: red primero (no mezclar un index.html nuevo con un app.js viejo); la caché solo responde sin conexión
  if (url.origin === location.origin && /\/(app\.js|music-ui\.js|config\.js|css\/.*\.css)$/.test(url.pathname)) {
    e.respondWith(
      fetch(req)
        .then((res) => { if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(RUNTIME).then((c) => c.put(req, copy)).catch(() => {})); } return res; })
        .catch(() => caches.match(req).then(r => r || Response.error()))
    );
    return;
  }

  if (SHELL_FILES.some(f => new URL(f, self.location.href).pathname === url.pathname)) {
    e.respondWith(
      caches.open(RUNTIME).then(async (cache) => {
        const cached = await cache.match(req) || await caches.match(req);
        const network = fetch(req)
          .then((res) => {
            if (res.status === 200 || res.type === 'opaque') cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached || Response.error());
        return cached || network;
      })
    );
  }
});
