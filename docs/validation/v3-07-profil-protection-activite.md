# Parcours 07 — profil, protection locale et activité

État : **implémentation et validation en cours**, aucune fusion ni validation native revendiquée.

Branche `codex/v3-07-profil-protection`, issue de `origin/v3/base` vérifié à `4bc177d97e9255a67a188210f24f3a4e5cece33c`, après livraison complète du parcours 06. Le commit initial `dec149a` consigne cette livraison précédente ; il ne livre pas le parcours 07.

## Références et décisions

Stack sections 8.1, 10, 11, 16 et 17.8. Contextes Figma V3 lus avec captures : Profil solo `535:1327`, Profil lié `535:2023`, verrouillage désactivé `522:1111`, activé `535:1487`, écran verrouillé `452:2871`, présentation d’activation `535:1017`, activité vide `452:2905` et peuplée `475:2330`.

- Protection facultative, désactivée par défaut, conservée pour le même compte sur le même appareil après séparation ou reconnexion. Une autre identité ne l’hérite pas. Une lecture absente réussie signifie désactivée ; une erreur de lecture ou un état corrompu garde le contenu fermé.
- La navigation et les brouillons mémoire restent montés derrière un garde natif opaque. Les panneaux `Modal` disposent de surfaces gardées dans leurs propres fenêtres. Les envois déjà explicitement consentis et les purges ne dépendent pas du verrou de présentation.
- « Verrouiller maintenant » reste inactif tant que la protection n’est pas activée. La désactivation exige une nouvelle vérification système ; ce contrôle nécessaire à la stack figure dans le panneau existant, sans nouvelle catégorie de réglages.
- Le libellé « Protection activée » évite d’affirmer que le système a utilisé une biométrie lorsque son résultat ne distingue pas biométrie et code de l’appareil. Aucun code ni clavier de secours Unsaid n’est créé. L’action secondaire de présentation est adaptée en « Vérifier avec mon téléphone » : elle invoque la vérification système et son propre repli, sans promettre un code immédiatement affiché que la politique système ne permet pas de forcer uniformément. Cette adaptation reste à comparer lors des essais natifs.
- L’activité est persistante côté API, même lorsque les push sont désactivés ou refusés. Les seuls réglages ajoutés sont verrouillage et notifications. Les réponses HTTP et payloads ne contiennent aucun extrait privé ; un tap porte seulement un UUID d’activité versionné et exige une nouvelle autorisation serveur après déverrouillage.

## Notifications et prérequis réels

Le propriétaire a confirmé le projet Firebase `unsaid-3ee1d` pour le seul transport FCM Android le 26 novembre 2026. L’application Android `com.merh.unsaid` y a été enregistrée ; la configuration cliente publique est dans `apps/mobile/google-services.json`. Ce fichier ne contient pas de clé privée de compte de service. Firebase ne remplace aucun service applicatif AWS. Expo reste ciblé sur `@edmr/unsaid` et la signature Android historique doit rester inchangée.

Le propriétaire a fourni une clé privée de compte de service dédiée FCM hors dépôt. Son type, son projet, sa clé RSA et ses permissions locales ont été vérifiés sans affichage du secret ; EAS CLI 27.11 sous Node22 a confirmé son import et son affectation FCM V1 à `com.merh.unsaid`. Le certificat Android historique est inchangé. L’import ne prouve ni les permissions effectives d’envoi Google ni une réception physique. Aucun fichier privé n’est entré dans Git.

`UNSAID_PUSH_ENABLED` reste à `0` par défaut dans Compose. Le lanceur de déploiement reprend seulement le scalaire `0` ou `1` d’un éventuel fichier opérateur `/opt/unsaid/push-enabled`, qui reste hors Git, pour préserver l’activation explicite entre livraisons. L’activation et les vrais tests restent à réaliser ; les credentials APNs sont toujours manquants. Si la sécurité d’accès push Expo est activée, `EXPO_PUSH_ACCESS_TOKEN_FILE` doit désigner un secret monté côté serveur, jamais une valeur publique ni un jeton écrit dans le dépôt.

L’iPhone physique est disponible, mais le compte Apple Developer du propriétaire n’est pas opérationnel. La signature locale Xcode Personal Team pour la protection reste à préparer et à vérifier ; elle ne valide pas les notifications APNs. Les identifiants de push iOS via Expo nécessitent une adhésion Apple Developer opérationnelle. Une app Simulator ne constitue pas une installation iPhone. Sources : [Apple — Personal Team](https://developer.apple.com/help/account/basics/about-your-developer-account/), [Expo — identifiants push](https://docs.expo.dev/push-notifications/push-notifications-setup/), [Expo — configuration FCM publique et clé privée](https://docs.expo.dev/push-notifications/fcm-credentials/).

Les intentions push sont figées dans la transaction métier, sans rattrapage rétroactif lors d’une activation tardive. Un ticket Expo, puis un receipt FCM/APNs, ne prouvent jamais la réception physique. Une soumission ambiguë reste `UNKNOWN` sans renvoi aveugle. Un crash après engagement du registre S3 de séparation et avant projection SQL peut perdre l’alerte END ; les reprises historiques conservent la révocation et la purge sans recréer une alerte ancienne. Aucune livraison physique « exactement une fois » n’est promise.

## Checkpoint de développement

Le premier contrôle de travail passe lint et typecheck mobile, avec 498 tests mobiles dans 54 suites. Le backend préparé passe lint, typecheck/Prisma et 315 tests unitaires API ; 13 intégrations supplémentaires et des assertions voix/S3 sont préparées. Ces résultats concernent l’arbre de travail en cours, pas un candidat GitHub exact livré. Les revues indépendantes sont en cours.

Après les premiers correctifs de revue : lint/typecheck mobile repassés et 515 tests mobiles dans 56 suites réussis ; backend lint/typecheck et 321 unitaires dans 27 suites réussis, avec 15 intégrations activité préparées dont deux courses de verrous PostgreSQL. Les corrections visent notamment l’inscription push locale confirmée avant affichage d’activation, sa reprise explicite, la purge de la collection activité avec barrière de lecture à la clôture, l’ordre des verrous appareil/livraison et User/Activity. La protection native reste en revue et en attente de compilation ; ces résultats intermédiaires ne valent pas recette sur appareils.

Restent obligatoires : correction des findings, contrôles complets sur le commit exact, déploiement et intégrations AWS isolées, nouvelles compilations natives complètes, vérification du masque Stack/Modal/clavier et des courses audio sur les appareils, biométrie et repli système réels Android/iPhone, confidentialité SQLCipher et reprise d’outbox, vrais push et ouverture autorisée/refusée, comparaison visuelle Figma, revue finale, PR, fusion et mécanisme postmerge. Aucun de ces contrôles manquants n’est remplacé par les mocks unitaires ou la configuration Firebase.
