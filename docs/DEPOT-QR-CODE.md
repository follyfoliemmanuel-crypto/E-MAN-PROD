# Dépôt de fichiers par QR code (v4.3.0)

Le client scanne le QR code (ou tape **emanprod.com/depot**), choisit ses fichiers et envoie. Il n'a besoin ni de compte ni de champ obligatoire. La demande arrive comme une **commande** dans *Gestion des commandes*, marquée « QR code ». La secrétaire la complète, puis l'imprime depuis le site.

## Pour le client — `/depot`

- **Envoi rapide (par défaut)** : il choisit ses fichiers et peut ajouter un message facultatif.
- **Personnaliser ma commande** : il choisit une catégorie (Impression, Photocopie, Bâche, Flyers, Affiches, Cartes de visite, Autres). Les options s'adaptent à la catégorie et sont toutes facultatives.
- **Envoi des fichiers** : les fichiers partent dès leur sélection, avec une barre de progression. On peut en retirer un ou relancer un envoi qui a échoué.
- **Envoi de la demande** : un récapitulatif s'affiche avant l'envoi. Ensuite, le client reçoit une référence (ex. `CMD-2026-00012`) à donner à l'accueil.
- **Confirmation fiable** : rien n'est confirmé si un fichier ou l'enregistrement échoue. Rien de ce que le client a saisi n'est perdu.
- **Coordonnées** : nom et WhatsApp sont facultatifs.

## Pour l'équipe — Gestion des commandes

- **Repérage** : le filtre « Dépôt par QR code », l'étiquette « QR code » et le compteur des nouvelles commandes signalent les dépôts.
- **Statuts** :

  | Statut affiché | Valeur technique |
  |---|---|
  | Nouvelle | `en_attente` |
  | En cours de traitement | `confirmee` |
  | En attente (précisions du client) | `en_suspens`, nouveau |
  | Terminée | `terminee` |
  | Annulée | `annulee` |

  En production (`en_production`) et Retirée (`livree`) restent disponibles.
- **Trois blocs distincts** sur chaque dépôt :
  - la **demande du client**, telle que reçue et jamais modifiable ;
  - les **caractéristiques complétées par l'équipe**, chaque modification étant historisée avec le nom de la personne ;
  - les **commentaires internes**.
- **Fichiers** : **Aperçu**, **Imprimer**, **Télécharger**, et **Imprimer la sélection**.
  - Pour l'impression groupée, les PDF et images sont réunis temporairement dans le navigateur.
  - L'impression passe par la fenêtre d'impression du navigateur, où se règlent les copies, le papier, l'orientation, les pages et la couleur.
  - Word, Excel, PowerPoint et fichiers de graphiste : téléchargement, puis impression depuis leur logiciel. L'original n'est jamais modifié.
- **Droits** : seuls les membres ayant le droit « Commandes » voient les dépôts. Les réglages du QR code sont réservés aux administrateurs.

## Administration — Dépôt par QR code

- **QR code** : aperçu, PNG, SVG, PDF prêt à imprimer (A4, A5, carré), impression directe, format personnalisé, copie du lien, ouverture du formulaire, partage.
- **Ouverture du dépôt** : on peut l'ouvrir ou le fermer. Le lien ne change jamais.
- **Limites** : nombre de fichiers par envoi (1 à 20) et taille par fichier (1 à 25 Mo).
- **Conservation** : durée en jours après la fin de la commande (1 à 90).
- **Catégories et options** : ajouter, renommer, activer, réordonner ou supprimer. Les types d'option sont liste, nombre ou texte. Rendre une option obligatoire demande une confirmation.

## Conservation des fichiers

- **Quand** : la tâche planifiée quotidienne (`/api/files?cron=cleanup`) efface de Cloudinary les fichiers des dépôts *terminés, retirés ou annulés*, une fois le délai écoulé.
- **Jamais** : elle ne touche pas une commande nouvelle, en cours ou en attente, ni un fichier simplement téléchargé ou imprimé.
- **Ce qui est gardé** : la commande et son historique.
- **Retour en production** : si la commande repart en production, l'effacement programmé est annulé.
- **Journal** : chaque effacement est noté dans l'historique (`order.files_purged`).
- **Panne du stockage** : le fichier est gardé et l'effacement est retenté au passage suivant, sans double suppression.
- **Envois abandonnés** : un fichier jamais soumis est effacé après 24 h.

## Sécurité

- **Envoi signé** : chaque fichier reçoit une autorisation signée côté serveur. La clé Cloudinary n'est jamais dans le navigateur et le stockage est privé.
- **Contrôles côté serveur** : extension, type annoncé, taille, nombre, signature réelle du contenu et inspection complète (programme caché, PDF actif…).
- **Anti-abus** :
  - champ piège et délai minimal ;
  - par connexion : 12 envois par heure, 40 par jour et 120 fichiers par heure ;
  - plafond global : 1 500 envois par jour.
- **La référence ne donne accès à rien.** Un fichier envoyé mais non soumis est invisible de tous.

## Fichiers

- **Créés** :
  - `db/migrations/015_depot.sql` (additive) et `db/rollback/015_depot.sql` ;
  - `api/_lib/services/depot.js` ;
  - `src/content/depot.js` ;
  - `src/pages/depot.jsx` et `src/pages/depotPoster.jsx` ;
  - `src/pages/space/depotOrder.jsx` et `src/pages/space/depotAdmin.jsx` ;
  - `src/lib/qrPoster.js` et `src/lib/print.js` ;
  - `docs/DEPOT-QR-CODE.md`.
- **Modifiés** :
  - `api/orders.js`, `api/files.js` ;
  - `api/_lib/services/orders.js`, `api/_lib/services/files.js` ;
  - `api/_lib/schemas.js`, `api/_lib/qr.js` ;
  - `src/App.jsx`, `src/lib/api.js`, `src/pages/requests.jsx`, `src/pages/Dashboard.jsx` ;
  - `src/routes-meta.js`, `src/style.css` ;
  - `vercel.json` (CSP : `frame-src 'self' blob:` pour l'aperçu et l'impression) ;
  - `db/install-neon.sql`, `package.json`.

## Routes

- **Pages** : `/depot` et `/depot/affiche?format=a4|a5|carre` (ou `&w=&h=` en millimètres).
- **API (sans compte)** :
  - `GET /api/orders?depot=config` ;
  - `POST /api/orders` avec `action` = `depot.start`, `depot.file`, `depot.remove` ou `depot.submit`.
- **API (administrateur)** : `GET /api/orders?depot=admin` et `POST {action:'depot.settings'}`.
- **API (équipe)** :
  - `GET /api/orders?origin=depot` ;
  - `GET /api/files?id=…&view=1` (aperçu et impression, PDF et images jusqu'à 4 Mo) ;
  - `PATCH /api/orders {work_specs}`.

Aucune nouvelle fonction Vercel : tout passe par `orders.js` et `files.js`.

## Déploiement

1. Sauvegarde de la base : `npm run db:backup`.
2. Déploiement Vercel. La migration 015 s'applique au build. Sans redéploiement, on peut exécuter `db/migrations/015_depot.sql` dans Neon.
3. **Aucune nouvelle variable d'environnement.** `CRON_SECRET` doit déjà exister pour la tâche quotidienne.
4. Dans le tableau de bord, *Dépôt par QR code* : vérifier les réglages, imprimer l'affiche et tester un envoi avec un téléphone.

## v4.3.1 — Renforcement des routes API

- Réglages du dépôt : administrateur ET code Google Authenticator récent (comme les autres réglages du site).
- Dépôt public : limite avant journalisation des robots (le journal ne peut pas être inondé), limite sur le retrait de fichiers, IP jamais stockée en clair dans les compteurs.
- Tâche planifiée : secret comparé à temps constant sur empreintes (aucune erreur serveur avec un en-tête inattendu).
- Toutes les réponses de l'API : `Cross-Origin-Resource-Policy: same-origin` (aucun autre site ne peut les inclure).
- Messagerie : limite sur les marquages « lu / non lu ».
- Contrôle systématique ajouté aux tests : 26 vérifications (sans connexion, client, collaboratrice, autre client, CSRF, formats, tailles, méthodes, fuites).
