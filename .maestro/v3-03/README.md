# Parcours 03 — partages immédiats et programmés

Flows préparés, **non exécutés**. Un contrôle de syntaxe ne valide ni l’interface ni le parcours. Les exécuter séparément sur les binaires complets finaux identifiés par leur commit et leur SHA-256, avec le backend AWS du même candidat. Conserver rapports, captures, hiérarchies et checkpoints dans un dossier privé hors Git.

Les deux comptes de test existants doivent rester liés et READY. Installer en mise à jour ; aucun `clearState`, `clearKeychain`, nouvel OTP, effacement ou changement de compte dans ces flows. Ne pas lancer automatiquement le dossier entier : les phases alternent auteur et partenaire, certaines exigent une échéance ou un watchdog réseau. Les tests dépôt/édition/outbox du parcours 02 se rejouent séparément.

## Jeu de test et paramètres

Préparer des notes privées synthétiques distinctes : A pour le partage immédiat, B pour la programmation, C pour les fermetures sans validation. Une note partagée ou programmée ne redevient pas privée. Ne jamais réutiliser un identifiant choisi au hasard dans la liste.

| Paramètre | Valeur attendue |
| --- | --- |
| `NOTE_ID` | UUID réel de la note synthétique, relevé dans les métadonnées opérateur autorisées ou son testID. |
| `NOTE_BODY` | Texte synthétique exact, une ligne de 50 caractères maximum, lettres/chiffres/espaces uniquement pour éviter les métacaractères des sélecteurs regex. Aucun vrai texte privé. |
| `NOTE_SEARCH_DIRECTION` | `UP` ou `DOWN`, choisi selon la position réellement observée de la liste. |
| `REVEAL_TIMEOUT_MS` | Borne d’attente adaptée à la coordination de l’auteur ou à l’échéance serveur. Aucun délai de démonstration de cinq secondes. |
| `MONTH_STEPS` | Nombre entier de mois à avancer depuis le mois affiché à l’ouverture, zéro inclus. Pour le test court, choisir une date proche réellement future. |
| `MONTH_LABEL` | Libellé exact du mois affiché, par exemple `Novembre 2026`. |
| `DATE_LABEL` | Date accessible exacte avec année, par exemple `2 novembre 2026`. |
| `HOUR`, `MINUTE` | Deux chiffres chacun, dans l’heure locale du simulateur/téléphone. |
| `CONFIRMATION_LABEL` | Date locale et heure exactes attendues, par exemple `2 novembre · 14:05`. |
| `OCCURRENCE_LABEL` | Si l’heure locale est répétée : `Premier passage, UTC+02:00` ou `Deuxième passage, UTC+01:00`, selon les choix réellement affichés. Le signe négatif affiché est `−`. Sans ambiguïté, cette branche n’est pas exécutée. |
| `HOUR_SWIPE_START`, `HOUR_SWIPE_END` | Deux points à l’intérieur de la colonne Heures, relevés sur la capture/hiérarchie native de la phase 03. |
| `MINUTE_SWIPE_START`, `MINUTE_SWIPE_END` | Deux points à l’intérieur de la colonne Minutes, relevés de la même manière. |

Les colonnes horaires sont des zones de défilement distinctes. La phase 03 s’arrête volontairement avant leur sélection pour permettre l’observation des bounds. Fournir des points absolus ou relatifs réellement constatés, sans les copier aveuglément d’un autre appareil ou d’une autre taille de police. Un geste du haut vers le bas cherche une valeur plus petite ; le geste inverse cherche une valeur plus grande. Si la valeur est déjà visible, aucun geste n’est effectué. Le helper est borné à 24 gestes puis échoue s’il ne trouve pas le libellé exact. Conserver cet échec comme défaut de harnais ou d’interface à diagnostiquer ; ne pas toucher une autre valeur pour faire passer le test. Cette méthode suit le [défilement de fragments recommandé par Maestro](https://docs.maestro.dev/examples/recipes/custom-scrolling-for-screen-fragments).

## Séquence coordonnée

1. Sur le partenaire B, `00-partner-private.yaml` avec la note A : carte ciblée visible, absence du texte dans l’arbre accessible, absence de bouton d’ouverture et de discussion. Garder B au premier plan. Contrôle serveur : note PRIVATE, discussion absente.
2. Sur B, démarrer `02-partner-revealed.yaml` avec une borne suffisante ; sur l’auteur A, exécuter `01-author-share-now.yaml`. Un seul appui de partage est envoyé. Les deux appareils doivent ouvrir la discussion réelle et retrouver le texte exact. Contrôle serveur : une seule discussion liée à la note A, une seule transition, demande éventuelle résolue. Relever les identifiants, sans contenu ni jetons dans la preuve opérateur.
3. Sur A, utiliser la note C avec `05-cancel-before-confirmation.yaml` : fermeture du premier choix, retour des heures vers le calendrier, fermeture du calendrier, puis redémarrage. La note demeure privée ; comparer l’état métier AWS avant/après. Les changements techniques de leases/publications ne sont pas des changements de note. Sur Android uniquement, compléter par `08-android-system-back.yaml`. Sur iOS, contrôler le geste de fermeture/retour applicable sur le binaire réel sans inventer de geste absent de la maquette.
4. Pour la note B, choisir un instant futur avec une marge suffisante pour les contrôles avant échéance. Consigner `serverNow`, instant UTC, date/heure locale, fuseau IANA et décalage choisi. Sur A, `03-author-open-schedule.yaml`, observer les colonnes, puis `04-author-confirm-schedule.yaml` avec les coordonnées observées. La confirmation doit afficher la date/heure attendue ; la lecture de la note indique que texte et moment sont définitifs, sans bouton d’enregistrement.
5. Avant l’échéance, checkpoint AWS : note SCHEDULED, discussion unique précréée mais verrouillée, échéance conforme. Sur A, `06-cold-scheduled-author.yaml` pendant que l’échéance est encore future. Sur B, `00-partner-private.yaml` s’applique également à cette carte SCHEDULED : aucune fuite de texte ni discussion ouvrable. Contrôler aussi la variante avec demande réelle sur une note programmée : Demander → Envoyée sans modifier texte, date ou droit de lecture.
6. Laisser B au premier plan, démarrer `02-partner-revealed.yaml` avant l’échéance et ne pas forcer d’actualisation. Relever le moment de la transition et le comparer à l’heure PostgreSQL : l’ouverture ne doit jamais précéder `revealAt`. Ne pas déduire cette propriété du seul succès du flow. À l’ouverture, texte exact et même discussion ; relever le statut matérialisé et l’événement outbox, sans confondre cette matérialisation avec l’autorité de lecture.
7. Après révélation, `07-cold-shared.yaml` sur les deux appareils : même note et même discussion accessibles après redémarrage. Rejouer le partage immédiat et une programmation avec les rôles Android/iOS inversés. Il n’y a encore ni envoi de message, ni vocal, ni clôture, ni push à valider dans ce parcours.

## Réseau, temps et récupération

- Hors ligne avant ouverture du choix : préparer une note C privée et visible, sans autre entrée outbox. Couper uniquement le réseau de l’appareil concerné au moyen du dispositif borné et réversible déjà validé, avec watchdog indépendant. `09-share-unavailable-offline.yaml` constate que l’action est indisponible et qu’aucun indicateur d’envoi différé n’a été créé. Restaurer et vérifier le réseau avant tout autre test ; aucun partage ne doit partir automatiquement.
- Panne après ouverture de la feuille, avant confirmation : scénario natif séparé et coordonné. Vérifier l’affordance d’indisponibilité, conserver le choix, puis restaurer le réseau sans appuyer à nouveau. Le serveur doit rester PRIVATE. Un nouvel appui explicite peut ensuite confirmer. Ne pas confondre ce cas avec une réponse perdue après acceptation : dans ce dernier cas, vérifier l’identité stable et l’état canonique avec les preuves serveur/RNTL dédiées.
- Programmation déjà acceptée : l’auteur peut passer hors ligne ou fermer l’app sans annuler l’échéance. Le partenaire connecté doit accéder à la note à partir de l’heure serveur. Si le partenaire est hors ligne au moment prévu, le retour en ligne doit retrouver le même instant et la même discussion ; ne pas promettre un affichage à la seconde exacte pendant une panne.
- Worker arrêté ou Redis perdu : les intégrations AWS isolées vérifient l’accès autoritaire à l’échéance, la réconciliation et les reprises sans duplication. Ne pas arrêter le worker de staging pendant les scénarios mobiles sans coordination explicite. Ces preuves serveur restent distinctes d’un essai natif.
- DST et fuseau : les unités et intégrations vérifient les heures inexistantes, les deux occurrences et la cohérence UTC/IANA/décalage. Compléter l’UX sur simulateur dédié si un essai natif est retenu : choix explicite de l’occurrence et impossibilité de confirmer une heure inexistante. Relever/restaurer les réglages initiaux ; ne jamais avancer l’horloge du téléphone pour prétendre avoir franchi une échéance serveur. Un changement de fuseau doit modifier l’affichage local, jamais l’instant enregistré.

## Revue visuelle et limites

Sur Android et iOS, comparer les captures aux références Figma V3 : carte privée, programmée, demande envoyée/reçue, partagée, feuille de choix, calendrier, colonnes horaires, avertissement, confirmation et discussion initiale. Vérifier thèmes clair/sombre, police normale puis agrandie, texte long, boutons atteignables et bas de feuille dans la zone sûre. Relever les points de geste de nouveau après un changement de police ; restaurer les réglages initiaux.

Les assertions d’absence dans l’arbre accessible ne prouvent pas à elles seules l’absence de contenu dans les réponses réseau : cette garantie est couverte séparément par les intégrations API et les projections strictes. Les tests préparés ne prouvent ni leur exécution ni la conformité visuelle. Conserver chaque échec et distinguer défaut produit, problème de sélection/outillage, et validation manquante.

Vérifier la syntaxe avec `maestro check-syntax <fichier>` pour chaque flow et helper. Pour l’exécution, fournir explicitement l’appareil et un dossier de rapports privé, puis les paramètres ci-dessus ; aucun secret, OTP ou vrai contenu utilisateur dans les arguments.
