import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { gradleFailureCollector, inspectFailurePath, safeGradleFailure } from '../infrastructure/android-build/gradle-failure.mjs';
import { safeGradleFailures } from './build-android-ec2.mjs';

const describe = path => ({ root: '/work', pathHash: createHash('sha256').update(path).digest('hex'),
  basename: 'gradlew', stat: { uid: 1000, gid: 1000, mode: '0644', type: 'file', read: true, write: true, execute: false } });

test('the final Gradle section yields actionable structured metadata but no arbitrary path, text, secret or URL', () => {
  const collector = gradleFailureCollector(), inspected = [];
  const log = '[RUN_GRADLEW] UNSAID_GRADLE_ENV:true,true,true\n' +
    '[RUN_GRADLEW] warning Permission denied /work/earlier-warning\n' +
    '[RUN_GRADLEW] FAILURE: Build failed with an exception.\n' +
    '[RUN_GRADLEW] * What went wrong:\n' +
    '[RUN_GRADLEW] Execution failed for task ":private-module:configureCMakeDebug[arm64-v8a]".\n' +
    '[RUN_GRADLEW] java.io.IOException: Cannot run program "/work/private-name/gradlew": error=13, Permission denied\n' +
    '[RUN_GRADLEW] token=synthetic-secret signingPassword=synthetic-secret https://host.invalid/work/url-secret\n' +
    '[RUN_GRADLEW] * Try:\nUse --stacktrace\n' +
    '[RUN_GRADLEW] * Exception is:\norg.gradle.process.internal.ExecException: private-message\n' +
    '[RUN_GRADLEW] BUILD FAILED\n';
  for (let i = 0; i < log.length; i += 7) collector.consume(log.slice(i, i + 7));
  const result = collector.finish({ inspect: path => { inspected.push(path); return describe(path); } });
  assert.deepEqual(result.tasks, ['configureCMake']);
  assert.deepEqual(result.exceptions, ['java.io.IOException', 'org.gradle.process.internal.ExecException']);
  assert.deepEqual(result.operations, ['process_start']);
  assert.deepEqual(result.errno, [13]);
  assert.deepEqual(result.gradleEnvironment, { javaTmp: true, gradleHome: true, javaOptions: true });
  assert.deepEqual(inspected, ['/work/private-name/gradlew']);
  assert.equal(result.paths[0].stat.execute, false);
  for (const secret of ['private-name', 'private-module', 'private-message', 'synthetic-secret', 'url-secret', 'signingPassword', 'https://']) {
    assert.ok(!JSON.stringify(result).includes(secret), secret);
  }
  assert.equal(collector.finish().sectionSeen, false);
});

test('unknown basenames become path hashes, no file contents are read, and links outside the allowed roots are refused', () => {
  const calls = [];
  const stat = { uid: 1000, gid: 1000, mode: 0o100600, isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false };
  const io = { realpathSync: path => path, lstatSync: path => { calls.push(['stat', path]); return stat; },
    accessSync: (_path, mode) => { if (mode === constants.X_OK) throw Error(); } };
  const result = inspectFailurePath('/work/private-signing-file', io);
  assert.equal(result.basename, undefined);
  assert.equal(result.stat.mode, '0600');
  assert.equal(result.stat.execute, false);
  assert.ok(!JSON.stringify(result).includes('private-signing-file'));
  const outside = inspectFailurePath('/work/link', { ...io, realpathSync: () => '/etc/shadow', lstatSync: () => assert.fail('outside target must not be inspected') });
  assert.equal(outside.stat, undefined);
  assert.equal(inspectFailurePath('/work/../../etc/shadow', io), null);
  assert.equal(inspectFailurePath('/proc/self/environ', io), null);
  assert.equal(inspectFailurePath('/work/a\0b', io), null);
  assert.deepEqual(calls, [['stat', '/work/private-signing-file']]);
});

test('section collection is bounded, excludes prior warnings and resets for the last failure', () => {
  const collector = gradleFailureCollector();
  collector.consume('FAILURE: Build failed with an exception.\n* What went wrong:\njava.lang.SecurityException: first\n* Try:\n');
  collector.consume('FAILURE: Build failed with an exception.\n* What went wrong:\njava.nio.file.AccessDeniedException: /opt/android/private\n');
  collector.consume(('ignored-sensitive-test-only '.repeat(400) + '\n').repeat(100));
  collector.consume('BUILD FAILED\n');
  const result = collector.finish({ inspect: () => null });
  assert.equal(result.truncated, true);
  assert.deepEqual(result.exceptions, ['java.nio.file.AccessDeniedException']);
  assert.ok(JSON.stringify(result).length < 1000);
  assert.ok(!JSON.stringify(result).includes('ignored-sensitive'));
});

test('each protocol boundary reconstructs the schema instead of forwarding untrusted fields', () => {
  const value = { version: 1, sectionSeen: true, tasks: ['compileKotlin', 'secret-task'],
    exceptions: ['java.io.IOException', 'private.SecretException', 'java.io.secret?token=oopsException'],
    operations: ['write', 'secret-command'], errno: [13, 999],
    sdkPackages: ['build-tools;36.0.0', 'build-tools;36.0.0/private', 'cmake;secret', 'https://private.invalid/sdk', 'platforms;android-37.0'], paths: [
      { ...describe('/work/secret'), rawPath: '/work/secret', content: 'private', basename: 'private-keystore',
        stat: { ...describe('/work/secret').stat, extra: 'secret' } },
      { root: '/etc', pathHash: 'a'.repeat(64) },
    ], gradleEnvironment: { javaTmp: true, gradleHome: false, javaOptions: true, raw: 'secret' }, job: 'secret' };
  const result = safeGradleFailure(value);
  assert.deepEqual(result.tasks, ['compileKotlin']);
  assert.deepEqual(result.exceptions, ['java.io.IOException']);
  assert.deepEqual(result.sdkPackages, ['build-tools;36.0.0', 'platforms;android-37.0']);
  assert.equal(result.paths.length, 1);
  assert.equal(result.paths[0].basename, undefined);
  assert.ok(!JSON.stringify(result).includes('secret'));
  assert.deepEqual(safeGradleFailures([value, { version: 99 }, value]), [result]);
});

test('failed SDK installation preserves only numeric known package IDs from the final explanation', () => {
  const collector = gradleFailureCollector();
  collector.consume('warning build-tools;35.0.0\nFAILURE: Build failed with an exception.\n* What went wrong:\n' +
    'Failed to install the following SDK components:\n    build-tools;36.0.0 Android SDK Build-Tools 36\n' +
    '    platforms;android-37.0 Android SDK Platform 37\n    ndk;27.1.12297006 NDK\n    cmake;3.30.5 CMake\n' +
    'The SDK directory is not writable (/opt/android)\n    build-tools;36.0.0/private-secret\n' +
    '    https://private.invalid/build-tools;35.0.0\n    token=build-tools;35.0.0\n* Try:\n');
  const result = collector.finish({ inspect: () => null });
  assert.deepEqual(result.sdkPackages, ['build-tools;36.0.0', 'platforms;android-37.0', 'ndk;27.1.12297006', 'cmake;3.30.5']);
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.ok(!JSON.stringify(result).includes('35.0.0'));
});


test('public executable roots retain tool identity without metadata access; unknown absolute paths are counted', () => {
  const collector = gradleFailureCollector();
  const noIo = { realpathSync: () => assert.fail('outside inspection roots'), lstatSync: () => assert.fail(), accessSync: () => assert.fail() };
  collector.consume('FAILURE: Build failed with an exception.\n* What went wrong:\n' +
    'Execution failed for task ":react-native-screens:unrecognizedTask".\n' +
    'java.io.IOException: Cannot run program "/usr/local/bin/node": error=13, Permission denied\n' +
    'Other file /var/private-name is unavailable. https://host.invalid/work/token\n' +
    'token=java.lang.SecretTokenException\n* Try:\n');
  const result = collector.finish({ inspect: path => inspectFailurePath(path, noIo) });
  assert.deepEqual(result.projects, ['react-native-screens']);
  assert.deepEqual(result.tasks, ['other']);
  assert.deepEqual(result.exceptions, ['java.io.IOException']);
  assert.equal(result.paths[0].root, '/usr/local/bin');
  assert.equal(result.paths[0].basename, 'node');
  assert.equal(result.paths[0].stat, undefined);
  assert.equal(result.unknownAbsolutePaths, 1);
  assert.ok(!JSON.stringify(result).includes('private-name'));
});


test('a long stacktrace retains both the first task and deepest Caused-by metadata within the memory bound', () => {
  const collector = gradleFailureCollector();
  collector.consume('FAILURE: Build failed with an exception.\n* What went wrong:\nExecution failed for task ":app:packageRelease".\n* Try:\n* Exception is:\n');
  collector.consume(' at org.gradle.internal.synthetic.Trace.method(Trace.java:123)\n'.repeat(1400));
  collector.consume('Caused by: java.nio.file.AccessDeniedException: /work/private-late-path\nBUILD FAILED\n');
  const inspected = [];
  const result = collector.finish({ inspect: path => { inspected.push(path); return describe(path); } });
  assert.equal(result.truncated, true);
  assert.deepEqual(result.tasks, ['package']);
  assert.deepEqual(result.projects, ['app']);
  assert.deepEqual(result.exceptions, ['java.nio.file.AccessDeniedException']);
  assert.deepEqual(inspected, ['/work/private-late-path']);
  assert.ok(!JSON.stringify(result).includes('private-late-path'));
});
