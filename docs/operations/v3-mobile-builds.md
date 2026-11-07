# Builds mobiles de la branche V3

Le mécanisme conserve le checkout exact de GitHub, les contrôles du monorepo pnpm et le profil `preview` du projet [@edmr/unsaid](https://expo.dev/accounts/edmr/projects/unsaid/builds), ID `d4d529a7-d98a-4ddd-ab02-ea3a6ce43310`. Le propriétaire a créé ce projet manuellement et l’a sélectionné le 6 novembre 2026. Il remplace la cible Expo `@merh/Unsaid` pour les nouveaux builds ; les rapports et liens historiques ci-dessous conservent leur provenance d’origine.

Le 2 novembre 2026, le propriétaire a autorisé les compilations mobiles locales en raison du quota Expo épuisé. **Le mode local reste le défaut du lanceur** ; le cloud reste une option explicite. Le backend et ses tests d’intégration restent exclusivement sur AWS.

## Où sont compilés et conservés les binaires ?

`corepack pnpm build:integration` utilise **EAS CLI `build --local`**. Avec `--android-executor aws`, le lanceur démarre Android sur l’EC2 et iOS sur le Mac en parallèle après les contrôles communs ; il attend les deux résultats. Sans cette option explicite, les deux compilations partagent le Mac et restent successives pour respecter son budget disque. Les compilations restent locales au sens EAS : aucun build cloud n’est soumis. Il ne soumet pas de tâche de compilation au cloud et ne consomme donc pas de crédit de build cloud. Une connexion à Expo autorisée sur `edmr` reste nécessaire pour l’identité du projet, les versions distantes et les identifiants de signature Android gérés par EAS. Le profil reste `preview`, les identifiants Android et iOS restent `com.merh.unsaid`. Le changement de projet ne vaut pas rotation de clé : le certificat Android attendu reste épinglé et doit être vérifié avant compilation/installations. [Fonctionnement et limites des builds EAS locaux](https://docs.expo.dev/build-reference/local-builds/).

Le résultat Android est un `.apk` signé installable sur téléphone. Le résultat iOS est une archive `.tar.gz` contenant l’application **iOS Simulator**, compilée avec Xcode sur macOS ; ce n’est pas une IPA pour iPhone physique. `preview-device` reste réservé à une adhésion Apple Developer et une signature opérationnelles. Le lanceur n’installe pas les applications sur les appareils.

Le 6 novembre 2026, le propriétaire a fourni une sauvegarde privée du keystore historique et choisi son import. Le certificat a été comparé à l’empreinte épinglée avant import, puis revérifié sur les credentials `preview` par défaut du projet `edmr`. La clé et les mots de passe restent hors Git ; aucune nouvelle clé n’a été générée. Le `versionCode` distant Android a été initialisé à `46`, valeur observée sur le Samsung, afin que le prochain build auto-incrémenté puisse mettre à jour cette installation. Ces contrôles de configuration ne remplacent pas la prochaine compilation complète et l’installation de son APK.

Les fichiers restent privés, hors de l’historique Git, dans le répertoire Git commun :

- `.git/unsaid-builds/<SHA>/builds-local.json` : compte rendu `executor: eas-local`, contrôles, tentatives et provenance des artefacts.
- `.git/unsaid-builds/<SHA>/local/<android|ios>/<tentative-UUID>/app.apk` ou `app.tar.gz` : binaires avec taille, SHA-256 et manifeste vérifiés.
- `.git/unsaid-builds/<SHA>/local/android-arm64/<tentative-UUID>/app.apk` : APK de test ARM64 optionnel, enregistré dans `testBuilds.androidArm64`, séparément de la livraison universelle `builds.android`.
- `.git/unsaid-builds/<SHA>/validation.json` : vérification sans compilation.
- `.git/unsaid-builds/<SHA>/builds.json` : anciens/nouveaux résultats cloud d’intégration, séparés du local. Un candidat cloud utilise `candidate-builds-cloud.json`.

Le script affiche le chemin exact des rapports ; un worktree utilise aussi le répertoire Git commun. Les artefacts locaux n’ont pas de lien de téléchargement Expo : il faut ouvrir/copier le fichier indiqué dans le rapport. Les rapports cloud conservent leurs liens EAS.

## Préparer le Mac

Node **22**, Corepack/pnpm du lockfile, Python 3 et une session Expo autorisée (ou `EXPO_TOKEN` dans l’environnement privé) sont nécessaires. Il faut aussi les outils natifs :

- Android : JDK17, SDK/NDK/CMake correspondant à la version React Native verrouillée, `ANDROID_HOME` (et éventuellement `ANDROID_SDK_ROOT` identique), `aapt2` et `apksigner` dans `build-tools`.
- iOS : Xcode et son SDK Simulator, CocoaPods, fastlane, environnement Ruby et `DEVELOPER_DIR` corrects. Le lanceur vérifie leur disponibilité ; il ne les installe pas.

Les versions `node`, `ndk`, `fastlane`, `cocoapods` et `image` de `eas.json` ne sélectionnent pas ces outils en mode local. Le chemin préparé sur le Mac peut être chargé depuis un fichier privé, par exemple `source ~/.codex/tmp/unsaid/v3/local-toolchain/env.sh`. Ce fichier de machine ne fait pas partie du dépôt. Pour le Mac 8 Go, la préparation limite Gradle à 2 workers, sans daemon ni compilation parallèle, JVM 2 Go/Kotlin 768 Mo, CMake 2 jobs et `GYM_XCARGS='-jobs 2'`. Les deux plateformes compilent simultanément lorsque leurs exécuteurs sont distincts (Android AWS et iOS Mac). Deux builds sur le même Mac restent séquentiels ; aucun budget disque cumulé n’est implicitement accordé. [Prérequis et limitations officiels](https://docs.expo.dev/build-reference/local-builds/).

Après installation des outils, le préflight demande **20 Gio libres pour Android** et **15 Gio pour iOS**, avant les dépendances puis avant chaque nouvelle compilation. Ce sont des marges opératoires prudentes pour cette machine, pas des minima officiels Expo ni une garantie d’absence d’OOM. Dès l’installation pnpm, puis pendant les contrôles, la préparation EAS et la compilation, un contrôle toutes les 5 secondes interrompt le groupe de processus si un volume surveillé descend sous **4 Gio** ou ne peut plus être contrôlé. Le checkout, les artefacts, les répertoires temporaires/utilisateur et les caches explicitement configurés sont surveillés, même s’ils résident sur des volumes distincts. Les sources temporaires sont nettoyées ensuite ; les artefacts et preuves déjà conservés ne sont pas supprimés.

Une tentative iOS avec espace contraint peut être explicitement lancée avec **`--constrained-ios`**, iOS seul ou avec Android AWS en parallèle, uniquement en mode local, sans `--check-only`. Une nouvelle compilation iOS exige **12 Gio avant l’installation des dépendances**, puis conserve le plancher d’arrêt de 4 Gio durant toutes les étapes ; les 12 Gio ne sont pas réexigés après consommation du budget d’installation. Cette dérogation n’est pas persistée comme préférence et ne change jamais les seuils Android ou cloud. Lors d’une reprise, un artefact déjà `FINISHED` est revérifié sans réexiger le budget initial de compilation ; le plancher d’arrêt reste surveillé pendant l’installation et les contrôles. Si cette inspection échoue et que `--retry-failed` impose une nouvelle compilation, le lanceur exige une admission de 12 Gio avant son démarrage, sauf si cette invocation a déjà obtenu cette admission avant l’installation des dépendances. Le rapport consigne les admissions effectivement réussies. Le budget observé le 2 novembre comprend environ 2,14 Gio pour les deux arbres de dépendances, 2–3 Gio de Pods/cache et une estimation de 2–4 Gio de DerivedData : le pic de compilation reste à mesurer. Le rapport et chaque nouvelle tentative consignent le mode, les marges et le minimum d’espace libre observé par chemin surveillé. Un arrêt disque reste un échec, pas une validation partielle à ignorer.

La signature Android utilise uniquement les identifiants EAS existants (`credentialsSource: remote`, `--freeze-credentials`). Aucun keystore, jeton ou secret n’est écrit dans les fichiers suivis. Les sorties brutes de compilation ne sont ni affichées ni archivées : le lanceur ne retient que des phases connues, le code de sortie et les métadonnées autorisées. Le répertoire temporaire EAS peut contenir des identifiants de signature ; il est supprimé et sa disparition vérifiée après chaque tentative. Ne pas activer les journaux de débogage EAS ni conserver un workdir de signature pour partager une erreur.

## Après chaque merge

Depuis la racine, après vérification de la fusion dans `origin/v3/base` et chargement des outils locaux :

```sh
corepack pnpm build:integration --android-executor aws --constrained-ios
```

Le script vérifie `origin` (`edm-r/Unsaid`), récupère la branche distante et crée un checkout temporaire détaché. `--commit <SHA-complet>` fixe une révision qui doit appartenir à cette branche GitHub. L’installation `--frozen-lockfile`, `lint`, `typecheck` et `test` s’exécutent avant toute compilation, y compris lors d’une reprise. Un contrôle échoué, un checkout modifié ou un HEAD différent bloque le build.

Les commandes EAS sont lancées depuis `apps/mobile`. Le profil doit toujours produire APK + Simulator, avec la même identité, la signature distante et l’URL HTTPS de staging. Les variables appelantes `EXPO_PUBLIC_*` et `EAS_*` sont retirées pour empêcher un changement du commit, de l’API ou le saut de la compilation native. `EXPO_TOKEN` reste transmis sans être affiché. Le hook `eas-build-post-install` compile les contrats dans l’archive locale comme dans le cloud.

Une plateforme devient `FINISHED` **locale** seulement après un processus réussi (code 0) et un artefact vérifié : signature et empreinte SHA-256 du certificat Android, refus du HTTP en clair dans son manifeste, inspection des bibliothèques natives contenues dans le ZIP APK, ou identité/version/plist/ATS et plateforme Mach-O Simulator pour iOS. L’archive iOS est lue sans extraction, avec rejet des chemins absolus, traversées et liens externes. Le hash de l’exécutable est aussi conservé. Un nouveau `networkSecurityConfig` Android exige un audit explicite avant acceptation, car il peut remplacer la politique du manifeste. Les versions effectives Node/EAS et, pour iOS, Xcode/build, SDK Simulator, CocoaPods, fastlane et Ruby sont enregistrées sans recopier leurs sorties brutes. Ce statut local ne prétend pas être un résultat de compilation cloud.

Le statut global `finished` exige les **deux artefacts revérifiés**. Un succès d’une seule plateforme donne `partial`, jamais une livraison complète. Un seul lanceur possède le verrou du dépôt et le rapport commun, écrit atomiquement. Ses deux tâches de plateforme utilisent des répertoires de travail et de signature distincts ; les mises à jour du rapport conservent les résultats des deux exécuteurs. Une erreur Android n’annule pas iOS et réciproquement. Le verrou interdit une seconde invocation concurrente : utiliser une seule commande avec les deux plateformes. Le checkout temporaire est supprimé après la fin des tâches.

## APK de test ARM64 et livraison universelle

Pour produire en plus un APK adapté au Samsung, sélectionner explicitement :

```sh
corepack pnpm build:integration --android-executor aws --constrained-ios --include-android-test
```

Sur une branche candidate, ajouter `--candidate --ref codex/v3-00-build-performance --commit <SHA-complet>`. Le profil `preview-arm64` hérite de `preview` et fixe seulement la compilation Gradle à `arm64-v8a`. Il conserve le projet Expo, la clé historique, le nom de paquet et l’auto-incrémentation distante. Cet APK est issu d’une compilation native complète ; il n’est pas obtenu en retirant des bibliothèques d’un APK universel.

Le lanceur démarre iOS pendant la chaîne Android **ARM64 puis universel**. Cet ordre conserve un `versionCode` de livraison au moins égal à celui du test, sans réinitialiser le compteur EAS ni imposer de rétrogradation au téléphone. Si un APK universel mis en cache précède le nouvel APK de test, il est conservé dans l’historique et une nouvelle livraison universelle est compilée. Le test ARM64 ne remplace jamais le résultat `builds.android` exigé pour livrer : le statut global exige toujours l’APK universel et iOS Simulator, et exige également le résultat ARM64 lorsque l’option est demandée.

Les inspections distinguent `profile`, `variant` et les ABI réellement présentes : seulement `arm64-v8a` pour le test, et `arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64` pour la livraison. Le rapport ajoute une preuve `abiVerification` versionnée sans réécrire les métadonnées de compilation historiques. Un ancien artefact universel peut être réutilisé après vérification de son hash, de son certificat et de ses bibliothèques réelles. La configuration d’exécution Android et les faits des caches distants figurent aussi dans le résultat ; ils ne prouvent pas, à eux seuls, la validité du binaire.

Le cache EAS local n’est pas pris en charge par Expo. Les caches explicites de l’exécuteur Android sont détaillés dans [Compilation Android sur EC2](v3-android-ec2-builds.md) ; aucun cache cloud EAS n’est revendiqué. [Limites officielles](https://docs.expo.dev/build-reference/local-builds/).

## Candidat, reprise et cloud explicite

Vérifier une branche publiée sans compilation :

```sh
node scripts/build-integration.mjs --check-only --ref codex/v3-02-notes-privees
```

Compiler avant fusion une révision explicitement choisie, en remplaçant `<SHA-complet>` :

```sh
node scripts/build-integration.mjs --candidate --ref codex/v3-02-notes-privees --commit <SHA-complet>
```

Compiler/reprendre seulement iOS (la même option existe pour Android) :

```sh
node scripts/build-integration.mjs --candidate --ref codex/v3-02-notes-privees --commit <SHA-complet> --platform ios
```

Pour une tentative iOS avec le budget réduit, ajouter explicitement `--constrained-ios` à cette commande. L’absence de cette option garde le seuil normal de 15 Gio.

Sur le Mac Apple Silicon de validation, une nouvelle tentative avec peu d’espace peut aussi utiliser `export GYM_XCARGS='-jobs 1 ARCHS=arm64'` avant le lanceur. Fastlane2.240.1 lit cette variable et le Gymfile Simulator généré par EAS27.2.0 ne la remplace pas. Cela réduit à un job et à l’architecture arm64 la compilation Release complète ; aucun fichier CNG n’est modifié. `ONLY_ACTIVE_ARCH` n’est pas nécessaire avec `ARCHS` explicite. L’artefact ainsi produit cible les simulateurs **Apple Silicon**, pas les Mac Intel ni les iPhone physiques. Consigner les arguments dans la preuve opérateur et vérifier `lipo -archs` sur le binaire installé, en plus du contrôle Mach-O Simulator du lanceur. Le fingerprint source ne prouve pas l’architecture réellement compilée. [Réglages Xcode](https://developer.apple.com/documentation/xcode/build-settings-reference), [priorité des options Fastlane](https://docs.fastlane.tools/advanced/fastlane/#priorities-of-parameters-and-options).

La première compilation locale complète127, universelle et avec2jobs, a réussi en environ30minutes avec un minimum de4,21Gio libres. Le gain de la variante arm64/1job reste à mesurer ; le préflight12Gio et l’arrêt4Gio demeurent inchangés. Ne pas annoncer que cette option garantit de tenir dans le disque disponible.


Les options possibles sont `--platform all|android|ios` et `--mode local|cloud`. Une plateforme sélectionnée est construite ou réutilisée ; un artefact local de l’autre plateforme, déjà marqué réussi, est également revérifié avant de déclarer l’ensemble terminé.

Une relance réutilise uniquement un artefact dont le rapport complet existait avant l’arrêt, avec même SHA Git, même configuration, même taille/hash et même manifeste natif. Un fichier manquant, modifié, une tentative échouée/interrompue, ou un simple export JavaScript ne valent pas succès. Après diagnostic, `--retry-failed` autorise une nouvelle tentative dans un nouveau dossier ; les précédents artefacts restent conservés. Un rapport appartenant à une autre révision/configuration est refusé. Si un verrou subsiste après un arrêt brutal, vérifier le PID et l’absence de compilation encore active avant de le retirer.

Le cloud ne revient jamais automatiquement en secours. Une sélection explicite, une fois quota et autorisation disponibles :

```sh
corepack pnpm build:integration --mode cloud
```

Ce mode retrouve les builds EAS du même commit/profil et reprend leur suivi sans doublon. La configuration et chaque réponse de découverte/suivi doivent identifier le projet `@edmr/unsaid` et son ID exact ; un ancien projet ou une identité absente est refusé avant réutilisation et avant enregistrement d’un résultat. Il exige `FINISHED` et un artefact pour chaque plateforme. Un échec/annulation exige `--retry-failed` après examen. Après 180 minutes, le suivi s’arrête mais les tâches cloud continuent ; relancer reprend leur suivi. Aucun changement d’abonnement n’est effectué.

La mise en place de ce lanceur et ses tests unitaires ne constituent pas la première compilation native locale : cette preuve doit venir des résultats réels et de l’installation des binaires. Un repack de test ne remplace pas une compilation complète après merge.

## Vérifications complémentaires et limites

La PR #13 a été fusionnée dans `v3/base` au commit `12160e78c17ffc00a8323df6efc0a5e38b3789a5`. Le lanceur a validé ce checkout GitHub puis obtenu deux builds `FINISHED` après fusion : [APK Android](https://expo.dev/accounts/merh/projects/Unsaid/builds/6020f0cd-f2ac-453b-9141-9257af6224a2) et [iOS Simulator](https://expo.dev/accounts/merh/projects/Unsaid/builds/787f0c71-d567-4b34-ac92-d2463990f089). Ces binaires valident le socle ; ils ne contiennent pas encore les parcours métier V3.

Les tests d’intégration backend s’exécutent uniquement sur AWS, sur des données isolées. Les tests natifs Android/iOS, le contrôle Figma et les capacités réelles des appareils restent des conditions préalables à la fusion de chaque parcours. Un rapport de build réussi ne vaut pas validation métier ou visuelle.

Le quota GitHub Actions étant épuisé, le lancement après merge reste assuré par l’agent ou l’opérateur avec le script. Aucun workflow automatique concurrent ne doit être activé pendant cette période. Sans invocation du script, une fusion seule ne démarre aucune compilation.

Lors de la validation de la fondation (`607b7e9`), EAS indique le numéro iOS `28`, mais l’archive Simulator contient `CFBundleVersion=1`. L’identité du binaire a donc été vérifiée par son ID de build, son SHA, sa version `3.0.0`, son identifiant de bundle et sa configuration ATS effective, puis par installation et navigation natives. Cet écart reste consigné ; la future livraison sur iPhone/App Store devra vérifier ses numéros natifs avant publication.

Sources : [Expo et les monorepos](https://docs.expo.dev/guides/monorepos/), [EAS dans un monorepo](https://docs.expo.dev/build-reference/build-with-monorepos/), [APK](https://docs.expo.dev/build-reference/apk/), [iOS Simulator](https://docs.expo.dev/build-reference/simulators/).

## Compilation du paquet partagé sur EAS

Pour exécuter la compilation Android sur l’EC2 existante tout en conservant ce même rapport local, utiliser l’option explicite `--android-executor aws` (ajouter `--platform android` pour sélectionner Android seul). Le Mac ne requiert alors que les contrôles du dépôt et les petits outils d’inspection APK ; la compilation JDK/SDK/NDK s’exécute dans un conteneur distant limité. La préparation, l’authentification temporaire, les réserves et l’état de validation sont détaillés dans [Compilation Android sur EC2](v3-android-ec2-builds.md). Cette option ne modifie pas le mode iOS local ni ses budgets.

Le paquet `@unsaid/contracts` expose sa source TypeScript pour le bundle React Native et `dist/index.js` pour les consommateurs serveur. Expo Router SDK58 construit également un manifeste serveur pendant `EAGER_BUNDLE`, y compris pour Android et iOS. Le répertoire `dist` étant généré et exclu de Git, chaque build EAS, local ou cloud, doit le compiler explicitement après installation.

Le script mobile `eas-build-post-install` exécute `corepack pnpm --filter @unsaid/contracts build` avant le bundling EAS. Il ne déploie aucun service et ne démarre aucun conteneur. Les vérifications locales compilent aussi les contrats, mais leurs fichiers générés ne sont pas une preuve que l’archive cloud en dispose.

Les premières tentatives du parcours01 au commit `e321dfbb8bf5e20a4b3f275491b322ba16c6f5bd` ont échoué sur ce fichier manquant : Android `a5f5f394-efdc-4617-8869-8cc872034099`, iOS `1699f792-cc82-4191-9680-255f2bc06dd1`. Aucun artefact installable n’a été produit par ces tentatives. Après correction, vérifier à nouveau les deux résultats EAS ; la réussite de l’export local ne les remplace pas.

Référence officielle : [hooks du cycle EAS Build](https://docs.expo.dev/build-reference/npm-hooks/).

## Afficher le simulateur avec Xcode 27

Sur le Mac de validation, Xcode 27.1 utilise **Device Hub**, installé dans `/Applications/Xcode.app/Contents/Applications/DeviceHub.app` (identifiant `com.apple.dt.Devices`). L’ancien `Simulator.app` n’est pas présent : un appareil déclaré `Booted` par `simctl` peut donc fonctionner sans fenêtre visible pour le propriétaire.

Ouvrir Device Hub et sélectionner l’iPhone 17 Pro **iOS 26.4.1**, identifiant `F269C908-AA36-4795-A0DB-98C5F5DB7633`, utilisé pour le parcours 01. Un autre iPhone 17 Pro sous iOS 26.0 existe sur ce Mac ; le nom seul ne suffit pas à sélectionner le bon appareil. Le bouton « Show in Device Hub » ouvre la liste depuis une fenêtre compacte.

Référence Apple : [Device Hub dans Xcode 27](https://developer.apple.com/videos/play/wwdc2026/260/). Cette distinction concerne l’affichage des essais ; elle ne change pas le choix explicite de compilation locale ou cloud.
