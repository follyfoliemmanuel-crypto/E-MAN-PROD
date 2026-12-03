// Dépôt public de fichiers (QR code ou lien /depot) : le client envoie ses documents SANS
// compte ; une commande « dépôt » est créée dans le système de commandes existant et l'équipe
// « commandes » est prévenue. Toutes les options sont facultatives.
//
// Parcours (trois appels, tous contrôlés côté serveur) :
//   1. start  : session d'envoi (jeton secret), limites anti-abus par IP ;
//   2. file   : autorisation d'envoi signée pour UN fichier (format, taille, nombre) ;
//      le navigateur envoie le fichier directement au stockage (Cloudinary, privé) ;
//   3. submit : vérification complète de chaque fichier (format réel, contenu), création de la
//      commande, rattachement des fichiers, notification de l'équipe. Rejouable sans doublon.
import { createHash, randomBytes } from 'node:crypto';
import { query, one } from '../db.js';
import { HttpError } from '../http.js';
import { logActivity, notifyTeam } from '../activity.js';
import { rateLimit } from '../auth.js';
import { getSetting } from '../settings.js';
import { createDepotUpload, confirmDepotFile, removeDepotFile, purgeOrderFiles } from './files.js';
import { normalizeDepot, cleanDepotOptions, describeOptions, DEPOT_FORMATS, PUBLIC_SITE, DEPOT_PATH } from '../../../src/content/depot.js';

const MB = 1024 * 1024;
const SESSION_HOURS = 3;
const sha = (v) => createHash('sha256').update(v).digest('hex');
const ipHash = (ip) => sha(`depot|${ip}|${process.env.AUTH_SECRET || ''}`);

export async function depotConfig() {
  return normalizeDepot(await getSetting('depot'));
}

/** Ce que voit le formulaire public : jamais d'information interne. */
export async function publicConfig() {
  const c = await depotConfig();
  return {
    enabled: c.enabled,
    max_files: c.max_files,
    max_file_mb: c.max_file_mb,
    formats: DEPOT_FORMATS,
    categories: c.categories.filter((x) => x.active).map(({ active: _a, ...x }) => x),
  };
}

async function sessionOf(token) {
  // Jeton : 32 octets aléatoires (256 bits) ; seule son empreinte est en base.
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(401, 'Session d’envoi expirée. Rechargez la page et réessayez.');
  const s = await one(`select id, created_at, claimed_at, order_id, submitted_at, ip_hash from depot_sessions
                        where token_hash = $1 and created_at > now() - ($2 || ' hours')::interval`, [sha(token), String(SESSION_HOURS)]);
  if (!s) throw new HttpError(401, 'Session d’envoi expirée. Rechargez la page et réessayez : vos fichiers sont à sélectionner de nouveau.');
  return s;
}

/** 1. Ouverture d'une session d'envoi. Anti-abus : champ piège, délai minimal, limites par IP. */
export async function start(ip, { website = '', elapsed_ms: elapsed = 0 } = {}) {
  const c = await depotConfig();
  if (!c.enabled) throw new HttpError(503, 'Le dépôt de fichiers est momentanément fermé. Présentez-vous à l’accueil ou écrivez-nous sur WhatsApp.');
  const h = ipHash(ip);
  // Champ invisible rempli ou formulaire « rempli » en moins d'une seconde : robot. La limite
  // passe AVANT le journal : un robot ne peut pas remplir le journal de sécurité.
  if (String(website).trim() || !(Number(elapsed) >= 800)) {
    await rateLimit(`depot:bot:${h}`, 20, 60, 'Envoi refusé. Réessayez plus tard.');
    const logged = await rateLimit(`depot:botlog:${h}`, 3, 60).then(() => true, () => false);
    if (logged) await logActivity({ id: null, role: 'guest' }, 'security.depot_blocked', 'depot', 'start', { reason: String(website).trim() ? 'champ piège' : 'trop rapide' });
    throw new HttpError(400, 'Envoi refusé. Rechargez la page et réessayez.');
  }
  await rateLimit(`depot:start:${h}`, 12, 60, 'Trop d’envois depuis cette connexion. Réessayez dans une heure ou présentez-vous à l’accueil.');
  await rateLimit(`depot:day:${h}`, 40, 24 * 60, 'Limite d’envois atteinte pour aujourd’hui. Présentez-vous à l’accueil.');
  await rateLimit('depot:global', 1500, 24 * 60, 'Le service de dépôt est très sollicité. Réessayez plus tard ou présentez-vous à l’accueil.');
  const token = randomBytes(32).toString('base64url');
  await query('insert into depot_sessions (token_hash, ip_hash) values ($1, $2) returning id', [sha(token), h]);
  return { token, max_files: c.max_files, max_file_mb: c.max_file_mb, expires_in_hours: SESSION_HOURS };
}

/** 2. Autorisation d'envoi d'un fichier de la session. */
export async function signFile(ip, token, file) {
  const s = await sessionOf(token);
  if (s.order_id) throw new HttpError(409, 'Cette demande est déjà envoyée. Rechargez la page pour un nouvel envoi.');
  const c = await depotConfig();
  if (!c.enabled) throw new HttpError(503, 'Le dépôt de fichiers est momentanément fermé.');
  const [{ n }] = await query(`select count(*)::int as n from uploaded_files where depot_session_id = $1 and status <> 'rejected'`, [s.id]);
  if (n >= c.max_files) throw new HttpError(409, `${c.max_files} fichier(s) au maximum par envoi. Retirez-en un ou faites un deuxième envoi.`);
  await rateLimit(`depot:file:${ipHash(ip)}`, 120, 60, 'Trop de fichiers envoyés depuis cette connexion. Réessayez dans une heure.');
  return createDepotUpload(s.id, file, { formats: DEPOT_FORMATS, maxBytes: c.max_file_mb * MB });
}

export async function removeFile(ip, token, fileId) {
  await rateLimit(`depot:remove:${ipHash(ip)}`, 120, 60, 'Trop de demandes depuis cette connexion. Réessayez dans une heure.');
  const s = await sessionOf(token);
  if (s.order_id) throw new HttpError(409, 'Cette demande est déjà envoyée.');
  return removeDepotFile(s.id, fileId);
}

/**
 * 3. Envoi de la demande. Rien n'est confirmé au client tant que la commande n'est pas créée
 * et que TOUS ses fichiers ne sont pas vérifiés et rattachés. Rejouable : si la connexion a
 * coupé après la création, le même appel renvoie la même référence (aucun doublon).
 */
export async function submit(token, input) {
  const s = await sessionOf(token);
  if (s.order_id) return referenceOf(s.order_id);
  const c = await depotConfig();
  if (!c.enabled) throw new HttpError(503, 'Le dépôt de fichiers est momentanément fermé.');
  const ids = [...new Set(input.file_ids)];
  if (!ids.length) throw new HttpError(400, 'Ajoutez au moins un fichier.');
  if (ids.length > c.max_files) throw new HttpError(400, `${c.max_files} fichier(s) au maximum par envoi.`);
  const rows = await query(`select id, status from uploaded_files where depot_session_id = $1 and id = any($2::uuid[]) and order_id is null`, [s.id, ids]);
  if (rows.length !== ids.length) throw new HttpError(409, 'Un fichier de la liste n’a pas été reçu. Retirez-le et ajoutez-le de nouveau.');
  if (rows.some((r) => r.status === 'rejected')) throw new HttpError(422, 'Un fichier de la liste a été refusé. Retirez-le de la liste avant d’envoyer.');

  const detailed = input.mode === 'detaille';
  const picked = detailed ? cleanDepotOptions(c, input.category, input.options) : { category: null, options: {}, missing: [] };
  if (detailed && input.category && picked.unknown) throw new HttpError(400, 'Cette catégorie n’est plus proposée. Choisissez-en une autre ou utilisez l’envoi rapide.');
  if (picked.missing.length) throw new HttpError(400, `À renseigner : ${picked.missing.join(', ')}.`);

  // Un seul envoi à la fois pour cette session (double clic, deux onglets).
  const claim = await one(`update depot_sessions set claimed_at = now()
                            where id = $1 and order_id is null and (claimed_at is null or claimed_at < now() - interval '3 minutes') returning id`, [s.id]);
  if (!claim) {
    const again = await one('select order_id from depot_sessions where id = $1', [s.id]);
    if (again?.order_id) return referenceOf(again.order_id);
    throw new HttpError(409, 'Envoi déjà en cours : patientez quelques secondes.');
  }
  try {
    // Vérification de chaque fichier (format réel, contenu) ; un refus arrête tout l'envoi.
    for (const r of rows) {
      if (r.status === 'ready') continue;
      try {
        await confirmDepotFile(s.id, r.id);
      } catch (err) {
        const f = await one('select original_name from uploaded_files where id = $1', [r.id]);
        const name = f?.original_name ? `« ${f.original_name} » : ` : '';
        throw new HttpError(err.status || 422, `${name}${err.message}`.slice(0, 400));
      }
    }
    const contactName = (input.name || '').trim();
    const contactPhone = (input.phone || '').trim();
    const message = (input.message || '').trim();
    const details = {
      mode: detailed ? 'detaille' : 'rapide',
      message: message || null,
      category: picked.category,
      options: picked.options,
      options_labels: picked.category ? describeOptions(c, picked.category.id, picked.options) : [],
      contact: { name: contactName || null, phone: contactPhone || null },
      received_at: new Date().toISOString(),
      files: ids.length,
    };
    const o = await one(
      `insert into orders (customer_name, customer_phone, status, origin, client_note, request_details)
       values ($1, $2, 'en_attente', 'depot', $3, $4::jsonb) returning id, number`,
      [contactName ? `${contactName} (dépôt)` : 'Dépôt public', contactPhone, message || null, JSON.stringify(details)],
    );
    const attached = await query(`update uploaded_files set order_id = $1 where depot_session_id = $2 and id = any($3::uuid[]) and status = 'ready' and order_id is null returning id`, [o.id, s.id, ids]);
    if (attached.length !== ids.length) {
      // Situation anormale : on défait la commande, les fichiers restent dans la session.
      await query('update uploaded_files set order_id = null where order_id = $1 returning id', [o.id]);
      await query('delete from orders where id = $1 returning id', [o.id]);
      throw new HttpError(500, 'Vos fichiers n’ont pas pu être enregistrés. Réessayez l’envoi.');
    }
    await query('update depot_sessions set order_id = $2, submitted_at = now() where id = $1 returning id', [s.id, o.id]);
    await logActivity({ id: null, role: 'guest' }, 'order.created', 'order', o.id, { origin: 'depot', files: ids.length, mode: details.mode, category: picked.category?.name || null });
    const summary = [picked.category?.name, message && message.slice(0, 90)].filter(Boolean).join(' — ') || `${ids.length} fichier(s), sans précision`;
    await notifyTeam('orders', {
      kind: 'order.new', title: `Nouveau dépôt ${o.number}`, body: summary, link: `/espace?section=commandes-qr&id=${o.id}`, event: 'order_new',
      details: [['Référence', o.number], ['Origine', 'Dépôt public (QR code / lien)'], ['Fichiers', String(ids.length)], ['Catégorie', picked.category?.name || null], ['Message', message || null], ['Contact', [contactName, contactPhone].filter(Boolean).join(' · ') || null]],
    });
    return { reference: o.number, files: ids.length };
  } catch (err) {
    await query('update depot_sessions set claimed_at = null where id = $1 and order_id is null returning id', [s.id]);
    throw err;
  }
}

async function referenceOf(orderId) {
  const o = await one('select number, (select count(*)::int from uploaded_files where order_id = o.id) as files from orders o where id = $1', [orderId]);
  return { reference: o.number, files: o.files, already: true };
}

/** Réglages complets pour l'administration (avec l'adresse permanente du QR code). */
export async function adminConfig() {
  const c = await depotConfig();
  const [{ n }] = await query(`select count(*)::int as n from orders where origin = 'depot' and status = 'en_attente'`);
  return { ...c, url: `${PUBLIC_SITE}${DEPOT_PATH}`, new_count: n };
}

export async function saveConfig(actor, input) {
  const before = await depotConfig();
  let next;
  try {
    next = normalizeDepot({ ...before, ...input, qr_version: input.regenerate_qr ? before.qr_version + 1 : before.qr_version }, { strict: true });
  } catch (err) {
    throw new HttpError(err.status || 400, err.message);
  }
  await query(`insert into site_settings (key, value, updated_by, updated_at) values ('depot', $1::jsonb, $2, now())
               on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now() returning key`,
  [JSON.stringify(next), actor.id]);
  const changed = ['enabled', 'max_files', 'max_file_mb', 'retention_days', 'qr_version'].filter((k) => before[k] !== next[k]);
  if (JSON.stringify(before.categories) !== JSON.stringify(next.categories)) changed.push('categories');
  await logActivity(actor, 'settings.depot_updated', 'settings', 'depot', { changed, enabled: next.enabled, retention_days: next.retention_days });
  return adminConfig();
}

/**
 * Conservation : fichiers des dépôts terminés, livrés ou annulés effacés après le délai choisi.
 * Jamais une commande nouvelle, en cours ou en attente (files_expire_at est remis à zéro si la
 * commande repart en production). Les commandes et leur historique sont gardés.
 * Protection contre le double passage : chaque commande est « prise » avant l'effacement.
 */
export async function purgeExpired() {
  const due = await query(`select id, number from orders
                            where origin = 'depot' and files_expire_at is not null and files_expire_at <= now() and files_purged_at is null
                              and status in ('terminee', 'livree', 'annulee') order by files_expire_at limit 100`);
  let orders = 0;
  let files = 0;
  let failed = 0;
  for (const o of due) {
    // Prise de la commande : un second passage simultané ne la traite pas deux fois.
    const taken = await one(`update orders set files_purged_at = now()
                              where id = $1 and files_purged_at is null and status in ('terminee', 'livree', 'annulee') and files_expire_at <= now() returning id`, [o.id]);
    if (!taken) continue;
    const r = await purgeOrderFiles(o.id);
    if (r.failed.length) {
      // Échec chez le fournisseur : on rend la main pour une nouvelle tentative au prochain passage.
      await query('update orders set files_purged_at = null where id = $1 returning id', [o.id]);
      failed += r.failed.length;
    }
    if (r.removed.length || r.failed.length) {
      await logActivity({ id: null, role: 'system' }, 'order.files_purged', 'order', o.id, {
        removed: r.removed.map((x) => x.name), failed: r.failed, bytes: r.removed.reduce((t, x) => t + Number(x.size || 0), 0),
      });
    }
    orders += 1;
    files += r.removed.length;
  }
  // Sessions abandonnées (sans commande) de plus de 7 jours : leurs fichiers sont effacés par
  // le nettoyage des envois (24 h) ; la session elle-même n'a plus d'utilité.
  await query(`delete from depot_sessions where order_id is null and created_at < now() - interval '7 days'
                 and not exists (select 1 from uploaded_files f where f.depot_session_id = depot_sessions.id) returning id`);
  return { orders, files, failed };
}

/** Date d'effacement des fichiers quand une commande « dépôt » change de statut. */
export async function retentionFor(status) {
  if (!['terminee', 'livree', 'annulee'].includes(status)) return null;
  const c = await depotConfig();
  return c.retention_days;
}
