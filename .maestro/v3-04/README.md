# Parcours 04 — harnais natif texte et vocal

Ces scénarios sont **préparés, pas exécutés**. Ils accompagnent les tests de contrats, d'outbox et d'intégration AWS ; leur génération et leur analyse syntaxique ne prouvent ni une compilation native, ni un envoi, ni une capture microphone. Les preuves du parcours 03 ne valident pas ce parcours.

## Préparer une phase

Le propriétaire de chaque appareil conserve la session existante, installe le binaire vérifié en mise à jour et ouvre l'écran demandé. Aucun scénario ne réinitialise l'app, ne la désinstalle, ne déconnecte le compte, ne change les permissions et ne bascule le réseau. Les comptes de test et la liaison doivent déjà être actifs ; aucun code OTP ni jeton ne figure dans les paramètres.

Après publication du candidat, utiliser Node 22 et un fichier JSON privé, mode `0600`, hors Git :

```sh
node scripts/render-journey04-flow.mjs \
  --commit <SHA_GIT_COMPLET> \
  --params-json /chemin/prive/phase.json \
  --output-dir /chemin/prive/nouvelle-tentative
```

Le répertoire parent doit exister et être canonique, hors de tout dépôt. Le nouveau répertoire est créé en `0700`, ses fichiers en `0600`, sans écraser une tentative. Les sources du générateur, des modèles et des écrans concernés doivent correspondre exactement au commit courant. Le générateur contrôle les empreintes des fichiers référencés ; il n'installe pas le binaire et ne vérifie pas à lui seul son reçu de compilation.

Structure du JSON, avec les vraies valeurs observées au moment de l'essai :

```json
{
  "flow": "send-text",
  "runId": "A1B2C3D4",
  "platform": "android",
  "deviceId": "IDENTIFIANT_APPAREIL",
  "apiRevision": "<40_caracteres_hexadecimaux>",
  "artifact": { "path": "/chemin/prive/application.apk", "sha256": "<64_caracteres_hexadecimaux>" },
  "scope": { "coupleId": "<UUID>", "discussionId": "<UUID>", "noteId": "<UUID_note_origine>" },
  "args": { "label": "TEXT_A" }
}
```

Une archive iOS `.tar.gz` ou `.zip` remplace l'APK sur iOS. Les libellés sont synthétiques : `A-Z`, chiffres et `_`, au plus 24 caractères, première lettre obligatoire. Le texte produit est `J04 <runId> <label>`. Choisir un nouveau run pour une nouvelle intention. Les UUID de message et d'opération proviennent de l'UI et des métadonnées serveur réelles, jamais d'une valeur inventée pour faire passer une assertion.

| Phase | Arguments exacts | Précondition et résultat observé |
| --- | --- | --- |
| `open-thread` | `searchDirection`: `UP` ou `DOWN` | Espace affiché ; ouvre la note partagée ciblée et son fil. |
| `send-text` | `label` | Fil ouvert, compositeur vide ; saisie puis **un** appui Envoyer. |
| `watch-text` | `label` | Partenaire déjà dans le même fil ; observe le nouveau texte sans rafraîchir ni relancer. |
| `verify-text` | `label`, `messageId`, `operationId`, `searchDirection` | Message canonique exact ; aucune ancienne ligne en attente du même UUID. |
| `offline-send` | `label` | Fil déjà connu et faute réseau gardée extérieurement ; un appui, puis une nouvelle ligne en attente. |
| `offline-after-cold` | `label`, `operationId`, `searchDirection` | Après arrêt/ouverture natifs gardant les permissions : Espace hors ligne → note partagée connue → fil → même intention en attente. |
| `after-replay` | `label`, `messageId`, `operationId` | Réseau restauré extérieurement ; attend l'acceptation automatique, sans nouvel appui Envoyer. |
| `history` | `label`, `messageId` | Fil avec une page antérieure réelle ; un appui « Voir les messages précédents », puis ancien message exact. |
| `microphone-decline` | aucun | Permission OS non accordée ; maintien réel, refus de la feuille applicative, retour au compositeur. |
| `voice-hold` | aucun | Permission microphone réellement accordée ; maintien réel trois secondes puis relâchement, sans préécoute. |
| `voice-read` | `messageId`, `seek` | Vocal canonique assez long, lecteur arrêté et contrôle visible ; lecture puis recherche à un point observé récemment. |

Pour `voice-read`, `seek` contient exactement `point: [x,y]`, `bounds: [left,top,width,height]`, `observedAtUtc`, `deviceId`, `hierarchy: {path,sha256}` et `screenshot: {path,sha256}`. Les deux fichiers sont de vraies captures du même appareil. Le point doit être strictement dans le rectangle observé, âgé d'au plus 30 secondes. Le générateur dérive un décalage dans le contrôle et la phase refuse une observation devenue trop ancienne avant le geste. Le rectangle est déclaré par l'opérateur et conservé comme tel : le générateur ne prétend pas l'avoir extrait de la hiérarchie. Une nouvelle disposition exige une nouvelle observation.

Le reçu `provenance.json` garde les empreintes des sources, paramètres et fichiers, le commit, l'appareil, le scope, la révision API déclarée et le nombre de gestes d'envoi. Il indique toujours que la préparation n'est pas une validation native. Avant toute exécution autorisée, vérifier la syntaxe avec **Maestro 2.12.0** et conserver son résultat. Ne pas surcharger les variables des scénarios générés avec `-e` : le reçu ne décrirait plus ce qui est joué.

## Séquence d'observation

1. Vérifier les reçus des deux compilations complètes, leurs signatures et leur installation, puis les sessions et la révision API HTTPS exacte. Ouvrir et consulter le fil sur les deux appareils en ligne. Enregistrer les compteurs et le dernier numéro de séquence sans contenu privé.
2. Démarrer `watch-text` côté destinataire avant `send-text` côté auteur. Rapprocher le nouveau message canonique et son UUID d'opération avec un seul reçu serveur. Refaire dans l'autre sens avec un autre libellé. Un arrêt de l'automate après Envoyer est un résultat incertain : vérifier la persistance avant tout nouveau geste, ne pas rejouer aveuglément.
3. Valider `history` avec suffisamment de messages réels pour au moins deux pages ; contrôler l'ordre serveur, les bornes exclusives et l'absence de doublon. Faire manquer un message au destinataire puis observer son rattrapage REST après retour au premier plan/reconnexion, sans supposer que Socket.IO est la persistance.
4. Sous une faute réseau bornée et un gardien de restauration possédés par l'opérateur, exécuter `offline-send`. Lire le nouvel `operationId` dans `pending-message-<UUID>` ; vérifier l'icône discrète et l'absence de bannière, toast ou bouton Réessayer. Arrêter puis rouvrir nativement l'app, **sans réinitialisation ni changement de permission**. Exécuter `offline-after-cold` depuis l'Espace et la carte partagée connue ; ne pas supposer la conservation d'une route ou utiliser un lien direct pour masquer une entrée hors ligne manquante. Restaurer le réseau et observer `after-replay` sans deuxième appui. Refaire un démarrage à froid après acceptation.
5. Mettre un vocal explicitement relâché en attente dans un fil, puis y envoyer un texte plus récent. Le texte doit rester derrière ce vocal. Vérifier qu'un autre fil admissible avance indépendamment. Reprendre les morceaux déjà acceptés avec le même UUID et le même manifeste ; prouver une seule finalisation, un seul message et l'ordre serveur attendu. Ces observations nécessitent les vraies métadonnées de file et d'upload ; les modèles ne fabriquent pas cette situation.

Une déconnexion Wi-Fi, un Wi-Fi sans Internet et une API indisponible sont des essais distincts. Les fautes réseau, leur restauration, les captures de métadonnées et les commandes natives d'arrêt/ouverture sont exécutées uniquement après coordination avec le propriétaire de l'appareil et du serveur. Chaque gardien doit avoir une échéance et une confirmation de restauration. Ces modèles ne contiennent aucun mécanisme de faute.

## Microphone, lecture et interruptions

Le refus de la feuille applicative n'est pas le refus du dialogue OS. Valider séparément l'OS : refus, autorisation, refus permanent/réglages et nouvel appui après autorisation. Accepter le microphone ne doit ni commencer une capture ni soumettre un message. Le test suivant doit effectuer un nouveau maintien explicite. Conserver l'état initial des permissions et le restaurer de manière coordonnée. `launchApp` de Maestro accorde toutes les permissions par défaut ; il est exclu de ces phases pour ne pas invalider ces contrôles.

`longPressOn` produit un maintien de trois secondes dans Maestro 2.12 ; aucun champ de durée imaginaire n'est ajouté. Le succès de `voice-hold` constate seulement les gestes et le retour au compositeur. Il faut ensuite rattacher le **nouveau** vocal à son UUID, son fichier chiffré, son manifeste et au message accepté : un ancien bouton Lecture ne prouve pas un nouvel envoi.

Valider sur Android et iOS la capture réelle Ogg/Opus mono, la durée réellement décodée et la lecture croisée Android → iOS et iOS → Android. Déclarer la source sonore : microphone du téléphone, microphone du Mac transmis au simulateur, ou PCM synthétique injecté dans un test de codec. Une injection PCM ne prouve pas le microphone ni l'audibilité matérielle ; un simulateur iOS ne remplace pas un iPhone physique pour une capacité qui l'exige.

Pour la lecture progressive et la recherche, utiliser un vocal assez long pour dépasser les deux blocs du cache lecteur. Un vocal de trois secondes, une capture d'écran ou la seule présence de `voice-position-*` ne prouvent pas le chargement progressif. Relever le premier son avant la fin du téléchargement, les positions réelles avant/après recherche et les requêtes partielles avec leurs offsets, `206`, `Content-Range`, `audio/ogg` et ETag SHA-256 canonique. Conserver seulement les métadonnées, jamais le Bearer ni une URL signée. Vérifier aussi pause/reprise, arrière-plan, interruption/focus audio, débranchement audio et accès révoqué pendant la lecture ; ne pas relancer automatiquement un enregistrement interrompu.

Le plafond de **15 minutes** reste un essai natif séparé à coordonner et annoncer : maintien continu réel, gardien indépendant, relâchement garanti en `finally` et état microphone confirmé au terme. Il n'est pas exécuté par ces modèles. Ne pas remplacer cet essai par un changement d'horloge, plusieurs maintiens courts ou un résultat de codec. Contrôler l'arrêt automatique au plafond, un seul fichier/intention/message, une durée décodée de 900000 ms et aucun deuxième envoi au relâchement physique tardif.

## Révocation, chiffrement et preuves

Les tests de scope et purge utilisent des fixtures isolées et un mécanisme opérateur privé, sous autorisation spécifique. Ne pas introduire un endpoint de test public ni simuler une future UX de clôture/séparation. Vérifier révocation pendant upload, refus de finalisation, abandon du flux lecteur, purge des fragments et des fichiers locaux chiffrés, absence de réinsertion après une réponse tardive et impossibilité de transférer l'intention à une autre liaison/compte. Une confirmation de déconnexion destructive ne fait pas partie de ces modèles.

| Gate | Preuves minimales à conserver hors Git |
| --- | --- |
| Source et livraison | Commit GitHub complet, résultat des checks isolés, exécuteur réel, reçu de build complet, profil/ABI/version, empreinte archive, certificat Android épinglé, empreintes exécutable et bundle iOS. Une analyse syntaxique n'est pas un build. |
| Installation et portée | Appareil/OS exacts, installation en mise à jour, session/scope préservés, permissions initiales, API HTTPS et worker de la révision attendue. |
| Gestes natifs | Version Maestro/driver, YAML et paramètres hashés, heures UTC, vidéos/captures/hiérarchies avant-pendant-après, succès ou échec conservé ; aucun `clearState` implicite. |
| Texte et outbox | UUID d'opération stable avant/après fermeture, compte/liaison/fil, identifiant canonique, ordre serveur, un message et un reçu sans contenu, événement avant/après HTTP réconcilié, pending retiré seulement après acceptation. |
| Vocal et reprise | Source sonore déclarée, permission réelle, UUID/manifeste/hash/taille/durée décodée, indices et empreintes de morceaux repris, une seule finalisation, ordre vocal → texte et indépendance de l'autre fil. |
| Confidentialité | SQLCipher natif actif, fichiers vocaux AEAD hors sauvegarde, pas de texte/clé en clair dans les fichiers privés inspectés, suppression après ACK/purge, barrières de génération sur les callbacks tardifs. |
| Lecture et révocation | Positions et offsets réels, premiers octets/son avant fin, métadonnées Range/ETag, interruption du lecteur et refus après révocation, nettoyage confirmé. |
| Fin de fenêtre | File attendue vide ou statut explicitement documenté, radios et permissions restaurées, gardiens terminés, compteur d'écran rétabli, aucun job natif résiduel. |

Ne conserver ni OTP, jeton, clé SQLCipher/AEAD, mot de passe, cookie, texte privé ni audio brut dans les rapports. Les corps synthétiques choisis pour l'essai restent explicitement identifiés comme tels. Les tests unitaires, les intégrations AWS/S3 et chaque essai natif ont des preuves distinctes. Un gate sans preuve reste en attente ; un essai échoué reste conservé même après une reprise réussie.

Références primaires : [Maestro 2.12.0](https://github.com/mobile-dev-inc/Maestro/releases/tag/cli-2.12.0), [longPressOn](https://docs.maestro.dev/reference/commands-available/longpresson.md), [tapOn](https://docs.maestro.dev/reference/commands-available/tapon.md), [scrollUntilVisible](https://docs.maestro.dev/reference/commands-available/scrolluntilvisible.md), [launchApp et permissions par défaut](https://docs.maestro.dev/reference/commands-available/launchapp.md). Les commandes ont aussi été confrontées aux sources du tag `cli-2.12.0`, notamment `YamlFluentCommand.kt` et `Orchestra.kt`.
