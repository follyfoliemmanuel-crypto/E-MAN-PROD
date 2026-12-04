-- 017 — Stockage Backblaze B2 du siège et journal des échanges avec l'annexe.
-- Migration uniquement ADDITIVE : la liste des stockages autorisés est élargie (b2), une colonne
-- facultative est ajoutée, une table de journal est créée. Aucune ligne existante n'est modifiée :
-- les fichiers déjà enregistrés restent sur Cloudinary avec leurs adresses inchangées.
-- Retour arrière : db/rollback/017_b2_annexe.sql (refusé tant qu'un fichier est sur B2).

alter table uploaded_files drop constraint if exists uploaded_files_driver_check;
alter table uploaded_files add constraint uploaded_files_driver_check
  check (driver in ('s3', 'local', 'cloudinary', 'b2'));
alter table uploaded_files drop constraint if exists uploaded_files_previous_driver_check;
alter table uploaded_files add constraint uploaded_files_previous_driver_check
  check (previous_driver in ('s3', 'local', 'cloudinary', 'b2'));

-- Version exacte de l'objet B2 (le bucket garde toutes les versions) : lecture et suppression ciblées.
alter table uploaded_files add column if not exists storage_version text check (storage_version is null or length(storage_version) <= 200);

-- Chaque appel du siège vers l'annexe : qui (administrateur du siège), quoi, résultat. Jamais de secret.
create table if not exists annexe_calls (
  id bigserial primary key,
  actor_id uuid references users(id) on delete set null,
  action text not null check (length(action) <= 60),
  target text check (length(target) <= 120),
  nonce text not null check (length(nonce) <= 64),
  status int,
  ok boolean not null default false,
  error text check (length(error) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists annexe_calls_created_idx on annexe_calls (created_at desc);
