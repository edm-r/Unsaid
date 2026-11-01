# Gmail — configuration du parcours de connexion

L’expéditeur choisi est `unsaid031@gmail.com`. Le propriétaire a retenu un mot de passe d’application Google dédié. La validation en deux étapes doit être activée pour pouvoir le créer : [aide Google](https://support.google.com/accounts/answer/185833?hl=fr).

Depuis ce compte, créer un mot de passe nommé « Unsaid staging » sur [la page Google des mots de passe d’application](https://myaccount.google.com/apppasswords). Dans un terminal du Mac :

```sh
cd /Users/apple/Projects/Unsaid
python3 scripts/configure-gmail.py
```

La saisie est masquée. Coller uniquement le mot de passe d’application à cette invite, jamais dans le chat, une commande shell, un fichier du dépôt ou une variable d’environnement. Le script utilise la clé SSH existante et le fichier `known_hosts` déjà vérifié. Il refuse les redirections d’entrée, vérifie l’identité EC2 attendue, authentifie le compte auprès de `smtp.gmail.com:465` avec TLS, puis remplace atomiquement `/opt/unsaid/secrets/gmail_app_password` (root:2000, mode 0440). Aucun mot de passe n’est écrit sur le disque du Mac. Un échec SMTP conserve le secret précédent.

Pour vérifier ultérieurement l’authentification et les permissions sans révéler le secret :

```sh
python3 scripts/configure-gmail.py --check
```

Cette commande n’envoie aucun e-mail. La connexion SMTP réussie ne prouve pas la réception d’un code ; celle-ci est vérifiée séparément avec les adresses de test désignées par le propriétaire. Le premier essai est manuel. La capture serveur autorisée pour les essais suivants devra rester temporaire, limitée à ces comptes et accessible uniquement par SSH, sans point d’entrée public ni code dans les rapports.

Google révoque les mots de passe d’application lors d’un changement du mot de passe principal. Dans ce cas, en créer un nouveau et relancer la configuration. L’intégration utilise Gmail conformément au choix du propriétaire ; [Nodemailer documente ce mode d’authentification](https://nodemailer.com/guides/using-gmail).
