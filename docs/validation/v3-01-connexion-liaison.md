# Validation V3 — parcours 01 : connexion, liaison et surnoms

État au 2 novembre 2026 : **validation du parcours en cours ; les critères de fusion ne sont pas encore satisfaits**. L’API a réussi ses contrôles isolés sur AWS et son déploiement de staging. Aucun parcours natif Android/iOS de cette livraison n’a encore été exécuté. Les premiers builds EAS ont échoué ; la préparation du module partagé est corrigée et les nouveaux builds cloud sont en cours.

Branche : `codex/v3-01-connexion-liaison`. Références : [contrat API](../api/journey-01.md), [exploitation du staging](../operations/v3-staging-server.md), [builds mobiles](../operations/v3-mobile-builds.md). Cette fiche concerne le parcours 01, pas la validation antérieure de la fondation.

## Révisions et preuves

| Révision GitHub | Objet | Résultat constaté |
| --- | --- | --- |
| `e321dfbb8bf5e20a4b3f275491b322ba16c6f5bd` | Première implémentation complète candidate | API : 94 tests unitaires réussis ; intégration AWS : 19 réussites et 6 échecs de concurrence. Aucun déploiement applicatif effectué par cette tentative. Android et iOS EAS : `ERRORED`. |
| `3a3795156c06e199a9297213ff056b59e6c3b9be` | Reprise bornée des conflits PostgreSQL exposés par Prisma 7.10.1 | API : lint, typecheck, compilation, **109 tests unitaires et 25 tests d’intégration réussis**. Migration et rôle applicatif appliqués ; API et worker sains ; révision exacte vérifiée via HTTPS public. |
| `4e5c2943a21ec87f0990bd44df3bac5b2d3827eb` | Compilation des contrats avant le bundling EAS | Checkout GitHub isolé : lint, typecheck et **153 tests locaux réussis** (109 API, 25 mobiles, 13 lanceur, 6 configuration Gmail). Bundles et manifestes Android/iOS réussis après reproduction du défaut sans `dist`. Nouveaux builds EAS soumis ; vérification cloud encore en cours. |

La correction reconnaît les conflits sérialisables structurés du pilote, y compris ceux du COMMIT et des requêtes SQL brutes. Elle conserve une limite de cinq tentatives et ne rejoue pas une panne de connexion dont l’issue du COMMIT serait inconnue. Les assertions des tests d’intégration ayant révélé le défaut sont restées inchangées.

Les journaux opérateur de ces exécutions sont `journey01-deploy-e321dfb.log` et `journey01-deploy-3a37951.log`, conservés hors Git. Le second contient les résultats Jest, la sortie zéro du conteneur de test, son nettoyage, la migration, la vérification des droits SQL et le contrôle HTTPS final. Aucun secret, code ou jeton n’est reproduit dans cette fiche.

## Validation serveur exécutée sur AWS

Les tests utilisent un projet Docker Compose éphémère sur EC2, avec ses propres PostgreSQL, Redis, clés et données de test. Ils n’utilisent pas les volumes applicatifs de staging. Aucun conteneur ni service de base de données n’a été lancé sur le Mac.

Les **109 tests unitaires**, répartis en 8 suites, passent dans l’image construite sur EC2 : configuration, sondes de santé, contrats et Unicode, cryptographie, modèle d’e-mail, capture opérateur limitée, rôle SQL et reprises de transaction. Ce total concerne l’API et ne compte pas les tests mobiles ou ceux des lanceurs.

Les **25 tests d’intégration** se répartissent entre 18 scénarios métier, 1 scénario de rôle SQL et 6 contrôles techniques de non-régression. Tous passent sur `3a3795156c06e199a9297213ff056b59e6c3b9be` en 5,92 secondes.

### Authentification et liaison — 18 scénarios réussis

Source : [auth-pairing.integration.ts](../../apps/api/test/auth-pairing.integration.ts). Le transport SMTP est une doublure injectée exclusivement dans cette suite ; PostgreSQL, Redis, BullMQ et les contraintes de migration sont réels.

| Scénario | Résultat vérifié |
| --- | --- |
| Preuve par OTP et état initial | Aucun utilisateur ni invitation avant vérification ; code refusé avant acceptation du transport ; invitation initialement absente. |
| Réponse de demande/vérification perdue | Rejeu idempotent sans nouveau code ni session supplémentaire ; même clé avec une autre adresse refusée. |
| Ancienne réponse OTP après rotation | Les credentials déjà consommés ne sont pas renvoyés par un rejeu tardif. |
| Renvoi pendant un envoi SMTP | L’ancien code reste invalide même si son envoi en cours est accepté ensuite. |
| Tentatives incorrectes simultanées | Les cinq échecs sont comptabilisés en base ; le code correct est ensuite refusé. |
| Expiration, renvoi et ancien job | Délai de renvoi appliqué ; renvoi idempotent ; anciens code et job invalidés ; expiration respectée. |
| Erreurs publiques et fréquence | Validation sans reprise des valeurs reçues, absence d’indicateur d’existence du compte, réponse 429 avec délai de reprise. |
| Refresh simultanés et réponse perdue | Une seule rotation ; réponse rejouable avec la même clé ; conflit concurrent sans révocation prématurée ; réutilisation hors fenêtre révoquée. |
| Révocation après expiration de l’accès | Le refresh permet encore de fermer la session ; révocation idempotente et renouvellement ultérieur refusé. |
| Génération explicite concurrente | Un seul code malgré plusieurs actions simultanées ; reconnexion retrouvant le même code. |
| Deux destinataires pour un code | Un seul destinataire accepté ; code consommé et propre invitation de l’acceptant retirés. |
| Invitations réciproques simultanées | Un seul couple, sans remplacement du partenaire. |
| Surnoms croisés et versions | Attribution au partenaire uniquement, versions indépendantes, conflit d’édition, reprise idempotente et ouverture conditionnée aux deux surnoms. |
| Un utilisateur accepte deux codes | Une seule appartenance est créée. |
| Deux surnoms initiaux simultanés | Les deux attributions aboutissent ; les contraintes SQL de composition du couple restent appliquées. |
| Contrat HTTP authentifié | Vérification, génération explicite, lecture canonique et déconnexion ; refus sans Bearer ou après révocation. |
| Purge des enveloppes expirées | Suppression des enveloppes OTP et de rejeu de refresh expirées. |
| Reprise de l’outbox | Reconstruction de la file depuis PostgreSQL et nouvelle tentative après échec du transport ; jobs Redis limités à l’identifiant d’outbox, sans code ni adresse. |

### Droits SQL et contrôles techniques réexécutés

| Suite | Nombre | Résultat vérifié |
| --- | --- | --- |
| [runtime-role.integration.ts](../../apps/api/test/runtime-role.integration.ts) | 1 | Provisionnement idempotent, suppression des appartenances de rôle, DML autorisé, DDL et table de migrations interdits ; aucune élévation vers les rôles testés. |
| [server.integration.ts](../../apps/api/test/server.integration.ts) | 6 | Readiness PostgreSQL/Redis, transaction paramétrée, deux pannes de dépendance avec liveness préservée, URL inconnue non divulguée, job BullMQ traité et job inconnu rejeté. |

Ces six derniers contrôles vérifient l’absence de régression technique sur la révision du parcours. Ils ne constituent pas des scénarios mobiles ni une nouvelle validation des parcours de la fondation.

### Déploiement de staging constaté

- Migration `202611010001_auth_pairing` appliquée.
- Rôle PostgreSQL `unsaid_app` configuré et droits applicatifs vérifiés séparément du compte de migration.
- API et worker déployés avec l’image `unsaid-api:3a3795156c06e199a9297213ff056b59e6c3b9be` ; services déclarés sains.
- Certificat TLS public vérifié pour `13.62.247.76` ; liveness et readiness accessibles en HTTPS et renvoyant cette révision exacte.

Les sondes attestent l’état des processus et de leurs dépendances au moment du contrôle. Elles n’attestent pas la réception d’un e-mail ni la réussite d’un parcours utilisateur.

## Gmail réel : validation encore incomplète

La configuration Gmail par mot de passe d’application a réussi son contrôle de connexion/authentification SMTP. **L’authentification SMTP n’est pas un envoi ; une acceptation SMTP n’est pas une preuve de réception.** Les tests d’intégration avec transport injecté ne fournissent pas cette preuve non plus.

Le premier essai réel sur les deux comptes autorisés reste **en attente** : réception des messages, lecture du code et saisie manuelle par le propriétaire. Les essais autonomes suivants pourront utiliser la capture opérateur temporaire explicitement autorisée, limitée à ces comptes. Cette capture ne remplacera pas la preuve initiale de réception.

La livraison SMTP reste « au moins une fois » : une panne après acceptation mais avant confirmation en base peut produire un doublon du même code. Un ancien message déjà en transit peut arriver après un renvoi ; son code est alors refusé. Ces limites sont décrites dans le contrat API.

## Builds mobiles et vérifications restantes

Les deux tentatives ci-dessous ciblent `e321dfbb8bf5e20a4b3f275491b322ba16c6f5bd`, compte Expo `merh`, profil `preview`.

| Plateforme | Build EAS | État |
| --- | --- | --- |
| Android APK | [a5f5f394-efdc-4617-8869-8cc872034099](https://expo.dev/accounts/merh/projects/Unsaid/builds/a5f5f394-efdc-4617-8869-8cc872034099) | `ERRORED` ; aucun APK installable produit. |
| iOS Simulator | [1699f792-cc82-4191-9680-255f2bc06dd1](https://expo.dev/accounts/merh/projects/Unsaid/builds/1699f792-cc82-4191-9680-255f2bc06dd1) | `ERRORED` ; aucune app Simulator produite. |

Cause relevée : le paquet partagé `@unsaid/contracts` expose une sortie Node `dist/index.js`, requise également par le manifeste serveur d’Expo Router pendant le build natif. Cette sortie n’avait pas été compilée dans l’environnement EAS. Le hook `eas-build-post-install` est corrigé au commit `4e5c2943a21ec87f0990bd44df3bac5b2d3827eb`. La reproduction sans sortie générée échoue avant correction et les bundles/manifeste passent après exécution du hook. Cela ne remplace pas la réussite des builds cloud.

Nouvelles tentatives sur ce commit : [Android `0a21d45e-29c8-414d-ab83-604e81cce062`](https://expo.dev/accounts/merh/projects/Unsaid/builds/0a21d45e-29c8-414d-ab83-604e81cce062) et [iOS Simulator `01bba6ba-8b18-4332-bd62-1f2b677cd249`](https://expo.dev/accounts/merh/projects/Unsaid/builds/01bba6ba-8b18-4332-bd62-1f2b677cd249). Leur statut final reste à vérifier.

| Contrôle restant | État |
| --- | --- |
| Nouveaux APK et app Simulator au SHA corrigé, avec vérification des résultats EAS | **En attente** |
| Installation et identification des binaires du parcours sur Android et iOS Simulator | **Non exécuté** |
| Premier OTP réel reçu et saisi par le propriétaire | **Non exécuté** |
| Parcours natifs à deux comptes : connexion, génération/copie, acceptation, surnoms croisés, attente et accès à l’espace | **Non exécuté** |
| Parcours natifs d’erreur/reprise : saisie invalide, expiration/renvoi, retour, annulation, réseau interrompu, redémarrage, refresh et déconnexion | **Non exécuté** |
| Contrôle visuel et comportemental des écrans et états alternatifs contre Figma V3 | **Non exécuté sur les binaires du parcours** |
| Fusion dans `v3/base`, vérification du SHA distant puis builds post-merge APK et Simulator | **En attente de toutes les validations précédentes** |

Une app iOS Simulator ne constitue pas un IPA installable sur iPhone physique. Les résultats des builds et essais natifs devront être ajoutés avec leurs révisions exactes avant de déclarer ce parcours validé et de passer au suivant.
