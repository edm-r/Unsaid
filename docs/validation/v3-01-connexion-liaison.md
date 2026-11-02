# Validation V3 — parcours 01 : connexion, liaison et surnoms

État au 2 novembre 2026 : **parcours livré par la PR #14 dans `v3/base`**, commit de fusion `e7b64e9a478c94a705ca880be201e91ea27e7b0a`. La validation native du candidat produit, la vérification du HEAD final, la fusion, le déploiement et les deux builds post-fusion sont terminés. Les résultats historiques ci-dessous restent attribués à leur révision ; la clôture post-fusion est précisée dans la section suivante.

Branche : `codex/v3-01-connexion-liaison`. [PR #14 fusionnée](https://github.com/edm-r/Unsaid/pull/14). Références : [contrat API](../api/journey-01.md), [exploitation du staging](../operations/v3-staging-server.md), [builds mobiles](../operations/v3-mobile-builds.md). Cette fiche concerne le parcours 01, pas la validation antérieure de la fondation.

## Clôture et contrôles post-fusion

Le HEAD final `d67903aedc41f3b250d89bd5898af21fca98524a` a passé lint, typecheck et 174 tests depuis un checkout GitHub isolé avant la fusion. Le commit de fusion `e7b64e9a478c94a705ca880be201e91ea27e7b0a` est vérifié sur `origin/v3/base` et contient ce HEAD. Depuis le candidat natif final `5f521d2`, seuls les tests d’intégration et cette documentation avaient changé, sans modification du code produit.

Le lanceur post-fusion a validé à nouveau le checkout GitHub exact : **lint, typecheck et 174 tests réussis** (109 API, 46 mobiles, 13 lanceur, 6 Python). Une interruption DNS du Mac a arrêté le premier suivi ; la relance a retrouvé les mêmes IDs EAS sans soumettre de doublons. Rapport final `.git/unsaid-builds/e7b64e9a478c94a705ca880be201e91ea27e7b0a/builds.json` : `finished`, aucune erreur, deux plateformes `FINISHED`.

| Plateforme | Build du commit de fusion | Résultat |
| --- | --- | --- |
| Android APK | [d7746dfb-1106-49c9-bb1e-ab55763d40db](https://expo.dev/accounts/merh/projects/Unsaid/builds/d7746dfb-1106-49c9-bb1e-ab55763d40db) | `FINISHED`, artefact téléchargeable. |
| iOS Simulator | [ac800f39-6b38-4caa-85fa-4d9b8925f910](https://expo.dev/accounts/merh/projects/Unsaid/builds/ac800f39-6b38-4caa-85fa-4d9b8925f910) | `FINISHED`, artefact téléchargeable. |

Le déploiement du commit de fusion sur AWS a réellement réexécuté **29 intégrations dans 3 suites, réussies en 6,671 secondes**, puis nettoyé le projet de test isolé. La couche Docker des contrôles statiques et des 109 unités a été réutilisée depuis la source produit déjà validée ; elle n’est pas présentée comme réexécutée dans cette construction. Aucune migration en attente ; rôle SQL restreint vérifié ; API et worker sains. À **01:10:50 UTC**, les deux sondes HTTPS depuis le Mac retournent HTTP 200, `status=ok`, et la révision exacte `e7b64e9`.

Preuves opérateur privées : `journey01-postmerge-deploy-e7b64e9.log`, son résumé JSON, `build-after-pr14.log`, `build-after-pr14-resumed.log` et le rapport final ci-dessus. Les essais natifs restent ceux des candidats explicitement identifiés dans cette fiche ; les binaires post-fusion ne sont pas présentés comme une nouvelle campagne native.

## Révisions et preuves

| Révision Git | Objet | Résultat constaté |
| --- | --- | --- |
| `e321dfbb8bf5e20a4b3f275491b322ba16c6f5bd` | Première implémentation complète candidate | API : 94 tests unitaires réussis ; intégration AWS : 19 réussites et 6 échecs de concurrence. Aucun déploiement applicatif effectué par cette tentative. Android et iOS EAS : `ERRORED`. |
| `3a3795156c06e199a9297213ff056b59e6c3b9be` | Reprise bornée des conflits PostgreSQL exposés par Prisma 7.10.1 | API : lint, typecheck, compilation, **109 tests unitaires et 25 tests d’intégration réussis**. Migration et rôle applicatif appliqués ; API et worker sains ; révision exacte vérifiée via HTTPS public. |
| `4e5c2943a21ec87f0990bd44df3bac5b2d3827eb` | Compilation des contrats avant le bundling EAS | Checkout GitHub isolé : lint, typecheck et **153 tests locaux réussis** (109 API, 25 mobiles, 13 lanceur, 6 configuration Gmail). **25 intégrations réexécutées et réussies sur AWS** ; révision exacte déployée et saine via HTTPS. Les deux EAS sont `FINISHED` et installés ; résultats natifs détaillés ci-dessous. |
| `98aa25f0dbf827b999ec9fa40eaef2f077e6fe4b` | Routage explicite selon l’état serveur, avec corrections visuelles de `3338075` | Checkout GitHub isolé : lint, typecheck et tests réussis, dont **109 API et 31 mobiles**. Six régressions de navigation passent, dont trois échouaient avant correction. Deux EAS `FINISHED`, installés sans réinitialisation ; reprises à froid, déconnexions et reconnexions réussies sur les deux plateformes. |
| `8398f3b707810c7617fc4ebd0fbc40fac5654b4f` | Limites de débit des générations d’invitation et modifications de surnom | Lint, typecheck et **109 tests unitaires API réussis localement**. Les quatre nouveaux cas HTTP sont ensuite **réussis sur AWS et déployés avec `5f521d2`**. |
| `5cb9ef6c9e7f9692b8159432cef1885af429a473` | Protection contre les anciennes réponses OTP et déconnexions tardives | Lint, typecheck et **45 tests mobiles dans 9 suites réussis localement**, dont 14 nouveaux cas. Corrections incluses dans le candidat `5f521d2`, dont les reprises natives sont vérifiées ci-dessous. |
| `5f521d2b8e899bfb4378ed89f4d3f76ea0787395` | Persistance ordonnée de la clé de demande e-mail, avec tous les correctifs précédents | Checkout GitHub exact : lint, typecheck et **174 tests réussis** (109 API, 46 mobiles, 13 lanceur, 6 Python). AWS : **109 unités et 29 intégrations réellement réexécutées et réussies**, puis déploiement et HTTPS exact SHA vérifiés. Deux EAS `FINISHED`, installations, reconnexions et reprises natives réussies. |
| `3fdee1b2a595d8510dc1aeec4068d5be48acb498` | Assertions HTTP sur invitation inexistante/consommée et utilisateur déjà lié | Seul le fichier de tests d’intégration change depuis `5f521d2` ; le code produit des binaires reste représentatif. Lint/typecheck API réussis ; **109 unités et 29 intégrations renforcées réexécutées sur AWS**, déploiement puis HTTPS exact SHA vérifiés. Le contrôle complet du HEAD documentaire final a ensuite réussi sur `d67903a` avant fusion. |

La correction reconnaît les conflits sérialisables structurés du pilote, y compris ceux du COMMIT et des requêtes SQL brutes. Elle conserve une limite de cinq tentatives et ne rejoue pas une panne de connexion dont l’issue du COMMIT serait inconnue. Les assertions des tests d’intégration ayant révélé le défaut sont restées inchangées.

Les journaux opérateur sont conservés hors Git : `journey01-deploy-e321dfb.log`, `journey01-deploy-3a37951.log`, `journey01-deploy-4e5c294.log`, `journey01-deploy-5f521d2.log` et **`journey01-deploy-3fdee1b.log`**. Les deux derniers et leurs résumés attestent les tests, leur nettoyage, les droits SQL et le contrôle HTTPS final. Le contrôle du candidat produit est conservé dans `.git/unsaid-builds/5f521d2b8e899bfb4378ed89f4d3f76ea0787395/validation.json`, statut `validated` ; les contrôles ultérieurs du HEAD final et de la fusion figurent dans la clôture ci-dessus. Aucun secret, code ou jeton n’est reproduit dans cette fiche.

## Validation serveur exécutée sur AWS

Les tests utilisent un projet Docker Compose éphémère sur EC2, avec ses propres PostgreSQL, Redis, clés et données de test. Ils n’utilisent pas les volumes applicatifs de staging. Aucun conteneur ni service de base de données n’a été lancé sur le Mac.

Les **109 tests unitaires**, répartis en 8 suites, ont réussi dans l’image construite sur EC2 au commit `3a37951` : configuration, sondes de santé, contrats et Unicode, cryptographie, modèle d’e-mail, capture opérateur limitée, rôle SQL et reprises de transaction. Le build Docker de `4e5c294` avait réutilisé cette couche en cache. Ils ont réellement été réexécutés sur EC2 avec lint, typecheck et compilation : **1,909 seconde sur `5f521d2`, puis 1,987 seconde sur `3fdee1b`**. Ce total concerne l’API ; il est distinct des 174 tests du checkout GitHub, qui incluent aussi le mobile et les lanceurs.

Les 25 premières intégrations passent sur `3a37951` en 5,92 secondes et sur `4e5c294` en 6,002 secondes. Les **29 intégrations passent sur `5f521d2` en 6,234 secondes, puis sur `3fdee1b` en 6,370 secondes**, réparties en 18 scénarios métier, 4 contrôles HTTP de limites de débit, 1 scénario de rôle SQL et 6 contrôles techniques de non-régression. Les 3 suites passent, le conteneur sort avec le code 0 et le projet Compose éphémère est nettoyé avant chaque déploiement applicatif.

Les quatre cas ajoutés par `8398f3b` préparent le compteur du Redis isolé à la limite, vérifient un dernier appel HTTP autorisé puis un 429 sans nouvelle écriture métier ni d’idempotence, pour chacune des deux mutations et chacune des bornes utilisateur/origine. Ils évitent une boucle de charge et sont désormais inclus dans les 29 réussites. Les seuils et règles de reprise du contrat API sont appliqués dans le staging déployé à `5f521d2`.

`3fdee1b` renforce deux scénarios existants sans augmenter leur nombre : un code de six caractères dont l’absence est vérifiée en base retourne HTTP 404 `INVITATION_UNAVAILABLE` ; un tiers réutilisant un code consommé reçoit la même erreur ; un utilisateur déjà lié présentant une invitation encore valide reçoit HTTP 409 `ALREADY_LINKED`. Les instantanés des versions, appartenances, couples, invitations et enregistrements d’idempotence confirment l’absence d’écriture après ces refus. Le perdant d’une acceptation concurrente est aussi contrôlé sur son code d’erreur métier.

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
| Deux destinataires pour un code | Un seul destinataire accepté ; code consommé et propre invitation de l’acceptant retirés. Réutilisation par un tiers refusée en 404 ; utilisateur déjà lié refusé en 409 même avec un code valide ; aucune écriture supplémentaire. |
| Invitations réciproques simultanées | Un seul couple, sans remplacement du partenaire. |
| Surnoms croisés et versions | Attribution au partenaire uniquement, versions indépendantes, conflit d’édition, reprise idempotente et ouverture conditionnée aux deux surnoms. |
| Un utilisateur accepte deux codes | Une seule appartenance est créée. |
| Deux surnoms initiaux simultanés | Les deux attributions aboutissent ; les contraintes SQL de composition du couple restent appliquées. |
| Contrat HTTP authentifié | Vérification, génération explicite, lecture canonique et déconnexion ; refus sans Bearer ou après révocation ; code d’invitation garanti inexistant refusé en 404 sans écriture. |
| Purge des enveloppes expirées | Suppression des enveloppes OTP et de rejeu de refresh expirées. |
| Reprise de l’outbox | Reconstruction de la file depuis PostgreSQL et nouvelle tentative après échec du transport ; jobs Redis limités à l’identifiant d’outbox, sans code ni adresse. |

### Droits SQL et contrôles techniques réexécutés

| Suite | Nombre | Résultat vérifié |
| --- | --- | --- |
| [runtime-role.integration.ts](../../apps/api/test/runtime-role.integration.ts) | 1 | Provisionnement idempotent, suppression des appartenances de rôle, DML autorisé, DDL et table de migrations interdits ; aucune élévation vers les rôles testés. |
| [server.integration.ts](../../apps/api/test/server.integration.ts) | 6 | Readiness PostgreSQL/Redis, transaction paramétrée, deux pannes de dépendance avec liveness préservée, URL inconnue non divulguée, job BullMQ traité et job inconnu rejeté. |

Ces six derniers contrôles vérifient l’absence de régression technique sur la révision du parcours. Ils ne constituent pas des scénarios mobiles ni une nouvelle validation des parcours de la fondation.

### Déploiement de staging constaté

- Migration `202611010001_auth_pairing` appliquée lors du déploiement `3a37951` ; aucune migration en attente lors de ceux de `4e5c294`, `5f521d2` et `3fdee1b`.
- Rôle PostgreSQL `unsaid_app` configuré et droits applicatifs vérifiés séparément du compte de migration.
- API et worker déployés avec l’image `unsaid-api:3fdee1b2a595d8510dc1aeec4068d5be48acb498` ; services déclarés sains.
- Certificat TLS public vérifié pour `13.62.247.76` ; contrôle externe depuis le Mac le **2 novembre à 01:00:13.925 UTC** : liveness et readiness HTTP 200, `status=ok`, révision exacte `3fdee1b2a595d8510dc1aeec4068d5be48acb498`.

Les sondes attestent l’état des processus et de leurs dépendances au moment du contrôle. Elles n’attestent pas la réception d’un e-mail ni la réussite d’un parcours utilisateur.

## Gmail réel : réception et premières vérifications OTP confirmées

La configuration Gmail par mot de passe d’application a réussi son contrôle de connexion/authentification SMTP. **L’authentification SMTP n’est pas un envoi ; une acceptation SMTP n’est pas une preuve de réception.** Les tests d’intégration avec transport injecté ne fournissent pas cette preuve non plus.

Le propriétaire a **confirmé la réception des deux messages réels** sur les comptes autorisés et la saisie des codes sur Android, puis sur iOS après affichage de Device Hub. Ce retour de réception est corroboré par la consommation des codes et la création des sessions côté serveur.

Une lecture SSH en rôle `unsaid_app`, base `unsaid_staging`, runtime `4e5c294`, a contrôlé jusqu’aux trois derniers challenges par compte, leurs seules métadonnées et des agrégats utilisateur/session/liaison. Le contrôle date du **2026-11-01 à 23:35:04 UTC**, soit le 2 novembre à 00:35:04 à Paris. Aucun code, empreinte, enveloppe, identifiant de compte ou jeton n’a été retourné.

| Plateforme | Création du challenge (UTC) | Consommation (UTC) | Échéance du code (UTC) | État au contrôle |
| --- | --- | --- | --- | --- |
| Android | 2026-11-01 23:20:59.880 | 2026-11-01 23:21:27.770 | 2026-11-01 23:30:59.878 | Vérifié ; échéance du code dépassée après sa consommation. |
| iOS | 2026-11-01 23:29:11.264 | 2026-11-01 23:30:11.246 | 2026-11-01 23:39:11.258 | Vérifié ; échéance du code non dépassée au contrôle. |

À ce contrôle précédant la liaison, chaque compte existait avec **une session non révoquée et non expirée** et l’état `INVITATION`. La liaison et les surnoms ont ensuite été vérifiés séparément, comme décrit ci-dessous.

La preuve de vérification est `consumedAt` non nul. Une vérification réussie passe `delivery` à `CLOSED` : exiger encore `ACCEPTED` produirait un faux négatif. L’expiration ultérieure d’un OTP n’invalide pas sa session. Le nettoyage ne remet pas `consumedAt` à null ; il supprime les challenges seulement après leur échéance augmentée de 24 heures, et les sessions après leur propre expiration.

Les essais autonomes suivants ont utilisé la capture opérateur temporaire explicitement autorisée, limitée aux comptes de test. Cette capture ne constitue pas une preuve supplémentaire de réception.

La livraison SMTP reste « au moins une fois » : une panne après acceptation mais avant confirmation en base peut produire un doublon du même code. Un ancien message déjà en transit peut arriver après un renvoi ; son code est alors refusé. Ces limites sont décrites dans le contrat API.

## Builds mobiles et premières validations

Les deux tentatives ci-dessous ciblent `e321dfbb8bf5e20a4b3f275491b322ba16c6f5bd`, compte Expo `merh`, profil `preview`.

| Plateforme | Build EAS | État |
| --- | --- | --- |
| Android APK | [a5f5f394-efdc-4617-8869-8cc872034099](https://expo.dev/accounts/merh/projects/Unsaid/builds/a5f5f394-efdc-4617-8869-8cc872034099) | `ERRORED` ; aucun APK installable produit. |
| iOS Simulator | [1699f792-cc82-4191-9680-255f2bc06dd1](https://expo.dev/accounts/merh/projects/Unsaid/builds/1699f792-cc82-4191-9680-255f2bc06dd1) | `ERRORED` ; aucune app Simulator produite. |

Cause relevée : le paquet partagé `@unsaid/contracts` expose une sortie Node `dist/index.js`, requise également par le manifeste serveur d’Expo Router pendant le build natif. Cette sortie n’avait pas été compilée dans l’environnement EAS. Le hook `eas-build-post-install` est corrigé au commit `4e5c2943a21ec87f0990bd44df3bac5b2d3827eb`. La reproduction sans sortie générée échoue avant correction et les bundles/manifeste passent après exécution du hook. Cela ne remplace pas la réussite des builds cloud.

Nouvelles tentatives sur `4e5c2943a21ec87f0990bd44df3bac5b2d3827eb` :

| Plateforme | Build EAS | État au dernier contrôle |
| --- | --- | --- |
| Android APK | [0a21d45e-29c8-414d-ab83-604e81cce062](https://expo.dev/accounts/merh/projects/Unsaid/builds/0a21d45e-29c8-414d-ab83-604e81cce062) | **`FINISHED`** ; APK téléchargé, identifié et installé. |
| iOS Simulator | [01bba6ba-8b18-4332-bd62-1f2b677cd249](https://expo.dev/accounts/merh/projects/Unsaid/builds/01bba6ba-8b18-4332-bd62-1f2b677cd249) | **`FINISHED`** ; archive téléchargée, identifiée et app installée. |

### Binaires identifiés et installés

Android : APK `com.merh.unsaid`, version `3.0.0`, `versionCode=31`, minimum API 24 et cible API 36. Taille **109 404 090 octets**, SHA-256 `ba3cad196b63c9db4389b7232eca24ea4f72a4d4984006cd15abc1724d9e1416`. Installation sur **Samsung SM-A356B physique, Android 16 / API 36**, écran 1080 × 2340, densité 420 dpi.

L’archive iOS contient l’app `com.merh.unsaid`, version `3.0.0`, plateforme `iphonesimulator`, iOS minimum `16.4`. Sa taille est de **33 311 586 octets**, son SHA-256 est `0f997f2af96dc48b32a50f8110213c586661ff71440b07726fa4a588ba02f880`. EAS indique le numéro de build `31`, mais `CFBundleVersion` dans l’archive vaut `1` : l’identification de ce binaire repose sur le build EAS, sa révision et son empreinte, pas sur ce seul numéro natif. ATS conserve `NSAllowsArbitraryLoads=false`.

L’app iOS est installée sur le simulateur **iPhone 17 Pro, iOS 26.4.1**. Les rapports Maestro abrègent la version du système en `iOS 26.4`. Les deux manifestes d’artefact sont conservés dans `native-4e5c294/{android,ios}/artifact.json`, hors Git.

### Résultats natifs sur `4e5c294`

Les durées ci-dessous sont celles des suites JUnit ; chaque exécution citée contient un scénario réussi et zéro échec. Les codes OTP et d’invitation ont été saisis hors Maestro, sans les transmettre à ses paramètres, journaux ou captures automatiques. Les preuves restent privées sous `native-4e5c294/`.

| Contrôle | Résultat réel | Preuve |
| --- | --- | --- |
| Accueil et formulaire iOS | Formulaire vide, clavier e-mail, adresse invalide et effacement : **24,688 s**. Retour et formulaire stabilisé : **11,897 s**. | `ios/prepare/result.xml`, `ios/email-back/result.xml` |
| Première connexion Android/iOS | Deux mails reçus et codes saisis par le propriétaire ; consommations et sessions confirmées par la lecture serveur ci-dessus. | Confirmation propriétaire et métadonnées SQL restreintes. |
| Invitation et liaison | Code généré sur Android puis accepté par l’interface iOS. Contrôle SQL : même couple, deux appartenances courantes, invitation consommée, aucune invitation courante, état `NICKNAME_REQUIRED` pour les deux. | Préparation du formulaire iOS : `ios/phase03-from-profile/result.xml`, **29,920 s** ; acceptation privée et contrôle SQL distincts. |
| Surnom donné sur Android | Annulation du brouillon, refus de « Mon amour », attribution de « Soleil » ; code absent. Avec un seul surnom, l’attente reste visible et l’espace ne s’ouvre pas. | `android/phase04-rerun/result.xml`, **55,190 s**, et `metadata-safe.md`. |
| Surnom donné sur iOS | Annulation, refus de « Mon amour », attribution de « Doudou » ; code absent. | `ios/phase04/result.xml`, **32,214 s**. |
| Deux surnoms, espace et profils | État `READY`, ouverture de l’espace et identités croisées : Android reçoit Doudou et donne Soleil ; iOS reçoit Soleil et donne Doudou. | `android/phase06/result.xml`, **14,148 s** ; `ios/phase06/result.xml`, **10,774 s**. |
| Modification après coupure Android, synchronisation iOS | Brouillon conservé avec erreur réseau, aucune écriture hors ligne, une seule modification après reprise, identité reçue iOS actualisée sans navigation ni rafraîchissement manuel. | Preuves et versions détaillées ci-dessous. |

L’accès temporaire au formulaire de liaison depuis le profil a permis de vérifier la liaison métier sur `4e5c294`. Il ne valide pas le routage automatique après connexion : le défaut découvert à cette occasion est traité dans le candidat suivant.

### Coupure réseau et reprise de modification

Le test physique Android modifie le surnom donné de Soleil à Amour, tandis que le profil iOS reste ouvert. Les contrôles SQL ne lisent aucune valeur de code ou de jeton. Tous les horaires suivants sont le **1er novembre 2026 UTC**.

| Contrôle | Surnom donné Android | Surnom donné iOS | Couple et état |
| --- | --- | --- | --- |
| Référence, 23:57:36 | Version 1, date de modification 23:48:19.488 | Version 1, date de modification 23:50:06.669 | Version 3, `READY` pour les deux. |
| Téléphone hors réseau, 23:57:57 | Identique | Identique | Identique ; versions utilisateur également inchangées. |
| Après reprise, contrôle 23:59:06 | **Version 2**, date 23:58:39.198 | **Version 1 et date inchangées** | Version 4 ; versions utilisateur Android 4→5 et iOS 3→4 ; `READY`. |

Hors réseau, le message `NETWORK_UNAVAILABLE` est visible et le brouillon Amour reste dans la feuille. La première séquence de contrôle a restauré les radios après **27,1 secondes** lors de l’expiration de sa fenêtre de coordination ; son `result-safe.json` porte donc `failed=true` et ne doit pas être présenté comme un script entièrement réussi. Elle n’a effectué aucun retry connecté. La seconde étape, sans nouvelle coupure, a soumis une seule fois le brouillon préservé : `retry-safe.json` confirme son enregistrement et Doudou inchangé. Les radios ont été rétablies et aucun watchdog n’est resté actif.

À **23:58:59 UTC**, le profil iOS affiche automatiquement Amour reçu, l’initiale A, Doudou toujours donné et aucun code d’invitation. Il est resté ouvert pendant toute la coupure et la reprise. Les preuves sont `android/offline-nickname/{result-safe.json,retry-safe.json,metadata-safe.md}` et `ios/peer-before/live-sync-safe.json`. La comparaison SQL démontre un seul incrément du surnom modifié et aucune modification de l’autre attribution.

## Candidat `98aa25f` : routage et fidélité visuelle

Sur le binaire `4e5c294`, la connexion et certaines reprises ouvraient le profil au lieu de l’étape choisie par le serveur. `Stack.Protected` choisissait sa route par défaut d’après les fichiers de routes. Le correctif fixe explicitement les destinations : `/connection` pour une liaison incomplète, `/space` pour `READY` et `/` après déconnexion, sans détourner une visite volontaire du profil.

Six tests avec le véritable Expo Router couvrent la reprise `INVITATION`, la reprise `READY`, la fin de l’OTP, le profil volontaire, l’accès protégé à l’espace et la déconnexion. Trois reproduisaient le défaut avant correction ; les six passent après correction. Les doublures de session de ces tests ne remplacent pas les essais natifs. Rapport du checkout GitHub exact : `.git/unsaid-builds/98aa25f0dbf827b999ec9fa40eaef2f077e6fe4b/validation.json`.

Les corrections visuelles de `33380752f10d5301f49f08aa54977b3918d75f14`, incluses dans ce candidat, alignent la couleur du lien de connexion de l’accueil, l’espacement libellé–champ e-mail et l’espacement des lettres du mot-symbole sur les mesures Figma V3.

| Plateforme | Build EAS `98aa25f` | Résultat disponible |
| --- | --- | --- |
| Android | [5ff5783d-fc29-4d83-abb8-532e0a865851](https://expo.dev/accounts/merh/projects/Unsaid/builds/5ff5783d-fc29-4d83-abb8-532e0a865851) | **`FINISHED`**, installé sans réinitialisation ; reprise à froid **14,784 s** et déconnexion **13,470 s** réussies. |
| iOS Simulator | [184a6d6b-e498-49a5-b95a-05a42fe6fb87](https://expo.dev/accounts/merh/projects/Unsaid/builds/184a6d6b-e498-49a5-b95a-05a42fe6fb87) | **`FINISHED`**, installé sans réinitialisation ; reprise à froid **12,337 s** et déconnexion **11,298 s** réussies. |

L’archive iOS `98aa25f` a pour SHA-256 `00f2af3ff6017056b67289b71392f560f46f0f8bee3e54a1bc8db714bb60ba9b`, version `3.0.0`, numéro EAS `33` et `CFBundleVersion=1`. La phase07 retrouve directement l’espace, conserve le profil Amour reçu/Doudou donné, puis revient à l’espace : preuve `native-98aa25f/ios/phase07/result.xml`. Le contrôle visuel de cet espace confirme logo, couleurs et initiales ; il ne couvre pas les autres écrans corrigés.

L’APK Android `98aa25f` a pour SHA-256 `b06a187e13bdf1319b8524a49072b000993b4e54b3c65927171ead946be7308c`, identifiant `com.merh.unsaid`, version `3.0.0`, `versionCode=33`. Le rapport de builds du candidat est `.git/unsaid-builds/98aa25f0dbf827b999ec9fa40eaef2f077e6fe4b/candidate-builds.json`.

La phase07 Android retrouve directement l’espace et conserve Doudou reçu/Amour donné, puis revient à l’espace depuis le profil : `native-98aa25f/android/phase07/result.xml`. Les deux plateformes ont ensuite rejoint l’accueil après déconnexion et y sont restées après fermeture/réouverture : `ios/phase09/result.xml` et `android/phase09-rerun/result.xml`. La première tentative Android phase09, interrompue avant la déconnexion pendant la reconfiguration de police, reste un échec de cette exécution et n’est pas comptée comme réussie.

### Rotations de session et révocations réelles

Une lecture SQL limitée aux compteurs de refresh et aux dates des premières sessions a confirmé les rotations persistées pendant les essais natifs. Aucun jeton, digest ou identifiant de session n’a été sélectionné ni retourné. Une ligne de refresh consommée correspond à une rotation ; les renouvellements peuvent venir du polling comme des reprises de session.

| Plateforme | Première session créée (UTC) | Refresh totaux / consommés / non consommés au relevé | Révocation ensuite confirmée (UTC) |
| --- | --- | --- | --- |
| Android | 2026-11-01 23:21:27.779 | **15 / 14 / 1** | **2026-11-02 00:11:06.312** |
| iOS | 2026-11-01 23:30:11.249 | **8 / 7 / 1** | **2026-11-02 00:00:31.104** |

Après chaque déconnexion, une lecture a confirmé **zéro session active** pour le compte concerné : iOS à 00:02:42.595 UTC, Android à 00:13:48.184 UTC le 2 novembre. La révocation ne dépend donc pas du seul effacement du cache local.

### OTP iOS : erreur, expiration naturelle, renvoi et reconnexion

Ces essais utilisent le binaire `98aa25f`, le transport Gmail réel et, après le premier essai manuel confirmé, la capture opérateur temporaire autorisée. Les saisies de codes utilisent le canal privé sans journaux de valeurs ; seules les preuves booléennes sont conservées dans les fichiers cités.

| Étape | Résultat vérifié | Preuve privée sous `native-98aa25f/ios/` |
| --- | --- | --- |
| Code synthétique incorrect | Erreur visible, maintien sur l’écran OTP, champ ensuite effacé et Continuer désactivé. | `otp-invalid-safe.json`, quatre contrôles vrais. |
| Expiration naturelle | Le challenge créé à **00:01:31.910 UTC** atteint son échéance **00:11:31.907 UTC**, sans modification d’horloge. Avant : Continuer actif avec six chiffres synthétiques. Après : expiration affichée et Continuer désactivé, puis champ effacé. | `otp-expiry-safe.json`, contrôles vrais à **00:11:35.348 UTC**. |
| Renvoi puis validation réelle | Nouveau challenge créé à **00:12:12.279 UTC**, consommé à **00:12:32.296 UTC** ; ancien challenge expiré et non consommé. | Lecture SQL à **00:13:23.119 UTC**. |
| Reconnexion | Arrivée directe dans l’espace, écran OTP absent, aucune nouvelle invitation/liaison demandée. | `reconnect-safe.json`, trois contrôles vrais à **00:14:06.274 UTC**. |

Au contrôle SQL après reconnexion : une session iOS active, état `READY`, même partenaire, un seul historique d’appartenance, couple version 4, utilisateur version 4, surnom donné version 1 et reçu version 2. La liaison et les attributions sont conservées.

Le profil iOS a ensuite été revérifié : Amour reçu/Doudou donné, code absent, annulation du panneau de modification et retour à l’espace. `ios/reconnected-profile/result.xml` réussit en **11,632 secondes**. Les captures stables `profile-reconnected-stable.png` et `reconnected-profile/.../nickname-reconnected.png` ont été revues sans coupe ni chevauchement, avec icônes lisibles. La capture immédiate où la flèche SVG était encore en chargement est exclue au profit de celle prise deux secondes après la navigation.

### Android : police agrandie, Retour et demande hors réseau

Sur `98aa25f`, `font_scale` est passé temporairement de **0,8 à 1,3**. Le profil conserve les identités ; Fermer et Valider restent accessibles avec le champ de surnom focalisé. Un appui sur Retour annule le brouillon Essai ; rouvrir le panneau retrouve Amour, sans enregistrement du brouillon. Retour mène ensuite à l’espace. Le réglage initial **0,8 est restauré et vérifié**, sans watchdog restant : `android/large-font/result-safe.json` et `metadata-safe.md`. Cette vérification structurelle ne valide pas toutes les tailles de police ou toutes les tailles d’écran.

Après déconnexion, la demande d’OTP avec Wi-Fi et données mobiles coupés affiche l’erreur réseau, conserve l’adresse et n’ouvre pas l’écran OTP. Les radios sont restaurées en **7 secondes**. À **00:13:48.184 UTC**, la base confirme **zéro challenge depuis la déconnexion** et aucun changement du dernier challenge existant : `android/offline-email/result-safe.json` et lecture SQL.

### OTP Android : expiration, délai de renvoi et reconnexion

La demande connectée crée un challenge à **00:14:21.498 UTC** le 2 novembre, avec renvoi disponible à 00:15:21.495 UTC et expiration à **00:24:21.495 UTC**. Le scénario natif refuse un code synthétique incorrect, conserve Continuer actif tant que le délai n’est pas écoulé puis le désactive à l’expiration naturelle, avant d’effacer le champ. `android/otp-synthetic-expiry/result.xml` réussit en **440,919 secondes** ; l’horloge et l’échéance serveur n’ont pas été modifiées.

Le renvoi suivant crée un challenge à **00:25:29.996 UTC**. Sur champ vide, le bouton de renvoi reste désactivé puis se réactive à l’issue du délai serveur de 60 secondes. `android/otp-resend-wait/result.xml` réussit en **42,961 secondes** : cette durée est inférieure à 60 secondes parce que le scénario a commencé après une partie du délai.

La validation privée du nouveau code aboutit à **00:27:15.294 UTC**. À **00:28:12.870 UTC**, la lecture SQL confirme une session active, `READY`, le même partenaire, un seul historique d’appartenance, couple version 4, utilisateur version 5, surnom donné version 2 et reçu version 1, inchangés. Le challenge de 00:14:21 est expiré et non consommé. L’interface affiche ensuite directement l’espace et l’écran OTP est absent, sans nouvelle liaison. Aucun contrôle supplémentaire du profil n’a été exécuté après cette reconnexion : les identités étaient contrôlées en phase07 et leur persistance l’est ici par SQL.

Preuves privées : `android/otp-private/metadata-safe.md` et les rapports ci-dessus. La capture opérateur, l’injection et les flows sont terminés avant le déploiement `5f521d2`. Ces essais historiques utilisent les binaires `98aa25f` et le serveur `4e5c294` alors en place ; ils ne sont pas présentés comme des tests natifs des derniers binaires `5f521d2`.

La revue passive iOS `4e5c294` a confirmé les marges de 24 points, les zones sûres et l’absence de chevauchement avec le clavier. Les captures stables du formulaire ont remplacé la capture initiale prise pendant une transition. Sur `98aa25f`, le formulaire OTP vide avec erreur a été contrôlé en clair et sombre après **3 secondes de stabilisation**, avec Retour visible et typographie/couleurs lisibles ; le thème clair a été restauré. La capture sombre après seulement 0,8 seconde de transition est exclue de la preuve ; retenir `otp-empty-error-dark-stable.png`. La portée de cette revue visuelle reste celle des écrans et configurations observés, sans prétendre couvrir toutes les tailles d’écran ou chaque image d’animation.

### Corrections mobiles supplémentaires et tests déterministes

La revue a reproduit deux courses après changement d’intention ou de session : une ancienne erreur de vérification OTP peut écraser un nouveau challenge après Retour, et la fin d’une ancienne déconnexion peut effacer une nouvelle connexion. Le commit `5cb9ef6`, inclus dans `5f521d2`, protège les callbacks des écrans et du store, vérifie aussi la génération de session avant le nettoyage du provider et sérialise la sauvegarde des challenges.

Les reproductions par promesses retardées utilisent les écrans, provider et store réels avec leurs services de test. Les 14 cas ajoutés par `5cb9ef6` vérifient également qu’une erreur OTP encore actuelle permet une nouvelle tentative, qu’une connexion réussie nettoie son challenge après démontage et qu’un nettoyage initial échoué est repris avant restauration.

Le complément `5f521d2` sérialise aussi la persistance de `EMAIL_REQUEST_KEY`, sans placer les requêtes réseau dans cette file. La reproduction sur le véritable écran e-mail montre qu’une ancienne écriture A ne peut plus écraser la clé B après une réponse perdue et la réouverture de B : la même clé B est conservée pour le retry, au lieu d’en créer une troisième. Le total mobile passe à **46 tests dans 9 suites** ; lint et typecheck passent également. Le check du checkout GitHub exact comprend ces 46 tests dans son total de 174.

Ces courses sont reproduites de façon déterministe dans les vrais composants, le provider, le store et le Router avec des réponses différées contrôlées. Les essais natifs finaux ci-dessous vérifient leurs parcours usuels sur les binaires corrigés ; ils ne sont pas présentés comme une reproduction sur appareil de chaque entrelacement réseau.

## Candidat final `5f521d2` : builds et essais natifs terminés

Les deux archives ciblent exactement `5f521d2b8e899bfb4378ed89f4d3f76ea0787395`, compte `merh`, profil `preview`. Le rapport `.git/unsaid-builds/5f521d2b8e899bfb4378ed89f4d3f76ea0787395/candidate-builds.json` indique `finished`. Leurs manifestes et empreintes sont conservés sous `native-5f521d2/{android,ios}/artifact.json`, hors Git.

| Plateforme | Build EAS final | Identité vérifiée |
| --- | --- | --- |
| Android | [3bfcd27b-3653-490b-aafd-f5eeb176e8a9](https://expo.dev/accounts/merh/projects/Unsaid/builds/3bfcd27b-3653-490b-aafd-f5eeb176e8a9), `FINISHED` | `com.merh.unsaid`, version 3.0.0, `versionCode=34`. APK SHA-256 `24ae89eb48b7eb897dadc16a8ebf0dabe70ddab778a7c608439988dc138cc03f`. |
| iOS Simulator | [fcdf0ed7-14af-4f71-aef3-6b2c37dcbbdd](https://expo.dev/accounts/merh/projects/Unsaid/builds/fcdf0ed7-14af-4f71-aef3-6b2c37dcbbdd), `FINISHED` | `com.merh.unsaid`, version 3.0.0, numéro EAS 34, `CFBundleVersion=1`. Archive SHA-256 `f2f70ae0b26652c28b72799b55c7fd60f892a685502f6e0108d0270b41056ff7` ; ATS strict conservé. |

Installation par mise à jour **sans réinitialiser les données**, sur le Samsung SM-A356B Android 16/API 36 et l’iPhone 17 Pro Simulator iOS 26.4.1. Le serveur était épinglé à `5f521d2` pendant ces essais ; `3fdee1b`, déployé ensuite, ne change que les assertions d’intégration. Les preuves privées ci-dessous sont relatives à `native-5f521d2/` ; les durées sont celles des **suites JUnit**, légèrement supérieures aux durées individuelles des cas dans le rapport Android.

| Contrôle final | Android | iOS |
| --- | --- | --- |
| Reprise à froid avec session existante | `phase07-awake/result.xml` : **13,845 s**, espace direct puis Doudou reçu/Amour donné. | `phase07/result.xml` : **14,529 s**, espace direct et identités conservées. |
| Modification et annulations | `phase08/result.xml` : **27,967 s**, Amour→Soleil ; `cancel-draft/result.xml` : **48,011 s**, Fermer puis Retour annulent sans modifier Soleil. | Profil resté ouvert pendant la modification : Soleil reçu et initiale S, Doudou donné inchangé, invitation absente à **00:46:19.914 UTC**, `peer-sync-safe.json`. |
| Déconnexion et relance | `phase09/result.xml` : **13,611 s**, accueil après fermeture/réouverture. | `phase09/result.xml` : **10,265 s**, même résultat. |
| Formulaire puis demande réelle | `final-email/result.xml` : **44,883 s**, champ OTP vide, Continuer inactif, décompte du renvoi puis champ focalisé avant saisie privée. | `email-prepare/result.xml` : **28,494 s**, invalidité, effacement et adresse valide ; demande et vérification réelles ensuite. |
| Reconnexion et persistance | Code consommé, puis `post-login-restart/result.xml` : **15,142 s**, espace direct à froid, Doudou reçu/Soleil donné. | `reconnect-safe.json` : espace direct, OTP absent, aucune nouvelle liaison ; `reconnected-profile/result.xml` : **8,429 s**, identités persistées. |
| Nouvelle reprise après synchronisation | Incluse dans la reprise après reconnexion ci-dessus. | `phase07-after-sync/result.xml` : **14,262 s**, Soleil reçu/Doudou donné conservés après fermeture/réouverture. |

Toutes les suites réussies citées contiennent un cas et zéro échec. La première tentative Android `phase07` a échoué en **26,533 secondes**, téléphone endormi et écran éteint ; elle reste conservée comme échec de cette exécution. Après réveil explicite, `phase07-awake` passe. Aucune réinitialisation n’a été utilisée pour obtenir la réussite.

Les lectures SQL restreintes après les reconnexions finales confirment les consommations, **une session active par compte, `READY`, le même partenaire et un unique historique d’appartenance**. Elles ne retournent ni code, ni jeton, ni identifiant privé. Dates du 2 novembre 2026 UTC :

| Plateforme | Nouveau challenge créé / consommé | Ancienne session révoquée | Versions au contrôle |
| --- | --- | --- | --- |
| iOS, contrôle 00:38:44.708 | 00:37:48.222 / **00:38:10.755** | **00:35:19.675** | Couple 4 ; surnom donné 1, reçu 2, avant la modification Android suivante. |
| Android, contrôle 00:52:00.932 | 00:50:17.714 / **00:51:37.099** | **00:48:18.188** | Couple 5 ; surnom donné **3**, reçu **1**, après Amour→Soleil et les annulations sans sauvegarde. |

Le compte Android conserve donc Doudou reçu/Soleil donné ; iOS conserve Soleil reçu/Doudou donné, y compris après sa reprise à froid. Les processus de capture et de supervision sont terminés, sans code exposé dans cette fiche ; `android/closure-safe.json` confirme leurs compteurs à zéro et le téléphone laissé sur l’espace. Aucun nouveau test ni déconnexion n’a suivi avant le déploiement `3fdee1b`.

## Matrice de couverture et limites

Cette matrice distingue les preuves complémentaires. Une simulation contrôlée dans un test n’est pas présentée comme une livraison SMTP ou une manipulation native ; inversement, les essais natifs ne remplacent pas les contrôles de concurrence du serveur.

| Domaine | Serveur AWS / tests des composants réels | Vérification native ou opérationnelle |
| --- | --- | --- |
| Connexion e-mail, OTP et sessions | Validation, tentatives concurrentes, expiration, idempotence, rotation/rejeu, révocation et erreurs publiques dans les 29 intégrations ; écrans et store dans les 46 tests mobiles. | Deux réceptions initiales confirmées par le propriétaire ; erreur OTP, expiration naturelle et renvoi sur les deux `98aa25f` ; déconnexion, nouveau code réel, reconnexion et reprise à froid sur les deux `5f521d2`. |
| Invitation et liaison | Génération explicite, code absent/consommé, utilisateur déjà lié, auto-invitation, acceptations concurrentes et absence d’écriture après refus ; vrais tests Router pour la reprise d’une liaison incomplète. | Génération et acceptation entre les deux apps sur `4e5c294`, même couple et code consommé prouvés par SQL. **La reprise de liaison incomplète après le correctif Router n’a pas été rejouée nativement.** |
| Surnoms croisés et accès à l’espace | Autorité limitée au partenaire, validation Unicode, versions, conflits, idempotence, deux attributions simultanées et barrière `READY`. | Annulation, saisie invalide, attente avec un seul surnom, deux attributions et espace sur `4e5c294` ; modification, Fermer/Retour et synchronisation observée sur `5f521d2`. |
| Réseau, réponses perdues et changements d’intention | Reprises/idempotence dans PostgreSQL/Redis ; anciennes réponses OTP, logout tardif et persistance de clé reproduits avec promesses contrôlées dans les vrais écrans/provider/store. | Demande OTP hors réseau et brouillon de surnom hors réseau sur Android ; absence d’écriture puis unique incrément après retry et synchronisation iOS. **Les autres entrelacements déterministes ne sont pas revendiqués comme reproduits sur appareil.** |
| Fréquence et sécurité des données | Quatre contrôles HTTP 429 sans écriture ; clés/chiffrement, nettoyage, rôles SQL, logs sûrs et capture opérateur limitée contrôlés par les suites API. | HTTPS public exact SHA, SMTP réel, révocations et rotations persistées contrôlées en lecture seule ; aucun endpoint de capture publique. |
| Figma V3 et ergonomie mobile | Mesures, composants, textes et corrections visuelles documentés ; vrais tests de navigation et formulaires. | Captures stables des écrans observés, claviers et zones sûres ; Retour Android, police 1,3 restaurée à 0,8 ; clair/sombre OTP iOS stabilisé puis clair restauré. La revue n’est pas exhaustive pour toutes les tailles, animations et permutations d’erreur. |

Les refus de codes inconnus/consommés et d’utilisateur déjà lié ont été renforcés dans `3fdee1b` et passent sur AWS. Les reproductions de courses restent intentionnellement contrôlées dans les tests ; elles ne nécessitent pas d’altérer les sessions natives pour prétendre rejouer chaque permutation.

Une app iOS Simulator n’est pas un IPA installable sur iPhone physique. La valeur native `CFBundleVersion=1` reste une limite connue des archives Simulator ; les builds sont identifiés par leur révision, identifiant EAS et SHA-256. La livraison SMTP reste au moins une fois et les captures opérateur ne prouvent pas la réception. Les sauvegardes hors serveur et une restauration éprouvée restent des prérequis d’exploitation réelle, suivis dans le document d’exploitation ; leur absence n’est pas masquée par cette validation de staging.

## Clôture et livraison restantes

| Étape | État à ce point de contrôle |
| --- | --- |
| Implémentation produit, tests serveur et validations natives applicables | **Réussis**, selon la matrice et ses limites explicites ; code produit final `5f521d2`, assertions renforcées `3fdee1b`. |
| Check complet de la révision GitHub finale incluant cette fiche | **À exécuter après son commit**. Le dernier check complet disponible cible exactement `5f521d2` : lint, typecheck et 174 tests réussis. Le check final ne sera pas déduit de ce résultat antérieur. |
| PR #14, fusion dans `v3/base` et vérification du SHA distant | **En attente du check final**. |
| Validation de l’intégration exacte et builds post-merge APK / iOS Simulator | **À exécuter et vérifier après fusion**, avant de créer la branche du parcours suivant. |
