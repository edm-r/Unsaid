# Serveur AWS de staging — Unsaid V3

Audit initial effectué le 1 novembre 2026 par SSH, complété via le connecteur AWS puis par un premier déploiement vérifié. Référence produit et technique : [stack complète](../../unsaid-stack-technique-complete.md). Les observations initiales ci-dessous précèdent le déploiement ; la section suivante décrit le nouvel état. Aucun parcours produit V3 n’est encore livré.


## État de la fondation

- Première révision déployée : `78afcf8eda65b881f14466f043edf1d00ff0541f`, sur la branche `codex/v3-00-infrastructure`, PR #13 vers `v3/base`.
- Monorepo pnpm : `apps/mobile` (Expo 58), `apps/api` (NestJS 12, Prisma 7, worker BullMQ). Les écrans initiaux de `main` sont conservés jusqu’au parcours 1.
- Cinq services actifs et sains : API, worker, PostgreSQL, Redis, Caddy. Seul Caddy publie des ports hôte (80/443).
- `https://13.62.247.76/health/live` et `/health/ready` répondent avec le statut et le SHA déployé. La readiness vérifie réellement PostgreSQL et Redis ; elle ne prouve aucun parcours métier.
- Certificat Let’s Encrypt public avec SAN IP, profil `shortlived`, confiance TLS vérifiée depuis le Mac et EC2 ; redirection HTTP 308. La validation ACME de test a précédé l’émission publique. Caddy conserve ses certificats dans un volume et gère le renouvellement ; un timer systemd contrôle la confiance et l’expiration toutes les heures. Un cycle réel de renouvellement n’a pas encore eu lieu. Les échecs sont consultables dans journald ; aucun canal d’alerte externe n’est encore configuré.
- Tests locaux : lint/typecheck des deux workspaces, 13 tests du lanceur et 14 tests API. Exports Metro Android/iOS/web réussis. Tests serveur : 6 scénarios avec PostgreSQL/Redis séparés et temporaires ; données staging préservées.
- Contrôles AWS désormais obtenus : IMDSv2 obligatoire/hop limit 2, Elastic IP correctement attachée, S3 privé avec les quatre blocages publics, ACL désactivées, chiffrement SSE-S3, même région, jamais versionné et sans Object Lock/réplication.
- SSH restreint à l’IP d’administration courante `/32` ; une nouvelle connexion a été vérifiée après suppression de la règle mondiale. Adapter cette règle depuis AWS si l’IP d’administration change.
- Le disque initial est `gp3`, 80 Gio, mais non chiffré. Migration chiffrée en cours avant les données du parcours 1 ; ne pas considérer cette étape terminée tant que le nouveau volume et le redémarrage ne sont pas vérifiés.

Le rôle `unsaid` dispose d’une politique limitée au bucket pour `GetObject`, `PutObject`, `DeleteObject` et `ListBucket`. `HeadBucket` réussit réellement depuis EC2. La simulation du principal présente un refus Organizations que le connecteur ne peut expliquer en inspectant les SCP ; elle ne suffit pas à conclure à un refus réel. L’écriture/lecture/suppression d’un objet temporaire sera contrôlée au parcours média, sans élargir IAM.

## Commandes de livraison

Depuis la racine locale, avec Node 22 et les accès GitHub/SSH disponibles :

```sh
corepack pnpm check
node scripts/deploy-staging.mjs --ref codex/v3-00-infrastructure
# Après chaque fusion validée :
node scripts/deploy-staging.mjs --ref v3/base
corepack pnpm build:integration
```

Le déploiement récupère le SHA de la branche sur GitHub, archive uniquement ses fichiers versionnés et les transfère dans `/opt/unsaid/releases/<SHA>`. Construction, tests isolés, conteneurs et contrôles HTTPS s’exécutent sur EC2. Aucun conteneur n’est lancé sur le Mac. Les échecs de déploiement restaurent la précédente configuration Compose, sans suppression des volumes ; cela ne constitue pas un rollback des futures migrations métier, qui devront être conçues avec chaque parcours.

Les secrets restent dans `/opt/unsaid/secrets`, le SHA courant dans `/opt/unsaid/deployed-revision`. Les variables non sensibles de déploiement sont dans `/opt/unsaid/deployment.env`. La clé SSH reste hors Git. Le lanceur accepte `UNSAID_SSH_KEY` et `UNSAID_SSH_KNOWN_HOSTS`, avec vérification stricte de la clé d’hôte.

```sh
# Sur EC2 :
sudo docker compose --env-file /opt/unsaid/deployment.env -f /opt/unsaid/infrastructure/compose/staging.yml ps
sudo systemctl status unsaid-tls-check.timer
sudo journalctl -u unsaid-tls-check.service
```

Les sauvegardes PostgreSQL chiffrées planifiées hors serveur, leur restauration, la rétention et le registre des suppressions ne sont pas encore implémentés. Ils restent des prérequis à l’exploitation de données réelles ; les tests et migrations métier doivent intégrer ces contraintes. Gmail/OAuth2 et le transport push seront configurés avec les parcours correspondants.

## Audit initial (avant corrections et déploiement)

## Instance existante

| Élément | État observé |
| --- | --- |
| Adresse | `13.62.247.76`, fournie comme Elastic IP par le propriétaire |
| Instance | `i-0d3fd959ec7d5adea`, `m7i-flex.large` |
| Région / zone | `eu-north-1` / `eu-north-1a` |
| Système | Ubuntu 26.04 LTS, x86_64 |
| Capacité | 2 vCPU, environ 8 Go de RAM |
| Disque | 80 Go, environ 73 Go disponibles lors du contrôle |
| Horloge | UTC, synchronisation NTP active |
| Accès | SSH fonctionnel avec l’utilisateur `ubuntu` et la clé fournie hors dépôt |
| Outils | Docker 29.9.2, Docker Compose 5.6.1, AWS CLI 2.39.3 |
| Identité AWS | Instance profile et rôle `unsaid`, identité de rôle assumé vérifiée par STS |
| Métadonnées EC2 | IMDSv2 accessible ; accès IMDSv1 refusé avec HTTP 401 |

Cette capacité est un point de départ raisonnable pour un staging à faible charge, pas une garantie de capacité en production. Mesurer CPU, mémoire, disque, connexions PostgreSQL et files BullMQ avant redimensionnement. Ubuntu 26.04 et x86_64 sont supportés par [Docker Engine](https://docs.docker.com/engine/install/ubuntu/) : aucun remplacement de l’OS n’est nécessaire pour ce motif.

## Services déjà présents

- `unsaid-v3-staging-postgres-1` : `postgres:17-bookworm`, actif et sain.
- `unsaid-v3-staging-redis-1` : `redis:7.4-bookworm`, actif et sain.
- Compose déclaré par les conteneurs : `/opt/unsaid/infrastructure/compose/staging.yml`.
- Aucun port hôte publié pour ces deux conteneurs. Les seules écoutes réseau relevées sont SSH et les résolveurs DNS locaux.
- UFW est inactif. Cela ne permet pas de déduire les règles du security group AWS.
- API NestJS, worker et proxy Caddy ne sont pas encore présents dans ce déploiement observé.

Ces services existaient avant cet audit. Ne pas supprimer leurs volumes ni réinitialiser leur contenu. Leurs états `healthy` ne prouvent pas la restauration des sauvegardes, les migrations, les permissions métier ou la persistance après incident.

Les fichiers Compose actuels utilisent des tags d’images mobiles. La fondation devra figer des versions/digests vérifiés. Redis utilise AOF et `noeviction`, mais n’a pas encore de limite mémoire explicite ; prévoir une limite Redis et une marge de mémoire pour sa persistance, puis des limites de ressources adaptées aux conteneurs après mesure.

## Configuration à conserver ou vérifier dans AWS

| Réglage | Configuration cible | Vérification actuelle |
| --- | --- | --- |
| EC2 | Garder cette instance pour le staging initial | Type, RAM et CPU vérifiés |
| EBS | SSD `gp3`, chiffrement au repos activé, 80 Go initiaux | Taille vérifiée ; type et chiffrement non accessibles avec le rôle actuel |
| Elastic IP | Conserver `13.62.247.76` attachée à cette instance | Connexion à cette IP vérifiée ; allocation AWS non inspectée |
| SSH | TCP 22 limité à l’adresse publique d’administration `/32` ou au réseau d’administration connu | Règles du security group non inspectées ; préserver l’accès courant avant modification |
| Web | TCP 80 et 443 entrants pour HTTPS et validation ACME ; seul Caddy publie ces ports | Aucun proxy n’écoute encore ; règles AWS non inspectées |
| Services internes | Ne pas publier 3000, 5432 ou 6379 sur Internet | Aucun port PostgreSQL/Redis publié lors du contrôle |
| Métadonnées | IMDSv2 obligatoire ; hop limit 2 pour l’accès au rôle depuis les conteneurs API/worker | IMDSv2 obligatoire vérifié ; hop limit non inspecté |
| Médias | Bucket privé `unsaid-v3-staging-media`, de préférence dans `eu-north-1`, blocage des quatre accès publics, ACL désactivées, chiffrement au repos | Réglages non accessibles avec le rôle actuel |
| Suppression des vocaux | Pas de versioning ni Object Lock/rétention bloquante pour ces contenus éphémères ; sinon purge explicite de toutes les versions et copies | Versioning, Object Lock et lifecycle non vérifiés |
| Sauvegardes | Destination privée et chiffrée hors serveur, distincte des vocaux ; rétention initiale proposée de 7 jours et registre de suppressions indépendant | Aucune stratégie de sauvegarde/restauration validée |

Le [hop limit recommandé par AWS pour les conteneurs](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-IMDS-new-instances.html) évite qu’une réponse IMDSv2 expire avant d’atteindre le conteneur. Seuls les composants qui ont besoin d’AWS doivent avoir accès à cette identité ; ne pas placer de clés AWS statiques dans Compose.

Pour S3, conserver [Block Public Access et le contrôle d’accès par politiques](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-management.html). Une lecture audio passe par l’API autorisée, conformément à la stack ; aucun objet public ou URL signée durable n’est exposé au mobile. Les sauvegardes ne recopient pas automatiquement les vocaux. Avant toute restauration applicative, rejouer le registre des suppressions et purger les contenus concernés.

## HTTPS sans nom de domaine

Le propriétaire a choisi l’adresse IP pour commencer. L’URL cible est `https://13.62.247.76`.

[Let’s Encrypt délivre des certificats pour les IP publiques depuis janvier 2026](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability). Ils utilisent le profil ACME `shortlived` et sont valides 160 heures. Prévoir renouvellement automatique, volume persistant pour les données Caddy et surveillance de l’expiration.

Caddy sert les IP avec son autorité locale par défaut : il faudra donc configurer explicitement l’émetteur ACME public et son profil, selon la [directive TLS de Caddy](https://caddyserver.com/docs/caddyfile/directives/tls). Épingler une version compatible, valider sa configuration et tester d’abord l’émission ACME de test, puis le certificat public. Un certificat de l’environnement ACME de test n’est pas reconnu par les téléphones.

La validation devra contrôler le SAN de type IP, la chaîne de confiance avec vérification TLS activée, la redirection HTTP vers HTTPS, le renouvellement et les connexions REST/WebSocket depuis les appareils. Aucun certificat n’avait été demandé pendant l’audit initial ; son émission et sa validation ont depuis réussi (voir état de la fondation). Ne pas ajouter d’exception HTTP ou désactiver la validation TLS du mobile.

## Accès IAM restant à vérifier

Le rôle `unsaid` est bien utilisé par le serveur. Ses droits de lecture des configurations S3 sont refusés : localisation, blocage public, chiffrement, versioning, Object Lock, propriété des objets, lifecycle et état public de la politique. Les lectures EC2 et IAM nécessaires à un audit complet sont également refusées. Cela ne prouve ni l’absence du bucket, ni l’absence de droits de lecture/écriture sur ses objets ; ces opérations n’ont pas été testées.

Au moment de l’audit initial, le connecteur AWS demandait une réauthentification ; celle-ci a depuis été rétablie. Pour inspecter les réglages cloud, utiliser ce connecteur reconnecté ou une identité d’administration/audit distincte. Ne pas attribuer `AdministratorAccess` au rôle applicatif pour contourner cette limite.

Le runtime doit disposer des actions S3 réellement nécessaires (`GetObject`, `PutObject`, `DeleteObject`) sur le seul bucket ou préfixe de staging. Le fichier existant `infrastructure/iam/staging-media-policy.json` propose aussi des permissions d’inspection : vérifier son attachement et distinguer ces besoins d’audit des permissions permanentes du runtime. Aucune politique AWS n’a été modifiée pendant cet audit.

## Suite de la fondation V3

1. Vérifier les réglages AWS non accessibles et les autorisations S3 avec une identité appropriée.
2. Figer le monorepo pnpm et les versions compatibles, ajouter l’API NestJS, le worker, les contrats et les tests.
3. Compléter Compose avec Caddy, API et worker, des réseaux adaptés aux accès sortants SMTP/S3/Expo et des secrets hors Git. Le réseau interne actuel des bases reste privé.
4. Déployer et tester sur ce serveur uniquement, avec des données et bases de test isolées. Aucun conteneur n’est lancé sur le Mac.
5. Rétablir le mécanisme de vérification/build EAS pour `v3/base`. La base `main` actuelle ne contient ni la configuration EAS V2 ni son script de builds ; les règles sont conservées dans [AGENTS.md](../../AGENTS.md), mais sa restauration est désormais implémentée sous `scripts/build-integration.mjs`, et les résultats EAS doivent être vérifiés avant de déclarer un build livré.
6. Valider la fondation avant sa fusion, puis suivre les parcours frontend/backend un par un, avec branches dédiées et Conventional Commits.

Les paramètres Gmail/OAuth2, les credentials de transport push et les prérequis de validation native seront traités dans les parcours correspondants. Ne jamais les demander ou les copier en clair dans un document ou le chat.
