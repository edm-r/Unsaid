# Builds mobiles de la branche V3

Le mécanisme V2 est adapté au monorepo pnpm et à la branche d’intégration `v3/base`. Le mobile se trouve dans `apps/mobile`, où vivent `app.json` et `eas.json`. L’API reste déployée séparément sur AWS.

## Où se trouvent les builds ?

L’APK Android et l’app iOS Simulator sont compilés dans le cloud **Expo EAS**, sur le projet [@merh/Unsaid](https://expo.dev/accounts/merh/projects/Unsaid/builds). Le Mac ne fait que récupérer GitHub, exécuter les vérifications, transmettre les sources et suivre les compilations. Le serveur EC2 héberge le backend ; il ne compile pas ces binaires.

Le profil `preview` produit un fichier `.apk` installable sur Android et une archive d’application pour le simulateur iOS sur Mac. L’archive iOS ne s’installe pas sur un iPhone physique. `preview-device` est réservé à une future configuration Apple Developer opérationnelle.

## Après chaque merge

Depuis la racine du dépôt, avec Node 22, Corepack et une session Expo autorisée sur `merh` (ou `EXPO_TOKEN` dans l’environnement, jamais dans Git) :

```sh
pnpm build:integration
```

Le script :

1. Vérifie `origin` (`edm-r/Unsaid`) et récupère `origin/v3/base`.
2. Crée un checkout temporaire détaché sur son SHA exact ; les changements locaux en cours n’y entrent pas.
3. Installe le lockfile pnpm avec `--frozen-lockfile`, lance `lint`, `typecheck` et `test` sur les workspaces.
4. Refuse les builds si un contrôle échoue ou modifie des fichiers suivis/non ignorés du checkout.
5. Vérifie l’identité du projet EAS, le format APK et le mode iOS Simulator, puis soumet chaque plateforme depuis `apps/mobile`.
6. Réutilise les builds du même SHA et profil déjà réussis ou en cours, suit leurs résultats et écrit les liens EAS et téléchargements dans le rapport.
7. Supprime son checkout temporaire. Un verrou empêche deux exécutions simultanées depuis le même dépôt.

Les rapports sont conservés dans le répertoire Git commun : `.git/unsaid-builds/<SHA>/builds.json` pour les builds, `validation.json` pour une vérification seule. Le script affiche leur chemin exact, y compris lorsqu’il est lancé depuis un worktree.

Lancer une vérification de branche déjà publiée, sans compilation EAS :

```sh
node scripts/build-integration.mjs --check-only --ref codex/v3-00-infrastructure
```

`--commit <SHA-complet>` fixe une révision précise, qui doit appartenir à la branche distante sélectionnée. Les builds restent limités à `v3/base`. Une relance reprend le suivi d’un build actif ; après examen d’un build échoué/annulé, `--retry-failed` autorise une nouvelle compilation de cette plateforme. Après 180 minutes d’attente, les builds EAS continuent et une relance permet de reprendre leur suivi.

## Vérifications complémentaires et limites

La PR #13 a été fusionnée dans `v3/base` au commit `12160e78c17ffc00a8323df6efc0a5e38b3789a5`. Le lanceur a validé ce checkout GitHub puis obtenu deux builds `FINISHED` après fusion : [APK Android](https://expo.dev/accounts/merh/projects/Unsaid/builds/6020f0cd-f2ac-453b-9141-9257af6224a2) et [iOS Simulator](https://expo.dev/accounts/merh/projects/Unsaid/builds/787f0c71-d567-4b34-ac92-d2463990f089). Ces binaires valident le socle ; ils ne contiennent pas encore les parcours métier V3.

Les tests d’intégration backend s’exécutent uniquement sur AWS, sur des données isolées. Les tests natifs Android/iOS, le contrôle Figma et les capacités réelles des appareils restent des conditions préalables à la fusion de chaque parcours. Un rapport de build réussi ne vaut pas validation métier ou visuelle.

Le quota GitHub Actions étant épuisé, le lancement après merge reste assuré par l’agent ou l’opérateur avec le script. Aucun workflow automatique concurrent ne doit être activé pendant cette période. Sans invocation du script, une fusion seule ne démarre pas EAS.

Lors de la validation de la fondation (`607b7e9`), EAS indique le numéro iOS `28`, mais l’archive Simulator contient `CFBundleVersion=1`. L’identité du binaire a donc été vérifiée par son ID de build, son SHA, sa version `3.0.0`, son identifiant de bundle et sa configuration ATS effective, puis par installation et navigation natives. Cet écart reste consigné ; la future livraison sur iPhone/App Store devra vérifier ses numéros natifs avant publication.

Sources : [Expo et les monorepos](https://docs.expo.dev/guides/monorepos/), [EAS dans un monorepo](https://docs.expo.dev/build-reference/build-with-monorepos/), [APK](https://docs.expo.dev/build-reference/apk/), [iOS Simulator](https://docs.expo.dev/build-reference/simulators/).

## Compilation du paquet partagé sur EAS

Le paquet `@unsaid/contracts` expose sa source TypeScript pour le bundle React Native et `dist/index.js` pour les consommateurs serveur. Expo Router SDK58 construit également un manifeste serveur pendant `EAGER_BUNDLE`, y compris pour Android et iOS. Le répertoire `dist` étant généré et exclu de Git, chaque build cloud doit le compiler explicitement après installation.

Le script mobile `eas-build-post-install` exécute `corepack pnpm --filter @unsaid/contracts build` avant le bundling EAS. Il ne déploie aucun service et ne démarre aucun conteneur. Les vérifications locales compilent aussi les contrats, mais leurs fichiers générés ne sont pas une preuve que l’archive cloud en dispose.

Les premières tentatives du parcours01 au commit `e321dfbb8bf5e20a4b3f275491b322ba16c6f5bd` ont échoué sur ce fichier manquant : Android `a5f5f394-efdc-4617-8869-8cc872034099`, iOS `1699f792-cc82-4191-9680-255f2bc06dd1`. Aucun artefact installable n’a été produit par ces tentatives. Après correction, vérifier à nouveau les deux résultats EAS ; la réussite de l’export local ne les remplace pas.

Référence officielle : [hooks du cycle EAS Build](https://docs.expo.dev/build-reference/npm-hooks/).

## Afficher le simulateur avec Xcode 27

Sur le Mac de validation, Xcode 27.1 utilise **Device Hub**, installé dans `/Applications/Xcode.app/Contents/Applications/DeviceHub.app` (identifiant `com.apple.dt.Devices`). L’ancien `Simulator.app` n’est pas présent : un appareil déclaré `Booted` par `simctl` peut donc fonctionner sans fenêtre visible pour le propriétaire.

Ouvrir Device Hub et sélectionner l’iPhone 17 Pro **iOS 26.4.1**, identifiant `F269C908-AA36-4795-A0DB-98C5F5DB7633`, utilisé pour le parcours 01. Un autre iPhone 17 Pro sous iOS 26.0 existe sur ce Mac ; le nom seul ne suffit pas à sélectionner le bon appareil. Le bouton « Show in Device Hub » ouvre la liste depuis une fenêtre compacte.

Référence Apple : [Device Hub dans Xcode 27](https://developer.apple.com/videos/play/wwdc2026/260/). Cette distinction concerne l’affichage local des essais, pas la compilation : les binaires de l’application restent construits sur EAS.
