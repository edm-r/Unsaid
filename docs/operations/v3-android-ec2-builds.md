# Compilation Android sur l’EC2 existante

L’option `--android-executor aws` fait exécuter **EAS Build local** sur l’EC2 de staging. Le Mac valide le checkout GitHub, transmet ses objets Git, récupère l’APK et l’inspecte. Ce n’est pas un build hébergé Expo : aucun identifiant de build cloud ni statut EAS distant `FINISHED` n’est inventé. Le résultat rejoint le même `builds-local.json` que l’application iOS compilée sur le Mac.

```sh
node scripts/build-integration.mjs --platform android --android-executor aws
# Pour un candidat publié, ajouter --candidate --ref codex/v3-02-notes-privees --commit SHA_COMPLET
```

L’option est explicite, en mode `local` seulement. Il n’existe pas de repli automatique vers EC2, EAS cloud ou une autre machine en cas d’échec. Les contrôles du commit précèdent la préparation de l’image et la compilation. Le checkout de travail courant n’est jamais envoyé.

## Source, signature et preuve commune

- Un `git bundle` du HEAD détaché validé est créé sur le Mac. Le SHA complet, la taille et le SHA256 du bundle sont contrôlés avant et après le transfert SSH dans SSM. Le conteneur vérifie son propre HEAD après extraction. Aucun accès GitHub, jeton GitHub, configuration de remote ou clé SSH n’est installé sur EC2.
- L’APK est téléchargé dans `.git/unsaid-builds/<SHA>/local/android/<tentative>/app.apk`. Le digest du transfert doit correspondre au digest distant. Le lanceur effectue ensuite ses inspections natives existantes : identité, version, absence de mode debug, politique HTTPS et signature.
- Le certificat attendu est celui de l’APK072 vérifié avec les outils Android officiels : `56241e908758432ee13d954a7a34bd69980b0047079a96e8c80b4fa66d1ac628`. Un changement de signature est refusé ; sa rotation éventuelle nécessite une modification intentionnelle de cette référence.
- La preuve commune conserve l’ID réel immuable de l’image, les versions mesurées, le digest du bundle, la révision API observée, les limites, le résultat de l’isolation réseau et la confirmation du nettoyage. Une sortie zéro ne suffit pas : l’APK doit passer les inspections. Une interruption reste un échec, même si un fichier a été produit.

## Authentification privée

L’adaptateur utilise `EXPO_TOKEN` s’il existe. Sinon il lit uniquement `auth.sessionSecret` dans `~/.expo/state.json`, fichier régulier appartenant à l’utilisateur et interdit au groupe/aux autres. Ce format est celui du `SessionManager` d’EAS CLI27.2.0 inspecté dans la dépendance installée. Il ne copie ni l’état complet du compte, ni un mot de passe, ni les autres identités.

Le secret passe sur stdin du canal SSH/SSM, puis sur stdin du conteneur. La session est placée dans le HOME en tmpfs privé ; un token est transmis uniquement à l’environnement du processus EAS enfant. Aucun secret ne figure dans les arguments SSH/Docker, `DockerConfig.Env`, un Dockerfile, une image, un fichier du dépôt ou un rapport. Les sorties brutes sont supprimées et le pilote Docker de journalisation est `none`. Seuls des noms fixes de phases et des métadonnées contrôlées sortent du superviseur. `--freeze-credentials` impose l’utilisation des credentials Android déjà gérés par Expo.

La copie de session ne réduit pas les droits de la session originale et ne constitue pas un nouveau jeton à durée limitée. C’est sa **présence sur EC2** qui est temporaire. Le conteneur et le tmpfs sont détruits ; la session du Mac demeure valide. Pour une automatisation indépendante future, un token Expo limité à ce compte peut remplacer la session sans changer le protocole. [Authentification EAS locale](https://docs.expo.dev/build-reference/local-builds/), [accès programmatique Expo](https://docs.expo.dev/accounts/programmatic-access/).

## Ressources et isolation

Avant Docker, le pilote contrôle l’identité IMDSv2 exacte `i-0d3fd959ec7d5adea` / `eu-north-1`, la santé HTTPS live/ready, les outils et les autorisations `sudo -n`. Un verrou exclusif couvre préparation et compilation. Les données et volumes du backend ne sont ni montés ni modifiés.

Le Dockerfile ne contient aucun `RUN` : il réutilise la base Node22 déjà présente et ne fait que copier l’entrée et l’installateur. Une base absente provoque un refus ; aucun téléchargement implicite de base n’est autorisé. L’installation JDK/SDK/NDK/EAS est exécutée dans un conteneur plafonné, puis son système de fichiers terminé devient l’image de toolchain. Le commit d’image et les métadonnées Docker restent des opérations du daemon ; ils ont une échéance mais ne sont pas présentés comme une compilation sous quota CPU. Aucun script d’installation ne tourne dans une étape BuildKit non plafonnée.

Les conteneurs d’installation et de compilation sont limités à **1 CPU, 4GiB RAM, aucun swap supplémentaire, 512 processus**. Le build utilise l’utilisateur1000, une racine en lecture seule, aucune capacité Linux et aucune élévation. Le réseau dédié jetable reçoit, avant ouverture de l’entrée, un filtre OUTPUT dans son propre namespace : destinations IPv4 privées/link-local/CGNAT bloquées, IPv6 bloqué sauf loopback. Seule exception privée : DNS TCP/UDP53 vers le resolver Amazon `169.254.169.253`, qui permet au DNS embarqué Docker de résoudre les téléchargements publics. Une tentative réelle de connexion IMDS sur `169.254.169.254` doit échouer. Le builder n’a pas `NET_ADMIN` et ne reçoit aucun socket Docker. [Resolver DNS Amazon](https://docs.aws.amazon.com/vpc/latest/userguide/AmazonDNS-concepts.html).

Gradle utilise un worker, une JVM limitée à2GiB et Kotlin dans le même processus. Le Ninja du SDK est enveloppé pour imposer un job même lorsqu’AGP l’appelle directement. Les caches npm/pnpm/Gradle et les fichiers de signature temporaires d’EAS restent dans le répertoire privé de tentative sur l’EBS chiffré, puis sont supprimés. Le HOME tmpfs64MiB garde seulement le petit état temporaire ; Corepack utilise son cache de version préparé dans l’image. Les ABI normales du projet restent conservées.

Le préflight exige30GiB libres et5GiB de mémoire disponible sur EC2. Pendant l’exécution, une réserve de12GiB disque et1,25GiB de mémoire disponible est contrôlée avec la santé API toutes les15secondes. Le pilote arrête uniquement son conteneur si un seuil est franchi, si l’API change de révision ou devient indisponible. Préparation limitée à45minutes, build à3heures. Le Mac exige3GiB libres pour ses contrôles, le bundle et l’APK, avec arrêt à1,5GiB lorsque seule la plateforme Android AWS est sélectionnée ; les budgets iOS existants restent inchangés.

Un SSH interrompu ne permet pas d’affirmer que le nettoyage est confirmé. Le superviseur traite les signaux et possède sa propre échéance ; lors de la prochaine préparation, sous verrou exclusif, il détruit les seuls conteneurs/réseaux portant son label et les répertoires UUID qu’il possède. Aucun `docker system prune`, redémarrage API ou suppression de volume de staging n’est effectué. Un APK non récupéré reste privé et ne contient pas les credentials de signature ; les clés et espaces de travail sont supprimés avant toute réponse de succès.

## Chaîne vérifiée et limites

Expo58/RN0.88.1 utilisent ici Node22, pnpm10.34.9, EAS CLI27.2.0, JDK17, build-tools37.0.0, plateforme Android37.0, NDK27.1.12297006 et CMake3.30.5. L’archive initiale Android possède un SHA256 officiel ; sdkmanager installe les versions spécifiées. Les versions réellement exécutées sont relues avant de conserver l’image. Les mises à jour du script ou de l’outillage changent l’identité de toolchain.

Les images EAS officielles de SDK58 utilisent JDK17 et NDK27.1 ; un worker Android Expo medium dispose de4CPU/16GiB. Notre enveloppe1CPU/4GiB est donc une contrainte de l’EC2 existante, pas une configuration garantie par Expo : une durée élevée ou un OOM restent possibles. Aucun redimensionnement EC2, disque supplémentaire, S3 public ou abonnement n’est créé. [Infrastructure EAS](https://docs.expo.dev/build-reference/infrastructure/), [outils Android officiels](https://developer.android.com/studio), [limites Docker](https://docs.docker.com/engine/containers/resource_constraints/), [paramètres Gradle](https://docs.gradle.org/current/userguide/build_environment.html).

À la rédaction : contrôles unitaires/protocole locaux passés ; **provisionnement et build EC2 non encore exécutés**. Ces contrôles ne prouvent ni la disponibilité effective de toute la toolchain sur cette machine, ni la réussite de compilation, ni les parcours natifs. Le premier essai doit établir ces résultats avant que l’exécuteur soit déclaré opérationnel.
