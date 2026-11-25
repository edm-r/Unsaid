# Serveur AWS de staging — Unsaid V3

Fondation vérifiée le 1 novembre 2026 par SSH, connecteur AWS et tests réels. Référence : [stack V3](../../unsaid-stack-technique-complete.md). Le parcours de connexion et liaison est implémenté sur sa branche dédiée ; sa validation serveur/native et sa fusion restent à enregistrer avant de le déclarer livré.

## Configuration effective

| Élément | État vérifié |
| --- | --- |
| API | `https://13.62.247.76/health/live` et `/health/ready` |
| EC2 | `i-0d3fd959ec7d5adea`, `m7i-flex.large`, 2 vCPU, environ 8 Go RAM |
| Région / zone | `eu-north-1` / `eu-north-1a` |
| OS / outils | Ubuntu 26.04 LTS x86_64, UTC/NTP, Docker 29.9.2, Compose 5.6.1 |
| Disque actif | gp3 80 Gio, 3000 IOPS / 125 MiB/s, **chiffré**, `vol-064f7541b07c1df4a` |
| Elastic IP | `13.62.247.76`, allocation `eipalloc-0873173b499ce00c0` |
| Réseau | TCP80/443 publics ; administration SSH par Session Manager, aucun TCP22 entrant |
| Services privés | Aucun port hôte pour API, worker, PostgreSQL ou Redis |
| IMDS | v2 obligatoire, hop limit 2, rôle applicatif `unsaid` |
| Médias | `unsaid-v3-staging-media`, même région, quatre blocages publics actifs, ACL désactivées |
| Chiffrement S3 | SSE-S3 AES256 ; versioning jamais activé, sans Object Lock ni réplication |

Cette capacité convient au staging initial ; mesurer charge, RAM, disque et files avant redimensionnement. Elle ne constitue pas un dimensionnement de production. [Ubuntu 26.04 est pris en charge par Docker](https://docs.docker.com/engine/install/ubuntu/).

Le security group est `sg-0c7dd7faf0c15e71c`. Après validation SSH par AWS Session Manager, l’ancienne règle22 `/32` a été retirée. Les changements de réseau du Mac n’imposent plus de modifier le security group : [accès SSM et authentification locale](v3-ssm-access.md). Les ports 3000, 3001, 5432 et 6379 restent privés.

## Services et secrets

Compose gère cinq services : Caddy, API NestJS, worker BullMQ, PostgreSQL et Redis. Les images de base sont figées par digest. Redis utilise AOF, `noeviction` et un plafond de 384 Mio dans un conteneur de 768 Mio ; le système applique `vm.overcommit_memory=1` selon les [recommandations Redis](https://redis.io/docs/latest/operate/oss_and_stack/management/admin/). Les conteneurs ont des plafonds mémoire et des logs limités.

API et worker tournent sans privilèges root, avec système de fichiers en lecture seule. La configuration du parcours 01 leur attribue le rôle SQL `unsaid_app`, limité au DML métier, avec `/opt/unsaid/secrets/app_database_password`. Le rôle administrateur `unsaid` et son secret `postgres_password` restent réservés à PostgreSQL, aux migrations et aux sauvegardes. Les clés `auth_code_hmac_key` et `auth_envelope_key` sont générées une seule fois sur EC2, sans affichage. Le mot de passe Gmail est monté uniquement dans le worker : [procédure dédiée](v3-gmail.md). Les fichiers sont root:2000, mode0440 ; aucun secret ne figure dans l’image, le dépôt ou les sorties du lanceur. Les volumes PostgreSQL/Redis préexistants sont conservés.

Deux commandes temporaires du profil Compose `operations` complètent les cinq services : migrations/configuration du rôle SQL et capture opérateur des OTP de test autorisés. Elles ne démarrent pas avec les services ordinaires. Le code opérateur est exclu de l’image runtime publique ; la capture reste sur le réseau backend, sans port et avec le pilote de logs désactivé. Aucun endpoint HTTP de capture n’est exposé.

Les sondes renvoient uniquement service/statut/SHA. La readiness interroge réellement PostgreSQL et Redis ; la sonde du worker contrôle aussi son fonctionnement. Elles ne prouvent ni un parcours métier, ni l’envoi d’un e-mail ou d’une notification.

PostgreSQL conserve ses erreurs opérationnelles en mode `terse` sans détail de ligne, texte SQL ni paramètres. Cela évite qu’une violation de contrainte recopie des données privées dans les journaux ; les tests de concurrence vérifient les codes d’erreur structurés côté application.

## HTTPS sur l’IP

Let’s Encrypt émet un certificat public avec SAN IP pour `13.62.247.76`, profil ACME `shortlived` (160 heures). [Disponibilité des certificats IP](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability). Caddy utilise explicitement cet émetteur, un `default_sni` adapté aux clients IP et des volumes persistants ; l’émission ACME de test a précédé l’émission publique. La redirection HTTP308 et la confiance TLS ont été vérifiées depuis le Mac et EC2.

Caddy gère le renouvellement automatiquement. Le timer systemd `unsaid-tls-check.timer` vérifie chaque heure la chaîne de confiance, le SAN IP et une durée restante supérieure à 24 h. Les échecs sont dans journald ; aucun canal d’alerte externe n’est encore configuré. Un cycle réel de renouvellement n’a pas encore eu lieu.

Sur iOS, l’IP exacte est déclarée dans `NSExceptionDomains` avec les valeurs ATS strictes : aucun HTTP, aucune désactivation de la vérification TLS. L’introspection Expo et le diagnostic Apple `nscurl` ont confirmé cette configuration. [Référence Apple](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsexceptiondomains).

## Vérification S3 et IAM

Le rôle `unsaid` dispose de `ListBucket`, `GetObject`, `PutObject` et `DeleteObject` limités au bucket de staging. Le test réel depuis EC2 a réussi : création d’un objet synthétique chiffré, lecture identique, refus HTTP403 en accès anonyme, suppression et confirmation HTTP404. Aucun objet de test n’a été conservé et aucune permission IAM n’a été élargie.

La simulation IAM indiquait un refus Organizations alors que les opérations réelles réussissent ; ne pas utiliser cette simulation seule pour modifier les droits. Les lectures de configuration cloud sont faites via une identité d’audit distincte du rôle runtime. `infrastructure/iam/staging-media-policy.json` est une proposition antérieure conservée, pas une preuve de la politique effectivement attachée.

## Migration du disque

Le disque initial non chiffré `vol-03b35f64b415707f3` a été copié après arrêt propre des services, via le snapshot `snap-0cb49c7ebabb394d9`. Le volume chiffré a été préparé dans la même zone, puis substitué par la tâche AWS `replacevol-09bacd6eb7e00ebfe`, réussie. Le redémarrage, le numéro de volume visible dans Linux, les contrôles EC2/EBS, SSH, les cinq services, l’API et le certificat persistant ont été vérifiés. [Procédure AWS](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/replace-root.html).

L’ancien volume est détaché et conservé pour retour arrière ; le snapshot temporaire l’est aussi. Ces deux copies sont antérieures au chiffrement et ne contiennent encore aucune donnée métier V3. Elles devront être retirées après validation de la migration ; elles restent des ressources AWS facturées tant qu’elles existent. Le nouveau disque a `DeleteOnTermination=false` : supprimer l’instance ne supprime pas automatiquement ce volume. Pour un retour arrière via ReplaceRootVolumeTask, recréer un volume chiffré depuis le snapshot ; AWS refuse de remplacer une racine chiffrée par un volume non chiffré.

## Livraison reproductible

Depuis la racine locale, avec Node22 et les accès GitHub/SSH :

```sh
corepack pnpm check
node scripts/deploy-staging.mjs --ref codex/v3-01-connexion-liaison
# Après fusion validée :
node scripts/deploy-staging.mjs --ref v3/base
corepack pnpm build:integration
```

Le déploiement récupère le SHA exact sur GitHub et transfère une archive des fichiers versionnés dans `/opt/unsaid/releases/<SHA>`. Les archives sont uniques, l’extraction est atomique sous verrou et les déploiements sont sérialisés. Construction Docker, tests dans un projet Compose temporaire avec ses propres PostgreSQL/Redis, mise à jour des services et contrôles HTTPS s’exécutent uniquement sur EC2. L’installation pnpm est figée pour les images de test et de production.

Avant les migrations, le lanceur produit un dump PostgreSQL dans `/opt/unsaid/backups`, protégé sur le disque chiffré. Ce dump local n’est pas une sauvegarde hors serveur. Les migrations du parcours01 ajoutent leurs tables et contraintes ; elles précèdent la configuration du rôle restreint puis le remplacement des services. Le rôle runtime est vérifié par une connexion distincte (accès métier, interdiction de DDL et de la table de migrations).

Un échec restaure la précédente configuration Compose, recharge explicitement Caddy et contrôle la révision précédente, sans supprimer les volumes. Le mécanisme ne lance aucune migration inverse : une migration future incompatible nécessite sa propre procédure de restauration. Le SHA courant est dans `/opt/unsaid/deployed-revision`, les variables de déploiement non sensibles dans `/opt/unsaid/deployment.env`. La clé SSH reste hors Git ; le lanceur accepte `UNSAID_SSH_KEY` et `UNSAID_SSH_KNOWN_HOSTS` avec vérification stricte de l’hôte.

```sh
# Sur EC2 :
sudo docker compose --env-file /opt/unsaid/deployment.env -f /opt/unsaid/infrastructure/compose/staging.yml ps
sudo systemctl status unsaid-tls-check.timer
sudo journalctl -u unsaid-tls-check.service
```

Les builds mobiles sont exécutés sur Expo EAS, conformément au mécanisme conservé : [documentation des builds](v3-mobile-builds.md). Aucun conteneur backend ne tourne sur le Mac.

## Validation et étapes suivantes

Les preuves ci-dessous concernent le socle fusionné en PR #13. Les résultats du parcours01 seront ajoutés après ses essais sur EC2, Android réel et iOS Simulator.

- Lint/typecheck des deux workspaces, 13 tests du lanceur et 14 tests unitaires API réussis ; contrôle également effectué sur un checkout isolé du SHA GitHub `607b7e93190b1e2bfa09b3cdfd16f986637caa8a`.
- Six tests d’intégration réussis sur EC2 : readiness réelle, transaction PostgreSQL, indisponibilité DB/Redis, erreur sans fuite et tâche BullMQ persistée avant démarrage du worker. Nettoyage intégral des conteneurs de test. Le second passage ne présente plus l’avertissement d’arrêt Jest.
- Exports Metro Android/iOS/web réussis. Les builds EAS et essais de démarrage natifs de la configuration finale sont suivis dans la PR #13 avant fusion.
- Aucun parcours V3, e-mail transactionnel, push ou transport audio n’est encore revendiqué comme livré.

Les sauvegardes PostgreSQL chiffrées planifiées hors serveur, leur restauration, la rétention et le registre indépendant des suppressions restent à implémenter avant l’exploitation de données réelles. La copie de migration et le dump local ne remplacent pas cette stratégie. Gmail utilise le mot de passe d’application choisi par le propriétaire ; les credentials push seront configurés avec leur parcours. Le parcours de connexion réelle, liaison et surnoms croisés est en cours sur `codex/v3-01-connexion-liaison`.

## Parcours 06 — compatibilité et restauration préparées

Ajout documentaire du 25 novembre 2026 : les sections historiques ci-dessus décrivent leurs vérifications datées. Le [parcours 05 livré](../validation/v3-05-cloture-discussions.md) conserve ses preuves. Le parcours 06 est en cours sur `codex/v3-06-separation-nouveau-cycle` ; **les procédures et migrations suivantes sont implémentées mais leur exécution distante J06 n’est pas encore validée**. Elles ne décrivent pas un déploiement déjà réalisé.

La séparation utilise un acte indépendant `COUPLE_ENDED`, à un seul accord, sous `v3/deletions/staging/couples/<UUID>.json`. Le préfixe reste couvert par la protection existante de `v3/deletions/staging/*` : aucune nouvelle politique ou service payant n’est requis pour ce sous-préfixe. Le manifeste est sans contenu ni code d’invitation. Le registre discussion J05 reste strict et distinct ; ses deux consentements ne sont pas réinterprétés comme une séparation. Les lecteurs J06 séparent les inventaires avec `Delimiter: '/'` : le lecteur discussion n’admet que le sous-préfixe connu `couples/`, le lecteur couple refuse toute imbrication supplémentaire, et un préfixe inattendu fait échouer la lecture.

**Compatibilité de retour arrière.** L’ancien lecteur J05 ne connaît pas les objets imbriqués `couples/` ; après leur création, il refuse l’inventaire et bloque son démarrage. La restauration automatique d’une ancienne configuration Compose ne garantit donc pas sa readiness. Garder une image compatible J06 pour un retour arrière ou appliquer une correction compatible. Ne pas supprimer le registre, le filtrer silencieusement, désactiver la réconciliation ou inverser destructivement la migration pour faire démarrer une ancienne image. Le corps de la mutation des surnoms exige aussi désormais le `coupleId` cible ; les clients antérieurs qui ne le transmettent pas sont refusés. Ces deux changements doivent figurer dans le footer `BREAKING CHANGE` de la livraison.

**Restauration isolée avec writers arrêtés :**

1. Maintenir la base restaurée hors des accès applicatifs. Arrêter et vérifier réellement tous les writers API et worker avant une rotation de fence ; ne pas considérer un simple changement de variable comme une preuve d’arrêt.
2. Utiliser l’image opérateur/test compatible J06, la migration correspondante, une base `unsaid_restore_*`, le registre staging et les clés d’authentification existantes montées hors Git. Les codes récupérables nécessitent ces mêmes clés ; ne pas les régénérer pendant la restauration. Les CLI `dist/operations` restent absentes de l’image runtime publique.
3. L’outil `apps/api/dist/operations/replay-deletions.js` exige `UNSAID_OPERATOR_REPLAY_DELETIONS=1` et `UNSAID_RESTORE_WRITERS_STOPPED=1`. Ces flags sont **déclaratifs** : le CLI ne vérifie pas lui-même l’absence des conteneurs writers et ne lance pas `pg_restore`. Sans argument, son dry-run ne fence ni ne modifie SQL.
4. Avec `--apply`, il fence les OPEN des deux familles, inventorie et valide les actes avant la première mutation SQL, calcule les floors max d’epoch par compte puis projette les fins de couple et suppressions de discussion. API et worker réconcilient les actes avant leur disponibilité ; seul le démarrage API ou l’opérateur writers arrêtés peut tourner les fences, jamais un worker vivant.
5. Vérifier la révocation de l’ancien couple, la purge SQL et les invitations avant remise en service. Les triggers conservent les clés des objets/fragments dans `MediaPurge` ; leur suppression S3 est reprise jusqu’à réussite. La révocation des accès est immédiate, distincte de l’achèvement physique de ce nettoyage. Aucune clé média n’est déduite d’un préfixe couple : les clés actuelles restent organisées par upload.

La projection conserve l’epoch maximal, ne révoque que les invitations antérieures à ce floor, ne modifie les memberships/contenus que du couple terminé et préserve un cycle ultérieur déjà présent. Un retry normal conserve le code stocké ; si une sauvegarde précède sa création, les six caractères ne sont pas garantis identiques après restauration. Le registre END ne reconstruit pas un ACCEPT ultérieur absent à la fois du snapshot et du registre : cette limite RPO est explicite, sans journal général des acceptations. Il n’est pas permis de révoquer tous les codes ultérieurs pour masquer cette limite.

Le bilan J06 actuel est limité à 190 tests unitaires API, lint/typecheck et génération Prisma locaux réussis. Seize cas d’intégration ordinaires et cinq S3 réels sont seulement rédigés ; aucune migration distante, restauration réelle, compilation ou validation native J06 n’est créditée ici. Voir [la validation provisoire](../validation/v3-06-separation-nouveau-cycle.md).
