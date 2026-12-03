// /api/orders — commandes
//   GET            liste (client : les siennes ; admin : toutes, filtres ?status= &q= &user=)
//   GET ?id=       détail : lignes, fichiers, historique des modifications
//   POST           le client passe commande depuis son espace (arrive « en attente de confirmation »)
//   POST {action: 'cancel', id}          le client annule sa commande tant qu'elle n'est pas confirmée
//   GET ?id=&pdf=1 bon de commande en PDF (client concerné ou équipe)
//   GET ?members=1 collaborateurs à qui confier une commande
//   POST {action: 'comment', id, text}   commentaire interne (équipe)
//   PATCH {id, …}  statut, paiement, lignes, remise, date promise, collaborateur, note (équipe)
//   GET ?presence=1                      commandes ouvertes en ce moment, et par qui (équipe « commandes »)
//   GET ?counts=1                        badge « Commandes par QR » : dépôts non traités jamais ouverts
//   POST {action: 'presence.open'|'presence.beat'|'presence.close', id, tab}
//                                        suivi des ouvertures (un signal toutes les 20 s par onglet)
// Une commande issue d'un devis se crée par POST /api/quotes {action: 'convert'}.
//
// Dépôt public par QR code ou lien /depot (SANS compte, voir services/depot.js) :
//   GET  ?depot=config                         réglages publics du formulaire
//   POST {action: 'depot.start'}               session d'envoi (anti-abus)
//   POST {action: 'depot.file', token, …}      autorisation d'envoi d'un fichier
//   POST {action: 'depot.remove', token, id}   retrait d'un fichier avant l'envoi
//   POST {action: 'depot.submit', token, …}    création de la commande (référence renvoyée)
//   GET  ?depot=admin  /  POST {action: 'depot.settings', …}   réglages (administrateur)
import { z } from 'zod';
import { handler, send, readJson, readQuery, Q, clientIp } from './_lib/http.js';
import { requireUser, requirePermission, requireAdmin, rateLimit, can } from './_lib/auth.js';
import * as depot from './_lib/services/depot.js';
import { createHash } from 'node:crypto';
import { assertRecentMfa } from './_lib/mfa.js';
import { actorOf } from './_lib/activity.js';
import * as s from './_lib/schemas.js';
import * as orders from './_lib/services/orders.js';
import { orderPdf, sendPdf } from './_lib/pdf.js';

// Ce que le client envoie : prestations, quantités, précisions. Jamais de prix ni de statut.
const clientOrderSchema = z.object({
  phone: s.phone('Téléphone ou WhatsApp'),
  items: s.list(s.lineItem.omit({ unit_price_fcfa: true }), 'Prestations', { max: 20 }),
  client_note: s.text('Précisions', { max: 4000 }),
  wanted_on: s.date('Date souhaitée'),
});

const patchSchema = z.object({
  status: s.oneOf(s.ORDER_STATUSES, 'Statut'),
  payment_status: s.oneOf(s.PAYMENT_STATUSES, 'Paiement'),
  amount_paid_fcfa: s.fcfa('Montant encaissé'),
  items: s.list(s.lineItem, 'Lignes', { max: 50 }),
  discount_fcfa: s.fcfa('Remise'),
  due_on: s.date('Date de livraison prévue'),
  admin_note: s.text('Note interne', { max: 4000 }),
  assigned_to: s.optionalUuid('Collaborateur'),
  // Caractéristiques complétées par l'équipe : libellé → valeur (texte court).
  work_specs: z.record(z.string().trim().min(1).max(40), z.string().trim().max(300))
    .refine((o) => Object.keys(o).length <= 30, '30 caractéristiques au maximum.').optional(),
});

const presenceSchema = z.object({
  id: s.uuid('Commande'),
  tab: z.string().regex(/^[A-Za-z0-9_-]{8,40}$/, 'Onglet invalide.'),
});

const depotFileSchema = z.object({
  token: z.string().max(64),
  filename: z.string().min(1).max(300),
  mime_type: z.string().max(200).optional().default(''),
  size: z.number().int().positive(),
});
const depotSubmitSchema = z.object({
  token: z.string().max(64),
  file_ids: z.array(z.string().uuid('Fichier invalide.')).min(1, 'Ajoutez au moins un fichier.').max(20),
  mode: z.enum(['rapide', 'detaille']).default('rapide'),
  category: z.string().trim().max(40).regex(/^[a-z0-9-]*$/, 'Catégorie invalide.').optional().nullable(),
  options: z.record(z.string().max(40), z.union([z.string().max(200), z.number()]).transform(String)).optional().default({})
    .refine((o) => Object.keys(o).length <= 30, 'Trop d’options.'),
  message: z.string().max(2000, 'Message : 2 000 caractères au maximum.').optional().default(''),
  name: z.string().trim().max(80, 'Nom : 80 caractères au maximum.').optional().default(''),
  phone: z.string().trim().max(25).regex(/^[+0-9 ().-]*$/, 'Numéro de téléphone : chiffres seulement.').optional().default(''),
});
const depotSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  max_files: z.number().int().optional(),
  max_file_mb: z.number().int().optional(),
  retention_days: z.number().int().optional(),
  categories: z.array(z.any()).max(20).optional(),
  regenerate_qr: z.boolean().optional(),
});

export default handler({
  async GET(req, res) {
    const d = readQuery(req, { depot: Q.oneOf(['config', 'admin']) });
    if (d.depot === 'config') return send(res, 200, { depot: await depot.publicConfig() }, { 'Cache-Control': 'no-store' });
    if (d.depot === 'admin') {
      await requireAdmin(req);
      return send(res, 200, { depot: await depot.adminConfig() });
    }
    const actor = actorOf(await requireUser(req));
    const f = readQuery(req, {
      id: Q.id('Commande'), pdf: Q.flag, members: Q.flag, status: Q.oneOf(s.ORDER_STATUSES), q: Q.text(100), user: Q.id('Client'),
      origin: Q.oneOf(['depot', 'client', 'devis', 'atelier', 'classique']), presence: Q.flag, counts: Q.flag,
      assigned: z.string().regex(/^(me|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i, 'Filtre invalide.').optional(),
    });
    if (f.presence || f.counts) {
      const user = await requirePermission(req, 'orders');
      await rateLimit(`orders-poll:${user.id}`, 600, 10, 'Trop de requêtes : patientez quelques minutes.');
      if (f.counts) return send(res, 200, { counts: await orders.qrCounts() }, { 'Cache-Control': 'no-store' });
      return send(res, 200, { presence: await orders.openOrders(), ttl: orders.PRESENCE_TTL }, { 'Cache-Control': 'no-store' });
    }
    if (f.id && f.pdf) return sendPdf(res, await orderPdf(actor, f.id));
    if (f.id) return send(res, 200, { order: await orders.getOrder(actor, f.id) });
    if (f.members) {
      await requirePermission(req, 'orders');
      return send(res, 200, { members: await orders.assignableMembers() });
    }
    send(res, 200, { orders: await orders.listOrders(actor, { status: f.status, search: f.q || null, userId: f.user || null, assigned: f.assigned, origin: f.origin || null }) });
  },

  async POST(req, res) {
    const body = await readJson(req);
    // Dépôt public : aucune connexion demandée, tout est contrôlé par services/depot.js.
    if (typeof body.action === 'string' && body.action.startsWith('depot.') && body.action !== 'depot.settings') {
      const ip = clientIp(req);
      if (body.action === 'depot.start') return send(res, 201, await depot.start(ip, { website: String(body.website || ''), elapsed_ms: Number(body.elapsed_ms) }));
      if (body.action === 'depot.file') return send(res, 201, await depot.signFile(ip, body.token, s.parse(depotFileSchema, body)));
      if (body.action === 'depot.remove') return send(res, 200, await depot.removeFile(ip, body.token, s.parse(s.uuid('Fichier'), body.id)));
      if (body.action === 'depot.submit') {
        await rateLimit(`depot:submit:${createHash('sha256').update(ip).digest('hex').slice(0, 32)}`, 40, 60, 'Trop d’envois depuis cette connexion. Réessayez dans une heure.');
        const data = s.parse(depotSubmitSchema, body);
        return send(res, 201, await depot.submit(data.token, data));
      }
      return send(res, 400, { error: 'Action inconnue.' });
    }
    const user = await requireUser(req);
    const actor = actorOf(user);
    if (body.action === 'depot.settings') {
      // Comme les autres réglages du site : administrateur, code Google Authenticator récent.
      assertRecentMfa(await requireAdmin(req));
      return send(res, 200, { depot: await depot.saveConfig(actor, s.parse(depotSettingsSchema, body)) });
    }
    if (typeof body.action === 'string' && body.action.startsWith('presence.')) {
      const member = await requirePermission(req, 'orders');
      await rateLimit(`order-presence:${member.id}`, 600, 10, 'Trop de signaux : patientez quelques minutes.');
      const { id, tab } = s.parse(presenceSchema, body);
      if (body.action === 'presence.open') return send(res, 200, { viewers: await orders.openOrder(actor, id, tab), ttl: orders.PRESENCE_TTL });
      if (body.action === 'presence.beat') return send(res, 200, { viewers: await orders.touchOrder(actor, id, tab), ttl: orders.PRESENCE_TTL });
      if (body.action === 'presence.close') return send(res, 200, await orders.closeOrder(actor, id, tab));
      return send(res, 400, { error: 'Action inconnue.' });
    }
    if (body.action === 'cancel') {
      return send(res, 200, { order: await orders.cancelByClient(actor, s.parse(s.uuid('Commande'), body.id)) });
    }
    if (body.action !== 'comment') {
      // Les commandes viennent des clients. L'équipe les reçoit, les confirme et fait avancer leur statut.
      if (can(user, 'orders') || user.role !== 'client') return send(res, 403, { error: 'Les commandes sont passées par les clients depuis leur espace. Vous les confirmez dans l’onglet Commandes.' });
      await rateLimit(`order:user:${user.id}`, 10, 60, 'Trop de commandes envoyées en une heure. Écrivez-nous sur WhatsApp.');
      const data = s.parse(clientOrderSchema, body);
      if (data.wanted_on && data.wanted_on < new Date().toISOString().slice(0, 10)) return send(res, 400, { error: 'Date souhaitée : choisissez une date à venir.' });
      return send(res, 201, { order: await orders.createClientOrder(actor, data) });
    }
    await requirePermission(req, 'orders');
    const c = s.parse(z.object({ id: s.uuid('Commande'), text: s.text('Commentaire', { min: 1, max: 2000, req: true }) }), body);
    send(res, 201, { order: await orders.addComment(actor, c.id, c.text) });
  },

  async PATCH(req, res) {
    const actor = actorOf(await requirePermission(req, 'orders'));
    const body = await readJson(req);
    const id = s.parse(s.uuid('Commande'), body.id);
    const { id: _id, ...rest } = body;
    send(res, 200, { order: await orders.updateOrder(actor, id, s.parsePatch(patchSchema, rest)) });
  },
});
