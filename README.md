# Unsaid

Application mobile Expo / React Native, basée sur [Figma V2](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=57-48).

- [Règles de livraison par parcours](AGENTS.md)
- [Couverture des parcours Figma V2](docs/journeys/README.md)
- [Parcours 01 et recette](docs/journeys/01-entrer-dans-unsaid.md)
- [Parcours 02 — Messages et validation](docs/journeys/02-messages.md)
- [Parcours 03 — Journal et validation](docs/journeys/03-journal.md)
- [Parcours 04 — Nos souvenirs et validation](docs/journeys/04-souvenirs.md)
- [Parcours 05 — Notre espace et validation](docs/journeys/05-notre-espace.md)
- [Builds Dev depuis le Mac](docs/ci-builds.md)
- [Tests natifs Android et iOS](docs/native-tests.md)
- [Projet Expo / EAS](https://expo.dev/accounts/merh/projects/Unsaid)

## Développement

Utiliser Node.js **22.23.3** (voir `.nvmrc`), puis :

```sh
npm ci
npm start
```

Dans Metro, `i` ouvre le simulateur iOS, `a` un appareil/émulateur Android disponible, `w` l’aperçu web. Routes : `src/app/`, composants partagés : `src/components/unsaid/`, services et écrans métier : `src/features/` (`onboarding`, `messages`, `journal`, `memories`, `space`).

Le backend est actuellement **simulé localement** : aucun e-mail n’est envoyé et aucun lien entre deux téléphones n’est créé. Utiliser une adresse fictive telle que `alex@example.com`, le code **148926**, puis le code d’invitation **S0LEIL** (zéro). Le compte existant `retour@example.com` permet de tester le retour.

La session, les brouillons, les messages, les pages du Journal, les souvenirs et l’apparence sont persistants sur ce téléphone. Messages comprend le dépôt manuel ou programmé, les demandes de lecture et les conversations temporaires avec accord commun. Le Journal permet d’écrire des pages privées, de choisir celles à partager, de réagir aux pages reçues et de retirer un partage. Nos souvenirs accueille des photos et des détails partagés. Notre espace regroupe le profil, les préférences, l’aide et la déconnexion ; l’activité ouvre les contenus accessibles des trois espaces. Les nouveaux comptes commencent avec des listes vides. La validation de chaque parcours est documentée dans les fiches ci-dessus.

## Vérifications

```sh
npm run lint
npm run typecheck
npm test
npm run test:android
npx expo-doctor
```

Les tests Jest des services et de la navigation ne remplacent pas la recette visuelle sur appareil. Son état réel figure dans la fiche du parcours.

## Builds et dépannage

Après chaque merge dans `Dev`, l’agent exécute `node scripts/build-dev.mjs --commit <SHA-complet>` depuis le Mac. Le script récupère ce commit depuis GitHub, valide le code et lance les builds sur **Expo EAS**. Les workflows GitHub sont manuels depuis l’épuisement du quota gratuit. Les liens de téléchargement figurent dans le rapport local affiché par le script et le tableau de bord Expo. L’APK s’installe sur Android ; le build iOS s’exécute dans Simulator sur Mac. L’iPhone physique attend le compte Apple Developer et la signature du profil `preview-device`.

Si Metro signale `Requiring unknown module`, arrêter le serveur puis lancer `npm run start:clear`. Redémarrer Metro après un changement de dépendances. Si les outils signalent `No space left on device`, libérer de l’espace avant de relancer les téléchargements.
