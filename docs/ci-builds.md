# Builds Android et iOS sur Dev

Le workflow `.github/workflows/dev-builds.yml` valide les pull requests vers
`Dev`, puis déclenche deux builds EAS après chaque push sur `Dev`. Cela couvre
les merges classiques, squash et rebase, ainsi que les pushs directs. Le nom
`Dev` est sensible à la casse.

Chaque build utilise le commit qui a déclenché le workflow, après `npm ci`, lint
et typecheck. Android et iOS s’exécutent indépendamment : l’échec de l’un
n’annule pas l’autre. Aucun groupe de concurrence ne supprime les builds des
merges intermédiaires. EAS peut les mettre en file selon le quota du compte.

Le profil `preview` produit une application autonome, sans serveur Metro :

| Plateforme | Résultat | Installation |
| --- | --- | --- |
| Android | APK signé | Téléphone ou émulateur Android |
| iOS | Application pour simulateur | Simulateur iOS sur Mac, sans adhésion Apple Developer payante |

**Le build iOS automatique ne s’installe pas sur un iPhone physique.** Le
propriétaire a confirmé ce choix le 31 octobre 2026, en attendant l’activation
de son adhésion Apple Developer. Le profil `preview-device` prépare la future
IPA interne ; il n’est pas utilisé par la CI pour l’instant.

Les builds sont hébergés sur [le projet EAS @merh/Unsaid](https://expo.dev/accounts/merh/projects/Unsaid).
Le résumé du job GitHub fournit les liens du build et du binaire. Aucun envoi
à TestFlight ou aux stores n’est configuré.

## Configuration initiale

Le projet est rattaché à EAS dans `app.json`. Les identifiants natifs sont
`com.merh.unsaid` pour Android et iOS. Node.js est fixé par `.nvmrc` et `eas.json`.
Les numéros de build sont gérés et incrémentés par EAS, sans modifier Git.

1. Créer un jeton depuis [les jetons Expo](https://expo.dev/accounts/merh/settings/access-tokens)
   avec accès au projet, puis le stocker comme **Repository secret** GitHub Actions nommé
   **`EXPO_TOKEN`** dans [les secrets du dépôt](https://github.com/edm-r/Unsaid/settings/secrets/actions).
   Ne pas le mettre dans le code, un commit, un ticket ou une conversation.
2. Initialiser une fois les builds dans un terminal connecté à `merh` :

   ```bash
   npx eas-cli@latest whoami
   npx eas-cli@latest build --platform android --profile preview
   npx eas-cli@latest build --platform ios --profile preview
   ```

   EAS crée ou réutilise le keystore Android. Le build simulateur iOS ne
   nécessite ni certificat Apple ni enregistrement d’iPhone.
3. Vérifier qu’un premier build de chaque plateforme aboutit et que les deux
   applications s’installent sur leurs cibles respectives. Fusionner ensuite la branche de configuration
   dans `Dev` et vérifier le premier workflow automatique.

Un succès des contrôles locaux ne prouve pas qu’un build natif distant ou une
installation a réussi. Conserver les liens des builds comme preuve
et signaler toute étape de signature ou d’installation encore manquante.

## Utilisation

- Ouvrir une PR vers `Dev` : seuls lint et typecheck sont lancés, sans secret Expo.
- Merger la PR : les deux builds démarrent après validation. Le workflow attend
  leur résultat, pour qu’un échec EAS soit aussi visible dans GitHub Actions.
- Consulter [GitHub Actions](https://github.com/edm-r/Unsaid/actions) et le résumé
  de chaque job pour télécharger les builds.
- Installer le dernier build simulateur sur un Mac équipé du simulateur iOS :
  `npx eas-cli@latest build:run --platform ios --latest`.
- Relancer un build en échec avec **Re-run failed jobs**. Le lancement manuel
  **Run workflow** exige que le workflow soit aussi présent sur la branche par
  défaut de GitHub ; sélectionner alors `Dev`. Les builds sont volontairement
  bloqués sur toute autre branche.

Le merge appartient au propriétaire du projet. L’agent attend sa confirmation
explicite avant de démarrer le parcours suivant, conformément à `AGENTS.md`.

## Passer aux iPhone physiques plus tard

Une fois l’adhésion Apple Developer active :

```bash
npx eas-cli@latest device:create
npx eas-cli@latest build --platform ios --profile preview-device
```

Suivre la connexion Apple Developer et sélectionner les iPhone à inclure. EAS
conserve le certificat et le profil de provisioning pour les builds suivants.
Après un premier build réussi et son installation sur iPhone, modifier la
matrice du workflow pour utiliser `preview-device` uniquement pour iOS.
L’IPA s’installe via la page EAS sur un iPhone autorisé.

## Maintenance et diagnostic

- **Secret absent ou expiré** : créer/remplacer `EXPO_TOKEN` dans GitHub.
- **Signature iOS absente ou expirée après passage aux iPhone** : relancer le
  build iOS interactif avec `--profile preview-device` pour réparer les
  credentials, puis relancer le job.
- **Nouvel iPhone** : exécuter `npx eas-cli@latest device:create`, puis un build
  iOS interactif avec `--profile preview-device` en actualisant les appareils du profil. Les builds CI
  réutilisent le profil existant et n’ajoutent pas automatiquement les appareils.
- **Quota EAS ou attente supérieure à 180 minutes** : consulter EAS avant de
  relancer. L’expiration ou l’annulation d’un job GitHub n’annule pas
  nécessairement le build EAS déjà créé.

## Références

- [Déclencher EAS depuis une CI](https://docs.expo.dev/build/building-on-ci/)
- [Builds pour simulateur iOS](https://docs.expo.dev/build-reference/simulators/)
- [Distribution interne et appareils iOS](https://docs.expo.dev/build/internal-distribution/)
- [Configuration eas.json](https://docs.expo.dev/eas/json/)
- [Documentation Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/)
