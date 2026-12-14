/* Service worker de la tarjeta de Rolando (solo controla /tarjeta…) */
const CACHE = 'tarjeta-jaroje-v1';
const ASSETS = [
  '/tarjeta',
  '/tarjeta/app.js',
  '/tarjeta/manifest.webmanifest',
  '/tarjeta/tarjeta-jaroje.glb',
  '/tarjeta/vendor/three.module.min.js',
  '/tarjeta/vendor/addons/loaders/GLTFLoader.js',
  '/tarjeta/vendor/addons/utils/BufferGeometryUtils.js',
  '/tarjeta/vendor/addons/environments/RoomEnvironment.js',
  '/tarjeta/fonts/cormorant-garamond-latin-700-normal.woff2',
  '/tarjeta/fonts/jost-latin-400-normal.woff2',
  '/tarjeta/fonts/jost-latin-500-normal.woff2',
  '/tarjeta/fonts/jost-latin-600-normal.woff2',
  '/tarjeta/icon-192.png',
  '/tarjeta/icon-512.png',
  '/tarjeta/apple-touch-icon.png',
  '/tarjeta/og.jpg',
  '/tarjeta/rolando.vcf'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('tarjeta-jaroje-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(ca => ca.put('/tarjeta', c)); return r; })
      .catch(() => caches.match('/tarjeta')));
    return;
  }
  if (!url.pathname.startsWith('/tarjeta')) return;
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(e.request, c)); }
    return r;
  })));
});
