# Commandes par QR, droits de l'équipe et suivi des ouvertures (v4.4.0)

## Ce qui change dans l'espace équipe
- **Commandes par QR** : nouvelle entrée du menu (droit « Commandes »). Elle affiche uniquement
  les commandes reçues par le dépôt public (origine `depot`), avec un badge des nouvelles
  (non traitées, jamais ouvertes). Recherche (référence, nom, téléphone, message), filtres par
  étape de traitement, statut, ouverture (ouvertes en ce moment, jamais ouvertes), « confiées à moi ».
- **Gestion des commandes** n'affiche plus que les commandes classiques (espace client, devis, atelier).
  Une seule table `orders` : aucune donnée dupliquée.
- **QR code : réglages et affiche** (ancien « Dépôt par QR code ») reste réservé à l'administrateur.

## Droits (vérifiés par le serveur à chaque requête)
| Droit | Permet |
|---|---|
| `orders` | consulter, ouvrir, compléter (caractéristiques, lignes, prix, paiements, notes, commentaires, fichiers), prendre en charge, mettre en production, en attente |
| `orders_close` | clôturer : terminée, livrée / retirée |
| `orders_cancel` | annuler ou refuser une commande (jamais attribué automatiquement) |
| `quotes` | gérer les devis. Sans lui, avec `orders` : devis d'origine d'une commande en **lecture seule** (et son PDF, ses fichiers) |
| `clients` | fiche client complète. Sans lui, avec `orders` : encadré client utile dans la commande (e-mail, entreprise, ville, WhatsApp, nombre de commandes) |
| `support` | messagerie avec les clients |

`orders_close` et `orders_cancel` exigent `orders`. L'écran Équipe propose « Cocher l'ensemble
gestion des commandes » : `orders`, `orders_close`, `quotes`, `clients`, `support` (sans annulation).
La migration 016 donne `orders_close` aux membres qui avaient déjà `orders` (aucun pouvoir retiré),
mais **pas** `orders_cancel` : un membre qui annulait des commandes doit se le voir accorder.

## Suivi des ouvertures
- Ouvrir une fiche l'annonce à toute l'équipe « commandes » : « Ouverte par Sena », visible dans
  les listes (relues toutes les 8 s) et dans la fiche (« Déjà ouverte par… »).
- Signal toutes les 20 s par onglet ; sans signal depuis 90 s, l'ouverture ne compte plus
  (navigateur fermé brutalement, réseau coupé). Fermeture de la fiche, de l'onglet, changement de
  page ou déconnexion : libération immédiate.
- L'ouverture n'est **jamais** un statut : la commande reste « Non traitée » tant qu'un membre
  autorisé n'a pas changé son statut. Étapes : Non traitée (en_attente), En cours de traitement
  (confirmée, en production, en attente), Traitée (terminée, livrée), Annulée.
- La commande garde le dernier membre qui l'a ouverte et la date ; l'historique note « Ouverte »
  une fois par membre et par demi-heure.

## API
- `GET /api/orders?origin=depot|classique|client|devis|atelier`
- `GET /api/orders?presence=1` · `GET /api/orders?counts=1` (droit `orders`)
- `POST /api/orders {action: 'presence.open'|'presence.beat'|'presence.close', id, tab}` (droit `orders`)

## Base de données
`db/migrations/016_order_presence.sql` (additive) ; retour arrière : `db/rollback/016_order_presence.sql`.
À appliquer avec `npm run db:migrate` (sauvegarde automatique avant) ou par `db/install-neon.sql`.
