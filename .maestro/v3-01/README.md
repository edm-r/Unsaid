# Parcours V3 01 — validation native réelle

Ces phases ciblent `com.merh.unsaid` sur Android physique et iOS Simulator. Elles utilisent le backend HTTPS de staging et les e-mails réels. Elles ne constituent pas encore un résultat de validation : conserver le statut, le commit EAS et les preuves de chaque exécution.

## Confidentialité et conditions initiales

- Exécuter une seule phase explicitement, jamais tout ce répertoire comme une suite automatique.
- Les paramètres autorisés sont les adresses de test convenues et les surnoms de test. Aucun OTP, refresh/access token, code d’invitation ou secret SMTP ne doit être fourni à Maestro, même par variable d’environnement. Maestro 2.12 ne fournit pas de masquage fiable de ces valeurs dans tous ses journaux et captures.
- Arrêter Maestro après la phase 01. Le propriétaire saisit le code reçu et touche Continuer directement dans l’application. Reprendre Maestro uniquement quand l’écran du code a disparu ; une erreur ou une capture automatique sur cet écran pourrait exposer les chiffres.
- L’interception opérateur SSH autorisée pour les tests suivants ne prouve pas la réception de l’e-mail. La première réception et saisie manuelle restent une vérification distincte. Toute future injection autonome doit rester en mémoire et employer un canal natif dont les journaux ont été vérifiés, sans presse-papiers, fichier temporaire contenant le code ni endpoint public.
- Même principe pour la saisie du code d’invitation à la fin de la phase 03. Les captures de l’attente peuvent contenir le code affiché : garder ces preuves privées hors Git et ne pas les publier avant consommation du code.
- Les rapports, commandes résolues et captures restent dans un répertoire privé hors dépôt (`umask 077`), avec le commit exact du build. Ne pas utiliser `--verbose`, `--analyze` ni Maestro Cloud.
- Ne jamais utiliser `clearKeychain: true` : cette option efface le trousseau entier du simulateur. Utiliser la déconnexion Unsaid pour rejouer le parcours. Une réinitialisation Android ne concerne que le package Unsaid et l’installation de test autorisée.

## Ordre à deux appareils

1. Installer les deux artefacts EAS du même commit ; relever leur identifiant d’application/version et leur SHA-256. Ouvrir chaque app sur une installation fraîche ou déconnectée.
2. Exécuter `01-welcome-email.yaml` sur chaque appareil avec un `TEST_EMAIL` distinct. Conserver l’heure de la demande et faire confirmer la réception réelle, sans copier le contenu du code. Le propriétaire saisit puis valide directement dans l’app. Vérifier ensuite que les deux comptes arrivent au choix création/rejoindre.
3. Sur A, exécuter `02-generate-wait.yaml`. Il vérifie qu’un code n’est créé qu’après action, la copie confirmée, le profil disponible et la reprise de l’attente après fermeture.
4. Sur B, exécuter `03-join-form.yaml`, puis saisir et valider le code de A hors Maestro. A doit évoluer depuis l’attente par synchronisation serveur.
5. Sur A, exécuter `04-linked-nickname.yaml` avec `PARTNER_NICKNAME=Soleil`, puis `05-waiting-other-nickname.yaml`. Le code doit avoir disparu des écrans et du profil ; un seul surnom ne doit pas ouvrir l’espace. L’annulation d’un brouillon ne doit pas enregistrer de surnom.
6. Sur B, exécuter `04-linked-nickname.yaml` avec `PARTNER_NICKNAME=Doudou`. Exécuter ensuite `06-ready-profile.yaml` sur les deux appareils : A reçoit Doudou et donne Soleil ; B reçoit Soleil et donne Doudou. Le bouton d’ouverture apparaît seulement après la validation serveur des deux surnoms.
7. Exécuter `07-ready-cold-restart.yaml` sur les deux appareils. La session retrouve directement l’espace actif et les identités croisées.
8. Exécuter `08-edit-partner-nickname.yaml` sur A (`NEW_PARTNER_NICKNAME=Amour`). Sur B, ouvrir le profil et vérifier que son identité reçue et l’initiale changent, tandis que son surnom attribué à A ne change pas. Rafraîchissement premier plan puis fermeture/réouverture doivent conserver ce résultat.
9. Exécuter `09-logout.yaml` sur chaque appareil. Refaire la réception et la connexion, sans nouvelle génération ni liaison : les comptes doivent retrouver leur lien et leurs surnoms persistés.

Sur A, les valeurs de la phase06/07 sont `RECEIVED_NICKNAME=Doudou` et `PARTNER_NICKNAME=Soleil`. Sur B, elles sont inversées. Après modification, adapter les attentes aux données effectivement sauvegardées.

## Exécution d’une phase

Utiliser le CLI Maestro installé et un identifiant d’appareil explicite. Exemple, avec des valeurs de démonstration sans secret :

```sh
umask 077
maestro --device DEVICE_ID test \
  --test-output-dir /private/path/commit/platform/phase01 \
  --format JUNIT --output /private/path/commit/platform/phase01/result.xml \
  -e TEST_EMAIL=test@example.test \
  .maestro/v3-01/01-welcome-email.yaml
```

Vérifier la syntaxe indépendamment de l’appareil : `maestro check-syntax .maestro/v3-01/01-welcome-email.yaml`. La réussite de cette commande ne signifie pas que le scénario natif est passé.

Dans le panneau de surnom, toucher directement Fermer ou Valider avec le clavier ouvert : sur Android, `hideKeyboard` de Maestro2.12 envoie Retour et peut fermer la modale si le clavier est déjà masqué ; tester Retour comme une annulation distincte.

## Contrôles supplémentaires nécessaires

Les phases ci-dessus ne remplacent pas ces vérifications, à consigner séparément pour Android et iOS :

- Comparaison des captures sans secret avec Figma : bienvenue, e-mail, OTP vide, création/rejoindre, attente, panneau surnom, prêt, profil lié et espace ; zones sûres et clavier natifs, petits écrans, police agrandie, clair/sombre.
- Clavier e-mail/OTP/code/surnom et bouton Retour Android : annuler puis reprendre sans navigation tardive ni validation implicite.
- OTP erroné, expiré, renvoi et invalidation de l’ancien code ; attente serveur avant renvoi, échec SMTP explicite, absence de doublon après double appui. Les saisies de code et le départ de l’écran se font hors Maestro ; aucune capture des chiffres.
- Coupure réseau pendant demande, vérification, génération, acceptation et surnom ; reprise sans double écriture. Couper/restaurer uniquement les interfaces du téléphone de test après coordination, jamais le réseau du Mac qui contrôle les opérations.
- Premier plan/arrière-plan et réponse tardive après retour ; reprise après expiration de l’accès, persistance du refresh uniquement dans le stockage sécurisé, révocation réelle à la déconnexion.
- Auto-invitation, code consommé, acceptation concurrente par un tiers de test isolé et conflits de modification d’un même surnom par deux sessions de son auteur. Confirmer les preuves d’intégration serveur et le traitement natif des erreurs correspondantes ; aucune donnée de production à modifier.

Les scénarios avancés nécessitant un autre compte autorisé ou une expiration contrôlée doivent être coordonnés avant exécution. Ne pas modifier l’horloge système, inventer de faux succès ou débloquer l’espace côté mobile.
