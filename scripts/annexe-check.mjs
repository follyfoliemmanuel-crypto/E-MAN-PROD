// Vérification RÉELLE de la liaison siège → annexe (à lancer après avoir rempli .env) :
//   npm run annexe:check
// 1. appel signé « status » : l'annexe doit l'accepter ;
// 2. le même appel rejoué : l'annexe doit le refuser (nonce déjà utilisé) ;
// 3. un appel à la signature modifiée : refusé ;
// 4. un appel trop ancien (10 min) : refusé.
// Lecture seule. Aucune clé n'est affichée. L'annexe inscrit ces appels dans son journal.
import { loadEnv } from './lib/env.mjs';

loadEnv();
const { annexeConfig, signedHeaders, SIEGE_PATH } = await import('../api/_lib/annexe.js');
const { config: cfg, problems, state } = annexeConfig();
if (!cfg) { console.error(`✖ Liaison ${state === 'non_configure' ? 'non configurée' : 'mal configurée'} ${problems.join(', ')}`); process.exit(1); }
let ok = 0;
let ko = 0;
const step = (c, label, hint = '') => { if (c) { ok += 1; console.log('  ✔ ' + label); } else { ko += 1; console.log('  ✖ ' + label + (hint ? `\n      → ${hint}` : '')); } };
const payload = JSON.stringify({ op: 'status', params: {}, actor: { id: '00000000-0000-4000-8000-000000000000', label: 'Vérification (npm run annexe:check)', role: 'admin', mfa_at: null }, requested_at: new Date().toISOString() });
const post = async (headers) => {
  try {
    const r = await fetch(cfg.url + SIEGE_PATH, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(cfg.timeout), headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ payload }) });
    return { status: r.status, data: await r.json().catch(() => null) };
  } catch (e) { return { status: 0, error: e.name }; }
};
console.log(`Annexe : ${cfg.url} — clé ${cfg.keyId}\n`);
const h = signedHeaders(cfg, payload);
const a = await post(h);
step(a.status === 200 && a.data?.result?.version, `appel signé accepté (${a.status || a.error}) — annexe ${a.data?.result?.version || '?'}`,
  a.status === 401 ? 'SIEGE_PUBLIC_KEY / SIEGE_KEY_ID de l’annexe ne correspondent pas à cette clé' : a.status === 503 ? 'liaison non configurée côté annexe, ou base indisponible' : 'adresse ANNEXE_API_URL, déploiement de l’annexe');
const b = await post(h);
step(b.status === 401, `rejeu refusé (${b.status || b.error})`);
const c = await post({ ...signedHeaders(cfg, payload), 'X-Siege-Signature': 'A'.repeat(86) });
step(c.status === 401, `signature modifiée refusée (${c.status || c.error})`);
const d = await post(signedHeaders(cfg, payload, { now: Date.now() - 10 * 60000 }));
step(d.status === 401, `appel trop ancien refusé (${d.status || d.error})`);
console.log(`\n${ok} contrôle(s) réussi(s), ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
