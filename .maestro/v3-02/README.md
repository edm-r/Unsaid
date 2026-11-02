# Parcours02 — notes privées, édition et demande

Ces flows sont préparés pour Android physique et iOS Simulator sur le backend AWS réel. Ils ne constituent pas une preuve d’exécution. Installer le candidat en mise à jour, sans clearState/clearKeychain : les deux comptes de test possèdent déjà leur couple READY.

- Exécuter chaque phase séparément avec un appareil explicite. Rapports/captures hors Git, répertoire privé et révision EAS identifiée.
- Utiliser exclusivement des textes synthétiques courts et distincts (NOTE_BODY, EDITED_BODY, OFFLINE_BODY). Aucun OTP, token ou vrai contenu personnel dans les paramètres Maestro.
- NOTE_ID est l’UUID non secret de la note créée, relevé depuis les métadonnées du test ou le testID de sa carte. Ne jamais choisir arbitrairement une note existante. PARTNER_NICKNAME est le surnom réellement attribué au compte demandeur.
- Les tests ne suppriment ni notes ni sessions existantes ; conserver les identifiants du jeu de test pour le nettoyage isolé convenu.

1. Sur A, `01-compose-deposit.yaml` : brouillon non sauvegardé, confirmation d’abandon, nouveau champ vide, dépôt avec clavier ouvert. Relever l’UUID et le nombre de notes/signaux métier persistés sur AWS.
2. Sur B, observer l’arrivée de la carte sans extrait avant de poursuivre. Sur A, `02-author-edit.yaml` : modification du même identifiant. Contrôle serveur : une note, version du texte incrémentée, aucun nouveau signal de dépôt.
3. Sur B, `03-partner-request.yaml` : aucun texte révélé, action réelle remplacée par « Envoyée ». Sur A resté ouvert, `04-author-request-observed.yaml` : demande visible par synchronisation, texte toujours privé. Contrôle serveur : une seule demande, aucune discussion ni révélation.
4. Sur les deux appareils, `05-cold-restart.yaml` puis vérifier les contenus autorisés de chaque côté. Rejouer avec les rôles inversés pour déposer/modifier depuis iOS comme depuis Android.
5. Sur Android, coordonner la coupure uniquement des radios du téléphone avec un watchdog de restauration. Exécuter `06-offline-deposit.yaml`, vérifier l’absence d’écriture serveur, puis restaurer/vérifier le réseau AVANT `07-retry-deposit.yaml`. Contrôle serveur : un seul nouveau dépôt. Ne pas couper le réseau du Mac, du serveur ou de l’autre appareil.
6. Sur les deux appareils, `08-draft-process-restart.yaml` : arrêter l’app avec un brouillon non déposé, la relancer et vérifier le nouveau champ vide. Contrôle serveur avant/après : aucun dépôt ni changement de version de collection.
7. Sur Android uniquement, `09-android-system-back.yaml` : clavier masqué, Retour système doit demander confirmation ; annuler garde la saisie et confirmer l’abandon la perd. Ce flow utilise la commande Android `back` et ne doit pas être exécuté sur iOS ; le geste de retour iOS reste à contrôler séparément.

Compléter par revue Figma (liste vide/remplie, auteur/destinataire, éditeur vide/saisi, demande envoyée), clavier ouvert/long texte, Retour/swipe et abandon, police agrandie et thèmes. La barrière avant READY, refus de lecture directe du texte partenaire, conflits de version, réponse perdue et courses de session ont des tests serveur/RNTL distincts : ne pas présenter ces preuves comme des permutations toutes exécutées nativement. Pagination réelle à constater avec un jeu synthétique isolé créé via l’API autorisée sur AWS ; aucune injection de fausses notes dans le mobile.

Vérifier la syntaxe de chaque fichier avec `maestro check-syntax`. Ne pas lancer automatiquement tout le répertoire : les étapes changent d’appareil et demandent une coordination réseau/serveur.
