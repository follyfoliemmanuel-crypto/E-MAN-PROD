-- 016 — Commandes par QR, droits plus fins sur les commandes, suivi des ouvertures.
-- Migration uniquement ADDITIVE : aucune ligne de commande modifiée ni supprimée, aucune colonne
-- retirée. La liste des droits autorisés est seulement élargie.
-- Retour arrière : db/rollback/016_order_presence.sql.

-- Droits : « clôturer » (terminée, livrée) et « annuler ou refuser », séparés de « Commandes ».
alter table users drop constraint if exists users_permissions_check;
alter table users add constraint users_permissions_check
  check (permissions <@ array['quotes', 'orders', 'orders_close', 'orders_cancel', 'trainings', 'content', 'clients', 'support']::text[]);

-- Les membres qui clôturaient déjà les commandes gardent ce pouvoir (rien ne leur est retiré).
-- « Annuler ou refuser » n'est PAS attribué automatiquement : l'administrateur le coche s'il le souhaite.
update users set permissions = array_append(permissions, 'orders_close')
 where role = 'staff' and 'orders' = any(permissions) and not ('orders_close' = any(permissions));

-- Dernière ouverture d'une commande (membre et date), et première ouverture.
alter table orders add column if not exists last_opened_by uuid references users(id) on delete set null;
alter table orders add column if not exists last_opened_at timestamptz;
alter table orders add column if not exists first_opened_at timestamptz;

-- Présence sur une commande : une ligne par membre et par onglet, rafraîchie toutes les 20 s.
-- Une ligne sans signal depuis 90 s ne compte plus (onglet fermé brutalement, réseau coupé) :
-- une commande ne peut donc jamais rester « ouverte » indéfiniment.
create table if not exists order_presence (
  order_id uuid not null references orders(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  tab_id text not null check (char_length(tab_id) between 8 and 40),
  opened_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  primary key (order_id, user_id, tab_id)
);
create index if not exists order_presence_seen_idx on order_presence (seen_at);
create index if not exists orders_origin_created_idx on orders (origin, created_at desc);
