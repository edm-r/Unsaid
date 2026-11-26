# API et worker Unsaid V3

NestJS 12, Prisma 7, PostgreSQL, Redis et BullMQ. L’API comprend la connexion par code e-mail, les sessions révocables, les invitations, la liaison et les surnoms croisés, puis les notes et discussions persistantes. Le parcours 06 livré ajoute la séparation unilatérale et un nouveau cycle ; API et worker sont déployés à `4bc177d97e9255a67a188210f24f3a4e5cece33c`. Les états publics et schémas Zod sont partagés avec le mobile dans [packages/contracts](../../packages/contracts/src/index.ts).

Le [contrat du parcours](../../docs/api/journey-01.md) décrit les routes `/v1`, les erreurs, les gates, l’idempotence et les limites SMTP. Les parcours notes/discussions, S3, push et WebSocket ne sont pas simulés dans cette API.

## Contrôles locaux sans service

Depuis la racine du monorepo, après installation des dépendances avec Node 22 et Corepack :

```sh
corepack pnpm --filter @unsaid/contracts build
corepack pnpm --filter @unsaid/api lint
corepack pnpm --filter @unsaid/api typecheck
corepack pnpm --filter @unsaid/api test
corepack pnpm --filter @unsaid/api build
```

Compiler les contrats avant les contrôles API : Node utilise leur sortie `dist`. La génération Prisma et les tests unitaires n’ouvrent aucune connexion aux bases et ne lancent aucun conteneur. Le build copie également les ressources du mail Figma dans `dist/mail/assets`.

Les modèles métier et leurs contraintes sont définis dans `prisma/schema.prisma` et `prisma/migrations`. Les migrations et tests d’intégration s’exécutent exclusivement sur le serveur AWS.

## Configuration de l’application déployée

| Variable | Configuration de staging |
| --- | --- |
| `APP_REVISION` | SHA Git complet requis en production, renvoyé par les sondes de santé |
| `PORT` / `WORKER_PORT` | `3000` / `3001`, internes uniquement |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME` | `postgres`, `5432`, **`unsaid_app`**, `unsaid_staging` |
| `POSTGRES_PASSWORD_FILE` | **`/run/secrets/app_database_password`** pour l’API et le worker |
| `DATABASE_URL` ou `DATABASE_URL_FILE` | Alternative explicite aux paramètres PostgreSQL ; aucune URL contenant des identifiants dans les logs |
| `REDIS_URL` ou `REDIS_URL_FILE` | `redis://redis:6379/0` |
| `QUEUE_PREFIX` | `unsaid-v3`, namespace des files BullMQ |
| `AUTH_CODE_HMAC_KEY_FILE` | `/run/secrets/auth_code_hmac_key`, API et worker |
| `AUTH_ENVELOPE_KEY_FILE` | `/run/secrets/auth_envelope_key`, API et worker |
| `GMAIL_USER` | Compte d’envoi configuré, **worker uniquement** |
| `GMAIL_APP_PASSWORD_FILE` | `/run/secrets/gmail_app_password`, **worker uniquement** |

Ne pas fournir simultanément une valeur et son fichier secret. Les deux clés d’authentification sont indépendantes, de 32 octets encodés en base64, et doivent être préservées entre déploiements. Leur rotation exige une migration coordonnée des enveloppes. Les paramètres `AUTH_*` de durée, tentatives et fréquence sont définis et bornés dans `src/auth/auth-config.ts`.

L’API n’instancie pas de transport Gmail et ne reçoit pas son mot de passe. Elle crée le challenge et l’outbox dans une transaction. Le worker utilise Nodemailer/Gmail réel ; les jobs Redis contiennent uniquement un identifiant d’outbox. Le code à envoyer reste dans une enveloppe temporaire AES-GCM, effacée après acceptation SMTP, invalidation ou expiration. La vérification OTP exige l’acceptation SMTP enregistrée. L’acceptation par Gmail ne garantit pas la réception immédiate du message.

Les erreurs publiques ne contiennent que des codes métier autorisés. Les journaux opérationnels n’acceptent que des identifiants d’événement prédéfinis : aucun code, jeton, e-mail, corps de requête ou diagnostic SMTP/SQL brut.

## Exécution et santé

Le conteneur `runtime` utilise l’utilisateur système `node` et le rôle PostgreSQL limité `unsaid_app` : commandes `node apps/api/dist/main.js` et `node apps/api/dist/worker.js`.

Le worker traite la file `auth-mail`, réconcilie les outbox et nettoie les enveloppes expirées par lots bornés. La file interne `foundation-health` et ses tâches `probe` conservent le contrôle technique Redis → BullMQ → PostgreSQL ; aucune commande publique ne permet d’y déposer une tâche.

- API : `GET /health/live` vérifie le processus ; `GET /health/ready` vérifie PostgreSQL et Redis, avec HTTP 503 si une dépendance manque.
- Worker : `GET /health/ready` sur son port interne vérifie les dépendances et les boucles de consommation. Cette sonde ne prouve pas la réception des e-mails.
- Les réponses des sondes exposent seulement `service`, `status` et `revision`.
- `SIGTERM`/`SIGINT` drainent les requêtes et tâches avant de fermer les connexions. Compose prévoit au moins 30 secondes de grâce.

Caddy est le seul proxy et aucun port API/worker/PostgreSQL/Redis n’est publié. Nest fait confiance à un seul saut ; toute modification de cette topologie doit préserver les contrôles d’origine et la limitation par IP.

## Migrations et outils opérateur

Le déploiement distant sauvegarde la base avant migration, puis utilise le service Compose `migrate`, profil `operations`, avec l’image de test contenant Prisma CLI. Ce service emploie séparément **`DB_USER=unsaid`** et **`POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password`**. Le compte d’administration et son secret ne sont pas montés dans les conteneurs applicatifs.

Après `prisma migrate deploy`, l’outil `configure-runtime-role` applique les droits du rôle `unsaid_app` avec `APP_DATABASE_PASSWORD_FILE=/run/secrets/app_database_password`. Il vérifie les droits via une nouvelle connexion, refuse les droits DDL sur la base applicative et retire l’accès à `_prisma_migrations`. Les migrations restent une opération administrative ; aucun rollback destructif automatique n’est exécuté.

Les CLI de `src/operations`, dont la capture temporaire des codes des seuls comptes de test autorisés, sont exclues de l’image `runtime`. Elles sont exécutées explicitement par SSH via les profils opérateur ; aucun endpoint public ne fournit de code. Le premier essai Gmail avec saisie manuelle reste distinct des tests automatisés et d’une éventuelle capture backend.

## Intégration exclusivement sur EC2

Construire la cible Docker `test` sur EC2 et utiliser le projet Compose éphémère prévu par `infrastructure/scripts/test-server.sh`. Il possède son PostgreSQL et son Redis, ne publie aucun port et ne monte pas les volumes de staging. Les migrations sont appliquées à cette base avant Jest.

```text
NODE_ENV=test
ALLOW_SERVER_INTEGRATION_TESTS=1
DATABASE_URL=postgresql://unsaid:<mot-de-passe-éphémère>@postgres:5432/unsaid_test_foundation
REDIS_URL=redis://redis:6379
QUEUE_PREFIX=unsaid-test-foundation
APP_REVISION=<SHA-Git-complet>
AUTH_CODE_HMAC_KEY_FILE=/run/secrets/auth_code_hmac_key
AUTH_ENVELOPE_KEY_FILE=/run/secrets/auth_envelope_key
```

Le lanceur crée les secrets de test temporaires. Les suites refusent les noms de base et préfixes non réservés aux tests. Elles couvrent les dépendances réelles, OTP/rotation/révocation, retries après réponse perdue, invitations concurrentes, surnoms croisés, contraintes SQL, gates et confidentialité des jobs. Le transport de mail enregistré en mémoire est injecté uniquement dans ces suites isolées ; aucun credential Gmail n’y est nécessaire.

Les tests d’intégration ne font pas partie de `pnpm test`. Leur exécution sur EC2, le véritable essai Gmail jusqu’à réception et les parcours natifs Android/iOS doivent être consignés séparément avant validation de la livraison. Leur réussite ne se déduit pas des commandes locales ci-dessus ; les résultats sont consignés par parcours avec leurs reçus exacts. Les suites d’authentification ne valident pas à elles seules S3 ni les autres parcours métier ; leurs suites et preuves dédiées restent distinctes.

## Parcours 06 — séparation et nouveau cycle, livré

`GET /v1/couples/:coupleId/separation` lit l’état `LINKED` ou `ENDED` pour un membre autorisé. `POST` exige `Idempotency-Key` et le corps strict `{ "consentVersion": 1, "confirmSeparation": true }`. Un accord suffit pour une liaison acceptée, `ACTIVE` ou `PENDING_NICKNAMES`. Les comptes et leurs sessions restent valides ; les deux accès à l’ancien couple sont retirés, ses contenus privés/partagés/programmés sont purgés, et chacun reçoit une nouvelle invitation. Toute nouvelle liaison a un UUID distinct.

La réponse inclut un bootstrap relu maintenant, jamais un ancien code conservé dans une réponse d’idempotence. `Bootstrap.separation` est optionnel et réservé au compte séparé, sans couple courant, à la gate `INVITATION`. Le hint `couples:lifecycle` ne transporte que l’ancien `coupleId` et `state: ENDED` ; REST reste l’autorité. Un retry sur un ancien couple ne termine pas le couple ultérieur.

L’acte strict `COUPLE_ENDED` est engagé par CAS S3 dans `v3/deletions/staging/couples/<UUID>.json`, sous la protection existante du registre. Il contient les identités techniques et les passages d’epoch, sans code ni contenu. Il est distinct du manifeste de clôture d’une discussion et ne fabrique pas deux consentements. Le reçu de séparation survit au cache d’idempotence d’une heure et à son nettoyage différé. Les epochs d’invitation ne diminuent jamais : un replay invalide les générations antérieures et préserve les codes/couples ultérieurs présents. Les codes enregistrés sont réutilisés lors des retries normaux.

Deux changements incompatibles doivent être coordonnés :

- `PUT /v1/couple/partner-nickname` exige désormais `coupleId` dans son corps. Le serveur vérifie cette cible avant le cache d’idempotence ; une commande retardée de C1 ne peut pas modifier C2. Les anciens clients sans cette propriété sont refusés.
- Après création d’un registre `couples/`, un lecteur antérieur au parcours 06 refuse cet inventaire et ne passe pas la readiness. Ne pas supprimer ou ignorer les actes pour faciliter un rollback : employer une image compatible avec les deux familles de registre. Voir [les contraintes de restauration](../../docs/operations/v3-staging-server.md#parcours-06--compatibilité-et-restauration-préparées).

La révision livrée `4bc177d97e9255a67a188210f24f3a4e5cece33c` a passé lint, typecheck et **969 contrôles locaux**, dont **196 tests unitaires API**, ainsi que **113 intégrations isolées sur AWS : 98 ordinaires et 15 avec S3 réel**, incluant les seize cas ordinaires et les cinq cas S3 J06. API et worker ont été activés à cette révision. Les suites S3 conservent leur préfixe de test isolé et `ALLOW_SERVER_MEDIA_TESTS=1`. Les passages refusés antérieurs et leurs corrections restent documentés séparément.

La PR #20 a été fusionnée normalement en conservant ce SHA, vérifié sur GitHub et après fetch de `origin/v3/base`. Les trois compilations complètes, leurs installations en place et les revues visuelles finales sont acceptées ; les deux lanceurs postmerge ont chacun repassé lint/typecheck et les 969 contrôles, puis réinspecté les artefacts du même commit sans recompiler ni soumettre au cloud. Les preuves natives profondes et les deux restaurations isolées gardent leur provenance de composants inchangés `06b0de9` sous équivalence indépendante ; elles ne sont pas une nouvelle exécution native du correctif backend P1. Les limites C4/C5, acoustiques et RPO restent explicites dans [le bilan livré du parcours 06](../../docs/validation/v3-06-separation-nouveau-cycle.md).
