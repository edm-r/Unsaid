# 02 — Messages · écrire, déposer, révéler

Branche : `feat/02-messages`, issue de `Dev` après la PR #4.

## Références Figma V2

Fichier `dxjmrp6M7u3RjLW2S9v2MJ`, page UX `57:49`.
Écrans : `63:138`, `63:292`, `63:347`, `63:408`, `63:466`, `149:1173`.
Panneaux de dépôt : `67:447`, `67:523`, `67:558`, `67:583`, `67:601`, `67:793`, `67:812`, `108:1045`, `103:939`, `67:827`.
Clarification : `149:1344`, `149:1429`, `149:1454`, `149:1488`, `149:1539`, `149:1565`, `149:1589`, `149:1613`, `149:1629`, `149:1649`, `150:1243`.
Guides : `114:937`, `149:1672`, revue `168:1226`.

## Comportement

- Messages reçus et personnels, états vides, rédaction, reprise et suppression des brouillons, abandon ou conservation des modifications.
- Dépôt manuel et programmation selon une date réelle et le fuseau du téléphone. Confirmation explicite du scellement ; texte et date ensuite immuables.
- Le service ne renvoie jamais le texte caché au destinataire. Une demande de lecture ne modifie ni la date ni les autres messages. L’auteur peut refuser ou accepter la révélation anticipée.
- Journal durable du dépôt : un résultat incertain bloque la modification ; la vérification reprend le même identifiant sans créer un second message.
- Invitation à parler pendant 24 h, 48 h ou 7 jours, retrait, refus, contre-proposition, accord à deux, départ différé et pause commune réelle de 60 secondes comprise dans la durée.
- Conversation, brouillons conservés et envois idempotents. Clôture commune ou expiration : messages et brouillons effacés du stockage, texte d’origine conservé. Un ancien lien ne restaure pas l’échange.

## Simulation et limites de cette étape

Le stockage et les services sont locaux, isolés par compte. Aucune livraison distante ni synchronisation entre téléphones. Les participants et l’horloge sont injectables pour les tests. Un backend devra appliquer ces mêmes règles et supprimer les données expirées côté serveur.

Les nouveaux comptes commencent sans exemples. Le profil EAS `e2e` active exclusivement les scénarios de revue par `unsaid://review?scenario=…`. Le profil normal `preview` désactive cette entrée. Les scénarios utilisent leurs propres comptes de test. Les boutons Journal et Souvenirs seront raccordés au fil des parcours 03 et 04 ; l’en-tête activité/espace relève du parcours 05.

## Validation

Les suites métier et navigation passent avec le preset iOS (42 tests, 2 tests spécifiques Android ignorés) et Android (44 tests). Lint et typecheck passent également. Les tests couvrent notamment les dépôts incertains, la confidentialité des mots fermés, la programmation, l’accord des deux participants, la minute commune, les envois idempotents, la persistance et l’effacement à la clôture.

Validation native terminée le **1 novembre 2026**, sur les sources applicatives `a2c53aabbc92a647ffcd92fcfdef7fc7d609de68`, inchangées depuis le binaire EAS de revue. Les corrections suivantes concernent les tests et la CI ; `903d5c2` attend la fin du redémarrage Android avant d’ouvrir un scénario en mode sombre.

- **Android : 4/4 scénarios réussis** sur le Samsung Galaxy A35 (SM-A356B), Android 16 / API 36, branché au Mac. Révision des tests : `008d6b1`. Suite claire : 3 scénarios, 0 échec, 387,512 s ; suite sombre : 1 scénario, 0 échec, 33,13 s. Le thème sombre initial du téléphone a été rétabli après les tests.
- **iOS : 4/4 scénarios réussis** sur iPhone 17 Pro / iOS 26.2. Preuves GitHub avant épuisement du quota : [exécution 41248983587, job iOS](https://github.com/edm-r/Unsaid/actions/runs/41248983587/job/124678335872), puis [job iOS 124682485217](https://github.com/edm-r/Unsaid/actions/runs/41250374178/job/124682485217). Les changements ultérieurs ne modifient pas les sources applicatives ni le scénario iOS.
- Les quatre scénarios couvrent brouillons/partage/conversation, programmation/récupération, minute commune réelle de 60 secondes et apparence sombre. Les captures des écrans et panneaux, en clair et sombre, ont été comparées aux références Figma V2. Les rapports et captures du Samsung sont conservés localement dans le dossier de revue `native-physical-008d6b1` ; les preuves iOS sont aussi conservées dans les artefacts GitHub.
- Contrôles locaux de la branche intégrée `008d6b1` : lint et typecheck réussis, 42 tests iOS et 44 tests Android réussis. Les tests de la nouvelle chaîne de builds sont également validés séparément.

Ces résultats ne représentent pas tous les appareils et réglages d’accessibilité possibles. Ils ne valident pas de backend réel, de synchronisation entre téléphones ni de notifications distantes.

Le profil EAS `e2e` active les données fictives de revue ; `preview` les désactive. Le manifeste `.maestro/builds.json` identifie le commit de chaque binaire et le script de téléchargement refuse un binaire dont les sources applicatives ne correspondent plus à la PR.

Depuis l’épuisement du quota GitHub Actions, les tests natifs suivants sont exécutés localement avec Maestro, sans abonnement Maestro Cloud. Après chaque merge dans Dev, `scripts/build-dev.mjs` lance les contrôles du code et les builds EAS APK/iOS Simulator. Voir `docs/native-tests.md` et `docs/ci-builds.md`.
