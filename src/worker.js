/* Clear Kalo – Worker.
   Servește aplicația din folderul public/ și primește feedbackul anonim la /api/feedback.
   Feedbackul are nevoie de:
     - spațiul KV legat ca FEEDBACK (în wrangler.jsonc)
     - secretul ADMIN_TOKEN (parola pentru /admin.html), setat din Cloudflare → Settings → Variables and Secrets
   Nu salvăm adresa IP, numele sau e-mailul: doar textul, tipul, ideile bifate, limba și data. */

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
    return env.ASSETS.fetch(request);
  }
};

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
