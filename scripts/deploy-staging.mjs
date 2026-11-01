#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export function preparationCommand(revision, uploadId) {
  if (!/^[0-9a-f]{40}$/.test(revision)) throw Error('Invalid Git revision.');
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(uploadId)) throw Error('Invalid upload ID.');
  // Only validated hexadecimal identifiers are interpolated into this remote shell.
  return `set -eu
archive=/opt/unsaid/incoming/${revision}-${uploadId}.tar
release=/opt/unsaid/releases/${revision}
unpack=
cleanup() {
  status=$?
  trap - EXIT
  if [ -n "$unpack" ]; then rm -rf -- "$unpack"; fi
  rm -f -- "$archive"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
exec 8>/opt/unsaid/prepare.lock
flock -w 60 8
if [ -e "$release" ] || [ -L "$release" ]; then
  [ -d "$release" ] && [ ! -L "$release" ] || { echo 'Invalid existing release path.' >&2; exit 1; }
else
  unpack=$(mktemp -d /opt/unsaid/releases/.incoming-XXXXXX)
  tar -xf "$archive" -C "$unpack"
  [ -f "$unpack/infrastructure/scripts/deploy-server.sh" ] || { echo 'Incomplete release archive.' >&2; exit 1; }
  mv -T -- "$unpack" "$release"
  unpack=
fi
rm -f -- "$archive"
flock -u 8
exec 8>&-
sudo bash "$release/infrastructure/scripts/deploy-server.sh" ${revision}`;
}

function run(command, args, capture = false) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${command} failed (${result.status}); deployment not validated.`);
  return result.stdout?.trim();
}

export function main(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, options: {
    ref: { type: 'string', default: 'v3/base' },
    help: { type: 'boolean', default: false },
  } });
  if (values.help) {
    console.log('node scripts/deploy-staging.mjs [--ref codex/v3-00-infrastructure]\nFetch the exact GitHub branch, build/test on EC2, then deploy that revision. No local containers.');
    return;
  }
  if (!/^(v3\/base|codex\/v3-[a-z0-9-]+)$/.test(values.ref)) throw Error('Expected v3/base or a codex/v3-* branch.');
  const origin = run('git', ['remote', 'get-url', 'origin'], true);
  if (!['https://github.com/edm-r/Unsaid.git', 'git@github.com:edm-r/Unsaid.git'].includes(origin)) throw Error('Unexpected GitHub repository.');
  run('git', ['fetch', 'origin', `+refs/heads/${values.ref}:refs/remotes/origin/${values.ref}`]);
  const revision = run('git', ['rev-parse', `refs/remotes/origin/${values.ref}^{commit}`], true);
  const uploadId = randomUUID();
  const prepare = preparationCommand(revision, uploadId);
  const remoteArchive = `/opt/unsaid/incoming/${revision}-${uploadId}.tar`;
  const key = process.env.UNSAID_SSH_KEY ?? join(homedir(), 'Projects/unsaid.pem');
  const knownHosts = process.env.UNSAID_SSH_KNOWN_HOSTS ?? join(homedir(), '.codex/tmp/unsaid/v3/known_hosts');
  const sshOptions = ['-i', key, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${knownHosts}`];
  const host = 'ubuntu@13.62.247.76';
  const directory = mkdtempSync(join(tmpdir(), 'unsaid-deploy-'));
  let uploadAttempted = false;
  try {
    const archive = join(directory, `${revision}.tar`);
    run('git', ['archive', '--format=tar', '-o', archive, revision]);
    run('ssh', [...sshOptions, host, 'install -d -m 0750 /opt/unsaid/incoming /opt/unsaid/releases']);
    uploadAttempted = true;
    run('scp', [...sshOptions, archive, `${host}:${remoteArchive}`]);
    run('ssh', [...sshOptions, host, prepare]);
    console.log(`AWS staging validated at GitHub revision ${revision}: https://13.62.247.76/health/ready`);
  } finally {
    if (uploadAttempted) {
      try { run('ssh', [...sshOptions, host, `rm -f -- ${remoteArchive}`]); }
      catch { console.error(`Remote archive cleanup could not be confirmed: ${remoteArchive}`); }
    }
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
