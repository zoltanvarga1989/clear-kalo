// Clear Kalo – generează paginile publice de calorii (/calorii/...), sitemap.xml și robots.txt
// din aceleași date pe care le folosește aplicația (RAW și REST din public/index.html).
// Rulare: node tools/build-seo.mjs   (după orice schimbare în listele de alimente sau restaurante)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PUB = path.join(ROOT, 'public');
const OUT = path.join(PUB, 'calorii');
const SITE = 'https://clearkalo.ro';
const TODAY = new Date().toISOString().slice(0, 10);
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');

/* ── datele din aplicație ── */
const a = html.indexOf('const RAW=[') + 'const RAW=['.length, b = html.indexOf('\n];', a);
const groups = []; let g = null;
for (const line of html.slice(a, b).split('\n')) {
  const s = line.trim(); if (!s) continue;
  const m = s.match(/^\/\*\s*(.+?)\s*\*\/$/);
  if (m) { const [label, note] = m[1].split(/\s+—\s+/); g = { label: cap(label), note: note || '', est: /estimativ|orientativ|medii/i.test(m[1]), items: [] }; groups.push(g); continue; }
  const arr = vm.runInNewContext('[' + s.replace(/,$/, '') + ']');
  for (const [n, k, p, c, f, cat, u, liq] of arr) g.items.push({ n, k, p, c, f, cat, u, liq: !!liq });
}
// Grupăm după categoria din aplicație (secțiunile din cod nu sunt mereu în ordine).
const CATL = { p: 'Pâine, paste, pizza și patiserie', l: 'Lactate, brânzeturi și ouă', c: 'Carne, pește și fructe de mare', v: 'Legume și mâncăruri gătite', f: 'Fructe și nuci', d: 'Dulciuri, gustări și sosuri', b: 'Băuturi', a: 'Alcool și cocktailuri', o: 'Altele' };
const FOODS = groups.flatMap(x => x.items.map(f => ({ ...f, est: x.est, note: x.note })));
const cats = {}; for (const f of FOODS) { (cats[f.cat] ||= { label: CATL[f.cat] || 'Altele', items: [] }).items.push(f); f.group = cats[f.cat]; }
groups.length = 0; for (const c of Object.keys(CATL)) if (cats[c]) groups.push(cats[c]);
const rl = html.split('\n').find(l => l.startsWith('const REST='));
const REST = JSON.parse(rl.slice('const REST='.length, rl.lastIndexOf(';')));
const RCAT = {}; for (const m of html.matchAll(/"rcat_([a-z]+)": "([^"]*)"/g)) if (!RCAT[m[1]]) RCAT[m[1]] = m[2];

/* ── ajutoare ── */
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });
const k0 = x => nf0.format(Math.round(x));
const g1 = x => nf1.format(Math.round(x * 10) / 10);
const used = new Set(['restaurante']);
function slug(s) {
  let base = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' si ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70).replace(/-$/, '');
  let x = base, i = 2; while (used.has(x)) x = base + '-' + i++;
  used.add(x); return x;
}
const RSLUG = { mcd: 'mcdonalds', kfc: 'kfc', trc: 'taverna-racilor', vcm: 'vacamuuu', stp: 'stadio-park', ccb: 'caru-cu-bere' };
for (const r of REST) { r.slug = RSLUG[r.id] || slug(r.n); used.add(r.slug); }
for (const f of FOODS) f.slug = slug(f.n);
const MONTHS = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'];
const month = d => { const [y, m] = d.split('-'); return MONTHS[+m - 1] + ' ' + y; };

/* ── machetă ── */
function page({ url, title, desc, h1, crumbs, body, jsonld = [] }) {
  const ld = [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map(([n, u], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: SITE + u })) }, ...jsonld];
  return `<!DOCTYPE html>
<html lang="ro">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Clear Kalo">
<meta property="og:locale" content="ro_RO">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${SITE}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#f7f5ef">
<link rel="icon" type="image/png" href="/icons/favicon-48.png">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="stylesheet" href="/calorii/style.css">
<script type="application/ld+json">${JSON.stringify(ld.length > 1 ? ld : ld[0]).replace(/</g, '\\u003c')}</script>
</head>
<body>
<header class="top"><a class="logo" href="/"><img src="/icons/icon-192.png" alt="" width="32" height="32">Clear Kalo</a><a class="open" href="/">Deschide aplicația</a></header>
<main class="wrap">
<nav class="crumbs" aria-label="Navigare">${crumbs.map(([n, u], i) => i < crumbs.length - 1 ? `<a href="${u}">${esc(n)}</a>` : `<span aria-current="page">${esc(n)}</span>`).join('<span aria-hidden="true"> › </span>')}</nav>
<h1>${esc(h1)}</h1>
${body}
${cta()}
</main>
<footer class="foot"><div class="wrap"><p><a href="/calorii/">Tabel de calorii</a> · <a href="/calorii/restaurante/">Restaurante</a> · <a href="/privacy.html">Confidențialitate</a> · <a href="/terms.html">Termeni</a></p><p>Valorile sunt orientative și pot varia după rețetă, producător și gramaj. Nu înlocuiesc sfatul unui medic sau nutriționist.</p></div></footer>
</body>
</html>
`;
}
const cta = () => `<aside class="cta"><h2>Notează-l în Clear Kalo</h2><p>Numeri caloriile în câteva atingeri, fără reclame, fără cont și fără e-mail. Jurnalul stă doar pe telefonul tău. Primele 6 luni sunt gratuite.</p><a class="btn" href="/">Notează în Clear Kalo</a></aside>`;

const unitLbl = u => `1 ${u[0]}`;
function macroBars(f) {
  const e = f.p * 4 + f.c * 4 + f.f * 9 || 1;
  const pc = x => Math.round(x / e * 100);
  return `<div class="mac" role="img" aria-label="Energia vine ${pc(f.p * 4)}% din proteine, ${pc(f.c * 4)}% din carbohidrați și ${pc(f.f * 9)}% din grăsimi"><span class="mp" style="width:${pc(f.p * 4)}%"></span><span class="mc" style="width:${pc(f.c * 4)}%"></span><span class="mf" style="width:${pc(f.f * 9)}%"></span></div>
<ul class="legend"><li><i class="mp"></i>Proteine ${pc(f.p * 4)}%</li><li><i class="mc"></i>Carbohidrați ${pc(f.c * 4)}%</li><li><i class="mf"></i>Grăsimi ${pc(f.f * 9)}%</li></ul>`;
}

/* ── pagina unui aliment ── */
function foodPage(f) {
  const uu = f.liq ? 'ml' : 'g';
  const por = f.u.map(u => ({ l: unitLbl(u), g: u[2], k: f.k * u[2] / 100, p: f.p * u[2] / 100, c: f.c * u[2] / 100, fa: f.f * u[2] / 100 }));
  const first = por[0];
  const lead = `<p class="lead"><b>${esc(f.n)}</b> are <b class="num">${k0(f.k)} kcal la 100 ${uu}</b>${first ? `, iar ${esc(first.l)} (${k0(first.g)} ${uu}) are <b class="num">${k0(first.k)} kcal</b>` : ''}.</p>`;
  const rows = [{ l: `100 ${uu}`, g: 100, k: f.k, p: f.p, c: f.c, fa: f.f }, ...por];
  const table = `<table><caption>Calorii și macronutrienți</caption><thead><tr><th scope="col">Cantitate</th><th scope="col">kcal</th><th scope="col">Proteine</th><th scope="col">Carbo&shy;hidrați</th><th scope="col">Grăsimi</th></tr></thead><tbody>${rows.map(r => `<tr><th scope="row">${esc(r.l)}${r.g !== 100 || r.l !== `100 ${uu}` ? ` <small>${k0(r.g)} ${uu}</small>` : ''}</th><td class="num"><b>${k0(r.k)}</b></td><td class="num">${g1(r.p)} g</td><td class="num">${g1(r.c)} g</td><td class="num">${g1(r.fa)} g</td></tr>`).join('')}</tbody></table>`;
  const sims = f.group.items.filter(x => x !== f).sort((x, y) => Math.abs(x.k - f.k) - Math.abs(y.k - f.k)).slice(0, 8);
  const simHtml = sims.length ? `<h2>Alimente asemănătoare</h2><ul class="links">${sims.map(x => `<li><a href="/calorii/${x.slug}/">${esc(x.n)}</a><span class="num">${k0(x.k)} kcal</span></li>`).join('')}</ul>` : '';
  const note = f.est ? `<p class="note">Valori medii estimate. Rețetele și produsele diferă, așa că cifrele exacte pot varia.</p>` : `<p class="note">Valori medii de referință pentru produsul obișnuit. Eticheta produsului pe care îl cumperi poate arăta cifre puțin diferite.</p>`;
  const portionTxt = first ? ` ${cap(first.l)} (${k0(first.g)} ${uu}) are ${k0(first.k)} kcal.` : '';
  return page({
    url: `/calorii/${f.slug}/`,
    title: `${f.n}: calorii și valori nutriționale (${k0(f.k)} kcal/100 ${uu}) | Clear Kalo`,
    desc: `${f.n} are ${k0(f.k)} kcal, ${g1(f.p)} g proteine, ${g1(f.c)} g carbohidrați și ${g1(f.f)} g grăsimi la 100 ${uu}.${portionTxt} Notează-l gratuit în Clear Kalo.`,
    h1: `${f.n}: calorii și valori nutriționale`,
    crumbs: [['Clear Kalo', '/'], ['Tabel de calorii', '/calorii/'], [f.group.label, `/calorii/#${slugG(f.group)}`], [f.n, `/calorii/${f.slug}/`]],
    body: `${lead}\n${table}\n${f.p + f.c + f.f > 0.5 ? `<h2>De unde vin caloriile</h2>\n${macroBars(f)}\n` : ''}${note}\n${simHtml}`
  });
}
function slugG(gr) { return gr._s || (gr._s = gr.label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')); }

/* ── pagina unui restaurant ── */
function restPage(r) {
  const cats = []; const byC = {};
  for (const it of r.i) { const c = it[1]; if (!byC[c]) { byC[c] = []; cats.push(c); } byC[c].push(it); }
  const anyEst = r.i.some(it => it[8]);
  const src = r.est === 2
    ? `<p class="note warn">Restaurantul nu publică valori nutriționale. Cifrele de mai jos sunt <b>estimate de Clear Kalo</b> după descrierea și gramajul din <a href="${esc(r.src)}" rel="nofollow noopener">meniul publicat</a> (${month(r.d)}). Folosește-le ca orientare.</p>`
    : r.est === 1
      ? `<p class="note">Caloriile și gramajele sunt cele publicate de ${esc(r.n)} în <a href="${esc(r.src)}" rel="nofollow noopener">informațiile nutriționale oficiale</a> (${month(r.d)}). Proteinele, carbohidrații și grăsimile sunt estimate de noi.</p>`
      : `<p class="note">Valori oficiale publicate de ${esc(r.n)} pe <a href="${esc(r.src)}" rel="nofollow noopener">site-ul propriu</a>, verificate în ${month(r.d)}.${anyEst ? ' Unde vezi <sup>*</sup>, macronutrienții sunt estimați de noi.' : ''}</p>`;
  const tbl = cats.map(c => `<h2 id="${c}">${esc(RCAT[c] || c)}</h2><table><thead><tr><th scope="col">Produs</th><th scope="col">kcal</th><th scope="col">P</th><th scope="col">C</th><th scope="col">G</th></tr></thead><tbody>${byC[c].map(([n, , gr, k, p, cc, f, liq, es]) => `<tr><th scope="row">${esc(n)}${es && r.est !== 2 && r.est !== 1 ? '<sup>*</sup>' : ''} <small>${k0(gr)} ${liq ? 'ml' : 'g'}</small></th><td class="num"><b>${k0(k)}</b></td><td class="num">${g1(p)}</td><td class="num">${g1(cc)}</td><td class="num">${g1(f)}</td></tr>`).join('')}</tbody></table>`).join('\n');
  const top = [...r.i].sort((x, y) => y[3] - x[3]);
  const lo = [...r.i].filter(x => !x[7] && x[3] > 50 && !['sau', 'drk', 'cof'].includes(x[1])).sort((x, y) => x[3] - y[3]).slice(0, 3);
  const lead = `<p class="lead">Meniul ${esc(r.n)} are <b>${r.i.length} produse</b> în Clear Kalo. Cel mai bogat în calorii este <b>${esc(top[0][0])}</b> (${k0(top[0][3])} kcal), iar printre cele mai ușoare sunt ${lo.map(x => `${esc(x[0])} (${k0(x[3])} kcal)`).join(', ')}.</p>`;
  const others = REST.filter(x => x !== r).map(x => `<li><a href="/calorii/${x.slug}/">${esc(x.n)}</a><span>${x.t === 'ff' ? 'fast-food' : 'restaurant'}</span></li>`).join('');
  return page({
    url: `/calorii/${r.slug}/`,
    title: `Calorii ${r.n}: tot meniul, cu kcal și macronutrienți | Clear Kalo`,
    desc: `Câte calorii au produsele ${r.n}: ${r.i.length} produse cu kcal, proteine, carbohidrați și grăsimi${r.est === 2 ? ' (valori estimate)' : ''}. De exemplu, ${top[0][0]} are ${k0(top[0][3])} kcal.`,
    h1: `Calorii ${r.n}`,
    crumbs: [['Clear Kalo', '/'], ['Tabel de calorii', '/calorii/'], ['Restaurante', '/calorii/restaurante/'], [r.n, `/calorii/${r.slug}/`]],
    body: `${lead}\n${src}\n<p class="legend-t">P = proteine, C = carbohidrați, G = grăsimi, în grame, pentru porția din dreptul fiecărui produs.</p>\n${tbl}\n<h2>Alte restaurante</h2><ul class="links">${others}</ul>`
  });
}

/* ── paginile de listă ── */
function restIndex() {
  const li = x => `<li><a href="/calorii/${x.slug}/">${esc(x.n)}</a><span>${x.i.length} produse${x.est === 2 ? ' · estimate' : ''}</span></li>`;
  return page({
    url: '/calorii/restaurante/',
    title: 'Calorii la restaurant și fast-food: McDonald’s, KFC și restaurante din București | Clear Kalo',
    desc: `Caloriile și macronutrienții pentru ${REST.reduce((s, r) => s + r.i.length, 0)} produse de la ${REST.map(r => r.n).join(', ')}.`,
    h1: 'Calorii la restaurant',
    crumbs: [['Clear Kalo', '/'], ['Tabel de calorii', '/calorii/'], ['Restaurante', '/calorii/restaurante/']],
    body: `<p class="lead">Meniurile complete, cu kcal, proteine, carbohidrați și grăsimi pentru fiecare produs. Le găsești și în aplicație, la Mese → Restaurante, ca să le notezi dintr-o atingere.</p>
<h2>Fast-food</h2><ul class="links">${REST.filter(r => r.t === 'ff').map(li).join('')}</ul>
<h2>Restaurante în București</h2><ul class="links">${REST.filter(r => r.t !== 'ff').map(li).join('')}</ul>`
  });
}
function hub() {
  const body = `<p class="lead">Caloriile, proteinele, carbohidrații și grăsimile pentru <b>${FOODS.length} alimente</b> și <b>${REST.reduce((s, r) => s + r.i.length, 0)} produse de restaurant</b>. Aceleași valori pe care le folosește aplicația Clear Kalo.</p>
<label class="find"><span>Caută un aliment</span><input id="q" type="search" placeholder="de exemplu: papanași, banană, latte" autocomplete="off"></label>
<p id="none" class="note" hidden>Nu am găsit nimic. Încearcă alt cuvânt.</p>
<h2 id="restaurante">Restaurante și fast-food</h2><ul class="links">${REST.map(r => `<li data-n="${esc(norm(r.n))}"><a href="/calorii/${r.slug}/">${esc(r.n)}</a><span>${r.i.length} produse</span></li>`).join('')}</ul>
${groups.map(gr => `<section data-g><h2 id="${slugG(gr)}">${esc(gr.label)}</h2><ul class="links">${gr.items.map(f => `<li data-n="${esc(norm(f.n))}"><a href="/calorii/${f.slug}/">${esc(f.n)}</a><span class="num">${k0(f.k)} kcal/100 ${f.liq ? 'ml' : 'g'}</span></li>`).join('')}</ul></section>`).join('\n')}
<script>
(function(){var q=document.getElementById('q'),none=document.getElementById('none');
function n(s){return s.normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase()}
q.addEventListener('input',function(){var v=n(q.value.trim()),hits=0;
document.querySelectorAll('li[data-n]').forEach(function(li){var ok=!v||li.dataset.n.indexOf(v)>-1;li.hidden=!ok;if(ok)hits++});
document.querySelectorAll('section[data-g]').forEach(function(s){s.hidden=!s.querySelector('li:not([hidden])')});
none.hidden=hits>0})})();
</script>`;
  return page({
    url: '/calorii/',
    title: 'Tabel de calorii: kcal și macronutrienți pentru alimente și restaurante | Clear Kalo',
    desc: `Câte calorii au alimentele: tabel cu kcal, proteine, carbohidrați și grăsimi pentru ${FOODS.length} alimente și meniurile McDonald’s, KFC și restaurante din București.`,
    h1: 'Tabel de calorii',
    crumbs: [['Clear Kalo', '/'], ['Tabel de calorii', '/calorii/']],
    body
  });
}
function norm(s) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

/* ── scriere ── */
fs.rmSync(OUT, { recursive: true, force: true });
const write = (rel, s) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'tools', 'seo-style.css'), path.join(OUT, 'style.css'));
write('index.html', hub());
write('restaurante/index.html', restIndex());
for (const r of REST) write(`${r.slug}/index.html`, restPage(r));
for (const f of FOODS) write(`${f.slug}/index.html`, foodPage(f));

const urls = ['/', '/calorii/', '/calorii/restaurante/', ...REST.map(r => `/calorii/${r.slug}/`), ...FOODS.map(f => `/calorii/${f.slug}/`), '/privacy.html', '/terms.html'];
fs.writeFileSync(path.join(PUB, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${SITE}${u}</loc><lastmod>${TODAY}</lastmod></url>`).join('\n')}\n</urlset>\n`);
fs.writeFileSync(path.join(PUB, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin.html\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`${FOODS.length} alimente, ${REST.length} restaurante, ${urls.length} adrese în sitemap`);
