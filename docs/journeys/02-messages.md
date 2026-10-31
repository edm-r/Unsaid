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

Quatre scénarios Maestro contrôlent les binaires autonomes sur Android API 36 et iOS 26.2 : brouillons/partage/conversation, programmation/récupération, minute commune réelle et apparence sombre. Ils conservent les captures des écrans et panneaux pour la comparaison avec Figma. Le lien de préparation des données n’est ouvert qu’après affichage de l’accueil ; le scénario choisit explicitement l’onglet voulu et effectue les défilements nécessaires sur petit écran. La fusion du parcours reste conditionnée à la réussite des quatre scénarios sur chaque plateforme et à l’examen de leurs captures.

L’inspection locale iOS dans Expo Go couvre l’accueil, l’éditeur, le panneau de partage, le calendrier et la révélation. L’aperçu web au format mobile complète le contrôle de la conversation et de la clôture ; il ne remplace pas les résultats natifs. Les tests sur simulateur/émulateur ne représentent pas tous les appareils physiques.

EAS Maestro exige un abonnement payant sur merh. Les tests natifs sont donc exécutés sur les runners GitHub avec des binaires produits par EAS. Le manifeste `.maestro/builds.json` identifie le commit de chaque binaire ; le workflow refuse un binaire dont les sources applicatives ne correspondent plus à la PR. Les rapports et captures sont conservés en artefacts pendant 14 jours.
