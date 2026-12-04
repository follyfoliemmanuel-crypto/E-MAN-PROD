# Backblaze B2 et liaison avec l'annexe (v4.5.0)

Deux ajouts indépendants, tous deux **éteints tant que leurs variables ne sont pas remplies** :
sans elles, le site fonctionne exactement comme en v4.4.

## 1. Fichiers privés sur Backblaze B2

| Ce qui va sur B2 (nouveaux envois) | Ce qui reste sur Cloudinary |
| --- | --- |
| fichiers de devis, de commandes, du dépôt par QR code, des formations (inscriptions et sessions) | photos du site et des réalisations, avatars, pièces jointes de la messagerie (aperçus allégés), **tous les fichiers déjà enregistrés** |

- Aucun fichier existant n'est déplacé ; aucune adresse Cloudinary ne change.
- Le navigateur envoie le fichier **directement** au bucket privé `EMANPROD`, par une adresse signée
  valable 5 minutes, pour CE fichier, CE type et CETTE taille. Les clés ne quittent jamais le serveur.
- Deux clés séparées : « signature » (lecture + écriture) pour les adresses temporaires,
  « gestion » (liste + lecture + suppression) pour la vérification et la suppression.
- Chaque fichier reçu est relu et contrôlé (taille, type, vrai format, contenu dangereux) comme avant ;
  un fichier refusé est effacé du bucket.
- Le bucket garde toutes les versions : la suppression efface **chaque version**, puis vérifie qu'il
  n'en reste aucune. Si B2 est en panne, la ligne est gardée et la suppression est refaite au passage
  suivant (rien n'est perdu, rien ne reste facturé en silence).
- Téléchargement : lien de 5 minutes, sur la version exacte enregistrée, après contrôle des droits.

### Mise en route

1. Backblaze → Application Keys → deux clés limitées au bucket `EMANPROD` :
   `emanprod-signer` (readFiles, writeFiles) et `emanprod-manager` (listFiles, readFiles, deleteFiles).
2. Règle CORS du bucket (envoi direct depuis le site), avec l'outil `b2` de Backblaze :

   ```
   b2 bucket update EMANPROD --cors-rules '[{"corsRuleName":"emanprod-envoi","allowedOrigins":["https://emanprod.com","https://www.emanprod.com"],"allowedOperations":["s3_put","s3_get","s3_head"],"allowedHeaders":["content-type"],"exposeHeaders":["x-amz-version-id"],"maxAgeSeconds":3600}]'
   ```
3. `.env` local : les 7 variables `B2_*` (voir `.env.example`), puis `npm run b2:check`.
   Ce test vérifie sur le vrai bucket : bucket privé, CORS, envoi signé, taille imposée, version,
   lien temporaire, séparation des deux clés, suppression de toutes les versions.
4. Base : `npm run db:migrate` (migration 017, uniquement additive).
5. Vercel (projet du siège) : mêmes 7 variables, puis redéploiement.

## 2. Liaison sécurisée siège → annexe

Le siège ne se connecte **jamais** à la base de l'annexe et ne partage aucun identifiant. Il appelle
une seule adresse, `https://annexe.emanprod.com/api/v1/siege`, et signe chaque appel :

- signature **Ed25519** : la clé privée reste dans Vercel (projet du siège) ; l'annexe n'a que la clé
  publique, qui ne permet pas de se faire passer pour le siège ;
- horodatage (± 5 min), nonce à usage unique (un appel intercepté ne peut pas être rejoué),
  empreinte du contenu (rien ne peut être modifié en route), aucune redirection suivie ;
- l'appel porte l'administrateur du siège qui agit : l'annexe l'inscrit dans **son** journal comme
  « Siège — Prénom Nom », jamais comme un de ses membres ;
- les droits du siège sont fixés **par l'annexe** (`SIEGE_SCOPES`) : lecture seule par défaut ;
- une modification exige un code Google Authenticator saisi depuis moins de 10 minutes, vérifié au
  siège **et** à l'annexe ;
- annexe injoignable : message clair, **aucune donnée affichée** ni gardée en cache.

| Action (`/api/manage`, administrateurs) | Effet dans l'annexe |
| --- | --- |
| `annexe.link` | état de la liaison au siège, clé publique, 20 derniers appels |
| `annexe.status` | nombre de commandes par statut, membres, plus ancienne commande en attente |
| `annexe.orders`, `annexe.order` | liste et détail (historique, fichiers : nom et taille seulement) |
| `annexe.members` | membres (aucun mot de passe ni secret) |
| `annexe.audit` | journal de l'annexe |
| `annexe.member_status` | activer / désactiver un membre (ferme ses sessions) — droit `members:write` |

Chaque appel est aussi noté au siège (table `annexe_calls` : qui, quoi, résultat, jamais de secret).

### Mise en route

1. Sur votre machine : `npm run annexe:keys` → crée `keys/annexe-siege-private.txt` (jamais versionné)
   et affiche la clé publique.
2. Vercel, projet du **siège** : `ANNEXE_API_URL`, `ANNEXE_API_KEY_ID`, `ANNEXE_API_PRIVATE_KEY`
   (contenu du fichier), puis effacez le fichier.
3. Vercel, projet de l'**annexe** : `SIEGE_KEY_ID` et `SIEGE_PUBLIC_KEY` (clé publique).
   Ajoutez `SIEGE_SCOPES=status:read,orders:read,members:read,audit:read,members:write` seulement si
   le siège doit pouvoir désactiver un membre.
4. `npm run annexe:check` : appel signé accepté, rejeu refusé, signature modifiée refusée, appel
   trop ancien refusé.

Changer de clé : relancez `npm run annexe:keys` avec un nouvel identifiant, mettez à jour les deux
projets Vercel. L'ancienne clé cesse aussitôt de fonctionner.

## Ce qui n'est pas encore fait (phase 4, en attente de votre accord)

L'écran « Annexe » du tableau de bord du siège. Les actions ci-dessus sont prêtes et testées ; elles
n'ont pas encore de page dans l'interface.
