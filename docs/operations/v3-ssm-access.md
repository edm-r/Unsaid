# Accès au staging par AWS Session Manager

Les scripts utilisent SSH dans un tunnel Session Manager. Le changement de réseau du Mac ne nécessite plus de modifier une règle IP AWS. Le backend reste sur AWS et l’application continue d’appeler `https://13.62.247.76`.

Le 2 novembre 2026, le transport a été vérifié avec la clé existante et la clé d’hôte déjà connue : IMDSv2 confirme `i-0d3fd959ec7d5adea`, l’utilisateur distant est `ubuntu` et la révision est `072be5a27d7dfe474864fa4e380e6933365830a1`. L’agent SSM 3.3.4793.0 est Online. Le rôle d’instance `unsaid` possède déjà `AmazonSSMManagedInstanceCore`. Aucune politique IAM n’a été modifiée pour cette bascule.

## Utilisation

AWS CLI doit disposer d’une session valide. `aws login` ouvre le navigateur pour la connexion du propriétaire ; aucun mot de passe ni code MFA ne doit être placé dans le chat, les arguments ou le dépôt. Le connecteur AWS et le CLI local ont des sessions distinctes. Une session CLI expirée demande une nouvelle connexion même si l’adresse IP n’a pas changé. [Connexion AWS CLI](https://docs.aws.amazon.com/signin/latest/userguide/command-line-sign-in.html).

```sh
aws sts get-caller-identity
node scripts/ssh-staging.mjs -- 'id -un'
node scripts/deploy-staging.mjs --ref codex/v3-02-notes-privees
python3 scripts/configure-gmail.py --check
```

Le helper utilise par défaut `ssm`, la région `eu-north-1`, l’instance exacte et le document AWS `AWS-StartSSHSession` sur le port interne 22. Il conserve `UNSAID_SSH_KEY` et `UNSAID_SSH_KNOWN_HOSTS`, refuse les permissions trop larges de la clé et impose `StrictHostKeyChecking=yes`. `HostKeyAlias=13.62.247.76` réutilise l’entrée déjà vérifiée ; ne pas remplacer cette entrée ni accepter une nouvelle empreinte sans vérification indépendante. Le transfert SCP du déploiement utilise les mêmes options.

Pour les outils privés Python, appeler `node scripts/ssh-staging.mjs --print-config` et lire le JSON `{transport, options, host}` ; construire ensuite `['ssh', *options, '-T', host, commande]`. Cette commande ne contacte aucun serveur et ne lit pas le contenu de la clé. Garder les secrets éventuels dans stdin. Il n’y a aucun repli automatique vers SSH direct.

`UNSAID_SSH_TRANSPORT=direct` reste un secours explicite. Avec TCP22 fermé dans le security group, ce mode nécessite au préalable une règle temporaire limitée à l’IP d’administration courante `/32`, vérifiée puis retirée après dépannage. Ne pas ouvrir 22 à `0.0.0.0/0`.

## Prérequis et réseau vérifiés

- Mac : AWS CLI 2.38.5 et plugin Session Manager 1.2.896.0 arm64. Le plugin officiel est installé hors dépôt sous `~/.codex/tmp/unsaid/v3/session-manager/installed`, avec un lien dans `/opt/homebrew/bin`. Aucun journal détaillé du plugin activé.
- EC2 : agent SSM actif, service SSH interne et rôle d’instance approprié. La version installée dépasse le minimum SSH demandé par AWS ; les droits S3 restent inchangés.
- Le Mac et l’instance se connectent à AWS en HTTPS443. Le réseau doit permettre HTTPS/WebSocket. Aucun port d’administration entrant, bastion, conteneur local ou endpoint privé payant ajouté.

[Prérequis SSM](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-prerequisites.html), [SSH par Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-getting-started-enable-ssh-connections.html), [plugin macOS](https://docs.aws.amazon.com/systems-manager/latest/userguide/install-plugin-macos-overview.html).

La seule règle retirée est `sgr-02e48d0012429154d` : TCP22 entrant depuis `46.193.6.178/32`, dans `sg-0c7dd7faf0c15e71c`, après relecture et premier test SSM réussi. Les règles 80/443 et la sortie existante sont conservées. Après retrait, une nouvelle connexion SSM, les sondes HTTPS live/ready et un aller-retour SCP synthétique ont réussi ; le fichier temporaire distant a été supprimé. Preuves minimales privées : `ssm-ssh-smoke-safe.json`, `ssm-security-group-safe.json` et `ssm-post-closure-safe.json` dans `~/.codex/tmp/unsaid/v3`.

## Séparation des permissions

Le rôle de l’instance reçoit les droits de l’agent. L’identité du développeur reçoit les droits pour ouvrir une session. Ne pas donner `StartSession`, des droits IAM administratifs ou des identifiants humains à l’API/worker. L’identité opérateur actuelle, `AccountFullAccessRole`, reste large : le helper limite sa destination, sans réduire ses permissions IAM effectives.

Une future identité opérateur restreinte devra être testée séparément avant remplacement. Cette bascule ne livre ni politique IAM proposée, ni réduction de permissions non vérifiée. [Autorisations SSH](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-getting-started-enable-ssh-connections.html), [sessions et identités fédérées](https://docs.aws.amazon.com/systems-manager/latest/userguide/getting-started-restrict-access-examples.html).

SSH reste chiffré de bout en bout : Session Manager ne fournit pas d’enregistrement du contenu de ce tunnel SSH. Les événements d’accès AWS et les journaux opérationnels du serveur restent distincts. Ne pas ajouter de capture des commandes ou des flux contenant OTP, mots de passe ou textes privés.
