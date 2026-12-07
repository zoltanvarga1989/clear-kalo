/* Clear Kalo – Worker.
   Servește aplicația din folderul public/ și primește feedbackul anonim la /api/feedback.
   Feedbackul are nevoie de:
     - spațiul KV legat ca FEEDBACK (în wrangler.jsonc)
     - secretul ADMIN_TOKEN (parola pentru /admin.html), setat din Cloudflare → Settings → Variables and Secrets
   Nu salvăm adresa IP, numele sau e-mailul: doar textul, tipul, ideile bifate, limba și data.
   Statisticile anonime (/api/ping) au nevoie de baza D1 legată ca METRICS. Fără ea, aplicația merge normal,
   iar contorul răspunde 503 și telefoanele reîncearcă mai târziu. Se salvează doar totaluri pe zi: nicio adresă IP, niciun cod de utilizator. */

const TYPES = new Set(['idee', 'problema', 'altceva']);
const LANGS = new Set(['ro', 'en', 'hu', 'de', 'it', 'es']);
const KEEP_SECONDS = 60 * 60 * 24 * 730; // ștergere automată după 2 ani

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/feedback') {
      if (request.method === 'POST') return postFeedback(request, env);
      if (request.method === 'GET') return getFeedback(request, env);
      return json({ error: 'method_not_allowed' }, 405);
    }
    if (url.pathname.startsWith('/api/push/')) return handlePush(url.pathname.slice(10), request, env);
    if (url.pathname === '/api/ping') return request.method === 'POST' ? postPing(request, env, url) : json({ error: 'method_not_allowed' }, 405);
    if (url.pathname.startsWith('/api/circle/')) return request.method === 'POST' ? handleCircle(url.pathname.slice(12), request, env, url) : json({ error: 'method_not_allowed' }, 405);
    if (url.pathname === '/api/metrics') return request.method === 'GET' ? getMetrics(request, env) : json({ error: 'method_not_allowed' }, 405);
    return env.ASSETS.fetch(request);
  },
  // Rulează la fiecare 10 minute (vezi „triggers” în wrangler.jsonc) și trimite amintirile pentru apă.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendReminders(env, new Date(event.scheduledTime)));
    ctx.waitUntil(circleCleanup(env, new Date(event.scheduledTime)));
  }
};

/* ── Amintiri pentru apă (Web Push, fără conținut în mesaj) ───────────────────────────
   Pe server păstrăm doar: adresa tehnică de notificare a telefonului, orele alese, fusul
   orar, limba și ziua în care ținta a fost atinsă. Cantitatea de apă rămâne pe telefon:
   textul notificării îl compune telefonul, din datele lui.
   Are nevoie de: FEEDBACK (KV, folosit și aici), VAPID_PUBLIC și VAPID_SUBJECT (în
   wrangler.jsonc) și secretul VAPID_PRIVATE (setat în Cloudflare). */

const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
const okHours = h => Array.isArray(h) ? [...new Set(h.filter(x => Number.isInteger(x) && x >= 6 && x <= 23))].sort((a, b) => a - b).slice(0, 18) : [];
const okDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
const okLang = l => LANGS.has(l) ? l : 'ro';
const okTz = tz => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { return 'Europe/Bucharest'; } };

async function handlePush(action, request, env) {
  if (!env.FEEDBACK || !env.VAPID_PUBLIC) return json({ error: 'not_configured' }, 503);
  if (action === 'key' && request.method === 'GET') return json({ key: env.VAPID_PUBLIC });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const raw = await request.text();
  if (raw.length > 4000) return json({ error: 'too_large' }, 413);
  let b; try { b = JSON.parse(raw); } catch { return json({ error: 'bad_request' }, 400); }

  if (action === 'subscribe') {
    const ep = b && b.sub && typeof b.sub.endpoint === 'string' ? b.sub.endpoint : '';
    let host = '';
    try { const u = new URL(ep); if (u.protocol === 'https:') host = u.hostname; } catch {}
    if (!host || !PUSH_HOSTS.some(r => r.test(host))) return json({ error: 'bad_endpoint' }, 400);
    const hours = okHours(b.hours);
    if (!hours.length) return json({ error: 'no_hours' }, 400);
    const id = await sha(ep);
    const old = await env.FEEDBACK.get('push:' + id, 'json');
    await env.FEEDBACK.put('push:' + id, JSON.stringify({ ep, hours, tz: okTz(b.tz), lang: okLang(b.lang), paused: okDate(b.paused) || (old && old.paused) || null }));
    return json({ id });
  }
  const id = typeof b.id === 'string' && /^[0-9a-f]{40}$/.test(b.id) ? b.id : null;
  if (!id) return json({ error: 'bad_id' }, 400);
  if (action === 'pause') {
    const rec = await env.FEEDBACK.get('push:' + id, 'json');
    const date = okDate(b.date);
    if (rec && date && rec.paused !== date) { rec.paused = date; await env.FEEDBACK.put('push:' + id, JSON.stringify(rec)); }
    return new Response(null, { status: 204 });
  }
  if (action === 'unsubscribe') { await env.FEEDBACK.delete('push:' + id); return new Response(null, { status: 204 }); }
  return json({ error: 'not_found' }, 404);
}

async function sendReminders(env, now) {
  if (!env.FEEDBACK || !env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return;
  // Împărțim abonații în 6 grupe, câte una la fiecare 10 minute, ca să nu depășim limitele planului gratuit.
  const bucket = Math.floor(now.getUTCMinutes() / 10) % 6;
  const due = [];
  let cursor;
  do {
    const page = await env.FEEDBACK.list({ prefix: 'push:', cursor, limit: 1000 });
    for (const k of page.keys) if (parseInt(k.name.slice(5, 7), 16) % 6 === bucket) due.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  let sent = 0;
  for (const key of due) {
    if (sent >= 40) break; // limita de cereri externe pe rulare (plan gratuit)
    const rec = await env.FEEDBACK.get(key, 'json');
    if (!rec) continue;
    const { date, hour } = localNow(now, rec.tz);
    if (!rec.hours.includes(hour) || rec.paused === date) continue;
    sent++;
    const res = await pushTo(rec.ep, env).catch(() => null);
    if (res && (res.status === 404 || res.status === 410)) await env.FEEDBACK.delete(key); // abonament expirat
  }
}

function localNow(now, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: parseInt(p.hour, 10) };
}

let vapidKey;
async function pushTo(endpoint, env) {
  const aud = new URL(endpoint).origin;
  if (!vapidKey) vapidKey = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const enc = o => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'https://github.com' });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapidKey, new TextEncoder().encode(unsigned));
  return fetch(endpoint, { method: 'POST', headers: { Authorization: `vapid t=${unsigned}.${b64url(sig)}, k=${env.VAPID_PUBLIC}`, TTL: '3600', Urgency: 'normal', 'Content-Length': '0' } });
}

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function sha(text) {
  const h = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function postFeedback(request, env) {
  if (!env.FEEDBACK) return json({ error: 'not_configured' }, 503);
  if ((request.headers.get('Content-Type') || '').indexOf('application/json') !== 0) return json({ error: 'bad_request' }, 400);
  const raw = await request.text();
  if (raw.length > 6000) return json({ error: 'too_large' }, 413);

  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: 'bad_request' }, 400); }

  // Capcană pentru roboți: câmpul ascuns trebuie să rămână gol.
  if (body.site) return new Response(null, { status: 204 });

  const tip = TYPES.has(body.tip) ? body.tip : 'altceva';
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
  const dorinte = Array.isArray(body.dorinte) ? [...new Set(body.dorinte.filter(w => typeof w === 'string' && /^w\d$/.test(w)))].slice(0, 9) : [];
  const lang = LANGS.has(body.lang) ? body.lang : 'ro';
  if (!text && !dorinte.length) return json({ error: 'empty' }, 400);

  const la = new Date().toISOString();
  await env.FEEDBACK.put(`fb:${la}:${crypto.randomUUID()}`, JSON.stringify({ tip, text, dorinte, lang, la }), { expirationTtl: KEEP_SECONDS });
  return new Response(null, { status: 204 });
}

async function getFeedback(request, env) {
  if (!env.FEEDBACK || !env.ADMIN_TOKEN) return json({ error: 'not_configured' }, 503);
  if (!safeEqual(request.headers.get('Authorization') || '', `Bearer ${env.ADMIN_TOKEN}`)) return json({ error: 'unauthorized' }, 401);

  const items = [];
  let cursor;
  do {
    const page = await env.FEEDBACK.list({ prefix: 'fb:', cursor, limit: 1000 });
    const values = await Promise.all(page.keys.map(k => env.FEEDBACK.get(k.name, 'json')));
    values.forEach(v => v && items.push(v));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && items.length < 5000);

  items.sort((a, b) => String(b.la).localeCompare(String(a.la)));
  return json({ count: items.length, items });
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ---------- Statistici anonime ---------- */
const EVENTS = new Set(['first', 'install', 'day', 'month']);
let tableReady = false;
async function metricsDb(env) {
  if (!env.METRICS) return null;
  if (!tableReady) {
    await env.METRICS.prepare('CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, ev TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, ev))').run();
    tableReady = true;
  }
  return env.METRICS;
}
const roDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

async function postPing(request, env, url) {
  // Doar de pe site-ul nostru.
  if (request.headers.get('Origin') !== url.origin) return json({ error: 'forbidden' }, 403);
  const raw = await request.text();
  if (raw.length > 200) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: 'bad_request' }, 400); }
  const evs = Array.isArray(body.e) ? [...new Set(body.e.filter(e => EVENTS.has(e)))] : [];
  if (!evs.length) return json({ error: 'bad_request' }, 400);
  const db = await metricsDb(env);
  if (!db) return json({ error: 'not_configured' }, 503);
  const day = roDay();
  const up = db.prepare('INSERT INTO counts (day, ev, n) VALUES (?1, ?2, 1) ON CONFLICT (day, ev) DO UPDATE SET n = n + 1');
  await db.batch(evs.map(e => up.bind(day, e)));
  return new Response(null, { status: 204 });
}

async function getMetrics(request, env) {
  if (!env.ADMIN_TOKEN) return json({ error: 'not_configured' }, 503);
  if (!safeEqual(request.headers.get('Authorization') || '', `Bearer ${env.ADMIN_TOKEN}`)) return json({ error: 'unauthorized' }, 401);
  const db = await metricsDb(env);
  if (!db) return json({ error: 'not_configured' }, 503);
  const totals = (await db.prepare("SELECT ev, SUM(n) AS n FROM counts WHERE ev IN ('first','install') GROUP BY ev").all()).results;
  const since = roDay(new Date(Date.now() - 400 * 864e5));
  const days = (await db.prepare('SELECT day, ev, n FROM counts WHERE day >= ?1 ORDER BY day').bind(since).all()).results;
  return json({ today: roDay(), totals, days });
}

/* ---------- Cercul de familie și prieteni ----------
   Se păstrează doar: numele cercului, porecla și emoji-ul fiecărui membru și 4 numere nesensibile
   (zile notate la rând, ținta de apă atinsă azi, minute de mișcare în săptămână, număr de medalii).
   Niciodată calorii, greutate sau mese. Cheia secretă a membrului se păstrează doar ca hash.
   Membrii inactivi 90 de zile se șterg automat; un cerc fără membri dispare. */
const EMOS = new Set(['🌿', '🍓', '🥑', '🍋', '🫐', '🥕', '🌸', '🐻', '🦊', '🐼', '🐢', '⭐']);
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_MEMBERS = 12;
let circleReady = false;
async function circleDb(env) {
  if (!env.METRICS) return null;
  if (!circleReady) {
    await env.METRICS.batch([
      env.METRICS.prepare('CREATE TABLE IF NOT EXISTS circles (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, owner TEXT NOT NULL, created INTEGER NOT NULL)'),
      env.METRICS.prepare('CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, cid TEXT NOT NULL, khash TEXT NOT NULL, nick TEXT NOT NULL, emo TEXT NOT NULL, stats TEXT NOT NULL DEFAULT \'{}\', joined INTEGER NOT NULL, updated INTEGER NOT NULL)'),
      env.METRICS.prepare('CREATE INDEX IF NOT EXISTS members_cid ON members (cid)')
    ]);
    circleReady = true;
  }
  return env.METRICS;
}
const rid = (n = 16) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => CODE_ABC[b % CODE_ABC.length]).join('');
async function sha256(t) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join(''); }
const cleanText = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi ? v : 0;
function cleanStats(s) {
  if (!s || typeof s !== 'object') return null;
  return { s: int(s.s, 0, 3650), w: s.w === 1 ? 1 : 0, m: int(s.m, 0, 10080), md: int(s.md, 0, 500), d: typeof s.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.d) ? s.d : '' };
}

async function handleCircle(action, request, env, url) {
  if (request.headers.get('Origin') !== url.origin) return json({ error: 'forbidden' }, 403);
  const raw = await request.text();
  if (raw.length > 1500) return json({ error: 'too_large' }, 413);
  let b;
  try { b = JSON.parse(raw); } catch { return json({ error: 'bad_request' }, 400); }
  const db = await circleDb(env);
  if (!db) return json({ error: 'not_configured' }, 503);
  const now = Date.now();

  if (action === 'create' || action === 'join') {
    const nick = cleanText(b.nick, 24), emo = EMOS.has(b.emo) ? b.emo : '🌿';
    if (!nick) return json({ error: 'nick' }, 400);
    let circle;
    if (action === 'create') {
      const name = cleanText(b.name, 30);
      if (!name) return json({ error: 'name' }, 400);
      circle = { id: rid(), name, code: newCode() };
    } else {
      const code = cleanText(b.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
      circle = await db.prepare('SELECT id, name, code FROM circles WHERE code = ?1').bind(code).first();
      if (!circle) return json({ error: 'code' }, 404);
      const n = await db.prepare('SELECT COUNT(*) AS n FROM members WHERE cid = ?1').bind(circle.id).first();
      if (n.n >= MAX_MEMBERS) return json({ error: 'full' }, 409);
    }
    const mid = rid(), key = rid(24);
    const stmts = [];
    if (action === 'create') stmts.push(db.prepare('INSERT INTO circles (id, code, name, owner, created) VALUES (?1, ?2, ?3, ?4, ?5)').bind(circle.id, circle.code, circle.name, mid, now));
    stmts.push(db.prepare('INSERT INTO members (id, cid, khash, nick, emo, stats, joined, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)').bind(mid, circle.id, await sha256(key), nick, emo, JSON.stringify(cleanStats(b.stats) || {}), now));
    await db.batch(stmts);
    return json({ cid: circle.id, mid, key, ...(await circleView(db, circle.id, mid)) });
  }

  // De aici, doar membri: cid + mid + cheia secretă.
  const cid = cleanText(b.cid, 40), mid = cleanText(b.mid, 40), key = typeof b.key === 'string' ? b.key.slice(0, 80) : '';
  const me = await db.prepare('SELECT id, khash FROM members WHERE id = ?1 AND cid = ?2').bind(mid, cid).first();
  if (!me || !safeEqual(me.khash, await sha256(key))) return json({ error: 'gone' }, 404);

  if (action === 'view') {
    const st = cleanStats(b.stats);
    if (st) await db.prepare('UPDATE members SET stats = ?1, updated = ?2 WHERE id = ?3').bind(JSON.stringify(st), now, mid).run();
    else await db.prepare('UPDATE members SET updated = ?1 WHERE id = ?2').bind(now, mid).run();
    return json(await circleView(db, cid, mid));
  }
  if (action === 'leave') {
    const owner = await db.prepare('SELECT owner FROM circles WHERE id = ?1').bind(cid).first();
    const target = b.target && owner && owner.owner === mid ? cleanText(b.target, 40) : mid;
    await db.prepare('DELETE FROM members WHERE id = ?1 AND cid = ?2').bind(target, cid).run();
    const left = await db.prepare('SELECT id FROM members WHERE cid = ?1 ORDER BY joined LIMIT 1').bind(cid).first();
    if (!left) await db.prepare('DELETE FROM circles WHERE id = ?1').bind(cid).run();
    else if (owner && owner.owner === target) await db.prepare('UPDATE circles SET owner = ?1 WHERE id = ?2').bind(left.id, cid).run();
    return target === mid ? new Response(null, { status: 204 }) : json(await circleView(db, cid, mid));
  }
  if (action === 'code') {
    const owner = await db.prepare('SELECT owner FROM circles WHERE id = ?1').bind(cid).first();
    if (!owner || owner.owner !== mid) return json({ error: 'forbidden' }, 403);
    await db.prepare('UPDATE circles SET code = ?1 WHERE id = ?2').bind(newCode(), cid).run();
    return json(await circleView(db, cid, mid));
  }
  return json({ error: 'not_found' }, 404);
}

async function circleView(db, cid, mid) {
  const c = await db.prepare('SELECT name, code, owner FROM circles WHERE id = ?1').bind(cid).first();
  const rows = (await db.prepare('SELECT id, nick, emo, stats, updated FROM members WHERE cid = ?1 ORDER BY joined').bind(cid).all()).results;
  return {
    name: c.name, code: c.code, owner: c.owner === mid,
    members: rows.map(r => ({ id: r.id, me: r.id === mid, owner: r.id === c.owner, nick: r.nick, emo: r.emo, stats: JSON.parse(r.stats || '{}'), updated: r.updated }))
  };
}

async function circleCleanup(env, now) {
  // O dată pe zi, în jurul orei 03:00 UTC.
  if (now.getUTCHours() !== 3 || now.getUTCMinutes() >= 10 || !env.METRICS) return;
  const db = await circleDb(env);
  await db.batch([
    db.prepare('DELETE FROM members WHERE updated < ?1').bind(now.getTime() - 90 * 864e5),
    db.prepare('DELETE FROM circles WHERE id NOT IN (SELECT DISTINCT cid FROM members)')
  ]);
}
