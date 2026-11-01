# Couverture du frontend V2

Inventaire vérifié le 1 novembre 2026 dans le fichier Figma `dxjmrp6M7u3RjLW2S9v2MJ`, page `57:49`. La V2 comprend cinq grands parcours, seize départs de prototype fonctionnels et dix départs supplémentaires pour la clarification. Les départs 00 et 17 sont des guides.

| Parcours livré | Départs du prototype Figma | Dossier d’implémentation | Validation détaillée |
| --- | --- | --- | --- |
| 01 — Entrer dans Unsaid | 01 création, 02 reprise, 12 code invalide | `src/features/onboarding` | [Parcours 01](01-entrer-dans-unsaid.md) |
| 02 — Messages et clarification | 03 brouillon, 04 programmation/scellement, 05 demande, 06 décision, 07 révélation, 13 dépôt incertain ; 18–27 invitation, acceptation, report, échange, clôture commune, échéance, minute de lecture, démarrage, ancien lien et proposition expirée | `src/features/messages` | [Parcours 02](02-messages.md) |
| 03 — Journal | 08 rédaction/partage, 09 page reçue, 14 reprise après erreur | `src/features/journal` | [Parcours 03](03-journal.md) |
| 04 — Nos souvenirs | 10 ajout/enrichissement, 16 accès aux photos refusé | `src/features/memories` | [Parcours 04](04-souvenirs.md) |
| 05 — Notre espace | 11 activité/réglages, 15 espaces neufs ; profil, aide, déconnexion et apparence | `src/features/space` | [Parcours 05](05-notre-espace.md) |

L’état vide du départ 15 concerne les trois espaces et l’activité : il est réparti entre les parcours 02 à 05. Les boutons d’en-tête et les liens d’activité relient les lecteurs existants. Les tests de navigation vérifient aussi les liens directs sans session et les contenus devenus indisponibles.

Les services sont simulés et persistés sur l’appareil. La validation de ce frontend ne couvre pas l’envoi d’emails, une liaison entre téléphones, une API distante, la synchronisation ou les notifications push. Les builds `e2e` permettent des données fictives contrôlées ; les builds `preview` démarrent avec un compte vide et n’exposent pas ces scénarios.

Les preuves de chaque parcours restent attachées à leurs révisions exactes. Le parcours 05 rejoue les scénarios Messages, Journal et Souvenirs après intégration de l’apparence et des nouveaux accès. Les résultats et limites figurent dans son dossier de validation, sans extrapolation à tous les appareils ni à tous les réglages d’accessibilité.
