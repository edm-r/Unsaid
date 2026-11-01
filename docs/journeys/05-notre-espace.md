# Parcours 05 — Notre espace · activité et préférences

Branche : `codex/05-notre-espace`, depuis `origin/Dev` vérifié à `605d16e`.

## Référence V2

Fichier Figma `dxjmrp6M7u3RjLW2S9v2MJ`, page `57:49`, section `115:1015`.
Écrans `65:610` et `107:1769` ; panneaux `67:693`, `67:752`, `67:774`, profil `67:364` et état d’édition `67:385`. États alternatifs `67:716`, `107:1870`, `107:1819`, `107:1829`, `107:1838`.

Contextes, captures, copie et réactions ont été lus avant l’implémentation. Les couches masquées ne fournissent pas de capture exploitable : leur structure et leur copie sont utilisées. La capture du panneau de préférences `67:695` a été obtenue par l’API de lecture Figma après les délais d’attente de l’outil de capture. L’icône cœur est l’asset SVG Figma du composant `61:11`. Les composants, tokens et autres assets existants sont réutilisés.

## Comportements

- Les bandeaux des trois espaces ouvrent l’activité et Notre espace ; retour à l’écran d’origine.
- Profil : prénom normalisé, validation, annulation, enregistrement durable puis mise à jour des avatars ; réessai après échec sans perdre la saisie.
- Préférences : apparence du téléphone par défaut, choix clair ou sombre conservé par compte, affichage après enregistrement réussi.
- Notifications : préférence locale et autorisation OS vérifiées séparément ; activation avec demande native, refus, ouverture des réglages et vérification au retour. La désactivation locale ne révoque pas l’autorisation OS.
- Aide : textes V2 complets des trois espaces.
- Déconnexion confirmée après persistance ; annulation et échec conservent la session. Les comptes et leur contenu restent disponibles après reconnexion simulée.
- Activité calculée à partir des données accessibles : dépôts, révélations, demandes, salons, pages partagées et souvenirs. Regroupement aujourd’hui/semaine/plus tôt, état vide, erreurs de lecture et nouvelle tentative. Les pages privées, brouillons et textes de messages invisibles ne sont jamais affichés dans ce flux.
- Liens vers les lecteurs existants, qui vérifient encore la disponibilité du contenu. Une page retirée, un souvenir supprimé ou un salon terminé ne restent pas présentés comme disponibles au prochain rafraîchissement.
- Les nouvelles pages partagées mémorisent leur date de partage ; les anciennes données restent compatibles. Une page partagée durant ses premières 24 heures utilise le libellé « nouvelle page » ; une page plus ancienne ou sans horodatage de partage utilise le libellé « Ta page est partagée ». Cette distinction reste stable après le partage.

## Simulation et validation

Les services restent locaux, sans email réel, liaison à distance, synchronisation entre appareils ni envoi de notifications distantes. Les scénarios `space`, `space-empty`, `space-retry`, `space-shared` sont réservés aux builds `e2e`. Les comptes ordinaires ne reçoivent aucun exemple.

Tests automatisés en cours : persistance, isolation, erreurs, confidentialité de l’activité, profil, thèmes, autorisations, réglages, déconnexion/reconnexion, navigation et garde des routes.

**Validation native Android/iOS et comparaison visuelle en attente. Ce parcours n’est pas encore prêt à fusionner.**
