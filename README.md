# Clear Kalo – versiunea web (Cloudflare Workers)

Aplicație web instalabilă (PWA) pentru notarea caloriilor. Fără conturi, fără reclame; jurnalul stă doar pe telefonul utilizatorului.

| Fișier / folder | Rol |
|---|---|
| `public/` | Aplicația: `index.html`, paginile legale, `admin.html`, iconițe, fonturi, modul offline (`sw.js`) |
| `src/worker.js` | Servește aplicația și primește feedbackul anonim la `/api/feedback` |
| `wrangler.jsonc` | Configurarea Cloudflare. **Pasul 5:** activezi rândul cu `kv_namespaces` și pui ID-ul KV |

- La fiecare actualizare, schimbă `VERSION` din `public/sw.js` (ex. `ck-v2`).
- Completează câmpurile galbene „COMPLETEAZĂ” din `public/privacy.html` și `public/terms.html`.
- Secretul `ADMIN_TOKEN` (parola pentru `/admin.html`) se setează în Cloudflare → Settings → Variables and Secrets.
