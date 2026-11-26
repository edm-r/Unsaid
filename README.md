# Unsaid V3

Monorepo pnpm pour le mobile Expo/React Native et l’API NestJS. La référence fonctionnelle est [la stack V3](unsaid-stack-technique-complete.md) ; les règles de livraison sont conservées dans [AGENTS.md](AGENTS.md).

- `apps/mobile` : application Expo SDK 58, routes dans `src/app`.
- `apps/api` : API, worker, migrations Prisma et tests backend.
- `packages` : contrats partagés au fur et à mesure des parcours.
- `infrastructure` : déploiement Docker Compose sur le serveur AWS.
- `scripts` : vérification et builds de la révision GitHub intégrée.

Les parcours V3 01 à 06 sont livrés. Le [parcours 06 — séparation et nouveau cycle](docs/validation/v3-06-separation-nouveau-cycle.md) a été fusionné par la PR #20 à `4bc177d97e9255a67a188210f24f3a4e5cece33c` : lint/typecheck, 969 contrôles locaux, 113 intégrations AWS et trois compilations natives complètes réussies (Android ARM64 70/universel 72 sur EC2, iOS Simulator sur Mac), avec installations en place et revues visuelles acceptées. Les preuves natives profondes et de restauration conservent leur provenance `06b0de9` sous équivalence de composants, avec leurs limites documentées. Les deux lanceurs postmerge ont revérifié les trois artefacts du même commit sans nouvelle compilation ni quota cloud. Le parcours 07, profil, protection locale, activité persistante et notifications, démarre depuis cette intégration vérifiée sur `codex/v3-07-profil-protection`, avec les mêmes exigences frontend, backend, revue et livraison.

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

Le script récupère la révision GitHub dans un checkout isolé, exécute les contrôles puis produit ou réutilise les artefacts complets du même commit après vérification de leurs empreintes et métadonnées natives. Les exécuteurs locaux sont privilégiés : Android peut compiler sur EC2, iOS nécessite le Mac/Xcode ou un artefact cloud EAS approuvé. Les provenances restent distinctes ; un APK ARM64 d’essai ne remplace pas l’universel de livraison. Voir [le fonctionnement et la reprise des builds](docs/operations/v3-mobile-builds.md) et [les builds Android EC2](docs/operations/v3-android-ec2-builds.md).
