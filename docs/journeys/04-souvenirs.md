# Parcours 04 — Nos souvenirs

Branche : `codex/04-souvenirs`, créée depuis `origin/Dev` à `c8a45a1`.

## Référence V2

Fichier Figma `dxjmrp6M7u3RjLW2S9v2MJ`, page `57:49`, section `115:1012`.
Écrans `65:416`, `65:493`, `65:549`, `65:591` ; panneaux `107:1916`, `107:1944`, `67:673`, `67:652`, `103:878`, `103:918`, `103:959`. Calendrier souvenir `107:907` dans `67:523`. États alternatifs `65:478`, `65:568`, `65:582`.

Les contextes de conception, captures et variables du prototype ont été lus avant l’implémentation. Les couches masquées renvoient une capture vide ; leurs propriétés et textes ont été vérifiés dans le contexte détaillé. Les composants, icônes, tokens et typographies existants sont réutilisés. La photo de référence des quatre écrans est identique (SHA-256 `59f5bcbdb578dd14f73119e398081cb5ecaf001d2376e6051683bfd1606bc7a3`) et conservée dans `assets/memories/blossoms-couple.png` pour les scénarios de revue.

## Comportements

- Une photo, une date ou quelques mots suffisent ; le titre seul ne permet pas d’enregistrer.
- Création, lecture, modification et suppression confirmée du souvenir commun ; attribution initiale conservée.
- Plusieurs photos sélectionnables via le sélecteur natif, confirmation dans l’app, retrait dans l’éditeur et consultation en plein écran.
- Date facultative, calendrier autorisant les dates passées, annulation sans effet et option « Sans date précise ». La date est conservée comme date civile, sans décalage de fuseau.
- Détail attribué à chaque personne ; chacun peut modifier et retirer son propre détail sans affecter l’autre.
- Brouillon persistant par compte, reprise après fermeture, confirmation avant abandon et protection d’un brouillon lors de l’ouverture d’un autre souvenir.
- Chargement, données indisponibles, validation, refus des photos, annulation du sélecteur, échec d’enregistrement et nouvelle tentative.
- Copie des seules images choisies dans les documents de l’app ; références relatives pour résister aux changements de conteneur iOS. Les originaux de la photothèque ne sont jamais supprimés. Suppression des copies devenues inutiles après confirmation de la persistance.
- Récupération du résultat du sélecteur après recréation de l’activité Android via `getPendingResultAsync`.

## Simulation et validation

Les souvenirs et les contributions restent sur cet appareil, dans un service simulé. Il n’existe pas encore de synchronisation réelle entre partenaires. Les comptes normaux commencent sans exemples. Les scénarios `memories`, `memories-empty`, `memories-retry`, `memories-permission` sont réservés aux builds `e2e` avec `EXPO_PUBLIC_REVIEW=1`.

Les tests de service couvrent validation, isolation des comptes, persistance, concurrence, attribution, suppression et erreurs. Les tests de navigation couvrent les parcours complets et leur reprise. Les tests d’adaptateur vérifient copie asynchrone, retour arrière après échec, suppression limitée aux copies de l’app et classification du refus d’accès.

Les binaires EAS `e2e` 22 correspondent au commit `030fbbe9e8f597f71060b3b022199f666a5ed42f` : Android `26e95c1a-c7ff-48a0-b59c-aec04344e521`, iOS Simulator `4be9a618-3e93-4269-a588-7aa2421310d3`.

Sur iPhone 17 Pro simulé sous iOS 26.4, les dix scénarios automatiques Messages, Journal et Souvenirs ont réussi, en thèmes clair et sombre. Un blocage de capture du pilote XCTest a nécessité de relancer les scénarios interrompus ; leurs rapports initiaux restent conservés. Le sélecteur de l’assertion de date a été corrigé pour tenir compte du libellé d’accessibilité iOS qui réunit le titre et la date.

Le sélecteur photo natif iOS a été contrôlé avec l’image de référence : annulation sans perte du texte, sélection réelle, confirmation, enregistrement, plein écran, réouverture, retrait annulé et suppression. Les captures montrent la photo importée après réouverture ; la copie interne a été nettoyée après suppression. Les vues principales et panneaux ont été revus visuellement. Les preuves locales sont dans `/Users/apple/.codex/tmp/unsaid/souvenirs-native-030fbbe/ios/validation-summary.json`.

Les vérifications sur une copie fraîche du commit GitHub `dd40bda` ont réussi : lint, typecheck, 73 tests iOS, 78 tests Android et 11 tests du script de builds. Les sélecteurs des panneaux Souvenirs ont été précisés pour éviter de cibler un libellé identique présent sous la modale Android ; les deux scénarios concernés et le test photo ont été rejoués avec succès sur iOS.

Sur le Samsung Galaxy A35 sous Android 16, les **dix scénarios natifs ont réussi**, en thèmes clair et sombre. Les captures d’accueil, lecture, plein écran, éditeur, calendrier, options, contributions, confirmations et états alternatifs ont été revues. Les rapports sont conservés dans `/Users/apple/.codex/tmp/unsaid/souvenirs-native-030fbbe/android-usb-retry/validation-summary.json` ; la reprise après déconnexion n’a réutilisé que les résultats portant sur le même binaire et les mêmes fichiers de scénario.

Le test photo réel Android a également réussi : annulation sans perte du texte, sélection de la seule image préparée dans son album dédié, confirmation, enregistrement, plein écran, arrêt/réouverture, retrait annulé et suppression du souvenir. Les captures de confirmation et de réouverture affichent bien l’image choisie. Les trois rapports sont dans `/Users/apple/.codex/tmp/unsaid/souvenirs-native-030fbbe/android/native-photo/`. Le fichier public de test, sa ligne MediaStore et son album vide ont ensuite été retirés. L’APK de production n’autorise pas l’inspection directe de son dossier interne ; le nettoyage des copies est couvert par les tests d’adaptateur et de service, ainsi que par l’inspection native du dossier iOS.

Les interruptions initiales étaient dues aux déconnexions USB et, pour un contrôle sombre, à l’ouverture d’une autre application pendant un appui apparemment intercepté par une bannière système. Ce seul scénario a été rejoué avec succès après masquage temporaire des bannières. Les captures accidentelles d’une autre application ont été retirées. La taille de police, le thème et le réglage des bannières du téléphone ont tous été restaurés à leurs valeurs initiales et vérifiés. Aucun contrôle natif requis ne reste en attente.
