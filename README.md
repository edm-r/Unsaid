# Unsaid V3

Monorepo pnpm pour le mobile Expo/React Native et l’API NestJS. La référence fonctionnelle est [la stack V3](unsaid-stack-technique-complete.md) ; les règles de livraison sont conservées dans [AGENTS.md](AGENTS.md).

- `apps/mobile` : application Expo SDK 58, routes dans `src/app`.
- `apps/api` : API, worker, migrations Prisma et tests backend.
- `packages` : contrats partagés au fur et à mesure des parcours.
- `infrastructure` : déploiement Docker Compose sur le serveur AWS.
- `scripts` : vérification et builds de la révision GitHub intégrée.

La fondation mobile conserve pour l’instant les écrans initiaux de `main`. Les parcours V3 seront réalisés ensuite, un par branche, avec le frontend et le backend correspondants.

## Développement mobile et vérifications

Utiliser Node.js 22 et la version pnpm épinglée dans `package.json` :

```sh
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm start
```

Les raccourcis `pnpm android`, `pnpm ios` et `pnpm web` lancent Expo depuis `apps/mobile`. `pnpm start:clear` régénère le cache Metro après un changement de dépendances. Les outils Expo et EAS se lancent dans ce répertoire :

```sh
cd apps/mobile
npx expo install <paquet>
```

Avant chaque commit prêt à intégrer :

```sh
pnpm lint
pnpm typecheck
pnpm test
```

Ces commandes exécutent les contrôles statiques et les tests unitaires des workspaces ; elles ne remplacent pas les tests d’intégration backend sur AWS ni la validation native des parcours. Aucun conteneur backend ne doit tourner en local. Voir [le serveur de staging](docs/operations/v3-staging-server.md).

## Livraison mobile

Après chaque merge validé vers `v3/base` :

```sh
pnpm build:integration
```

Le script récupère la révision GitHub dans un checkout isolé, la vérifie, puis lance et suit l’APK Android et l’application iOS Simulator sur Expo EAS. Les fichiers sont compilés et téléchargés depuis EAS ; ils ne sont pas construits sur l’EC2. Voir [le fonctionnement et la reprise des builds](docs/operations/v3-mobile-builds.md).
