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

Les tests de service et de navigation couvrent persistance, isolation des comptes, erreurs et reprise, confidentialité de l’activité, profil, thèmes, autorisations, réglages, déconnexion/reconnexion et garde des routes. Sur une copie fraîche du commit GitHub `fd955d7`, lint, typecheck, **90 tests iOS**, **96 tests Android** et **11 tests du script de builds** ont réussi. Les six tests ignorés par le preset iOS portent sur des comportements propres à Android.

Les binaires EAS `e2e` correspondent au commit applicatif `fd955d7da3f60025871640303adf9ad442c04851` : Android `48fe86a4-5f10-4787-abd5-55fcaf8fa705`, iOS Simulator `7e42721f-c118-4875-a9ff-fc30d9869988`. Ils figurent dans `.maestro/builds.json`. Les seules modifications suivantes concernent les scénarios et la documentation.

La suite comprend six nouveaux scénarios et dix régressions Messages, Journal et Souvenirs. Elle contrôle profil, validation et annulation, aide, déconnexion/reconnexion, persistance, activité et ses destinations, confidentialité, retrait d’une page partagée, préférences et erreurs d’enregistrement, thèmes clair/sombre et apparence système. Les sélecteurs et attentes de démarrage ont été corrigés après examen des rapports initiaux ; un résultat antérieur n’est conservé que si le binaire et le fichier de scénario sont identiques.

Le contrôle complémentaire iOS des notifications utilise la demande native (« Don’t Allow »), l’ouverture des Réglages et le retour sans autorisation, puis une autorisation système restaurée avec AppleSimulatorUtils et une réactivation persistante. Sa procédure est détaillée dans [la recette native](../native-tests.md#autorisation-des-notifications--parcours-notre-espace). AppleSimulatorUtils redémarre SpringBoard : le changement d’autorisation suivi d’un retour immédiat sans redémarrage est vérifié sur Android et dans les deux presets Jest, pas sur un iPhone physique. Aucune notification distante n’est envoyée.

Le 1 novembre 2026, les **16/16 scénarios natifs ont réussi sur chaque plateforme** : iPhone 17 Pro simulé sous iOS 26.4 et Samsung Galaxy A35 sous Android 16. Les deux phases complémentaires de permissions iOS ont également réussi. Les écrans principaux, profil, aide, confirmations, préférences, activité, états vides et erreurs ont été comparés visuellement à la V2, en clair et en sombre. La mise en page conserve les zones de sécurité propres à chaque plateforme.

Les rapports JUnit, empreintes des scénarios, identités des builds et captures sont conservés dans `/Users/apple/.codex/tmp/unsaid/space-native-fd955d7/`. Le fichier `validation-summary.json` vérifie les 32 résultats natifs, les deux phases iOS, la correspondance exacte du manifeste et l’absence de changement applicatif après le build. Les anciens échecs restent conservés pour distinguer les corrections de sélecteurs et de synchronisation des résultats finaux.

Le thème, la taille de police et les bannières de notifications du Samsung ont été restaurés et vérifiés (`night=yes`, `font_scale=0.8`, `heads_up_notifications_enabled=1`). Le simulateur est revenu à son apparence claire et à son autorisation initiale de notifications. Aucun contrôle requis pour ce frontend ne reste en attente. Le test photo réel du parcours 04 reste attaché à sa propre révision ; le code du sélecteur n’a pas changé dans ce parcours.
