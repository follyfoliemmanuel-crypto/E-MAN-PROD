-- =====================================================================================
-- E-MAN PROD — SUPPRIMER UN CLIENT PRÉCIS (version courte)
-- =====================================================================================
-- Neon → SQL Editor (compte propriétaire de la base).
-- Remplacez  adresse.du.client@exemple.com  par l'adresse du client, aux DEUX endroits.
--
-- ÉTAPE 1 : sélectionnez seulement la requête 1 → Run. Rien n'est modifié.
--           Elle doit afficher UNE seule ligne, avec le bon nom et role = client.
-- ÉTAPE 2 : sélectionnez la requête 2 → Run. Le client est supprimé.
--           Une ligne affichée = supprimé ; aucune ligne = rien supprimé
--           (adresse introuvable, ou compte de l'équipe : jamais supprimé ici).
--
-- Supprimés avec le compte : sessions, profil, connexion Google, notifications,
--   conversation avec l'équipe.
-- Conservés, détachés du compte : devis, commandes, factures, inscriptions (le nom et le
--   téléphone recopiés dessus restent). Pour les effacer aussi : db/suppression-client.sql.
-- =====================================================================================

-- 1. VÉRIFIER (lecture seule)
select id, full_name, email, role, created_at
from users
where lower(email) = lower('adresse.du.client@exemple.com');

-- 2. SUPPRIMER
delete from users
where lower(email) = lower('adresse.du.client@exemple.com')
  and role = 'client'
returning id, full_name, email;
