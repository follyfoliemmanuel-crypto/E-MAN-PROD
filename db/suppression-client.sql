-- =====================================================================================
-- E-MAN PROD — SUPPRIMER UN CLIENT (compte et données personnelles)
-- =====================================================================================
-- Neon → SQL Editor (compte PROPRIÉTAIRE de la base) → coller tout → modifier les 2 lignes
-- marquées « ← » → Run.
--
-- 1er passage : laissez  simulation := true  → le script affiche seulement ce qu'il ferait,
--               rien n'est modifié.
-- 2e passage  : mettez   simulation := false → la suppression est faite, tout ou rien.
--
-- Ce qui est SUPPRIMÉ : le compte, son profil, ses sessions, connexions Google, appareils,
--   notifications, abonnements aux notifications, sa conversation avec l'équipe, ses avis.
-- Ce qui est GARDÉ SANS SON IDENTITÉ (nom, téléphone, e-mail effacés) : ses devis, commandes
--   et inscriptions sans facture ni attestation ; le journal des e-mails et d'activité.
-- Ce qui est GARDÉ TEL QUEL : factures, paiements et attestations déjà délivrées
--   (obligations comptables, vérification des attestations).
-- Refusé pour un compte de l'équipe (administrateur, collaborateur) : retirez-lui d'abord
--   ses droits dans l'espace admin.
--
-- Plus simple et sans SQL : Espace → Gestion des clients → fiche → « Anonymiser ».
-- Les fichiers déjà envoyés (photos, documents) restent dans Cloudinary : supprimez-les
-- depuis Cloudinary si la personne le demande.
-- =====================================================================================

do $$
declare
  cible       text    := 'adresse.du.client@exemple.com';   -- ← adresse e-mail du compte à supprimer
  simulation  boolean := true;                               -- ← true : aperçu ; false : supprimer
  u record; anon text := 'Client supprimé';
  n_q int; n_o int; n_e int; n_inv int; n_msg int; n_files int;
begin
  select id, email, full_name, role into u from users where lower(email) = lower(trim(cible));
  if u.id is null then
    raise exception 'Aucun compte avec l''adresse « % ». Rien n''a été modifié.', cible;
  end if;
  if u.role <> 'client' then
    raise exception 'Le compte « % » est un compte de l''équipe (%) : suppression refusée. Rien n''a été modifié.', u.email, u.role;
  end if;

  select count(*) into n_q from quotes q where q.user_id = u.id
    and not exists (select 1 from orders o join invoices i on i.order_id = o.id where o.quote_id = q.id);
  select count(*) into n_o from orders o where o.user_id = u.id and not exists (select 1 from invoices i where i.order_id = o.id);
  select count(*) into n_e from enrollments e where e.user_id = u.id and not exists (select 1 from certificates c where c.enrollment_id = e.id);
  select count(*) into n_inv from invoices where user_id = u.id;
  select count(*) into n_msg from messages where support_user_id = u.id;
  select count(*) into n_files from uploaded_files where owner_id = u.id;

  raise notice 'Compte : % <%>', u.full_name, u.email;
  raise notice 'Devis anonymisés : %  · commandes anonymisées : %  · inscriptions anonymisées : %', n_q, n_o, n_e;
  raise notice 'Factures gardées telles quelles : %  · messages supprimés : %  · fichiers laissés dans Cloudinary : %', n_inv, n_msg, n_files;

  if simulation then
    raise notice 'SIMULATION : rien n''a été modifié. Mettez simulation := false pour supprimer.';
    return;
  end if;

  update quotes q set customer_name = anon, customer_phone = '—', customer_email = null, customer_company = null
   where q.user_id = u.id and not exists (select 1 from orders o join invoices i on i.order_id = o.id where o.quote_id = q.id);
  update orders o set customer_name = anon, customer_phone = '—', customer_email = null
   where o.user_id = u.id and not exists (select 1 from invoices i where i.order_id = o.id);
  update enrollments e set full_name = anon, phone = '—', email = null
   where e.user_id = u.id and not exists (select 1 from certificates c where c.enrollment_id = e.id);
  update email_log set to_email = 'anonymisé' where user_id = u.id or lower(to_email) = lower(u.email);
  update activity_logs set data = '{}'::jsonb where (entity_id = u.id::text or actor_id = u.id) and data <> '{}'::jsonb;
  delete from testimonials where user_id = u.id;
  update users set avatar_file_id = null where id = u.id;
  -- Le reste suit automatiquement (sessions, profil, notifications, conversation… supprimés ;
  -- devis, commandes, factures, fichiers : lien vers le compte retiré).
  delete from users where id = u.id;
  raise notice 'Compte « % » supprimé.', u.email;
end $$;
