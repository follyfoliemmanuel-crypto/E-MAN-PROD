// Espace client et administration : devis, commandes, messages, fichiers, profil.
// Les règles (qui peut faire quoi, quand) sont appliquées par le serveur ; l'écran
// n'affiche que les actions que le serveur autorise (champ « allowed »).
import React, { useCallback, useEffect, useState, useRef, useMemo } from 'react';
import { useLive } from '../lib/live.js';
import { MessageCircle, Paperclip, Plus, Trash2, X, Download, Search, Eye } from 'lucide-react';
import { useApp } from '../context.js';
import { useOrderOpen, useOpenOrders, openedLabel } from '../lib/orderPresence.js';
import { LimitHint } from '../lib/limits.jsx';
import {
  DEMO, QUOTE_LABELS, ORDER_LABELS, CLIENT_ORDER_LABELS, PAYMENT_LABELS, DEPOT_LABELS,
  fetchQuotes, getQuote, updateQuote, quoteStatus, convertQuote,
  fetchOrders, getOrder, updateOrder, fetchMessages, sendMessage, uploadFile, fileUrl,
  fetchAccount, saveAccount, formatAmount, formatDate, quotePdfUrl, orderPdfUrl, space,
} from '../lib/api.js';
import { OrderBilling } from './space/billing.jsx';
import { DepotRequest, WorkSpecs, OrderFilesPanel } from './space/depotOrder.jsx';
import { useConfirm } from './space/ui.jsx';

const waLink = (phone, text) => `https://wa.me/${String(phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
const QUOTE_TONE = { nouveau: 'new', en_etude: 'work', envoye: 'work', accepte: 'done', refuse: 'off', expire: 'off', annule: 'off' };
const ORDER_TONE = { en_attente: 'new', confirmee: 'work', en_production: 'work', en_suspens: 'wait', terminee: 'work', livree: 'done', annulee: 'off' };
const HISTORY_LABELS = {
  'quote.created': 'Demande reçue', 'quote.updated': 'Devis modifié', 'quote.status_changed': 'Statut', 'quote.converted': 'Commande créée',
  'order.created': 'Commande créée', 'order.updated': 'Commande modifiée', 'order.status_changed': 'Statut',
  'file.uploaded': 'Fichier ajouté', 'file.deleted': 'Fichier retiré', 'migration.imported': 'Reprise de l’ancienne demande',
  'order.specs_updated': 'Caractéristiques modifiées', 'order.opened': 'Ouverte', 'order.files_purged': 'Fichiers effacés (fin de conservation)',
};

function useLoader(fn, deps) {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  // Une relecture en arrière-plan qui échoue (réseau coupé, temps réel) garde l'affichage en place
  // au lieu de le remplacer par une erreur : seule la PREMIÈRE lecture d'un élément affiche l'erreur.
  const shownFor = useRef(null);
  const key = useMemo(() => ({}), deps); // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const data = await fn();
      shownFor.current = key;
      setState({ loading: false, data, error: '' });
    } catch (e) {
      setState((s) => (shownFor.current === key && s.data ? { ...s, loading: false } : { loading: false, data: null, error: e.message }));
    }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  return [state, load];
}

/** Date et heure : « 3 déc. 2026 à 10:42 ». */
const dateTime = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
/** Étape de traitement, distincte de l'ouverture (ouvrir ne traite jamais une commande). */
export const STAGE = { en_attente: 'non_traitee', confirmee: 'en_cours', en_production: 'en_cours', en_suspens: 'en_cours', terminee: 'traitee', livree: 'traitee', annulee: 'annulee' };
export const STAGE_LABELS = { non_traitee: 'Non traitée', en_cours: 'En cours de traitement', traitee: 'Traitée', annulee: 'Annulée' };
const STAGE_TONE = { non_traitee: 'new', en_cours: 'work', traitee: 'done', annulee: 'off' };

const Empty = ({ filtered, what }) => <p className="empty">{filtered ? 'Aucun résultat pour cette recherche.' : `Aucun${what.endsWith('e') ? 'e' : ''} ${what} pour le moment.`}</p>;

// ---------------------------------------------------------------------------
// Devis
// ---------------------------------------------------------------------------
export function QuotesPanel({ isAdmin, notify, search, onChanged, initialId = null }) {
  const [open, setOpen] = useState(initialId);
  const [status, setStatus] = useState('');
  const [{ loading, data, error }, reload] = useLoader(() => fetchQuotes(status ? { status } : {}), [status]);
  useLive((n) => n.kind.startsWith('quote.'), () => reload(), [status]);
  const rows = (data || []).filter((q) => !search || [q.number, q.customer_name, q.customer_phone, q.summary].join(' ').toLowerCase().includes(search));
  const refresh = () => { reload(); onChanged?.(); };
  if (loading && !data) return <p className="empty">Chargement…</p>;
  if (error) return <p className="formError" role="alert">{error}</p>;
  return (
    <>
      <div className="filterBar slim">
        <select aria-label="Filtrer par statut" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Tous les statuts</option>{Object.entries(QUOTE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {open && <QuoteDetail id={open} isAdmin={isAdmin} notify={notify} onClose={() => setOpen(null)} onChanged={refresh} />}
      {!rows.length ? <Empty filtered={Boolean(search || status)} what="demande de devis" /> : (
        <div className="tableScroll">
          <table className="table">
            <thead><tr>
              <th scope="col">Numéro</th>{isAdmin && <th scope="col">Client</th>}<th scope="col">Prestations</th>
              <th scope="col">Statut</th><th scope="col">Total</th><th scope="col"><span className="sr">Ouvrir</span></th>
            </tr></thead>
            <tbody>
              {rows.map((q) => (
                <tr key={q.id} className={open === q.id ? 'current' : undefined}>
                  <td className="ref">{q.number}<small>{formatDate(q.created_at)}</small></td>
                  {isAdmin && <td>{q.customer_name}<small>{q.customer_phone}</small></td>}
                  <td className="wide">{q.summary}{q.order_number && <small>Commande {q.order_number}</small>}</td>
                  <td><span className={`tag ${QUOTE_TONE[q.status]}`}>{QUOTE_LABELS[q.status]}</span></td>
                  <td className="num">{q.total_fcfa ? formatAmount(q.total_fcfa) : 'À chiffrer'}</td>
                  <td><button type="button" className="btn btnGhost btnSmall" onClick={() => setOpen(q.id)} aria-label={`Ouvrir le devis ${q.number}`}>Ouvrir</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const QUOTE_ACTIONS = {
  admin: { en_etude: 'Mettre en étude', envoye: 'Envoyer le devis au client', accepte: 'Marquer comme accepté', refuse: 'Marquer comme refusé', expire: 'Marquer comme expiré', annule: 'Annuler la demande' },
  client: { accepte: 'Accepter le devis', refuse: 'Refuser le devis', annule: 'Annuler ma demande' },
};

function QuoteDetail({ id, isAdmin, notify, onClose, onChanged }) {
  const confirm = useConfirm();
  const [{ loading, data: q, error }, reload] = useLoader(() => getQuote(id), [id]);
  // Côté client : le devis envoyé ou mis à jour par l'atelier s'affiche aussitôt (l'équipe garde sa saisie en cours).
  useLive((n) => !isAdmin && n.kind.startsWith('quote.') && String(n.link || '').includes(id), () => reload(), [id, isAdmin], { resync: !isAdmin });
  const [busy, setBusy] = useState(false);
  const run = async (fn, done) => {
    setBusy(true);
    try {
      await fn();
      if (done) notify(done);
      await reload();
      onChanged();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  if (loading && !q) return <section className="recordPanel"><p className="muted">Chargement…</p></section>;
  if (error) return <section className="recordPanel"><p className="formError" role="alert">{error}</p></section>;
  const readOnly = Boolean(q.read_only);
  const editable = isAdmin && !readOnly && ['nouveau', 'en_etude'].includes(q.status);
  const labels = isAdmin ? QUOTE_ACTIONS.admin : QUOTE_ACTIONS.client;
  return (
    <section className="recordPanel" aria-labelledby={`devis-${q.id}`}>
      <header className="recordHead">
        <div>
          <h2 id={`devis-${q.id}`} className="subTitle">Devis {q.number}</h2>
          <p className="muted">
            Reçu le {formatDate(q.created_at)}
            {q.sent_at && <> · envoyé le {formatDate(q.sent_at)}</>}
            {q.valid_until && <> · valable jusqu’au {formatDate(q.valid_until)}</>}
          </p>
        </div>
        <span className={`tag ${QUOTE_TONE[q.status]}`}>{QUOTE_LABELS[q.status]}</span>
        <button type="button" className="iconBtn" onClick={onClose} aria-label="Fermer le devis"><X size={18} aria-hidden="true" /></button>
      </header>

      {isAdmin && (
        <p className="recordClient">
          <strong>{q.customer_name}</strong>{q.customer_company && ` · ${q.customer_company}`}{' · '}
          <a className="waLink" href={waLink(q.customer_phone, `Bonjour ${q.customer_name}, ici E-MAN PROD au sujet de votre demande ${q.number}.`)} target="_blank" rel="noreferrer"><MessageCircle size={13} aria-hidden="true" />{q.customer_phone}</a>
          {q.customer_email && ` · ${q.customer_email}`}
          {!q.user_id && <span className="muted"> · sans compte client</span>}
        </p>
      )}
      {q.message && <blockquote className="recordMessage">{q.message}</blockquote>}

      {editable ? <ItemsEditor quote={q} busy={busy} onSave={(patch) => run(() => updateQuote(q.id, patch), 'Devis enregistré.')} />
        : <ItemsTable items={q.items} subtotal={q.subtotal_fcfa} discount={q.discount_fcfa} total={q.total_fcfa} />}

      <div className="recordActions">
        {(q.allowed || []).filter((to) => labels[to]).map((to) => (
          <button key={to} type="button" disabled={busy} className={`btn btnSmall ${['accepte', 'envoye'].includes(to) ? 'btnPrimary' : to === 'annule' || to === 'refuse' ? 'btnDangerGhost' : 'btnGhost'}`}
            onClick={async () => {
              const ask = { annule: ['Annuler ce devis ?', 'Il restera dans l’historique avec le statut « Annulé ».'], refuse: [isAdmin ? 'Marquer ce devis comme refusé ?' : 'Refuser ce devis ?', 'Vous pourrez toujours faire une nouvelle demande.'], accepte: [isAdmin ? 'Marquer ce devis comme accepté ?' : `Accepter le devis de ${formatAmount(q.total_fcfa)} ?`, isAdmin ? 'À faire si le client a donné son accord par téléphone ou WhatsApp.' : 'L’atelier confirmera la commande et ses modalités (acompte, délai).'], envoye: ['Envoyer ce devis au client ?', q.user_id ? 'Il le verra dans son espace et sera prévenu.' : 'Ce client n’a pas de compte : envoyez-lui aussi le PDF par WhatsApp ou e-mail.'] }[to];
              if (ask && !(await confirm({ title: ask[0], text: ask[1], confirm: labels[to], danger: to === 'annule' || to === 'refuse' }))) return;
              run(() => quoteStatus(q.id, to), `Devis ${q.number} : ${QUOTE_LABELS[to].toLowerCase()}.`);
            }}>
            {labels[to]}
          </button>
        ))}
        {isAdmin && q.status === 'accepte' && !q.order && (
          <button type="button" disabled={busy} className="btn btnPrimary btnSmall" onClick={() => run(async () => {
            const o = await convertQuote(q.id);
            notify(`Commande ${o.number} créée.`);
          })}>Créer la commande</button>
        )}
        {q.order && <span className="muted">Commande {q.order.number}</span>}
        {(isAdmin || !['nouveau', 'en_etude'].includes(q.status)) && <a className="btn btnGhost btnSmall" href={quotePdfUrl(q.id)}><Download size={15} aria-hidden="true" /> Télécharger le PDF{isAdmin && ['nouveau', 'en_etude'].includes(q.status) ? ' (brouillon)' : ''}</a>}
      </div>

      <div className="recordGrid">
        <Files list={q.files} purpose="quote" targetId={q.id} canAdd={!readOnly && !['annule', 'refuse', 'expire'].includes(q.status)} notify={notify} onAdded={reload} />
        <History items={q.history} labels={QUOTE_LABELS} withActor={readOnly} />
      </div>
      {readOnly ? <p className="hint">Devis d’origine de la commande, en lecture seule. Le modifier ou y répondre demande le droit « Devis ».</p>
        : <Thread target={{ quote_id: q.id }} isAdmin={isAdmin} notify={notify} />}
    </section>
  );
}

function ItemsTable({ items, subtotal, discount, total }) {
  return (
    <div className="tableScroll">
      <table className="table itemsTable">
        <thead><tr><th scope="col">Prestation</th><th scope="col">Quantité</th><th scope="col">Prix unitaire</th><th scope="col">Montant</th></tr></thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td className="wide">{i.label}{i.description && <small>{i.description}</small>}</td>
              <td className="num">{Number(i.quantity).toLocaleString('fr-FR')} {i.unit || ''}</td>
              <td className="num">{formatAmount(i.unit_price_fcfa)}</td>
              <td className="num">{i.line_total_fcfa === null ? '—' : formatAmount(i.line_total_fcfa)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {discount > 0 && <tr><td colSpan={3}>Remise</td><td className="num">− {formatAmount(discount)}</td></tr>}
          <tr><td colSpan={3}><strong>Total</strong>{subtotal !== total && <small>Sous-total {formatAmount(subtotal)}</small>}</td><td className="num"><strong>{items.some((i) => i.unit_price_fcfa === null) ? 'À chiffrer' : formatAmount(total)}</strong></td></tr>
        </tfoot>
      </table>
    </div>
  );
}

export function ItemsEditor({ quote, busy, onSave, withValidity = true, saveLabel = 'Enregistrer le devis' }) {
  const fromQuote = () => quote.items.map((i) => ({ service_slug: i.service_slug, label: i.label, description: i.description || '', quantity: i.quantity, unit: i.unit || '', unit_price_fcfa: i.unit_price_fcfa ?? '' }));
  const [items, setItems] = useState(fromQuote);
  const [discount, setDiscount] = useState(quote.discount_fcfa || '');
  const [validUntil, setValidUntil] = useState(quote.valid_until || '');
  useEffect(() => { setItems(fromQuote()); setDiscount(quote.discount_fcfa || ''); }, [quote]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (i, k) => (e) => setItems((list) => list.map((it, j) => (j === i ? { ...it, [k]: e.target.value } : it)));
  const lineTotal = (it) => (it.unit_price_fcfa === '' ? null : Math.round(Number(it.quantity || 0) * Number(it.unit_price_fcfa)));
  const sub = items.reduce((s, it) => s + (lineTotal(it) || 0), 0);
  return (
    <form className="itemsEditor" onSubmit={(e) => {
      e.preventDefault();
      onSave({ items, discount_fcfa: discount === '' ? 0 : discount, ...(withValidity && validUntil ? { valid_until: validUntil } : {}) });
    }}>
      <div className="tableScroll">
        <table className="table itemsTable">
          <thead><tr><th scope="col">Prestation</th><th scope="col">Quantité</th><th scope="col">Unité</th><th scope="col">Prix unitaire (FCFA)</th><th scope="col">Montant</th><th scope="col"><span className="sr">Retirer</span></th></tr></thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <td className="wide">
                  <input aria-label={`Intitulé de la ligne ${i + 1}`} required minLength={2} maxLength={160} value={it.label} onChange={set(i, 'label')} />
                  <input aria-label={`Détail de la ligne ${i + 1}`} className="soft" maxLength={2000} value={it.description} onChange={set(i, 'description')} placeholder="Détail (format, finition…)" />
                </td>
                <td><input aria-label={`Quantité, ligne ${i + 1}`} className="amount" type="number" min="0.01" step="any" required value={it.quantity} onChange={set(i, 'quantity')} /></td>
                <td><input aria-label={`Unité, ligne ${i + 1}`} className="unit" maxLength={30} value={it.unit} onChange={set(i, 'unit')} placeholder="pièce" /></td>
                <td><input aria-label={`Prix unitaire, ligne ${i + 1}`} className="amount" type="number" min="0" step="1" inputMode="numeric" value={it.unit_price_fcfa} onChange={set(i, 'unit_price_fcfa')} placeholder="À chiffrer" /></td>
                <td className="num">{lineTotal(it) === null ? '—' : formatAmount(lineTotal(it))}</td>
                <td>{items.length > 1 && <button type="button" className="iconBtn" onClick={() => setItems((l) => l.filter((_, j) => j !== i))} aria-label={`Retirer la ligne ${i + 1}`}><Trash2 size={16} aria-hidden="true" /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="itemsFoot">
        <button type="button" className="btn btnGhost btnSmall" onClick={() => setItems((l) => [...l, { label: '', description: '', quantity: 1, unit: '', unit_price_fcfa: '' }])}><Plus size={16} aria-hidden="true" /> Ajouter une ligne</button>
        <label className="field inline"><span className="fieldLabel">Remise (FCFA)</span><input className="amount" type="number" min="0" step="1" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>
        {withValidity && <label className="field inline"><span className="fieldLabel">Valable jusqu’au</span><input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></label>}
        <p className="itemsTotal">Total : <strong>{formatAmount(Math.max(sub - Number(discount || 0), 0))}</strong></p>
        <button className="btn btnPrimary btnSmall" disabled={busy}>{busy ? 'Enregistrement…' : saveLabel}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Commandes
// ---------------------------------------------------------------------------
export function OrdersPanel({ isAdmin, notify, search: initialSearch = '', onChanged, initialId = null, scope = null }) {
  // scope : « qr » = commandes reçues par QR code (dépôt public) ; « classic » = toutes les autres.
  // Une seule table de commandes : les deux listes sont deux vues des mêmes données.
  const qr = scope === 'qr';
  const { user } = useApp();
  const [open, setOpen] = useState(initialId);
  const [status, setStatus] = useState('');
  const [stage, setStage] = useState(qr ? 'a_traiter' : '');
  const [mine, setMine] = useState(false);
  const [origin, setOrigin] = useState('');
  const [view, setView] = useState('');
  const [q, setQ] = useState(initialSearch);
  const sentOrigin = qr ? 'depot' : scope === 'classic' ? (origin || 'classique') : origin;
  const [{ loading, data, error }, reload] = useLoader(() => fetchOrders({ status, origin: sentOrigin, ...(mine ? { assigned: 'me' } : {}) }), [status, mine, sentOrigin]);
  // Nouvelle commande d'un client, changement de statut : la liste se met à jour toute seule.
  useLive((n) => n.kind.startsWith('order.'), () => reload(), [status, mine, sentOrigin]);
  const openNow = useOpenOrders(isAdmin);
  // Une commande vient d'être ouverte ou libérée : la liste se relit (dernière ouverture, filtres).
  const openKey = Object.keys(openNow).sort().join(',');
  const firstOpenKey = useRef(true);
  useEffect(() => { if (firstOpenKey.current) { firstOpenKey.current = false; return; } reload(); }, [openKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const search = q.trim().toLowerCase();
  const rows = (data || []).filter((o) => (!search || [o.number, o.customer_name, o.customer_phone, o.summary, o.request_details?.message, o.request_details?.category?.name].join(' ').toLowerCase().includes(search))
    && (!stage || (stage === 'a_traiter' ? ['non_traitee', 'en_cours'].includes(STAGE[o.status]) : STAGE[o.status] === stage))
    && (view !== 'ouvertes' || openNow[o.id]?.length) && (view !== 'jamais' || !o.last_opened_at));
  const LABELS = isAdmin ? (qr ? DEPOT_LABELS : ORDER_LABELS) : CLIENT_ORDER_LABELS;
  const pending = isAdmin && !status ? (data || []).filter((o) => o.status === 'en_attente').length : 0;
  const pendingDepot = isAdmin && !status && !scope ? (data || []).filter((o) => o.status === 'en_attente' && o.origin === 'depot').length : 0;
  const labelOf = (o) => (isAdmin && o.origin === 'depot' ? DEPOT_LABELS : LABELS)[o.status];
  const depotSummary = (o) => {
    const r = o.request_details || {};
    return [r.category?.name, r.message && (r.message.length > 70 ? `${r.message.slice(0, 70)}…` : r.message)].filter(Boolean).join(' — ') || 'Sans précision (à voir avec le client)';
  };
  const opening = (o) => {
    const live = openNow[o.id];
    if (live?.length) return <span className="tag opened" title={`Depuis ${dateTime(live[0].since)}`}><Eye size={12} aria-hidden="true" /> {openedLabel(live, user?.id)}</span>;
    if (o.last_opened_at) return <small>Dernière ouverture : {o.last_opened_name || 'membre retiré'}, {dateTime(o.last_opened_at)}</small>;
    return isAdmin ? <small className="neverOpened">Jamais ouverte</small> : null;
  };
  if (loading && !data) return <p className="empty">Chargement…</p>;
  if (error) return <p className="formError" role="alert">{error}</p>;
  const filtered = Boolean(search || status || mine || origin || view || (stage && stage !== 'a_traiter'));
  return (
    <>
      <div className="filterBar slim">
        {isAdmin && (
          <label className="searchBox"><Search size={16} aria-hidden="true" /><span className="sr">Rechercher</span>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={qr ? 'Référence, nom, téléphone, message' : 'Numéro, client, téléphone, prestation'} /></label>
        )}
        {isAdmin && (
          <select aria-label="Filtrer par étape de traitement" value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="">Toutes les étapes</option><option value="a_traiter">À traiter (non traitées et en cours)</option>
            {Object.entries(STAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        )}
        <select aria-label="Filtrer par statut" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Tous les statuts</option>{Object.entries(LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {isAdmin && !qr && (
          <select aria-label="Filtrer par origine" value={origin} onChange={(e) => setOrigin(e.target.value)}>
            {scope === 'classic'
              ? <><option value="">Toutes les commandes classiques</option><option value="client">Espace client</option><option value="devis">Devis accepté</option><option value="atelier">Créée par l’atelier</option></>
              : <><option value="">Toutes les origines</option><option value="depot">Dépôt par QR code</option><option value="client">Espace client</option><option value="devis">Devis accepté</option></>}
          </select>
        )}
        {isAdmin && (
          <select aria-label="Filtrer par ouverture" value={view} onChange={(e) => setView(e.target.value)}>
            <option value="">Ouvertes ou non</option><option value="ouvertes">Ouvertes en ce moment</option><option value="jamais">Jamais ouvertes</option>
          </select>
        )}
        {isAdmin && <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Seulement celles qui me sont confiées</label>}
      </div>
      {pending > 0 && (
        <p className="notice pendingOrders" role="status">
          <strong>{qr ? (pending === 1 ? '1 nouveau dépôt attend' : `${pending} nouveaux dépôts attendent`) : (pending === 1 ? '1 nouvelle commande attend' : `${pending} nouvelles commandes attendent`)} votre {qr ? 'prise en charge' : 'confirmation'}{pendingDepot ? ` (dont ${pendingDepot} reçue${pendingDepot > 1 ? 's' : ''} par QR code)` : ''}.</strong>{' '}
          <button type="button" className="linkBtn" onClick={() => { setStage(''); setStatus('en_attente'); }}>Les afficher</button>
        </p>
      )}
      {open && <OrderDetail id={open} isAdmin={isAdmin} notify={notify} onClose={() => { setOpen(null); reload(); }} onChanged={() => { reload(); onChanged?.(); }} />}
      {!rows.length ? <Empty filtered={filtered} what={qr ? 'commande par QR code' : 'commande'} /> : qr ? (
        <div className="tableScroll">
          <table className="table qrOrders">
            <thead><tr>
              <th scope="col">Référence</th><th scope="col">Client</th><th scope="col">Documents et demande</th>
              <th scope="col">Traitement</th><th scope="col">Ouverture</th><th scope="col"><span className="sr">Ouvrir</span></th>
            </tr></thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id} className={[open === o.id && 'current', openNow[o.id]?.length && 'isOpened', o.status === 'en_attente' && !o.last_opened_at && 'isNew'].filter(Boolean).join(' ') || undefined}>
                  <td className="ref">{o.number}<small>Reçue le {dateTime(o.created_at)}</small><small><span className="tag qr">QR code</span></small></td>
                  <td>{o.customer_name === 'Dépôt public' ? <span className="muted">Non renseigné</span> : o.customer_name.replace(/ \(dépôt\)$/, '')}{o.customer_phone && <small>{o.customer_phone}</small>}</td>
                  <td className="wide">{depotSummary(o)}<small>{o.files_count} document{o.files_count > 1 ? 's' : ''} ou photo{o.files_count > 1 ? 's' : ''}{o.files_purged_at ? ' (effacés)' : ''}</small>{o.assigned_name && <small>Suivie par {o.assigned_name}</small>}</td>
                  <td><span className={`tag ${STAGE_TONE[STAGE[o.status]]}`}>{STAGE_LABELS[STAGE[o.status]]}</span><small>{labelOf(o)}</small></td>
                  <td>{opening(o)}</td>
                  <td><button type="button" className={`btn btnSmall ${o.status === 'en_attente' ? 'btnPrimary' : 'btnGhost'}`} onClick={() => setOpen(o.id)} aria-label={`${o.status === 'en_attente' ? 'Traiter' : 'Ouvrir'} la commande ${o.number}`}>{o.status === 'en_attente' ? 'Traiter' : 'Ouvrir'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="tableScroll">
          <table className="table">
            <thead><tr>
              <th scope="col">Numéro</th>{isAdmin && <th scope="col">Client</th>}<th scope="col">Prestations</th>
              <th scope="col">Statut</th><th scope="col">Paiement</th><th scope="col">Total</th><th scope="col"><span className="sr">Ouvrir</span></th>
            </tr></thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id} className={[open === o.id && 'current', openNow[o.id]?.length && 'isOpened'].filter(Boolean).join(' ') || undefined}>
                  <td className="ref">{o.number}<small>{formatDate(o.created_at)}</small>{o.origin === 'depot' && isAdmin && <small><span className="tag qr">QR code</span></small>}{isAdmin && openNow[o.id]?.length > 0 && <small>{opening(o)}</small>}</td>
                  {isAdmin && <td>{o.customer_name}<small>{o.customer_phone}</small></td>}
                  <td className="wide">{o.origin === 'depot' && isAdmin && !o.summary ? <>{depotSummary(o)}<small>{o.files_count} fichier{o.files_count > 1 ? 's' : ''}</small></> : o.summary}{o.due_on && <small>Prévue le {formatDate(o.due_on)}</small>}{isAdmin && o.assigned_name && <small>Suivie par {o.assigned_name}</small>}</td>
                  <td><span className={`tag ${ORDER_TONE[o.status]}`}>{labelOf(o)}</span></td>
                  <td>{o.status === 'en_attente' ? '—' : PAYMENT_LABELS[o.payment_status]}</td>
                  <td className="num">{o.status === 'en_attente' && !o.total_fcfa ? (isAdmin ? 'À chiffrer' : 'À confirmer') : formatAmount(o.total_fcfa)}</td>
                  <td><button type="button" className={`btn btnSmall ${isAdmin && o.status === 'en_attente' ? 'btnPrimary' : 'btnGhost'}`} onClick={() => setOpen(o.id)} aria-label={`${isAdmin && o.status === 'en_attente' ? 'Traiter' : 'Ouvrir'} la commande ${o.number}`}>{isAdmin && o.status === 'en_attente' ? 'Traiter' : 'Ouvrir'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function OrderDetail({ id, isAdmin, notify, onClose, onChanged }) {
  const confirm = useConfirm();
  const [{ loading, data: o, error }, reload] = useLoader(() => getOrder(id), [id]);
  useLive((n) => !isAdmin && (n.kind.startsWith('order.') || n.kind.startsWith('invoice.') || n.kind.startsWith('payment.')) && String(n.link || '').includes(id), () => reload(), [id, isAdmin], { resync: !isAdmin });
  const [{ data: members }] = useLoader(() => (isAdmin ? space.members().then((r) => r.members) : Promise.resolve([])), [isAdmin]);
  // Équipe : la commande est annoncée « ouverte » à tous les membres tant que cette fiche est affichée.
  const { user } = useApp();
  const viewers = useOrderOpen(id, isAdmin);
  const [showQuote, setShowQuote] = useState(false);
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  useEffect(() => { if (o) setV({ status: o.status, due_on: o.due_on || '', admin_note: o.admin_note || '', assigned_to: o.assigned_to || '' }); }, [o]);
  if (loading && !o) return <section className="recordPanel"><p className="muted">Chargement…</p></section>;
  if (error) return <section className="recordPanel"><p className="formError" role="alert">{error}</p></section>;
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault();
    const patch = {};
    if (v.status !== o.status) patch.status = v.status;
    if ((v.due_on || null) !== (o.due_on || null)) patch.due_on = v.due_on;
    if ((v.admin_note || '') !== (o.admin_note || '')) patch.admin_note = v.admin_note;
    if ((v.assigned_to || '') !== (o.assigned_to || '')) patch.assigned_to = v.assigned_to || null;
    if (!Object.keys(patch).length) return notify('Aucune modification.');
    if (patch.status === 'annulee' && !(await confirm({ title: `Annuler la commande ${o.number} ?`, text: 'Le client sera prévenu. Une commande annulée ne peut plus être relancée.', confirm: 'Annuler la commande', danger: true }))) return;
    if (patch.status === 'livree' && !(await confirm({ title: 'Marquer la commande comme livrée ?', text: 'Ses lignes et sa date ne pourront plus être modifiées.', confirm: 'Marquer livrée' }))) return;
    setBusy(true);
    try {
      await updateOrder(o.id, patch);
      notify(`Commande ${o.number} enregistrée.`);
      await reload();
      onChanged();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  const closed = ['livree', 'annulee'].includes(o.status);
  const isDepot = o.origin === 'depot';
  const LABELS = isAdmin ? (isDepot ? DEPOT_LABELS : ORDER_LABELS) : CLIENT_ORDER_LABELS;
  const waiting = o.status === 'en_attente';
  const may = (to) => (o.allowed || []).includes(to);
  const others = viewers.filter((x) => x.user_id !== user?.id);
  async function decide(to) {
    if (to === 'annulee' && !isDepot && !(await confirm({ title: `Refuser la commande ${o.number} ?`, text: 'Le client est prévenu dans son espace et par e-mail. Pensez à lui écrire pourquoi (messages ci-dessous ou WhatsApp).', confirm: 'Refuser la commande', danger: true }))) return;
    if (to === 'annulee' && isDepot && !(await confirm({ title: `Annuler le dépôt ${o.number} ?`, text: 'La demande et son historique restent consultables ; les fichiers seront effacés après la durée de conservation.', confirm: 'Annuler la demande', danger: true }))) return;
    if (to === 'confirmee' && !isDepot && !o.total_fcfa && !(await confirm({ title: 'Confirmer sans prix ?', text: 'Aucun prix n’est fixé pour l’instant. Vous pourrez encore modifier les lignes et les prix pendant la production.', confirm: 'Confirmer quand même' }))) return;
    setBusy(true);
    try {
      await updateOrder(o.id, { status: to, ...(v?.due_on && v.due_on !== (o.due_on || '') ? { due_on: v.due_on } : {}) });
      notify(isDepot ? `${o.number} : ${DEPOT_LABELS[to].toLowerCase()}.` : to === 'confirmee' ? `Commande ${o.number} confirmée. Le client est prévenu.` : `Commande ${o.number} refusée. Le client est prévenu.`);
      await reload();
      onChanged();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function cancelMine() {
    if (!(await confirm({ title: `Annuler la commande ${o.number} ?`, text: 'L’atelier ne l’a pas encore confirmée : elle sera simplement annulée.', confirm: 'Annuler ma commande', danger: true }))) return;
    setBusy(true);
    try { await space.cancelOrder(o.id); notify(`Commande ${o.number} annulée.`); await reload(); onChanged(); } catch (err) { notify(err.message, 'error'); } finally { setBusy(false); }
  }
  return (
    <section className="recordPanel" aria-labelledby={`commande-${o.id}`}>
      <header className="recordHead">
        <div>
          <h2 id={`commande-${o.id}`} className="subTitle">Commande {o.number}</h2>
          <p className="muted">
            {isDepot ? 'Reçue par dépôt public (QR code)' : o.origin === 'client' ? 'Envoyée' : 'Créée'} le {isAdmin ? dateTime(o.created_at) : formatDate(o.created_at)}
            {o.quote_number && (isAdmin && o.quote_id
              ? <> · <button type="button" className="linkBtn" aria-expanded={showQuote} onClick={() => setShowQuote((x) => !x)}>devis {o.quote_number}</button></>
              : <> · devis {o.quote_number}</>)}
            {o.wanted_on && <> · souhaitée pour le {formatDate(o.wanted_on)}</>}
            {o.due_on && <> · prévue le {formatDate(o.due_on)}</>}{o.delivered_at && <> · livrée le {formatDate(o.delivered_at)}</>}
          </p>
        </div>
        {isAdmin && o.stage && <span className={`tag ${STAGE_TONE[o.stage]}`}>{STAGE_LABELS[o.stage]}</span>}
        <span className={`tag ${ORDER_TONE[o.status]}`}>{LABELS[o.status]}</span>
        <button type="button" className="iconBtn" onClick={onClose} aria-label="Fermer la commande"><X size={18} aria-hidden="true" /></button>
      </header>
      {isAdmin && (
        <p className={`openingBar${others.length ? ' shared' : ''}`} role="status">
          <Eye size={15} aria-hidden="true" />
          <span>
            {others.length ? <><strong>{openedLabel(others, user?.id).replace('Ouverte par', 'Déjà ouverte par')}</strong> (depuis {dateTime(others[0].since)}). </> : <>Ouverte par vous. Les autres membres le voient. </>}
            <span className="muted">Ouvrir une commande ne la marque pas comme traitée.</span>
          </span>
        </p>
      )}
      {isAdmin && showQuote && o.quote_id && <QuoteDetail id={o.quote_id} isAdmin notify={notify} onClose={() => setShowQuote(false)} onChanged={() => {}} />}
      {isAdmin && isDepot && !o.customer_phone && <p className="recordClient"><strong>{o.customer_name}</strong> · client non identifié : il a reçu la référence <strong>{o.number}</strong> à présenter à l’accueil.</p>}
      {isAdmin && (!isDepot || o.customer_phone) && <p className="recordClient"><strong>{o.customer_name}</strong> · <a className="waLink" href={waLink(o.customer_phone, `Bonjour ${o.customer_name}, ici E-MAN PROD au sujet de votre commande ${o.number}.`)} target="_blank" rel="noreferrer"><MessageCircle size={13} aria-hidden="true" />{o.customer_phone}</a>
        {o.customer && <span className="muted">{[o.customer.email, o.customer.company_name, o.customer.city, o.customer.whatsapp && o.customer.whatsapp !== o.customer_phone && `WhatsApp ${o.customer.whatsapp}`, `${o.customer.orders_count} commande${o.customer.orders_count > 1 ? 's' : ''} au total`].filter(Boolean).map((x) => ` · ${x}`).join('')}</span>}</p>}
      {!isAdmin && waiting && <p className="notice" role="status">Commande envoyée. L’atelier la vérifie et vous confirme le prix et la date. Vous serez prévenu ici et par e-mail.</p>}
      {!isAdmin && o.status === 'terminee' && <p className="notice" role="status">Votre commande est prête. Contactez-nous pour convenir du retrait ou de la livraison.</p>}
      {isAdmin && isDepot && ['en_attente', 'en_suspens'].includes(o.status) && (
        <div className="decisionBox">
          <p><strong>{waiting ? 'Nouveau dépôt de fichiers.' : 'En attente de précisions du client.'}</strong> Ouvrez les fichiers et lisez la demande. Il manque une information ? Voyez-la avec le client, complétez les caractéristiques, puis prenez la demande en charge.</p>
          <div className="formActions">
            {may('confirmee') && <button type="button" className="btn btnPrimary btnSmall" disabled={busy} onClick={() => decide('confirmee')}>Prendre en charge</button>}
            {waiting && may('en_suspens') && <button type="button" className="btn btnGhost btnSmall" disabled={busy} onClick={() => decide('en_suspens')}>Mettre en attente</button>}
            {may('annulee') && <button type="button" className="btn btnGhost btnSmall" disabled={busy} onClick={() => decide('annulee')}>Annuler</button>}
          </div>
        </div>
      )}
      {isAdmin && waiting && !isDepot && (
        <div className="decisionBox">
          <p><strong>Nouvelle commande du client.</strong> Vérifiez les lignes, fixez les prix et la date promise si vous les connaissez, puis confirmez-la ou refusez-la.</p>
          <div className="formActions">
            {may('confirmee') && <button type="button" className="btn btnPrimary btnSmall" disabled={busy} onClick={() => decide('confirmee')}>Confirmer la commande</button>}
            {may('annulee') && <button type="button" className="btn btnGhost btnSmall" disabled={busy} onClick={() => decide('annulee')}>Refuser la commande</button>}
          </div>
        </div>
      )}
      {isAdmin && isDepot && <DepotRequest order={o} />}
      {isAdmin && isDepot && <WorkSpecs order={o} notify={notify} disabled={closed} onSaved={() => { reload(); onChanged(); }} />}
      {o.client_note && !(isAdmin && isDepot) && <p className="recordNote"><strong>{isAdmin ? 'Mot du client' : 'Votre message'} :</strong> {o.client_note}</p>}
      {isAdmin && ['en_attente', 'confirmee', 'en_production'].includes(o.status)
        ? <ItemsEditor quote={o} busy={busy} withValidity={false} saveLabel="Enregistrer les lignes" onSave={async (patch) => {
          setBusy(true);
          try { await updateOrder(o.id, patch); notify('Lignes de la commande enregistrées.'); await reload(); onChanged(); } catch (err) { notify(err.message, 'error'); } finally { setBusy(false); }
        }} />
        : <ItemsTable items={o.items} subtotal={o.subtotal_fcfa} discount={o.discount_fcfa} total={o.total_fcfa} />}
      <p className="recordActions">
        {!waiting && <a className="btn btnGhost btnSmall" href={orderPdfUrl(o.id)}><Download size={15} aria-hidden="true" /> Bon de commande (PDF)</a>}
        {o.can_cancel && <button type="button" className="btn btnGhost btnSmall" disabled={busy} onClick={cancelMine}>Annuler ma commande</button>}
      </p>
      {!waiting && <OrderBilling order={o} team={isAdmin} notify={notify} onChanged={() => { reload(); onChanged(); }} />}
      {isAdmin && v && (
        <form className="orderForm" onSubmit={save}>
          {(!waiting || isDepot) && <label className="field"><span className="fieldLabel">Statut</span>
            <select value={v.status} onChange={set('status')} disabled={closed}>
              {[o.status, ...(o.allowed || [])].map((s) => <option key={s} value={s}>{waiting && s === 'annulee' && !isDepot ? 'Refusée' : LABELS[s]}</option>)}
            </select>
          </label>}
          <label className="field"><span className="fieldLabel">Date promise</span><input type="date" value={v.due_on} onChange={set('due_on')} disabled={closed} /></label>
          <label className="field"><span className="fieldLabel">Suivie par</span>
            <select value={v.assigned_to} onChange={set('assigned_to')} disabled={closed}>
              <option value="">Personne</option>{(members || []).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
            </select>
          </label>
          <label className="field wideField"><span className="fieldLabel">Note interne</span><input maxLength={4000} value={v.admin_note} onChange={set('admin_note')} /></label>
          <button className="btn btnPrimary btnSmall" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
        </form>
      )}
      {isAdmin && <OrderFilesPanel order={o} notify={notify} />}
      <div className="recordGrid">
        <Files list={o.files} purpose="order" targetId={o.id} canAdd={!closed && !o.files_purged_at} notify={notify} onAdded={reload} hideList={isAdmin} />
        <History items={(o.history || []).filter((h) => h.action !== 'order.comment')} labels={LABELS} withActor={isAdmin} />
      </div>
      {isAdmin && (
        <div className="recordBlock">
          <h3 className="blockTitle">Commentaires internes (jamais visibles du client)</h3>
          {(o.history || []).filter((h) => h.action === 'order.comment').length ? (
            <ul className="commentList">{o.history.filter((h) => h.action === 'order.comment').map((h, i) => <li key={i}><p>{h.data.text}</p><small>{h.actor_name || 'Équipe'} · {new Date(h.created_at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></li>)}</ul>
          ) : <p className="muted">Aucun commentaire.</p>}
          <form className="messageForm" onSubmit={async (e) => {
            e.preventDefault();
            if (!comment.trim()) return;
            try { await space.orderComment(o.id, comment.trim()); setComment(''); reload(); } catch (err) { notify(err.message, 'error'); }
          }}>
            <label className="sr" htmlFor={`comment-${o.id}`}>Commentaire interne</label>
            <textarea id={`comment-${o.id}`} rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="ex. BAT validé par téléphone, impression lancée" />
            <button className="btn btnGhost btnSmall" disabled={!comment.trim()}>Ajouter</button>
          </form>
        </div>
      )}
      {(!isDepot || o.user_id) ? <Thread target={{ order_id: o.id }} isAdmin={isAdmin} notify={notify} />
        : isAdmin && <p className="hint">Dépôt sans compte client : échangez avec le client à l’accueil{o.customer_phone ? ' ou par WhatsApp (lien ci-dessus)' : ''}, puis notez ce qui a été convenu dans les caractéristiques ou les commentaires internes.</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Éléments communs : fichiers, historique, messages
// ---------------------------------------------------------------------------
const ACCEPT = '.jpg,.jpeg,.png,.webp,.pdf,.ai,.eps,.psd,.cdr,.zip';
const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(b / 1024))} Ko`);

function Files({ list, purpose, targetId, canAdd, notify, onAdded, hideList = false }) {
  const [busy, setBusy] = useState(false);
  if (hideList && !canAdd) return null;
  return (
    <div className="recordBlock">
      <h3 className="blockTitle">{hideList ? 'Ajouter un fichier' : 'Fichiers'}</h3>
      {hideList ? null : list?.length ? (
        <ul className="fileList">
          {list.map((f) => <li key={f.id}><Paperclip size={14} aria-hidden="true" /><a href={fileUrl(f.id)}>{f.original_name}</a> <span className="muted">{size(f.size_bytes)}</span></li>)}
        </ul>
      ) : <p className="muted">Aucun fichier.</p>}
      {canAdd && !DEMO && (
        <label className={`btn btnGhost btnSmall fileBtn${busy ? ' busy' : ''}`}>
          <Paperclip size={16} aria-hidden="true" /> {busy ? 'Envoi…' : 'Joindre un fichier'}
          <input type="file" className="sr" accept={ACCEPT} disabled={busy} onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setBusy(true);
            try {
              const sent = await uploadFile(purpose, targetId, file);
              const name = sent?.original_name || file.name;
              notify(name !== file.name || (sent?.size_bytes && sent.size_bytes < file.size)
                ? `Fichier ajouté : ${name} (compressé de ${size(file.size)} à ${size(sent.size_bytes)}).`
                : `Fichier ajouté : ${name}.`);
              onAdded();
            } catch (err) {
              notify(err.message, 'error');
            } finally {
              setBusy(false);
            }
          }} />
        </label>
      )}
      {canAdd && <p className="hint"><LimitHint purpose={purpose} formats="JPG, PNG, PDF, AI, EPS, PSD, CDR ou ZIP" /></p>}
    </div>
  );
}

function History({ items, labels, withActor = false }) {
  if (!items?.length) return null;
  return (
    <div className="recordBlock">
      <h3 className="blockTitle">Historique</h3>
      <ol className="historyList">
        {items.map((h, i) => (
          <li key={i}>
            <time dateTime={h.created_at}>{formatDate(h.created_at)}</time>
            <span>
              {HISTORY_LABELS[h.action] || h.action}
              {h.data?.to && labels[h.data.to] && ` : ${labels[h.data.to].toLowerCase()}`}
              {h.data?.total_after !== undefined && ` (total ${formatAmount(h.data.total_after)})`}
              {h.data?.total && ` (total ${formatAmount(h.data.total.to)})`}
              {h.action === 'order.specs_updated' && ` : ${Object.entries(h.data || {}).map(([k, d]) => `${k} ${d.from ? `« ${d.from} » → ` : ''}${d.to ? `« ${d.to} »` : '(retiré)'}`).join(', ')}`}
              {h.action === 'order.files_purged' && h.data?.removed && ` : ${h.data.removed.length} fichier(s)`}
              {withActor && h.actor_name && <small className="muted"> · {h.actor_name}</small>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Thread({ target, isAdmin, notify }) {
  const [{ data }, reload] = useLoader(() => fetchMessages(target), [target.quote_id, target.order_id]);
  // Message reçu sur CE devis ou CETTE commande : la conversation se recharge (droits revérifiés par l'API).
  const key = target.quote_id || target.order_id;
  useLive((n) => n.kind.startsWith('message.') && String(n.link || '').includes(key), () => reload(), [key]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="recordBlock thread">
      <h3 className="blockTitle">Messages</h3>
      {data?.length ? (
        <ol className="messages">
          {data.map((m) => (
            <li key={m.id} className={m.author_role === (isAdmin ? 'admin' : 'client') ? 'mine' : undefined}>
              <p>{m.body}</p>
              <small>{m.author_role === 'admin' ? 'E-MAN PROD' : m.author_name || 'Client'} · {formatDate(m.created_at)}</small>
            </li>
          ))}
        </ol>
      ) : <p className="muted">Pas encore de message.</p>}
      <form className="messageForm" onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setBusy(true);
        try {
          await sendMessage(target, text.trim());
          setText('');
          reload();
        } catch (err) {
          notify(err.message, 'error');
        } finally {
          setBusy(false);
        }
      }}>
        <label className="sr" htmlFor={`msg-${target.quote_id || target.order_id}`}>Votre message</label>
        <textarea id={`msg-${target.quote_id || target.order_id}`} rows={2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder={isAdmin ? 'Écrire au client…' : 'Écrire à l’atelier…'} />
        <button className="btn btnPrimary btnSmall" disabled={busy || !text.trim()}>Envoyer</button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Profil client
// ---------------------------------------------------------------------------
export function ProfilePanel({ notify }) {
  const [{ loading, data, error }, reload] = useLoader(() => fetchAccount(), []);
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setV({ first_name: data.user.first_name || data.user.full_name?.split(' ')[0] || '', last_name: data.user.last_name || data.user.full_name?.split(' ').slice(1).join(' ') || '', phone: data.user.phone || '', ...Object.fromEntries(['client_type', 'company_name', 'address', 'city', 'whatsapp', 'preferred_contact'].map((k) => [k, data.profile?.[k] || ''])) });
  }, [data]);
  if (loading && !data) return <p className="empty">Chargement…</p>;
  if (error) return <p className="formError" role="alert">{error}</p>;
  if (!v) return null;
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form className="profileForm" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      try {
        await saveAccount(v);
        notify('Vos informations sont enregistrées.');
        reload();
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setBusy(false);
      }
    }}>
      <p className="muted">E-mail du compte : {data.user.email}</p>
      <div className="fieldRow">
        <label className="field"><span className="fieldLabel">Prénom</span><input required maxLength={60} value={v.first_name} onChange={set('first_name')} autoComplete="given-name" /></label>
        <label className="field"><span className="fieldLabel">Nom</span><input required maxLength={60} value={v.last_name} onChange={set('last_name')} autoComplete="family-name" /></label>
      </div>
      <label className="field"><span className="fieldLabel">Téléphone</span><input type="tel" value={v.phone} onChange={set('phone')} autoComplete="tel" /></label>
      <div className="fieldRow">
        <label className="field"><span className="fieldLabel">Vous êtes</span>
          <select value={v.client_type} onChange={set('client_type')}>
            <option value="particulier">Un particulier</option><option value="entreprise">Une entreprise ou un commerce</option>
            <option value="association">Une association</option><option value="etablissement">Un établissement (école, institution…)</option>
          </select>
        </label>
        <label className="field"><span className="fieldLabel">Nom de l’entreprise ou de l’établissement</span><input maxLength={160} value={v.company_name} onChange={set('company_name')} autoComplete="organization" /></label>
      </div>
      <div className="fieldRow">
        <label className="field"><span className="fieldLabel">Adresse</span><input maxLength={300} value={v.address} onChange={set('address')} autoComplete="street-address" /></label>
        <label className="field"><span className="fieldLabel">Ville</span><input maxLength={120} value={v.city} onChange={set('city')} /></label>
      </div>
      <div className="fieldRow">
        <label className="field"><span className="fieldLabel">WhatsApp (si différent)</span><input type="tel" value={v.whatsapp} onChange={set('whatsapp')} /></label>
        <label className="field"><span className="fieldLabel">Comment préférez-vous être contacté ?</span>
          <select value={v.preferred_contact} onChange={set('preferred_contact')}>
            <option value="whatsapp">WhatsApp</option><option value="appel">Appel téléphonique</option><option value="email">E-mail</option>
          </select>
        </label>
      </div>
      <button className="btn btnPrimary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer mes informations'}</button>
    </form>
  );
}
