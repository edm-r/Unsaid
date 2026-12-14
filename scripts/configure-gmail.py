#!/usr/bin/env python3
"""Configure the dedicated Gmail password without a secret in argv or local files."""

import argparse
import getpass
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys


# This program runs only on the known EC2 host. It returns fixed status messages,
# never exception details, SMTP replies, credential values or email contents.
REMOTE_PROGRAM = r'''
import os, re, smtplib, ssl, stat, sys, tempfile, urllib.request
from pathlib import Path

def fail(message):
    print(message, file=sys.stderr)
    raise SystemExit(1)

if os.geteuid() != 0:
    fail("La configuration doit être exécutée par root sur EC2.")
try:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request("http://169.254.169.254/latest/api/token",
        method="PUT", headers={"X-aws-ec2-metadata-token-ttl-seconds":"60"})
    with opener.open(req, timeout=3) as result:
        token = result.read().decode()
    req = urllib.request.Request("http://169.254.169.254/latest/meta-data/instance-id",
        headers={"X-aws-ec2-metadata-token": token})
    with opener.open(req, timeout=3) as result:
        instance = result.read().decode()
    if instance != "i-0d3fd959ec7d5adea":
        raise ValueError()
except Exception:
    fail("Identité du serveur de staging non vérifiée ; aucune modification.")

path = Path("/opt/unsaid/secrets/gmail_app_password")
check_only = sys.argv[1:] == ["check"]
try:
    if check_only:
        metadata = path.lstat()
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != 0 or metadata.st_gid != 2000 or stat.S_IMODE(metadata.st_mode) != 0o440:
            raise ValueError()
        password = path.read_text().rstrip("\n")
    else:
        password = sys.stdin.read(128).strip()
    if not re.fullmatch(r"[a-zA-Z0-9]{16}", password):
        raise ValueError()
except Exception:
    fail("Mot de passe absent, invalide ou permissions du fichier incorrectes.")

try:
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=15,
                          context=ssl.create_default_context()) as smtp:
        smtp.login("unsaid031@gmail.com", password)
except smtplib.SMTPAuthenticationError:
    fail("Gmail refuse l’authentification. Vérifie le compte et son mot de passe d’application.")
except Exception:
    fail("Connexion SMTP non vérifiée. Aucun nouveau secret enregistré.")

temporary = None
if not check_only:
    try:
        if path.parent.is_symlink() or not path.parent.is_dir():
            raise ValueError()
        descriptor, temporary = tempfile.mkstemp(prefix=".gmail-", dir=path.parent)
        with os.fdopen(descriptor, "w") as target:
            os.fchmod(target.fileno(), 0o440)
            os.fchown(target.fileno(), 0, 2000)
            target.write(password + "\n")
            target.flush()
            os.fsync(target.fileno())
        os.replace(temporary, path)
        temporary = None
    except Exception:
        fail("Impossible d’enregistrer le secret sur le serveur.")
    finally:
        if temporary:
            os.unlink(temporary)

print("Gmail : authentification SMTP vérifiée ; secret serveur protégé (root:2000, 0440).")
print("Aucun e-mail envoyé par cette configuration. La réception sera testée dans le parcours.")
'''


def normalized_password(value):
    password = value.replace(" ", "")
    if not re.fullmatch(r"[a-zA-Z0-9]{16}", password):
        raise ValueError("Saisis les 16 caractères du mot de passe d’application Google, avec ou sans espaces.")
    return password


def ssh_arguments():
    result = subprocess.run(["node", str(Path(__file__).with_name("ssh-staging.mjs")), "--print-config"],
                            stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=10, check=False)
    try:
        config = json.loads(result.stdout)
        if result.returncode or set(config) != {"transport", "options", "host"}:
            raise ValueError()
        if config["transport"] not in ("direct", "ssm") or not isinstance(config["options"], list):
            raise ValueError()
        if not all(isinstance(value, str) for value in config["options"]):
            raise ValueError()
        if config["host"] not in ("ubuntu@13.62.247.76", "ubuntu@i-0d3fd959ec7d5adea"):
            raise ValueError()
    except (ValueError, TypeError):
        raise ValueError("Configuration SSH indisponible ; vérifier clé, known_hosts et transport.") from None
    return ["ssh", "-T", *config["options"], config["host"]]


def run_remote(ssh, password=None, check=False):
    command = "sudo -n python3 -c " + shlex.quote(REMOTE_PROGRAM) + (" check" if check else "")
    # Secret only through the encrypted SSH stdin channel, never arguments/env.
    result = subprocess.run(ssh + [command], input=None if check else password + "\n",
                            text=True, capture_output=True, timeout=75, check=False)
    # Only fixed messages emitted by our program may enter the local terminal.
    for line in result.stdout.splitlines():
        if line.startswith(("Gmail : authentification SMTP vérifiée", "Aucun e-mail envoyé")):
            print(line)
    if result.returncode:
        safe_errors = ("La configuration doit", "Identité du serveur", "Mot de passe absent",
                       "Gmail refuse", "Connexion SMTP non", "Impossible d’enregistrer")
        messages = [line for line in result.stderr.splitlines() if line.startswith(safe_errors)]
        raise ValueError(messages[0] if messages else "Configuration SSH/SMTP échouée ; aucun secret affiché.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Vérifier le secret déjà installé, sans l’afficher.")
    args = parser.parse_args(argv)
    ssh = ssh_arguments()
    if args.check:
        run_remote(ssh, check=True)
        return
    if not sys.stdin.isatty():
        raise ValueError("Lance ce script dans ton terminal interactif ; aucun secret par argument ou redirection.")
    result = subprocess.run(ssh + ["sudo -n true"], stdin=subprocess.DEVNULL,
                            capture_output=True, timeout=20, check=False)
    if result.returncode:
        raise ValueError("Connexion SSH non disponible ; vérifie le réseau avant de saisir le mot de passe.")
    print("Compte Gmail : unsaid031@gmail.com")
    print("Crée un mot de passe d’application dédié « Unsaid staging » sur https://myaccount.google.com/apppasswords")
    print("La saisie suivante est masquée. Ne saisis pas le mot de passe principal du compte.")
    password = normalized_password(getpass.getpass("Mot de passe d’application : "))
    run_remote(ssh, password=password)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.TimeoutExpired) as error:
        # OSError/subprocess exceptions can include argv: never render them.
        print(str(error) if isinstance(error, ValueError) else "Connexion interrompue ; relance le script.", file=sys.stderr)
        sys.exit(1)
    except (KeyboardInterrupt, EOFError):
        print("\nConfiguration annulée.", file=sys.stderr)
        sys.exit(130)
