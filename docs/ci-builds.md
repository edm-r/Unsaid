# Builds Dev depuis le Mac

Depuis le 1 novembre 2026, le quota gratuit GitHub Actions est épuisé. À la demande du propriétaire, l’agent lance le pipeline local après **chaque merge dans `Dev`**. Les workflows GitHub restent disponibles uniquement en lancement manuel ; ils ne consomment plus de minutes automatiquement et ne créent pas de builds en double lorsque le quota revient.

## Commande

Depuis le dépôt, avec Node.js 22 (voir `.nvmrc`) :

```bash
node scripts/build-dev.mjs
```

Après une fusion, l’agent utilise le SHA complet retourné par GitHub :

```bash
node scripts/build-dev.mjs --commit <SHA-complet-du-merge>
```

Le script récupère `Dev` depuis `origin` (`edm-r/Unsaid` sur GitHub), vérifie que le commit demandé appartient à cette branche, puis crée un checkout temporaire isolé. Il ne change ni la branche de travail ni ses fichiers, même si des modifications y sont présentes.

Il effectue `npm ci`, lint, typecheck, les tests iOS et Android, puis ses propres tests d’orchestration. Toute erreur empêche les builds. Il utilise ensuite `npx --yes eas-cli@latest` pour lancer Android et iOS avec le profil `preview`, attend les résultats pendant au plus 180 minutes et affiche les liens. L’échec d’une plateforme n’annule pas l’autre.

**Le Mac exécute les contrôles et pilote les lancements ; les serveurs Expo EAS compilent les applications.** Après la soumission, EAS poursuit les builds même si le script est interrompu ; la même commande reprend ensuite leur suivi. Le script doit être exécuté après chaque fusion : aucun service permanent ne surveille GitHub.

| Plateforme | Résultat | Installation |
| --- | --- | --- |
| Android | APK signé autonome | Téléphone ou émulateur Android |
| iOS | Application de simulateur (`.tar.gz` contenant une `.app`) | Simulator sur Mac |

L’app ne nécessite pas Metro. **Le résultat iOS ne s’installe pas sur un iPhone physique.** Le profil `preview-device` reste réservé à une future IPA interne avec adhésion Apple Developer et signature prêtes.

## Authentification et prérequis

- Git doit pouvoir lire le dépôt GitHub avec les identifiants habituels du Mac.
- Node.js 22 et npm doivent être dans le `PATH`. Sur ce Mac : `export PATH="/opt/homebrew/opt/node@22/bin:$PATH"`.
- Expo doit être connecté avec accès au projet `@merh/Unsaid` : vérifier avec `npx eas-cli@latest whoami`, ou se connecter avec `npx eas-cli@latest login`.
- Un `EXPO_TOKEN` peut aussi être fourni par l’environnement. Le secret enregistré dans GitHub n’est ni nécessaire ni récupérable par le script. Ne jamais enregistrer de jeton dans Git ou dans le rapport.
- Prévoir de l’espace pour une installation temporaire des dépendances. Le checkout est nettoyé en fin d’exécution, y compris après une erreur ou Ctrl+C.

Les credentials Android sont déjà enregistrés sur EAS. Le simulateur iOS ne demande pas de certificat Apple. Les quotas EAS restent applicables ; ce changement supprime la dépendance aux minutes GitHub Actions, pas aux ressources Expo.

## Résultats et reprise

Les builds et les téléchargements sont disponibles dans [Expo — merh/Unsaid](https://expo.dev/accounts/merh/projects/Unsaid/builds).

Chaque exécution affiche le chemin absolu d’un rapport JSON dans le dossier Git commun : `unsaid-builds/<SHA>/builds.json`. Le rapport conserve le commit, les contrôles passés, les identifiants EAS, les statuts et les liens ; il reste hors des commits. Le script ne réussit que si les **deux** builds sont terminés et disposent d’un téléchargement.

Relancer la même commande pour reprendre : les builds existants du même commit, du même profil et de la même plateforme sont réutilisés. Après un échec ou une annulation EAS, consulter ses logs puis demander explicitement une nouvelle tentative :

```bash
node scripts/build-dev.mjs --commit <SHA-complet> --retry-failed
```

La plateforme déjà réussie est réutilisée. Un verrou empêche deux exécutions simultanées sur ce dépôt. Après un arrêt brutal, le message indique son chemin : vérifier que le PID contenu dans le fichier ne tourne plus avant de supprimer uniquement ce verrou abandonné. Un checkout laissé par un arrêt brutal se retrouve avec `git worktree list` et peut être retiré avec `git worktree remove --force <chemin-temporaire-affiché>`.

## Contrôles avant fusion

Pour vérifier une branche **poussée sur GitHub** sans lancer de build :

```bash
node scripts/build-dev.mjs --check-only --ref feat/02-messages
```

Cette commande produit `validation.json`. Les résultats locaux liés au commit remplacent les checks GitHub indisponibles pendant cette période, conformément à `AGENTS.md`. Elle ne prétend pas faire passer un ancien job GitHub bloqué.

Les tests natifs Maestro et la comparaison visuelle avec Figma restent obligatoires pour les parcours : les commandes ci-dessus ne les remplacent pas. Conserver leurs preuves séparément dans la PR. Voir `docs/native-tests.md`. L’agent peut fusionner après validation complète, puis doit exécuter le script pour ce merge avant de poursuivre la livraison.

## iPhone physique plus tard

Une fois l’adhésion Apple Developer active, enregistrer l’iPhone avec `npx eas-cli@latest device:create`, puis initialiser `npx eas-cli@latest build --platform ios --profile preview-device`. Modifier explicitement le pipeline et sa validation de configuration seulement après réussite de la signature et de l’installation. Le script actuel refuse de remplacer silencieusement le simulateur par une IPA.

## Références

- [EAS CLI : build, build:list et build:view](https://docs.expo.dev/eas/cli/)
- [Déclencher EAS depuis une CI](https://docs.expo.dev/build/building-on-ci/)
- [Builds pour simulateur iOS](https://docs.expo.dev/build-reference/simulators/)
- [Documentation Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/)
