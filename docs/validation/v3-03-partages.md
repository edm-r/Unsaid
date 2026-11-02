# Validation V3 — parcours 03 : partage immédiat et programmé

Branche `codex/v3-03-partages`, issue de `origin/v3/base` à `4d734071bcd5739cd3054ceacbbcaf6a5f36efbc`, après fusion et vérification des deux builds du parcours 02. **Validation en cours : aucune fusion de ce parcours n’est encore déclarée.**

Le périmètre et les contrats sont décrits dans `docs/api/journey-03.md`. Références Figma V3 consultées : panneaux `247:924`, `248:383`, `248:617`, `247:957`, variantes de carte `245:427`, `245:442`, `245:457`, `245:473`, `245:515`, `245:530`, discussion initiale `303:1164`. Les composants, espacements, typographies et SVG locaux proviennent de ces nœuds ; les captures servent de référence de contrôle.

Les contrôles de travail portent sur : partage par l’auteur seul ; programmation future définitive ; choix DST explicite ; absence de contenu partenaire avant échéance ; droit de lecture à l’échéance même sans worker ; discussion unique ; reprises de jobs et requêtes ; aucune recréation après purge ; synchronisation REST/Socket.IO et révocation ; interfaces lisibles en grande police ; redémarrage et navigation.

À consigner avant fusion : révision GitHub gelée, lint/types/unités exacts, intégrations AWS, déploiement sain, compilations complètes Android et iOS avec empreintes, essais natifs et comparaison visuelle, revue indépendante, puis résultats du lanceur après fusion. Les doubles unitaires ne remplacent aucune de ces validations.
