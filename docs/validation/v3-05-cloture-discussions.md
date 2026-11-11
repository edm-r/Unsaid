# Validation V3 — parcours 05 : clôture à deux

Branche `codex/v3-05-cloture-discussions`, créée depuis `origin/v3/base` à `47766e6eda3fa4ce497e790faae3924d558d016a`, après livraison de la PR #18 et réussite des deux lanceurs après fusion. **Implémentation en cours ; ce parcours n'est pas encore validé ni livré.** La séparation et le nouveau cycle restent réservés au parcours 06.

## Référence et comportement attendu

Stack 2.3, sections 9, 16.4 et 16.5. Les contextes Figma V3 et leurs captures ont été relus le 10 novembre 2026 : [vue d'ensemble `475:1161`](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=475-1161), proposition `475:1268`, examen `475:1496`, attente de l'auteur `475:1310` et demande reçue `475:1412`. La liste finale retire le fil sans confirmation supplémentaire. Les composants existants, les couleurs, les fontes et les panneaux sont réutilisés. Les confirmations doivent aussi nommer la note d'origine, conformément à la décision du propriétaire qui complète les copies Figma.

La proposition confirmée vaut premier accord. Le chat reste ouvert et accepte les messages tant qu'une seconde personne n'a pas consenti. « Garder la discussion », la fermeture du panneau et « Plus tard » n'accordent rien ; « Plus tard » conserve la demande. Deux appels du même compte ne constituent jamais deux accords. Deux panneaux ouverts avant l'arrivée de la demande peuvent chacun fournir un accord explicite valide.

Le second accord rend immédiatement le fil inaccessible. L'application retire ses données, arrête la capture ou la lecture concernée et revient directement à la liste, sans bannière ni popup finale. La suppression inclut la note d'origine, les textes, les vocaux, les fragments, les demandes et les références devenues invalides. Les reçus techniques sans contenu empêchent une relance de recréer le fil. La clôture reste une action en ligne ; elle n'entre jamais dans la file SQLCipher d'envois différés.

## Contrat et garanties à vérifier

`GET` et `POST /v1/couples/:coupleId/discussions/:discussionId/closure` partagent la projection courante : `OPEN`, `PENDING` avec l'accord du compte courant, ou `DELETED`. Le `POST` exige un UUID d'idempotence et un accord explicite à la version de consentement incluant la note d'origine. Un événement sans contenu `discussions:lifecycle` demande une nouvelle lecture autorisée ; il ne donne pas à lui seul un droit de lecture ou de suppression.

La clôture doit être sérialisée avec les envois et les finalisations audio. Un message accepté avant le second accord fait partie des données supprimées ; une écriture après est refusée. Les réponses réseau tardives et les anciennes notifications ne doivent pas restaurer une carte, un historique ou un fichier. L'effacement des objets privés doit pouvoir reprendre après panne. Le registre indépendant et la procédure de restauration doivent empêcher de réexposer un historique supprimé ; l'effacement instantané de toutes les copies physiques de sauvegarde n'est pas revendiqué.

## État des validations

| Contrôle | État |
| --- | --- |
| Référence V3, copies et panneaux | Contextes et captures consultés ; panneaux, bannières et compositeur comparés sur les deux plateformes pour `3303acd` |
| Contrats, migrations, concurrence et autorisations | Implémentés ; revue indépendante effectuée, contrôles à reprendre sur le candidat corrigé |
| Lint, types et tests unitaires du candidat exact | `3303acd` : lint/types et 682 contrôles réussis ; nouvelle révision à vérifier |
| Intégrations isolées PostgreSQL/Redis/S3 sur AWS | `3303acd` : 92 tests réussis, dont 10 avec S3 réel ; nouveau déploiement à vérifier |
| Suppression effective, reprise et restauration isolée | `3303acd` : restauration réelle de deux instantanés isolés et réconciliation du registre vérifiées ; provenance conservée |
| Compilations Android ARM64/universel et iOS Simulator | Trois artefacts complets de `3303acd` vérifiés ; nouveaux builds requis pour le correctif |
| Parcours natif iOS | Essais de clôture réalisés sur `3303acd` ; défaut du premier appui après capture, reprise sur le nouveau build requise |
| Parcours natif Android | Samsung rendu disponible ; trois cas réalisés sur `3303acd`, même défaut du premier appui ; lecture et file différée à terminer |
| Revue indépendante, PR, fusion et lanceurs après fusion | À effectuer après les validations précédentes |

Les nombres et artefacts ci-dessus appartiennent exclusivement à `3303acdcf1569ef2c6e1489357c4c82d2d67a7f0`. Ils ne valident pas les modifications suivantes. L'APK ARM64 a été installé en conservant la session ; l'installation a été réconciliée par lecture de l'appareil après un délai dépassé du processus ADB, sans requalifier ce processus en réussite. L'APK universel de cette révision n'a pas été installé. La compilation iOS a utilisé une seule construction cloud gratuite sur `@edmr/unsaid`, rendue nécessaire par l'espace insuffisant du Mac ; Android a compilé sur EC2. Les rapports privés conservent les empreintes, versions et limites de chaque observation.

Après une clôture distante pendant le maintien du micro, le premier appui sur « Écrire une note » n'ouvrait pas l'éditeur, sur les deux plateformes ; seul le second fonctionnait. Ce contre-exemple bloque la livraison. Un harnais exécutant les véritables modules React Native Responder, TouchHistory et Pressability reproduit conditionnellement ce comportement lorsque la fin du toucher d'une vue démontée n'est pas transmise. Le filtrage exact de cet événement initial n'a pas été capturé sur les appareils : cette cause ne constitue donc pas une trace native prouvée. Le correctif doit aussi préserver les touches multiples, les annulations, la sélection de texte et l'absence de dispatch DOM vers une cible nulle. La première version limitée aux fins de toucher a été rejetée en revue pour déséquilibre du suivi après un début sans cible ; ses premiers résultats verts restent insuffisants.

Un autre test avec le véritable routeur a confirmé qu'une discussion conservée sous le Profil ne doit pas remplacer l'écran au-dessus d'elle lorsqu'elle se clôture. L'arrêt de sa capture et de son lecteur reste immédiat ; seule sa navigation attend qu'elle soit de nouveau focalisée. Ces deux corrections exigent une nouvelle révision GitHub vérifiée, des compilations complètes et une reprise native avant fusion. La PR #19 reste en brouillon tant que ces contrôles manquent.

Le Samsung est disponible pour les tests selon la confirmation explicite du propriétaire. Le suivi du minuteur facultatif du parcours 04 reste déclaré dans sa propre validation et n'est pas effacé par ce nouveau parcours.
