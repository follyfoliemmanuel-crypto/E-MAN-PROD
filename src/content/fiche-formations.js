// Fiche de renseignements du centre de formation (2026) : les 7 modules proposés.
//
// Import UNIQUE et sans doublon, joué après le contenu de départ (npm run db:migrate, déploiement
// Vercel ou install-neon.sql) :
//   • chaque module est d'abord recherché parmi les formations déjà en base (identifiant connu,
//     puis intitulé proche) ; s'il existe, son enregistrement, ses textes et ses inscriptions sont
//     conservés, et seuls les champs encore VIDES reçoivent la valeur de référence de la fiche ;
//   • seuls les modules absents sont ajoutés ;
//   • l'import se note dans site_settings (« import_fiche_formations ») et ne se rejoue jamais :
//     ensuite, tout se modifie librement dans l'administration (Formations).
//
// Les montants et le niveau ci-dessous ne sont que des valeurs de départ, modifiables à tout moment.
export const FICHE_REFERENCE = {
  registration_fee_fcfa: 10000,
  level: 'Collège et plus',
  // Durées visibles sur la fiche : proposées en un clic dans l'administration, jamais imposées.
  duration_suggestions: ['3 mois + stage', '5 mois + stage', '6 mois + stage', '12 mois'],
  // Communs à tous les modules de la fiche (complétés une fois, puis modifiables par formation).
  payment_terms: 'À l’entrée : inscription + 2/3 des frais de formation. Dernière tranche : 1/3 des frais de formation, à payer un mois après. Réduction spéciale pour le paiement cash.',
  extra_fees: [{ label: 'Tenue (T-shirt)', amount_fcfa: 3000 }],
  admission_requirements: ['Une copie de l’acte de naissance', 'Une copie du dernier diplôme ou bulletin', 'Deux photos d’identité'],
};

const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export const FICHE_MODULES = [
  {
    name: 'CM Community Manager',
    durations: [{ label: '3 mois + stage', price_fcfa: 180000 }],
    details: ['Informatique générale', 'Gestion des réseaux sociaux'],
    slugs: ['community-manager', 'community-management', 'cm-community-manager'],
    // « CM » seul est trop court pour être cherché dans un titre : on s'appuie sur « community ».
    match: 'community',
    create: {
      slug: 'community-manager', pole_slug: 'web', placeholder: 'dev-web',
      title: 'Community manager (CM)', domain: 'Communication digitale',
      summary: 'Animer les réseaux sociais d’une entreprise : contenus, publications, communauté et résultats.',
      description: 'Une formation pratique pour gérer la présence d’une marque sur les réseaux sociais : stratégie, création de visuels et de textes, planification, échanges avec la communauté et lecture des statistiques.',
      objectives: [
        'Définir une ligne éditoriale adaptée à une entreprise',
        'Créer des publications (visuels, textes, courtes vidéos)',
        'Planifier et animer une page ou un compte professionnel',
        'Répondre à la communauté et gérer les avis',
        'Lire les statistiques et ajuster les actions',
      ],
      program: [
        'Panorama des réseaux sociais (Facebook, Instagram, TikTok, WhatsApp Business, LinkedIn)',
        'Stratégie et calendrier éditorial',
        'Création de contenus visuels et rédaction',
        'Animation de communauté et service client en ligne',
        'Publicité sur les réseaux : les bases',
        'Statistiques et bilan',
      ],
    },
  },
  { name: 'Informatique bureautique', durations: [{ label: '3 mois + stage', price_fcfa: 90000 }], details: ['Windows', 'Word', 'Excel', 'PowerPoint', 'Internet'], slugs: ['informatique-bureautique'], match: '^(informatique.*bureautique|bureautique)' },
  {
    name: 'Secrétariat bureautique',
    durations: [{ label: '3 mois + stage', price_fcfa: 100000 }],
    details: ['Windows', 'Word', 'Excel', 'PowerPoint', 'Publisher', 'Access'],
    slugs: ['secretariat-bureautique', 'secretariat'],
    match: 'secretariat',
    create: {
      slug: 'secretariat-bureautique', pole_slug: 'informatique', placeholder: 'atelier-info',
      title: 'Secrétariat bureautique', domain: 'Bureautique',
      summary: 'Maîtriser les outils et les tâches d’un poste de secrétariat : courriers, tableaux, classement et accueil.',
      description: 'Une formation pour tenir un poste de secrétariat avec l’outil informatique : rédaction et mise en forme de documents, tableaux simples, messagerie, classement et organisation du travail de bureau.',
      objectives: [
        'Rédiger et mettre en forme courriers, rapports et comptes rendus',
        'Réaliser des tableaux simples (listes, suivis, devis)',
        'Organiser le classement papier et numérique',
        'Gérer la messagerie, l’agenda et l’accueil téléphonique',
      ],
      program: [
        'Prise en main de l’ordinateur et du clavier',
        'Traitement de texte : courriers et documents administratifs',
        'Tableur : tableaux et calculs simples',
        'Messagerie, internet et agenda',
        'Classement, archivage et organisation du bureau',
        'Accueil et communication professionnelle',
      ],
    },
  },
  { name: 'Infographie', durations: [{ label: '5 mois + stage', price_fcfa: 160000 }, { label: '12 mois', price_fcfa: 250000 }], details: ['Corel Draw', 'Photoshop', 'Word', 'Excel', 'Publisher', 'Internet'], slugs: ['infographie-design-graphique', 'infographie'], match: '^infographie' },
  { name: 'Sérigraphie', durations: [{ label: '5 mois + stage', price_fcfa: 160000 }, { label: '12 mois', price_fcfa: 250000 }], details: ['Impression sur t-shirts, pulls, casquettes, porte-clés…'], slugs: ['serigraphie'], match: '^serigraphie' },
  { name: 'Maintenance informatique et réseau', durations: [{ label: '6 mois + stage', price_fcfa: 250000 }, { label: '12 mois', price_fcfa: 500000 }], details: ['Informatique générale', 'Réparation des ordinateurs'], slugs: ['maintenance-informatique', 'maintenance-informatique-reseau'], match: '^maintenance' },
  { name: 'Impression numérique', durations: [{ label: '6 mois + stage', price_fcfa: 150000 }, { label: '12 mois', price_fcfa: 250000 }], details: ['Impression papier, bâche, vinyle, one way, flex, DTF…'], slugs: ['impression-numerique-grand-format', 'impression-numerique'], match: '^impression numerique' },
];

/** Module de la fiche correspondant à une formation (identifiant, puis intitulé). */
export function ficheModuleOf(training) {
  return FICHE_MODULES.find((m) => m.slugs.includes(training.slug)) || FICHE_MODULES.find((m) => new RegExp(m.match).test(norm(training.title))) || null;
}

const NORM_SQL = `lower(translate(btrim(title), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc'))`;
const normJs = (t) => norm(t).replace(/[^a-z0-9]+/g, ' ').trim();
const missing = (list, add, key = (x) => x) => add.filter((d) => !list.some((x) => normJs(key(x)).includes(normJs(key(d)))));
const hasPrice = (opts) => (opts || []).some((o) => o && o.price_fcfa != null);

/** Complète une formation avec la fiche (même règle que l'import en base : rien d'existant n'est effacé). */
export function withFiche(c) {
  const m = ficheModuleOf(c);
  if (!m) return c;
  const r = FICHE_REFERENCE;
  return {
    ...c,
    duration_options: hasPrice(c.duration_options) ? c.duration_options : m.durations.map((d) => ({ ...d, note: null })),
    duration: c.duration?.trim() || hasPrice(c.duration_options) ? c.duration : m.durations.map((d) => d.label).join(' ou '),
    registration_fee_fcfa: c.registration_fee_fcfa ?? r.registration_fee_fcfa,
    level: c.level?.trim() ? c.level : r.level,
    payment_terms: c.payment_terms?.trim() ? c.payment_terms : r.payment_terms,
    extra_fees: [...(c.extra_fees || []), ...missing(c.extra_fees || [], r.extra_fees, (x) => x.label)],
    admission_requirements: [...(c.admission_requirements || []), ...missing(c.admission_requirements || [], r.admission_requirements)],
    program: [...(c.program || []), ...missing(c.program || [], m.details)],
  };
}

/** Formation existante pour un module : identifiant connu d'abord, puis intitulé ; une seule. */
const targetOf = (i) => `(select slug from trainings
   where slug = any($${i}::text[]) or ${NORM_SQL} ~ $${i + 1}
   order by (slug = any($${i}::text[])) desc, (archived_at is null) desc, sort, slug limit 1)`;
const NOT_DONE = `not exists (select 1 from site_settings where key = 'import_fiche_formations')`;

// Normalisation SQL d'un texte (accents, ponctuation) : même règle que normJs.
const normSql = (x) => `btrim(regexp_replace(lower(translate(${x}, 'ÉÈÊËÀÂÄÎÏÔÖÛÜÙÇéèêëàâäîïôöûüùç', 'EEEEAAAIIOOUUUCeeeeaaaiioouuuc')), '[^a-z0-9]+', ' ', 'g'))`;
/** Ajoute à une liste JSON (texte) les éléments absents, sans rien retirer. */
const appendMissing = (col, param) => `${col} || coalesce((select jsonb_agg(d order by n) from jsonb_array_elements_text(${param}::jsonb) with ordinality as a(d, n)
     where not exists (select 1 from jsonb_array_elements_text(${col}) x where ${normSql('x')} like '%' || ${normSql('d')} || '%')), '[]'::jsonb)`;
const NOT_DONE_2 = `not exists (select 1 from site_settings where key = 'import_fiche_formations_details')`;

/**
 * Deuxième passage (fiche complète : durées et prix, frais, modalités, dossier, contenus).
 * Une seule fois, après une copie des valeurs d'avant dans site_settings (« sauvegarde_fiche_formations »).
 * Règles : un champ déjà rempli est gardé ; les options de durée ne sont remplacées que si aucune n'a
 * de prix ; dossier, frais et contenus de la fiche ne font qu'ajouter les éléments manquants.
 */
export function ficheDetailsStatements() {
  const r = FICHE_REFERENCE;
  const q = [{
    text: `insert into site_settings (key, value)
           select 'sauvegarde_fiche_formations', jsonb_build_object('saved_at', now(), 'trainings', coalesce(jsonb_agg(jsonb_build_object(
                    'slug', slug, 'duration', duration, 'duration_options', duration_options, 'registration_fee_fcfa', registration_fee_fcfa,
                    'level', level, 'payment_terms', payment_terms, 'extra_fees', extra_fees,
                    'admission_requirements', admission_requirements, 'program', program) order by slug), '[]'::jsonb))
             from trainings where ${NOT_DONE_2}
           having ${NOT_DONE_2}
           on conflict (key) do nothing returning key`,
    params: [],
  }];
  for (const m of FICHE_MODULES) {
    q.push({
      text: `update trainings set
               duration_options = case when exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                                       then duration_options else $3::jsonb end,
               -- Ancien champ « durée » (PDF, e-mails) : rempli seulement s'il est vide et que les durées de la fiche s'appliquent.
               duration = case when nullif(btrim(duration), '') is null
                                and not exists (select 1 from jsonb_array_elements(duration_options) o where (o->>'price_fcfa') is not null)
                               then $4 else duration end,
               registration_fee_fcfa = coalesce(registration_fee_fcfa, $5),
               level = coalesce(nullif(btrim(level), ''), $6),
               payment_terms = coalesce(nullif(btrim(payment_terms), ''), $7),
               extra_fees = extra_fees || coalesce((select jsonb_agg(f) from jsonb_array_elements($8::jsonb) f
                              where not exists (select 1 from jsonb_array_elements(extra_fees) e where ${normSql("e->>'label'")} = ${normSql("f->>'label'")})), '[]'::jsonb),
               admission_requirements = ${appendMissing('admission_requirements', '$9')},
               program = ${appendMissing('program', '$10')},
               updated_at = now()
             where ${NOT_DONE_2} and slug = ${targetOf(1)} returning slug`,
      params: [m.slugs, m.match, JSON.stringify(m.durations.map((d) => ({ ...d, note: null }))), m.durations.map((d) => d.label).join(' ou '),
        r.registration_fee_fcfa, r.level, r.payment_terms, JSON.stringify(r.extra_fees), JSON.stringify(r.admission_requirements), JSON.stringify(m.details)],
    });
  }
  q.push({
    text: `insert into site_settings (key, value) values ('import_fiche_formations_details', jsonb_build_object('applied_at', now(), 'modules', $1::jsonb))
           on conflict (key) do nothing returning key`,
    params: [JSON.stringify(FICHE_MODULES.map((m) => m.name))],
  });
  return q;
}

/** Requêtes de l'import (paramétrées), à jouer après les formations de départ. */
export function ficheStatements() {
  const q = [];
  const ref = FICHE_REFERENCE;
  for (const m of FICHE_MODULES.filter((x) => x.create)) {
    const c = m.create;
    q.push({
      text: `insert into trainings (slug, category_slug, title, domain, summary, description, objectives, program, placeholder, sort, published,
                                    level, registration_fee_fcfa)
             select $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11,
                    (select coalesce(max(sort), 0) + 1 from trainings where category_slug = $4), true, $12, $13
              where ${NOT_DONE} and ${targetOf(1)} is null
                and exists (select 1 from training_categories where slug = $4)
             on conflict (slug) do nothing returning slug`,
      params: [m.slugs, m.match, c.slug, c.pole_slug, c.title, c.domain, c.summary, c.description, JSON.stringify(c.objectives), JSON.stringify(c.program), c.placeholder, ref.level, ref.registration_fee_fcfa],
    });
  }
  for (const m of FICHE_MODULES) {
    q.push({
      text: `update trainings set registration_fee_fcfa = coalesce(registration_fee_fcfa, $3),
                                  level = coalesce(nullif(btrim(level), ''), $4), updated_at = now()
              where ${NOT_DONE} and slug = ${targetOf(1)} returning slug`,
      params: [m.slugs, m.match, ref.registration_fee_fcfa, ref.level],
    });
  }
  q.push({
    text: `insert into site_settings (key, value) values ('import_fiche_formations', jsonb_build_object('applied_at', now(), 'modules', $1::jsonb))
           on conflict (key) do nothing returning key`,
    params: [JSON.stringify(FICHE_MODULES.map((m) => m.name))],
  });
  return q;
}
