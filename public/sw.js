/* Clear Kalo – service worker: aplicația merge și fără internet.
   La fiecare actualizare a aplicației, mărește VERSION ca telefoanele să ia fișierele noi. */
const VERSION = 'ck-v11';
const DATA = 'ck-data'; // datele pentru notificări; nu se șterg la actualizări
const CORE = [
  '/', '/index.html', '/privacy.html', '/terms.html', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png', '/icons/favicon-48.png',
  '/fonts/outfit-latin-400-normal.woff2', '/fonts/outfit-latin-500-normal.woff2',
  '/fonts/outfit-latin-600-normal.woff2', '/fonts/outfit-latin-800-normal.woff2',
  '/fonts/fraunces-latin-600-normal.woff2', '/fonts/fraunces-latin-ext-600-normal.woff2',
  '/fonts/outfit-latin-ext-400-normal.woff2', '/fonts/outfit-latin-ext-500-normal.woff2',
  '/fonts/outfit-latin-ext-600-normal.woff2', '/fonts/outfit-latin-ext-800-normal.woff2'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== DATA).map(k => caches.delete(k))))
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

/* ── Amintirile pentru apă ── serverul trimite doar un „semnal” gol; textul îl compunem aici,
   din cantitatea salvată pe telefon. */
const WTXT = {
  ro: ['Ai băut apă?', 'Ești la {ml} din {g} ml. Un pahar acum? 💧'],
  en: ['Had some water?', 'You’re at {ml} of {g} ml. A glass now? 💧'],
  hu: ['Ittál már vizet?', '{ml} / {g} ml-nél tartasz. Egy pohárral most? 💧'],
  de: ['Schon Wasser getrunken?', 'Du bist bei {ml} von {g} ml. Jetzt ein Glas? 💧'],
  it: ['Hai bevuto acqua?', 'Sei a {ml} su {g} ml. Un bicchiere ora? 💧'],
  es: ['¿Has bebido agua?', 'Llevas {ml} de {g} ml. ¿Un vaso ahora? 💧']
};
const LOCS = { ro: 'ro-RO', en: 'en-GB', hu: 'hu-HU', de: 'de-DE', it: 'it-IT', es: 'es-ES' };

self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let d = {};
    try { const r = await (await caches.open(DATA)).match('/__water'); if (r) d = await r.json(); } catch (err) {}
    const now = new Date();
    const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    const lang = WTXT[d.lang] ? d.lang : 'ro';
    const ml = d.date === today ? (d.ml || 0) : 0, goal = d.goal || 2000;
    const f = n => Number(n).toLocaleString(LOCS[lang]);
    const [title, body] = WTXT[lang];
    await self.registration.showNotification(title, {
      body: body.replace('{ml}', f(ml)).replace('{g}', f(goal)),
      icon: '/icons/icon-192.png', badge: '/icons/favicon-48.png',
      tag: 'clear-kalo-water', renotify: true, data: { url: '/#azi' }
    });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = all.find(x => new URL(x.url).origin === location.origin);
    if (c) { await c.focus(); return c.navigate ? c.navigate('/#azi').catch(() => {}) : null; }
    return self.clients.openWindow('/#azi');
  })());
});
