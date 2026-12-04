// Stockage Backblaze B2 du siège (API compatible S3, bucket privé EMANPROD).
//
// Deux clés distinctes, toutes deux limitées au bucket, jamais envoyées au navigateur :
//   « signature » (B2_SIGNER_*)  lecture + écriture : sert UNIQUEMENT à signer les adresses temporaires
//                                d'envoi (PUT) et de lecture (GET) d'UN objet, valables quelques minutes ;
//   « gestion »   (B2_MANAGER_*) liste + lecture + suppression : vérification après envoi, relecture,
//                                suppression de toutes les versions, liste. Appels serveur seulement.
//
// Le bucket garde toutes les versions (« Keep all versions ») : une suppression « par nom » ne ferait
// que masquer l'objet, qui resterait stocké et facturé. La suppression efface donc CHAQUE version
// (et chaque marqueur), puis vérifie qu'il n'en reste aucune.
//
// La signature AWS SigV4 est celle déjà utilisée pour l'ancien stockage S3 (vérifiée contre
// l'exemple officiel AWS) : aucune dépendance.
import { presignUrl, enc, contentDisposition } from './s3.js';

const KEYS = ['B2_ENDPOINT', 'B2_REGION', 'B2_BUCKET', 'B2_SIGNER_KEY_ID', 'B2_SIGNER_KEY', 'B2_MANAGER_KEY_ID', 'B2_MANAGER_KEY'];

/** Usages qui vont sur B2 quand il est configuré : fichiers métier privés. Photos publiques, avatars
 *  et messagerie restent sur Cloudinary (transformations, aperçus allégés). */
export const B2_DEFAULT_PURPOSES = ['quote', 'order', 'enrollment', 'session'];
const B2_ALLOWED_PURPOSES = ['quote', 'order', 'enrollment', 'session', 'message', 'avatar'];

/** Lit les variables B2_* : config null si incomplète ; aucune valeur secrète dans `missing`. */
export function b2Config(env = process.env) {
  const missing = KEYS.filter((k) => !String(env[k] || '').trim());
  // « commencé » seulement si une clé est saisie (adresse, région et bucket ont des valeurs d'exemple).
  const started = KEYS.slice(3).some((k) => String(env[k] || '').trim());
  if (missing.length) return { config: null, missing, any: started };
  const endpoint = env.B2_ENDPOINT.trim().replace(/\/$/, '');
  const problems = [];
  if (!/^https:\/\//.test(endpoint) && (env.VERCEL || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(endpoint))) problems.push('B2_ENDPOINT doit commencer par https://');
  if (!/^[A-Za-z0-9-]{6,63}$/.test(env.B2_BUCKET)) problems.push('B2_BUCKET invalide');
  if (env.B2_SIGNER_KEY_ID === env.B2_MANAGER_KEY_ID) problems.push('les clés B2_SIGNER et B2_MANAGER doivent être deux clés distinctes');
  if (problems.length) return { config: null, missing: problems, any: true };
  const wanted = String(env.B2_PURPOSES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const purposes = wanted.length ? wanted.filter((p) => B2_ALLOWED_PURPOSES.includes(p)) : B2_DEFAULT_PURPOSES;
  return {
    config: {
      endpoint, region: env.B2_REGION.trim(), bucket: env.B2_BUCKET.trim(),
      signer: { accessKeyId: env.B2_SIGNER_KEY_ID.trim(), secretAccessKey: env.B2_SIGNER_KEY.trim() },
      manager: { accessKeyId: env.B2_MANAGER_KEY_ID.trim(), secretAccessKey: env.B2_MANAGER_KEY.trim() },
      purposes,
      // Taille signée dans l'adresse d'envoi (le stockage refuse un autre fichier). Désactivable si le
      // service la refusait (B2_SIGN_CONTENT_LENGTH=0) : la vérification après envoi reste faite.
      signLength: env.B2_SIGN_CONTENT_LENGTH !== '0',
    },
    missing: [],
    any: true,
  };
}

const xmlBlocks = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1]);
const xmlValue = (block, tag) => (block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1]
  ?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function b2Provider(cfg, { fetchImpl = (...a) => fetch(...a) } = {}) {
  const objectUrl = (key) => `${cfg.endpoint}/${enc(cfg.bucket)}/${key.split('/').map(enc).join('/')}`;
  const bucketUrl = `${cfg.endpoint}/${enc(cfg.bucket)}`;
  const base = { region: cfg.region };
  const asSigner = (method, key, opts = {}) => presignUrl({ ...base, ...cfg.signer, method, url: objectUrl(key), ...opts });
  const asManager = (method, url, opts = {}) => presignUrl({ ...base, ...cfg.manager, method, url, ...opts });
  const call = async (url, init, what, ok = (r) => r.ok) => {
    const r = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(init?.timeout || 20000) });
    if (!ok(r)) throw new Error(`b2 : réponse ${r.status} (${what}).`);
    return r;
  };

  /** Toutes les versions et marqueurs d'UN objet (clé exacte). */
  async function versionsOf(key) {
    const out = [];
    let marker = null;
    do {
      const query = { versions: '', prefix: key, ...(marker ? { 'key-marker': marker.key, 'version-id-marker': marker.version } : {}) };
      const xml = await (await call(asManager('GET', bucketUrl, { query, expires: 60 }), {}, 'liste des versions')).text();
      for (const tag of ['Version', 'DeleteMarker']) {
        for (const b of xmlBlocks(xml, tag)) {
          if (xmlValue(b, 'Key') === key) out.push({ versionId: xmlValue(b, 'VersionId'), marker: tag === 'DeleteMarker' });
        }
      }
      marker = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? { key: xmlValue(xml, 'NextKeyMarker'), version: xmlValue(xml, 'NextVersionIdMarker') } : null;
    } while (marker);
    return out;
  }

  return {
    name: 'b2',
    kind: 'b2',
    /** Envoi direct du navigateur vers B2 : adresse signée pour CET objet, ce type et cette taille, 5 min. */
    prepareUpload({ key, contentType, size }) {
      const headers = { 'content-type': contentType, ...(cfg.signLength ? { 'content-length': size } : {}) };
      return { storage_key: key, upload: { method: 'PUT', url: asSigner('PUT', key, { expires: 300, headers }), headers: { 'Content-Type': contentType } } };
    },
    /** Ce que B2 a réellement reçu : taille, type, version, premiers octets. null s'il n'y a rien. */
    async inspect(row, n = 64) {
      const h = await call(asManager('HEAD', objectUrl(row.storage_key), { expires: 60 }), { method: 'HEAD' }, 'vérification', (r) => r.ok || r.status === 404);
      if (h.status === 404) return null;
      const info = { size: Number(h.headers.get('content-length')), contentType: h.headers.get('content-type'), version: h.headers.get('x-amz-version-id') || null };
      if (n <= 0) return { ...info, head: Buffer.alloc(0) };
      const r = await call(asManager('GET', objectUrl(row.storage_key), { expires: 60 }), { headers: { Range: `bytes=0-${n - 1}` } }, 'lecture');
      return { ...info, head: Buffer.from(await r.arrayBuffer()).subarray(0, n) };
    },
    /** Adresse de lecture temporaire (5 min) de la version enregistrée, nom et type imposés. */
    downloadUrl(row, { filename, inline = false }) {
      return asSigner('GET', row.storage_key, {
        expires: 300,
        query: {
          'response-content-disposition': contentDisposition(filename, inline),
          'response-content-type': row.mime_type,
          ...(row.storage_version ? { versionId: row.storage_version } : {}),
        },
      });
    },
    /** Contenu complet (vérification après envoi, impression, sauvegarde). */
    async read(row) {
      const query = row.storage_version ? { versionId: row.storage_version } : {};
      const r = await call(asManager('GET', objectUrl(row.storage_key), { expires: 300, query }), { timeout: 120000 }, 'lecture', (x) => x.ok || x.status === 404);
      if (r.status === 404) return null;
      return Buffer.from(await r.arrayBuffer());
    },
    /**
     * Suppression RÉELLE : chaque version et chaque marqueur de l'objet, puis contrôle qu'il n'en reste
     * aucune. Idempotente (un objet déjà absent n'est pas une erreur). Échec partiel = exception : la
     * ligne en base est alors conservée par l'appelant et la suppression sera retentée.
     */
    async remove(row) {
      const versions = await versionsOf(row.storage_key);
      for (const v of versions) {
        await call(asManager('DELETE', objectUrl(row.storage_key), { expires: 60, query: { versionId: v.versionId } }), { method: 'DELETE' }, 'suppression', (r) => r.ok || r.status === 404);
      }
      const left = await versionsOf(row.storage_key);
      if (left.length) throw new Error(`b2 : ${left.length} version(s) encore présente(s) après suppression.`);
      return { versions_removed: versions.length };
    },
    /** Écriture serveur (outils, test de connexion). Clé « signature » (droit d'écriture). */
    async write(key, buffer, { contentType = 'application/octet-stream' } = {}) {
      const r = await call(asSigner('PUT', key, { expires: 300, headers: { 'content-type': contentType, 'content-length': buffer.length } }),
        { method: 'PUT', headers: { 'Content-Type': contentType }, body: buffer, timeout: 120000 }, 'écriture');
      return { storage_key: key, version: r.headers.get('x-amz-version-id') || null };
    },
    /** Liste des objets (dernières versions), pour repérer les fichiers orphelins. */
    async list(prefix = '') {
      const out = [];
      let token = null;
      do {
        const query = { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) };
        const xml = await (await call(asManager('GET', bucketUrl, { query, expires: 60 }), {}, 'liste')).text();
        for (const b of xmlBlocks(xml, 'Contents')) out.push({ key: xmlValue(b, 'Key'), size: Number(xmlValue(b, 'Size')), modified: xmlValue(b, 'LastModified') });
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? xmlValue(xml, 'NextContinuationToken') : null;
      } while (token);
      return out;
    },
    versionsOf,
  };
}
