# Discussions texte et vocal — V3.04

Contrats partagés : `packages/contracts/src/chat.ts`. Cette API ajoute le chat à une discussion réellement révélée. Elle ne crée aucune fonction de photo, réaction, paiement ou clôture. La note d’origine reste distincte des messages.

## Autorisation et ordre

Toutes les routes nécessitent `Authorization: Bearer …`, la session actuelle, deux membres et surnoms finalisés dans la liaison active, et une discussion `OPEN` dont la note est révélée selon l’heure PostgreSQL. Les identifiants du chemin ne sont jamais des autorisations. Les verrous suivent session → liaison → discussion → upload. L’état `DELETING` coupe aussi les anciens accès à la note ; aucune UX de clôture n’est introduite ici.

L’ordre officiel est la séquence PostgreSQL par discussion, transmise en chaîne décimale int64 ; les dates du téléphone ne sont pas acceptées. `createdAt` et `serverNow` sont serveur/UTC. Le surnom affiché ne remplace jamais l’identité stable de l’auteur.

## Routes

Préfixe : `/v1/couples/{coupleId}/discussions/{discussionId}`.

| Méthode | Route | Données et résultat |
|---|---|---|
| GET | préfixe seul | Wire V3.03 conservé pour les APK installés ; nouveaux clients ajoutent les valeurs par défaut `state: OPEN`, `lastSequence:"0"` au parsing ; vraie séquence fournie par `/messages` |
| GET | `/messages` | `before` ou `after` exclusifs, `limit` 1–100 (30 par défaut), `through` facultatif seulement avec `after` ; `MessagesPage` |
| POST | `/messages` | `{kind:"TEXT",content}` + `Idempotency-Key` UUID ; `MessageResponse` |
| POST | `/voice-uploads` | Manifest immuable + même UUID d’opération ; `VoiceUploadResponse` |
| GET | `/voice-uploads/{uploadId}` | État et indices encore manquants, auteur uniquement |
| PUT | `/voice-uploads/{uploadId}/chunks/{index}` | Corps binaire `application/octet-stream`, longueur/empreinte attendues dans le manifest ; `VoiceUploadResponse` |
| POST | `/voice-uploads/{uploadId}/finalize` | `{}` + `Idempotency-Key` original ; `VoiceUploadResponse` |
| GET/HEAD | `/messages/{messageId}/audio` | Audio autorisé, prise en charge de `Range: bytes=start-end` |

Les pages contiennent des éléments en ordre chronologique. Sans curseur, elles donnent les derniers messages. `nextBefore` ou `nextAfter` désigne la borne exclusive de la prochaine page lorsqu’il reste des éléments ; sinon il vaut `null`. Pour une reprise finie sous de nouveaux envois concurrents, épingler `through` au `lastSequence` de la première page ; cette borne reste distincte des ACK plus récents.

`ChatMessage` contient `id`, `discussionId`, `authorUserId`, `sequence`, `createdAt`, `kind` et `ownership`. L’auteur reçoit également son `operationId`. `TEXT` contient `content`, `VOICE` contient `voice: {id,contentType,codec,channels,byteSize,durationMs,sha256}`. Les partenaires ne reçoivent ni clé d’opération, ni clé S3. Le texte est conservé exactement, limité techniquement à 10000 caractères et refusé s’il est vide, blanc ou contient NUL.

Le reçu durable `(authorUserId,operationId)` contient seulement l’ID serveur et le HMAC de la demande. Un autre payload ou fil sous la même clé est refusé. Le reçu survit à la suppression du message ; rejouer une opération ne recrée jamais un fil purgé. Un accusé réseau perdu se résout en répétant l’opération identique. La vérification des permissions précède toujours la restitution d’un reçu.

## Vocal et reprise

Manifest : `contentType:"audio/ogg"`, `codec:"opus"`, `channels:1`, `byteSize`, `durationMs`, `sha256`, `chunks:[{index,byteSize,sha256}]`. Les fragments réseau font 262144 octets, sauf le dernier ; indices contigus à partir de zéro, maximum20, total maximum5242880 octets. Il ne s’agit pas du multipart S3. Chaque fragment est vérifié avant stockage ; une répétition identique est acceptée, une substitution refusée.

`UPLOADING` et `FINALIZING` ne sont pas des accusés d’envoi. Seul `ACCEPTED` avec un message serveur permet de retirer l’indicateur d’attente et de nettoyer le vocal local. La finalisation vérifie chaque morceau, le SHA global, la structure Ogg (CRC, séquences, en-têtes Opus mono, flux unique et EOS), puis exécute un vrai décodage borné par ffprobe/ffmpeg. L’API calcule `ceil(samplesPCM48k / 48)` millisecondes et exige l’égalité exacte avec le manifest. Aucun simple changement d’extension, durée déclarée ou dernière granule seule ne constitue une validation. Limite réelle900000ms, aucun minimum artificiel au-delà du rejet vide/illisible.

Les baux de finalisation durent120s, avec au plus deux finalisations actives par processus ; décodeur limité à30s et sortie PCM bornée. Une nouvelle tentative utilise une nouvelle clé assemblée. Après sept jours, les fragments abandonnés expirent ; `GET` peut retourner410 `VOICE_UPLOAD_UNAVAILABLE`. Un nouvel init avec le même UUID et manifest conserve le même `uploadId`, mais change les clés physiques de génération. Un manifest différent reste refusé. Les anciennes purges ne peuvent donc pas effacer la reprise.

## Lecture, révocation et stockage

S3 reste privé : bucket `unsaid-v3-staging-media`, région `eu-north-1`, SSE-S3 AES256, rôle EC2 et aucune clé statique dans le mobile ou le dépôt. Le SDK est `@aws-sdk/client-s3`3.1164.0. Le préfixe runtime est `v3/voice/` ; les tests ne peuvent utiliser que `v3/test/<run>/`. Aucun presigned GET ni redirection S3 n’est donné au lecteur.

Une plage valide renvoie206, `Content-Type: audio/ogg`, `Content-Length`, `Content-Range: bytes start-end/total`, `ETag: "<sha256global>"`, `Accept-Ranges: bytes` et `Cache-Control: no-store`. Les plages suffixes et ouvertes sont aussi traitées ; une plage invalide renvoie416 avec `Content-Range: bytes */total`. Sans Range, GET renvoie200. HEAD n’ouvre pas de flux S3. Le lecteur natif utilise Bearer en mémoire et `Accept-Encoding: identity` pour chaque reprise/seek.

Chaque GET/HEAD est réautorisé. Logout coupe immédiatement les flux de la session dans le processus API ; les sessions, liaisons ou fils révoqués autrement sont revérifiés toutes les500ms, avec arrêt si un contrôle dépasse2s ou échoue. Déconnexion du lecteur, révocation ou arrêt ferme aussi le flux S3. Les octets déjà transmis ne sont pas révocables. Cette borne de contrôle n’est pas une promesse d’effacement distant instantané.

Les suppressions SQL en cascade inscrivent les clés dans `MediaPurge` avant de perdre leurs références. Après un DELETE S3 réussi, sa tombstone reste24h et rejoue la suppression chaque heure contre un PUT tardif. Un inventaire S3 limité à une page100/minute sous le seul préfixe configuré repère aussi les objets orphelins de plus de10min, après exclusion des assets, fragments et finalisations encore référencés. L’inventaire reprend par curseur et recommence au début en fin de parcours. Aucune purge en panne n’efface silencieusement son intention.

## Synchronisation et erreurs

Une entrée PostgreSQL est créée avec chaque message avant toute publication. Le worker republie les invalidations après panne ; Redis ne possède aucun texte ni audio. `messages:changed` contient uniquement `{coupleId,discussionId,lastSequence}` et l’API réautorise sa distribution. Les événements manqués se récupèrent par REST. Aucun accusé de réception ou de lecture partenaire n’est inventé.

Erreurs définitives : `DISCUSSION_UNAVAILABLE`, `COUPLE_ACCESS_REVOKED`, `MESSAGE_UNAVAILABLE`, `VOICE_INVALID`, `VOICE_UPLOAD_CONFLICT`, `IDEMPOTENCY_CONFLICT`. `VOICE_UPLOAD_INCOMPLETE` permet de reprendre les fragments ;410 d’un upload expiré permet un init identique. Les indisponibilités réseau/API,429 et5xx restent des attentes automatiques côté outbox ; les brouillons non envoyés ne sont jamais persistés automatiquement. Les clés, contenus, tokens et URL ne sont pas journalisés.

## Vérifications et exécution AWS

Les tests unitaires couvrent contrats, ownership, curseurs int64, Ogg corrompu, plage HTTP, arrêt des authorizers et réconciliation d’orphelins. `chat.integration.ts` vérifie PostgreSQL/Redis réels sous `unsaid_app` : concurrence, ACK répétés, séquences, pagination, refus d’accès, reçu survivant à purge et socket sans contenu.

`media-s3.integration.ts` est désactivé dans le premier réseau interne. `test-server.sh` exécute ensuite une seconde phase obligatoire avec `media-integration.yml`, préfixe synthétique unique, réseau sortant attaché uniquement aux tests, aucune publication de port ni volume staging. Cette phase vérifie S3 réel privé/chiffré, chunks repris, vrai décodage, durée falsifiée/excessive, Range, flux interrompu et PUT tardif nettoyé. Le rôle doit être réellement accessible dans ce conteneur ; aucune modification automatique IAM/IMDS n’est faite pour contourner un refus. Les objets synthétiques sont retirés en fin de suite.

Les résultats AWS et les nouvelles validations natives restent à consigner après exécution sur le SHA publié. Ce document ne présente pas les tests rédigés ou ignorés comme des tests exécutés.
