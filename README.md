<p align="center">
  <img src="apps/mobile/assets/brand/app-icon.png" width="88" height="88" alt="Icône Unsaid" />
</p>

<h1 align="center">Unsaid</h1>

<p align="center"><strong>Un peu plus près de toi.</strong></p>

<p align="center">Une application mobile pour poser ses mots, choisir le moment de les partager et ouvrir le dialogue à deux.</p>

<p align="center"><strong>Android & iOS · Version 3 · Expo / React Native · NestJS / AWS</strong></p>

---

## Présentation

Unsaid offre aux couples un espace personnel et partagé pour exprimer ce qui n’est pas toujours facile à dire sur le moment. Chacun peut écrire une note, la garder privée, puis décider de la révéler immédiatement ou à une date choisie. Une fois partagée, la note devient le point de départ d’une discussion par texte et messages vocaux.

Le produit repose sur trois principes : **respecter le rythme de chacun**, **laisser à l’auteur la maîtrise du partage** et **permettre de terminer un échange ensemble**. Une demande de partage ne dévoile jamais une note ; la clôture d’une discussion requiert deux consentements distincts.

Ce dépôt contient l’application mobile, son API, les traitements serveur, les contrats partagés et les outils de livraison. Ce README décrit les parcours V3 **01 à 06 présents sur `main`**. La référence détaillée reste la [spécification produit et technique, version 2.3](unsaid-stack-technique-complete.md).

## Sommaire

- [Aperçu de l’application](#aperçu-de-lapplication)
- [Fonctionnalités](#fonctionnalités)
- [Confidentialité et données](#confidentialité-et-données)
- [Architecture technique](#architecture-technique)
- [Organisation du dépôt](#organisation-du-dépôt)
- [Installation et développement](#installation-et-développement)
- [Vérifications et tests](#vérifications-et-tests)
- [Builds et déploiement](#builds-et-déploiement)
- [Contribution](#contribution)
- [Documentation](#documentation)
- [Licence et crédits](#licence-et-crédits)

## Aperçu de l’application

Les visuels suivants sont des **exports des maquettes Figma V3**, avec des données d’exemple. Ils sont conservés dans le dépôt pour rester disponibles sans dépendre des liens temporaires d’export. Cliquer sur une image permet de l’ouvrir en taille originale.

<table>
  <tr>
    <th scope="col">Bienvenue</th>
    <th scope="col">Créer votre lien</th>
    <th scope="col">Votre espace</th>
  </tr>
  <tr>
    <td align="center"><a href="docs/assets/readme/bienvenue.png"><img src="docs/assets/readme/bienvenue.png" width="220" alt="Bienvenue dans Unsaid, avec les actions de création de compte et de connexion" /></a></td>
    <td align="center"><a href="docs/assets/readme/liaison.png"><img src="docs/assets/readme/liaison.png" width="220" alt="Invitation du partenaire par un code à six caractères" /></a></td>
    <td align="center"><a href="docs/assets/readme/espace.png"><img src="docs/assets/readme/espace.png" width="220" alt="Liste des notes privées, des demandes de partage et des discussions" /></a></td>
  </tr>
  <tr>
    <th scope="col">Écrire une note</th>
    <th scope="col">Choisir de partager</th>
    <th scope="col">Programmer le moment</th>
  </tr>
  <tr>
    <td align="center"><a href="docs/assets/readme/note-privee.png"><img src="docs/assets/readme/note-privee.png" width="220" alt="Éditeur plein écran pour rédiger une note privée et la déposer explicitement" /></a></td>
    <td align="center"><a href="docs/assets/readme/partage.png"><img src="docs/assets/readme/partage.png" width="220" alt="Panneau proposant un partage immédiat ou programmé de la note" /></a></td>
    <td align="center"><a href="docs/assets/readme/programmation.png"><img src="docs/assets/readme/programmation.png" width="220" alt="Sélecteur de l’heure et des minutes du partage programmé" /></a></td>
  </tr>
  <tr>
    <th scope="col">Échanger par texte et vocal</th>
    <th scope="col">Clore ensemble</th>
    <th scope="col">Terminer un lien</th>
  </tr>
  <tr>
    <td align="center"><a href="docs/assets/readme/discussion.png"><img src="docs/assets/readme/discussion.png" width="220" alt="Discussion ouverte à partir d’une note partagée, avec message texte et lecteur vocal" /></a></td>
    <td align="center"><a href="docs/assets/readme/cloture.png"><img src="docs/assets/readme/cloture.png" width="220" alt="Demande du second consentement pour clore et supprimer une discussion" /></a></td>
    <td align="center"><a href="docs/assets/readme/separation.png"><img src="docs/assets/readme/separation.png" width="220" alt="Confirmation de séparation depuis le profil et présentation du nouveau cycle" /></a></td>
  </tr>
</table>

La cloche d’activité visible dans certaines maquettes anticipe le parcours 07 ; l’activité persistante, la protection biométrique et les notifications push ne font pas partie du périmètre actuellement décrit sur `main`. Les exemples de surnoms des maquettes ne remplacent pas les règles de saisie de l’application.

[Ouvrir les maquettes V3 dans Figma](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=242-1312) · [Sources des neuf exports](docs/assets/readme/README.md)

## Fonctionnalités

### Connexion et espace à deux

- **Accès sans mot de passe** : création de compte et connexion avec un code à six chiffres envoyé par e-mail, avec renvoi encadré du code.
- **Liaison des partenaires** : génération ou saisie d’un code d’invitation à six caractères, puis attente de la finalisation de l’espace par chacun.
- **Surnoms croisés** : chaque personne choisit le surnom qu’elle donne à son partenaire. Seule la personne qui l’attribue peut le modifier. Le surnom est composé d’un seul mot de 1 à 30 caractères perçus, avec lettres et diacritiques.
- **Profil** : consultation de son identité et de son e-mail, gestion du surnom donné au partenaire, invitation en attente, déconnexion et accès à la séparation.
- **Session persistante** : reprise de la session au redémarrage, renouvellement sécurisé et prise en compte des révocations d’accès.

### Notes privées

L’éditeur plein écran permet d’écrire sans quitter le contexte de la note. Le dépôt est une action explicite : **un texte non déposé reste uniquement en mémoire**.

Une fois la note acceptée par le serveur, son auteur peut la retrouver dans la liste et la modifier en ligne tant qu’elle n’est ni programmée ni partagée. Le partenaire voit qu’une note existe, mais n’a accès ni à son texte ni à un extrait. Il peut demander son partage ; cette demande laisse la décision à l’auteur.

### Partage immédiat ou programmé

L’auteur choisit entre deux modes de révélation :

| Mode | Comportement |
| --- | --- |
| Partager maintenant | La note devient accessible aux deux partenaires et ouvre sa discussion. |
| Programmer le partage | L’auteur choisit une date et une heure futures dans son heure locale ; le serveur effectue la révélation à l’échéance. |

**Une programmation confirmée est définitive** : le texte et la date sont figés, sans modification ni annulation. Le partage et ses changements d’état sont synchronisés entre les deux applications ; le serveur reste la référence après une reconnexion.

### Discussions texte et vocales

Chaque note partagée possède son propre fil de discussion, avec la note d’origine comme contexte.

- Envoi de **messages texte persistants**, historique paginé et récupération des messages manqués.
- **Enregistrement vocal par maintien** du microphone ; relâcher envoie le vocal, sans étape de préécoute.
- Demande de la permission microphone et gestion des états d’enregistrement, d’envoi et de lecture.
- Messages vocaux limités à **15 minutes**, avec lecteur, progression et déplacement dans l’enregistrement.
- Synchronisation entre partenaires et réconciliation des envois après une interruption réseau.

### Envoi hors connexion

Les **dépôts de notes et les messages texte ou vocaux explicitement envoyés** peuvent entrer dans une file locale chiffrée lorsqu’une connexion utilisable manque. La file conserve les opérations après un redémarrage et reprend automatiquement lorsque **Internet et l’API** redeviennent accessibles.

Chaque envoi garde le même identifiant lors des reprises afin d’éviter les doublons. Une petite icône d’horloge indique l’attente de confirmation du serveur ; elle ne signifie pas que le partenaire a lu le message. L’ordre des messages en attente est préservé dans chaque discussion.

Ce fonctionnement concerne un compte déjà connecté et un espace confirmé. Il ne rend pas tout l’historique disponible hors connexion : une première connexion, une liaison ou l’ouverture d’un fil jamais chargé nécessite le serveur. Les modifications de notes déjà déposées, les demandes de partage, les partages, les clôtures et les séparations restent des actions en ligne. Les brouillons non envoyés ne sont pas sauvegardés.

Après un arrêt forcé ou une suspension par le système, la reprise intervient au prochain réveil autorisé de l’application ; aucun envoi immédiat en arrière-plan n’est garanti.

### Clôture d’une discussion à deux

1. Une personne propose de clore le fil.
2. L’autre peut examiner la demande et choisir **Plus tard** : la demande reste en attente et la discussion demeure accessible.
3. Le consentement distinct de la seconde personne entraîne la suppression de la discussion, de ses messages et de **sa note d’origine**, pour les deux partenaires.

La suppression s’effectue silencieusement : le fil est retiré de l’espace, sans message de célébration ni contenu de remplacement. Elle est définitive dans le produit.

### Séparation et nouveau cycle

Chaque personne peut mettre fin à la liaison depuis son profil, avec confirmation explicite. **Un seul consentement suffit pour une séparation**, contrairement à la clôture d’une discussion.

L’accès à l’ancien espace est retiré aux deux partenaires, ses contenus sont purgés et les anciens codes deviennent invalides. Chacun reçoit une nouvelle invitation pour un futur lien. Les comptes restent disponibles ; une nouvelle liaison crée un espace distinct et ne rétablit aucun ancien contenu.

Un appareil hors connexion prend connaissance de la révocation et purge ses copies contrôlées lorsqu’il retrouve le serveur ; la disparition immédiate d’un contenu déjà présent sur un appareil déconnecté n’est pas garantie.

## Confidentialité et données

| Mesure | Application dans Unsaid |
| --- | --- |
| Accès limité au couple | L’API vérifie la session, l’identité et les droits sur l’espace concerné à chaque opération. |
| Notes non révélées | Leur contenu reste inaccessible au partenaire avant le partage. |
| Transport sécurisé | Les échanges avec l’API utilisent HTTPS ; la vérification TLS mobile est conservée. |
| File locale protégée | Les envois en attente sont stockés avec SQLCipher ; les clés sont conservées dans le stockage sécurisé de l’appareil et les fichiers vocaux locaux sont protégés séparément. |
| Stockage vocal privé | Les médias sont stockés dans un bucket S3 privé ; leur lecture passe par l’API après contrôle des droits. |
| Isolation et purge | La file appartient à un compte et à une liaison précis. Déconnexion confirmée, révocation, clôture ou séparation entraînent les purges applicables. |
| Sauvegardes de l’appareil | Les données locales sensibles concernées sont exclues des mécanismes de sauvegarde système. |
| Secrets et journaux | Les secrets restent hors Git ; les journaux opérationnels excluent les codes de connexion, jetons et contenus privés. |

La déconnexion avertit lorsqu’il reste des envois en attente, puis les supprime si elle est confirmée. Une ancienne file ne peut pas être transférée vers un autre compte ou un nouveau couple.

Ces protections **ne constituent pas un chiffrement de bout en bout**. Les suppressions du produit sont accompagnées d’un registre serveur destiné à éviter la réapparition des données lors d’une restauration ; elles ne promettent pas un effacement instantané de toute sauvegarde ou de copies détenues hors de l’application. Voir [l’outbox chiffrée](docs/operations/v3-offline-outbox.md) et [la suppression et la restauration](docs/operations/v3-deletion-restoration.md).

## Architecture technique

| Couche | Technologies et rôle |
| --- | --- |
| Application mobile | Expo SDK 58, React Native 0.88, React 19, TypeScript et Expo Router pour Android et iOS. |
| Données et formulaires | TanStack Query, React Hook Form et Zod. |
| Persistance locale | SQLite / SQLCipher, SecureStore et modules natifs locaux pour la protection des fichiers et la voix. |
| Contrats partagés | Schémas Zod et types TypeScript communs au mobile et au serveur. |
| API | NestJS 12, routes REST versionnées `/v1` et Socket.IO pour la synchronisation. |
| Persistance serveur | PostgreSQL et Prisma 7, avec migrations versionnées. |
| Traitements différés | Worker NestJS, Redis et BullMQ pour les tâches asynchrones. |
| Médias et e-mails | S3 privé pour les vocaux ; Nodemailer / Gmail pour les codes de connexion. |
| Hébergement | AWS EC2, Docker Compose et Caddy pour le proxy HTTPS. |
| Livraison | pnpm workspaces, EAS CLI, lanceurs de builds et de déploiement sur révision GitHub exacte. |

L’API et le worker sont des processus distincts. PostgreSQL conserve les données métier ; Redis et BullMQ orchestrent les traitements. La synchronisation temps réel complète les lectures REST et la récupération après reconnexion.

Les services applicatifs sont hébergés sur AWS. Le transport FCM prévu pour les notifications Android ne remplace pas le backend et ne signifie pas que le parcours push est livré.

## Organisation du dépôt

```text
Unsaid/
├── apps/
│   ├── mobile/
│   │   ├── src/app/          # Routes et écrans Expo Router
│   │   ├── src/features/     # Fonctionnalités métier
│   │   ├── src/components/   # Composants d’interface
│   │   ├── assets/           # Identité, illustrations, polices et icônes
│   │   ├── modules/          # Modules natifs locaux
│   │   ├── plugins/          # Configuration native Expo
│   │   └── eas.json          # Profils de compilation
│   └── api/
│       ├── src/              # API, worker et outils opérateur
│       ├── prisma/           # Schéma et migrations
│       └── test/             # Tests unitaires et intégrations serveur
├── packages/contracts/      # Types et validations partagés
├── infrastructure/          # Compose, images et scripts serveur
├── scripts/                 # Builds, déploiement et contrôles
├── .maestro/                # Parcours de test mobile
├── docs/                    # API, exploitation, validations et visuels
└── unsaid-stack-technique-complete.md
```

## Installation et développement

### Prérequis

- **Node.js 22.x**, version 22.12 ou ultérieure dans la branche 22 ; le dépôt fournit un fichier `.nvmrc`.
- **Corepack** et **pnpm 10.34.9**, version épinglée dans `package.json`.
- Git ; Python 3 pour la partie Python des contrôles du dépôt.
- Un appareil Android ou un simulateur iOS avec un **binaire natif compatible**, ou l’environnement nécessaire pour le compiler. iOS nécessite macOS et Xcode.

L’application utilise SQLCipher et des modules natifs propres au projet : **Expo Go ne suffit pas pour l’ensemble des fonctionnalités**. Le navigateur ne remplace pas les validations Android et iOS.

### Préparer le monorepo

```sh
git clone https://github.com/edm-r/Unsaid.git
cd Unsaid

# Si Node est géré avec nvm
nvm use

corepack enable pnpm
corepack pnpm install --frozen-lockfile
corepack pnpm build:contracts
corepack pnpm start
```

Metro démarre depuis `apps/mobile`. Les commandes suivantes sont disponibles à la racine :

| Commande | Utilisation |
| --- | --- |
| `corepack pnpm start` | Démarrer le serveur de développement Expo. |
| `corepack pnpm start:clear` | Redémarrer Expo en vidant le cache Metro. |
| `corepack pnpm android` | Démarrer Expo et ouvrir la cible Android. |
| `corepack pnpm ios` | Démarrer Expo et ouvrir la cible iOS. |
| `corepack pnpm web` | Ouvrir la cible web pour les inspections compatibles. |
| `corepack pnpm build:contracts` | Compiler les contrats nécessaires notamment au serveur. |

Les raccourcis `android` et `ios` **ne compilent pas les binaires natifs**. Les builds complets et leurs prérequis sont décrits dans [le guide de livraison mobile](docs/operations/v3-mobile-builds.md).

### Configurer l’API mobile

La configuration existante cible le staging HTTPS du projet. Pour utiliser un autre environnement autorisé, définir `EXPO_PUBLIC_API_URL` avant de lancer Expo :

```sh
EXPO_PUBLIC_API_URL=https://api.example.com corepack pnpm start
```

Remplacer l’adresse d’exemple par celle de l’API concernée. Les variables `EXPO_PUBLIC_*` sont publiques dans le binaire mobile : elles ne doivent contenir aucun secret. Le dépôt ne fournit pas de `.env.example` à copier.

Pour changer d’environnement, le binaire natif doit également être reconstruit avec la même origine HTTPS : le module vocal vérifie l’adresse compilée dans l’application. Les profils et le lanceur officiels conservent leur configuration de staging.

Les secrets API et worker sont configurés sur le serveur, via les secrets Compose et les variables `*_FILE`. Les conteneurs backend, migrations et tests d’intégration s’exécutent **sur AWS**, sans PostgreSQL ou Redis local de substitution. Voir [la configuration serveur](docs/operations/v3-staging-server.md).

### Ajouter une dépendance mobile

Utiliser l’installateur Expo depuis le workspace mobile pour résoudre la version compatible avec le SDK :

```sh
cd apps/mobile
npx expo install <paquet>
```

La configuration native se fait dans `app.json`, les config plugins et les modules locaux. Les dossiers générés `apps/mobile/android/` et `apps/mobile/ios/` ne sont pas modifiés manuellement. Toute nouvelle dépendance native exige de nouveaux builds Android et iOS.

## Vérifications et tests

Depuis la racine, avec Node 22 :

```sh
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test

# Exécuter les trois étapes successivement
corepack pnpm check
```

| Niveau | Couverture |
| --- | --- |
| Contrôles locaux | Lint, typage, tests des scripts Node et Python, tests unitaires des workspaces. |
| Intégrations AWS | API, migrations, PostgreSQL, Redis et scénarios S3 dans des environnements de test isolés sur EC2. |
| Tests natifs | Parcours Android et iOS, permissions, voix, stockage chiffré, hors connexion, redémarrage et révocation. |
| Revue visuelle | Comparaison des écrans, états et interactions avec les maquettes Figma V3. |

`corepack pnpm test` ne lance pas les intégrations backend. Un résultat unitaire réussi ne remplace ni une intégration AWS ni un essai natif. Les parcours Maestro sont rangés dans [`.maestro/`](.maestro) ; les preuves et limites par parcours sont documentées dans [`docs/validation/`](docs/validation).

Les validations natives documentées distinguent **Android**, **iOS Simulator** et les contrôles restant à effectuer sur **iPhone physique**. Une application de simulateur n’atteste pas une installation ou un comportement sur iPhone.

## Builds et déploiement

### Livraison mobile

Le lanceur officiel récupère la révision GitHub dans un checkout isolé, installe le lockfile, exécute les contrôles et compile ou réutilise des artefacts de la même révision après vérification de leur configuration et de leur SHA-256.

```sh
# Vérifier une révision distante sans lancer de compilation native
corepack pnpm build:integration --check-only --ref main

# Livraison après intégration validée sur v3/base
corepack pnpm build:integration
```

Le mode local est privilégié. Android peut compiler sur EC2 et iOS sur le Mac avec Xcode, en parallèle lorsque les exécuteurs sont distincts. L’utilisation du cloud Expo reste un choix explicite soumis aux règles de quota du projet.

| Profil | Artefact et usage |
| --- | --- |
| `preview` | APK Android universel de livraison et application iOS Simulator. |
| `preview-arm64` | APK Android ARM64 pour les essais sur appareil ; distinct de la livraison universelle. |
| `preview-device` | Build pour iPhone physique, soumis à une signature Apple et aux prérequis correspondants. |

Les identifiants natifs restent `com.merh.unsaid` et le projet Expo cible est `@edmr/unsaid`. La signature Android historique et la progression des `versionCode` doivent être conservées pour les mises à jour en place. Voir [les builds mobiles](docs/operations/v3-mobile-builds.md) et [l’exécuteur Android sur EC2](docs/operations/v3-android-ec2-builds.md).

### Déployer le backend

```sh
node scripts/deploy-staging.mjs --ref v3/base
```

Le script récupère la révision GitHub exacte, la construit et la teste sur EC2 dans un projet Compose isolé, puis met à jour le staging en préservant ses volumes de données. L’accès administratif utilise SSH via AWS Session Manager, avec clés et secrets hors du dépôt.

**`main` contient la V3 publiée, mais les outils de déploiement restent organisés autour de `v3/base`.** Le script de déploiement accepte `v3/base` et les branches `codex/v3-*` ; il n’accepte pas `--ref main`. Le lanceur mobile cible également `v3/base` par défaut. Toujours vérifier la branche et le SHA visés avant une livraison.

Procédures : [serveur de staging](docs/operations/v3-staging-server.md), [accès Session Manager](docs/operations/v3-ssm-access.md) et [configuration Gmail](docs/operations/v3-gmail.md).

## Contribution

1. Lire [AGENTS.md](AGENTS.md), la [référence V3](unsaid-stack-technique-complete.md) et les états Figma du parcours concerné.
2. Pour les évolutions produit V3, partir de `v3/base` à jour et utiliser une branche dédiée, par exemple `codex/v3-<parcours>` ; `Dev` conserve l’historique V2.
3. Couvrir le parcours de bout en bout : API réelle, persistance, écrans, navigation, chargement, erreurs, annulation et reprise.
4. Exécuter les contrôles applicables, conserver les preuves sur la révision exacte et signaler les validations manquantes.
5. Utiliser des [Conventional Commits](https://www.conventionalcommits.org/fr/v1.0.0/), par exemple `feat(notes): ajouter le partage programmé` ou `docs(readme): présenter les fonctionnalités V3`.

Les fusions d’intégration et les vérifications post-merge suivent le mécanisme défini dans `AGENTS.md`. Une capture Figma, une simulation ou un export JavaScript ne remplace pas une preuve de fonctionnement réel.

## Documentation

| Sujet | Référence |
| --- | --- |
| Produit, décisions et architecture | [Stack complète V3](unsaid-stack-technique-complete.md) |
| Règles de travail et livraison | [AGENTS.md](AGENTS.md) |
| Maquettes et interactions | [Figma V3](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=242-1312) |
| Contrats mobile / serveur | [Types et schémas partagés](packages/contracts/src/index.ts) |
| Contrats API | [Connexion et liaison](docs/api/journey-01.md), [notes privées](docs/api/journey-02.md), [partage](docs/api/journey-03.md), [discussions](docs/api/journey-04.md) |
| API et worker | [Configuration et exploitation](apps/api/README.md) |
| Envoi hors connexion | [Outbox chiffrée](docs/operations/v3-offline-outbox.md) |
| Voix native | [Module UnsaidVoice](apps/mobile/modules/unsaid-voice/README.md) |
| Suppression et sauvegardes | [Registre et restauration](docs/operations/v3-deletion-restoration.md) |
| Livraison | [Builds mobiles](docs/operations/v3-mobile-builds.md), [Android EC2](docs/operations/v3-android-ec2-builds.md) |
| Preuves par parcours | [01 — connexion](docs/validation/v3-01-connexion-liaison.md), [02 — notes](docs/validation/v3-02-notes-privees.md), [03 — partage](docs/validation/v3-03-partages.md), [04 — discussions](docs/validation/v3-04-discussions-texte-vocal.md), [05 — clôture](docs/validation/v3-05-cloture-discussions.md), [06 — séparation](docs/validation/v3-06-separation-nouveau-cycle.md) |

Les documents de parcours conservent aussi leurs points de contrôle historiques, échecs et limites. Leur révision et les reçus de livraison associés font foi pour chaque validation ; les anciens bilans provisoires ne décrivent pas nécessairement l’état de `main`.

## Licence et crédits

Voir [LICENSE](LICENSE) pour le texte de licence présent dans le dépôt, hérité du socle Expo. Les dépendances, codecs natifs et icônes conservent leurs propres licences et notices.

L’identité visuelle et les écrans de présentation proviennent du fichier Figma Unsaid. La [provenance des exports du README](docs/assets/readme/README.md) est documentée séparément ; leur présence dans le dépôt ne modifie pas les droits attachés aux visuels.
