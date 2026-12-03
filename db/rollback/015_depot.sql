-- Retour arrière de la migration 015 (dépôt public). À n'utiliser QUE si aucun dépôt n'a été
-- reçu : la requête s'arrête d'elle-même si une commande « depot » ou « en_suspens » existe,
-- pour ne jamais perdre de données. Les colonnes ajoutées sont retirées, le reste est inchangé.
begin;
do $$
begin
  if exists (select 1 from orders where origin = 'depot' or status = 'en_suspens') then
    raise exception 'Des dépôts existent : retour arrière refusé (aucune donnée n''est supprimée).';
  end if;
end $$;
alter table uploaded_files drop column if exists depot_session_id;
drop table if exists depot_sessions;
alter table orders drop column if exists files_purged_at;
alter table orders drop column if exists files_expire_at;
alter table orders drop column if exists work_specs;
alter table orders drop column if exists request_details;
alter table orders drop constraint if exists orders_origin_check;
alter table orders add constraint orders_origin_check check (origin in ('devis', 'client', 'atelier'));
alter table orders drop constraint if exists orders_status_values;
alter table orders add constraint orders_status_values check (status in ('en_attente', 'confirmee', 'en_production', 'terminee', 'livree', 'annulee'));
delete from schema_migrations where version = '015';
delete from site_settings where key = 'depot';
commit;
