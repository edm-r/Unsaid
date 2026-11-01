#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  ref: { type: 'string', default: 'v3/base' },
  help: { type: 'boolean', default: false },
} });
if (values.help) {
  console.log('node scripts/deploy-staging.mjs [--ref codex/v3-00-infrastructure]\nFetch the exact GitHub branch, build/test on EC2, then deploy that revision. No local containers.');
  process.exit(0);
}
if (!/^(v3\/base|codex\/v3-[a-z0-9-]+)$/.test(values.ref)) throw Error('Expected v3/base or a codex/v3-* branch.');
function run(command, args, capture = false) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${command} failed (${result.status}); deployment not validated.`);
  return result.stdout?.trim();
}
const origin = run('git', ['remote', 'get-url', 'origin'], true);
if (!['https://github.com/edm-r/Unsaid.git', 'git@github.com:edm-r/Unsaid.git'].includes(origin)) throw Error('Unexpected GitHub repository.');
run('git', ['fetch', 'origin', `+refs/heads/${values.ref}:refs/remotes/origin/${values.ref}`]);
const revision = run('git', ['rev-parse', `refs/remotes/origin/${values.ref}^{commit}`], true);
if (!/^[0-9a-f]{40}$/.test(revision)) throw Error('Invalid Git revision.');
const key = process.env.UNSAID_SSH_KEY ?? join(homedir(), 'Projects/unsaid.pem');
const knownHosts = process.env.UNSAID_SSH_KNOWN_HOSTS ?? join(homedir(), '.codex/tmp/unsaid/v3/known_hosts');
const sshOptions = ['-i', key, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${knownHosts}`];
const host = 'ubuntu@13.62.247.76';
const directory = mkdtempSync(join(tmpdir(), 'unsaid-deploy-'));
try {
  const archive = join(directory, `${revision}.tar`);
  run('git', ['archive', '--format=tar', '-o', archive, revision]);
  run('ssh', [...sshOptions, host, 'install -d -m 0750 /opt/unsaid/incoming /opt/unsaid/releases']);
  run('scp', [...sshOptions, archive, `${host}:/opt/unsaid/incoming/${revision}.tar`]);
  // revision is strictly hexadecimal; no local shell expansion or secret interpolation.
  run('ssh', [...sshOptions, host, `set -eu; release=/opt/unsaid/releases/${revision}; if [ ! -d "$release" ]; then unpack=$(mktemp -d /opt/unsaid/releases/.incoming-XXXXXX); tar -xf /opt/unsaid/incoming/${revision}.tar -C "$unpack"; mv "$unpack" "$release"; fi; rm -f /opt/unsaid/incoming/${revision}.tar; sudo bash "$release/infrastructure/scripts/deploy-server.sh" ${revision}`]);
  console.log(`AWS staging validated at GitHub revision ${revision}: https://13.62.247.76/health/ready`);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
