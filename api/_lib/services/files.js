// Fichiers envoyés : formats, tailles, types MIME, contenu réel et droits d'accès.
//
// Envoi en 3 temps, sans que le fichier passe par Vercel :
//   1. POST /api/files            → le serveur vérifie le droit, le format et la taille, puis
//                                   renvoie une autorisation d'envoi signée (Cloudinary) ;
//   2. le navigateur envoie le fichier directement à Cloudinary ;
//   3. POST /api/files {confirm}  → le serveur relit chez Cloudinary ce qui a été reçu (taille,
//                                   format décodé ou premiers octets) : en cas d'écart, le
//                                   fichier est effacé et la ligne refusée.
// Lecture et suppression : chez le fournisseur indiqué dans la ligne (driver), ce qui garde
// lisibles les anciens fichiers (S3, local) jusqu'à leur migration vérifiée.
import { randomUUID } from 'node:crypto';
import { query, one } from '../db.js';
import { scanContent, integrity } from '../scan.js';
import { HttpError } from '../http.js';
import { logActivity, isTeam } from '../activity.js';
import { providerFor, providerForPurpose, providerOf, logStorageError, storageStatus } from '../storage.js';

const MB = 1024 * 1024;

const startsWith = (buf, bytes) => bytes.every((b, i) => buf[i] === b);
const ascii = (buf, offset, text) => buf.subarray(offset, offset + text.length).toString('latin1') === text;

/** Formats acceptés : type MIME enregistré, extensions, types annoncés tolérés, signature du contenu. */
/**
 * Photos affichées sur le site (réalisations, photos du site, photos de profil) : réencodées par
 * Cloudinary dès leur arrivée. Le fichier gardé est une copie propre : métadonnées (dont la
 * position GPS) et données cachées disparaissent. Les pièces jointes des clients (impression)
 * gardent leur original exact, mais passent par l'inspection de contenu (scan.js).
 */
const REENCODE = { portfolio: 'c_limit,w_4000,h_4000,q_90', site_media: 'c_limit,w_4000,h_4000,q_90', avatar: 'c_limit,w_1200,h_1200,q_90' };

export const FORMATS = {
  jpg: { mime: 'image/jpeg', ext: ['jpg', 'jpeg'], aliases: ['image/jpeg', 'image/pjpeg'], check: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  png: { mime: 'image/png', ext: ['png'], aliases: ['image/png'], check: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  webp: { mime: 'image/webp', ext: ['webp'], aliases: ['image/webp'], check: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
  pdf: { mime: 'application/pdf', ext: ['pdf'], aliases: ['application/pdf'], check: (b) => ascii(b, 0, '%PDF-') },
  // Illustrator : PDF compatible ou PostScript. EPS : PostScript, ou en-tête binaire DOS.
  ai: { mime: 'application/postscript', ext: ['ai'], aliases: ['application/postscript', 'application/illustrator', 'application/pdf'], check: (b) => ascii(b, 0, '%PDF-') || ascii(b, 0, '%!PS') },
  eps: { mime: 'application/postscript', ext: ['eps'], aliases: ['application/postscript', 'application/eps', 'image/x-eps'], check: (b) => ascii(b, 0, '%!PS') || startsWith(b, [0xc5, 0xd0, 0xd3, 0xc6]) },
  psd: { mime: 'image/vnd.adobe.photoshop', ext: ['psd'], aliases: ['image/vnd.adobe.photoshop', 'application/x-photoshop', 'image/x-photoshop', 'application/photoshop'], check: (b) => ascii(b, 0, '8BPS') },
  // CorelDRAW, très utilisé dans les ateliers : ancien format RIFF « CDR », récent au format ZIP.
  cdr: { mime: 'application/vnd.corel-draw', ext: ['cdr'], aliases: ['application/vnd.corel-draw', 'application/x-cdr', 'application/cdr', 'image/x-cdr', 'application/coreldraw'], check: (b) => (ascii(b, 0, 'RIFF') && ascii(b, 8, 'CDR')) || startsWith(b, [0x50, 0x4b, 0x03, 0x04]) },
  zip: { mime: 'application/zip', ext: ['zip'], aliases: ['application/zip', 'application/x-zip-compressed'], check: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) },
  // Supports de cours bureautiques (Word, Excel, PowerPoint) : archives ZIP.
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: ['docx'], aliases: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], check: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: ['xlsx'], aliases: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], check: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: ['pptx'], aliases: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'], check: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) },
  // Messages vocaux enregistrés dans le navigateur : WebM/Opus (Chrome, Firefox, Android), Ogg,
  // MP4/AAC (Safari, iPhone). Toujours vérifiés sur leur contenu, jamais sur le nom.
  webm: { mime: 'audio/webm', ext: ['webm', 'weba'], aliases: ['audio/webm', 'video/webm'], check: (b) => startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]) },
  ogg: { mime: 'audio/ogg', ext: ['ogg', 'oga', 'opus'], aliases: ['audio/ogg', 'audio/opus', 'application/ogg'], check: (b) => ascii(b, 0, 'OggS') },
  m4a: { mime: 'audio/mp4', ext: ['m4a', 'mp4', 'aac'], aliases: ['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac', 'video/mp4'], check: (b) => ascii(b, 4, 'ftyp') },
};
const ATTACHMENTS = ['jpg', 'png', 'webp', 'pdf', 'ai', 'eps', 'psd', 'cdr', 'zip'];
const IMAGES = ['jpg', 'png', 'webp'];

/** Règles par usage : formats, taille maximale, nombre de fichiers, qui peut envoyer. */
export const PURPOSES = {
  quote: { formats: ATTACHMENTS, maxBytes: 25 * MB, perTarget: 10, team: 'quotes', visibility: 'private' },
  order: { formats: ATTACHMENTS, maxBytes: 25 * MB, perTarget: 20, team: 'orders', visibility: 'private' },
  // Messagerie : pièces jointes, documents bureautiques et messages vocaux. Un fichier peut être
  // envoyé AVANT le message (sans cible) : seul son auteur le voit jusqu'à l'envoi du message.
  message: { formats: [...ATTACHMENTS, 'docx', 'xlsx', 'pptx', 'webm', 'ogg', 'm4a'], maxBytes: 25 * MB, perTarget: 5, team: null, visibility: 'private' },
  // Photos du site : 10 Mo (limite d'une image sur l'offre gratuite de Cloudinary) ; le
  // navigateur réduit avant l'envoi les photos plus lourdes, jusqu'à 50 Mo (src/lib/images.js).
  portfolio: { formats: IMAGES, maxBytes: 10 * MB, perTarget: 1, team: 'content', teamOnly: true, visibility: 'public' },
  site_media: { formats: IMAGES, maxBytes: 10 * MB, perTarget: null, team: 'content', teamOnly: true, visibility: 'public' },
  // Photo de profil : envoyée par la personne elle-même, visible d'elle et de l'équipe « clients ».
  avatar: { formats: IMAGES, maxBytes: 2 * MB, perTarget: null, team: 'clients', visibility: 'private' },
  // Documents d'une inscription (attestation, support) : déposés par l'équipe « formations ».
  enrollment: { formats: ATTACHMENTS, maxBytes: 25 * MB, perTarget: 20, team: 'trainings', teamOnly: true, visibility: 'private' },
  // Documents pédagogiques d'une session (supports, exercices) : visibles des inscrits confirmés.
  session: { formats: [...ATTACHMENTS, 'docx', 'xlsx', 'pptx'], maxBytes: 25 * MB, perTarget: 40, team: 'trainings', teamOnly: true, visibility: 'private' },
};
const TARGET_COLUMN = { quote: 'quote_id', order: 'order_id', message: 'message_id', portfolio: 'portfolio_item_id', enrollment: 'enrollment_id', session: 'session_id' };

const FILE_COLS = `f.id, f.purpose, f.original_name, f.mime_type, f.size_bytes::float8 as size_bytes, f.visibility, f.status,
  f.owner_id, f.quote_id, f.order_id, f.message_id, f.portfolio_item_id, f.enrollment_id, f.session_id, f.created_at, f.confirmed_at,
  f.depot_session_id`;
const STORE_COLS = 'f.storage_key, f.driver, f.resource_type, f.remote_type, f.remote_version, f.remote_format, f.storage_version';

/** Appel au fournisseur : erreur journalisée (sans secret), message clair pour la personne. */
async function guarded(op, row, fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    logStorageError(op, row, err);
    throw new HttpError(502, 'Le stockage des fichiers ne répond pas. Réessayez dans un instant.');
  }
}

/**
 * Taille maximale réelle d'un usage : la règle métier, plafonnée par la limite du compte
 * Cloudinary (10 Mo par fichier sur l'offre gratuite, réglable par CLOUDINARY_MAX_FILE_MB).
 */
export function maxBytesFor(purpose, env = process.env) {
  // Fichiers envoyés sur Backblaze : pas de plafond Cloudinary, seule la règle métier s'applique.
  const st = storageStatus(env);
  if (st.b2.configured && st.b2.purposes.includes(purpose)) return PURPOSES[purpose].maxBytes;
  const account = st.max_bytes;
  return account ? Math.min(PURPOSES[purpose].maxBytes, account) : PURPOSES[purpose].maxBytes;
}

/** Limites affichées dans les formulaires (information publique). */
export function uploadLimits(env = process.env) {
  return Object.fromEntries(Object.keys(PURPOSES).map((p) => [p, { max_bytes: maxBytesFor(p, env), formats: PURPOSES[p].formats }]));
}

/** Nom de fichier affiché : sans chemin ni caractères de contrôle. Jamais utilisé dans le stockage. */
export function cleanName(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!base) throw new HttpError(400, 'Nom de fichier manquant.');
  return base.slice(-200);
}

/** Reconnaît le format à partir de l'extension, puis vérifie le type MIME annoncé par le navigateur. */
export function formatFor(purpose, filename, declaredMime) {
  return formatIn(PURPOSES[purpose].formats, filename, declaredMime);
}
function formatIn(formats, filename, declaredMime) {
  const rules = { formats };
  const ext = (filename.match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase();
  const key = rules.formats.find((f) => FORMATS[f].ext.includes(ext));
  const accepted = rules.formats.flatMap((f) => FORMATS[f].ext).join(', ');
  if (!key) throw new HttpError(415, `Format non accepté (.${ext || '?'}). Formats acceptés : ${accepted}.`);
  const mime = String(declaredMime || '').toLowerCase().split(';')[0].trim();
  // Certains navigateurs n'annoncent rien de précis pour .cdr, .ai ou .psd : toléré, le contenu est vérifié ensuite.
  if (mime && mime !== 'application/octet-stream' && !FORMATS[key].aliases.includes(mime)) {
    throw new HttpError(415, `Le type annoncé (${mime}) ne correspond pas à un fichier .${ext}.`);
  }
  return { key, ext, mime: FORMATS[key].mime };
}

/** Vérifie que la personne peut joindre un fichier à cette ressource. */
async function assertCanAttach(actor, purpose, targetId) {
  const rules = PURPOSES[purpose];
  if (!actor?.id) throw new HttpError(401, 'Connectez-vous pour envoyer un fichier.');
  if (rules.teamOnly && !isTeam(actor, rules.team)) throw new HttpError(403, 'Accès réservé à l’équipe de l’atelier.');
  if (purpose === 'site_media' || purpose === 'avatar') return;
  if (purpose === 'message' && !targetId) return; // rattaché au message au moment de l'envoi
  // Photo de réalisation : peut être envoyée avant la création de la fiche, puis rattachée.
  if (purpose === 'portfolio' && !targetId) return;
  if (!targetId) throw new HttpError(400, 'Indiquez à quoi rattacher le fichier.');
  if (purpose === 'quote') {
    const q = await one('select user_id, status from quotes where id = $1', [targetId]);
    if (!q || (!isTeam(actor, 'quotes') && q.user_id !== actor.id)) throw new HttpError(404, 'Devis introuvable.');
    if (['annule', 'refuse', 'expire'].includes(q.status)) throw new HttpError(409, 'Ce devis est clos : il ne reçoit plus de fichiers.');
  } else if (purpose === 'order') {
    const o = await one('select user_id, status from orders where id = $1', [targetId]);
    if (!o || (!isTeam(actor, 'orders') && o.user_id !== actor.id)) throw new HttpError(404, 'Commande introuvable.');
    if (['livree', 'annulee'].includes(o.status)) throw new HttpError(409, 'Cette commande est close : elle ne reçoit plus de fichiers.');
  } else if (purpose === 'message') {
    const m = await one('select author_id, quote_id, support_user_id from messages where id = $1', [targetId]);
    const perm = m?.support_user_id ? 'support' : m?.quote_id ? 'quotes' : 'orders';
    if (!m || (!isTeam(actor, perm) && m.author_id !== actor.id)) throw new HttpError(404, 'Message introuvable.');
  } else if (purpose === 'enrollment') {
    if (!(await one('select id from enrollments where id = $1', [targetId]))) throw new HttpError(404, 'Inscription introuvable.');
  } else if (purpose === 'session') {
    if (!(await one('select id from training_sessions where id = $1', [targetId]))) throw new HttpError(404, 'Session introuvable.');
  } else if (purpose === 'portfolio') {
    if (!(await one('select id from portfolio_items where id = $1', [targetId]))) throw new HttpError(404, 'Réalisation introuvable.');
  }
}

/** Étape 1 : prépare l'envoi et renvoie l'adresse signée. */
export async function createUpload(actor, { purpose, target_id: targetId = null, filename, mime_type: declaredMime, size }) {
  const rules = PURPOSES[purpose];
  const name = cleanName(filename);
  const format = formatFor(purpose, name, declaredMime);
  if (!Number.isInteger(size) || size <= 0) throw new HttpError(400, 'Taille du fichier invalide.');
  const max = maxBytesFor(purpose);
  if (size > max) {
    throw new HttpError(413, `Fichier trop volumineux : ${Math.round((max / MB) * 10) / 10} Mo maximum${max < rules.maxBytes ? '. Pour un fichier plus lourd, envoyez-le-nous sur WhatsApp' : ''}.`);
  }
  await assertCanAttach(actor, purpose, targetId);
  // Envois préparés mais jamais confirmés : plafonnés, pour qu'un compte ne puisse pas remplir
  // le stockage avec des fichiers non vérifiés (ils sont effacés au nettoyage après 24 h).
  const [{ pending }] = await query(`select count(*)::int as pending from uploaded_files where owner_id = $1 and status = 'pending' and created_at > now() - interval '24 hours'`, [actor.id]);
  if (pending >= 30) throw new HttpError(429, 'Trop d’envois non terminés. Réessayez demain ou contactez-nous.');
  const column = TARGET_COLUMN[purpose];
  if (rules.perTarget && column) {
    const [{ n }] = await query(`select count(*)::int as n from uploaded_files where ${column} = $1 and status <> 'rejected'`, [targetId]);
    if (n >= rules.perTarget) throw new HttpError(409, `${rules.perTarget} fichier(s) maximum ici. Supprimez-en un pour en ajouter un autre.`);
  }
  const store = providerForPurpose(purpose);
  const now = new Date();
  const id = randomUUID();
  const prefix = rules.visibility === 'public' ? 'public/' : '';
  // La clé de stockage ne reprend jamais le nom choisi par la personne.
  const ext = format.key === 'jpg' ? 'jpg' : format.ext;
  const key = `${prefix}${purpose}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}.${ext}`;
  const prepared = store.prepareUpload({ key, ext: format.key, contentType: format.mime, size, visibility: rules.visibility, reencode: REENCODE[purpose] || null });
  await query(
    `insert into uploaded_files (id, owner_id, purpose, driver, storage_key, resource_type, remote_type, original_name, mime_type, size_bytes, visibility, ${column || 'quote_id'})
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
    [id, actor.id, purpose, store.name, prepared.storage_key, prepared.resource_type || null, prepared.remote_type || null, name, format.mime, size, rules.visibility, column ? targetId : null],
  );
  return { file_id: id, max_bytes: max, upload: prepared.upload };
}

/** L'équipe qui gère la ressource à laquelle le fichier est rattaché. */
async function teamOf(actor, f) {
  if (f.purpose === 'avatar') return isTeam(actor, 'clients') || isTeam(actor, 'support');
  // Fichier de messagerie pas encore envoyé : visible de son auteur seulement.
  if (f.purpose === 'message' && !f.message_id) return false;
  // Fichier d'un dépôt public pas encore rattaché à sa commande : personne (seul le serveur, par la session).
  if (f.depot_session_id && !f.order_id) return false;
  if (f.enrollment_id || f.session_id) return isTeam(actor, 'trainings');
  if (f.quote_id) return isTeam(actor, 'quotes');
  if (f.order_id) return isTeam(actor, 'orders');
  if (f.message_id) {
    const m = await one('select quote_id, support_user_id from messages where id = $1', [f.message_id]);
    return isTeam(actor, m?.support_user_id ? 'support' : m?.quote_id ? 'quotes' : 'orders');
  }
  return isTeam(actor, 'content');
}

async function loadFile(id) {
  const f = await one(`select ${FILE_COLS}, ${STORE_COLS} from uploaded_files f where f.id = $1`, [id]);
  if (!f) throw new HttpError(404, 'Fichier introuvable.');
  return f;
}

/** Étape 3 : vérifie le fichier réellement stocké. */
export async function confirmUpload(actor, id) {
  const f = await loadFile(id);
  if (!(await teamOf(actor, f)) && f.owner_id !== actor?.id) throw new HttpError(404, 'Fichier introuvable.');
  return verifyUpload(actor, f);
}

/** Contrôles du fichier reçu (taille, format réel, contenu) ; refus = fichier effacé du stockage. */
async function verifyUpload(actor, f) {
  const id = f.id;
  if (f.status === 'ready') return publicFile(f);
  if (f.status === 'rejected') throw new HttpError(409, 'Ce fichier a été refusé.');
  const store = providerOf(f);
  const stat = await guarded('confirm', f, () => store.inspect(f, 64));
  if (!stat) throw new HttpError(409, 'Le fichier n’a pas encore été reçu par le stockage. Réessayez l’envoi.');
  const ext = f.storage_key.split('.').pop();
  const key = Object.keys(FORMATS).find((k) => FORMATS[k].mime === f.mime_type && (f.resource_type === 'image' || FORMATS[k].ext.includes(ext)));
  // Photo réencodée à l'arrivée : la taille change forcément (elle reste sous la limite de l'usage).
  const reencoded = store.kind === 'cloudinary' && f.resource_type === 'image' && REENCODE[f.purpose];
  const max = f.depot_session_id ? DEPOT_HARD_MAX : maxBytesFor(f.purpose);
  let problem = reencoded ? (stat.size > max ? 'il est trop volumineux' : null) : stat.size !== f.size_bytes ? 'la taille reçue ne correspond pas' : null;
  if (!problem && store.kind === 'cloudinary') {
    if (stat.resourceType !== f.resource_type || stat.type !== f.remote_type) problem = 'il n’a pas été enregistré comme prévu';
    // Image : Cloudinary l'a décodée, son vrai format doit être celui annoncé.
    else if (f.resource_type === 'image' && stat.format !== key) problem = 'son contenu ne correspond pas au format annoncé';
  }
  // Backblaze : le type enregistré doit être celui signé dans l'adresse d'envoi.
  if (!problem && store.kind === 'b2' && String(stat.contentType || '').split(';')[0] !== f.mime_type) problem = 'il n’a pas été enregistré comme prévu';
  // Fichier brut (et anciens stockages) : signature réelle des premiers octets.
  if (!problem && f.resource_type !== 'image' && !FORMATS[key]?.check(stat.head)) problem = `son contenu n’est pas un vrai fichier .${ext}`;
  // Inspection du CONTENU complet (programme ou script caché, archive piégée, PDF actif…).
  let threat = null;
  if (!problem) {
    const data = await guarded('scan', f, () => store.read({ ...f, remote_format: stat.format, remote_version: stat.version }));
    if (!data) problem = 'il n’a pas pu être relu pour vérification';
    // Fichier abîmé ou incomplet (envoi coupé…) : simple refus, ce n'est pas une menace.
    else if (data.length < 16 || integrity(data, key)) problem = `${data.length < 16 ? 'fichier trop court pour être valide' : integrity(data, key)} — renvoyez le fichier d’origine`;
    else if ((threat = scanContent(data, key))) problem = threat;
  }
  if (problem) {
    await store.remove(f).catch((err) => logStorageError('reject', f, err));
    await query(`update uploaded_files set status = 'rejected' where id = $1 returning id`, [id]);
    await logActivity(actor, 'file.rejected', 'file', id, { reason: problem, name: f.original_name, threat: Boolean(threat) });
    if (threat) {
      // Journal de sécurité (visible par l'administrateur) : qui, quel usage, quelle raison.
      await logActivity(actor, 'security.upload_blocked', 'file', id, { reason: threat, purpose: f.purpose, name: String(f.original_name).slice(0, 120) });
      throw new HttpError(422, `Fichier refusé : ${threat}. Pour votre sécurité et la nôtre, envoyez plutôt un PDF ou une image simple, ou contactez-nous sur WhatsApp.`);
    }
    throw new HttpError(422, `Fichier refusé : ${problem}.`);
  }
  // Backblaze : la version reçue est enregistrée, pour lire et supprimer exactement cet objet.
  if (store.kind === 'b2' && stat.version) await query('update uploaded_files set storage_version = $2 where id = $1 returning id', [id, stat.version]);
  if (store.kind === 'cloudinary') {
    await query('update uploaded_files set remote_version = $2, remote_format = $3, width = $4, height = $5, size_bytes = $6 where id = $1 returning id',
      [id, stat.version, f.resource_type === 'image' ? stat.format : null, stat.width, stat.height, stat.size]);
  }
  const row = await one(`update uploaded_files f set status = 'ready', confirmed_at = now(), verified_at = now() where id = $1 returning ${FILE_COLS}`, [id]);
  const target = f.quote_id ? ['quote', f.quote_id] : f.order_id ? ['order', f.order_id] : ['file', id];
  await logActivity(actor, 'file.uploaded', target[0], target[1], { file_id: id, name: f.original_name, size: f.size_bytes });
  return publicFile(row);
}

const publicFile = (f) => ({
  id: f.id, purpose: f.purpose, original_name: f.original_name, mime_type: f.mime_type, size_bytes: f.size_bytes,
  visibility: f.visibility, status: f.status, created_at: f.created_at,
});

/** Lecture : public, administration, auteur du fichier, ou client propriétaire du devis / de la commande. */
export async function canRead(actor, f) {
  if (f.status !== 'ready') return Boolean(actor?.id && f.owner_id === actor.id) || teamOf(actor, f);
  if (f.visibility === 'public') return true;
  if (!actor?.id) return false;
  if (f.owner_id === actor.id || (await teamOf(actor, f))) return true;
  // Équipe « commandes » : fichiers du devis d'origine d'une commande, en lecture seulement
  // (la suppression reste réservée à l'équipe « devis », voir deleteFile).
  if (f.quote_id && isTeam(actor, 'orders') && (await one('select 1 as ok from orders where quote_id = $1 limit 1', [f.quote_id]))) return true;
  if (f.quote_id) return Boolean(await one('select 1 from quotes where id = $1 and user_id = $2', [f.quote_id, actor.id]));
  if (f.order_id) return Boolean(await one('select 1 from orders where id = $1 and user_id = $2', [f.order_id, actor.id]));
  if (f.enrollment_id) return Boolean(await one('select 1 from enrollments where id = $1 and user_id = $2', [f.enrollment_id, actor.id]));
  if (f.session_id) return Boolean(await one(`select 1 from enrollments where session_id = $1 and user_id = $2 and status in ('Inscrit', 'Terminé')`, [f.session_id, actor.id]));
  if (f.message_id) {
    // Conversation privée : le client de la conversation ; devis et commande : leur client.
    return Boolean(await one(
      `select 1 from messages m
         left join quotes q on q.id = m.quote_id left join orders o on o.id = m.order_id
        where m.id = $1 and coalesce(m.support_user_id, q.user_id, o.user_id) = $2`,
      [f.message_id, actor.id],
    ));
  }
  // Photo de profil d'un membre de l'équipe : visible des clients dans la messagerie (profil public).
  if (f.purpose === 'avatar') return Boolean(await one(`select 1 from users where avatar_file_id = $1 and role in ('admin', 'staff') and disabled_at is null`, [f.id]));
  return false;
}

/** Adresse de téléchargement temporaire (5 minutes), après contrôle des droits. */
export async function downloadUrl(actor, id, { inline = false, direct = false } = {}) {
  const f = await loadFile(id);
  if (!(await canRead(actor, f))) throw new HttpError(404, 'Fichier introuvable.');
  if (f.status !== 'ready') throw new HttpError(409, 'Ce fichier n’est pas encore disponible.');
  // Seules les images s'affichent dans le navigateur ; le reste est toujours téléchargé.
  const show = inline && (f.mime_type.startsWith('image/') || f.mime_type.startsWith('audio/'));
  return guarded('download', f, async () => providerOf(f).downloadUrl(f, { filename: f.original_name, inline: show, direct, variant: f.purpose === 'avatar' ? 'avatar' : 'gallery' }));
}

/**
 * Aperçu léger d'une image privée (messagerie des espaces client et admin) : l'original reste
 * intact chez Cloudinary pour l'impression ; seul l'affichage dans la conversation est allégé.
 * Mêmes droits que le téléchargement. null = pas d'aperçu possible (ancien stockage, autre format,
 * Cloudinary indisponible) : l'appelant affiche alors l'original, comme avant.
 */
export async function readPreview(actor, id, accept) {
  const f = await loadFile(id);
  if (!(await canRead(actor, f))) throw new HttpError(404, 'Fichier introuvable.');
  if (f.status !== 'ready') throw new HttpError(409, 'Ce fichier n’est pas encore disponible.');
  if (!f.mime_type.startsWith('image/') || f.driver !== 'cloudinary' || f.resource_type !== 'image') return null;
  const store = providerOf(f);
  if (!store.readVariant) return null;
  try {
    return await store.readVariant(f, 'preview', { accept });
  } catch (err) {
    logStorageError('preview', f, err);
    return null;
  }
}

/**
 * Lecture d'un message vocal DANS la conversation : le fichier passe par le site (mêmes droits que
 * le téléchargement), avec son vrai type audio et sans « téléchargement forcé ». Cloudinary sert les
 * fichiers privés comme des téléchargements depuis un autre domaine : le navigateur ne pouvait pas
 * les lire dans la bulle. Réservé à l'audio, 10 Mo au plus.
 */
export const STREAM_MAX = 10 * 1024 * 1024;
export async function readAudio(actor, id) {
  const f = await loadFile(id);
  if (!(await canRead(actor, f))) throw new HttpError(404, 'Fichier introuvable.');
  if (f.status !== 'ready') throw new HttpError(409, 'Ce fichier n’est pas encore disponible.');
  if (!f.mime_type.startsWith('audio/')) throw new HttpError(415, 'Lecture directe réservée aux messages vocaux.');
  if (Number(f.size_bytes) > STREAM_MAX) throw new HttpError(413, 'Enregistrement trop long pour la lecture directe.');
  const data = await guarded('stream', f, () => providerOf(f).read(f));
  if (!data) throw new HttpError(404, 'Fichier introuvable.');
  return { data, mime: f.mime_type, name: f.original_name };
}

/**
 * Effacement d'un fichier remplacé (photo du site, réalisation) : chez son fournisseur
 * puis dans la base. Appelé après un contrôle des droits fait par l'appelant.
 */
export async function deleteStoredFile(id) {
  const f = await one(`select f.id, f.purpose, f.visibility, f.mime_type, ${STORE_COLS} from uploaded_files f where f.id = $1`, [id]);
  if (!f) return;
  await guarded('delete', f, () => providerOf(f).remove(f));
  await query('delete from uploaded_files where id = $1 returning id', [id]);
}

/**
 * Adresse durable d'une image publique (réalisation) : CDN Cloudinary (format et compression
 * automatiques) ; pour un ancien fichier, le lien contrôlé /api/files.
 */
export async function publicImageUrl(id) {
  const f = await loadFile(id);
  const store = providerOf(f);
  return store.publicUrl && f.visibility === 'public' ? store.publicUrl(f) : `/api/files?id=${id}&inline=1`;
}

export async function deleteFile(actor, id) {
  const f = await loadFile(id);
  const team = await teamOf(actor, f);
  if (!team && f.owner_id !== actor?.id) throw new HttpError(404, 'Fichier introuvable.');
  if (!team && f.order_id) throw new HttpError(409, 'Les fichiers d’une commande ne peuvent être retirés que par l’atelier.');
  // Le fichier distant d'abord : si le fournisseur ne répond pas, la ligne est conservée
  // (aucune référence perdue) et la suppression peut être relancée.
  await guarded('delete', f, () => providerOf(f).remove(f));
  await query('delete from uploaded_files where id = $1 returning id', [id]);
  const target = f.quote_id ? ['quote', f.quote_id] : f.order_id ? ['order', f.order_id] : ['file', id];
  await logActivity(actor, 'file.deleted', target[0], target[1], { file_id: id, name: f.original_name });
  return { ok: true };
}

/** Fichiers prêts d'une ressource (pour l'affichage d'un devis, d'une commande…). */
export async function filesOf(type, id) {
  const column = TARGET_COLUMN[type];
  return query(
    `select f.id, f.original_name, f.mime_type, f.size_bytes::float8 as size_bytes, f.created_at, u.role as owner_role
       from uploaded_files f left join users u on u.id = f.owner_id
      where f.${column} = $1 and f.status = 'ready' order by f.created_at`,
    [id],
  );
}

/** Efface les envois jamais terminés (plus de 24 h). */
export async function cleanupPending(actor) {
  // Aussi : fichiers de messagerie envoyés mais jamais rattachés à un message (envoi abandonné).
  const rows = await query(`select f.id, f.purpose, f.visibility, f.mime_type, ${STORE_COLS} from uploaded_files f
    where f.created_at < now() - interval '24 hours'
      and (f.status in ('pending','rejected') or (f.purpose = 'message' and f.message_id is null)
           or (f.depot_session_id is not null and f.order_id is null))`);
  if (!rows.length) return { removed: 0, kept: 0 };
  let removed = 0;
  for (const r of rows) {
    try {
      await providerOf(r).remove(r);
    } catch (err) {
      // Fournisseur injoignable : la ligne est gardée pour le prochain nettoyage.
      logStorageError('cleanup', r, err);
      continue;
    }
    await query('delete from uploaded_files where id = $1 returning id', [r.id]);
    removed += 1;
  }
  await logActivity(actor, 'file.cleanup', 'file', 'pending', { removed, kept: rows.length - removed });
  return { removed, kept: rows.length - removed };
}

// ---------------------------------------------------------------------------------------------
// Dépôt public (QR code / lien /depot) : envoi SANS compte. Le navigateur n'obtient qu'une
// autorisation d'envoi signée pour un fichier précis ; le fichier reste invisible de tous tant
// qu'il n'est pas vérifié et rattaché à la commande créée.
// ---------------------------------------------------------------------------------------------
const DEPOT_HARD_MAX = 25 * MB;

/** Étape 1 (dépôt) : autorisation d'envoi d'un fichier pour une session de dépôt. */
export async function createDepotUpload(sessionId, { filename, mime_type: declaredMime, size }, { formats, maxBytes }) {
  const name = cleanName(filename);
  const format = formatIn(formats, name, declaredMime);
  if (!Number.isInteger(size) || size <= 0) throw new HttpError(400, 'Taille du fichier invalide.');
  const st = storageStatus();
  const onB2 = st.b2.configured && st.b2.purposes.includes('order');
  const account = onB2 ? null : st.max_bytes;
  const max = Math.min(maxBytes, DEPOT_HARD_MAX, account || Infinity);
  if (size > max) throw new HttpError(413, `« ${name} » est trop volumineux : ${Math.round((max / MB) * 10) / 10} Mo maximum par fichier. Pour un fichier plus lourd, apportez-le sur clé USB ou envoyez-le sur WhatsApp.`);
  const store = providerForPurpose('order');
  const now = new Date();
  const id = randomUUID();
  const ext = format.key === 'jpg' ? 'jpg' : format.ext;
  const key = `order/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}.${ext}`;
  const prepared = store.prepareUpload({ key, ext: format.key, contentType: format.mime, size, visibility: 'private', reencode: null });
  await query(
    `insert into uploaded_files (id, owner_id, purpose, driver, storage_key, resource_type, remote_type, original_name, mime_type, size_bytes, visibility, depot_session_id)
     values ($1, null, 'order', $2, $3, $4, $5, $6, $7, $8, 'private', $9) returning id`,
    [id, store.name, prepared.storage_key, prepared.resource_type || null, prepared.remote_type || null, name, format.mime, size, sessionId],
  );
  return { file_id: id, max_bytes: max, upload: prepared.upload };
}

/** Étape 3 (dépôt) : vérification complète d'un fichier de la session (format réel, contenu). */
export async function confirmDepotFile(sessionId, id) {
  const f = await loadFile(id);
  if (f.depot_session_id !== sessionId || f.order_id) throw new HttpError(404, 'Fichier introuvable.');
  return verifyUpload({ id: null, role: 'guest' }, f);
}

/** Retire un fichier d'une session de dépôt (le client l'enlève de sa liste). */
export async function removeDepotFile(sessionId, id) {
  const f = await loadFile(id);
  if (f.depot_session_id !== sessionId || f.order_id) throw new HttpError(404, 'Fichier introuvable.');
  await guarded('delete', f, () => providerOf(f).remove(f));
  await query('delete from uploaded_files where id = $1 returning id', [id]);
  return { ok: true };
}

/**
 * Efface les fichiers d'une commande (conservation expirée). Le fournisseur d'abord : en cas
 * d'échec, la ligne reste et l'effacement est retenté au prochain passage. Renvoie le détail.
 */
export async function purgeOrderFiles(orderId) {
  const rows = await query(`select f.id, f.purpose, f.visibility, f.mime_type, f.original_name, f.size_bytes::float8 as size_bytes, ${STORE_COLS}
                              from uploaded_files f where f.order_id = $1`, [orderId]);
  const removed = [];
  const failed = [];
  for (const r of rows) {
    try {
      await providerOf(r).remove(r);
    } catch (err) {
      logStorageError('purge', r, err);
      failed.push(r.original_name);
      continue;
    }
    await query('delete from uploaded_files where id = $1 returning id', [r.id]);
    removed.push({ name: r.original_name, size: r.size_bytes });
  }
  return { removed, failed };
}

/**
 * Lecture d'un document par le site pour l'aperçu et l'impression (PDF, images) : mêmes droits
 * que le téléchargement. Limité à VIEW_MAX (une réponse de fonction Vercel est plafonnée à
 * 4,5 Mo) ; au-delà, le navigateur ouvre le fichier d'origine dans un nouvel onglet.
 */
export const VIEW_MAX = 4 * MB;
export async function readForView(actor, id) {
  const f = await loadFile(id);
  if (!(await canRead(actor, f))) throw new HttpError(404, 'Fichier introuvable.');
  if (f.status !== 'ready') throw new HttpError(409, 'Ce fichier n’est pas encore disponible.');
  if (!(f.mime_type === 'application/pdf' || f.mime_type.startsWith('image/'))) throw new HttpError(415, 'Aperçu réservé aux PDF et aux images : téléchargez ce fichier.');
  if (Number(f.size_bytes) > VIEW_MAX) throw new HttpError(413, 'Fichier trop lourd pour l’aperçu intégré : ouvrez-le dans un nouvel onglet.');
  const data = await guarded('view', f, () => providerOf(f).read(f));
  if (!data) throw new HttpError(404, 'Fichier introuvable.');
  return { data, mime: f.mime_type, name: f.original_name };
}
