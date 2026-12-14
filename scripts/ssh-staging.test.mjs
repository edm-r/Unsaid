import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stagingSshConfig, STAGING } from './ssh-staging.mjs';

function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'unsaid-ssh-test-'));
  const key = join(dir, 'synthetic key');
  const known = join(dir, 'known hosts');
  writeFileSync(key, 'synthetic test key', { mode: 0o600 });
  writeFileSync(known, 'synthetic public host entry');
  try { fn({ UNSAID_SSH_KEY: key, UNSAID_SSH_KNOWN_HOSTS: known }, dir); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

test('direct and SSM preserve the same strict host key and private key', () => fixture(env => {
  for (const transport of ['direct', 'ssm']) {
    const config = stagingSshConfig({ env: { ...env, UNSAID_SSH_TRANSPORT: transport } });
    assert.ok(config.options.includes('StrictHostKeyChecking=yes'));
    assert.ok(config.options.includes(`HostKeyAlias=${STAGING.ip}`));
    assert.equal(config.options[config.options.indexOf('-i') + 1], env.UNSAID_SSH_KEY);
    assert.ok(config.options.includes('ForwardAgent=no'));
    assert.ok(config.options.includes('ClearAllForwardings=yes'));
    assert.deepEqual(config.options.slice(0, 2), ['-F', '/dev/null']);
  }
}));

test('SSM targets only the staging instance, SSH document, region and port', () => fixture(env => {
  const config = stagingSshConfig({ env: { ...env, UNSAID_SSH_TRANSPORT: 'ssm' } });
  assert.equal(config.host, `ubuntu@${STAGING.instance}`);
  assert.equal(config.options.find(value => value.startsWith('ProxyCommand=')),
    'ProxyCommand=aws --region eu-north-1 --no-cli-auto-prompt --no-cli-pager ssm start-session --target i-0d3fd959ec7d5adea --document-name AWS-StartSSHSession --parameters portNumber=22');
  assert.equal(config.options.filter(value => value.startsWith('ProxyCommand=')).length, 1);
}));

test('SSM is the default; direct requires opt-in and unknown transports fail closed', () => fixture(env => {
  assert.equal(stagingSshConfig({ env }).transport, 'ssm');
  const config = stagingSshConfig({ env: { ...env, UNSAID_SSH_TRANSPORT: 'direct' } });
  assert.equal(config.host, `ubuntu@${STAGING.ip}`);
  assert.ok(!config.options.some(value => value.startsWith('ProxyCommand=')));
  for (const mode of ['', 'auto', 'SSM', 'ssm; echo unsafe']) {
    assert.throws(() => stagingSshConfig({ env: { ...env, UNSAID_SSH_TRANSPORT: mode } }), /must be direct or ssm/);
  }
}));

test('OpenSSH parses paths containing spaces without changing the verified host', () => fixture(env => {
  const config = stagingSshConfig({ env: { ...env, UNSAID_SSH_TRANSPORT: 'ssm' } });
  // -G only renders configuration; it cannot establish a session or read private key contents.
  const result = spawnSync('ssh', ['-G', ...config.options, config.host], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes(`hostkeyalias ${STAGING.ip}\n`));
  assert.ok(result.stdout.includes(`userknownhostsfile ${env.UNSAID_SSH_KNOWN_HOSTS}\n`));
}));

test('missing or broadly readable key and control/percent paths fail closed', () => fixture((env, dir) => {
  chmodSync(env.UNSAID_SSH_KEY, 0o644);
  assert.throws(() => stagingSshConfig({ env }), /owner-only/);
  chmodSync(env.UNSAID_SSH_KEY, 0o600);
  assert.throws(() => stagingSshConfig({ env: { ...env, UNSAID_SSH_KNOWN_HOSTS: join(dir, 'missing') } }), /unavailable/);
  for (const path of ['/tmp/%h', '/tmp/line\ncommand', '/tmp/null\0path']) {
    assert.throws(() => stagingSshConfig({ env: { ...env, UNSAID_SSH_KEY: path } }), /Invalid SSH/);
  }
}));
