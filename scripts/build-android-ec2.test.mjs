import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expoAuthentication, validateRemoteResult, toolchainFiles, safeFailureDiagnostics, safeCommandFailures, remoteBuildFailure, buildConfigurationHash, validateCacheMetadata } from './build-android-ec2.mjs';
import { failureClassifier } from '../infrastructure/android-build/diagnostics.mjs';
import { androidVariant, gradleProperties, gradleCacheInit, JAVA_TOOL_OPTIONS } from '../infrastructure/android-build/build-settings.mjs';
import { verifyJavaTemporaryExecution } from '../infrastructure/android-build/java-preflight.mjs';
import { SDK_PACKAGES } from '../infrastructure/android-build/sdk-preflight.mjs';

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
const buildHash = 'f'.repeat(64);
const cache = () => ({ version: 1, key: 'c'.repeat(64), budgetBytes: 8 * 1024 ** 3, commit,
  profile: 'preview', variant: 'universal', buildConfigurationHash: buildHash,
  beforeBytes: { 'gradle-modules': 0, 'gradle-wrapper': 0, 'gradle-build': 0, 'pnpm-store': 0, 'npm-cacache': 0 },
  afterBytes: { 'gradle-modules': 4096, 'gradle-wrapper': 0, 'gradle-build': 0, 'pnpm-store': 0, 'npm-cacache': 0 } });
const message = () => ({ temporaryCredentialsRemoved: true, result: {
  imageId: 'sha256:' + 'b'.repeat(64), configurationHash: 'c'.repeat(64), commit,
  sdkImageId: 'sha256:' + '9'.repeat(64), sdkConfigurationHash: '8'.repeat(64), sdkLayersVerified: true,
  toolchain: { pnpm: '10.34.9', easCli: '27.2.0', buildTools: '37.0.0', libraryBuildTools: '36.0.0', sdkPackages: [...SDK_PACKAGES] },
  artifact: '/opt/unsaid/mobile-builds/' + attemptId + '.apk', sha256: 'd'.repeat(64), bundleSha256: 'e'.repeat(64), bytes: 128,
  execution: { sdkPackagesVerified: true, javaTemporaryExecutionVerified: true, exitCode: 0, oomKilled: false, firewallVerified: true, cpuLimit: 1, memoryBytes: 4 * 1024 ** 3, swapBytes: 0, apiRevision: commit },
  profile: 'preview', variant: 'universal', abis: ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'], buildConfigurationHash: buildHash, cache: cache(),
} });
test('remote success requires matching source, bounded execution, cleanup, and a fixed artifact location', () => {
  const context = { commit, attemptId, mode: 'build', buildConfigurationHash: buildHash };
  assert.equal(validateRemoteResult(message(), context).commit, commit);
  for (const change of [m => { m.temporaryCredentialsRemoved = false; },
    m => { m.result.commit = 'e'.repeat(40); }, m => { m.result.artifact = '/etc/passwd'; },
    m => { m.result.execution.oomKilled = true; }, m => { delete m.result.execution.javaTemporaryExecutionVerified; }, m => { m.result.execution.exitCode = 1; },
    m => { m.result.execution.firewallVerified = false; }, m => { m.result.imageId = 'mutable-tag'; },
    m => { delete m.result.bundleSha256; }, m => { m.result.execution.cpuLimit = 2; },
    m => { delete m.result.execution.sdkPackagesVerified; }, m => { delete m.result.toolchain.libraryBuildTools; },
    m => { m.result.toolchain.sdkPackages = ['build-tools;37.0.0']; },
    m => { m.result.variant = 'arm64'; }, m => { m.result.profile = 'preview-arm64'; },
    m => { m.result.abis = ['arm64-v8a']; }, m => { m.result.buildConfigurationHash = '0'.repeat(64); },
    m => { delete m.result.cache; }, m => { m.result.cache.commit = 'b'.repeat(40); }]) {
    const changed = message(); change(changed);
    assert.throws(() => validateRemoteResult(changed, context));
  }
});

test('host command failures rebuild only literal families and bounded numeric metadata', () => {
  const secret = 'synthetic-private-command-data';
  const event = { version: 1, family: 'du', kind: 'TIMEOUT', stage: 'WORK', timeoutMs: 5000, elapsedMs: 5012,
    args: [secret], path: secret, input: secret, output: secret, env: { EXPO_TOKEN: secret }, exception: secret };
  assert.deepEqual(safeCommandFailures([event]), [{ version: 1, family: 'du', kind: 'TIMEOUT', stage: 'WORK', timeoutMs: 5000, elapsedMs: 5012 }]);
  const exit = { ...event, family: 'docker', operation: 'rm', kind: 'EXIT', stage: 'CLEANUP', exitCode: -9 };
  assert.equal(safeCommandFailures([exit])[0].exitCode, -9);
  assert.equal(safeCommandFailures([exit])[0].operation, 'rm');
  assert.equal(safeCommandFailures([{ ...exit, operation: secret }])[0].operation, undefined);
  assert.equal(safeCommandFailures([{ ...event, kind: 'OS', errno: 13 }])[0].errno, 13);
  assert.equal(safeCommandFailures([{ ...event, kind: 'OS', errno: 999 }])[0].errno, undefined);
  for (const [key, value] of [['version', true], ['family', secret], ['family', {}], ['kind', secret], ['stage', secret],
    ['timeoutMs', -1], ['timeoutMs', 86400001], ['elapsedMs', NaN], ['elapsedMs', true]]) {
    assert.deepEqual(safeCommandFailures([{ ...event, [key]: value }]), []);
  }
  for (const code of [0, 256, -256, '1', true]) assert.deepEqual(safeCommandFailures([{ ...exit, exitCode: code }]), []);
  assert.deepEqual(safeCommandFailures(secret), []);
  assert.equal(safeCommandFailures(Array(20).fill(event)).length, 8);
  assert.ok(!JSON.stringify(safeCommandFailures([event, exit])).includes(secret));
});

test('remote error propagation keeps primary and cleanup diagnostics without claiming cleanup or exposing exception text', () => {
  const secret = 'synthetic-private-command-data';
  const work = { version: 1, family: 'du', kind: 'TIMEOUT', stage: 'WORK', timeoutMs: 5000, elapsedMs: 5012, args: [secret] };
  const cleanup = { ...work, family: 'docker', operation: 'rm', kind: 'EXIT', stage: 'CLEANUP', exitCode: 1 };
  const error = remoteBuildFailure({ error: secret, rawLog: secret, diagnostics: ['JAVA_HEAP_OOM', secret],
    commandFailures: [work, cleanup], temporaryCredentialsRemoved: true });
  assert.match(error.message, /du TIMEOUT, délai 5000 ms, durée 5012 ms/);
  assert.match(error.message, /JAVA_HEAP_OOM/);
  assert.equal(error.commandFailures.length, 2);
  assert.equal(error.commandFailures[1].stage, 'CLEANUP');
  assert.equal(error.temporaryCredentialsRemoved, undefined);
  assert.ok(!JSON.stringify({ message: error.message, commandFailures: error.commandFailures }).includes(secret));
  assert.match(remoteBuildFailure({ error: 'CONTAINER_FAILED' }).message, /CONTAINER_FAILED/);
  assert.deepEqual(remoteBuildFailure(undefined).commandFailures, []);
});

test('ARM64 is a separate profile and cannot substitute a universal artifact', () => {
  assert.deepEqual(androidVariant({ profile: 'preview-arm64', variant: 'arm64' }).abis, ['arm64-v8a']);
  const variant = message();
  variant.result.profile = variant.result.cache.profile = 'preview-arm64';
  variant.result.variant = variant.result.cache.variant = 'arm64';
  variant.result.abis = ['arm64-v8a'];
  const context = { commit, attemptId, mode: 'build', profile: 'preview-arm64', variant: 'arm64', buildConfigurationHash: buildHash };
  assert.equal(validateRemoteResult(variant, context).variant, 'arm64');
  assert.throws(() => validateRemoteResult(variant, { ...context, profile: 'preview', variant: 'universal' }));
  for (const selection of [{ variant: 'arm64' }, { profile: 'preview-arm64' }, { profile: 'production', variant: 'universal' }]) {
    assert.throws(() => androidVariant(selection));
  }
});

test('build configuration includes runner bytes, toolchain, profile and variant without changing the reusable toolchain key', () => {
  const options = { configurationHash: 'a'.repeat(64), runnerHash: 'b'.repeat(64), profile: 'preview', variant: 'universal' };
  const original = buildConfigurationHash(options);
  assert.equal(original, 'faf9ef8c1951aa611182e49207af2ea5a276ff0aec534400ca26eac889a37946');
  assert.notEqual(buildConfigurationHash({ ...options, runnerHash: 'c'.repeat(64) }), original);
  assert.notEqual(buildConfigurationHash({ ...options, configurationHash: 'c'.repeat(64) }), original);
  assert.notEqual(buildConfigurationHash({ ...options, profile: 'preview-arm64', variant: 'arm64' }), original);
  assert.throws(() => buildConfigurationHash({ ...options, runnerHash: '../private' }));
});

test('persistent cache receipts contain only scoped bounded bucket counts', () => {
  const context = { commit, profile: 'preview', variant: 'universal', configurationHash: 'c'.repeat(64), buildConfigurationHash: buildHash };
  const extra = cache(); extra.rawSecret = 'synthetic-only';
  assert.equal(validateCacheMetadata(extra, context).rawSecret, undefined);
  for (const change of [value => { value.key = 'd'.repeat(64); }, value => { value.profile = 'preview-arm64'; },
    value => { value.beforeBytes['gradle-build'] = -1; }, value => { value.afterBytes['gradle-build'] = 8 * 1024 ** 3; },
    value => { value.afterBytes.credentials = 1; }, value => { delete value.beforeBytes['pnpm-store']; },
    value => { value.afterBytes['gradle-modules'] = '4096'; }]) {
    const changed = cache(); change(changed);
    assert.throws(() => validateCacheMetadata(changed, context));
  }
});
test('toolchain identity covers all installer and entrypoint bytes', () => {
  const root = mkdtempSync(join(tmpdir(), 'unsaid-toolchain-test-'));
  try {
    const directory = join(root, 'infrastructure/android-build'); mkdirSync(directory, { recursive: true });
    for (const file of ['Dockerfile', 'provision.sh', 'entrypoint.mjs', 'diagnostics.mjs', 'build-settings.mjs', 'java-preflight.mjs', 'sdk-preflight.mjs', 'gradle-failure.mjs', 'ninja-single.sh']) writeFileSync(join(directory, file), file);
    const before = toolchainFiles(root);
    writeFileSync(join(directory, 'ninja-single.sh'), 'changed');
    assert.notEqual(toolchainFiles(root).configurationHash, before.configurationHash);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Gradle failure classification emits only fixed categories across split chunks, including JVM OOM without Docker OOM', () => {
  const cases = [
    ['Failed to find Platform SDK with path: platforms;android-37', 'SDK_MISSING'],
    ['Failed to find Build Tools revision 37.0.0', 'BUILD_TOOLS_MISSING'],
    ['NDK at /private/location does not have a source.properties file', 'NDK_MISSING'],
    ["CMake '3.22.1' was not found in SDK, PATH, or by cmake.dir property.", 'CMAKE_MISSING'],
    ['Failed to install the following SDK components:\n  cmake;3.22.1 CMake 3.22.1\nThe SDK directory is not writable', 'CMAKE_MISSING'],
    ['java.io.IOException: Permission denied: /private/path', 'FILESYSTEM_PERMISSION'],
    ['java.nio.file.FileSystemException: /opt/android: Read-only file system', 'READ_ONLY_FILESYSTEM'],
    ['java.net.UnknownHostException: private-host.example', 'NETWORK_DNS'],
    ["Could not GET 'https://example.invalid/file?secret=synthetic-test-only'", 'NETWORK_DOWNLOAD'],
    ['java.lang.OutOfMemoryError: Java heap space', 'JAVA_HEAP_OOM'],
    ['java.lang.OutOfMemoryError: Metaspace', 'JAVA_METASPACE_OOM'],
    ['Gradle build daemon disappeared unexpectedly', 'GRADLE_DAEMON_DISAPPEARED'],
    ['ninja: build stopped: subcommand failed.', 'COMPILATION_FAILED'],
  ];
  for (const [input, expected] of cases) {
    const parser = failureClassifier();
    const text = 'sensitive-test-only-before ' + input + ' sensitive-test-only-after';
    for (let offset = 0; offset < text.length; offset += 7) parser.consume(text.slice(offset, offset + 7));
    assert.ok(parser.finish().includes(expected), expected);
  }
});

test('failure parsing discards raw secrets, long unrecognized output, and previous command tails', () => {
  const parser = failureClassifier();
  parser.consume('synthetic-secret='.repeat(10000));
  assert.deepEqual(parser.finish(), ['UNKNOWN_COMMAND_FAILURE']);
  parser.consume('java.lang.OutOfMemoryError:'); parser.finish();
  parser.consume(' Metaspace');
  assert.deepEqual(parser.finish(), ['UNKNOWN_COMMAND_FAILURE']);
  assert.deepEqual(safeFailureDiagnostics(['JAVA_HEAP_OOM', 'secret=do-not-print', { text: 'private' }, 'JAVA_HEAP_OOM']), ['JAVA_HEAP_OOM']);
  assert.deepEqual(safeFailureDiagnostics('secret=do-not-print'), []);
});

test('the actual Gradle user properties select installed CMake for all Expo modules without increasing resource limits', () => {
  const properties = Object.fromEntries(gradleProperties().trim().split('\n').map(line => {
    const split = line.indexOf('='); return [line.slice(0, split), line.slice(split + 1)];
  }));
  assert.equal(properties['android.cmakeVersion'], '3.30.5');
  assert.equal(properties['org.gradle.workers.max'], '1');
  assert.equal(properties['org.gradle.parallel'], 'false');
  assert.equal(properties['kotlin.compiler.execution.strategy'], 'in-process');
  assert.equal(properties['org.gradle.jvmargs'], '-Xmx2048m -XX:MaxMetaspaceSize=512m -XX:+ExitOnOutOfMemoryError -Djava.io.tmpdir=/work/tmp');
  assert.equal(properties.reactNativeArchitectures, 'armeabi-v7a,arm64-v8a,x86,x86_64');
  assert.equal(properties['org.gradle.caching'], 'true');
  assert.equal(properties['org.gradle.configuration-cache'], 'false');
  assert.match(gradleProperties({ profile: 'preview-arm64', variant: 'arm64' }), /^reactNativeArchitectures=arm64-v8a\n/);
  const policy = gradleCacheInit();
  assert.match(policy, /org\.gradle\.api\.tasks\.compile\.JavaCompile/);
  assert.match(policy, /org\.jetbrains\.kotlin\.gradle\.tasks\.KotlinCompile/);
  assert.match(policy, /if \(!compilerTask\)/);
  assert.match(policy, /doNotCacheIf/);
  assert.match(policy, /settings\.buildCache\.remote\.enabled = false/);
});


test('Java preflight uses a fixed secret-free environment, a deadline and removes its source after either outcome', async () => {
  for (const fail of [false, true]) {
    const calls = [];
    const env = { TMPDIR: '/work/tmp', JAVA_TOOL_OPTIONS };
    const operation = verifyJavaTemporaryExecution({ env,
      write: (...args) => calls.push(['write', ...args]), remove: (...args) => calls.push(['remove', ...args]),
      run: async (command, args, options) => {
        calls.push(['run', command, args, options]);
        if (fail) throw Error('SYNTHETIC_PREFLIGHT_FAILED');
      },
    });
    if (fail) await assert.rejects(operation, /SYNTHETIC_PREFLIGHT_FAILED/); else await operation;
    assert.equal(calls[0][0], 'write');
    assert.equal(calls[1][1], 'java');
    assert.equal(calls[1][3].timeoutMs, 30000);
    assert.equal(calls[1][3].env.EXPO_TOKEN, undefined);
    assert.equal(calls[2][0], 'remove');
    assert.equal(calls[2][1], calls[0][1]);
  }
  for (const env of [{ TMPDIR: '/work/tmp' }, { TMPDIR: '/work/tmp', JAVA_TOOL_OPTIONS, EXPO_TOKEN: 'synthetic-only' }]) {
    await assert.rejects(verifyJavaTemporaryExecution({ env, run: () => assert.fail('must not run'),
      write: () => assert.fail('must not write') }), /JAVA_PREFLIGHT_ENV_INVALID/);
  }
});

test('permission diagnostics use fixed operations and paths and distinguish final Gradle failures from earlier warnings', () => {
  const cases = [
    ['Cannot run program "/tmp/private-file": error=13, Permission denied', 'TMP_EXEC_PERMISSION'],
    ['Cannot run program "/work/private-file": error=13, Permission denied', 'WORK_EXEC_PERMISSION'],
    ['Failed to write /opt/android/private-file: Permission denied', 'SDK_WRITE_PERMISSION'],
    ['/tmp/private-library.so: failed to map segment from shared object', 'TMP_NATIVE_LOAD_PERMISSION'],
    ['/work/private-library.so: failed to map segment from shared object', 'WORK_NATIVE_LOAD_PERMISSION'],
  ];
  for (const [line, expected] of cases) {
    const parser = failureClassifier();
    for (const part of ['warning: Permission denied in unrelated place\nFAILURE: Build failed with an exception.\n* What went wrong:\n', line, '\n* Try:\nBUILD FAILED\n']) parser.consume(part);
    const result = parser.finish();
    assert.ok(result.includes(expected));
    assert.ok(!result.includes('FINAL_CAUSE_UNKNOWN'));
    assert.ok(!JSON.stringify(result).includes('private-'));
  }
  const parser = failureClassifier();
  parser.consume('warning: Permission denied in unrelated place\n');
  parser.consume('FAILURE: Build failed with an exception.\n* What went wrong:\nUnrecognized fatal error\n* Try:\n');
  assert.deepEqual(parser.finish(), ['FILESYSTEM_PERMISSION', 'FINAL_CAUSE_UNKNOWN']);
  parser.consume('FAILURE: Build failed with an exception.\n* What went wrong:\njava.lang.OutOfMemoryError: Java heap space\n* Try:\n');
  assert.deepEqual(parser.finish(), ['JAVA_HEAP_OOM']);
});

test('known Gradle tasks and executables are emitted only inside the failure section and never treated as the cause alone', () => {
  const parser = failureClassifier();
  parser.consume('An earlier warning: Cannot run program "/work/private/cmake"\n');
  assert.ok(!parser.finish().includes('GRADLE_EXEC_CMAKE'));
  const failure = 'FAILURE: Build failed with an exception.\n* What went wrong:\n' +
    'Execution failed for task ":private:configureCMakeDebug[arm64-v8a]".\n' +
    'A problem occurred starting process command "/work/private/cmake".\n* Try:\n';
  for (let offset = 0; offset < failure.length; offset += 11) parser.consume(failure.slice(offset, offset + 11));
  assert.deepEqual(parser.finish(), ['FINAL_CAUSE_UNKNOWN', 'GRADLE_EXEC_CMAKE', 'GRADLE_TASK_CONFIGURE_CMAKE']);
});


test('a generic permission in the final Gradle section is still not a located root cause', () => {
  const parser = failureClassifier();
  parser.consume('FAILURE: Build failed with an exception.\n* What went wrong:\nPermission denied\n* Try:\n');
  assert.deepEqual(parser.finish(), ['FILESYSTEM_PERMISSION', 'FINAL_CAUSE_UNKNOWN']);
});
