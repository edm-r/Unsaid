# File locale des dépôts — stack 2.3

Le parcours02 conserve uniquement les notes explicitement déposées. Le brouillon de l’éditeur reste en mémoire, sans sauvegarde avant l’appui. Une transaction SQLite attribue l’ordre local et conserve le compte, la liaison immuable, le texte et l’UUID avant le retour à la liste. Un échec d’écriture garde le texte dans l’éditeur ; aucune carte durable fictive n’est affichée.

## Stockage et protection native

`expo-sqlite`58 utilise SQLCipher via son config plugin. La clé aléatoire256bits est conservée dans SecureStore avec `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. L’ouverture refuse une bibliothèque sans `cipher_version`. Après migrations et checkpoint, une seconde connexion indépendante, sans clé, doit refuser de lire le schéma avec `SQLITE_NOTADB` ; une autre erreur ne vaut pas preuve de chiffrement. Ce contrôle intervient avant l’ouverture du stockage au coordinateur.

Le module local `UnsaidOutboxProtection` prépare le répertoire avant SQLite : `noBackupFilesDir/UnsaidOutbox` sur Android ; `Application Support/com.merh.unsaid.outbox` avec `isExcludedFromBackup` appliqué et relu sur iOS. Il rejette avec un code générique si cette protection échoue, sans arrêter l’application. Les règles Android conservent aussi l’exclusion de SecureStore et de l’ancien emplacement potentiel sous `files/SQLite`. Les fichiers SQLite auxiliaires restent dans le même dossier protégé. Ni clé ni texte privé ne figurent dans la télémétrie ou les erreurs conservées.

Une invalidation par compte dans SecureStore précède les purges SQLite. Elle empêche le chargement d’un ancien cache READY si une suppression SQL échoue. Une révocation de session invalide ce cache avant la suppression du jeton. Si toutes les écritures de sécurité échouent simultanément, aucune application ne peut promettre une invalidation durable : la session reste en récupération et les envois ne sont pas autorisés dans ce processus.

## Reprise et isolation

Un coordinateur au premier plan, piloté par NetInfo et une sonde HTTPS de l’API réelle, reprend au démarrage, à la reconnexion et au retour à l’application. Il renouvelle la session puis recharge le bootstrap avant de rejouer les opérations. Chaque POST porte l’UUID local d’origine dans `Idempotency-Key`. L’API vérifie de nouveau l’accès et conserve un reçu durable, même après expiration du cache générique ou suppression de la note. Le champ `operationId` est présent dans les cartes auteur seulement et permet leur réconciliation avant même la réponse du POST.

Les reprises temporaires sont espacées de5à60secondes, avec respect d’un délai serveur plus long. Un Wi-Fi sans accès à l’API ne vaut pas connexion utilisable. La file persiste après arrêt forcé et reprend au prochain réveil permis ; aucun envoi immédiat sous suspension du système n’est garanti. L’icône `rotate-cw-fading-clock` reste visible jusqu’à confirmation ; « En attente de connexion » n’est qu’un libellé accessible. Aucun message réseau ni bouton Réessayer ne remplace cette indication.

Les lignes `ACKNOWLEDGED` et `FAILED` ne conservent plus leur contenu. Une autre identité ne peut pas expédier la file du compte précédent. Une liaison révoquée bloque ses callbacks et purge ses entrées/cache ; aucun ancien `coupleId` n’est remplacé par celui d’un nouvel espace. Une déconnexion explicite avertit si des entrées restent en attente, puis les purge avant de révoquer la session. Les modifications de notes déjà serveur et les demandes de partage restent des actions en ligne, sans reprise silencieuse.

Le cache persistant est limité au bootstrap READY connu et aux dépôts non confirmés. Les notes serveur, leur détail et l’historique ne sont pas persistés globalement. Les futurs messages et vocaux devront étendre cette fondation avec leurs propres parcours, ordre par discussion et fichiers chiffrés ; ils ne sont pas livrés dans le parcours02.

## Validation

Les suites `outbox-storage`, `outbox-native`, `outbox-backup`, `outbox-coordinator`, `provider-offline` et celles des écrans séparent les garanties SQL, les frontières natives simulées et le comportement de l’application. La SQLite en mémoire des tests ne prouve pas SQLCipher sur un appareil. L’autolinking et la syntaxe Swift/podspec ne prouvent pas une compilation complète.

Avant fusion, les deux nouveaux binaires de la même révision GitHub doivent démarrer et déposer avec les contrôles natifs actifs. Exécuter `.maestro/v3-02/06-offline-deposit.yaml`, puis le scénario07 sans aucun appui d’envoi après restauration réseau ; vérifier la conservation après fermeture et l’unique note/signal sur AWS. Contrôler aussi réponse perdue, réception partenaire sans extrait, changement de compte, déconnexion avec annulation/confirmation, thèmes et grande police. Garder les preuves hors Git et noter leur révision exacte dans la PR. Les anciens repacks ne contiennent ni SQLCipher ni le module de protection et ne valident pas cette évolution.

L’ancien `ITSAppUsesNonExemptEncryption=false` n’est plus présumé correct avec l’ajout de SQLCipher et a été retiré. La classification de chiffrement devra être renseignée lors d’une future soumission Apple ; ce parcours ne soumet pas d’application au Store.
