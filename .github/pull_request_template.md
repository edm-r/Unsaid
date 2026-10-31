## Résultat

<!-- Parcours concerné, comportement livré et références Figma V2. -->

## Validation

- [ ] Parcours complet, y compris les états alternatifs et les retours arrière
- [ ] Fidélité à la charte et à l’UX Figma V2 vérifiée sur Android et iOS
- [ ] Tests du parcours effectués (préciser les commandes et les résultats)
- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] Limites et validations manquantes explicitement signalées

<!-- Pour une PR d’infrastructure, indiquer les lignes non applicables et les contrôles de remplacement. -->

## Livraison

- Branche cible : `Dev`
- Commits au format Conventional Commits
- Fusion autorisée à l’agent après validation complète ; aucun accord supplémentaire requis.
- Après le merge : récupérer `origin/Dev`, vérifier le commit, puis exécuter `node scripts/build-dev.mjs --commit <SHA complet>` et conserver le rapport EAS.
- Quota Actions épuisé : joindre les résultats des contrôles locaux au commit concerné. La validation native des parcours reste obligatoire.
