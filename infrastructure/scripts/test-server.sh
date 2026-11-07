#!/usr/bin/env bash
set -euo pipefail
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/assert-staging.sh"
[[ "$EUID" == 0 ]] || { echo 'Run with sudo on staging.' >&2; exit 1; }
[[ "${APP_REVISION:-}" =~ ^[0-9a-f]{40}$ ]] || { echo 'APP_REVISION must be an exact Git revision.' >&2; exit 1; }
export TEST_IMAGE="unsaid-api-test:$APP_REVISION"
test_directory=$(mktemp -d /opt/unsaid/test-XXXXXX)
export TEST_PASSWORD_FILE="$test_directory/postgres_password"
export TEST_HMAC_KEY_FILE="$test_directory/auth_code_hmac_key"
export TEST_ENVELOPE_KEY_FILE="$test_directory/auth_envelope_key"
openssl rand -hex 32 > "$TEST_PASSWORD_FILE"
openssl rand -base64 32 > "$TEST_HMAC_KEY_FILE"
openssl rand -base64 32 > "$TEST_ENVELOPE_KEY_FILE"
chown root:2000 "$TEST_PASSWORD_FILE" "$TEST_HMAC_KEY_FILE" "$TEST_ENVELOPE_KEY_FILE"
chmod 0440 "$TEST_PASSWORD_FILE" "$TEST_HMAC_KEY_FILE" "$TEST_ENVELOPE_KEY_FILE"
test_project="unsaid-test-${APP_REVISION:0:12}-$$"
test_compose=(docker compose -p "$test_project" -f "$script_dir/../compose/integration.yml")
cleanup() {
  status=$?
  trap - EXIT
  "${test_compose[@]}" down --volumes --remove-orphans || status=1
  rm -rf -- "$test_directory"
  exit "$status"
}
trap cleanup EXIT
"${test_compose[@]}" config --quiet
"${test_compose[@]}" up --abort-on-container-exit --exit-code-from tests
export MEDIA_TEST_PREFIX="v3/test/${APP_REVISION:0:12}-$(cat /proc/sys/kernel/random/uuid)/"
test_compose+=(-f "$script_dir/../compose/media-integration.yml")
"${test_compose[@]}" config --quiet
"${test_compose[@]}" up --abort-on-container-exit --exit-code-from tests
