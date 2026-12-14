#!/usr/bin/env bash
set -euo pipefail
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/assert-staging.sh"
[[ "$EUID" == 0 ]] || { echo 'Run with sudo on staging.' >&2; exit 1; }
exec 7>/opt/unsaid/auth-secrets.lock
flock -w 30 7 || { echo 'Another auth secret preparation is running.' >&2; exit 1; }
directory=/opt/unsaid/secrets
[[ -d "$directory" && ! -L "$directory" ]] || { echo 'Invalid secrets directory.' >&2; exit 1; }
for name in auth_code_hmac_key auth_envelope_key app_database_password; do
  destination="$directory/$name"
  if [[ ! -e "$destination" && ! -L "$destination" ]]; then
    temporary=$(mktemp "$directory/.auth-key-XXXXXX")
    trap 'rm -f -- "$temporary"' EXIT
    openssl rand -base64 32 > "$temporary"
    chown root:2000 "$temporary"
    chmod 0440 "$temporary"
    mv -T -- "$temporary" "$destination"
    trap - EXIT
  fi
  [[ -f "$destination" && ! -L "$destination" ]] || { echo 'Invalid auth secret file.' >&2; exit 1; }
  chown root:2000 "$destination"
  chmod 0440 "$destination"
done
# The Gmail password is never generated or replaced by deployment.
[[ -f "$directory/gmail_app_password" && ! -L "$directory/gmail_app_password" ]] || {
  echo 'Configure Gmail with scripts/configure-gmail.py before deploying this journey.' >&2
  exit 1
}
chown root:2000 "$directory/gmail_app_password"
chmod 0440 "$directory/gmail_app_password"
echo 'Auth secret files prepared; no secret values printed.'
