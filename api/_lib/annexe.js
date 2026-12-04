// Liaison sécurisée du siège (emanprod.com) vers l'annexe (annexe.emanprod.com).
//
// Principe : les deux sites restent séparés (bases, stockages, comptes, secrets). Le siège appelle
// UNE adresse de l'annexe, /api/v1/siege, en HTTPS, et signe chaque appel avec sa clé PRIVÉE
// Ed25519, qui ne quitte jamais le serveur du siège. L'annexe ne connaît que la clé PUBLIQUE.
//
// Chaque appel porte, dans le contenu signé :
//   - l'opération demandée et ses paramètres ;
//   - l'administrateur du siège qui agit (identifiant, nom, heure de sa dernière validation
//     Google Authenticator) : l'annexe l'inscrit dans SON journal comme « Siège — <nom> », jamais
//     comme un membre de l'annexe.
// En-têtes : identifiant de clé, horodatage (±5 min), nonce à usage unique (rejeu refusé), signature.
// Message signé :  EMANPROD-SIEGE-V1 \n méthode \n chemin \n clé \n horodatage \n nonce \n sha256(contenu)
//
// Annexe indisponible : erreur claire, AUCUNE donnée inventée ni mise en cache.
import { createPrivateKey, createPublicKey, sign, randomBytes, createHash } from 'node:crypto';
import { HttpError } from './http.js';
import { query } from './db.js';

export const SIEGE_PATH = '/api/v1/siege';
const sha256hex = (s) => createHash('sha256').update(s).digest('hex');
const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** Opérations connues, et celles qui modifient l'annexe (Google Authenticator récent exigé). */
export const ANNEXE_OPS = {
  status: { write: false },
  'orders.list': { write: false },
  'order.get': { write: false },
  'members.list': { write: false },
  'audit.list': { write: false },
  'member.set_status': { write: true },
};

/** Clé privée : PEM (\n échappés acceptés) ou DER PKCS#8 en base64 sur une ligne. Ed25519 uniquement. */
function parsePrivateKey(raw) {
  const text = String(raw || '').trim().replace(/\\n/g, '\n');
  const key = text.includes('BEGIN') ? createPrivateKey(text) : createPrivateKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('type');
  return key;
}

/** Configuration de la liaison ; jamais aucune valeur secrète dans `problems`. */
export function annexeConfig(env = process.env) {
  const names = ['ANNEXE_API_URL', 'ANNEXE_API_KEY_ID', 'ANNEXE_API_PRIVATE_KEY'];
  const present = names.filter((k) => String(env[k] || '').trim());
  // L'adresse seule (valeur d'exemple) ne compte pas : la liaison commence avec la clé.
  if (!present.some((k) => k !== 'ANNEXE_API_URL')) return { config: null, state: 'non_configure', problems: [] };
  const problems = names.filter((k) => !present.includes(k)).map((k) => `${k} manquant`);
  let url = null;
  try {
    const u = new URL(String(env.ANNEXE_API_URL || '').trim());
    const local = ['127.0.0.1', 'localhost'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(local && !env.VERCEL)) problems.push('ANNEXE_API_URL doit commencer par https://');
    else if (u.pathname !== '/' || u.search || u.username) problems.push('ANNEXE_API_URL : adresse du site seule (ex. https://annexe.emanprod.com)');
    else url = u.origin;
  } catch {
    if (present.includes('ANNEXE_API_URL')) problems.push('ANNEXE_API_URL invalide');
  }
  if (env.ANNEXE_API_KEY_ID && !/^[a-z0-9-]{3,40}$/.test(env.ANNEXE_API_KEY_ID.trim())) problems.push('ANNEXE_API_KEY_ID : lettres minuscules, chiffres et tirets');
  let privateKey = null;
  if (env.ANNEXE_API_PRIVATE_KEY) {
    try { privateKey = parsePrivateKey(env.ANNEXE_API_PRIVATE_KEY); } catch { problems.push('ANNEXE_API_PRIVATE_KEY illisible (clé privée Ed25519 attendue, générée par npm run annexe:keys)'); }
  }
  const timeout = Math.min(Math.max(Number(env.ANNEXE_API_TIMEOUT) || 10000, 2000), 30000);
  if (problems.length) return { config: null, state: 'invalide', problems };
  return {
    config: { url, keyId: env.ANNEXE_API_KEY_ID.trim(), privateKey, timeout, publicKey: createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }) },
    state: 'configure',
    problems: [],
  };
}

/** En-têtes signés pour un contenu donné (exporté pour les tests et l'outil de vérification). */
export function signedHeaders(cfg, payload, { method = 'POST', path = SIEGE_PATH, now = Date.now(), nonce = b64url(randomBytes(24)) } = {}) {
  const ts = String(Math.floor(now / 1000));
  const message = ['EMANPROD-SIEGE-V1', method, path, cfg.keyId, ts, nonce, sha256hex(payload)].join('\n');
  return {
    'X-Siege-Key-Id': cfg.keyId,
    'X-Siege-Timestamp': ts,
    'X-Siege-Nonce': nonce,
    'X-Siege-Signature': b64url(sign(null, Buffer.from(message), cfg.privateKey)),
  };
}

/** Qui agit, tel que l'annexe l'inscrira dans son journal. Jamais l'e-mail complet ni de secret. */
function actingAdmin(user) {
  return {
    id: user.id,
    label: String(user.full_name || user.public_name || 'Administrateur').slice(0, 80),
    role: user.role,
    mfa_at: user.mfa_verified_at ? new Date(user.mfa_verified_at).toISOString() : null,
  };
}

const clean = (s) => String(s || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 240);

async function record(user, op, target, nonce, status, ok, error) {
  await query('insert into annexe_calls (actor_id, action, target, nonce, status, ok, error) values ($1, $2, $3, $4, $5, $6, $7) returning id',
    [user?.id || null, op, target ? String(target).slice(0, 120) : null, nonce, status, ok, error ? clean(error).slice(0, 300) : null]).catch(() => {});
}

/**
 * Appel signé à l'annexe au nom d'un administrateur du siège.
 * Contrôles côté siège : administrateur réel, Google Authenticator activé, et récent (10 min) pour
 * une modification. L'annexe refait ses propres contrôles (signature, horodatage, nonce, droits).
 */
export async function callAnnexe(user, op, params = {}, { env = process.env, fetchImpl = (...a) => fetch(...a), target = null } = {}) {
  if (!ANNEXE_OPS[op]) throw new HttpError(400, 'Opération inconnue.');
  if (user?.role !== 'admin') throw new HttpError(403, 'Réservé aux administrateurs du siège.');
  const { config: cfg, state } = annexeConfig(env);
  if (!cfg) throw new HttpError(503, state === 'non_configure' ? 'La liaison avec l’annexe n’est pas configurée.' : 'La liaison avec l’annexe est mal configurée (voir Sécurité > Annexe).');
  if (ANNEXE_OPS[op].write) {
    if (!user.mfa_enabled) throw new HttpError(403, 'Activez Google Authenticator pour modifier l’annexe.');
    const at = user.mfa_verified_at ? Date.parse(user.mfa_verified_at) : 0;
    if (Date.now() - at > 10 * 60000) {
      const err = new HttpError(403, 'Action sensible : confirmez avec le code de Google Authenticator.');
      err.code = 'mfa_step_up';
      throw err;
    }
  }
  const payload = JSON.stringify({ op, params, actor: actingAdmin(user), requested_at: new Date().toISOString() });
  const headers = signedHeaders(cfg, payload);
  const nonce = headers['X-Siege-Nonce'];
  let r;
  try {
    r = await fetchImpl(cfg.url + SIEGE_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify({ payload }),
      redirect: 'error', // jamais de redirection : la signature n'est valable que pour l'annexe
      signal: AbortSignal.timeout(cfg.timeout),
    });
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    await record(user, op, target, nonce, null, false, timeout ? 'délai dépassé' : 'injoignable');
    throw new HttpError(503, timeout ? 'L’annexe ne répond pas (délai dépassé). Aucune donnée n’est affichée.' : 'L’annexe est injoignable pour le moment. Aucune donnée n’est affichée.');
  }
  const text = await r.text().catch(() => '');
  if (text.length > 1_000_000) {
    await record(user, op, target, nonce, r.status, false, 'réponse trop volumineuse');
    throw new HttpError(502, 'Réponse de l’annexe trop volumineuse.');
  }
  let data = null;
  try { data = JSON.parse(text); } catch { /* réponse non JSON */ }
  if (r.ok && data && typeof data === 'object') {
    await record(user, op, target, nonce, r.status, true, null);
    return data.result ?? data;
  }
  const message = clean(data?.error) || `réponse ${r.status}`;
  await record(user, op, target, nonce, r.status, false, message);
  if (r.status === 401) throw new HttpError(502, 'L’annexe a refusé la signature du siège : vérifiez les clés de la liaison.');
  if (r.status === 403 && data?.code === 'mfa_step_up') {
    const err = new HttpError(403, 'Action sensible : confirmez avec le code de Google Authenticator.');
    err.code = 'mfa_step_up';
    throw err;
  }
  if ([400, 403, 404, 409, 422, 429].includes(r.status)) throw new HttpError(r.status, `Annexe : ${message}`);
  throw new HttpError(503, 'L’annexe est indisponible pour le moment. Aucune donnée n’est affichée.');
}

/** État de la liaison pour l'écran Sécurité : configuration (sans secret) et derniers appels. */
export async function annexeLinkStatus(env = process.env) {
  const { config: cfg, state, problems } = annexeConfig(env);
  const calls = await query(`select c.action, c.target, c.status, c.ok, c.error, c.created_at, u.full_name as actor_name
                               from annexe_calls c left join users u on u.id = c.actor_id order by c.created_at desc limit 20`);
  return {
    state,
    problems,
    url: cfg?.url || null,
    key_id: cfg?.keyId || null,
    // Clé PUBLIQUE seulement : c'est elle qu'on reporte dans SIEGE_PUBLIC_KEY sur l'annexe.
    public_key: cfg ? cfg.publicKey.replace(/\n/g, '\\n') : null,
    timeout_ms: cfg?.timeout || null,
    calls,
  };
}
