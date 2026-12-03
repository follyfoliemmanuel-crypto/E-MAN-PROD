-- Retour arrière de la migration 016. Aucune commande n'est touchée : seules les informations
-- d'ouverture (qui a ouvert, quand) et les deux nouveaux droits sont retirés.
begin;
drop table if exists order_presence;
drop index if exists orders_origin_created_idx;
alter table orders drop column if exists first_opened_at;
alter table orders drop column if exists last_opened_at;
alter table orders drop column if exists last_opened_by;
update users set permissions = array_remove(array_remove(permissions, 'orders_close'), 'orders_cancel')
 where 'orders_close' = any(permissions) or 'orders_cancel' = any(permissions);
alter table users drop constraint if exists users_permissions_check;
alter table users add constraint users_permissions_check
  check (permissions <@ array['quotes', 'orders', 'trainings', 'content', 'clients', 'support']::text[]);
delete from schema_migrations where version = '016';
commit;
