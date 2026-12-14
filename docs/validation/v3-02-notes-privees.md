# Validation V3 — parcours 02 : dépôt privé et demande de partage

## Livraison finale de la stack 2.3

**PR #15 fusionnée le 2 novembre 2026 à 17:55 UTC**, révision `4d734071bcd5739cd3054ceacbbcaf6a5f36efbc`. Cette section remplace les états provisoires des relevés historiques ci-dessous. La branche distante `v3/base` contient exactement cette révision ; le lanceur après fusion a terminé ses vérifications et enregistré `status: finished`, `candidate: false`, sans erreur.

- Lint, typecheck et **360 tests** depuis le checkout GitHub isolé : 122 API, 149 mobile, 65 Node, 24 Python. **53 intégrations AWS** réussies, backend déployé sur la même révision, HTTPS live/ready 200.
- APK issu d’une compilation EAS locale complète sur EC2, tentative `54229a29-0d2c-4ee9-81be-871c178821c5`, 130426014 octets, SHA-256 `b7ffd21e7beec8dd259bbac9ba82b98cad542ac610a19c76269711ea8602ac8e`.
- Application iOS Simulator issue d’une compilation EAS locale complète sur Mac/Xcode, tentative `0789bb72-2134-4676-8b84-bee654349891`, archive 18948454 octets, SHA-256 `96119bfdb3c85977b9d590165a8e5612142912e94503885b5d1a7a2c42945e60`. Le premier préflight refusé pour espace insuffisant reste un échec distinct.
- Les deux artefacts sont installés en mise à jour, sessions conservées, empreintes vérifiées. **14 scénarios Maestro réussis** sur les binaires complets : dépôt/édition, demandes dans les deux sens, brouillon perdu après fermeture, redémarrage, retour système, texte long et navigation.
- Android : dépôt hors réseau, arrêt/réouverture, UUID stable, reprise automatique avec exactement une note/un reçu/un incrément de collection. Nouvelle exécution à police 1,5 réussie et relue visuellement ; radios, police et thème restaurés.
- iOS : indisponibilité API bornée par watchdog, dépôt puis redémarrage, UUID stable, reprise automatique unique ; contrôle sombre et grande police. La base native est réellement chiffrée, illisible sans clé, et marquée exclue des sauvegardes par Foundation. Cela ne constitue pas un essai physique de restauration iCloud.
- iOS : annulation de la déconnexion conserve l’entrée en attente ; confirmation la purge. Après retour du réseau, déconnexion et reconnexion au même compte, l’entrée reste absente. Quatre checkpoints serveur concordent, aucun reçu ni note pour cette opération purgée. Le code de test autorisé n’a transité que par les pipes privés et la saisie native.

Les preuves privées sont conservées sous `~/.codex/tmp/unsaid/v3/native-4d73407/`, les rapports communs sous `.git/unsaid-builds/4d734071bcd5739cd3054ceacbbcaf6a5f36efbc/`. La réexécution après fusion a vérifié commit, configuration et SHA-256 avant de réutiliser ces deux compilations complètes. La revue indépendante du cas de purge concurrente a conclu après reproduction qu’aucune nouvelle session ne peut s’intercaler avant la fin du nettoyage sérialisé.

## Relevés historiques avant la livraison finale

État au 2 novembre 2026 : **adaptation à la stack2.3 en cours. Les dépôts hors ligne utilisent désormais une file locale chiffrée et une reprise automatique ; les nouvelles compilations, intégrations AWS et validations natives sont requises avant fusion. Les preuves historiques ci-dessous ne valident pas cette nouvelle fonctionnalité.** Branche `codex/v3-02-notes-privees`, créée depuis `v3/base` à `e7b64e9a478c94a705ca880be201e91ea27e7b0a` après le parcours01. [PR #15 en brouillon](https://github.com/edm-r/Unsaid/pull/15).

## Périmètre

Mise à jour stack2.3 : le dépôt explicite passe par SQLCipher, clé SecureStore et répertoire natif exclu des sauvegardes. Le coordinateur assure la reprise, la corrélation `operationId`, les purges et l’isolation des comptes/liaisons ; les éditions restent en ligne. Le contrôle de travail avant gel réussit lint, typecheck et **354 tests** (122API, 143mobiles, 65Node, 24Python). Les scénarios06/07 vérifient désormais fermeture hors ligne puis envoi automatique. Les contrôles exacts depuis GitHub, les53intégrations AWS et les deux compilations/nouvelles validations natives restent à consigner après exécution. Voir `docs/operations/v3-offline-outbox.md`. Aucun résultat de ce paragraphe ne transforme une preuve ancienne en validation native2.3.

La section 17, étape 4 de `unsaid-stack-technique-complete.md` couvre le dépôt de note, les cartes et les demandes de partage. Ce parcours livre une note `PRIVATE`, sa consultation/modification par l’auteur et une demande `PENDING` par son partenaire. Les réponses destinataire ne contiennent jamais le texte ou son extrait. Le signal réel est la carte persistante de la note ; aucune notification push n’est simulée.

Les partages immédiats et programmés, leur outbox et leur discussion sont l’étape suivante. La commande « Partager » et la cloche du centre d’activité ne sont donc pas exposées comme des boutons inertes dans cette livraison intermédiaire. Cette frontière de livraison est explicite ; elle ne vaut pas validation des parcours de partage ou d’activité.

## Référence visuelle

- [Liste corrigée 303:718](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=303-718) : titre, typographie, cartes auteur/destinataire et bouton d’écriture.
- [Rédaction vide 303:1099](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=303-1099) : fond blanc, date/heure et placeholder.
- [Rédaction saisie 303:1132](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=303-1132) : corps à 19/31, dépôt par coche circulaire, retour.
- [Variantes de cartes 245:531](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=245-531) et [provenance des SVG](../../apps/mobile/assets/icons/README.md).

Les vues principales `242:1340` et `247:788` sont partiellement masquées par les variables du prototype lors de la lecture. Les aperçus corrigés figés ci-dessus donnent la référence visible complète. Les dates et surnoms des exemples Figma ne sont pas des valeurs de production ; les surnoms mono-mot de la stack prévalent sur « Mon chéri ».

## Contrôles attendus avant fusion

Ces éléments sont un plan de validation, **pas des résultats exécutés**.

| Couche | Scénarios à vérifier |
| --- | --- |
| Contrats et métier | Texte non blanc, limite de taille, conservation Unicode/sauts de ligne, extrait réservé à l’auteur. |
| HTTP sur AWS isolé | Session, couple explicite, liaison et surnoms complets ; refus d’accès direct par partenaire et tiers, sans contenu dans les erreurs. |
| Transactions et reprises | Dépôt concurrent/idempotent, réponse perdue, version d’édition, demande unique, anciennes clés après fin de liaison/purge ; pas de nouvelle note ou de signal lors d’une modification. |
| Liste | Pagination stable, droits sur le curseur, version canonique et absence d’extrait partenaire. |
| Mobile | Saisie en mémoire, confirmation d’abandon, bouton absent à vide, erreurs/réessai, réponse tardive après changement de session, cache sans persistance privée. |
| Android et iOS natifs | Créer, abandonner, relancer sans dépôt, déposer et retrouver après relance ; contrôler la carte partenaire, demander, recevoir la demande et modifier la même note. |
| Reprise réseau native | Échec hors ligne conservant la saisie, puis retry produisant un seul dépôt ; reprise au premier plan et synchronisation entre les deux appareils. |
| Visuel natif | Marges, couleurs, texte, SVG, clavier et Retour ; absence de chevauchement avec texte long et police agrandie. |

Les intégrations utilisent les bases et files isolées du serveur AWS, jamais des conteneurs locaux. Les essais natifs utilisent uniquement des notes synthétiques sur les deux comptes de test autorisés. Les résultats réels, révisions et limites seront inscrits après exécution.

## Résultats backend exécutés

`e15cce9` ajoute les contrats, notes privées, demandes et reçus de dépôt. La première tentative AWS sur `8e162b5` a réussi 118 unités et 44 intégrations sur 48 : quatre tests concurrents ont échoué dans le cycle de vie du listener temporaire Supertest. Cette tentative n’a appliqué aucune migration ni déployé l’application. Son journal privé `journey02-deploy-8e162b5.log` est conservé.

Le correctif de test `b76c7cf` garde un listener local au conteneur ouvert pendant toute la suite et le ferme avec l’application, sans changer les assertions. `c4d300d` utilise une extension source TypeScript explicite et sa réécriture en JavaScript lors de la compilation des contrats : Metro résout le fichier source et Node charge le résultat ESM. La compilation et un import Node réel ont été vérifiés ; aucune dépendance ajoutée.

Le déploiement AWS de **`c4d300de2d138cfec4d564bfac31b96be50de37b`** a réellement réexécuté et réussi :

- Lint, typecheck et compilation backend, **118 tests unitaires dans 9 suites**, en 2,108 secondes.
- **48 intégrations dans 4 suites**, en 9,197 secondes : les 29 précédentes et 19 nouveaux scénarios de notes, dont 6 frontières HTTP de fréquence.
- Requêtes HTTP notes sous le véritable rôle SQL `unsaid_app`, fixtures administrateur séparées, nettoyage du projet de tests isolé.
- Migration `202611020001_private_notes`, droits applicatifs vérifiés, volumes de staging conservés ; API et worker sains.
- Contrôle HTTPS indépendant depuis le Mac à **04:05:17 UTC le 2 novembre 2026** : liveness et readiness HTTP 200, `status=ok`, révision exacte `c4d300d`.

Le nouveau métier couvre notamment l’absence de contenu dans les cartes partenaires et erreurs, le refus de lecture directe, la liaison incomplète ou terminée, la révocation de session avant replay, le dépôt concurrent unique, la conservation de l’édition canonique, le reçu après purge du cache et suppression de note, les éditions concurrentes, la demande unique, la course édition/demande, la pagination à dates égales et le refus d’un curseur d’un autre espace. La revue indépendante du code et de ces assertions n’a relevé aucun défaut bloquant ; la réussite réelle AWS reste distincte de cette revue.

Preuves opérateur privées : `journey02-deploy-c4d300d.log` et `journey02-deploy-c4d300d-summary.json`. Le reçu de création ne stocke pas le texte : il conserve un identifiant, une clé et un HMAC incluant la liaison. Il empêche un ancien retry de recréer une note après suppression ; les endpoints de purge/restauration seront validés dans leur propre parcours.

## Contrôles mobiles locaux exécutés

Les contrôles initiaux réussissent **65 tests mobiles dans 14 suites**, dont 19 nouveaux cas couvrant cartes, cache paginé, services, éditeur et vrai navigateur Expo. Les tests avec réponses différées contrôlent le changement de session/couple et le démontage avant réponse ; le dépôt ambigu conserve son corps et sa clé ; les conflits gardent la saisie jusqu’à un rechargement explicite. Le Router réel confirme l’abandon et laisse une révocation fermer l’éditeur sans réintroduire son texte.

Après les correctifs natifs et les nouveaux outils, lint et typecheck passent à nouveau ; **67 tests mobiles dans 15 suites**, **34 tests Node** (29 lanceur/déploiement, 5 transport SSH) et **15 tests Python** (8 inspecteur iOS, 7 Gmail) réussissent. Les deux nouveaux tests de reprise de l’espace utilisent les véritables providers et queries : doublon d’alerte reproduit avant correction, puis actualisation des notes et du bootstrap, conservation des cartes et distinction des erreurs vérifiées. La syntaxe des dix flows Maestro passe ; cela ne vaut pas réussite native des dix flows.

Les exports Metro Android et iOS réussissent après la correction des contrats, produisant leurs bundles Hermes. Ils ne sont pas des APK ou applications Simulator installables. Le dernier contrôle ciblé de carte masque une ancienne erreur réseau quand le polling a confirmé la demande ; ses deux tests passent.

Les SVG originaux ont des fichiers locaux non vides, des dimensions racine conservées et des slots explicitement raccordés dans les composants. Les premières vérifications iOS sont détaillées ci-dessous ; la couverture visuelle et native complète reste à terminer. Les fichiers `.maestro/v3-02/` décrivent ces étapes ; leur présence et leur syntaxe valide ne valent pas exécution réussie.

## Premier candidat exact et quotas cloud

Le checkout isolé de la révision GitHub **`072be5a27d7dfe474864fa4e380e6933365830a1`** a réussi lint, typecheck et **202 tests** : 118 API, 65 mobiles, 13 du lanceur et 6 du configurateur Gmail. Le rapport privé `.git/unsaid-builds/072be5a27d7dfe474864fa4e380e6933365830a1/validation.json` indique `validated`, sans erreur.

Cette même révision est déployée sur EC2. Les **48 intégrations sur AWS ont été réexécutées avec succès**, en 9,147 secondes ; les couches de compilation et tests unitaires backend ont été réutilisées depuis `c4d300d`, sans les présenter comme une nouvelle exécution. Migration déjà appliquée, rôle applicatif vérifié, API et worker sains ; HTTPS liveness/readiness 200 et révision exacte constatés à **04:08:28 UTC le 2 novembre 2026**. Le relevé de départ des deux comptes natifs confirme leur même couple `READY`, zéro note et zéro demande, `notesVersion=0`. Il ne contient aucun texte privé.

Le [build Android `173058a6-8e3a-4df8-b440-872cfdeef2bf`](https://expo.dev/accounts/merh/projects/Unsaid/builds/173058a6-8e3a-4df8-b440-872cfdeef2bf) est **`FINISHED`** pour le commit exact `072be5a27d7dfe474864fa4e380e6933365830a1`. L’[APK téléchargé](https://expo.dev/artifacts/eas/D7qAa8djauI42zykBBJwPjpAWhPNlXtuot2dtzZ-Nz8.apk) mesure **109 440 894 octets**, avec SHA-256 **`c7bf13a69b4760a2803cc90c266df8347c0d9473cc8615b6fe093b130dfd96d4`**. Son manifeste indique `com.merh.unsaid`, version `3.0.0`, `versionCode=36`, minimum API 24 et cible API 36, sans option de debug ou HTTP clair permissive. Preuve privée : `native-072be5a/android/artifact.json`. L’APK a ensuite été installé en mise à jour sans effacer la session sur le Samsung SM-A356B, Android 16 ; les résultats sont consignés ci-dessous.

La soumission iOS a été refusée : quota mensuel Free du compte `merh` épuisé, renouvellement annoncé le **1er décembre 2026**. Aucun build EAS iOS de ce candidat n’a été créé, aucun abonnement modifié. Le rapport historique indique `blocked_ios_quota`. Le propriétaire a depuis confirmé l’épuisement des quotas Expo et autorisé les compilations mobiles locales, y compris un conteneur si nécessaire pour le mobile ; le backend reste sur AWS. La barrière de livraison exige désormais les deux compilations locales complètes et leurs artefacts vérifiés, conformément à [la procédure de builds](../operations/v3-mobile-builds.md).

## Artefact iOS de test et résultats partiels

Un **repack Simulator de test** a été préparé avec l’outil officiel `@expo/repack-app@0.10.4`, puis installé sans réinitialiser la session sur l’iPhone 17 Pro Simulator iOS 26.4.1. Il combine le JavaScript exact du candidat `072be5a` avec le natif du build EAS post-fusion `ac800f39-6b38-4caa-85fa-4d9b8925f910`, révision `e7b64e9a478c94a705ca880be201e91ea27e7b0a`. Les fingerprints iOS source et candidat sont identiques : `d1c083b548c00a4c64f1b316331dacbe88822c33`. Les 154 fichiers natifs comparés, dont l’exécutable, les frameworks et le plist, sont inchangés ; le nouveau bundle et les quatre SVG des notes constituent les changements de contenu.

L’installation à **04:25:01 UTC** confirme `sessionReset=false` et le SHA-256 du bundle installé **`ed52a23426c33330783bf982f51a95372ba3d46a301050c6e797ea9851361802`**. L’app conserve `com.merh.unsaid`, version 3.0.0 et `CFBundleVersion=1` ; ces valeurs seules ne prouvent pas la révision JavaScript. La provenance complète est conservée dans `repack-ios-072be5a/README.md` et `provenance.json`, l’installation dans `native-072be5a/ios-repack/installation.json`. Le README de préparation décrit l’état antérieur à cette installation ; les résultats ci-dessous attestent l’exécution ultérieure.

Cet artefact permet des essais internes compatibles avec le [mécanisme Expo Repack](https://docs.expo.dev/build-reference/repack/). **Il ne constitue ni un EAS `FINISHED` du candidat iOS, ni un IPA pour iPhone physique, ni le build post-fusion requis.** Le blocage de quota et la barrière de livraison restent distincts de ces essais.

Les cinq rapports JUnit suivants comportent chacun un scénario réussi, zéro échec. Ils utilisent uniquement des textes synthétiques. Les chemins de preuve sont relatifs à `native-072be5a/ios-repack/`, hors Git.

| Contrôle iOS repack | Résultat constaté | Preuve et durée |
| --- | --- | --- |
| Brouillon après arrêt du processus — flow 08 | Saisie non déposée, arrêt/réouverture, nouvel éditeur sans ancien brouillon. Aucun dépôt en base. | `draft-process-retry/result.xml` — **19,426 s**. |
| Abandon puis dépôt — flow 01 | Confirmation d’abandon, reprise vide, dépôt réel puis retour à la carte auteur. | `compose-deposit/result.xml` — **25,133 s**. |
| Édition auteur — flow 02 | Modification de la note existante et retour à sa carte, sans nouveau dépôt. | `author-edit-bounded/result.xml` — **113,769 s**. |
| Note après redémarrage — flow 05 | Retour à l’espace et présence de la carte persistée après arrêt/réouverture. | `cold-restart/result.xml` — **8,260 s**. |
| Demande sur la note Android — flow 03 | Carte partenaire sans texte avant/après, un appui contrôlé, état « Envoyée » et retrait de l’action. | `partner-request/result.xml` — **9,950 s**. |

Les ajustements des sélecteurs iOS utilisent le label accessible de la carte auteur et le placeholder du champ vide. Ils concernent les tests, pas le produit `072be5a`. L’essai initial du flow 08 reste un **échec de sélecteur** (`Texte de ta note` introuvable), conservé dans `draft-process/result.xml` avec 21,886 secondes ; seul son retry corrigé est compté réussi. Pour l’édition, la première tentative avec `eraseText:10000` a été interrompue avant sauvegarde ; une expression de remplacement non prise en charge a ensuite échoué au parsing. Ces tentatives ne sont pas des réussites natives ni des défauts produit masqués. Le contrôle SQL effectué après interruption confirmait encore la note initiale en version 1.

## Persistance constatée après les essais iOS

Les checkpoints SSH lisent les seules métadonnées autorisées des deux comptes, sous le rôle `unsaid_app`, en transaction de lecture seule. Ils vérifient HTTPS et la révision serveur `072be5a` avant et après la lecture. Ils ne retournent ni texte, ni OTP, ni jeton. Tous les horaires suivants sont en **UTC, le 2 novembre 2026**.

| Checkpoint privé sous `native-072be5a/server-checkpoints/` | Heure du relevé | Résultat |
| --- | --- | --- |
| `ios-repack-after-draft-restart.json` | 04:30:21,095 | Même couple `READY`, **zéro note, zéro demande, `notesVersion=0`**. |
| `ios-repack-after-deposit.json` | 04:31:15,413 | **Une note iOS `PRIVATE`, version 1, `notesVersion=1`**, aucune demande. Création et mise à jour à 04:30:44,721. |
| `ios-repack-interrupted-edit.json` | 04:34:00,857 | Toujours une note version 1 ; aucun enregistrement provoqué par l’interruption du harnais. |
| `ios-repack-after-edit.json` | 04:38:17,581 | **La même note `PRIVATE`, version 2, `notesVersion=2`**, création inchangée et mise à jour à 04:37:42,209 ; aucune seconde note ni demande. |

Ces premiers relevés prouvent la persistance et l’absence de nouveau dépôt lors de l’édition. Le checkpoint ultérieur `both-notes-and-requests-ssm.json`, à **08:41:14,783 UTC**, confirme deux notes `PRIVATE` en version 2, une demande chacune, `notesVersion=6` et les deux comptes `READY`. La demande iOS sur la note Android est créée à 08:38:54,480, pendant l’essai contrôlé. La demande Android sur la note iOS existait déjà à 08:16:39, avant le flow03 de 08:22:35 : ne pas attribuer sa création à ce flow, qui a échoué car l’action était déjà remplacée par « Envoyée ».

## Android physique : résultats du candidat `072be5a`

L’APK est installé en mise à jour sans reset sur le Samsung SM-A356B sous Android16. Les chemins suivants sont relatifs à `native-072be5a/android/`, hors Git ; chaque succès comporte un rapport JUnit réel.

| Contrôle | Résultat | Preuve et durée |
| --- | --- | --- |
| Brouillon, abandon puis dépôt — 01 | Nouveau champ vide, dépôt réel Alpha avec clavier ouvert. | `phase01/result.xml` — **53,745 s**. |
| Édition — 02, reprise corrigée | Même note enregistrée Beta ; aucun nouveau dépôt. | `phase02-recovery/result.xml` — **20,964 s**. |
| Demande déjà envoyée — constat séparé | « Envoyée », action retirée et aucun texte iOS révélé ; ne prouve pas le déclenchement. | `phase03-confirmation-rerun/result.xml` — **4,961 s**. |
| Réception de la demande iOS — 04 | « Soleil demande le partage », Beta conservé et aucun bouton Partager. | `phase04/result.xml` — **3,356 s**. |
| Redémarrage — 05 | Espace et notes persistées retrouvés, textes partenaire absents. | `phase05/result.xml` — **8,029 s**. |
| Dépôt hors réseau — 06 | Erreur réseau, texte conservé, aucune mutation métier sur AWS. | `phase06/result.xml` — **22,050 s**. |
| Reprise — 07 | Un seul appui Réessayer, un seul nouveau dépôt. | `phase07/result.xml` — **5,714 s**. |
| Brouillon après arrêt — 08 | Saisie non déposée perdue, nouvel éditeur vide. | `phase08/result.xml` — **30,801 s**. |
| Retour système — 09 | Clavier masqué, confirmation ; continuer garde la saisie, abandonner la perd. | `phase09/result.xml` — **34,023 s**. |

Le watchdog de la coupure06 était borné à 120 secondes. Le téléphone est resté hors réseau **45,43 secondes** ; son état initial exact a été restauré (**Wi-Fi0, données mobiles1, avion0**) et le réseau mobile était `VALIDATED` avant07. Les relevés AWS avant et pendant la coupure ont exactement les mêmes notes, demandes, appartenances et versions. Le checkpoint `android-after-offline-retry.json`, à **08:51:42,041 UTC**, relève exactement une nouvelle note Android `PRIVATE` version1, aucune demande et `notesVersion` **6 → 7**. Les deux anciennes notes et demandes restent identiques. Le nouvel identifiant serveur correspond à celui de l’UI ; `phase07/uniqueness-safe.json` conserve ce rapprochement.

La première édition Android échoue avant sauvegarde : le tap centré plaçait le curseur au milieu, l’effacement laissait un suffixe. La reprise réussit après placement en fin de texte. Le nouveau sélecteur `95%, 90%` a ensuite vidé le champ sans correction ADB ; son abandon final retrouve Beta sans écriture. Le flow03 initial reste un échec, sa demande existant avant le test. Une capture au chemin absolu a aussi échoué dans un contrôle d’état ; la reprise au chemin relatif passe sans nouvel appui. Ces échecs sont conservés dans `validation-summary.md` et leurs dossiers de preuve.

## Outils et candidat corrigé

`12765410de0ee4622fb3a3c66efb66a4c6f8dc35` contient les trois corrections mobiles, le lanceur local et le transport SSM. Son checkout GitHub isolé réussit lint, typecheck et **234 tests** (118 API, 67 mobiles, 34 Node, 15 Python), avec un arbre final propre. Rapport privé `.git/unsaid-builds/12765410de0ee4622fb3a3c66efb66a4c6f8dc35/validation.json` : `validated`, aucune compilation demandée.

Le même candidat a été déployé via SSM : **48 intégrations AWS réussies en 10,078 secondes**, volumes conservés, migration déjà appliquée et cinq conteneurs sains. La compilation et les unités backend utilisent leurs couches inchangées en cache ; elles ne sont pas présentées comme réexécutées sur le serveur. Le contrôle HTTPS indépendant confirme liveness/readiness HTTP 200 et la révision exacte. Preuve opérateur : `journey02-deploy-ssm.log`.

L’accès SSM conserve clé SSH et vérification stricte d’hôte, fonctionne avec SCP et permet désormais ces déploiements sans liste d’IP du Mac. La seule ancienne règle entrante TCP22 a été supprimée après validation. IAM et ports 80/443 sont inchangés. [Procédure et limites d’authentification](../operations/v3-ssm-access.md).

Le Mac disposait d’environ 13 Gio libres au précontrôle, puis 15 Gio après réduction automatique du swap, sans SDK Android complet installé. Le simulateur et son runner ont été arrêtés en conservant leurs données. Le propriétaire ne peut pas libérer davantage d’espace actuellement : une tentative iOS bornée et un exécuteur Android sur l’EC2 existant sont préparés. Ces préparations ne constituent pas des builds réussis et aucune dépense d’abonnement n’est engagée.

## Défauts constatés et correctifs à revalider nativement

- Le contrôle iOS du texte long a échoué après 39,088 secondes : le masquage du clavier n’était pas fiable et la capture montrait une ligne recouverte par le bouton de sauvegarde. `7355d46` réserve désormais l’espace du bouton en réduisant la zone défilante. Le long brouillon a été abandonné ; le texte enregistré Beta est conservé. Le flow10 corrigé doit être rejoué sur le nouvel artefact.
- Le label accessible de la carte auteur iOS ne comprenait pas l’arrivée d’une demande. `41a98a6` ajoute cette information à l’annonce ; le test de composant passe. La réception visuelle sur Android ne vaut pas validation de cette annonce iOS.
- Après une perte réseau prolongée, l’espace pouvait afficher deux alertes identiques. `a1c1670` les déduplique et propose « Actualiser l’espace », qui recharge aussi le bootstrap. Le redémarrage de l’ancienne app iOS a rétabli réseau et session ; il ne prouve ni le nouveau réessai, ni une réception en direct pendant cette panne.

Les captures `editor-long-keyboard.png` et `list-author-request.png` restent des preuves de défauts du candidat `072be5a`, pas des captures du produit corrigé. Les trois correctifs ne sont présents ni dans son APK, ni dans son repack iOS.

## Validations encore nécessaires

La capture stable `ios-repack/editor-empty.png` a été comparée à Figma sans écart bloquant sur l’éditeur vide. La couverture complète des cartes, états de demande, clavier, texte long, thèmes et police agrandie reste à effectuer. Les premiers essais ne suffisent pas à déclarer la fidélité visuelle complète.

- Produire les deux artefacts complets du nouveau candidat par le lanceur local, puis installer et revalider les comportements corrigés et le parcours sur cette révision.
- Exécuter une nouvelle demande Android contrôlée sur une note sans demande préalable, puis sa réception iOS ; les états déjà observés ne remplacent pas ce déclenchement.
- Compléter pagination réelle, synchronisation et contrôles visuels applicables, dont texte long, geste de retour iOS, thèmes et police agrandie ; conserver les preuves serveur/RNTL séparées des essais natifs.

La PR reste en brouillon jusqu’aux deux builds et à la validation native complète. Aucune fusion ni ouverture du parcours suivant n’est autorisée par la seule réussite des tests automatiques.


## Première compilation iOS locale complète et reprise Android

Le candidat **`12765410de0ee4622fb3a3c66efb66a4c6f8dc35`** a été entièrement compilé sur le Mac, avec EAS CLI local 27.2.0, Node 22.22.2, pnpm 10.34.9, Xcode 27.1 et SDK Simulator 27.1. La tentative `ed9a2428-9986-4b21-96c1-b277cb1c4a41` termine avec code 0 le **2 novembre à 10:06:27,870 UTC**, après environ 29 min 44 s. L’archive mesure **32 740 482 octets**, SHA-256 **`810583a2a84d7254f1f2bb1baba1533825b391e79e940cb8435883aef0ddbde8`**. L’inspecteur vérifie `com.merh.unsaid`, version 3.0.0, binaire Mach-O Simulator et restrictions ATS. Les credentials temporaires ont été retirés. Il s’agit d’une compilation complète, distincte du repack précédent, mais pas du build post-fusion ni d’un IPA iPhone.

La tentative reste bornée par le garde-fou disque de 4 Gio ; le minimum relevé est **4 519 559 168 octets**. Le workspace natif temporaire est supprimé après le build. La première tentative, interrompue lors de l’installation faute de shim pnpm directement accessible à EAS, reste un échec conservé séparément. L’installation des shims Corepack privés corrige le prérequis sans changer le code produit.

L’application compilée a été installée sans reset sur l’iPhone 17 Pro Simulator iOS 26.4.1. L’empreinte du binaire installé est vérifiée ; preuves privées sous `native-1276541/ios-local/` :

- Flow01, abandon puis dépôt réel : **réussi, 38,853 s**, `compose-deposit/result.xml` ; checkpoint AWS : quatre notes, nouvelle note iOS privée version1, `notesVersion=8`.
- Flow02, édition de cette nouvelle note : **réussi, 17,500 s**, `author-edit/result.xml` ; checkpoint AWS : mêmes quatre notes, nouvelle note version2, `notesVersion=9`.
- Flow05, redémarrage et lecture de la note persistée : **réussi, 20,349 s**, `cold-restart/result.xml`.
- Flow08, perte du brouillon non déposé après arrêt du processus : **réussi, 28,686 s**, `draft-process-restart/result.xml`.
- Flow04, annonce accessible de la demande reçue : **réussi, 13,199 s**, `author-request-accessibility/result.xml`.
- Flow10, texte long, clavier et geste de retour : **réussi, 41,517 s**, `long-edit-and-swipe/result.xml`. Les captures montrent le texte séparé du bouton de sauvegarde, puis la confirmation du geste de retour et l’abandon sans écriture.
- Checkpoint AWS `native-f82da44/server-checkpoints/after-ios-long-discard.json`, **10:26:32,207 UTC** : toujours trois notes privées, note iOS en version2 et `notesVersion=7`, aucune mutation causée par ce brouillon.
- La capture `appearance/light-accessibility-medium-ready.png`, après réglage système, redémarrage et attente du véritable espace, révèle un logo tronqué, des initiales coupées et des actions de carte mal réparties. Les captures prises avant redémarrage ne prouvent pas l’application effective de la nouvelle taille. Les réglages initiaux clair/large sont restaurés. Cette validation reste en échec jusqu’au correctif et à sa relecture native.

Le candidat **`f82da441e56d0d293587d3090fc128bf8efdf38f`** contient ensuite l’exécuteur Android EC2. Son checkout GitHub isolé réussit lint, typecheck et **251 tests** : 118 API, 67 mobiles, 45 Node et 21 Python. Le déploiement SSM réussit **48 intégrations AWS en 9,619 s** et conserve les données. Les sources produit mobile/API sont inchangées depuis127 ; cela ne permet pas de présenter l’archive127 comme une compilation de f82.

L’image de toolchain Android a été réellement préparée sur l’EC2 existant, dans un conteneur limité à 1 CPU et 4 Gio : Node22.23.4, pnpm10.34.9, EAS27.2.0, Java17.0.21, build-tools37.0.0, plateforme37.0, NDK27.1.12297006 et CMake3.30.5. La tentative APK `1048e19f-e7ca-4e8b-b893-d7c67fd3ac74` du candidatf82 passe la préparation et le bundle puis **échoue dans `RUN_GRADLEW`**. Le moteur Docker ne signale pas d’OOM ; cela ne suffit pas à exclure un manque de mémoire dans la JVM. Les sorties brutes ne sont pas conservées pour protéger les secrets de signature ; aucun diagnostic précis n’est attribué rétrospectivement à cette tentative. Aucun APK n’a été produit.

Une vérification indépendante après cet échec confirme zéro conteneur/réseau de build restant, répertoire de tentative supprimé et API saine sur f82. Preuve privée `android-local-f82da44-cleanup-safe.json` ; elle ne transforme pas la tentative en réussite. La PR15 reste en brouillon, dans l’attente du candidat corrigé, de ses deux artefacts et des validations natives restantes.

Le correctif de grande police conserve le logo comme graphique accessible, adapte les pastilles et dispose les actions sous les détails lorsque le texte grandit, sans plafonner les textes principaux. Les trois nouveaux tests passent avec **70 tests mobiles**, lint et typecheck. La nouvelle mise en page attend sa validation native ; le contrôle de l’éditeur sombre agrandi sur le fullbuild127 passe séparément en **15,044 s**, sans coupure visible du texte.


## Candidat c64 : contrôles exacts, visuel et pagination

`c64dc5ae1c3603d2fe495c1a940018e4ed90ceb0` réussit les contrôles depuis son checkout GitHub isolé : lint, typecheck et **258 tests** (118 API, 70 mobiles, 48 Node et 22 Python). Son déploiement SSM réussit **48 intégrations** dans4suites ; cinq services sains et HTTPS200 sur la révision exacte sont vérifiés indépendamment. Rapport privé `journey02-deploy-c64dc5a-summary.json`.

Pour contrôler la correction de grande police avant une nouvelle compilation complète, un repack iOS de test combine le natif entièrement compilé127 avec le JavaScript c64. Les fingerprints iOS sont identiques (`d1c083b548c00a4c64f1b316331dacbe88822c33`), les configurations/dépendances natives n’ont pas changé et l’exécutable ainsi que le plist restent identiques. Le nouveau bundle installé sans reset a l’empreinte **`a55c4b188f0568abfb452f49218dbfceebaf0578e18d0155aab0832b03c818ac`**. Provenance `repack-ios-c64dc5a-visual/proof.json`, installation et contrôles sous `native-c64dc5a/ios-visual-repack/`. **Ce repack n’est pas une compilation complète de c64 et ne satisfait pas le build final.**

Le rendu normal reste conforme aux références déjà relevées. Après réglage système, redémarrage et attente du chargement, les captures de police `accessibility-medium` en clair et sombre montrent le logo entier, les initiales non coupées et la commande Demander complète. Le flow `large-states` passe en **38,091 s** : état Envoyée et demande reçue intégralement lisibles après défilement. Le flow `large-fixed-write` passe en **49,383 s** : le bouton d’écriture ouvre toujours un nouvel éditeur en fin de longue liste. Aucun défaut de disparition du bouton n’est confirmé. Les réglages initiaux clair/large sont restaurés.

Le test de pagination crée17 notes synthétiques par l’interface réelle. La première tentative échoue après14 dépôts (136,193 s), un appui suivant n’ayant pas ouvert l’éditeur ; cette tentative reste conservée. Une reprise limitée aux trois créations restantes, avec attente des animations, passe en **43,111 s** et retrouve l’ancienne note sur la seconde page. Les checkpoints AWS sous le rôle applicatif en lecture seule relèvent **4 → 18 → 21 notes** et `notesVersion` **9 → 23 → 26**, sans doublon ; les anciennes notes et demandes restent conservées. Les données du couple de test sont synthétiques. Le scénario de défilement devra aussi être vérifié sur les artefacts finaux.

La perte réseau native du simulateur iOS reste non validée : les interfaces publiques installées ne proposent pas de coupure limitée à cet appareil, et la connexion du Mac n’a pas été interrompue. Les tests RNTL de reprise et l’essai Android hors réseau sont des preuves séparées, pas un succès natif iOS.

## Deuxième essai Android et sonde des permissions

La tentative c64 `18af43a6-d104-410b-8bff-d26441489e2b` utilise la nouvelle image avec CMake explicitement sélectionné, passe le bundle, puis échoue pendant Gradle avec **`CONTAINER_FAILED` / `FILESYSTEM_PERMISSION`**, sans APK. Cette catégorie n’identifie pas à elle seule la cause finale : le collecteur pouvait aussi relever un message non fatal antérieur. Aucun diagnostic plus précis n’est inventé à partir d’un log brut non conservé.

La vérification SSM confirme le nettoyage et l’API saine sur c64. Une sonde sans source ni secret, sans réseau, sous le même utilisateur et avec les mêmes montages reproduit une incompatibilité : `/tmp` et `/home/node` sont `noexec` ; un exécutable copié y échoue avec errno13, tandis que le même fichier s’exécute sous `/work/tmp`. Java conserve `java.io.tmpdir=/tmp` malgré `TMPDIR=/work/tmp`. CMake, Ninja, clang et Java installés s’exécutent correctement. Preuve `android-image-c64-permissions.json`, nettoyage `android-local-c64dc5a-cleanup.json`. Cette reproduction justifie de diriger les temporaires Java vers le dossier de travail exécutable, sans lever la protection des tmpfs ; elle ne prouve pas rétrospectivement l’origine exacte de l’échec c64.

Le simulateur et son runner sont ensuite arrêtés sans effacer leurs données. Seuls les anciens node_modules du checkout072 et des caches régénérables du runner sont supprimés ; artefacts, rapports et produits natifs du runner sont conservés. Le nouveau build iOS attend la stabilisation de l’exécuteur Android et le budget disque requis. La PR reste en brouillon.

Le préflight Java corrigé a ensuite été réellement exécuté sur l’image c64, uid1000, racine readonly, réseau désactivé, 1CPU/512Mio : la JVM crée et exécute son fichier temporaire dans `/work/tmp`, tandis que `/tmp` reste `noexec`. La sonde et son dossier sont nettoyés, puis HTTPS et la révision API sont revérifiés. Preuve `android-java-preflight-corrected-probe.json`. Le correctif fournit aussi un acquittement obligatoire au résultat du build et des diagnostics de phase finale ; la nouvelle compilation applicative reste à exécuter.


## Essai a0 et diagnostic Gradle vérifié

Le candidat `a0e84b70448551b4e50462c12c31f27919b155a2` réussit lint, typecheck et **262 tests** depuis GitHub (118 API, 70 mobiles, 51 Node, 23 Python), ainsi que **48 intégrations AWS** lors de son déploiement. Le troisième essai Android, `4972cb5a-6123-481c-9b66-f289d0cd49dc`, échoue après915,3secondes avec `FILESYSTEM_PERMISSION`, sans APK. Le réglage des temporaires Java n’a donc pas suffi ; aucune causalité certaine ne lui est attribuée. Nettoyage et API saine sur a0 sont confirmés dans `android-local-a0e84b7-cleanup.json`.

Le collecteur est ensuite renforcé pour projeter uniquement la section finale Gradle : types de tâche/projet, exceptions publiques autorisées, opérations, errno, racines fixes et empreintes des chemins. Les métadonnées stat/access des seuls chemins de travail autorisés sont lues avant nettoyage, sans ouvrir leurs contenus. Aucun texte brut, URL, environnement ou argument de signature n’est sérialisé. Un init script émet trois booléens sur le répertoire temporaire Java, le Gradle user home et la valeur Java attendue ; il ne publie pas ces valeurs variables. Les projections sont filtrées dans le conteneur, le superviseur et le lanceur, puis conservées dans le rapport commun même lors d’un échec.

Une mini-exécution **réelle de Gradle9.4.1**, distribution officielle vérifiée, provoque un refus d’exécution volontaire sous `/tmp` : la projection retrouve `process_start`, errno13, les exceptions Java/Gradle, mode0700 et `execute=false`, avec trois booléens d’environnement vrais. Elle s’exécute sans app ni secret, réseau désactivé, 1CPU/512Mio et JVM128Mio/Metaspace192Mio. La sonde, ses fichiers et la distribution temporaire sont supprimés ; l’API reste saine. Preuve `gradle-synthetic-projection-proof.json`. Le test de longue trace conserve aussi une cause imbriquée tardive grâce à une tête et une queue bornées. Cette validation justifie un nouvel essai de diagnostic applicatif ; elle ne résout ni ne localise encore l’erreur réelle a0.

Un APK **de test uniquement**, repack du natif072 et du JavaScript a0 issu d’un checkout détaché exact, est préparé pour profiter de la disponibilité du Samsung. Les fingerprints Android sont identiques (`cb5503cec341b49f0fc6fc0ea888af3a67979ac9`), le certificat existant est conservé et les credentials temporaires sont supprimés. Le DEX et112bibliothèques natives sont identiques ; le manifeste conserve sa sémantique, mais APKtool réencode des ressources. SHA-256 du paquet : `a1c31ab0e3706d1ba65e27666ab515ac18c8f4d662a255d4cbddb544ce40eee0`,110754516octets. Provenance `repack-android-a0e84b7-test/provenance.json`. Sa préparation ne prouve ni installation ni validation native et ne remplace toujours pas le build complet.


## Candidat 1f6 : diagnostic SDK et essais Samsung repris

Le checkout GitHub exact `1f6c0d6499222d2435febab79179a202bf11a310` réussit lint, typecheck et **271 tests** : 118 API, 70 mobiles, 59 Node et 24 Python. Son déploiement réussit **48 intégrations AWS**, avec HTTPS live/ready200 sur la révision exacte. La quatrième tentative Android `869dafbc-8f9c-4aea-9c07-c57946ca5606` échoue après905,8secondes. Aucun APK complet n’est produit.

La projection relève `TaskDependencyResolveException` et `EvalIssueException`, avec la racine SDK `/opt/android` non inscriptible pour uid1000. Les trois réglages Java/Gradle vérifiés dans la JVM sont vrais. L’inventaire indépendant ne trouve que build-tools37.0.0. Les sources exactes AGP9.2.1/common32.2.1 établissent que les modules Android sans version explicite utilisent build-tools36.0.0 ; le template de l’app Expo58 force37.0.0, alors que les bibliothèques concernées conservent le défaut AGP. Le correctif prépare les deux versions dans l’image, sans rendre le SDK inscriptible pendant la compilation. La validation ciblée avant/après réussit ensuite : le projet Gradle synthétique reproduit le manque de36.0.0, puis produit un AAR après le seul ajout de ce composant, sous les mêmes limites1CPU/512Mio et SDK non inscriptible. La première variante de la fixture omettait les dépôts Maven du projet et reste conservée ; la comparaison corrigée est dans `agp-library-before-after-proof-r2.json`. Une nouvelle compilation complète de l’application reste nécessaire. Preuves privées `android-local-1f6c0d6-result.md` et `android-sdk-inventory-1f6c0d6.json`. Le nettoyage confirme zéro conteneur/réseau/répertoire temporaire et l’API saine.

L’APK de test a0 est ensuite installé sur le Samsung via `adb install -r`, **sans reset de session**. L’empreinte de `base.apk` sur le téléphone correspond au paquet préparé : `a1c31ab0e3706d1ba65e27666ab515ac18c8f4d662a255d4cbddb544ce40eee0`. Le démarrage READY passe en **11,140 s**. Cet APK combine toujours le natif072 et le JavaScript a0 ; il ne constitue pas une compilation complète du candidat.

Les essais et captures restent sous `native-a0e84b7/android-repack/` :

- Flow08 : **36,679 s**, brouillon non déposé perdu après arrêt du processus, session retrouvée.
- Flow09 : **37,735 s**, Retour système, confirmation, continuation et abandon conformes. Le checkpoint après ces deux scénarios reste strictement identique au baseline :21notes et `notesVersion=26`.
- Le premier flow01 échoue avant tout dépôt après36,292s : le tap Retour masque le clavier sans afficher la confirmation. La reprise confirme continuation/abandon puis dépose une nouvelle note unique ; elle échoue ensuite sur l’assertion immédiate de carte, la liste étant restée défilée sur les anciennes notes. Un défilement de contrôle retrouve Alpha en **12,174 s**. Aucun second dépôt n’est envoyé. La création réelle, le rapprochement de l’UUID UI avec le serveur et les échecs du scénario sont conservés séparément ; ils ne deviennent pas artificiellement un flow01 réussi.
- Flow02 : **26,289 s**, même note Android passée de Alpha à Beta. Le serveur confirme22notes, nouvelle note privée version2 et `notesVersion=28`.
- Flow05 : **11,389 s**, redémarrage avec session et note persistée.
- Nouvelle demande Android sur une note iOS sans demande préalable : **12,654 s**, un appui, état Envoyée, action retirée, contenu privé absent. Le checkpoint confirme exactement une demande à **12:36:41,876 UTC**, toujours22notes et `notesVersion=29` ; les autres données restent inchangées.

La réception est observée sur le repack iOS c64 déjà documenté, sans redémarrage ni actualisation manuelle entre l’état initial sans demande et l’état reçu. Le label de la carte ciblée devient « Modifier ta note : Message iOS local Beta, Doudou demande le partage » ; la capture relue montre la demande complète et aucun bouton Partager. L’observation prolongée passe en **6,799 s**. Sa première fenêtre de93,316s a expiré avant l’appui Android et reste conservée comme échec de coordination, sans être présentée comme une panne de synchronisation. Preuves `native-c64dc5a/ios-visual-repack/live-request-ready/` et `live-request-reception-resume/`.

Le scénario partagé de dépôt recherche désormais explicitement la nouvelle carte en remontant la liste après le retour, au lieu de supposer qu’elle est déjà en haut. Les compilations complètes finales, les validations correspondantes et l’essai de panne réseau iOS restent à terminer avant fusion.

La demande inverse est ensuite vérifiée sur la nouvelle note Android : préparation iOS sans demande en **12,193 s**, un appui et confirmation Envoyée en **8,365 s** ; le texte Android reste absent côté iOS. Android observe le label complet « Soleil demande le partage » en **36,735 s**, attente avant l’appui incluse, sans redémarrage ni actualisation. Le checkpoint `native-1f6c0d6/server-checkpoints/after-ios-reverse-request.json` confirme22notes, `notesVersion=30` et exactement la nouvelle demande iOS à **12:40:34,875 UTC** ; la note Android reste privée version2 et aucune autre donnée ne change. Ces essais bidirectionnels restent liés aux deux repacks de test documentés. Le simulateur et son runner sont arrêtés après les essais, sans suppression des données.

La hiérarchie Maestro du Samsung explique le premier échec Retour : le bouton système `com.android.systemui:id/back` et celui de l’application ont tous deux le label Retour, avec le bouton système en premier. Le sélecteur ciblé au-dessus du champ de note réussit en **16,063 s**, clavier ouvert : confirmation, conservation de la saisie puis abandon. Le flow partagé utilise cette relation ; le produit n’a pas été modifié pour corriger le test.

À police système1,5, les contrôles Android passent en clair (**73,360 s**) et sombre (**31,753 s**). Les captures relues montrent logo/initiales, demande reçue, action Demander et texte long lisibles. Le bouton de dépôt reste séparé du texte et au-dessus du clavier. Le texte saisi est replié automatiquement ; Maestro ayant aplati les retours à la ligne de la fixture, cet essai n’est pas une preuve de saisie de paragraphes distincts. Les réglages initiaux font0,8/thème sombre sont restaurés et vérifiés, le watchdog de restauration désarmé. Le contrôle explicite du bouton d’écriture après long défilement sombre reste séparé.

Ce document constitue le relevé disponible avant le gel du prochain candidat. Les résultats de sa compilation et les essais ultérieurs sont consignés dans les manifestes opérateur et dans la PR15 ; leur réussite ne doit pas être déduite de ce relevé. Le premier nouvel essai Android hors réseau a atteint sa borne65s avec les paramètres système au premier plan : les radios ont été restaurées et vérifiées, mais aucun succès du scénario n’est attesté. La reprise doit vérifier l’application au premier plan avant la coupure, puis l’unicité serveur après le réessai.
