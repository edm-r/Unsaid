# Validation native des parcours

> Depuis le 1 novembre 2026, le quota Actions est épuisé et ce workflow est uniquement manuel. Les preuves natives existantes restent valables pour leurs sources ; les scénarios encore manquants doivent être exécutés sur un appareil/émulateur local avec Maestro. Le script `build-dev.mjs` couvre les contrôles du code et les builds, pas ces tests natifs.

Les parcours sont testés sur des binaires EAS avec Maestro, sur téléphone/émulateur Android et simulateur iOS. Les anciens jobs GitHub restent utilisables manuellement, mais la validation courante utilise le Mac et un Android connecté. Les builds après merge dans Dev sont pilotés par `scripts/build-dev.mjs` ; voir `docs/ci-builds.md`.

Le parcours fournit ses scénarios Maestro dans `.maestro/flows` et un manifeste `.maestro/builds.json` :

```json
{
  "android": {"id": "EAS_BUILD_ID", "commit": "FULL_SOURCE_SHA", "url": "https://expo.dev/artifacts/eas/ARTIFACT.apk"},
  "ios": {"id": "EAS_BUILD_ID", "commit": "FULL_SOURCE_SHA", "url": "https://expo.dev/artifacts/eas/ARTIFACT.tar.gz"}
}
```

Le commit de chaque binaire doit être un ancêtre de la PR. Aucun changement de sources applicatives, d’assets, de dépendances ou de configuration native ne peut suivre ce commit sans nouveau build. Des corrections de tests et de documentation peuvent ensuite être validées avec le même binaire.

Le téléchargement accepte uniquement les liens d’artefacts Expo. Les jobs n’utilisent aucun secret. Maestro est figé en version 2.12.0 ; les actions GitHub sont figées par SHA. Les captures et rapports JUnit sont disponibles dans les artefacts `native-android` et `native-ios`, conservés 14 jours.

Lors de l’installation initiale, les jobs natifs attendent le premier manifeste. Dès qu’un manifeste existe dans Dev, sa suppression fait échouer le contrôle. Une PR de parcours ne doit être fusionnée qu’après publication de son manifeste, réussite des scénarios sur Android et iOS et revue des captures. Pendant l’indisponibilité des runners GitHub, les rapports locaux portant sur le même code constituent les preuves de validation.

Les exécutions GitHub manuelles utilisent le quota Actions du dépôt ; les exécutions locales ne le consomment pas. Aucun abonnement Maestro Cloud ou EAS Workflows payant n’est requis. Les comptes et données des scénarios doivent rester fictifs ; les captures ne doivent contenir aucune donnée personnelle.

Le pilote XCTest dispose de cinq minutes pour démarrer sur un simulateur GitHub neuf. Un dépassement reste un échec du job ; aucun scénario n’est ignoré. Les journaux détaillés iOS facilitent le diagnostic d’un échec avant le premier scénario. Ce réglage suit la [configuration officielle du délai Maestro](https://docs.maestro.dev/maestro-cli/environment-variables).

Le simulateur est explicitement créé sous iOS 26.2 avec Xcode 26.2, comme dans la [CI iOS de Maestro](https://github.com/mobile-dev-inc/Maestro/blob/main/.github/workflows/test-e2e.yaml). Choisir le premier appareil disponible sur l’image GitHub pouvait sélectionner un autre runtime ; le pilote a perdu sa connexion après le premier lien d’ouverture sous iOS 26.4.1. Cette version de simulateur fait partie des limites de la validation, sans représenter tous les appareils iOS.

L’émulateur Android demande une partition de données de 2 Go, mais l’image API 36 impose un minimum de 7,4 Go. Le runner n’en avait plus que 6,7 Go après installation de l’image système. Le workflow retire donc le SDK .NET inutilisé du runner GitHub temporaire avant de télécharger l’APK et de créer l’émulateur. Les outils Android restent installés.

Après des blocages de System UI et une déconnexion ADB avant les assertions de l’application, le runner réserve 3 Go de RAM à Android, limite son heap à 256 Mo, désactive Vulkan et ajoute 2 Go de swap sur l’hôte temporaire. Les diagnostics mémoire, disque et noyau sont conservés même en cas d’échec afin de vérifier les causes des prochaines pannes.

L’image Google APIs présentait encore une fenêtre « System UI isn’t responding » après ces réglages. La validation utilise donc l’image officielle AOSP `default` au même niveau API 36. Elle couvre l’application native et ses services locaux, sans dépendre des tâches Google du premier démarrage. Elle ne valide pas Google Play Services ni les notifications distantes, qui ne sont pas utilisées par ce frontend simulé.

Le moteur est figé à Android Emulator 37.2.12, build `16428233`, disponible dans les [archives officielles](https://developer.android.com/studio/emulator_archive). Le moteur 37.2.13 affichait également des erreurs `Failed to find ColorBuffer` / `invalid color buffer` et les blocages System UI persistaient sur AOSP. Ce choix isole la version du moteur ; il ne change ni le niveau Android testé ni le binaire de l’application.

Avant même d’installer l’APK, un scénario distinct vérifie que les Réglages Android répondent. Si System UI a dépassé son délai au premier démarrage, il conserve une capture et choisit « Wait » une seule fois, puis exige l’ouverture des Réglages et l’absence du dialogue. Un échec arrête le job avant l’installation d’Unsaid. Après cette préparation, les scénarios applicatifs restent stricts : aucune erreur système ou applicative n’y est ignorée. Les rapports `system` et `app` permettent de distinguer les deux phases.

Les scénarios de thème sombre portent le tag Maestro `dark`. Sur iOS, ils sont exécutés séparément après `simctl ui … appearance dark` : le réglage d’apparence du pilote XCTest pouvait annoncer le mode sombre alors que l’application restait claire. Les suites claire et sombre sont toutes deux obligatoires et leurs rapports sont conservés séparément ; le simulateur revient au mode clair à la sortie. Le scénario doit vérifier le thème réellement rendu par l’application, pas seulement celui du pilote.

## Exécution locale Android

Installer Maestro **2.12.0**, Java 17+ et Android Platform Tools. Brancher un appareil de test, activer le débogage USB et autoriser le Mac. `adb devices -l` doit indiquer `device`. Les scénarios réinitialisent les données locales d’Unsaid : utiliser une installation de test dont l’effacement est autorisé.

Vérifier le manifeste et la correspondance des sources, puis installer son APK avec `adb -s <SERIAL> install -r <APK>`. Ne pas substituer le build `preview` au build `e2e` : seul ce dernier permet les liens de préparation de scénarios.

```sh
maestro --device <SERIAL> test --format junit \
  --output <DOSSIER-DE-REVUE>/report.xml \
  --test-output-dir <DOSSIER-DE-REVUE> .maestro/flows
```

Le dossier de revue doit rester hors Git. Conserver les rapports et captures, vérifier tous les résultats et rétablir le thème initial du téléphone après les tests. Le scénario de préparation de System UI est réservé à un émulateur neuf avant installation ; il ne s’exécute pas sur le téléphone personnel.

En cas de connexion USB instable, Android 11+ permet le [débogage sans fil par appairage](https://developer.android.com/tools/adb#connect-to-a-device-over-wi-fi). Le téléphone et le Mac doivent être sur le même réseau. Activer « Débogage sans fil », ouvrir « Associer avec un code » et exécuter `adb pair <IP:PORT-ASSOCIATION>`. Saisir le code temporaire à l’invite, puis utiliser `adb connect <IP:PORT-CONNEXION>` si la connexion automatique ne se fait pas. Le port de connexion, affiché sur l’écran principal du débogage sans fil, peut différer de celui de l’association. `adb devices -l` doit indiquer `device`, et `adb -s <IP:PORT-CONNEXION> shell getprop ro.serialno` doit correspondre au téléphone attendu. Passer ce transport Wi-Fi à `maestro --device`. Ne conserver ni code d’association ni clé ADB dans Git.

## Exécution locale iOS

Installer le binaire simulateur du manifeste avec `xcrun simctl install <UDID> <APP>`. Définir l’apparence avec `xcrun simctl ui <UDID> appearance light`, puis exécuter Maestro avec `--device <UDID>` et `--exclude-tags dark`. Passer à `appearance dark`, exécuter `--include-tags dark`, puis rétablir l’apparence initiale. Conserver des rapports et captures distincts pour les deux suites. Un changement de runtime doit être signalé dans la validation ; une exécution locale ne bénéficie pas automatiquement des preuves d’un autre binaire.

## Sélecteur de photos réel — parcours Souvenirs

Les scénarios automatiques vérifient le refus simulé et la logique de reprise. Un contrôle supplémentaire utilise le sélecteur du système sur chaque plateforme, avec une image de test explicitement préparée : `assets/memories/blossoms-couple.png`. Les trois phases se trouvent dans `.maestro/manual/memories-photo`, hors de la suite automatique car la photothèque et les libellés système varient selon l’appareil.

1. Ajouter cette seule image à la photothèque de test. Sur un téléphone personnel autorisé, utiliser un album dédié et noter le chemin ainsi que l’identifiant MediaStore du fichier ajouté. Ne sélectionner aucune photo personnelle et ne conserver aucune capture de leur galerie.
2. Exécuter `open-picker.yml`, puis annuler dans le sélecteur natif.
3. Exécuter `reopen-picker.yml` : le texte saisi doit être conservé sans photo. Sélectionner uniquement l’image préparée et confirmer dans le sélecteur natif.
4. Exécuter `confirm-and-restore.yml` : confirmation dans Unsaid, enregistrement, plein écran, arrêt/réouverture, retrait annulé et suppression du souvenir. Vérifier visuellement que les captures de confirmation et de reprise affichent effectivement l’image.
5. Retirer uniquement l’image de test ajoutée et son album vide. Rétablir les réglages du téléphone modifiés pour la revue.

Exécuter chaque phase avec `maestro --device <DEVICE> test --format junit --output <RAPPORT>.xml --test-output-dir <DOSSIER> .maestro/manual/memories-photo/<PHASE>.yml`. Les phases forment un même scénario et doivent se suivre sur la même installation. Conserver leurs rapports séparément des dix scénarios automatiques. Un test Jest du sélecteur simulé ne remplace pas cette vérification native.

Sur le Galaxy A35 Android 16 testé, le sélecteur Google Photo Picker expose l’album de test via « Collections » → « Sur cet appareil ». Agrandir le panneau si nécessaire, ouvrir uniquement l’album préparé, choisir son image et confirmer avec « OK ». Le bouton Retour Android annule la sélection. Ces libellés sont propres à la version et à la langue du sélecteur ; les vérifier à chaque exécution.

Une bannière de notification peut intercepter un appui sur l’en-tête. Si cela se produit, conserver le résultat comme interrompu, supprimer les captures accidentelles d’autres applications et rejouer le scénario. Si les bannières sont temporairement masquées pour le test, enregistrer le réglage initial et le restaurer ensuite, comme la taille de police et le thème.

## Autorisation des notifications — parcours Notre espace

`05-preferences.yml` vérifie l’activation, la désactivation locale et la persistance de l’apparence sur les deux plateformes. Sur Android, il vérifie aussi le refus OS, l’ouverture des réglages et la récupération de l’autorisation au retour dans l’application, sans redémarrage. Les captures distinguent la préférence locale de l’autorisation du système ; aucun push distant n’est envoyé.

Sur iOS, `launchApp.permissions.notifications: deny` de Maestro ne révoque pas une autorisation déjà accordée. Ne pas interpréter ce réglage du scénario comme la preuve d’un refus. Le contrôle complémentaire utilise [AppleSimulatorUtils](https://github.com/wix/AppleSimulatorUtils), version 0.9.12 lors de cette revue, et les deux phases de `.maestro/manual/space-notifications` :

1. Noter l’autorisation initiale, arrêter les autres tests du simulateur, puis exécuter `applesimutils --byId <UDID> --bundle com.merh.unsaid --setPermissions notifications=unset`.
2. Exécuter `ios-denied.yml` avec Maestro : réinitialisation autorisée des seules données d’Unsaid, préparation du compte fictif, affichage de la demande native et choix « Don’t Allow », refus réellement lu par l’application, état bloqué, ouverture des Réglages, retour sans modification et préférence toujours coupée.
3. Exécuter la même commande AppleSimulatorUtils avec `notifications=YES`, puis `ios-granted.yml` : préférence locale encore coupée, activation réussie et conservation après relancement.
4. Rétablir l’autorisation initiale, y compris en cas d’échec. Conserver les deux rapports, les captures et la révision du binaire avec ceux de la suite principale.

AppleSimulatorUtils redémarre SpringBoard pour appliquer ce changement. Sur le simulateur iPhone 17 Pro sous iOS 26.4 utilisé ici, `app-settings:` peut ouvrir la racine des Réglages au lieu de la fiche d’Unsaid ; le scénario accepte ces deux destinations système et en conserve une capture. Le refus est effectué dans la demande native ; la restauration réelle est contrôlée après le redémarrage imposé par le simulateur. Le changement d’autorisation suivi d’un retour immédiat sans redémarrage est couvert sur Android et par les tests de navigation des deux presets, mais pas par un iPhone physique. L’envoi de push et la signature pour iPhone restent hors de cette validation frontend.
