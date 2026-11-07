# Validation V3 — infrastructure des builds

Livrée le 7 novembre 2026 par la [PR #17](https://github.com/edm-r/Unsaid/pull/17), branche `codex/v3-00-build-performance`, au commit `2ca4f7afe09e30690dcfa8260c7708f50bfb35c9`. La source produit, les dépendances et l’UX sont inchangées par rapport à la livraison du parcours 03.

Le lanceur coordonne des processus indépendants iOS/Android, conserve des rapports atomiques et distingue l’APK ARM64 d’essai de l’APK universel de livraison. Sur EC2, cinq caches autorisés persistent avec plafond de 8 Gio ; les images SDK et les helpers d’exécution ont des identités distinctes. Les caches ne contiennent ni signature, ni jeton, ni configuration d’authentification. L’API reste indépendante du builder limité à un CPU et 4 Gio de mémoire.

## Révision et vérifications

Le lint, les types et 484 contrôles ont réussi : 90 Node, 40 Python, 140 API et 214 mobile. Les 69 intégrations réelles ont réussi dans un projet Compose isolé sur AWS ; l’API et le worker de staging ont ensuite été déployés à cette révision et vérifiés en HTTPS. Aucun conteneur backend local n’a été utilisé.

| Artefact complet | Exécutant réel | Profil | Version Android | SHA-256 |
| --- | --- | --- | --- | --- |
| APK ARM64, 45 292 179 octets | EAS local sur EC2 | `preview-arm64` | 49 | `2f5e653559406a1bf7dceddbf5c03934b2a2a0e4a9740f933391067e406bcfb8` |
| APK universel, 130 826 450 octets | EAS local sur EC2 | `preview` | 51 | `114dcbdeea520800b2680be0045ae0da58c4a8367d3441c1e0e5ce02a924713c` |
| iOS Simulator, 35 316 309 octets | Expo cloud, compte `edmr` | `preview` | — | `da6a9f34bf0d8925b874cd6a367012781dbfa6a825553519dae2376993f05664` |

Le [build iOS `9170ce72-5ea5-4002-b2c3-ef6a75eabdb9`](https://expo.dev/accounts/edmr/projects/unsaid/builds/9170ce72-5ea5-4002-b2c3-ef6a75eabdb9) est `FINISHED` sur le commit attendu. Le Mac ne disposait pas du budget disque de compilation ; le propriétaire a autorisé ce seul recours nécessaire au quota gratuit. Aucun build Android cloud ni compilation iOS locale n’est revendiqué. Le livrable Simulator ne constitue pas une IPA pour iPhone physique.

La signature Android historique et `com.merh.unsaid` sont conservés. Les quatre ABI de l’universel ont été inspectées ; le test matériel porte sur le Samsung ARM64. L’ARM64 a pris 45 min 40 s et l’universel réussi 67 min 33 s, transfert compris. Le cache en sortie ARM64 correspond à l’entrée de l’universel (2 415 091 712 octets), puis augmente de 94 208 octets. Les images SDK/runtime ont été réutilisées. Ces mesures n’établissent ni taux de cache par tâche Gradle ni gain causal comparable ; l’universel compile toujours quatre architectures sur un CPU.

Une première tentative universelle a échoué pendant l’installation des dépendances. Sa cause n’a pas été établie ; elle n’est pas attribuée à Gradle ou à un OOM. L’échec et l’absence initiale d’acquittement de nettoyage sont conservés. Une inspection indépendante a confirmé l’absence des ressources temporaires avant la reprise officielle du même commit ; la tentative suivante a terminé avec sortie 0 et nettoyage confirmé.

## Essais natifs

Les installations ont préservé les sessions. Les dépôts hors connexion ont gardé leur UUID après redémarrage, puis repris automatiquement sans geste avec un seul reçu serveur, sur Android ARM64, Android universel et iOS Simulator. Les reprises à froid après acquittement n’ont créé aucun doublon. Les contrôles SQLCipher et d’exclusion des sauvegardes ont réussi dans les limites propres aux plateformes ; SQLCipher ne prouve pas le chiffrement d’un futur fichier audio externe.

Les partages ont été lus dans les deux sens. Le dernier essai iOS vers Android universel a été observé en continu au premier plan, sans actualisation ni redémarrage, puis confirmé à froid avec la même discussion et des reçus uniques. Les captures ont été comparées aux références V3. Les réglages temporaires Android ont été restaurés et les outils de contrôle arrêtés.

Les essais précédents interrompus, refusés avant action ou privés d’observation continue restent distincts et ne sont pas requalifiés en succès. Les contrôles sont ciblés sur cette infrastructure sans changement produit ; les anciens scénarios complets du parcours 03 ne sont pas présentés comme tous rejoués ici.

Pendant la fenêtre des builds, 1 110 sondes ont relevé 1 102 réponses saines et huit échecs planifiés uniquement depuis le Mac pendant le test de panne ciblée. Aucun échec inattendu ni redémarrage de l’API/worker n’a été observé dans cette fenêtre. Deux sondes de ressources manquantes ne sont pas transformées en preuve de disponibilité. Le déploiement ultérieur est séparé de cette fenêtre de mesure.

## Fusion et vérification après fusion

La fusion normale a conservé le SHA testé ; `origin/v3/base` et l’état fusionné de la PR ont été vérifiés. Les deux invocations du lanceur après fusion ont réellement terminé avec sortie 0, chacune après les 484 contrôles sur un checkout GitHub isolé. Android a réinspecté/réutilisé les deux APK ; iOS a réutilisé le build `FINISHED` avec un garde interdisant toute nouvelle soumission. Aucun quota cloud supplémentaire n’a été consommé.

Les rapports locaux et cloud restent séparés avec leur provenance réelle. Le reçu commun après fusion, conservé hors Git sous `.git/unsaid-builds/2ca4f7afe09e30690dcfa8260c7708f50bfb35c9/mixed-delivery/`, a lui aussi terminé avec sortie 0. Son SHA-256 est `16ddcb6bdc01cb748f900e727b13da6b90dca806f5f40994d3ee97a203348826`. Les sources originales, inspections, captures et échecs sont archivés hors Git ; aucun secret ni contenu personnel d’une notification système n’est versionné.

Le parcours discussions texte/vocal peut donc commencer depuis cette intégration vérifiée. Ses nouvelles capacités nécessiteront leurs propres compilations et validations natives complètes.
