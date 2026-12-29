'use strict';
/* Changer VERSION à chaque publication : l'application propose alors la mise à jour. */
const VERSION = '3';
const SHELL = 'portail-app-v' + VERSION;
const PHOTOS = 'portail-photos-v1';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'catalog.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'scan/ui.mjs', 'scan/worker.mjs', 'scan/ort.wasm.min.mjs', 'scan/ort-wasm-simd-threaded.mjs', 'scan/refs.json', 'scan/refs.bin'];
const MAIN = 'https://skylanderscharacterlist.com/wp-content/uploads/';

self.addEventListener('install', e => e.waitUntil(
  caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('portail-app-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));
self.addEventListener('message', e => { if (e.data === 'activer') self.skipWaiting(); });

/* Toutes les adresses d'une même photo partagent une seule entrée de cache. */
function photoKey(url) {
  if (url.href.startsWith(MAIN)) return MAIN + url.pathname.slice('/wp-content/uploads/'.length);
  if (url.hostname === 'i0.wp.com') return 'https:/' + url.pathname;
  if (url.hostname === 'wsrv.nl' && url.searchParams.get('url')) return 'https://' + url.searchParams.get('url');
  return null;
}
async function photo(req, key, event) {
  const cache = await caches.open(PHOTOS);
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    const r = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (r.ok) event.waitUntil(cache.put(key, r.clone()).catch(() => {}));
    return r;
  } catch {
    /* Un refus CORS ne prouve pas que l'image est inaccessible : essai normal. */
    return fetch(req);
  }
}

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.destination === 'image') { const k = photoKey(url); if (k) return e.respondWith(photo(req, k, e)); }
  if (url.origin !== location.origin) return;
  e.respondWith(caches.open(SHELL).then(async c =>
    (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && await c.match('index.html')) || fetch(req)));
});
