-- 015 — Dépôt public de fichiers (QR code ou lien /depot), sans compte.
-- Les dépôts deviennent des COMMANDES du système existant (origine « depot »), traitées par
-- l'équipe « commandes ». Migration uniquement ADDITIVE : aucune ligne modifiée ni supprimée,
-- aucune colonne retirée ; les contraintes de valeurs sont seulement élargies.
-- Retour arrière possible : db/rollback/015_depot.sql (à n'utiliser qu'en l'absence de dépôt).

-- Statut « en_suspens » : en attente de précisions du client (dépôt incomplet).
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'orders'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%confirmee%'
  loop
    execute format('alter table orders drop constraint %I', c.conname);
  end loop;
  for c in select conname from pg_constraint
            where conrelid = 'orders'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%atelier%'
  loop
    execute format('alter table orders drop constraint %I', c.conname);
  end loop;
end $$;
alter table orders add constraint orders_status_values
  check (status in ('en_attente', 'confirmee', 'en_production', 'en_suspens', 'terminee', 'livree', 'annulee'));
alter table orders add constraint orders_origin_check
  check (origin in ('devis', 'client', 'atelier', 'depot'));

-- Ce que le client a envoyé (catégorie, options, message, coordonnées facultatives) : jamais modifié.
alter table orders add column if not exists request_details jsonb;
-- Caractéristiques complétées ou corrigées par l'équipe (format, quantité…), avec historique.
alter table orders add column if not exists work_specs jsonb not null default '{}'::jsonb;
-- Conservation des fichiers d'un dépôt : date d'effacement automatique (commande terminée),
-- et date à laquelle ils ont réellement été effacés.
alter table orders add column if not exists files_expire_at timestamptz;
alter table orders add column if not exists files_purged_at timestamptz;
create index if not exists orders_files_expire_idx on orders (files_expire_at) where files_expire_at is not null and files_purged_at is null;
create index if not exists orders_depot_idx on orders (created_at desc) where origin = 'depot';

-- Session d'envoi anonyme : un jeton secret (gardé seulement en empreinte), lié à une IP
-- (empreinte également). Sert à rattacher les fichiers envoyés à la commande créée.
create table if not exists depot_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  order_id uuid references orders(id) on delete set null,
  submitted_at timestamptz
);
create index if not exists depot_sessions_created_idx on depot_sessions (created_at);

alter table uploaded_files add column if not exists depot_session_id uuid references depot_sessions(id) on delete set null;
create index if not exists files_depot_session_idx on uploaded_files (depot_session_id) where depot_session_id is not null;
