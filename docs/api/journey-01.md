# V3 — connexion, liaison et surnoms

Le contrat partagé est [packages/contracts/src/index.ts](../../packages/contracts/src/index.ts). Les modèles et contraintes SQL se trouvent dans [la première migration](../../apps/api/prisma/migrations/202611010001_auth_pairing/migration.sql). Cette livraison n’ajoute aucun endpoint de note fictive.

## Interface HTTP

Base : `https://13.62.247.76/v1`. Corps JSON stricts : les propriétés supplémentaires, notamment un `userId` ou un `targetUserId`, sont refusées. Les mutations idempotentes demandent `Idempotency-Key`, UUID conservé pour les retries d’une même intention. Utiliser une nouvelle clé quand l’utilisateur modifie son code ou sa saisie. Une clé avec un autre corps produit `IDEMPOTENCY_CONFLICT`.

| Méthode et chemin | Corps | Résultat |
| --- | --- | --- |
| POST `/auth/otp/challenges` | `{email}` | 202 ChallengeResponse, sans révéler l’existence du compte |
| GET `/auth/otp/challenges/:id` | — | ChallengeStatus, aucune adresse dans la réponse |
| POST `/auth/otp/challenges/:id/resend` | `{}` | 202 nouveau challenge ; ancien invalidé atomiquement |
| POST `/auth/otp/challenges/:id/verify` | `{code}` | 200 VerifyResponse : jetons + bootstrap |
| POST `/auth/session/refresh` | `{refreshToken}` | 200 RefreshResponse, rotation idempotente |
| POST `/auth/session/logout` | `{}`, Bearer | 204 révocation courante |
| POST `/auth/session/revoke` | `{refreshToken}` | 204, également utilisable après expiration de l’accès, idempotent |
| GET `/me/bootstrap` | Bearer | Bootstrap canonique, sans écriture |
| POST `/couple/invitations` | `{}`, Bearer | 201 Bootstrap après génération explicite ; code courant réutilisé |
| POST `/couple/invitations/accept` | `{code}`, Bearer | 201 Bootstrap ; accepte et consomme le code dans une transaction |
| PUT `/couple/partner-nickname` | `{nickname,expectedVersion}`, Bearer | 200 Bootstrap ; seul le surnom donné au partenaire est modifié |

Les routes publiques de challenge restent limitées en fréquence. `serverNow`, `expiresAt`, `resendAvailableAt` et `retryAt` utilisent UTC. Les 429 comportent aussi `Retry-After`. Les jetons et codes ne vont jamais dans une URL.

Les mutations authentifiées sont également limitées avant toute écriture métier ou d’idempotence. Les compteurs utilisateur et origine sont distincts, partagés par les instances via Redis, et chaque route possède ses propres compteurs :

| Mutation | Limite par utilisateur | Limite par origine |
| --- | --- | --- |
| Générer une invitation | 20 requêtes / 60 secondes | 60 requêtes / 60 secondes |
| Accepter une invitation | 20 requêtes / heure | 60 requêtes / heure |
| Attribuer ou modifier le surnom du partenaire | 30 requêtes / 60 secondes | 90 requêtes / 60 secondes |

La fenêtre démarre au premier appel. Les nouvelles tentatives, y compris avec la même clé d’idempotence, consomment le budget : attendre `retryAt`/`Retry-After` puis reprendre avec la clé de la même intention. Une réponse 429 n’effectue aucune écriture métier ni nouveau journal d’idempotence. Les délais permettent les retries usuels sans autoriser une boucle illimitée de clés neuves. Si Redis est indisponible, la mutation renvoie 503 et ne poursuit pas l’écriture. L’origine provient du seul proxy Caddy autorisé, pas d’un identifiant fourni dans le corps.

Les erreurs ont la forme `{error:{code,fields?,retryAt?},requestId,serverNow}`. Le filtre n’expose que les erreurs métier déclarées, sans détails SQL/SMTP ni valeur de saisie. Une panne réseau ou 503 ne signifie pas session révoquée.

## État mobile canonique

- `INVITATION` avec `invitation:null` : compte vérifié, aucun code encore demandé. Le CTA Figma « Générer mon code » appelle POST `/couple/invitations`.
- `INVITATION` avec un code : attente et copie disponibles ; la reconnexion retrouve ce code, sans rotation ni expiration automatique.
- `NICKNAME_REQUIRED` : liaison acceptée, mon attribution manque. Le code est déjà retiré et définitivement inutilisable.
- `WAITING_PARTNER_NICKNAME` : j’ai nommé le partenaire, son attribution manque.
- `READY` : deux membres et deux surnoms, couple ACTIVE. L’autorisation d’ouverture dépend du serveur. Une transition vers READY présente la fin de liaison ; une reconnexion déjà READY ouvre directement l’espace.

Le polling toutes les deux secondes est limité au premier plan et aux écrans qui attendent une transition ; refaire GET au retour réseau/application. Une réponse appartenant à une ancienne génération de session ne doit pas être réinsérée dans le cache.

Les surnoms sont normalisés NFC, limités à 1–30 graphèmes, composés de lettres/marques et commencent par une lettre. Un même segmentateur Unicode est partagé entre Node et Hermes. `expectedVersion` porte sur l’attribution de l’auteur, initialement 0 : les deux partenaires peuvent choisir simultanément. Deux sessions modifiant la même attribution obtiennent un succès et un conflit de version. Aucun champ ne permet de s’attribuer son propre surnom.

## Authentification et concurrence

Un code aléatoire contient six chiffres. Paramètres par défaut : dix minutes, cinq essais, renvoi après soixante secondes et cinq créations par heure et adresse ; des limites d’origine distinctes s’ajoutent. Le HMAC de vérification est lié au challenge ; les essais incorrects sont validés en base avant que l’erreur HTTP soit renvoyée. Le compte et sa session ne sont créés qu’après code correct et acceptation SMTP constatée.

Les jetons opaques contiennent 256 bits aléatoires, avec seulement leurs empreintes en base. Accès : cinq minutes ; session/refresh : trente jours, échéance absolue. Chaque requête autorisée vérifie la révocation de session en base. Le refresh est consommé atomiquement. Le mobile persiste sa clé d’idempotence avant l’appel et n’effectue qu’un renouvellement simultané.

La même clé et le même ancien refresh peuvent rejouer la réponse chiffrée pendant 120 secondes, si la session demeure active et si le refresh retourné n’a pas déjà été consommé. Une autre clé simultanée reçoit 409 `REFRESH_ALREADY_ROTATED` sans révocation prématurée. Une réutilisation après la fenêtre révoque la famille. Une vérification OTP dont la réponse a été perdue dispose du même mécanisme, mais ne rejoue pas des credentials déjà rotatés ou révoqués.

Les utilisateurs sont verrouillés dans un ordre stable à l’acceptation. Des index uniques partiels empêchent plusieurs appartenances ou invitations courantes ; les contraintes différées exigent exactement deux membres et deux surnoms pour un couple actif. Accepter un code annule mon propre code pending dans la même transaction. Deux acceptations réciproques produisent un seul couple : le perdant recharge bootstrap après `ALREADY_LINKED`, sans modifier le partenaire choisi.

## Livraison réelle des e-mails

Le challenge et son outbox sont enregistrés dans la même transaction. Les tâches BullMQ ne contiennent que `outboxId`. L’enveloppe temporaire du code est chiffrée AES-256-GCM dans PostgreSQL ; le worker utilise Gmail/Nodemailer réel avec le mot de passe d’application monté depuis un fichier. Aucun SMTP sous verrou de transaction, aucun transport simulé dans l’application déployée.

À chaque tentative, le worker revérifie validité, génération, échéance et consommation. La file est reconstruite depuis les outbox valides après panne. Cinq essais maximum, délais progressifs ; échec terminal visible via `delivery:FAILED`. L’e-mail indique une durée restante arrondie en minutes. Accepté par Gmail ne signifie pas reçu dans la boîte.

SMTP est un transport au moins une fois : une panne après acceptation SMTP mais avant confirmation en base peut produire un doublon du même code. Un renvoi peut aussi invalider un e-mail déjà en transit ; cet ancien code reste refusé. Il n’est pas possible de rappeler un e-mail déjà confié à Gmail.

Le worker efface les enveloppes après acceptation, consommation, invalidation ou expiration. Le nettoyage est borné à des lots de cent éléments, avec réconciliation périodique ; les enveloppes d’idempotence/refresh expirées sont aussi effacées. Les challenges anciens et sessions expirées sont retirés, et les marqueurs d’idempotence sans contenu expirent après sept jours. Les digests d’anciens codes d’invitation restent réservés pour empêcher leur réutilisation.

## Configuration et vérification

API et worker : `AUTH_CODE_HMAC_KEY_FILE`, `AUTH_ENVELOPE_KEY_FILE` — clés indépendantes de 32 octets encodées en base64, préservées entre les déploiements. Une rotation demande une migration coordonnée des enveloppes, pas un remplacement improvisé des fichiers. Worker uniquement : `GMAIL_USER`, `GMAIL_APP_PASSWORD_FILE`. Les options `AUTH_*` et leurs bornes sont définies dans `auth-config.ts`. Ni les credentials ni les journaux SMTP détaillés ne sont exposés au mobile.

Caddy est le seul proxy ; le port API n’est pas publié. Nest fait confiance à un seul saut et Caddy doit reconstruire les en-têtes d’origine. Vérifier cette topologie avant d’ajouter un proxy : elle conditionne les limites par adresse IP.

Les tests d’intégration utilisent exclusivement le projet Compose éphémère sur EC2, ses migrations et ses clés temporaires. La doublure de transport est injectée dans ces tests seulement ; elle ne remplace pas le contrôle Gmail réel et la saisie des OTP par le propriétaire lors du premier essai. La capture opérateur temporaire ultérieure reste un outil SSH distinct, limité aux comptes de test autorisés ; aucun endpoint public ne fournit un code.
