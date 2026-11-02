# Validation V3 — parcours 03 : partage immédiat et programmé

Branche `codex/v3-03-partages`, issue de `origin/v3/base` à `4d734071bcd5739cd3054ceacbbcaf6a5f36efbc`, après fusion et vérification des deux builds du parcours 02. **Validation en cours : aucune fusion de ce parcours n’est encore déclarée.**

Le périmètre et les contrats sont décrits dans `docs/api/journey-03.md`. Références Figma V3 consultées : panneaux `247:924`, `248:383`, `248:617`, `247:957`, variantes de carte `245:427`, `245:442`, `245:457`, `245:473`, `245:515`, `245:530`, discussion initiale `303:1164`. Les composants, espacements, typographies et SVG locaux proviennent de ces nœuds ; les captures servent de référence de contrôle.

Les contrôles de travail portent sur : partage par l’auteur seul ; programmation future définitive ; choix DST explicite ; absence de contenu partenaire avant échéance ; droit de lecture à l’échéance même sans worker ; discussion unique ; reprises de jobs et requêtes ; aucune recréation après purge ; synchronisation REST/Socket.IO et révocation ; interfaces lisibles en grande police ; redémarrage et navigation.

À consigner avant fusion : révision GitHub gelée, lint/types/unités exacts, intégrations AWS, déploiement sain, compilations complètes Android et iOS avec empreintes, essais natifs et comparaison visuelle, revue indépendante, puis résultats du lanceur après fusion. Les doubles unitaires ne remplacent aucune de ces validations.

## Résultats intermédiaires du 3 novembre 2026

Le candidat `75591593f83bf7f33d137358589b1bd456218165` a passé le lint, les types et 438 contrôles locaux, ainsi que 69 tests d’intégration isolés sur AWS. L’API et le worker de staging exécutent cette révision. Les deux compilations natives complètes sont vérifiées : iOS sur le Mac et APK universel sur l’EC2 existante, avec EAS local. Il ne s’agit pas de builds EAS cloud.

La livraison Android a nécessité une récupération après l’échec du lanceur local alors que le travail distant continuait. L’échec initial est conservé. Le superviseur distant a publié l’APK et nettoyé ses ressources ; sa réussite est attestée par ce chemin de contrôle et les inspections ultérieures, sans inventer une réponse finale qui n’a pas été reçue. Le lanceur a ensuite revérifié les deux artefacts du même commit. Cette récupération reste explicitement identifiée dans le rapport privé.

Sur ces binaires, les partages immédiats ont été lus dans les deux sens Android/iOS, sans actualisation forcée. Les reprises à froid, annulations, Retour Android, thèmes clair/sombre, grande police et refus du partage sans connexion ont également été contrôlés. L’appui Android après ouverture du panneau puis coupure réseau a affiché l’indisponibilité ; la note est restée privée et aucun partage n’est parti après restauration. Les erreurs et refus des harnais sont conservés avec les essais qui les remplacent.

La programmation courte n’est pas encore validée. Le scénario `04` a échoué avant tout geste : Maestro 2.12.0 convertit les coordonnées de défilement en entiers avant d’évaluer les variables. `check-syntax` seul ne détecte pas ce défaut. Le scénario doit être rendu avec les coordonnées observées sous forme littérale, puis contrôlé avec le parseur réel avant son exécution. Les deux notes prévues pour ces essais restent privées ; les horaires préparés n’ont pas été soumis.

Le générateur `scripts/render-schedule-flow.mjs` corrige ce défaut sans modifier l’application. Sept nouveaux tests portent le total local à 445, avec lint et typage réussis. Le parseur JVM de Maestro 2.12.0 charge effectivement le scénario rendu et ses helpers. Un contrôle intermédiaire sur le binaire iOS `7559159`, explicitement `TEST_ONLY` avec le nouveau harnais haché, a sélectionné `00:50`, retrouvé cette valeur dans le calendrier puis fermé le panneau sans soumission. L’essai Android correspondant a été refusé avant Maestro parce que le Samsung n’était plus détecté ; il n’est pas déclaré réussi. Ces preuves ne remplacent pas les builds et validations du candidat corrigé.

Restent à attester sur le candidat corrigé : programmation réciproque, demande sans révélation anticipée, ouverture à l’échéance, récupération du partenaire après indisponibilité de l’API, reprises, puis retrait d’une discussion montée après révocation et reconnexion des deux comptes. Les résultats intermédiaires ci-dessus ne constituent ni une validation finale de ce parcours, ni une autorisation de fusion sans ces contrôles.
