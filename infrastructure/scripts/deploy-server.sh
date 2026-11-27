#!/usr/bin/env bash
set -euo pipefail
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/assert-staging.sh"
[[ "$EUID" == 0 ]] || { echo 'Run with sudo on staging.' >&2; exit 1; }
export APP_REVISION=${1:-}
[[ "$APP_REVISION" =~ ^[0-9a-f]{40}$ ]] || { echo 'Expected an exact Git revision.' >&2; exit 1; }
release="/opt/unsaid/releases/$APP_REVISION"
[[ "$script_dir" == "$release/infrastructure/scripts" ]] || { echo 'Release path mismatch.' >&2; exit 1; }
exec 9>/opt/unsaid/deploy.lock
flock -n 9 || { echo 'Another deployment is running.' >&2; exit 1; }
cd "$release"
install -m 0644 infrastructure/sysctl/90-unsaid.conf /etc/sysctl.d/90-unsaid.conf
sysctl -p /etc/sysctl.d/90-unsaid.conf
export API_IMAGE="unsaid-api:$APP_REVISION"
docker build --target test -t "unsaid-api-test:$APP_REVISION" -f apps/api/Dockerfile .
bash "$script_dir/test-server.sh"
docker build --target runtime -t "$API_IMAGE" -f apps/api/Dockerfile .
bash "$script_dir/prepare-auth-secrets.sh"

# No secret contents leave this machine. Non-root API/worker receive read access
# through an explicit supplemental group; PostgreSQL keeps its existing secret.
chown root:2000 /opt/unsaid/secrets/postgres_password
chmod 0440 /opt/unsaid/secrets/postgres_password
configuration=/opt/unsaid/infrastructure/compose
backup=$(mktemp -d /opt/unsaid/rollback-XXXXXX)
cp "$configuration/staging.yml" "$backup/staging.yml"
cp "$configuration/Caddyfile" "$backup/Caddyfile"
if [[ -f /opt/unsaid/deployment.env ]]; then
  cp /opt/unsaid/deployment.env "$backup/deployment.env"
else
  touch "$backup/deployment.env"
fi
configuration_changed=0
rollback() {
  status=$?
  trap - EXIT
  if (( status != 0 && configuration_changed )); then
    echo 'Deployment failed; restoring the previous Compose configuration without deleting volumes.' >&2
    cp "$backup/staging.yml" "$configuration/staging.yml"
    cp "$backup/Caddyfile" "$configuration/Caddyfile"
    cp "$backup/deployment.env" /opt/unsaid/deployment.env
    previous_compose=(env -u API_IMAGE -u APP_REVISION docker compose --env-file /opt/unsaid/deployment.env -f "$configuration/staging.yml")
    rollback_failed=0
    "${previous_compose[@]}" up -d --wait --wait-timeout 120 --remove-orphans || rollback_failed=1
    "${previous_compose[@]}" exec -T proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile || rollback_failed=1
    "${previous_compose[@]}" exec -T proxy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile || rollback_failed=1
    if (( rollback_failed )); then
      echo 'Rollback could not be fully verified; operator intervention required.' >&2
    else
      python3 - "$backup/deployment.env" <<'PY' || rollback_failed=1
import json, sys, urllib.request
values = dict(line.strip().split('=', 1) for line in open(sys.argv[1]) if '=' in line)
with urllib.request.urlopen('https://13.62.247.76/health/ready', timeout=10) as response:
    result = json.load(response)
if result.get('status') != 'ok' or result.get('revision') != values.get('APP_REVISION'):
    raise SystemExit('Previous runtime revision not restored')
print('Previous runtime revision and proxy configuration restored')
PY
      if (( rollback_failed )); then echo 'Rollback health check failed.' >&2; fi
    fi
  fi
  if (( status == 0 )); then rm -rf -- "$backup"; fi
  exit "$status"
}
trap rollback EXIT
configuration_changed=1
cp infrastructure/compose/staging.yml "$configuration/staging.yml"
cp infrastructure/compose/Caddyfile "$configuration/Caddyfile"
push_enabled=0
if [[ -e /opt/unsaid/push-enabled ]]; then
  [[ -f /opt/unsaid/push-enabled && ! -L /opt/unsaid/push-enabled ]] || { echo 'Invalid push activation file.' >&2; exit 1; }
  push_enabled=$(cat /opt/unsaid/push-enabled)
  [[ "$push_enabled" =~ ^[01]$ ]] || { echo 'Invalid push activation value.' >&2; exit 1; }
fi
printf 'APP_REVISION=%s\nAPI_IMAGE=%s\nUNSAID_PUSH_ENABLED=%s\n' "$APP_REVISION" "$API_IMAGE" "$push_enabled" > /opt/unsaid/deployment.env.tmp
chmod 0600 /opt/unsaid/deployment.env.tmp
mv /opt/unsaid/deployment.env.tmp /opt/unsaid/deployment.env
compose=(docker compose --env-file /opt/unsaid/deployment.env -f "$configuration/staging.yml")
"${compose[@]}" config --quiet
"${compose[@]}" run --rm --no-deps proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
"${compose[@]}" up -d --wait --wait-timeout 90 postgres redis
# Additive migrations are applied before replacing the application. Keep a local
# encrypted-volume recovery dump; this is not the off-server backup strategy.
install -d -m 0700 /opt/unsaid/backups
database_backup=$(mktemp "/opt/unsaid/backups/pre-migration-${APP_REVISION:0:12}-XXXXXX.dump")
chmod 0600 "$database_backup"
"${compose[@]}" exec -T postgres pg_dump -U unsaid -d unsaid_staging -Fc > "$database_backup"
"${compose[@]}" run --rm --no-deps migrate
"${compose[@]}" run --rm --no-deps migrate node dist/operations/configure-runtime-role.js
# Runtime rollback never runs a destructive database migration down.
"${compose[@]}" up -d --wait --wait-timeout 120
"${compose[@]}" exec -T proxy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
python3 "$script_dir/check-tls.py"
python3 - "$APP_REVISION" <<'PY'
import json, sys, urllib.request
for route in ('live', 'ready'):
    with urllib.request.urlopen(f'https://13.62.247.76/health/{route}', timeout=10) as response:
        result = json.load(response)
    if result.get('revision') != sys.argv[1] or result.get('status') != 'ok':
        raise SystemExit(f'Unexpected {route} health response for this revision')
print('API liveness/readiness verified over public HTTPS at the deployed revision')
PY
# nobody traverses only this public operations directory, never secrets/releases.
install -d -m 0755 /opt/unsaid/operations
chmod o+x /opt/unsaid
install -m 0644 "$script_dir/check-tls.py" /opt/unsaid/operations/check-tls.py
install -m 0644 infrastructure/systemd/unsaid-tls-check.service infrastructure/systemd/unsaid-tls-check.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now unsaid-tls-check.timer
systemctl start unsaid-tls-check.service
printf '%s\n' "$APP_REVISION" > /opt/unsaid/deployed-revision
ln -sfn "$release" /opt/unsaid/current
"${compose[@]}" ps
