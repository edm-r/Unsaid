# Fondation API et worker V3

NestJS 12 / Prisma 7 / PostgreSQL / Redis et BullMQ. Ce socle ne comporte aucun parcours métier, envoi d’e-mail, accès S3 ou notification simulés.

## Contrôles locaux sans service

Depuis la racine du monorepo, avec Node 22 et Corepack :

```sh
corepack pnpm --filter @unsaid/api lint
corepack pnpm --filter @unsaid/api typecheck
corepack pnpm --filter @unsaid/api test
corepack pnpm --filter @unsaid/api build
```

La génération du client Prisma et les tests unitaires n’utilisent aucun conteneur ni connexion aux bases. Le schéma n’a volontairement pas de modèle artificiel : les modèles métier et leurs migrations arriveront avec les parcours correspondants. Prisma exécute déjà les requêtes de disponibilité sur PostgreSQL.

## Configuration serveur

| Variable | Valeur / comportement |
| --- | --- |
| `APP_REVISION` | SHA Git complet requis en production ; renvoyé avec l’état de santé |
| `PORT` / `WORKER_PORT` | `3000` / `3001`, ports internes uniquement |
| `POSTGRES_PASSWORD_FILE` | `/run/secrets/postgres_password` en Compose |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME` | `postgres`, `5432`, `unsaid`, `unsaid_staging` par défaut |
| `DATABASE_URL` ou `DATABASE_URL_FILE` | Alternative à la construction avec les paramètres PostgreSQL |
| `REDIS_URL` ou `REDIS_URL_FILE` | `redis://redis:6379/0` par défaut |
| `QUEUE_PREFIX` | `unsaid-v3` par défaut ; namespace des files BullMQ |

Ne pas fournir simultanément une valeur et son fichier secret. Aucun secret ou contenu de requête n’est journalisé. Les réponses d’erreur restent génériques ; les journaux opérationnels ne reçoivent que des identifiants d’événement prédéfinis. Les détails métier pourront être ajoutés avec des filtres explicites lors des parcours.

Le conteneur `runtime` utilise l’utilisateur `node`. Commandes : `node apps/api/dist/main.js` et `node apps/api/dist/worker.js`. Le worker consomme uniquement la file interne `foundation-health` et ses tâches `probe` ; il n’expose aucune commande de dépôt publique. Cette sonde confirme la chaîne Redis → BullMQ → PostgreSQL, sans représenter un traitement métier.

- API : `GET /health/live` vérifie le processus ; `GET /health/ready` vérifie PostgreSQL et Redis et renvoie 503 si l’un manque.
- Worker : `GET /health/ready` sur son port interne vérifie ses dépendances et sa boucle de consommation.
- Les réponses publiques ne révèlent ni noms de bases, ni connexions, ni secrets. `service`, `status` et `revision` permettent de vérifier la révision déployée.
- `SIGTERM`/`SIGINT` ferment les connexions ; le worker termine sa tâche en cours avant de fermer BullMQ. Prévoir au moins 30 secondes de grâce dans Compose.

## Intégration exclusivement sur EC2

Construire la cible Docker `test` sur le serveur. L’exécuter dans un projet Compose éphémère, distinct du staging, avec PostgreSQL et Redis sans ports publics et les variables :

```text
NODE_ENV=test
ALLOW_SERVER_INTEGRATION_TESTS=1
DATABASE_URL=postgresql://unsaid:<mot-de-passe-de-test>@postgres:5432/unsaid_test_foundation
REDIS_URL=redis://redis:6379
QUEUE_PREFIX=unsaid-test-foundation
APP_REVISION=<SHA-Git-complet>
```

La suite `test:integration` refuse les noms de base et préfixes non réservés aux tests. Elle vérifie les vraies connexions, une transaction SQL paramétrée dans une table temporaire, la confidentialité des erreurs, les états dégradés des dépendances et le traitement d’une tâche déposée avant le démarrage du worker. Elle ne s’exécute pas dans `pnpm test` et ne doit jamais pointer sur les services du staging ou de production. Le lanceur distant doit supprimer seulement son propre projet et ses propres volumes de test à la fin.

Ces tests n’attestent pas encore les autorisations S3, les sauvegardes, la restauration, SMTP, les push, les WebSockets ou les futurs modèles métier ; ils seront contrôlés dans les étapes concernées.
