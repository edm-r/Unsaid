# Parcours 03 — Journal

Branche : `codex/03-journal`, créée depuis `origin/Dev` au merge `77c2e895fa5157dacb6421ebc2dd6ddb2415f4a6` du parcours Messages.

## Référence V2

Figma `dxjmrp6M7u3RjLW2S9v2MJ`, page `57:49`. Contextes et captures : accueil `65:168`, éditeur `65:267`, page personnelle `65:301`, page reçue `65:352`, partage `67:631`, actions `103:790`, retrait `103:831`, suppression `103:856`, erreur `107:1973`, sortie avec modifications `67:793`, attente `108:1045`. États complémentaires : vides `65:243` / `74:606`, réaction sélectionnée `116:1006`, cohérence multi-note `122:1003` et guide `114:937`.

Les interactions du prototype confirment que modifier une page partagée conserve son partage, que créer une nouvelle note laisse les autres intactes et que les quatre réactions se sélectionnent indépendamment. L’action « Enregistrer le brouillon » du dialogue commun est masquée dans le Journal (`leaveMessage=false`). Les SVG Twemoji sont les exports du fichier fourni, attribués dans `assets/reactions/README.md`.

## Implémentation

- Mes notes / Reçues, états vides, création et lecture, navigation Messages ↔ Journal.
- Titre facultatif, contenu obligatoire, limites de saisie, annulation avec confirmation, erreur d’enregistrement et reprise sans perte du texte.
- Partage volontaire d’une seule page, modification sans changer sa visibilité, retrait et suppression confirmés.
- Quatre réactions réversibles sur les pages reçues ; aucune réponse textuelle et aucune modification d’une note du partenaire.
- Stockage local isolé par compte ; pas d’exemples dans un espace neuf. Services simulés testables avec deux acteurs, sans livraison distante ni synchronisation réelle entre appareils.
- En cas de retrait, la page et ses réactions disparaissent de la vue du destinataire. Une page supprimée ne peut pas être recréée par un éditeur ancien.
- Routes de revue et panne déterministe accessibles uniquement aux builds `e2e` (`EXPO_PUBLIC_REVIEW=1`).

## Validation

Le pipeline local a récupéré le commit GitHub `5450621d621cb94c3d2925c65ee9ce2cec4ea0e5` dans un checkout propre : lint, typecheck, 53 tests Jest iOS (3 cas réservés à Android), 56 tests Android et 11 tests du script de builds réussis. Rapport : `.git/unsaid-builds/5450621d621cb94c3d2925c65ee9ce2cec4ea0e5/validation.json`.

Binaires EAS `e2e`, version distante 19, source applicative `48e669bcc7d86e416094bb21654e600adf18106a` : Android `dcf29103-f180-4abf-a29f-f972526b4f09`, iOS Simulator `801787df-16d7-46e6-aa4b-f05c4eac7e48`. Leurs liens et sources figurent dans `.maestro/builds.json`. Seuls les tests et la documentation ont changé après cette source. Les builds `preview` après merge n’activent pas les routes de revue.

- iPhone 17 Pro / iOS 26.4 : **7/7 scénarios natifs réussis**, soit les quatre régressions Messages et les trois scénarios Journal. Les tests clairs couvrent les pages privées et reçues, le partage et son annulation, les modifications, plusieurs notes, la réouverture, les réactions, le retrait et la suppression avec confirmation, les états vides, les erreurs de formulaire et la reprise après échec simulé. Les deux scénarios sombres contrôlent le thème réellement rendu.
- Samsung Galaxy A35 / Android 16, API 36 : **7/7 scénarios natifs réussis** sur le même code. Six scénarios ont passé avec le réglage personnel de texte à 80 % ; le scénario Journal complet a passé après correction de la sélection du texte, à taille standard (100 %). La réinitialisation de l’installation de test a été autorisée par le propriétaire.

Les premiers essais Journal iOS ont échoué sur `hideKeyboard` dans Maestro. Le scénario utilise désormais un tap réel hors du champ et des textes de test sans autocorrection ambiguë ; aucune assertion fonctionnelle n’a été supprimée. Les captures attendent la fin des animations. La version finale des trois scénarios Journal a été rejouée avec succès. Les échecs initiaux restent conservés avec les rapports.

Sur Android, le premier test de remplacement du texte plaçait le curseur au milieu du paragraphe ; les retours arrière laissaient sa fin intacte. Le scénario sélectionne désormais tout le contenu avant de l’effacer, conformément à la [commande Maestro `eraseText`](https://docs.maestro.dev/reference/commands-available/erasetext.md). Le scénario complet corrigé a ensuite réussi, avec ses assertions de contenu exact conservées.

Revue visuelle iOS et Android contre Figma : accueil, états vides, éditeur, page privée/partagée/reçue, sélection des réactions, partage, actions, retrait, suppression, sortie sans enregistrer et erreur. Contrôle complémentaire des écrans sombres. Les marges système s’adaptent au téléphone ; les dates affichées reflètent celles des données.

Preuves locales hors Git : `/Users/apple/.codex/tmp/unsaid/journal-native-48e669b/`. Rapports iOS : régressions Messages dans `ios/light` et `ios/dark`, Journal final dans `ios/final-journal/light` et `ios/final-journal/dark`. Rapports Android : `android/light` et `android/dark`, puis reprise complète du Journal dans `android-standard-text`. Le thème initial du simulateur (clair), celui du Samsung (sombre) et sa taille de texte (80 %) ont été rétablis et vérifiés.

Limites : frontend et stockage locaux, aucun envoi distant ni synchronisation entre appareils. Le simulateur ne valide pas un iPhone physique. Les captures concernent les tailles et versions d’OS ci-dessus, sans prétendre couvrir tous les appareils ni toutes les tailles de texte système.

Commits : `584c37a` (parcours), `d7a8699` et `48e669b` (fidélité visuelle), `5450621` (binaires et stabilité des tests). La PR #9 rassemble le parcours et ses preuves ; sa fusion déclenchera le script local de builds `preview` pour le commit exact de `Dev`.
