# UNSAID — Stack technique et architecture du périmètre UX

**Version :** 2.3  
**Date :** 2 novembre 2026  
**Statut :** référence technique alignée sur le périmètre UX inspecté, complétée par les décisions du propriétaire du projet ; propositions techniques explicites en section 16  
**Cible :** application mobile iOS et Android, backend auto-hébergé sur un serveur avec Docker Compose  
**Décision :** aucun service Firebase dans le projet, y compris Firebase Authentication, Firestore, Cloud Functions, Cloud Storage et Firebase Analytics.

## 1. Référence produit et limites du document

Ce document remplace la proposition de stack v1.0. Il couvre exclusivement les fonctions présentes dans la page Figma « Unsaid V3 — Premier volet », y compris ses parcours V3.2 et V3.3 inspectés.

Référence : [maquette Unsaid](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid-%E2%80%94-Identit%C3%A9-visuelle?node-id=242-1312).

La maquette est un prototype. Ses simulations de saisie, d’acceptation par le partenaire, de biométrie, d’audio, de copie et de notifications ne constituent pas des fonctionnalités déjà opérationnelles. Le serveur et les applications devront réellement implémenter les comportements décrits ici.

Les règles produit explicites sont distinguées des propositions techniques et des décisions restant ouvertes. Les identités, codes, dates et délais courts de démonstration ne doivent pas être repris comme constantes de production.

### Fonctions incluses

- Bienvenue et accès au compte par adresse e-mail et code de vérification à six chiffres, sans mot de passe.
- Génération, copie et saisie d’un code de liaison de six caractères, lettres majuscules et chiffres.
- Acceptation de la liaison, attente du partenaire et choix des deux surnoms croisés.
- Accès aux notes uniquement après finalisation de la liaison et des deux surnoms.
- Liste de notes et discussions, rédaction plein écran et dépôt d’une note privée.
- Signal au partenaire sans extrait du contenu ; demande de partage.
- Dépôt de notes et envoi de messages texte/vocaux hors connexion : file locale persistante, icône `rotate-cw-fading-clock` en attente et envoi automatique au retour du réseau.
- Partage immédiat ou programmé par l’auteur, puis ouverture d’une discussion pour les deux partenaires.
- Messages texte et vocaux : maintien pour enregistrer, relâchement pour envoyer sans préécoute.
- Proposition de clôture, second accord et suppression définitive de la discussion et de son historique pour les deux.
- Profil avec identité, initiales, code d’invitation, préférences de verrouillage et notifications.
- Verrouillage natif : biométrie et repli vers le code du téléphone, verrouillage immédiat.
- Centre d’activité, autorisation des notifications et alertes sans contenu privé.
- Fin de la liaison, révocation des accès, invalidation des anciens codes et génération de nouveaux codes.

Le journal personnel, les réactions emoji, les photos, les vidéos, les appels, les paiements, la connexion sociale et l’archivage des discussions n’appartiennent pas à ce périmètre. Aucun module, écran ou API spécifique ne doit les introduire. Les mesures techniques de sécurité, sauvegarde et suppression nécessaires aux fonctions incluses restent à prévoir.

## 2. Architecture retenue

### Principes

1. Une application React Native/Expo et un langage TypeScript partagé avec le backend.
2. Un monolithe modulaire NestJS, sans microservices ni Kubernetes.
3. PostgreSQL comme source de vérité pour les autorisations, états et échéances.
4. REST pour les commandes métier et la récupération de l’historique ; Socket.IO pour la synchronisation en direct.
5. Les permissions sont vérifiées côté serveur à chaque opération HTTP, événement Socket.IO et accès média.
6. Aucun texte privé dans un signal, une notification, une réponse non autorisée ou un journal technique.
7. Les changements métier sensibles sont transactionnels et résistent aux répétitions et accès simultanés.
8. Les échéances sont persistantes ; elles ne dépendent ni d’un téléphone connecté ni d’un simple minuteur en mémoire.
9. Une ressource appartient à une liaison déterminée. Une nouvelle liaison ne récupère jamais les données de l’ancienne.
10. Le fonctionnement hors ligne ne contourne pas les règles du serveur et ne garantit pas l’effacement à distance d’un appareil déconnecté.

### Stack

| Couche | Technologie | Usage dans ce périmètre |
|---|---|---|
| Application | React Native + Expo + TypeScript | iOS et Android |
| Navigation | Expo Router | Connexion, liaison, notes, discussions, profil et verrouillage |
| Données serveur côté mobile | TanStack Query | Requêtes, mutations, cache et resynchronisation |
| État d’interface | Zustand, seulement si nécessaire | États transverses légers ; pas de duplication des données serveur |
| File d’envoi locale | expo-sqlite avec SQLCipher, clé dans SecureStore | Outbox chiffrée persistante des notes et messages explicitement envoyés |
| État du réseau | @react-native-community/netinfo + vérification API | Détection des changements de connexion et reprise contrôlée des envois |
| Fichiers locaux | expo-file-system + chiffrement applicatif des vocaux en attente | Conservation durable et privée des fichiers jusqu’à confirmation ou purge |
| Formulaires et validation | React Hook Form + Zod | E-mail, codes, surnoms et entrées métier |
| Secrets locaux | Expo SecureStore | Jetons et secrets de session selon la stratégie mobile |
| Authentification locale | expo-local-authentication | Biométrie et repli natif vers le code de l’appareil |
| Audio | expo-audio + intégration native Opus si nécessaire | Permissions, capture/lecture et compression à la source ; validation native obligatoire |
| Fonctions d’interface | expo-clipboard, expo-linear-gradient ; Reanimated si utile | Copie du code, identité visuelle et transitions |
| Notifications | expo-notifications + Expo Push Service | Enregistrement des appareils, réception et ouverture des alertes |
| Backend | NestJS + TypeScript | Logique métier et autorisations |
| API et temps réel | REST + Socket.IO | Commandes, historique et synchronisation |
| Données | PostgreSQL + Prisma | Persistance, contraintes, migrations et transactions |
| Traitements différés | Redis + BullMQ | Révélations, e-mails, push et nettoyage des médias |
| Fichiers | Amazon S3 ou Azure Blob Storage privé | Vocaux ; adaptateur de stockage natif du fournisseur choisi |
| E-mails | Gmail + Nodemailer | SMTP authentifié côté serveur, OAuth2 recommandé |
| Déploiement | Docker + Docker Compose + Caddy | Services sur un serveur et terminaison HTTPS |
| Monorepo | pnpm Workspaces | Mobile, backend et contrats partagés |
| CI | GitHub Actions | Qualité, tests, construction et déploiement contrôlé |
| Tests | Jest, Supertest, React Native Testing Library, Maestro | Métier, intégration et parcours mobile |
| Erreurs et exploitation | Sentry, logs structurés et métriques ciblées | Détection des incidents sans contenu privé |

Les versions compatibles sont figées dans les fichiers de dépendances au démarrage du projet, après vérification avec le SDK Expo choisi. Ne pas utiliser des versions « latest » non maîtrisées en production. Turborepo et OpenTelemetry ne sont pas nécessaires au premier déploiement ; aucun service correspondant n’est requis par ce document.

### Notifications sans Firebase applicatif

L’application utilise Expo Push Service. Expo relaie vers APNs sur iOS et FCM sur Android. Le propriétaire du projet accepte explicitement FCM comme transport Android via Expo, y compris les identifiants techniques nécessaires. Aucun backend, SDK applicatif ou stockage Firebase n’est ajouté.

## 3. Déploiement sur un serveur

Un serveur peut exécuter plusieurs conteneurs indépendants via Docker Compose :

| Service | Responsabilité |
|---|---|
| `proxy` | Caddy : HTTPS et routage HTTP/WebSocket |
| `api` | NestJS REST et Socket.IO |
| `worker` | Même code backend, commande distincte pour BullMQ et la réconciliation |
| `postgres` | Base persistante, volume dédié |
| `redis` | BullMQ, configuration de persistance et mémoire adaptée |

Le mobile est construit et distribué séparément via les outils Expo ou des builds locaux ; il n’est pas servi par le conteneur API.

Le serveur sera une machine virtuelle AWS EC2 ou Azure Virtual Machines, exécutant Docker Compose conformément au choix d’auto-hébergement. Le stockage des vocaux est externe : Amazon S3 sur AWS ou Azure Blob Storage sur Azure. « Azure S3 » n’est pas le nom du service Azure ; utiliser son API Blob native derrière un adaptateur, sans ajouter de passerelle S3. Choisir un seul fournisseur pour le premier déploiement et garder calcul, données et médias dans une même région autant que possible.

Proposition de départ : AWS EC2 + S3, pour rester directement compatible avec la stack de stockage S3 prévue ; Azure VM + Blob constitue une alternative complète. Aucun cluster ECS/Fargate ou Kubernetes n’est requis pour ce déploiement sur une VM. La région et le dimensionnement seront choisis avant mise en production après mesures, pas à partir d’une promesse de capacité arbitraire.

Les sauvegardes de l’infrastructure restent hors serveur. Les sauvegardes contenant des contenus supprimables ne doivent pas permettre leur réintroduction : section 16.

Les ports PostgreSQL et Redis ne sont pas exposés publiquement. Les secrets sont injectés au déploiement. Les volumes ne sont jamais supprimés lors d’une mise à jour ordinaire. Les sauvegardes chiffrées sont conservées hors serveur et leur restauration est testée.

Cette architecture privilégie un coût et une exploitation simples. Un serveur unique constitue un point de panne commun : pendant une indisponibilité, les commandes, le chat et les révélations peuvent être retardés. Le worker rattrape les opérations valides après reprise ; aucune disponibilité continue n’est promise.

## 4. Compte et connexion par code e-mail

### Parcours

1. L’utilisateur saisit son adresse e-mail.
2. Le backend crée un challenge et fait envoyer un code de six chiffres.
3. L’utilisateur saisit le code ; il peut en demander un nouveau.
4. Après validation, le serveur crée le compte si nécessaire ou ouvre la session existante.
5. Il retourne une session et l’état d’accès courant : attente de liaison, surnoms ou espace actif.

### Exigences techniques

- Code généré aléatoirement, à durée limitée, à usage unique, associé au challenge et à l’adresse.
- Ne pas stocker le code en clair dans la base ou les logs ; employer une protection adaptée à sa faible entropie, par exemple un HMAC avec secret serveur.
- Limiter les demandes d’envoi, renvois et tentatives de validation, notamment par challenge, adresse et origine.
- Proposition technique : code valable 10 minutes, 5 essais par challenge, délai minimum de 60 secondes entre envois et limite initiale de 5 envois par heure et par adresse, complétée par une limite par origine. Un renvoi invalide le challenge précédent. Ces valeurs sont des paramètres techniques ajustables, pas des règles tirées de la maquette.
- Éviter de révéler inutilement si une adresse possède déjà un compte.
- Jeton d’accès court, refresh token avec rotation et révocation ; conserver les secrets locaux dans SecureStore.
- Révocation serveur des sessions compromises et traitement des renouvellements simultanés.

Il n’y a ni mot de passe Unsaid, ni hash de mot de passe Argon2id, ni parcours de réinitialisation de mot de passe dans ce périmètre. La biométrie locale ne remplace pas l’authentification de session côté serveur.

## 5. Liaison, invitations et surnoms croisés

### Règles UX confirmées

- Une invitation utilise un code de six caractères alphanumériques majuscules.
- Le créateur peut le copier ; l’autre personne saisit le code et accepte la liaison.
- Tant que la liaison et les deux surnoms ne sont pas finalisés, aucune création ou consultation de note n’est autorisée.
- Le profil et la copie du code restent disponibles pendant l’attente.
- Chacun choisit le surnom qu’il donne à l’autre.
- Le surnom reçu détermine l’identité affichée de la personne dans le couple et son initiale.
- Quand les deux surnoms sont prêts, l’écran de fin de liaison permet d’ouvrir l’espace.

Exemple : A donne « Mon chéri » à B, dont l’initiale devient M. B donne « Doudou » à A, dont l’initiale devient D. Les propres notes d’un utilisateur n’affichent pas son initiale personnelle.

### Proposition de représentation

`PENDING_ACCEPTANCE → PENDING_NICKNAMES → ACTIVE → ENDED`

Les choix individuels de surnom sont enregistrés séparément. Le passage à `ACTIVE` exige les deux valeurs validées et les deux membres attendus. L’ouverture mobile reflète cet état serveur ; elle ne l’active pas arbitrairement.

L’acceptation du code est transactionnelle : empêcher une auto-liaison, une troisième personne ou deux acceptations concurrentes incompatibles. Une personne ne peut pas être engagée dans deux liaisons courantes incompatibles. La gestion des invitations réciproques ou concurrentes doit être spécifiée et testée.

Les codes sont générés côté serveur, protégés contre l’énumération, vérifiés avec limitation de débit et ne servent jamais de jeton d’accès aux données. Les codes n’expirent pas automatiquement. Un code ne peut finaliser qu’une liaison avec une seule autre personne : sa consommation et l’affectation du partenaire sont atomiques. Après acceptation, le code consommé est retiré de l’interface et devient inutilisable, même si les surnoms ne sont pas encore finalisés. Pendant cette phase, afficher l’attente des surnoms, pas un nouveau code. Après séparation, chacun reçoit un nouveau code. Voir section 16 pour les surnoms modifiables.

## 6. Notes privées et partage

### Cycle de la note

- L’utilisateur ouvre une page de rédaction plein écran avec date et heure.
- Le bouton de dépôt apparaît à partir de la saisie ; une note vide ne peut pas être déposée.
- Le dépôt connecté crée la note privée et le signal partenaire, sans révéler d’extrait. Hors connexion, il enregistre d’abord une intention locale persistante ; le signal n’est créé qu’après acceptation du dépôt par le serveur (section 8.1).
- Le destinataire peut demander le partage ; la demande ne déverrouille rien.
- L’auteur peut partager spontanément ou après demande.
- Seul l’auteur choisit le partage immédiat ou sa programmation.
- Le partage ouvre une discussion pour les deux membres de la liaison valide.

### Proposition de modèle

Séparer l’état de visibilité de la note de l’état de la demande :

- Note : `PRIVATE`, `SCHEDULED`, `SHARED`.
- Demande de partage : aucune demande ou `PENDING`, avec résolution lorsque le partage intervient.
- Programmation : `revealAt` en UTC, date de validation et informations de fuseau nécessaires à l’affichage.

Aucun brouillon n’est sauvegardé, localement ou côté serveur, avant dépôt. Une note explicitement déposée hors connexion est en revanche conservée dans l’outbox locale chiffrée jusqu’à sa synchronisation : ce n’est plus un brouillon. La saisie reste en mémoire ; sortir d’une rédaction non validée demande confirmation de l’abandon. Après dépôt, la note privée peut être modifiée tant qu’elle n’est ni partagée ni programmée. La programmation fige son texte, conformément à son caractère irrévocable. Une modification ne produit pas une nouvelle note ni un nouveau signal de dépôt. L’UX ne définit pas de refus explicite d’une demande : ne pas ajouter cette action ou un état de refus sans décision produit.

Les réponses destinataire avant révélation ne contiennent jamais le texte, même dans des champs cachés, aperçus, événements Socket.IO ou métadonnées de notification. Les contrôles s’appliquent également à la lecture directe par identifiant.

### Partage immédiat

Dans une transaction, vérifier l’auteur, la liaison active et l’état partageable ; révéler la note et créer une seule discussion. Les doubles clics ou reprises réseau ne créent pas plusieurs discussions.

### Partage programmé

- Choix d’une date et d’une heure future dans l’heure locale de l’auteur.
- Conversion serveur vers un instant UTC sans ambiguïté ; gérer les changements d’heure et dates locales invalides.
- Après validation, texte et moment sont définitifs ; aucune modification ou annulation n’est exposée.
- Le texte reste fermé avant l’échéance.
- À l’échéance, l’autorisation de révélation dépend directement de `revealAt <= heure UTC serveur` et de la validité de la liaison, indépendamment du passage du worker. La discussion associée est préparée avant l’échéance et reste inaccessible jusque-là. Le worker effectue les notifications et la matérialisation des états ; il ne conditionne pas le droit de lecture.
- Le délai de cinq secondes de la démonstration n’est pas une règle de production.

## 7. Fiabilité des échéances et des événements

PostgreSQL enregistre l’échéance et un événement de traitement dans la même transaction. Un mécanisme d’outbox publie les tâches vers BullMQ, sans inclure le texte privé dans leurs données.

Le worker :

1. Revérifie l’échéance, la note, l’auteur et la validité de la liaison.
2. Effectue une transition transactionnelle unique.
3. Crée la discussion si nécessaire.
4. Déclenche les événements de synchronisation et notifications autorisées.

Prévoir les reprises, délais entre essais, alertes sur échecs et une réconciliation périodique, ainsi qu’au démarrage. Une panne entre la base et Redis ne doit pas perdre une programmation. Une exécution répétée ne doit ni révéler plusieurs fois ni dupliquer chat ou notification.

Exigence produit : aucune marge de retard volontaire et aucune révélation anticipée. BullMQ ne constitue pas une horloge temps réel garantie. Pour ne pas retarder l’accès à cause d’un worker, les contrôles serveur calculent directement la visibilité à partir de l’échéance UTC ; la discussion est précréée verrouillée à la programmation. Toute commande à l’échéance applique cette même règle, même si le statut matérialisé est encore `SCHEDULED`. Le client recalcule son affichage au premier plan et se resynchronise. Un serveur indisponible, une connexion coupée ou un push retardé empêchent néanmoins de garantir un affichage à la seconde exacte : cette limite physique ne doit pas être présentée comme résolue par UTC. Surveiller et alerter sur tout retard de traitement observé. Une séparation ou suppression de discussion ne doit jamais être annulée par un ancien job, événement ou retry. Les tâches devenues obsolètes sont neutralisées côté serveur, même si elles restent présentes dans Redis.

## 8. Discussions texte et vocal

### Texte

- Historique persistant tant que la discussion est accessible.
- Envoi depuis la flèche affichée après saisie.
- Persistance locale avant affichage de l’envoi en attente, puis persistance serveur avant affichage de la confirmation d’envoi.
- Identifiant client d’idempotence pour les répétitions réseau.
- Pagination de l’historique et récupération des messages manqués après reconnexion.
- Ordre de référence défini par le serveur, indépendant de l’heure du téléphone.

### Vocaux

- Demander l’autorisation du microphone, avec possibilité de refus.
- Maintenir le bouton pour enregistrer ; relâcher déclenche l’envoi sans préécoute.
- Afficher les états d’enregistrement, d’envoi, d’échec et de lecture nécessaires au fonctionnement réel.
- Ne confirmer l’envoi qu’après réception et validation du fichier et du message serveur.
- Gérer les interruptions audio, passage en arrière-plan, perte réseau et accès révoqué pendant un transfert.
- Limite retenue : 15 minutes par vocal, sans durée minimale artificielle hors rejet d’un fichier vide ou illisible. À 15 minutes, arrêter la capture et déclencher le même envoi qu’au relâchement, sans préécoute.
- Format cible unique : codec Opus dans un conteneur Ogg, extension `.ogg` et type `audio/ogg`. `.opus` et `.ogg` ne sont pas deux codecs différents.
- Proposition technique : mono, débit cible 24 kbit/s, plafond d’entrée compressée de 5 Mio et contrôle serveur de la durée réelle. 15 minutes à ce débit représentent environ 2,7 Mo hors surcharge.
- Encoder et compresser sur le téléphone avant transfert. La compatibilité capture/lecture Ogg-Opus et l’accès aux morceaux ne sont pas supposés acquis avec expo-audio seul : réaliser une preuve de compatibilité iOS/Android ; si nécessaire, employer un module Expo natif et une bibliothèque Opus maintenue et auditée. Aucun simple changement d’extension ne convertit un fichier.
- Découper le transfert en morceaux reprenables, proposition initiale 256 Kio, avec identifiant d’upload, indices, empreintes et validation finale. Ce découpage réseau est géré par l’API et ne dépend pas de la taille minimale des parties multipart du stockage.
- Finaliser le vocal uniquement après vérification du fichier assemblé et de la discussion ; toute clôture ou séparation pendant le transfert invalide sa finalisation.
- Lecture progressive à la demande, avec contrôle d’accès et support des requêtes partielles ; pas de diffusion en direct pendant que l’autre personne enregistre.

Les fichiers sont stockés dans un espace privé Amazon S3 ou Azure Blob Storage. PostgreSQL conserve leur clé, taille, format, durée, propriétaire, liaison et discussion. Les accès sont autorisés côté serveur ; aucune URL publique permanente n’est utilisée. Pour respecter la révocation, la lecture passe par un endpoint serveur contrôlé, y compris lors des reprises et lectures partielles ; aucune URL signée durable n’est donnée au lecteur. Le serveur interrompt les flux actifs lors d’une révocation. Des octets déjà reçus sur un appareil ne peuvent pas être retirés rétroactivement.

Nettoyer les enregistrements locaux temporaires, transferts abandonnés et objets orphelins. Aucun vocal ne peut être rattaché à une discussion supprimée ou à une ancienne liaison révoquée.

### Temps réel

Socket.IO synchronise aussi les états de liaison, demandes, révélations, clôture et séparation. Il ne remplace ni la persistance ni la resynchronisation REST. Chaque commande et accès à une room est autorisé selon l’état courant, et pas seulement au moment de la connexion initiale.

## 8.1 Mode hors connexion et file d’envoi mobile

### Comportement produit

Un utilisateur déjà connecté, dont la liaison a été confirmée active et les surnoms finalisés, peut continuer à rédiger et déposer une note ou envoyer un message dans une discussion connue lorsque le réseau est coupé. Une première connexion, une nouvelle liaison ou l’ouverture d’une discussion jamais chargée requiert le serveur. Aucune donnée privée non révélée n’est téléchargée à l’avance pour le mode hors ligne.

- Avant l’action de dépôt/envoi, la saisie reste en mémoire, sans sauvegarde automatique de brouillon.
- Après dépôt/envoi explicite, conserver l’élément localement et l’afficher immédiatement à son auteur. Présenter uniquement une petite icône discrète `rotate-cw-fading-clock`, à proximité de l’aperçu dans la liste ou de l’heure du message dans le chat, sur le principe de la petite horloge des captures WhatsApp fournies. Le libellé « En attente de connexion » est réservé à l’accessibilité, pas affiché sous forme de texte. L’icône n’implique aucun envoi réussi.
- Une note hors ligne reste privée. Son signal, son activité et son éventuel push partenaire attendent l’acceptation serveur ; le téléphone ne fabrique ni n’envoie directement la notification partenaire.
- Les textes et vocaux du chat suivent le même principe. Un vocal reste disponible localement jusqu’à l’acceptation du fichier et du message serveur ; ses morceaux déjà transférés peuvent être repris.
- Dès qu’Internet et l’API sont accessibles, relancer automatiquement les éléments admissibles, sans nouvel appui sur Envoyer. Un Wi-Fi connecté sans Internet ou une API indisponible laisse les éléments en attente.
- Conserver la même indication discrète pendant la tentative, sans texte « Envoi en cours », puis retirer l’icône uniquement après confirmation de persistance serveur. Cela signifie « envoyé au serveur », jamais « reçu » ou « lu » par le partenaire.
- Conserver la file après fermeture et redémarrage de l’application, sans demander une nouvelle validation d’envoi.
- Une coupure réseau, un délai de connexion dépassé ou une indisponibilité temporaire de l’API reste un état d’attente avec reprise automatique et temporisation progressive : aucune popup, bannière, alerte, toast ni texte d’erreur ou bouton de réessai. Seule la petite icône est visible. Les erreurs temporaires restent techniques et ne sont pas présentées comme un échec à l’utilisateur. Une impossibilité définitive sans rapport avec la connexion (discussion supprimée, liaison terminée, stockage local plein) suit son traitement spécifique ci-dessous ; elle ne doit pas être déguisée en attente réseau perpétuelle.

La référence WhatsApp porte sur une petite horloge grise intégrée à la ligne ou au message, sans encadré ni état d’erreur : conserver le symbole demandé `rotate-cw-fading-clock` dans cette présentation compacte. L’icône doit rester discrète et lisible ; une animation éventuelle respecte la préférence de réduction des animations. Utiliser l’asset du système d’icônes du projet ou un vecteur approuvé portant ce nom. Ne pas ajouter une bibliothèque d’icônes complète pour ce seul symbole.

### Persistance et synchronisation

Implémenter une outbox mobile dans `expo-sqlite` chiffré avec SQLCipher, avec migrations locales ; sa clé est stockée dans SecureStore. Valider cette configuration dans les builds natifs. Le cache TanStack Query présente les éléments et se réconcilie avec les réponses ; il n’est pas à lui seul la file durable. Ne pas utiliser un simple tableau Zustand, AsyncStorage en clair ou la seule file Socket.IO comme stockage des envois.

Chaque entrée conserve : `operationId` UUID stable, compte, identifiant immuable de liaison, discussion éventuelle, type d’opération, contenu chiffré ou référence de fichier chiffré, ordre local, dates de création, état, essais et dernière erreur technique sans contenu. États proposés : `PENDING`, `SENDING`, `ACKNOWLEDGED`, `FAILED`. Après un arrêt pendant `SENDING`, vérifier le résultat avec le serveur ou reprendre avec le même identifiant, sans générer un nouvel envoi.

Écrire l’entrée et son ordre local dans une transaction avant de présenter l’élément comme durable. Remplacer ensuite l’élément optimiste par l’identifiant serveur, y compris si l’événement Socket.IO arrive avant la réponse HTTP. Une contrainte serveur sur utilisateur et `operationId`, avec comparaison de l’empreinte du payload, empêche de créer deux notes/messages ou d’accepter un contenu différent sous une même clé. L’état d’idempotence doit survivre suffisamment aux retries et à la suppression sans conserver le texte privé ; un retry ne recrée jamais une ressource purgée.

Un seul coordinateur mobile vide la file. Préserver l’ordre local par discussion ; ne pas faire doubler un vocal en attente par un texte plus récent de cette même discussion. Des discussions différentes peuvent avancer indépendamment. L’ordre serveur reste l’ordre officiel et aucune date locale ne permet de réinsérer rétroactivement un message avant des messages déjà acceptés. Déclencher la reprise au changement réseau, au retour au premier plan et au démarrage, avec retries limités en fréquence et sans boucle de polling agressive.

### Sécurité et conflits au retour du réseau

Avant de rejouer les éléments, renouveler la session si nécessaire et resynchroniser l’état de la liaison, les suppressions et les discussions concernées. Le serveur revérifie encore ces conditions au moment de chaque écriture : une vérification préalable ne protège pas d’une clôture simultanée.

- Discussion clôturée ou liaison terminée : refuser les opérations, retirer les entrées et vocaux correspondants, purger les copies privées et afficher une indication générique d’impossibilité d’envoi. Ne jamais déplacer un ancien envoi vers une nouvelle liaison ni ressusciter le fil.
- Session expirée : suspendre jusqu’au renouvellement ou à la reconnexion au même compte ; ne rien envoyer sous un autre compte. Une déconnexion explicite purge la file et les fichiers du compte, avec avertissement si des éléments restent non envoyés.
- Suppression reçue pendant un upload : interrompre le transfert, empêcher la finalisation et supprimer les fragments.
- Stockage local plein ou erreur d’écriture : ne pas afficher un élément comme durablement mis en attente ; conserver la saisie en mémoire et expliquer l’échec de sauvegarde locale.
- Réponse ou événement tardif : vérifier compte, liaison et état de purge avant toute réinsertion dans le cache.

Conserver seulement un cache chiffré et minimal des discussions consultées nécessaire pour y écrire hors ligne ; ne pas télécharger automatiquement tout l’historique. Exclure l’outbox et les vocaux privés des sauvegardes mobiles non maîtrisées. Les fichiers vocaux en attente sont chiffrés dans un emplacement durable de l’application, pas uniquement dans un répertoire temporaire susceptible d’être nettoyé. Les supprimer après confirmation serveur et selon la politique de lecture locale. SQLCipher ne chiffre pas les fichiers audio externes : leur protection est distincte.

### Limites explicites

Cette file concerne le dépôt initial de notes et les messages texte/vocaux. Les partages immédiats ou programmés, modifications d’une note déjà serveur, clôtures, séparations et changements de liaison restent des opérations à confirmer en ligne ; ils ne sont pas exécutés silencieusement plus tard. Une programmation existante continue côté serveur même si l’auteur est hors ligne.

Sur iOS/Android, l’envoi automatique est garanti lorsque l’application peut s’exécuter et joindre l’API. Si le système la suspend ou si elle est arrêtée de force, aucun envoi immédiat en arrière-plan n’est garanti ; la file reprend au prochain réveil autorisé ou à l’ouverture. Le verrouillage local masque les contenus ; après un redémarrage, la reprise attend le déverrouillage lorsque celui-ci est nécessaire pour accéder aux secrets locaux. Une révocation survenue pendant la coupure ne peut être connue qu’à la reconnexion.

## 9. Clôture à deux et suppression silencieuse

### Règles confirmées

- Chaque participant peut proposer la clôture depuis le chat.
- Le panneau explique la suppression définitive pour les deux.
- Confirmer la proposition constitue le premier accord ; le même utilisateur ne peut pas fournir le second.
- Le partenaire peut examiner puis accepter, ou choisir « Plus tard ».
- « Plus tard » conserve la discussion et la demande.
- Avant le second accord, discussion et historique restent accessibles.
- Après le second accord, discussion, messages et vocaux sont supprimés pour les deux ; la ligne disparaît et son ancien lien n’ouvre plus le contenu.
- Retour direct à la liste sans bannière, popup ou alerte finale de suppression.

### Implémentation

Modèle proposé : discussion `OPEN`, demande de clôture distincte `PENDING`, puis discussion `DELETING` inaccessible et suppression effective. `DELETING` est un état technique, pas un écran supplémentaire.

Dans une transaction, enregistrer le second accord, rendre le fil inaccessible et créer les tâches de purge. La suppression des objets audio est reprise jusqu’à réussite. Conserver uniquement les références techniques minimales nécessaires au nettoyage et à l’idempotence ; aucun historique privé ne reste consultable.

Un événement technique invalide immédiatement les caches des clients connectés et retire le fil sans message utilisateur. Aucune notification push finale de suppression n’est envoyée. Une notification de demande de clôture devenue obsolète ne peut pas rouvrir le contenu.

La suppression active et le traitement des sauvegardes doivent être distingués : ne pas promettre l’effacement instantané de toutes les copies de sauvegarde. Une restauration ne doit pas réintroduire un historique précédemment supprimé ; documenter la procédure de purge après restauration.

## 10. Profil et verrouillage natif

### Profil

- En liaison : surnom reçu, initiale correspondante, e-mail, icône de liaison et initiales croisées.
- Sans liaison : identité propre au compte, présentation « Ton espace » et action « Lier un partenaire ».
- Code d’invitation et copie uniquement avant acceptation ou après séparation ; jamais visibles une fois le code consommé.
- Préférences : verrouillage et notifications.
- Action de fin de liaison lorsqu’une liaison existe.
- Pas de phrase de statut relationnel supplémentaire.

### Protection locale

- Présenter l’activation de la protection.
- Recueillir le consentement système nécessaire, puis obtenir la vérification native avant d’annoncer l’activation réussie.
- Protection facultative, désactivée par défaut. Proposer la biométrie à l’ouverture uniquement lorsque la protection a été activée.
- Laisser le système gérer les essais, l’annulation et le repli vers le code de l’appareil.
- Prévoir l’indisponibilité ou le blocage de la biométrie.
- Proposer « Verrouiller maintenant ».
- Ne révéler aucun contenu privé tant que le déverrouillage n’a pas réussi.

Unsaid ne recueille ni visage, ni empreintes, ni code de l’appareil ; aucun PIN Unsaid n’est créé. Le code système n’est pas reproduit dans un formulaire applicatif.

Masquer le contenu lors du verrouillage, protéger les aperçus dans le sélecteur d’applications et faire passer les liens de notification par les mêmes barrières d’accès. Proposition retenue : masquer dès le passage en arrière-plan et exiger une nouvelle vérification au retour lorsque la protection est activée, sans délai de grâce. Un prompt natif d’authentification ne doit pas déclencher une boucle de reverrouillage. Refuser l’activation laisse la préférence désactivée ; annuler un déverrouillage laisse l’espace fermé. La désactivation d’une protection déjà active exige une vérification native réussie. Vérifier le parcours sur des builds natifs et appareils réels iOS/Android, pas seulement dans Expo Go.

## 11. Centre d’activité et notifications

### Événements couverts

- Acceptation d’invitation.
- Dépôt d’une note.
- Demande de partage.
- Révélation d’une note et disponibilité de la discussion.
- Nouveau message texte ou vocal.
- Demande de clôture.
- Fin de liaison.

Le second accord entraîne une synchronisation technique mais aucune alerte finale de suppression. Les demandes croisées simultanées sont traitées selon la règle transactionnelle de la section 16.

### Règles

- Centre d’activité persistant et état vide « Tout est calme ».
- Activation des push et gestion du refus d’autorisation système.
- Payloads génériques, sans texte de note, de message ou contenu audio.
- Enregistrement et nettoyage des tokens d’appareils ; ne pas confondre succès de soumission et réception effective.
- Une notification n’accorde aucun droit : à l’ouverture, revérifier session, verrouillage local, liaison et ressource.
- Éviter les doublons lors des reprises de jobs.
- Distinguer les événements internes des notifications push : une activité peut être synchronisée sans push.
- Les catégories et préférences supplémentaires non dessinées ne sont pas ajoutées.

## 12. Fin de liaison et nouveau cycle

La personne liée ouvre la confirmation depuis le profil. Elle peut annuler ou confirmer. L’UX ne demande pas de second accord pour cette opération.

Après confirmation :

1. Terminer la liaison courante et retirer immédiatement les accès des deux membres.
2. Invalider les anciens codes et créer un nouveau code pour chaque compte.
3. Neutraliser les révélations et autres tâches obsolètes associées à l’ancienne liaison.
4. Révoquer l’accès aux rooms et aux médias de cet espace ; notifier les applications connectées.
5. Purger les caches applicatifs contrôlés et empêcher la réapparition des anciennes données à la reconnexion.
6. Présenter le nouveau code et permettre une future liaison.

Une nouvelle liaison utilise un nouvel identifiant et ne récupère pas les notes ou discussions de l’ancienne. Un ancien lien ou une ancienne notification reste soumis aux permissions actuelles.

La séparation déclenche aussi la suppression définitive de l’ancien espace : notes privées et partagées, discussions, textes, vocaux, demandes, programmations et activités rattachées. Elle ne requiert pas l’accord du partenaire. La révocation est immédiate ; la purge des objets et fragments techniques est reprise jusqu’à réussite. Le serveur ne peut pas effacer instantanément des données déjà présentes sur un appareil hors ligne ni des copies réalisées par une personne.

## 13. Modèle de données et contrats API

### Entités proposées

| Entité | Données principales |
|---|---|
| `users` | Compte et e-mail vérifié |
| `auth_challenges` | Challenge de code protégé, expiration, tentatives, consommation |
| `sessions` | Refresh tokens protégés, rotation et révocation |
| `couple_links` | Liaison, état et fin |
| `couple_members` | Deux membres et surnoms donnés/reçus |
| `couple_invitations` | Code protégé, propriétaire, validité et consommation |
| `notes` | Auteur, liaison, texte privé, visibilité et échéance |
| `share_requests` | Note, demandeur, état et dates |
| `discussions` | Note d’origine, liaison et état technique |
| `chat_messages` | Discussion, auteur, type texte/vocal et identifiant d’idempotence |
| `closure_requests` | Discussion, premier accord et second accord distinct |
| `media_assets` | Clé objet, auteur, rattachement et état de purge |
| `notifications` | Destinataire, type, lecture et références minimales |
| `device_tokens` | Appareil, utilisateur et token push |
| `outbox_events` | Événements à publier et état de traitement |

Des métadonnées de purge et événements de sécurité minimaux peuvent être conservés selon une durée documentée, sans texte ni vocal. Clés étrangères, index, contraintes d’unicité et transactions complètent les validations applicatives. Un ID imprévisible n’est jamais une autorisation.

### REST indicatif — à formaliser dans OpenAPI

| Groupe | Opérations |
|---|---|
| Auth | Demander un code, vérifier, renvoyer, renouveler la session |
| Liaison | Créer/copier le code, rejoindre, consulter l’état, valider le surnom, terminer |
| Profil | Consulter l’identité et les préférences présentes dans l’UX |
| Notes | Déposer, lister les cartes autorisées, consulter selon permissions |
| Partage | Demander, partager immédiatement, programmer une fois |
| Discussions | Consulter l’historique paginé et envoyer du texte |
| Vocaux | Autoriser le transfert, finaliser l’envoi et lire selon permissions |
| Clôture | Proposer, examiner et accepter le second accord |
| Activité | Lister les activités et gérer leur lecture |
| Appareils | Enregistrer ou révoquer un token push |

Ces opérations n’ajoutent pas d’écrans. Les commandes sensibles sont exposées de préférence en REST ; Socket.IO diffuse les changements confirmés. Si un envoi est aussi exposé par Socket.IO, il réutilise le même service métier et les mêmes contrôles.

### Modules NestJS

`auth`, `users`, `couples`, `notes`, `share-requests`, `discussions`, `media`, `notifications`, `jobs`, `database`, `health`.

La clôture appartient au domaine discussions ; la séparation au domaine couples. Ne pas créer de module journal, réactions ou photos. Réutiliser les règles dans les accès HTTP, sockets et workers.

## 14. Sécurité, cache et exploitation

- HTTPS pour REST, WebSocket et médias ; secrets hors dépôt Git.
- Validation serveur stricte des données, limites de taille et de fréquence.
- Autorisation à chaque accès et changement d’état, y compris depuis les workers.
- Chiffrement du stockage et des sauvegardes selon l’hébergement ; gestion explicite des clés et accès opérateur.
- Aucun engagement de chiffrement de bout en bout : TLS et chiffrement au repos ne sont pas de l’E2EE.
- Aucun contenu privé, code e-mail, jeton ou URL signée dans les logs, traces, outils d’erreurs ou payloads de jobs.
- Cache mobile minimal et chiffré ; outbox et vocaux en attente protégés selon la section 8.1. Pas de persistance globale non chiffrée des notes et discussions.
- À la séparation, suppression ou changement de session, invalider les caches et transferts associés ; gérer les réponses tardives pour éviter leur réinsertion.
- Surveiller disponibilité, erreurs, espace disque, connexions base, files, délais de révélation et échecs de purge.
- Tester sauvegardes et restauration ; documenter les délais de récupération.
- Documenter conservation, traitement des copies techniques et fournisseurs avant lancement. Les obligations nécessaires au produit ne doivent pas être confondues avec des écrans supplémentaires non dessinés.

## 15. Organisation et vérifications

### Monorepo proposé

```text
unsaid/
  apps/
    mobile/          # Expo : auth, liaison, notes, discussions, profil, activité, verrouillage
    api/             # NestJS : REST, Socket.IO et point d’entrée worker
  packages/
    contracts/       # Schémas Zod, types et constantes réellement partagés
  infrastructure/
    compose/         # Docker Compose et proxy
    scripts/         # Sauvegarde, restauration et déploiement
  docs/
    product/
    api/
    operations/
```

Ne pas partager secrets, modèles de base sensibles ou logique d’autorisation avec le client.

### Tests prioritaires

1. Code e-mail valide, expiré, erroné, réutilisé et renvoyé ; limitation des tentatives.
2. Deux acceptations concurrentes, code invalide, auto-liaison et utilisateur déjà lié.
3. Refus de création/lecture de note avant acceptation et avant les deux surnoms.
4. Identités croisées et absence d’initiale personnelle sur ses propres notes.
5. Dépôt, signal sans extrait et impossibilité de lire la note par un accès direct non autorisé.
6. Demande sans révélation ; partage immédiat unique ; accès uniquement au couple concerné.
7. Programmation future, fuseaux, changement d’heure, interdiction de modification/annulation.
8. Révélation répétée, retardée, job manquant et reprise après panne ; aucune résurrection après séparation.
9. Chat texte et vocal : idempotence, historique manqué, permissions micro, interruption et échec réseau.
10. Premier accord sans fermeture ; « Plus tard » ; second accord distinct et concurrent avec un nouvel envoi.
11. Retrait silencieux du fil, accès refusé à l’ancien lien et purge audio reprise après échec.
12. Séparation : accès coupés sur API, sockets, médias, notifications et caches ; nouvelle liaison isolée.
13. Biométrie : activation, succès, échec, annulation, repli système, indisponibilité et retour d’arrière-plan.
14. Notification refusée, reçue en double, ressource supprimée, ancienne liaison et ouverture avec app verrouillée.
15. Restauration sans réapparition de contenu supprimé et reprise des tâches valides.
16. Mode avion : déposer une note, envoyer texte et vocal, vérifier l’icône `rotate-cw-fading-clock`, fermer/rouvrir puis reconnecter ; un seul envoi par élément et un seul signal de note.
17. Accusé serveur perdu, événement Socket.IO avant réponse et réseau intermittent : aucun doublon, ordre par discussion et reprise des morceaux audio.
18. Clôture ou séparation pendant la coupure : refus de l’envoi, purge de la file et absence de résurrection ; changement de compte sans fuite.
19. Wi-Fi sans Internet, API indisponible, session expirée, stockage plein, application suspendue et appareil verrouillé : indication honnête et reprise dans les conditions prévues.

CI : formatage, lint, TypeScript strict, tests métier et d’intégration avec PostgreSQL/Redis, build backend. Les parcours mobiles critiques sont vérifiés avec Maestro et sur appareils réels pour les fonctions natives. Déployer d’abord en validation, appliquer les migrations de façon contrôlée, puis déployer la production. Ne pas faire tourner des tests destructifs dans la base de production.

## 16. Décisions complémentaires et solutions proposées

Les règles explicitement fournies par le propriétaire sont intégrées aux sections précédentes. Les choix numériques ou mécanismes signalés ci-dessous comme propositions techniques sont les solutions recommandées pour lever les ambiguïtés ; ils ne prétendent pas provenir du design initial.

### 16.1 E-mails — Gmail et Nodemailer

Décision : Gmail pour l’envoi, Nodemailer côté serveur. Préférer OAuth2 ; un mot de passe d’application dédié reste une solution de démarrage si le compte l’autorise. Aucun identifiant Gmail dans le mobile. Gérer les erreurs SMTP, les limites du compte, l’attente et les reprises sans renvoyer de codes obsolètes. Un e-mail accepté par Gmail n’est pas une garantie de réception immédiate.

Nodemailer déconseille Gmail pour les charges de production. Ce choix est conservé conformément à la demande ; prévoir une interface de transport remplaçable si les quotas ou la délivrabilité bloquent les connexions. Aucun changement automatique de fournisseur n’est décidé.

### 16.2 Surnoms — autorité croisée

Décision : un seul mot, et seul le partenaire qui attribue le surnom peut le modifier. X ne peut jamais modifier son propre surnom ; Y modifie celui de X et inversement. L’API tire l’auteur du jeton de session et vérifie la liaison active, sans faire confiance à un identifiant envoyé par le client.

Proposition : 1 à 30 graphèmes Unicode, normalisation NFC, lettres et marques diacritiques seulement ; pas d’espace, chiffre ou ponctuation. Les exemples « Mon chéri » des maquettes deviennent incompatibles avec cette règle et doivent être remplacés par exemple par « Chéri ». L’initiale est le premier graphème affichable du surnom reçu, pas le premier octet. Les modifications sont synchronisées sur les deux applications et les profils, sans réécrire l’identité de l’auteur des messages. Ajouter une action « Modifier son surnom » au profil du partenaire ; aucun champ d’auto-modification.

### 16.3 Temps — UTC autoritaire et affichage local

Le serveur et PostgreSQL utilisent UTC (`timestamptz`), avec synchronisation de l’horloge de l’hôte et surveillance de sa dérive. Le client utilise le fuseau et l’horloge locale de l’appareil pour la saisie et l’affichage, puis transmet instant UTC, fuseau IANA et décalage sélectionné. Le serveur vérifie leur cohérence et le caractère futur du moment. Un changement de fuseau après validation change l’affichage, pas l’instant programmé.

L’heure du téléphone ne donne jamais l’autorisation de lire : modifier manuellement son horloge ne révèle rien. Retourner `serverNow` permet de détecter un décalage et de corriger les comptes à rebours. Pour une heure locale inexistante lors du changement d’heure, demander une autre heure ; pour une heure ambiguë, faire choisir explicitement l’occurrence. La règle d’accès indépendante du worker répond à l’absence de retard volontaire ; l’affichage exact sur un appareil hors ligne ne peut être garanti.

### 16.4 Deux demandes de clôture simultanées

Proposition : une demande de clôture logique par discussion, avec deux consentements uniques indexés par utilisateur et une version de consentement. Chaque panneau confirme explicitement la suppression définitive du fil, de la note d’origine, des textes et des vocaux pour les deux.

- Première confirmation : enregistrer le consentement et la demande ; garder le chat ouvert.
- Deuxième confirmation par l’autre personne, même depuis un panneau ouvert avant réception de la première demande : enregistrer son consentement et clore dans la même transaction.
- Deux requêtes du même utilisateur : un seul accord, jamais une clôture à deux.
- « Plus tard » ne constitue aucun consentement et conserve la demande.
- Sérialiser clôture et envoi par verrouillage de la discussion. Un message validé avant la clôture fait partie de l’historique supprimé ; un envoi validé après est refusé.
- Les retries retournent le résultat existant sans nouvelle suppression ni alerte.

Cette solution considère la confirmation « Proposer la clôture » comme un accord explicite à la suppression lorsque l’autre confirme aussi. Le libellé du panneau doit le rendre clair. Aucun archivage ou réouverture n’est disponible.

### 16.5 Suppression définitive, note comprise

Décision : après double accord, supprimer la note d’origine, son contenu, la discussion, textes, vocaux, demandes de partage/clôture, programmations, fragments d’upload et références d’activité devenues invalides. Après séparation, appliquer la même purge à tout l’ancien espace, sans attendre un second accord. Aucune restauration produit ou action administrateur ne doit rendre ces contenus à nouveau accessibles.

Proposition de protection contre la résurrection par sauvegarde : conserver un registre minimal de suppressions, sans contenu, indépendant de la restauration de la base et rejoué avant toute remise en ligne. Toute restauration est réalisée dans un environnement isolé, puis les données supprimées sont purgées avant d’autoriser des accès. Définir une rétention des sauvegardes de 7 jours comme valeur initiale proposée ; pendant ce délai, des copies techniques peuvent encore exister, mais ne doivent jamais être remises à disposition.

Cela garantit une suppression irréversible dans le fonctionnement du produit, pas l’impossibilité physique universelle de reconstituer un contenu depuis une copie détenue ailleurs. Si l’exigence vise aussi l’illisibilité immédiate dans toutes les sauvegardes, un système d’effacement cryptographique des clés séparées devra être conçu et validé ; il ne peut pas être promis par une simple suppression SQL.

Pour les vocaux, choisir un espace sans versioning ni rétention bloquante pour les contenus éphémères, ou purger explicitement toutes les versions, réplicas et copies configurées. Sur Azure, traiter aussi soft delete et snapshots. Vérifier les réglages réels avant lancement. Les sauvegardes d’infrastructure ne doivent pas recopier automatiquement les vocaux.

### 16.6 Rédaction et programmation

Interprétation recommandée : « modifiable tant que non partagée » s’applique aux notes privées non programmées. Une programmation confirmée fige immédiatement le texte et la date ; cette règle évite de modifier après engagement un contenu promis à une échéance irrévocable. Une saisie non déposée est perdue après abandon confirmé ; une note déposée hors ligne est durablement conservée dans l’outbox jusqu’à synchronisation. Une note acceptée par le serveur reste enregistrée et modifiable en ligne dans les limites ci-dessus.

### 16.7 Hébergement et choix encore opérationnels

Deux variantes autorisées : AWS EC2 + S3 ou Azure VM + Blob Storage. Choisir une seule variante avant provisionnement ; AWS EC2 + S3 est la proposition par défaut. Le dimensionnement, la région exacte, la validation native Ogg-Opus et les paramètres de compte Gmail restent à vérifier lors de l’implémentation. Aucun déploiement cloud ni compte payant n’est créé par ce document.

### 16.8 Conséquences sur la maquette

Les décisions du propriétaire prévalent sur les anciennes vues : retirer le code du profil après acceptation ; remplacer les surnoms à plusieurs mots ; ajouter la modification du surnom du partenaire ; afficher la limite de 15 minutes et les états d’envoi ; préciser la note d’origine dans les confirmations ; rendre la protection facultative. Ajouter l’indication `rotate-cw-fading-clock` sur les notes et messages en attente, sans aucun message d’erreur lié à une coupure réseau, conformément aux captures WhatsApp, ainsi que les traitements spécifiques définis en section 8.1. Cette mise à jour du document ne modifie pas le fichier Figma.

### Références techniques vérifiées

- [Expo SQLite : persistance et SQLCipher](https://docs.expo.dev/versions/latest/sdk/sqlite/)
- [Expo NetInfo : connectivité](https://docs.expo.dev/versions/latest/sdk/netinfo/)
- [Nodemailer : Gmail](https://nodemailer.com/guides/using-gmail)
- [Expo Audio : capacités et options par plateforme](https://docs.expo.dev/versions/latest/sdk/audio/)
- [Azure Blob Storage](https://learn.microsoft.com/en-us/azure/storage/blobs/storage-blobs-introduction)
- [Suppression de versions S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/DeletingObjectVersions.html)
- [BullMQ : traitements différés](https://docs.bullmq.io/guide/jobs/delayed)

## 17. Ordre de réalisation

1. Figer les décisions bloquantes et les transitions ; définir les contrats et contraintes de données.
2. Installer le monorepo, Compose, PostgreSQL, Redis, API, worker et CI.
3. Réaliser la connexion e-mail, la liaison, l’attente et les surnoms croisés avec contrôles serveur.
4. Réaliser le dépôt de note, les cartes sans extrait et les demandes de partage.
5. Réaliser les partages immédiats et programmés avec outbox et réconciliation.
6. Réaliser discussions texte et vocal, stockage privé, outbox mobile chiffrée, indicateurs d’attente et reconnexion sans doublons.
7. Réaliser clôture à deux, suppression silencieuse, séparation et nouveau cycle.
8. Finaliser profil, protection native et centre d’activité ; intégrer les notifications aux événements déjà construits.
9. Vérifier les parcours complets, la confidentialité, les pannes et la restauration avant publication.

**Architecture retenue : React Native/Expo + NestJS + PostgreSQL/Prisma + Socket.IO + Redis/BullMQ, auto-hébergés avec Docker Compose, stockage privé des vocaux et e-mails transactionnels. Firebase n’est pas utilisé comme service applicatif. Gmail + Nodemailer assurent les codes e-mail ; S3 ou Azure Blob héberge les vocaux Ogg-Opus ; les règles complémentaires de la section 16 prévalent sur les anciennes vues de la maquette. La dépendance de transport FCM pour les push Android via Expo est acceptée.**
