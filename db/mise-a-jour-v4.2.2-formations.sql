-- =============================================================================
-- E-MAN PROD v4.2.2 : fiche de renseignements des formations (2026), complète.
-- Remplit les 7 modules : durées et frais d'étude, inscription 10 000 FCFA, niveau, modalités de
-- paiement, tenue (T-shirt) 3 000 FCFA, dossier à fournir, contenus (logiciels, supports).
--
-- Ce fichier n'est utile que si vous ne redéployez pas : le prochain déploiement de production
-- sur Vercel applique exactement les mêmes requêtes automatiquement.
--
-- Sûr : une seule fois (repère « import_fiche_formations_details »), dans une transaction, après
-- une copie des valeurs d'avant (« sauvegarde_fiche_formations » dans site_settings).
-- Rien n'est supprimé ; un champ déjà rempli dans l'administration est gardé ; les durées ne sont
-- remplacées que si aucune n'a de prix ; dossier, tenue et contenus n'ajoutent que ce qui manque.
-- Ensuite, tout se modifie dans le tableau de bord : Administration → Formations.
-- =============================================================================
begin;

insert into site_settings (key, value)
           select 'sauvegarde_fiche_formations', jsonb_build_object('saved_at', now(), 'trainings', coalesce(jsonb_agg(jsonb_build_object(
                    'slug', slug, 'duration', duration, 'duration_options', duration_options, 'registration_fee_fcfa', registration_fee_fcfa,
                    'level', level, 'payment_terms', payment_terms, 'extra_fees', extra_fees,
                    'admission_requirements', admission_requirements, 'program', program) order by slug), '[]'::jsonb))
             from trainings where not exists (select 1 from site_settings where key = 'import_fiche_formations_details')
           having not exists (select 1 from site_settings where key = 'import_fiche_formations_details')
           on conflict (key) do nothing;

update trainings set
               duration_options = case when exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                                       then duration_options else '[{"label":"3 mois + stage","price_fcfa":180000,"note":null}]'::jsonb end,
               -- Ancien champ « durée » (PDF, e-mails) : rempli seulement s'il est vide et que les durées de la fiche s'appliquent.
               duration = case when nullif(btrim(duration), '') is null
                                and not exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                               then '3 mois + stage' else duration end,
               registration_fee_fcfa = coalesce(registration_fee_fcfa, 10000),
               level = coalesce(nullif(btrim(level), ''), 'Collège et plus'),
               payment_terms = coalesce(nullif(btrim(payment_terms), ''), 'À l’entrée : inscription + 2/3 des frais de formation. Dernière tranche : 1/3 des frais de formation, à payer un mois après. Réduction spéciale pour le paiement cash.'),
               extra_fees = extra_fees || coalesce((select jsonb_agg(f) from jsonb_array_elements('[{"label":"Tenue (T-shirt)","amount_fcfa":3000}]'::jsonb) f
                              where not exists (select 1 from jsonb_array_elements(extra_fees) e where btrim(regexp_replace(lower(translate(e->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) = btrim(regexp_replace(lower(translate(f->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')))), '[]'::jsonb),
               admission_requirements = admission_requirements || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Une copie de l’acte de naissance","Une copie du dernier diplôme ou bulletin","Deux photos d’identité"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(admission_requirements) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               program = program || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Informatique générale","Gestion des réseaux sociaux"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(program) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               updated_at = now()
             where not exists (select 1 from site_settings where key = 'import_fiche_formations_details') and slug = (select slug from trainings
   where slug = any(ARRAY['community-manager', 'community-management', 'cm-community-manager']::text[]::text[]) or lower(translate(btrim(title), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')) ~ 'community'
   order by (slug = any(ARRAY['community-manager', 'community-management', 'cm-community-manager']::text[]::text[])) desc, (archived_at is null) desc, sort, slug limit 1);

update trainings set
               duration_options = case when exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                                       then duration_options else '[{"label":"3 mois + stage","price_fcfa":90000,"note":null}]'::jsonb end,
               -- Ancien champ « durée » (PDF, e-mails) : rempli seulement s'il est vide et que les durées de la fiche s'appliquent.
               duration = case when nullif(btrim(duration), '') is null
                                and not exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                               then '3 mois + stage' else duration end,
               registration_fee_fcfa = coalesce(registration_fee_fcfa, 10000),
               level = coalesce(nullif(btrim(level), ''), 'Collège et plus'),
               payment_terms = coalesce(nullif(btrim(payment_terms), ''), 'À l’entrée : inscription + 2/3 des frais de formation. Dernière tranche : 1/3 des frais de formation, à payer un mois après. Réduction spéciale pour le paiement cash.'),
               extra_fees = extra_fees || coalesce((select jsonb_agg(f) from jsonb_array_elements('[{"label":"Tenue (T-shirt)","amount_fcfa":3000}]'::jsonb) f
                              where not exists (select 1 from jsonb_array_elements(extra_fees) e where btrim(regexp_replace(lower(translate(e->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) = btrim(regexp_replace(lower(translate(f->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')))), '[]'::jsonb),
               admission_requirements = admission_requirements || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Une copie de l’acte de naissance","Une copie du dernier diplôme ou bulletin","Deux photos d’identité"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(admission_requirements) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               program = program || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Windows","Word","Excel","PowerPoint","Internet"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(program) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               updated_at = now()
             where not exists (select 1 from site_settings where key = 'import_fiche_formations_details') and slug = (select slug from trainings
   where slug = any(ARRAY['informatique-bureautique']::text[]::text[]) or lower(translate(btrim(title), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')) ~ '^(informatique.*bureautique|bureautique)'
   order by (slug = any(ARRAY['informatique-bureautique']::text[]::text[])) desc, (archived_at is null) desc, sort, slug limit 1);

update trainings set
               duration_options = case when exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                                       then duration_options else '[{"label":"3 mois + stage","price_fcfa":100000,"note":null}]'::jsonb end,
               -- Ancien champ « durée » (PDF, e-mails) : rempli seulement s'il est vide et que les durées de la fiche s'appliquent.
               duration = case when nullif(btrim(duration), '') is null
                                and not exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                               then '3 mois + stage' else duration end,
               registration_fee_fcfa = coalesce(registration_fee_fcfa, 10000),
               level = coalesce(nullif(btrim(level), ''), 'Collège et plus'),
               payment_terms = coalesce(nullif(btrim(payment_terms), ''), 'À l’entrée : inscription + 2/3 des frais de formation. Dernière tranche : 1/3 des frais de formation, à payer un mois après. Réduction spéciale pour le paiement cash.'),
               extra_fees = extra_fees || coalesce((select jsonb_agg(f) from jsonb_array_elements('[{"label":"Tenue (T-shirt)","amount_fcfa":3000}]'::jsonb) f
                              where not exists (select 1 from jsonb_array_elements(extra_fees) e where btrim(regexp_replace(lower(translate(e->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) = btrim(regexp_replace(lower(translate(f->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')))), '[]'::jsonb),
               admission_requirements = admission_requirements || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Une copie de l’acte de naissance","Une copie du dernier diplôme ou bulletin","Deux photos d’identité"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(admission_requirements) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               program = program || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Windows","Word","Excel","PowerPoint","Publisher","Access"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(program) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               updated_at = now()
             where not exists (select 1 from site_settings where key = 'import_fiche_formations_details') and slug = (select slug from trainings
   where slug = any(ARRAY['secretariat-bureautique', 'secretariat']::text[]::text[]) or lower(translate(btrim(title), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')) ~ 'secretariat'
   order by (slug = any(ARRAY['secretariat-bureautique', 'secretariat']::text[]::text[])) desc, (archived_at is null) desc, sort, slug limit 1);

update trainings set
               duration_options = case when exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                                       then duration_options else '[{"label":"5 mois + stage","price_fcfa":160000,"note":null},{"label":"12 mois","price_fcfa":250000,"note":null}]'::jsonb end,
               -- Ancien champ « durée » (PDF, e-mails) : rempli seulement s'il est vide et que les durées de la fiche s'appliquent.
               duration = case when nullif(btrim(duration), '') is null
                                and not exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                               then '5 mois + stage ou 12 mois' else duration end,
               registration_fee_fcfa = coalesce(registration_fee_fcfa, 10000),
               level = coalesce(nullif(btrim(level), ''), 'Collège et plus'),
               payment_terms = coalesce(nullif(btrim(payment_terms), ''), 'À l’entrée : inscription + 2/3 des frais de formation. Dernière tranche : 1/3 des frais de formation, à payer un mois après. Réduction spéciale pour le paiement cash.'),
               extra_fees = extra_fees || coalesce((select jsonb_agg(f) from jsonb_array_elements('[{"label":"Tenue (T-shirt)","amount_fcfa":3000}]'::jsonb) f
                              where not exists (select 1 from jsonb_array_elements(extra_fees) e where btrim(regexp_replace(lower(translate(e->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) = btrim(regexp_replace(lower(translate(f->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')))), '[]'::jsonb),
               admission_requirements = admission_requirements || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Une copie de l’acte de naissance","Une copie du dernier diplôme ou bulletin","Deux photos d’identité"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(admission_requirements) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               program = program || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Corel Draw","Photoshop","Word","Excel","Publisher","Internet"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(program) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               updated_at = now()
             where not exists (select 1 from site_settings where key = 'import_fiche_formations_details') and slug = (select slug from trainings
   where slug = any(ARRAY['infographie-design-graphique', 'infographie']::text[]::text[]) or lower(translate(btrim(title), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')) ~ '^infographie'
   order by (slug = any(ARRAY['infographie-design-graphique', 'infographie']::text[]::text[])) desc, (archived_at is null) desc, sort, slug limit 1);

update trainings set
               duration_options = case when exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                                       then duration_options else '[{"label":"5 mois + stage","price_fcfa":160000,"note":null},{"label":"12 mois","price_fcfa":250000,"note":null}]'::jsonb end,
               -- Ancien champ « durée » (PDF, e-mails) : rempli seulement s'il est vide et que les durées de la fiche s'appliquent.
               duration = case when nullif(btrim(duration), '') is null
                                and not exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                               then '5 mois + stage ou 12 mois' else duration end,
               registration_fee_fcfa = coalesce(registration_fee_fcfa, 10000),
               level = coalesce(nullif(btrim(level), ''), 'Collège et plus'),
               payment_terms = coalesce(nullif(btrim(payment_terms), ''), 'À l’entrée : inscription + 2/3 des frais de formation. Dernière tranche : 1/3 des frais de formation, à payer un mois après. Réduction spéciale pour le paiement cash.'),
               extra_fees = extra_fees || coalesce((select jsonb_agg(f) from jsonb_array_elements('[{"label":"Tenue (T-shirt)","amount_fcfa":3000}]'::jsonb) f
                              where not exists (select 1 from jsonb_array_elements(extra_fees) e where btrim(regexp_replace(lower(translate(e->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) = btrim(regexp_replace(lower(translate(f->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')))), '[]'::jsonb),
               admission_requirements = admission_requirements || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Une copie de l’acte de naissance","Une copie du dernier diplôme ou bulletin","Deux photos d’identité"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(admission_requirements) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               program = program || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Impression sur t-shirts, pulls, casquettes, porte-clés…"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(program) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               updated_at = now()
             where not exists (select 1 from site_settings where key = 'import_fiche_formations_details') and slug = (select slug from trainings
   where slug = any(ARRAY['serigraphie']::text[]::text[]) or lower(translate(btrim(title), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')) ~ '^serigraphie'
   order by (slug = any(ARRAY['serigraphie']::text[]::text[])) desc, (archived_at is null) desc, sort, slug limit 1);

update trainings set
               duration_options = case when exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                                       then duration_options else '[{"label":"6 mois + stage","price_fcfa":250000,"note":null},{"label":"12 mois","price_fcfa":500000,"note":null}]'::jsonb end,
               -- Ancien champ « durée » (PDF, e-mails) : rempli seulement s'il est vide et que les durées de la fiche s'appliquent.
               duration = case when nullif(btrim(duration), '') is null
                                and not exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                               then '6 mois + stage ou 12 mois' else duration end,
               registration_fee_fcfa = coalesce(registration_fee_fcfa, 10000),
               level = coalesce(nullif(btrim(level), ''), 'Collège et plus'),
               payment_terms = coalesce(nullif(btrim(payment_terms), ''), 'À l’entrée : inscription + 2/3 des frais de formation. Dernière tranche : 1/3 des frais de formation, à payer un mois après. Réduction spéciale pour le paiement cash.'),
               extra_fees = extra_fees || coalesce((select jsonb_agg(f) from jsonb_array_elements('[{"label":"Tenue (T-shirt)","amount_fcfa":3000}]'::jsonb) f
                              where not exists (select 1 from jsonb_array_elements(extra_fees) e where btrim(regexp_replace(lower(translate(e->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) = btrim(regexp_replace(lower(translate(f->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')))), '[]'::jsonb),
               admission_requirements = admission_requirements || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Une copie de l’acte de naissance","Une copie du dernier diplôme ou bulletin","Deux photos d’identité"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(admission_requirements) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               program = program || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Informatique générale","Réparation des ordinateurs"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(program) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               updated_at = now()
             where not exists (select 1 from site_settings where key = 'import_fiche_formations_details') and slug = (select slug from trainings
   where slug = any(ARRAY['maintenance-informatique', 'maintenance-informatique-reseau']::text[]::text[]) or lower(translate(btrim(title), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')) ~ '^maintenance'
   order by (slug = any(ARRAY['maintenance-informatique', 'maintenance-informatique-reseau']::text[]::text[])) desc, (archived_at is null) desc, sort, slug limit 1);

update trainings set
               duration_options = case when exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                                       then duration_options else '[{"label":"6 mois + stage","price_fcfa":150000,"note":null},{"label":"12 mois","price_fcfa":250000,"note":null}]'::jsonb end,
               -- Ancien champ « durée » (PDF, e-mails) : rempli seulement s'il est vide et que les durées de la fiche s'appliquent.
               duration = case when nullif(btrim(duration), '') is null
                                and not exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                               then '6 mois + stage ou 12 mois' else duration end,
               registration_fee_fcfa = coalesce(registration_fee_fcfa, 10000),
               level = coalesce(nullif(btrim(level), ''), 'Collège et plus'),
               payment_terms = coalesce(nullif(btrim(payment_terms), ''), 'À l’entrée : inscription + 2/3 des frais de formation. Dernière tranche : 1/3 des frais de formation, à payer un mois après. Réduction spéciale pour le paiement cash.'),
               extra_fees = extra_fees || coalesce((select jsonb_agg(f) from jsonb_array_elements('[{"label":"Tenue (T-shirt)","amount_fcfa":3000}]'::jsonb) f
                              where not exists (select 1 from jsonb_array_elements(extra_fees) e where btrim(regexp_replace(lower(translate(e->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) = btrim(regexp_replace(lower(translate(f->>'label', 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')))), '[]'::jsonb),
               admission_requirements = admission_requirements || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Une copie de l’acte de naissance","Une copie du dernier diplôme ou bulletin","Deux photos d’identité"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(admission_requirements) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               program = program || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text('["Impression papier, bâche, vinyle, one way, flex, DTF…"]'::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(program) x where btrim(regexp_replace(lower(translate(x, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) like '%' || btrim(regexp_replace(lower(translate(d, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g')) || '%')), '[]'::jsonb),
               updated_at = now()
             where not exists (select 1 from site_settings where key = 'import_fiche_formations_details') and slug = (select slug from trainings
   where slug = any(ARRAY['impression-numerique-grand-format', 'impression-numerique']::text[]::text[]) or lower(translate(btrim(title), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')) ~ '^impression numerique'
   order by (slug = any(ARRAY['impression-numerique-grand-format', 'impression-numerique']::text[]::text[])) desc, (archived_at is null) desc, sort, slug limit 1);

insert into site_settings (key, value) values ('import_fiche_formations_details', jsonb_build_object('applied_at', now(), 'modules', '["CM Community Manager","Informatique bureautique","Secrétariat bureautique","Infographie","Sérigraphie","Maintenance informatique et réseau","Impression numérique"]'::jsonb))
           on conflict (key) do nothing;

commit;

-- Vérification : les 7 modules avec leurs durées et frais d'étude.
select slug, title, registration_fee_fcfa as inscription,
       (select string_agg(o->>'label' || ' : ' || coalesce(o->>'price_fcfa', '?') || ' FCFA', ' | ') from jsonb_array_elements(duration_options) o) as durees_et_frais,
       jsonb_array_length(admission_requirements) as pieces_dossier
  from trainings where registration_fee_fcfa is not null and archived_at is null order by sort, slug;
