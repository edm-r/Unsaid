# Parcours 02 — notes privées et demandes de partage

Référence produit : sections 6, 15, 16.6 et étape 4 de la section 17 de `unsaid-stack-technique-complete.md`. Ce parcours couvre uniquement `PRIVATE` : dépôt, cartes, lecture/modification par l’auteur et demande du partenaire. Aucun partage, programmation, discussion, push ou brouillon persistant n’est exposé. Les cartes persistées constituent le signal réel ; le mobile invalide ses lectures et interroge l’état serveur au premier plan. Socket.IO et l’outbox de partage appartiennent au parcours suivant.

## Accès et confidentialité

Toutes les routes exigent `Authorization: Bearer <accessToken>`. Elles portent explicitement l’UUID du couple : une intention créée dans un ancien espace ne bascule jamais automatiquement vers une nouvelle liaison.

Dans chaque transaction, y compris lors d’un rejeu idempotent, l’API vérifie la session non révoquée/non expirée, l’appartenance courante, le couple `ACTIVE` non terminé, exactement deux membres et les deux surnoms croisés. Les verrous de session et de couple coordonnent ces vérifications avec révocation et fin de liaison. Les ressources absentes et celles d’un autre couple ne permettent pas de lire du contenu.

- Seul l’auteur reçoit le texte intégral et l’extrait de sa note.
- Le partenaire reçoit une carte autorisée sans `content`, `excerpt`, identité privée supplémentaire ou texte caché. La requête SQL des extraits est elle-même limitée à l’auteur authentifié.
- La lecture directe du détail par le partenaire retourne 404, même si la carte lui a révélé l’identifiant.
- Une demande de partage n’autorise aucune lecture du texte et ne modifie pas sa visibilité.
- Aucune réponse ni exception ne reprend le contenu d’une entrée invalide ; aucun texte ne passe dans les logs, clés Redis ou reçus d’idempotence. Les réponses HTTP ont `Cache-Control: no-store`.

Les contrats Zod et types sont exportés par `@unsaid/contracts`, fichier `packages/contracts/src/notes.ts`.

## Routes

Préfixe : `/v1/couples/:coupleId/notes`. Les mutations exigent un en-tête `Idempotency-Key` UUID. Aucune identité d’auteur/destinataire envoyée dans le corps n’est acceptée : l’identité vient de la session et du couple.

| Méthode et chemin | Entrée | Réponse |
| --- | --- | --- |
| `GET /` | `limit` de 1 à 50, défaut 20 ; `cursor` UUID optionnel | 200 `NotesPage` |
| `POST /` | `{ content }` | 201 `AuthorNoteResponse`, même lors d’un rejeu |
| `GET /:noteId` | Aucun corps | 200 `AuthorNoteResponse`, auteur uniquement |
| `PUT /:noteId` | `{ content, expectedVersion }` | 200 `AuthorNoteResponse` |
| `POST /:noteId/share-request` | `{}` | 201 `NoteCardResponse`, carte `PARTNER` uniquement |

`content` est une chaîne non blanche, sans NUL, d’au plus **10 000 unités UTF-16 JavaScript**. Cette limite technique est partagée avec le mobile. Le texte est conservé exactement, y compris espaces, retours à la ligne et formes Unicode décomposées. Seul l’extrait d’affichage retire les espaces aux extrémités, regroupe les espaces/retours à la ligne en un espace puis conserve les **160 premiers graphèmes**, sans tronquer un emoji composé. Aucun titre n’est enregistré séparément.

## Réponses et versions

Une carte comporte `id`, `ownership` (`AUTHOR` ou `PARTNER`), `visibility: PRIVATE`, `version`, `createdAt`, `updatedAt` et `shareRequest`. Cette dernière vaut `null` ou `{ status: PENDING, requestedAt }`. Une carte `AUTHOR` possède en plus `excerpt`. Le détail `AuthorPrivateNote` ajoute `content` à la carte auteur. Les schémas de sortie sont stricts ; un champ de contenu ajouté à une carte partenaire est invalide.

- `NotesPage` : `{ coupleId, version, serverNow, items: NoteCard[], nextCursor }`.
- `AuthorNoteResponse` : `{ coupleId, version, serverNow, note: AuthorPrivateNote }`.
- `NoteCardResponse` : `{ coupleId, version, serverNow, note: NoteCard }`.

La **version de l’enveloppe** correspond à `Couple.notesVersion`, initialement 0, incrémentée par dépôt, édition et première demande. Elle est distincte du bootstrap et permet de refuser une réponse de liste tardive. Un retry sans mutation et une demande déjà présente ne l’incrémentent pas.

La **version de la note** correspond au texte : 1 au dépôt, +1 par édition réussie. `expectedVersion` doit égaler cette version. Une demande ne change ni cette version ni `updatedAt` ; elle possède sa propre date. Elle peut donc être enregistrée simultanément à une édition sans fabriquer un conflit de texte. Une modification conserve la date de dépôt et ne crée ni seconde note ni second signal de dépôt.

Les instants sont UTC ISO 8601. Le tri reste `createdAt DESC, id DESC` ; une édition ne réordonne pas les cartes. `nextCursor` est l’ID de la dernière note de la page, ou `null`. L’API vérifie l’existence du curseur dans le même couple avant de continuer sur le couple date/ID. Les notes nouvellement déposées apparaissent à la relecture de la première page ; si la version de collection change, le mobile invalide les pages et les relit. Aucun historique supprimé n’est recréé pour satisfaire un curseur ancien.

## Idempotence, concurrence et suppression

Le client conserve une clé par intention et corps envoyé pendant une reprise réseau ; un double appui utilise la même clé. Une clé réutilisée avec un autre corps/couple/ID reçoit 409. Les transactions sérialisables et leurs reprises bornées réutilisent le mécanisme du parcours 01.

Les réponses stockées par l’idempotence générique contiennent seulement l’ID créé ou le fait qu’une mutation a été appliquée. Un rejeu retourne l’état canonique actuel après vérification d’accès et d’existence ; il ne rejoue jamais une ancienne copie du texte. Le cache générique dure une heure ; tant qu’une entrée expirée existe, le code `IDEMPOTENCY_KEY_EXPIRED` reste applicable.

Un reçu minimal `NoteCreationReceipt` protège les dépôts au-delà du nettoyage de ce cache : auteur, clé UUID, identifiant de note, HMAC du corps incluant le couple et date technique. Il ne contient aucun texte, extrait ou secret de session. Il est conservé sans TTL et sans clé étrangère vers la note, jusqu’à suppression du compte ou définition ultérieure d’une rétention sûre. Ce tombstone technique est distinct du contenu supprimé : après purge d’une note, le même dépôt retourne 404 et ne recrée rien, même si le cache générique a déjà été nettoyé. Le futur parcours de purge doit préserver cette garantie et la compléter par son registre anti-restauration ; le reçu n’est pas à lui seul une protection contre une restauration de sauvegarde.

Une seule `NoteShareRequest` existe par note. Plusieurs demandes concurrentes, même avec des clés différentes, retournent la même demande. Aucun refus/retrait de demande n’est proposé. Le texte reste `PRIVATE` après la demande.

## Erreurs et limites de débit

Les erreurs conservent l’enveloppe sûre du parcours 01 : `{ error: { code, fields?, retryAt? }, requestId, serverNow }`.

| Code | HTTP | Traitement attendu |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Afficher la validation sans perdre la saisie ; champs sûrs `content`, `expectedVersion`, `cursor`, `limit` ou `request`. |
| `SESSION_EXPIRED`, `SESSION_REVOKED` | 401 | Renouvellement ou fermeture de session selon le contrat d’authentification ; effacer les caches privés après révocation. |
| `COUPLE_ACCESS_REVOKED` | 403 | Ancien espace, couple absent/terminé ou absence d’appartenance ; arrêter les lectures et retirer le cache privé. |
| `COUPLE_NOT_READY` | 403 | Retour vers l’étape de liaison/surnoms donnée par le bootstrap. |
| `NOTE_UNAVAILABLE` | 404 | Note absente, détail non autorisé ou curseur hors du couple ; invalider la ressource sans afficher d’ancien contenu. |
| `NOTE_ACTION_FORBIDDEN` | 403 | Modification par le partenaire ou demande par l’auteur refusée. |
| `NOTE_VERSION_CONFLICT` | 409 | Relire le texte courant ; conserver temporairement la saisie locale et laisser choisir la reprise, sans écraser automatiquement. |
| `NOTE_NOT_EDITABLE` | 409 | Réservé au refus d’un futur état non privé ; aucun partage/programme n’est actuellement exposé. |
| `IDEMPOTENCY_CONFLICT`, `IDEMPOTENCY_KEY_EXPIRED` | 409 | Ne pas répéter aveuglément la même intention ; relire l’état courant. |
| `RATE_LIMITED` | 429 | Respecter `Retry-After`/`retryAt`, conserver le brouillon en mémoire et la clé de l’intention. |
| `SERVICE_UNAVAILABLE` | 503 | Réessayer sans annoncer de dépôt/édition confirmé avant la réponse serveur. |

Fenêtres techniques d’une minute, avec compteurs séparés par utilisateur et origine réelle transmise par le seul proxy Caddy :

| Mutation | Utilisateur | Origine |
| --- | --- | --- |
| Dépôt | 20 | 60 |
| Édition | 30 | 90 |
| Demande | 30 | 90 |

Les retries passent aussi par ces limites ; aucun 429 ne crée de note, demande ou enregistrement d’idempotence. Les lectures au premier plan ne déclenchent pas de mutation.

## Validation prévue et portée

Les tests locaux de contrat/projection couvrent texte exact, limites, graphèmes, champs forgés et absence de contenu dans la carte partenaire. `notes.integration.ts` utilise HTTP, le vrai `AuthGuard`, PostgreSQL/Redis isolés sur AWS et le rôle SQL restreint `unsaid_app` ; seuls les fixtures utilisent l’administrateur. Elle couvre accès avant surnoms, partenaire/tiers/ancien espace, dépôts simultanés, édition versionnée, demande unique, édition+demande concurrentes, pagination à dates égales, expiration du cache, purge et retries, révocation et les six frontières de débit. Les résultats AWS et natifs seront consignés après leur exécution ; ce document ne les déclare pas accomplis.
