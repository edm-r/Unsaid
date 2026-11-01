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

Validation native Android/iOS et revue visuelle finales **en cours**. Ce parcours n’est pas encore validé ni prêt à fusionner.
