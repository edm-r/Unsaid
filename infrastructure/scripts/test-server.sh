#!/usr/bin/env bash
set -euo pipefail
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/assert-staging.sh"
[[ "$EUID" == 0 ]] || { echo 'Run with sudo on staging.' >&2; exit 1; }
[[ "${APP_REVISION:-}" =~ ^[0-9a-f]{40}$ ]] || { echo 'APP_REVISION must be an exact Git revision.' >&2; exit 1; }
export TEST_IMAGE="unsaid-api-test:$APP_REVISION"
test_directory=$(mktemp -d /opt/unsaid/test-XXXXXX)
export TEST_PASSWORD_FILE="$test_directory/postgres_password"
openssl rand -hex 32 > "$TEST_PASSWORD_FILE"
chown root:2000 "$TEST_PASSWORD_FILE"
chmod 0440 "$TEST_PASSWORD_FILE"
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
