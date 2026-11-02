import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expoAuthentication, validateRemoteResult, toolchainFiles } from './build-android-ec2.mjs';

test('existing Expo auth is minimal, owner-only, and a token takes precedence without copying other state', () => {
  const home = mkdtempSync(join(tmpdir(), 'unsaid-auth-test-'));
  try {
    mkdirSync(join(home, '.expo'));
    const path = join(home, '.expo/state.json');
    writeFileSync(path, JSON.stringify({ auth: { sessionSecret: 'test-session-only', username: 'not-copied', userId: 'not-copied' }, unrelated: true }), { mode: 0o600 });
    assert.deepEqual(expoAuthentication({ home, env: {} }), { kind: 'session', value: 'test-session-only' });
    assert.deepEqual(expoAuthentication({ home, env: { EXPO_TOKEN: 'test-token-only' } }), { kind: 'token', value: 'test-token-only' });
    chmodSync(path, 0o644);
    assert.throws(() => expoAuthentication({ home, env: {} }), /privée indisponible/);
    rmSync(path);
    writeFileSync(join(home, 'state'), '{}', { mode: 0o600 });
    symlinkSync(join(home, 'state'), path);
    assert.throws(() => expoAuthentication({ home, env: {} }), /privée indisponible/);
    assert.throws(() => expoAuthentication({ home, env: { EXPO_TOKEN: 'secret\ninvalid' } }), /invalide/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

const commit = 'a'.repeat(40), attemptId = '12345678-1234-1234-1234-123456789abc';
const message = () => ({ temporaryCredentialsRemoved: true, result: {
  imageId: 'sha256:' + 'b'.repeat(64), configurationHash: 'c'.repeat(64), commit,
  toolchain: { pnpm: '10.34.9', easCli: '27.2.0', buildTools: '37.0.0' },
  artifact: '/opt/unsaid/mobile-builds/' + attemptId + '.apk', sha256: 'd'.repeat(64), bundleSha256: 'e'.repeat(64), bytes: 128,
  execution: { exitCode: 0, oomKilled: false, firewallVerified: true, cpuLimit: 1, memoryBytes: 4 * 1024 ** 3, swapBytes: 0, apiRevision: commit },
} });
test('remote success requires matching source, bounded execution, cleanup, and a fixed artifact location', () => {
  const context = { commit, attemptId, mode: 'build' };
  assert.equal(validateRemoteResult(message(), context).commit, commit);
  for (const change of [m => { m.temporaryCredentialsRemoved = false; },
    m => { m.result.commit = 'e'.repeat(40); }, m => { m.result.artifact = '/etc/passwd'; },
    m => { m.result.execution.oomKilled = true; }, m => { m.result.execution.exitCode = 1; },
    m => { m.result.execution.firewallVerified = false; }, m => { m.result.imageId = 'mutable-tag'; },
    m => { delete m.result.bundleSha256; }, m => { m.result.execution.cpuLimit = 2; }]) {
    const changed = message(); change(changed);
    assert.throws(() => validateRemoteResult(changed, context));
  }
});
test('toolchain identity covers all installer and entrypoint bytes', () => {
  const root = mkdtempSync(join(tmpdir(), 'unsaid-toolchain-test-'));
  try {
    const directory = join(root, 'infrastructure/android-build'); mkdirSync(directory, { recursive: true });
    for (const file of ['Dockerfile', 'provision.sh', 'entrypoint.mjs', 'ninja-single.sh']) writeFileSync(join(directory, file), file);
    const before = toolchainFiles(root);
    writeFileSync(join(directory, 'ninja-single.sh'), 'changed');
    assert.notEqual(toolchainFiles(root).configurationHash, before.configurationHash);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
