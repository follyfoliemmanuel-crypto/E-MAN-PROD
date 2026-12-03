// Suivi des ouvertures de commandes, partagé entre tous les membres de l'équipe « commandes ».
//
// - Ouvrir une commande l'annonce au serveur ; l'onglet renvoie un signal toutes les 20 s.
// - Fermer la commande, quitter la page ou se déconnecter la libère aussitôt.
// - Fermeture brutale, réseau coupé, ordinateur en veille : sans signal pendant 90 s, le serveur
//   cesse de la compter comme ouverte. Elle ne peut donc jamais rester bloquée « ouverte ».
// - L'ouverture n'est jamais un statut : elle ne dit pas que la commande est traitée.
import { useEffect, useState } from 'react';
import { call, DEMO } from './api.js';

const BEAT_MS = 20000;
const POLL_MS = 8000;

/** Identifiant de cet onglet (une même personne peut ouvrir la commande sur deux appareils). */
export const TAB_ID = (() => {
  try { return crypto.randomUUID().replace(/-/g, '').slice(0, 24); } catch { return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`; }
})();

const post = (action, id) => call('/api/orders', { method: 'POST', body: { action, id, tab: TAB_ID }, noStepUp: true });

/** Libère la commande même si la page se ferme (requête maintenue par le navigateur). */
function releaseOnExit(id) {
  try {
    fetch('/api/orders', {
      method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'presence.close', id, tab: TAB_ID }),
    }).catch(() => {});
  } catch { /* navigateur sans keepalive : le délai de 90 s libère la commande */ }
}

// Les listes affichées se rafraîchissent dès qu'une commande est ouverte ou fermée dans cet onglet.
const listeners = new Set();
const bump = () => listeners.forEach((fn) => fn());

/**
 * À appeler dans la fiche d'une commande (équipe). Renvoie les membres qui l'ont ouverte en ce
 * moment, y compris soi-même.
 */
export function useOrderOpen(id, enabled) {
  const [viewers, setViewers] = useState([]);
  useEffect(() => {
    if (!enabled || !id || DEMO) return undefined;
    let alive = true;
    const apply = (r) => { if (alive && r?.viewers) setViewers(r.viewers); };
    post('presence.open', id).then((r) => { apply(r); bump(); }).catch(() => {});
    const timer = setInterval(() => { post('presence.beat', id).then(apply).catch(() => {}); }, BEAT_MS);
    // Retour sur l'onglet après une mise en veille : signal immédiat.
    const onVisible = () => { if (document.visibilityState === 'visible') post('presence.beat', id).then(apply).catch(() => {}); };
    const onExit = () => releaseOnExit(id);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', onExit);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', onExit);
      post('presence.close', id).then(bump).catch(() => releaseOnExit(id));
    };
  }, [id, enabled]);
  return viewers;
}

/**
 * Commandes ouvertes en ce moment, pour les listes : { [orderId]: [{ user_id, full_name, since }] }.
 * Relu toutes les 8 s tant que la page est visible.
 */
export function useOpenOrders(enabled) {
  const [map, setMap] = useState({});
  useEffect(() => {
    if (!enabled || DEMO) return undefined;
    let alive = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      call('/api/orders?presence=1').then((r) => {
        if (!alive) return;
        const next = {};
        for (const p of r.presence || []) (next[p.order_id] ||= []).push(p);
        setMap(next);
      }).catch(() => {});
    };
    load();
    const timer = setInterval(load, POLL_MS);
    listeners.add(load);
    document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(timer); listeners.delete(load); document.removeEventListener('visibilitychange', load); };
  }, [enabled]);
  return map;
}

/** « Ouverte par Sena », « Ouverte par Sena et Ama », « Ouverte par vous ». */
export function openedLabel(viewers, meId) {
  if (!viewers?.length) return '';
  const names = viewers.map((v) => (v.user_id === meId ? 'vous' : v.full_name.split(' ')[0]));
  return `Ouverte par ${names.length > 2 ? `${names.slice(0, 2).join(', ')} et ${names.length - 2} autre${names.length > 3 ? 's' : ''}` : names.join(' et ')}`;
}
