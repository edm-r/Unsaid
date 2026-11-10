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
| Référence V3, copies et panneaux | Contextes et captures consultés ; comparaison native à faire |
| Contrats, migrations, concurrence et autorisations | En cours |
| Lint, types et tests unitaires du candidat exact | À exécuter |
| Intégrations isolées PostgreSQL/Redis/S3 sur AWS | À exécuter ; aucun backend local |
| Suppression effective, reprise et restauration isolée | À exécuter |
| Compilations Android ARM64/universel et iOS Simulator | À lancer sur candidat stabilisé |
| Parcours natif iOS | À exécuter sur le nouveau build |
| Parcours natif Android | En attente de disponibilité explicite du Samsung |
| Revue indépendante, PR, fusion et lanceurs après fusion | À effectuer après les validations précédentes |

Le Samsung reste indisponible selon la dernière instruction du propriétaire. Aucune commande ADB, capture ou lecture de cet appareil ne doit être exécutée avant sa remise à disposition explicite. Le suivi du minuteur facultatif du parcours 04 reste déclaré dans sa propre validation et n'est pas effacé par ce nouveau parcours.
