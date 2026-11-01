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

## Validation en cours

Contrôles du code : lint et typecheck ; 53 tests Jest iOS réussis (3 cas Android ignorés sur iOS), 56 tests Android réussis. Les scénarios couvrent aussi les parcours précédents.

Scénarios natifs ajoutés : `.maestro/flows/03-journal.yml`, `03-journal-recovery.yml`, `03-journal-dark.yml`. Les nouveaux binaires, leur manifeste, les rapports natifs et la comparaison visuelle finale sont encore à produire. Le parcours ne sera fusionné qu’après ces validations.

Le simulateur local iPhone 17 Pro / iOS 26.4 a réussi un scénario de préparation Maestro sur le binaire précédent ; ceci ne valide pas encore le Journal. Android de test : Samsung Galaxy A35, Android 16 / API 36 ; réinitialisation d’Unsaid autorisée par le propriétaire.
