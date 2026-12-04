-- Retour arrière de la migration 017. REFUSÉ tant qu'un fichier est enregistré sur B2 : ces fichiers
-- deviendraient introuvables. Les fichiers Cloudinary ne sont pas touchés.
begin;
do $$ begin
  if exists (select 1 from uploaded_files where driver = 'b2' or previous_driver = 'b2') then
    raise exception 'Des fichiers sont enregistrés sur Backblaze B2 : retour arrière impossible sans les déplacer d''abord.';
  end if;
end $$;
drop table if exists annexe_calls;
alter table uploaded_files drop column if exists storage_version;
alter table uploaded_files drop constraint if exists uploaded_files_driver_check;
alter table uploaded_files add constraint uploaded_files_driver_check check (driver in ('s3', 'local', 'cloudinary'));
alter table uploaded_files drop constraint if exists uploaded_files_previous_driver_check;
alter table uploaded_files add constraint uploaded_files_previous_driver_check check (previous_driver in ('s3', 'local', 'cloudinary'));
delete from schema_migrations where version = '017';
commit;
