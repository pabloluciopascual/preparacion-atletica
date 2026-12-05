// Service worker de Preparación atlética.
// - Ámbito: solo la carpeta de esta app (p. ej. /preparacion-atletica/).
// - Cachés con prefijo propio 'pfa-': nunca toca cachés de otras apps del mismo dominio.
// - No accede a IndexedDB: las actualizaciones no pueden borrar registros.
// - Para publicar una versión nueva basta con cambiar VERSION (y APP_VERSION en js/config.js).

const VERSION = '0.5.0';
const PREFIX = 'pfa-';
const CACHE = `${PREFIX}shell-${VERSION}`;

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/config.js',
  './js/schema.js',
  './js/db.js',
  './js/backup.js',
  './js/ui.js',
  './js/templates.js',
  './js/session.js',
  './js/train.js',
  './js/runtime.js',
  './js/sports.js',
  './js/widgets.js',
  './js/history.js',
  './js/zip.js',
  './js/analysis.js',
  './js/analysis-doc.js',
  './js/analysis-ui.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

const SCOPE = new URL(self.registration.scope);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // cache: 'reload' evita guardar versiones antiguas desde la caché HTTP.
    await cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })));
  })());
  // No se activa solo: la app muestra «Actualizar» y el usuario decide cuándo.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith(PREFIX) && k !== CACHE)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Solo peticiones de esta app; todo lo demás pasa sin tocar.
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match('./index.html');
      if (hit) return hit;
      // Caché perdida (p. ej. borrada por otra app del mismo dominio): se repara con la red.
      const res = await fetch(new Request('./index.html', { cache: 'reload' }));
      if (res.ok) cache.put('./index.html', res.clone());
      return res;
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    // Reparación: solo se guardan archivos propios de la lista de la app.
    const rel = './' + url.pathname.slice(SCOPE.pathname.length);
    if (res.ok && ASSETS.includes(rel)) cache.put(rel, res.clone());
    return res;
  })());
});
