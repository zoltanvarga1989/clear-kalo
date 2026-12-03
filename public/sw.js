/* Clear Kalo – service worker: aplicația merge și fără internet.
   La fiecare actualizare a aplicației, mărește VERSION ca telefoanele să ia fișierele noi. */
const VERSION = 'ck-v3';
const CORE = [
  '/', '/index.html', '/privacy.html', '/terms.html', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png', '/icons/favicon-48.png',
  '/fonts/outfit-latin-400-normal.woff2', '/fonts/outfit-latin-500-normal.woff2',
  '/fonts/outfit-latin-600-normal.woff2', '/fonts/outfit-latin-800-normal.woff2',
  '/fonts/outfit-latin-ext-400-normal.woff2', '/fonts/outfit-latin-ext-500-normal.woff2',
  '/fonts/outfit-latin-ext-600-normal.woff2', '/fonts/outfit-latin-ext-800-normal.woff2'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/admin.html') return;

  // Paginile: întâi de pe internet (ca să vină actualizările), apoi din memorie dacă nu e semnal.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res; })
        .catch(() => caches.match(req).then(r => r || caches.match('/index.html')))
    );
    return;
  }

  // Fonturi, iconițe: din memorie, cu actualizare în fundal.
  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
