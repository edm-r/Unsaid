# Suppressions et restauration V3

Ce mécanisme appartient au parcours 05, en cours d'implémentation. Il ne constitue pas encore une validation de restauration ni une mise en place des sauvegardes PostgreSQL planifiées hors serveur. Les dumps de migration existants restent distincts d'une stratégie de sauvegarde complète.

## Autorité de la suppression

Une clôture exige deux consentements explicites de participants distincts à la même version de la confirmation, note d'origine comprise. Les verrous de session, de couple puis de discussion sérialisent cet accord avec les messages et les finalisations de vocaux.

Le registre S3 est indépendant d'un dump PostgreSQL. Il ne contient ni texte, ni vocal, ni code de connexion : seulement les références et la version nécessaires pour attester et rejouer une suppression. Son préfixe de staging est `v3/deletions/staging/`, distinct de `v3/voice/`. Les essais ont un préfixe de registre et des objets audio propres au run ; ils ne doivent jamais effacer le registre de staging.

Le protocole proposé utilise un objet `OPEN` avant tout engagement de suppression, puis une écriture conditionnelle `OPEN → DELETED` sur son ETag. Le succès de cette écriture, après vérification des deux accords sous verrous, est le point irréversible de la clôture. Une erreur de commit PostgreSQL ultérieure oblige à réparer sa projection ; elle n'annule pas l'accord enregistré. Le contenu devient inaccessible avant la purge SQL et le nettoyage S3 se poursuit avec reprise.

Une réponse S3 perdue ne prouve pas que l'écriture a été abandonnée. Le fil reste fermé pendant sa réconciliation. Avant toute écoute API, les objets `OPEN` existants sont renouvelés conditionnellement pour invalider les ETag des anciens writers ; les `DELETED` sont rejoués. Un ancien PUT de suppression échoue alors sur son ancien ETag, ou gagne avant le renouvellement et doit être observé comme `DELETED`. Un ancien processus ne doit jamais adopter une nouvelle incarnation. Le worker courant rejoue les suppressions ; il ne renouvelle pas les `OPEN` pendant le service.

Cette procédure exige **un seul processus API writer** et son remplacement complet lors d'un redémarrage ou d'une restauration. Elle n'est pas une coordination multi-writer générale. Ne pas lancer plusieurs instances API ni pratiquer un déploiement roulant sans une coordination supplémentaire vérifiée.

## Protection du registre

Le fichier [deletion-ledger-bucket-policy.json](../../infrastructure/aws/deletion-ledger-bucket-policy.json) définit deux refus limités au préfixe de staging : effacement d'un objet du registre et écriture sans en-tête conditionnel. Le 10 novembre 2026, AWS Access Analyzer n'a signalé aucun finding pour cette politique. Après une nouvelle lecture confirmant l'absence de politique existante, elle a été appliquée puis relue à l'identique. Un `DeleteObject` sur une clé de contrôle inexistante, exécuté depuis EC2 avec le rôle `unsaid`, a été refusé par un `AccessDenied` explicite de la politique de ressource ; aucun objet de contrôle ni contenu produit n'a été créé ou supprimé. Les essais du protocole applicatif restent à effectuer. Une politique existante devra toujours être préservée et fusionnée explicitement lors d'une évolution.

Cette protection ne rend pas le bucket immuable face à un administrateur capable de remplacer sa politique. Les vocaux gardent leur propre cycle de suppression. Ne pas inclure le registre dans une copie à restaurer ou dans l'inventaire de nettoyage des vocaux. Ne pas appliquer de règle de cycle de vie qui supprimerait ses tombstones. La lecture AWS a confirmé l'absence de configuration de cycle de vie le 10 novembre, le chiffrement AES256 par défaut et les quatre protections d'accès public actives. Les conditions d'écriture sont décrites dans la [documentation officielle S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html).

Le 10 novembre 2026, les appels AWS de contrôle ont retourné une configuration de versioning vide, l'absence d'Object Lock et de réplication. L'absence initiale de politique de bucket a été remplacée uniquement par les deux refus ci-dessus. Ces contrôles précèdent le déploiement du parcours 05. Ils ne prouvent pas le nettoyage d'un objet particulier ni la durée de conservation d'une sauvegarde. Les réponses AWS, la première tentative de script arrêtée avant mutation et l'application réussie sont conservées séparément hors Git dans `journey05-storage-audit-01` ; l'index initial a pour SHA-256 `2c2e09ba7b4ede428ac1e6df0a4910f64647ac1d5f25f5e66aa1696d5365f192`.

## Remise en ligne après restauration

1. Arrêter les writers de l'ancien environnement. Conserver le registre indépendant et ses droits d'accès ; ne jamais le remplacer par la copie contenue dans un ancien backup.
2. Restaurer la base dans un environnement isolé sur AWS, sans route publique et sans accès utilisateur. Ne pas restaurer directement sur la base active de staging pour tester cette procédure.
3. Appliquer les migrations compatibles du candidat exact. Vérifier explicitement le nom de la base isolée et le préfixe du registre ; une base d'essai ne doit pas lire le registre de staging par défaut, ni l'inverse.
4. Renouveler les `OPEN` avant d'autoriser un nouveau writer, puis parcourir et valider toutes les pages du registre. Toute erreur de lecture, d'autorisation ou de format bloque la remise en ligne.
5. Rejouer chaque suppression : rendre le fil inaccessible, retirer la note d'origine et les références privées en cascade, et reprendre la suppression des objets audio/fragments. Conserver les reçus sans contenu empêchant la recréation par retry.
6. Vérifier que les anciennes URL et opérations d'envoi ne rendent ni ne recréent le contenu, puis contrôler les tâches de nettoyage et les objets concernés. Conserver un reçu privé du candidat, du périmètre, des compteurs et des résultats, sans contenu ni URL signée.
7. Autoriser l'écoute API seulement après réconciliation réussie et validation indépendante. Une restauration qui n'a pas franchi ces contrôles reste isolée.

Les commandes exactes de l'opérateur et leur preuve d'exécution seront consignées après intégration du CLI et essais sur AWS. Aucun effacement instantané de toutes les copies physiques n'est promis. La rétention proposée de sept jours des sauvegardes reste à configurer et à tester avec la stratégie de sauvegarde complète.
