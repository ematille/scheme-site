const V = 'scheme-app-v10';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'lib.js', 'rhythm.js', 'store.js', '../engine.js', '../cmudict.bin', '../extras.json', '../icon.png',
  'fonts/Literata.woff2', 'fonts/Inter.woff2', 'fonts/JetBrainsMono.woff2', 'fonts/CourierPrime-Regular.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('scheme-app-') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(V).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
