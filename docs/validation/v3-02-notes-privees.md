# Validation V3 — parcours 02 : dépôt privé et demande de partage

État : **backend déployé et contrôle du candidat GitHub réussi ; build Android en cours, build iOS refusé pour quota EAS épuisé. Validation native non exécutée et parcours non fusionné.** Branche `codex/v3-02-notes-privees`, créée depuis `v3/base` à `e7b64e9a478c94a705ca880be201e91ea27e7b0a` après réussite du déploiement, des contrôles et des deux builds post-fusion du parcours 01. [PR #15 en brouillon](https://github.com/edm-r/Unsaid/pull/15).

## Périmètre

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

Lint et typecheck passent. **65 tests mobiles dans 14 suites** passent, dont 19 nouveaux cas couvrant cartes, cache paginé, services, éditeur et vrai navigateur Expo. Les tests avec réponses différées contrôlent le changement de session/couple et le démontage avant réponse ; le dépôt ambigu conserve son corps et sa clé ; les conflits gardent la saisie jusqu’à un rechargement explicite. Le Router réel confirme l’abandon et laisse une révocation fermer l’éditeur sans réintroduire son texte.

Les exports Metro Android et iOS réussissent après la correction des contrats, produisant leurs bundles Hermes. Ils ne sont pas des APK ou applications Simulator installables. Le dernier contrôle ciblé de carte masque une ancienne erreur réseau quand le polling a confirmé la demande ; ses deux tests passent.

Les SVG originaux ont des fichiers locaux non vides, des dimensions racine conservées et des slots explicitement raccordés dans les composants. La géométrie rendue, les gestes, le clavier et les reprises sur appareils restent à valider nativement. Les fichiers `.maestro/v3-02/` décrivent ces étapes ; leur présence ne vaut pas exécution réussie.

## Candidat exact et blocage iOS

Le checkout isolé de la révision GitHub **`072be5a27d7dfe474864fa4e380e6933365830a1`** a réussi lint, typecheck et **202 tests** : 118 API, 65 mobiles, 13 du lanceur et 6 du configurateur Gmail. Le rapport privé `.git/unsaid-builds/072be5a27d7dfe474864fa4e380e6933365830a1/validation.json` indique `validated`, sans erreur.

Cette même révision est déployée sur EC2. Les **48 intégrations sur AWS ont été réexécutées avec succès**, en 9,147 secondes ; les couches de compilation et tests unitaires backend ont été réutilisées depuis `c4d300d`, sans les présenter comme une nouvelle exécution. Migration déjà appliquée, rôle applicatif vérifié, API et worker sains ; HTTPS liveness/readiness 200 et révision exacte constatés à **04:08:28 UTC le 2 novembre 2026**. Le relevé de départ des deux comptes natifs confirme leur même couple `READY`, zéro note et zéro demande, `notesVersion=0`. Il ne contient aucun texte privé.

EAS a créé le [build Android `173058a6-8e3a-4df8-b440-872cfdeef2bf`](https://expo.dev/accounts/merh/projects/Unsaid/builds/173058a6-8e3a-4df8-b440-872cfdeef2bf), encore en cours au dernier relevé. La soumission iOS a été refusée : quota mensuel Free du compte `merh` épuisé, renouvellement annoncé le **1er décembre 2026**. Aucun build iOS de ce candidat n’a été créé, aucun abonnement modifié. Le rapport candidat indique `blocked_ios_quota` ; ne pas relancer les deux plateformes et créer un doublon Android pour retenter iOS.

La PR reste en brouillon jusqu’à résolution du build iOS et validation native complète. Aucune fusion ni ouverture du parcours suivant n’est autorisée par la seule réussite des tests automatiques.
