# Validation V3 — parcours 06 : séparation et nouveau cycle

Branche `codex/v3-06-separation-nouveau-cycle`, créée depuis `origin/v3/base` vérifié à `987ab78f926e7d93aaa85d790fbb88748dce3a7e`, après livraison et contrôles postmerge du [parcours 05](v3-05-cloture-discussions.md). **Implémentation et validation en cours ; ce parcours n’est ni validé ni livré.** Le profil complet et la protection locale restent ultérieurs.

## Référence et comportement attendu

Stack 2.3, sections 9, 12, 16.5 et 8.1. Références Figma V3 retenues : [`535:2101`](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=535-2101), [`475:2534`](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=475-2534) et [`535:1327`](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=535-1327). La comparaison visuelle et comportementale finale avec les builds natifs reste à effectuer.

Depuis le profil, la personne peut annuler ou confirmer la fin de liaison. L’annulation n’envoie aucune commande. **Une seule confirmation suffit**, y compris après acceptation du code alors que les surnoms ne sont pas encore terminés. Elle révoque les accès des deux membres à l’ancien couple, sans déconnecter leurs comptes ni révoquer leurs sessions. Les anciens codes sont invalidés ; chacun reçoit un nouveau code et peut commencer un nouveau cycle. La nouvelle liaison utilise un nouvel identifiant et ne récupère ni notes, ni surnoms, ni discussions, ni outbox de l’ancienne.

La purge comprend les notes privées, partagées et programmées, les discussions, textes, vocaux, fragments, demandes et références d’activité de l’ancien espace. Les tâches obsolètes ne peuvent plus révéler ou ressusciter ses contenus. Les apps connectées sont invalidées ; un appareil hors ligne applique la révocation et purge ses copies lorsqu’il se resynchronise. Le serveur ne promet pas d’effacer instantanément des octets déjà détenus hors ligne ou des copies faites par une personne.

La séparation est confirmée en ligne ; elle ne devient pas une opération à exécuter silencieusement plus tard. Après perte d’ACK, la reprise relit l’état authentifié. Tant que le résultat reste incertain, le journal conserve l’UUID et l’ancien `coupleId` ; le bouton de reprise relance seulement un GET. Une réponse `LINKED` libère le fence sans supprimer les envois et permet une nouvelle confirmation explicite. Le fence local persistant sert à empêcher la reprise du vieux scope, pas à programmer un POST automatique. La purge SQLCipher et celle des fichiers vocaux doivent être confirmées avant d’annoncer leur achèvement local ; le seul `await` d’un ancien helper absorbant ses erreurs ne suffit pas.

## Contrat et garanties

`GET` et `POST /v1/couples/:coupleId/separation` renvoient l’état versionné `LINKED` ou `ENDED` avec `serverNow` et un bootstrap du compte relu au moment de la réponse. Le POST exige `Idempotency-Key` et `{ "consentVersion": 1, "confirmSeparation": true }`. Seuls les membres actuels ou historiques autorisés lisent cet état ; aucun code du partenaire n’est exposé. `Bootstrap.separation` distingue le compte séparé du compte jamais lié uniquement à `INVITATION`, sans couple courant ; la propriété disparaît lors d’une nouvelle liaison. Aucune nouvelle gate n’est ajoutée.

Le registre S3 protégé conserve un acte unilatéral strict `COUPLE_ENDED`, distinct du manifeste à deux accords J05. Le CAS conditionnel est le point d’engagement indépendant. Un résultat incertain maintient la barrière et réconcilie l’accord déjà tenté ; un échec avant tentative n’ajoute pas une séparation différée. Les reçus techniques permanents survivent au cache général d’idempotence d’une heure et à son nettoyage après sept jours supplémentaires.

Les epochs d’invitation et la version minimale de bootstrap sont monotones. Un replay invalide les codes antérieurs, réutilise les invitations déjà enregistrées et ne termine que le couple visé. Un ancien END ne doit ni révoquer un code plus récent ni modifier un couple ultérieur présent. Une commande retardée de surnom porte désormais un `coupleId` obligatoire, vérifié avant le cache d’idempotence, pour ne pas suivre automatiquement le compte vers un autre couple.

## État des validations

| Contrôle | État actuel |
| --- | --- |
| Contrats et backend J06 | Implémentés ; revue ciblée sans blocage signalé, revue finale du candidat à compléter |
| Lint, typecheck, génération Prisma API | Réussis localement sous Node 22 |
| Tests unitaires API | **190 réussis**, 21 suites ; ce nombre ne désigne pas la suite globale du monorepo |
| Intégrations PostgreSQL/Redis ordinaires | **Seize cas rédigés, non exécutés** ; exécution uniquement sur AWS |
| Intégrations S3 réelles | **Cinq cas rédigés, non exécutés** ; préfixe isolé et autorisations de test requis |
| Migrations, déploiement, restauration réelle | En attente sur le candidat exact ; la réhydratation SQL prévue dans un test ne constitue pas un `pg_dump/restore` réel |
| Mobile et reprise de purge locale | **440 tests réussis dans 48 suites**, lint/typecheck réussis ; inclut les régressions J05. Revues indépendantes : cœur 44 tests ciblés réussis après deux défauts corrigés ; UI 43 tests dans six suites réussis, dont neuf avec le navigateur SDK58 réel. Essais natifs encore requis |
| Android ARM64/universel et iOS Simulator | Builds complets J06 et vérification des artefacts en attente |
| Parcours natifs et fidélité Figma | En attente sur les builds J06 ; le succès natif J05 ne les remplace pas |
| Revue finale, PR, fusion et postmerge | En attente après les validations précédentes |

Les cas rédigés couvrent notamment ACTIVE et PENDING_NICKNAMES, confirmation unilatérale et concurrence des deux membres, sessions conservées, codes créés une fois, rejet des anciens codes, purge du contenu privé/partagé/programmé et des fragments, ACK perdu, rollback SQL après CAS, reçu durable et retry ancien avec un nouveau couple présent. Ils incluent le rejet d’un ancien surnom malgré un cache présent, expiré puis supprimé. Sept courses ordinaires opposent END au dépôt de note, au texte, à la programmation, au worker de révélation, au surnom, à la génération et à l’acceptation d’un ancien code ; elles admettent les deux ordres sérialisés, imposent une borne de règlement et contrôlent la purge finale, les codes stables et les sessions conservées. Deux courses S3 supplémentaires couvrent chunk et finalisation avec un vrai objet privé isolé, un Ogg/Opus synthétique produit par l’encodeur, puis contrôle HEAD404 après nettoyage ; elles ne constituent pas une capture ou une lecture native. Les unités vérifient aussi les floors max, la préservation d’un cycle ultérieur, les hints sans contenu et l’inventaire fail-closed. Ces cas rédigés ou simulant seulement la frontière S3 ne sont pas présentés comme des observations natives ou des intégrations déjà réussies.

Les contrôles locaux disponibles totalisent 963 tests : 281 Node, 52 Python, 190 API et 440 mobiles. Ce cumul n’est ni une intégration AWS ni un résultat de compilation native. Les nouveaux contrôles mobiles couvrent notamment le journal technique avant POST, l’ACK inconnu et le redémarrage sans replay automatique, les échecs SQL/voix/journal, la purge hors ligne d’un END déjà connu, le changement direct de couple, les retours tardifs, la copie du code courant et le reset de navigation sans régression de la discussion conservée sous Profil.

## Compatibilité et limites de restauration

Le préfixe `v3/deletions/staging/couples/` reste dans le registre protégé existant. Le lecteur discussion J06 utilise un inventaire plat qui ne tolère que ce sous-préfixe connu ; le lecteur couple refuse toute autre imbrication. Un ancien lecteur J05 refuse les nouveaux objets et bloque sa readiness. Un rollback doit donc garder des images compatibles et la migration correspondante ; aucun acte ne doit être supprimé ou silencieusement ignoré pour contourner ce refus. Les anciens clients sans `nickname.coupleId` sont également refusés. Ces incompatibilités doivent être consignées dans le `BREAKING CHANGE` du commit de livraison.

La restauration reste isolée, avec tous les writers réellement arrêtés. Le CLI opérateur lit les deux familles de registres avant projection ; les flags déclarant l’arrêt ne prouvent pas l’absence des processus et l’outil ne réalise pas lui-même `pg_restore`. Le démarrage API fence les OPEN puis réapplique les actes avant de servir ; le worker réconcilie sans faire tourner les fences d’un API vivant. La suppression S3 des objets orphelins se reprend séparément de la révocation immédiate. Voir [la procédure opérationnelle](../operations/v3-staging-server.md#parcours-06--compatibilité-et-restauration-préparées).

La garantie END concerne irréversiblement l’ancien couple, ses données et les codes antérieurs ; les couples/codes ultérieurs présents sont préservés. Une restauration peut perdre un ACCEPT ultérieur absent du snapshot et du registre END : aucun journal indépendant général des acceptations n’est revendiqué. Les six caractères d’un code peuvent changer si la sauvegarde précède leur création ; les retries normaux conservent le code stocké. Cette limite RPO ne permet pas de révoquer indistinctement les générations suivantes.

Les historiques du parcours 05, ses échecs conservés et ses preuves de livraison ne sont pas réécrits. Aucun nouveau résultat d’audibilité, de latence acoustique exacte, de lecture externe de base Android chiffrée ou de protection d’iPhone physique n’est déduit de cette implémentation. Les contrôles habituels de la révision GitHub exacte, des exécuteurs, des signatures, de la revue, de la fusion et des lanceurs postmerge restent obligatoires.
