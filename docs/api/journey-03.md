# Parcours 03 — partage et programmation

Référence : stack 2.3, sections 6, 8, 8.1 et étape 5. Les notes privées livrées au parcours 02 deviennent partageables par leur auteur. Les messages texte/vocaux et le push restent les parcours suivants ; la discussion expose ici sa vraie note d’origine, sans messages de démonstration ni composeur inactif.

## API et autorisation

Toutes les routes utilisent la session et l’appartenance courante au couple READY, revérifiées dans la transaction, y compris les rejeux. Les mutations restent des confirmations en ligne et ne rejoignent jamais l’outbox mobile.

| Route sous `/v1/couples/:coupleId` | Corps | Résultat |
| --- | --- | --- |
| `POST /notes/:noteId/share` | `{ expectedVersion }` | Note canonique auteur, discussion unique |
| `POST /notes/:noteId/schedule` | `{ expectedVersion, localDateTime, timeZone, offsetMinutes, revealAt }` | Note programmée et discussion préparée inaccessible |
| `GET /notes/:noteId` | — | Auteur ; partenaire seulement après révélation |
| `GET /discussions/:discussionId` | — | Discussion et note révélée, accès courant obligatoire |

Les mutations exigent `Idempotency-Key` UUID. `localDateTime` est une minute `YYYY-MM-DDTHH:mm`, `timeZone` un fuseau IANA, `offsetMinutes` le décalage choisi et `revealAt` un instant UTC ISO. Le serveur recalcule les possibilités et refuse les incohérences, les heures inexistantes et les instants qui ne sont plus futurs. Lors d’un repli d’heure, le mobile fait choisir explicitement l’un des deux décalages.

La programmation fige texte, échéance et fuseau. Aucune annulation, modification ou reprogrammation n’est exposée. Le partenaire peut encore demander le partage avant l’échéance ; cela ne change jamais la visibilité ni la date. La demande est résolue à la révélation.

Les cartes comportent désormais `PRIVATE`, `SCHEDULED` ou `SHARED`, avec `revealAt` et `discussionId`. Avant révélation, le partenaire n’obtient ni texte, ni extrait, ni UUID du dépôt, ni identifiant de discussion. Après révélation, son extrait et le texte autorisé sont accessibles. L’UUID du dépôt reste exclusivement auteur. Les schémas sont stricts.

## Échéance, persistance et reprise

Le droit de lecture dépend de l’heure UTC PostgreSQL et de `revealAt`, même si Redis ou le worker est indisponible. La discussion existe avant l’échéance mais reste fermée. Un seul identifiant de discussion existe par note. Une note programmée dont la discussion a été purgée n’est ni révélée ni recréée par un ancien job ou rejeu.

Une outbox PostgreSQL est écrite dans les transactions de dépôt, édition, demande et partage. Les jobs BullMQ portent uniquement l’identifiant de l’événement. Le worker reconstruit les jobs depuis la base, contrôle à nouveau le couple/la note/la discussion, matérialise la révélation une seule fois et publie une invalidation. L’événement est acquitté après publication ; un crash peut donc répéter l’invalidation, jamais créer une seconde discussion. Le retard est mesuré en interne sans contenu ni identifiants dans les logs.

## Synchronisation

Socket.IO utilise WebSocket via HTTPS, chemin `/v1/realtime`. Le handshake contient uniquement `{ accessToken, coupleId }` ; le jeton court reste en mémoire et ne figure pas dans une URL. L’événement `notes:changed` contient strictement `{ coupleId, version }`, après contrôle courant de la session et du couple. Les événements Redis sont eux-mêmes validés et ne peuvent inventer une version supérieure à la base.

Les clients invalident leurs lectures REST au premier plan et après reconnexion ; le polling reste une réparation indépendante. Les callbacks restent liés à la génération de session et au couple. À l’échéance, une réponse plus récente peut révéler une note avec la même version de collection avant le passage du worker : le rapprochement tient donc aussi compte de `serverNow`. La suspension, la déconnexion et le changement de compte ferment le socket.

## Validation

Les unités couvrent les fuseaux et changements d’heure, l’idempotence, les projections privées, les panneaux et les callbacks périmés. Les suites `sharing.integration.ts`, `note-outbox-runner.integration.ts` et `realtime.integration.ts` doivent s’exécuter sur les services isolés AWS. Leurs résultats et les tests des deux binaires complets sont consignés séparément dans le relevé de validation ; ce contrat ne constitue pas une déclaration de réussite.
