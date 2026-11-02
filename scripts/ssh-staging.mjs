#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STAGING = Object.freeze({
  instance: 'i-0d3fd959ec7d5adea', region: 'eu-north-1', ip: '13.62.247.76', user: 'ubuntu',
});

function localPath(value) {
  // OpenSSH expands percent tokens even in quoted configuration values.
  if (typeof value !== 'string' || !value || /[\x00-\x1f\x7f%]/.test(value)) {
    throw Error('Invalid SSH key or known_hosts path.');
  }
  return resolve(value);
}

export function stagingSshConfig({ env = process.env, home = homedir(), checkFiles = true } = {}) {
  const transport = env.UNSAID_SSH_TRANSPORT ?? 'ssm';
  if (!['direct', 'ssm'].includes(transport)) throw Error('UNSAID_SSH_TRANSPORT must be direct or ssm.');
  const key = localPath(env.UNSAID_SSH_KEY ?? join(home, 'Projects/unsaid.pem'));
  const knownHosts = localPath(env.UNSAID_SSH_KNOWN_HOSTS ?? join(home, '.codex/tmp/unsaid/v3/known_hosts'));
  if (checkFiles) {
    try {
      if (!statSync(key).isFile() || !statSync(knownHosts).isFile()) throw Error();
      if (statSync(key).mode & 0o077) throw Error();
    } catch { throw Error('SSH key (owner-only permissions) or verified known_hosts unavailable.'); }
  }
  const quotedKnownHosts = '"' + knownHosts.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
  const options = ['-F', '/dev/null', '-i', key,
    '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=15',
    '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${quotedKnownHosts}`,
    '-o', `HostKeyAlias=${STAGING.ip}`, '-o', 'ForwardAgent=no',
    '-o', 'ClearAllForwardings=yes', '-o', 'ControlMaster=no', '-o', 'ControlPath=none',
    '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2'];
  if (transport === 'ssm') {
    // Fixed target, document, region and port. No shell interpolation from env/user input.
    options.push('-o', `ProxyCommand=aws --region ${STAGING.region} --no-cli-auto-prompt --no-cli-pager ssm start-session --target ${STAGING.instance} --document-name AWS-StartSSHSession --parameters portNumber=22`);
  }
  return { transport, options, host: `${STAGING.user}@${transport === 'ssm' ? STAGING.instance : STAGING.ip}` };
}

export function main(args = process.argv.slice(2)) {
  if (args.length === 1 && args[0] === '--help') {
    console.log('node scripts/ssh-staging.mjs -- <remote command>\n--print-config emits non-secret SSH arguments only. Default transport: ssm; UNSAID_SSH_TRANSPORT=direct is explicit, with no automatic fallback.');
    return 0;
  }
  if (args[0] !== '--' && !(args.length === 1 && args[0] === '--print-config')) {
    throw Error('Expected --print-config or -- followed by a remote command.');
  }
  const config = stagingSshConfig();
  if (args[0] === '--print-config') { console.log(JSON.stringify(config)); return 0; }
  const result = spawnSync('ssh', [...config.options, '-T', config.host, ...args.slice(1)], { stdio: 'inherit' });
  if (result.error) throw Error('Unable to start SSH. Check SSH, AWS CLI and Session Manager plugin installation.');
  return result.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
