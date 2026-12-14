import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { options, checkConfiguration, selectBuild, pipeline, artifactHash, inspectArtifact, androidAbiVerification, buildEnvironment, safeBuildPhases, androidMetadata, androidSigningCertificates, androidNetworkPolicy, iosToolchainVersions, checkPnpm, checkFreeSpace, createBuildAdmission, createRunner } from './build-integration.mjs';

const commit = 'a'.repeat(40);
const project = { id: 'd4d529a7-d98a-4ddd-ab02-ea3a6ce43310', slug: 'unsaid', ownerAccount: { name: 'edmr' } };
const build = (platform, status = 'FINISHED', extra = {}) => ({
  id: `${platform}-build`, platform: platform.toUpperCase(), status,
  app: structuredClone(project),
  buildProfile: 'preview', gitCommitHash: commit,
  isForIosSimulator: platform === 'ios',
  artifacts: status === 'FINISHED' ? { buildUrl: `https://expo.dev/artifacts/eas/${platform}` } : {},
  ...extra,
});

function harness({ existing = [], failCommand, submissionError, terminal = 'FINISHED', dirty = false, viewedBuild = {} } = {}) {
  const calls = []; const reports = [];
  const locations = [];
  const run = async (command, args, options) => {
    calls.push([command, ...args]);
    locations.push({ command, cwd: options.cwd });
    if (command === 'corepack' && args.includes(failCommand)) throw Error('validation failed');
    if (command === 'git') return args[0] === 'rev-parse' ? commit : dirty ? ' M app.json' : '';
    if (command !== 'npx') return '';
    const action = args[2];
    const platform = args[args.indexOf('--platform') + 1];
    if (action === 'build:list') return JSON.stringify(existing.filter(b => b.platform.toLowerCase() === platform));
    if (action === 'build') {
      if (platform === submissionError) throw Error('submission failed');
      return JSON.stringify([build(platform, 'IN_QUEUE')]);
    }
    if (action === 'build:view') return JSON.stringify(build(args[3].split('-')[0], terminal, viewedBuild));
    throw Error(`Unexpected ${args}`);
  };
  return { calls, reports, locations, run: extra => pipeline({ run, cwd: '/unused-test-checkout', commit, mode: 'cloud',
    save: value => reports.push(structuredClone(value)), pause: async () => {}, ...extra }) };
}

test('local is default; a candidate requires an explicit published V3 branch and full SHA', () => {
  assert.equal(options([]).mode, 'local');
  assert.throws(() => options(['--ref', 'feat/messages']), /candidate/);
  assert.throws(() => options(['--candidate', '--ref', 'codex/v3-02-notes']), /commit/);
  assert.equal(options(['--candidate', '--ref', 'codex/v3-02-notes', '--commit', commit]).candidate, true);
  assert.equal(options(['--mode', 'cloud', '--platform', 'ios']).mode, 'cloud');
  assert.throws(() => options(['--platform', 'device']), /platform/);
  assert.equal(options(['--check-only', '--ref', 'feat/messages']).ref, 'feat/messages');
  assert.throws(() => options(['--commit', 'HEAD']), /SHA complet/);
  assert.throws(() => options(['--skip-tests']), /Unknown option/);
});

test('constrained iOS also supports parallel AWS Android, but never skips the local disk floor or checks', () => {
  assert.equal(options(['--platform', 'ios', '--constrained-ios'])['constrained-ios'], true);
  assert.equal(options(['--platform', 'ios'])['constrained-ios'], false);
  assert.equal(options(['--android-executor', 'aws', '--constrained-ios'])['constrained-ios'], true);
  for (const args of [['--platform', 'android'],
    ['--mode', 'cloud', '--platform', 'ios'], ['--check-only', '--platform', 'ios']]) {
    assert.throws(() => options([...args, '--constrained-ios']), /constrained-ios exige/);
  }
  const disk = () => ({ bavail: 13, bsize: 1024 ** 3 });
  assert.throws(() => checkFreeSpace('/unused', 'ios', disk), /minimum 15 Gio/);
  assert.equal(checkFreeSpace('/unused', 'ios', disk, true).requiredBytes, 12 * 1024 ** 3);
  assert.throws(() => checkFreeSpace('/unused', 'android', disk, true), /minimum 20 Gio/);
});

test('the ARM64 test build is explicit and requires the local AWS Android executor', () => {
  assert.equal(options(['--android-executor', 'aws', '--include-android-test'])['include-android-test'], true);
  for (const args of [[], ['--platform', 'ios'], ['--mode', 'cloud'], ['--check-only']]) {
    assert.throws(() => options([...args, '--include-android-test']), /include-android-test exige/);
  }
});

test('AWS is an explicit Android local executor with a smaller Mac budget, never an iOS or cloud fallback', () => {
  assert.equal(options(['--platform', 'android', '--android-executor', 'aws'])['android-executor'], 'aws');
  for (const args of [['--platform', 'ios'], ['--mode', 'cloud'], ['--check-only']]) {
    assert.throws(() => options([...args, '--android-executor', 'aws']), /exige un build Android/);
  }
  assert.throws(() => options(['--android-executor', 'unknown']), /local ou aws/);
  const disk = () => ({ bavail: 5, bsize: 1024 ** 3 });
  assert.equal(checkFreeSpace('/unused', 'android', disk, false, 'aws').requiredBytes, 3 * 1024 ** 3);
  assert.throws(() => checkFreeSpace('/unused', 'android', disk), /minimum 20 Gio/);
  assert.throws(() => checkFreeSpace('/unused', 'ios', disk, true, 'aws'), /minimum 12 Gio/);
});

test('the target is the owner-created edmr project while native application identifiers stay unchanged', () => {
  const app = { expo: { owner: 'edmr', slug: 'unsaid', android: { package: 'com.merh.unsaid' }, ios: { bundleIdentifier: 'com.merh.unsaid' }, extra: { eas: { projectId: project.id } } } };
  const eas = { build: { preview: { android: { buildType: 'apk' }, ios: { simulator: true }, distribution: 'internal', credentialsSource: 'remote', env: { EXPO_PUBLIC_API_URL: 'https://13.62.247.76' } } } };
  checkConfiguration(app, eas);
  assert.throws(() => checkConfiguration(app, { build: { preview: { ...eas.build.preview, ios: { simulator: false } } } }));
  assert.throws(() => checkConfiguration({ expo: { owner: 'someone-else' } }, eas));
  for (const expo of [
    { ...app.expo, owner: 'merh', slug: 'Unsaid', extra: { eas: { projectId: '7fcb10f9-54c9-4551-9f77-5f3d1f7d3d2b' } } },
    { ...app.expo, owner: 'merh' },
    { ...app.expo, slug: 'Unsaid' },
    { ...app.expo, extra: { eas: { projectId: '7fcb10f9-54c9-4551-9f77-5f3d1f7d3d2b' } } },
  ]) assert.throws(() => checkConfiguration({ expo }, eas), /@edmr\/unsaid/);
});

test('the ARM64 profile preserves preview signing, identity and monotonic remote versions', () => {
  const app = JSON.parse(readFileSync(new URL('../apps/mobile/app.json', import.meta.url)));
  const eas = JSON.parse(readFileSync(new URL('../apps/mobile/eas.json', import.meta.url)));
  checkConfiguration(app, eas, { includeAndroidTest: true });
  for (const change of [
    config => { config.build['preview-arm64'].credentialsSource = 'local'; },
    config => { config.build['preview-arm64'].android.gradleCommand = ':app:assembleRelease'; },
    config => { config.build['preview-arm64'].extends = 'preview-device'; },
    config => { config.cli.appVersionSource = 'local'; },
    config => { config.build.preview.autoIncrement = false; },
  ]) {
    const invalid = structuredClone(eas); change(invalid);
    assert.throws(() => checkConfiguration(app, invalid, { includeAndroidTest: true }), /preview-arm64/);
  }
});

test('reuses only the same platform, profile and exact commit; never a device IPA', () => {
  const right = build('android');
  assert.equal(selectBuild([build('ios'), build('android', 'FINISHED', { gitCommitHash: 'b'.repeat(40) }), right], 'android', commit), right);
  assert.equal(selectBuild([build('android', 'FINISHED', { buildProfile: 'e2e' })], 'android', commit), null);
  assert.throws(() => selectBuild([build('ios', 'FINISHED', { isForIosSimulator: false })], 'ios', commit), /simulateur/);
});

test('cloud discovery rejects a different or missing project identity before reuse or submission', async () => {
  for (const app of [undefined, { ...project, id: '7fcb10f9-54c9-4551-9f77-5f3d1f7d3d2b' },
    { ...project, ownerAccount: { name: 'merh' } }, { ...project, slug: 'Unsaid' }]) {
    const h = harness({ existing: [build('android', 'FINISHED', { app }), build('ios')] });
    await assert.rejects(h.run(), /@edmr\/unsaid/);
    assert.equal(h.calls.filter(c => c[3] === 'build').length, 0);
    assert.equal(h.reports.at(-1).status, 'failed');
    assert.equal(h.reports.at(-1).builds.android, undefined);
  }
});

test('cloud polling rejects a project change before recording a finished artifact', async () => {
  const h = harness({ existing: [build('android'), build('ios', 'IN_QUEUE')],
    viewedBuild: { app: { ...project, id: '7fcb10f9-54c9-4551-9f77-5f3d1f7d3d2b' } } });
  await assert.rejects(h.run(), /@edmr\/unsaid/);
  assert.equal(h.reports.at(-1).status, 'failed');
  assert.equal(h.reports.at(-1).builds.ios.status, 'IN_QUEUE');
  assert.equal(h.reports.at(-1).builds.ios.download, null);
});

test('a failed validation never submits remote builds and writes a failure report', async () => {
  const h = harness({ failCommand: 'typecheck' });
  await assert.rejects(h.run(), /validation failed/);
  assert.equal(h.calls.some(c => c[0] === 'npx'), false);
  assert.equal(h.reports.at(-1).status, 'failed');
});

test('check-only runs all workspace checks without contacting EAS', async () => {
  const h = harness(); const r = await h.run({ checkOnly: true });
  assert.deepEqual(r.validation, ['lint', 'typecheck', 'test']);
  assert.equal(h.calls.some(c => c[0] === 'npx'), false);
  assert.equal(r.status, 'validated');
});

test('validation cannot change the checkout sent to Expo', async () => {
  const h = harness({ dirty: true });
  await assert.rejects(h.run(), /modifié le checkout/);
  assert.equal(h.calls.some(c => c[0] === 'npx'), false);
});

test('submits both platforms and waits until both artifacts are finished', async () => {
  const h = harness(); const r = await h.run();
  assert.equal(h.calls.filter(c => c[3] === 'build').length, 2);
  assert.equal(r.status, 'finished');
  assert.equal(r.builds.android.status, 'FINISHED');
  assert.equal(r.builds.android.projectId, project.id);
  assert.equal(r.builds.android.owner, 'edmr');
  assert.equal(r.builds.android.slug, 'unsaid');
  assert.equal(r.builds.android.page, 'https://expo.dev/accounts/edmr/projects/unsaid/builds/android-build');
  assert.ok(r.builds.ios.download);
});

test('restart resumes a queued build and reuses a finished build without submitting again', async () => {
  const h = harness({ existing: [build('android'), build('ios', 'IN_QUEUE')] });
  await h.run();
  assert.equal(h.calls.filter(c => c[3] === 'build').length, 0);
  assert.equal(h.calls.filter(c => c[3] === 'build:view').length, 1);
});

test('one platform submission failure does not cancel the other platform', async () => {
  const h = harness({ submissionError: 'android' });
  await assert.rejects(h.run(), /Build incomplet/);
  assert.equal(h.reports.at(-1).builds.ios.status, 'FINISHED');
});

test('EAS failure cannot produce a successful report', async () => {
  const h = harness({ terminal: 'ERRORED' });
  await assert.rejects(h.run(), /Build incomplet/);
  assert.equal(h.reports.at(-1).status, 'failed');
});

test('failed builds require an explicit retry; the successful platform is reused', async () => {
  const existing = [build('android', 'ERRORED'), build('ios')];
  const first = harness({ existing });
  await assert.rejects(first.run(), /retry-failed/);
  assert.equal(first.calls.filter(c => c[3] === 'build').length, 0);
  const retry = harness({ existing }); await retry.run({ retryFailed: true });
  const submitted = retry.calls.filter(c => c[3] === 'build');
  assert.equal(submitted.length, 1);
  assert.ok(submitted[0].includes('android'));
});


test('EAS commands run in apps/mobile while validation runs at the workspace root', async () => {
  const h = harness(); await h.run();
  assert.ok(h.locations.filter(c => c.command === 'npx').every(c => c.cwd === '/unused-test-checkout/apps/mobile'));
  assert.ok(h.locations.filter(c => c.command === 'corepack').every(c => c.cwd === '/unused-test-checkout'));
  assert.ok(h.calls.some(c => c.join(' ') === 'corepack pnpm install --frozen-lockfile'));
});

test('polling never accepts a changed commit, profile or an iPhone IPA', async () => {
  for (const viewedBuild of [{ gitCommitHash: 'b'.repeat(40) }, { buildProfile: 'production' }, { isForIosSimulator: false }]) {
    const h = harness({ existing: [build('android'), build('ios', 'IN_QUEUE')], viewedBuild });
    await assert.rejects(h.run(), /commit, profil ou simulateur/);
    assert.equal(h.reports.at(-1).status, 'failed');
  }
});

const abis = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];
const fixtureAbiProof = variant => androidAbiVerification((variant === 'arm64' ? ['arm64-v8a'] : abis)
  .map(abi => ({ name: `lib/${abi}/libreactnative.so`, bytes: 1 })), variant);
const remoteResult = ({ profile = 'preview', variant = 'universal' } = {}) => ({
  executorHost: 'ec2', temporaryCredentialsRemoved: true, imageId: 'sha256:' + 'a'.repeat(64),
  profile, variant, abis: variant === 'arm64' ? ['arm64-v8a'] : abis, buildConfigurationHash: 'e'.repeat(64),
});

function localHarness(t, { previous, failPlatform, missingPlatform, wrongHead = false, failCheck, onBuild, onReport } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'unsaid-local-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = [], reports = [];
  let inProgress = 0, maximum = 0;
  const inspect = async (artifact, platform, task) => ({ ...await artifactHash(artifact),
    metadata: { platform, signatureVerified: true, ...(platform === 'android' ? { versionCode: /versionCode:(\d+)/.exec(readFileSync(artifact, 'utf8'))?.[1] ?? '47' } : {}) },
    ...(platform === 'android' ? { abiVerification: fixtureAbiProof(task?.variant ?? 'universal') } : {}) });
  const run = async (command, args, settings) => {
    calls.push({ command, args, settings });
    if (command === 'git') return args[0] === 'rev-parse' ? (wrongHead ? 'b'.repeat(40) : commit) : '';
    if (command === 'corepack') { if (args.includes(failCheck)) throw Error('check failed'); return ''; }
    assert.equal(command, 'npx');
    assert.ok(args.includes('--local'));
    assert.equal(args.includes('--json'), false);
    assert.ok(args.includes('--freeze-credentials'));
    assert.equal(settings.cwd, '/test-checkout/apps/mobile');
    assert.equal(settings.quiet, true);
    const platform = args[args.indexOf('--platform') + 1];
    assert.notEqual(platform, 'all');
    inProgress++; maximum = Math.max(maximum, inProgress);
    await onBuild?.(platform);
    await new Promise(resolve => setImmediate(resolve));
    inProgress--;
    if (failPlatform === platform) throw Error('build exited nonzero');
    if (missingPlatform !== platform) writeFileSync(args[args.indexOf('--output') + 1], `${platform} build fixture`);
    return '';
  };
  const local = { directory, configurationHash: 'c'.repeat(64), version: '3.0.0', previous, inspect };
  return { directory, calls, reports, local, maximum: () => maximum,
    run: extra => pipeline({ run, cwd: '/test-checkout', commit, mode: 'local', local,
      save: value => { reports.push(structuredClone(value)); onReport?.(value); }, now: Date.now, ...extra }) };
}

test('two builds sharing the Mac retain the measured sequential disk budget and both verified artifacts are required', async t => {
  const h = localHarness(t); const report = await h.run();
  assert.equal(h.maximum(), 1);
  assert.equal(report.executor, 'eas-local');
  assert.equal(report.status, 'finished');
  assert.deepEqual(report.validation, ['lint', 'typecheck', 'test']);
  for (const platform of ['android', 'ios']) {
    assert.equal(report.builds[platform].exitCode, 0);
    assert.match(report.builds[platform].sha256, /^[a-f0-9]{64}$/);
    assert.ok(report.builds[platform].artifact.startsWith(h.directory));
  }
});

test('local exit failure and zero exit without artifact never become success', async t => {
  for (const failure of [{ failPlatform: 'android' }, { missingPlatform: 'android' }]) {
    const h = localHarness(t, failure);
    await assert.rejects(h.run(), /Build local incomplet/);
    const report = h.reports.at(-1);
    assert.equal(report.status, 'failed');
    assert.equal(report.builds.android.status, 'ERRORED');
    assert.equal(report.builds.ios.status, 'FINISHED');
  }
});

test('wrong checkout or failed checks never start a local compilation', async t => {
  for (const problem of [{ wrongHead: true }, { failCheck: 'test' }]) {
    const h = localHarness(t, problem);
    await assert.rejects(h.run());
    assert.equal(h.calls.some(c => c.command === 'npx'), false);
  }
});

test('a failed local preflight records failure without installing dependencies or starting EAS', async t => {
  const h = localHarness(t);
  h.local.preflight = async () => { throw Error('espace libre insuffisant'); };
  await assert.rejects(h.run(), /espace libre/);
  assert.equal(h.calls.length, 0);
  assert.equal(h.reports.at(-1).status, 'failed');
});

test('finished artifacts are reused only after rechecking file hashes and native metadata', async t => {
  const h = localHarness(t); const previous = await h.run();
  h.local.previous = previous; h.calls.length = 0;
  const resumed = await h.run();
  assert.equal(resumed.status, 'finished');
  assert.equal(h.calls.some(c => c.command === 'npx'), false);
  writeFileSync(previous.builds.android.artifact, 'changed artifact');
  await assert.rejects(h.run(), /SHA-256/);
  assert.equal(h.calls.some(c => c.command === 'npx'), false);
  await h.run({ retryFailed: true });
  assert.equal(h.calls.filter(c => c.command === 'npx').length, 1);
});

test('an invalid cached iOS artifact cannot start a constrained retry without a new initial disk admission', async t => {
  for (const invalid of ['missing', 'changed']) {
    const h = localHarness(t);
    h.local.previous = await h.run({ platform: 'ios' });
    const artifact = h.local.previous.builds.ios.artifact;
    if (invalid === 'missing') rmSync(artifact);
    else writeFileSync(artifact, 'tampered fixture');
    const admission = createBuildAdmission({ paths: () => ['/native-volume'], constrainedIos: true,
      stat: () => ({ bavail: 9.7, bsize: 1024 ** 3 }) });
    // A FINISHED record skips initial admission during preflight. prepare must
    // admit the real compilation when inspection subsequently requires retry.
    h.local.prepare = async platform => admission.beforeBuild(platform);
    h.calls.length = 0;
    await assert.rejects(h.run({ platform: 'ios', retryFailed: true }), /minimum 12 Gio/);
    assert.equal(h.calls.some(call => call.command === 'npx'), false);
    assert.equal(h.reports.at(-1).status, 'failed');
  }
});

test('constrained iOS keeps an admission already obtained before dependency installation', async t => {
  const h = localHarness(t), admissions = [];
  let freeGiB = 13;
  const admission = createBuildAdmission({ paths: () => ['/native-volume'], constrainedIos: true,
    stat: () => ({ bavail: freeGiB, bsize: 1024 ** 3 }), onAdmission: proof => admissions.push(proof) });
  h.local.preflight = async () => { admission.beforeInstall('ios'); freeGiB = 9.7; };
  h.local.prepare = async platform => admission.beforeBuild(platform);
  const report = await h.run({ platform: 'ios' });
  assert.equal(report.builds.ios.status, 'FINISHED');
  assert.equal(admissions.length, 1);
  assert.equal(admissions[0].phase, 'before-install');
  assert.equal(admissions[0].budgets['/native-volume'].requiredBytes, 12 * 1024 ** 3);
});

test('a valid cached iOS artifact under the build budget is re-inspected without new compilation admission', async t => {
  const h = localHarness(t), admissions = [];
  h.local.previous = await h.run({ platform: 'ios' });
  const admission = createBuildAdmission({ paths: () => ['/native-volume'], constrainedIos: true,
    stat: () => ({ bavail: 9.7, bsize: 1024 ** 3 }), onAdmission: proof => admissions.push(proof) });
  h.local.prepare = async platform => admission.beforeBuild(platform);
  h.calls.length = 0;
  const report = await h.run({ platform: 'ios' });
  assert.equal(report.builds.ios.status, 'FINISHED');
  assert.equal(h.calls.some(call => call.command === 'npx'), false);
  assert.deepEqual(admissions, []);
});

test('a validation failure preserves prior artifact provenance for a later retry', async t => {
  const h = localHarness(t); h.local.previous = await h.run();
  const original = h.local.previous.builds.android.sha256;
  const fail = localHarness(t, { failCheck: 'lint', previous: h.local.previous });
  await assert.rejects(fail.run(), /check failed/);
  assert.equal(fail.reports.at(-1).builds.android.sha256, original);
});

test('reports from a different commit or configuration cannot authorize reuse', async t => {
  const h = localHarness(t); const previous = await h.run();
  for (const changes of [{ commit: 'b'.repeat(40) }, { configurationHash: 'd'.repeat(64) }]) {
    h.local.previous = { ...previous, ...changes }; h.calls.length = 0;
    await assert.rejects(h.run(), /commit ou à la configuration/);
    assert.equal(h.calls.some(c => c.command === 'npx'), false);
  }
});

test('interrupted attempts with an artifact but without complete success proof require explicit retry', async t => {
  const h = localHarness(t); const previous = await h.run();
  for (const status of ['RUNNING', 'BUILT', 'ERRORED']) {
    h.local.previous = structuredClone(previous);
    h.local.previous.builds.android.status = status;
    h.calls.length = 0;
    await assert.rejects(h.run(), /retry-failed/);
    assert.equal(h.calls.some(c => c.command === 'npx'), false);
  }
});

test('selected-platform runs remain partial until both artifacts have been verified', async t => {
  const h = localHarness(t);
  h.local.previous = await h.run({ platform: 'android' });
  assert.equal(h.local.previous.status, 'partial');
  assert.equal(h.local.previous.builds.ios, undefined);
  h.calls.length = 0;
  const finished = await h.run({ platform: 'ios' });
  assert.equal(finished.status, 'finished');
  assert.equal(h.calls.filter(c => c.command === 'npx').length, 1);
});

test('remote Android and local iOS share the same report and artifact inspections without duplicate builds', async t => {
  const h = localHarness(t); let remoteCalls = 0;
  h.local.remoteBuild = async ({ artifact }) => {
    remoteCalls++; writeFileSync(artifact, 'signed remote fixture');
    return remoteResult();
  };
  const report = await h.run();
  assert.equal(report.status, 'finished');
  assert.equal(report.builds.android.executor, 'eas-local');
  assert.equal(report.builds.android.executorHost, 'ec2');
  assert.equal(report.builds.android.temporaryCredentialsRemoved, true);
  assert.equal(report.builds.ios.executorHost, 'local');
  assert.equal(remoteCalls, 1);
  assert.equal(h.calls.filter(call => call.command === 'npx').length, 1);
  h.local.previous = report;
  await h.run();
  assert.equal(remoteCalls, 1);
});

test('AWS Android and Mac iOS start together and interleaved report writes preserve both results', { timeout: 2_000 }, async t => {
  const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
  const androidStarted = deferred(), iosStarted = deferred(), finishAndroid = deferred(), finishIos = deferred(), iosFinished = deferred();
  const h = localHarness(t, { onBuild: async platform => {
    assert.equal(platform, 'ios'); iosStarted.resolve(); await finishIos.promise;
  }, onReport: report => { if (report.builds.ios?.status === 'FINISHED') iosFinished.resolve(); } });
  h.local.remoteBuild = async ({ artifact, ...task }) => {
    androidStarted.resolve(); await finishAndroid.promise; writeFileSync(artifact, 'remote signed fixture');
    return remoteResult(task);
  };
  const running = h.run();
  await Promise.all([androidStarted.promise, iosStarted.promise]);
  assert.equal(h.reports.at(-1).builds.android.status, 'RUNNING');
  assert.equal(h.reports.at(-1).builds.ios.status, 'RUNNING');
  assert.notEqual(h.reports.at(-1).builds.android.artifact, h.reports.at(-1).builds.ios.artifact);
  finishIos.resolve(); await iosFinished.promise;
  assert.equal(h.reports.at(-1).builds.ios.status, 'FINISHED');
  assert.equal(h.reports.at(-1).builds.android.status, 'RUNNING');
  finishAndroid.resolve();
  const report = await running;
  assert.equal(report.scheduling, 'parallel-mac-ios-aws-android');
  assert.equal(report.status, 'finished');
  assert.equal(report.builds.android.status, 'FINISHED');
  assert.equal(report.builds.ios.status, 'FINISHED');
});

test('ARM64 is a separate full build before universal delivery while iOS runs independently', async t => {
  const h = localHarness(t), order = [];
  h.local.includeAndroidTest = true;
  h.local.remoteBuild = async ({ artifact, ...task }) => {
    order.push(task.variant);
    writeFileSync(artifact, `compiled versionCode:${task.variant === 'arm64' ? 49 : 50}`);
    return remoteResult(task);
  };
  const report = await h.run();
  assert.deepEqual(order, ['arm64', 'universal']);
  assert.equal(report.testBuilds.androidArm64.profile, 'preview-arm64');
  assert.equal(report.testBuilds.androidArm64.variant, 'arm64');
  assert.equal(report.testBuilds.androidArm64.status, 'FINISHED');
  assert.equal(report.testBuilds.androidArm64.metadata.versionCode, '49');
  assert.equal(report.builds.android.profile, 'preview');
  assert.equal(report.builds.android.variant, 'universal');
  assert.equal(report.builds.android.metadata.versionCode, '50');
  assert.notEqual(report.testBuilds.androidArm64.artifact, report.builds.android.artifact);
  assert.equal(report.status, 'finished');
  h.local.previous = report; order.length = 0; h.calls.length = 0;
  await h.run();
  assert.deepEqual(order, []);
  assert.equal(h.calls.some(call => call.command === 'npx'), false);
});

test('a newer ARM64 test regenerates an older cached universal APK without losing its provenance', async t => {
  const h = localHarness(t); let nextVersion = 48;
  h.local.remoteBuild = async ({ artifact, ...task }) => {
    writeFileSync(artifact, `compiled versionCode:${nextVersion++}`); return remoteResult(task);
  };
  h.local.previous = await h.run();
  const oldUniversal = structuredClone(h.local.previous.builds.android);
  h.local.includeAndroidTest = true;
  const report = await h.run();
  assert.equal(report.testBuilds.androidArm64.metadata.versionCode, '49');
  assert.equal(report.builds.android.metadata.versionCode, '50');
  assert.equal(report.attempts.length, 1);
  assert.equal(report.attempts[0].sha256, oldUniversal.sha256);
  assert.equal(report.attempts[0].attemptId, oldUniversal.attemptId);
  assert.equal(report.attempts[0].supersededReason, 'ANDROID_VERSION_BELOW_TEST_VARIANT');
});

test('a test APK never satisfies the universal gate, and a wrong remote profile is never accepted', async t => {
  for (const failure of ['profile', 'abis', 'version']) {
    const h = localHarness(t); h.local.includeAndroidTest = true;
    h.local.remoteBuild = async ({ artifact, ...task }) => {
      writeFileSync(artifact, `compiled versionCode:${task.variant === 'arm64' ? 49 : failure === 'version' ? 48 : 50}`);
      return { ...remoteResult(task), ...(task.variant !== 'universal' ? {} :
        failure === 'profile' ? { profile: 'preview-arm64' } : failure === 'abis' ? { abis: ['arm64-v8a'] } : {}) };
    };
    await assert.rejects(h.run(), /Build local incomplet/);
    const report = h.reports.at(-1);
    assert.equal(report.status, 'failed');
    assert.equal(report.testBuilds.androidArm64.status, 'FINISHED');
    assert.equal(report.builds.android.status, 'ERRORED');
    assert.equal(report.builds.ios.status, 'FINISHED');
  }
});

test('an ARM64 failure stops its dependent universal build while allowing iOS to finish', async t => {
  const h = localHarness(t), submitted = [];
  h.local.includeAndroidTest = true;
  h.local.remoteBuild = async ({ variant }) => { submitted.push(variant); throw Error('ARM64 compilation failed'); };
  await assert.rejects(h.run(), /Build local incomplet/);
  const report = h.reports.at(-1);
  assert.deepEqual(submitted, ['arm64']);
  assert.equal(report.testBuilds.androidArm64.status, 'ERRORED');
  assert.equal(report.testBuilds.androidArm64.temporaryCredentialsRemoved, false);
  assert.equal(report.builds.android, undefined);
  assert.equal(report.builds.ios.status, 'FINISHED');
});

test('legacy universal reports gain independently verified ABI proof without replacing their compile provenance', async t => {
  const h = localHarness(t); h.local.previous = await h.run();
  delete h.local.previous.builds.android.abiVerification;
  delete h.local.previous.builds.android.variant;
  const oldBuild = structuredClone(h.local.previous.builds.android);
  h.calls.length = 0;
  const report = await h.run();
  assert.equal(h.calls.some(call => call.command === 'npx'), false);
  assert.deepEqual(report.builds.android.metadata, oldBuild.metadata);
  for (const key of ['attemptId', 'artifact', 'executorHost', 'startedAt', 'completedAt', 'sha256']) assert.equal(report.builds.android[key], oldBuild[key]);
  assert.deepEqual(report.builds.android.abiVerification.abis, abis);
});

test('remote interruption cannot claim cleanup or become a finished build', async t => {
  const h = localHarness(t);
  h.local.remoteBuild = async () => { throw Error('SSH interrupted'); };
  await assert.rejects(h.run({ platform: 'android' }), /SSH interrupted/);
  const attempt = h.reports.at(-1).builds.android;
  assert.equal(attempt.status, 'ERRORED');
  assert.equal(attempt.temporaryCredentialsRemoved, false);
  assert.equal(h.calls.some(call => call.command === 'npx'), false);
});

test('a failed remote build keeps only the redacted Gradle projection in the common manifest', async t => {
  const h = localHarness(t);
  h.local.remoteBuild = async () => {
    const error = Error('CONTAINER_FAILED');
    error.gradleFailures = [{ version: 1, sectionSeen: true, tasks: ['configureCMake'],
      operations: ['process_start'], exceptions: ['java.io.IOException'], errno: [13],
      paths: [{ root: '/work', basename: 'gradlew', pathHash: 'a'.repeat(64), rawPath: '/work/private-secret' }],
      rawLog: 'private-secret', signing: 'private-secret' }];
    throw error;
  };
  await assert.rejects(h.run({ platform: 'android' }), /CONTAINER_FAILED/);
  const attempt = h.reports.at(-1).builds.android;
  assert.equal(attempt.status, 'ERRORED');
  assert.deepEqual(attempt.gradleFailures[0].tasks, ['configureCMake']);
  assert.equal(attempt.gradleFailures[0].paths[0].basename, 'gradlew');
  assert.ok(!JSON.stringify(attempt).includes('private-secret'));
});

test('failed remote command metadata reaches the common manifest without upgrading status or cleanup', async t => {
  const h = localHarness(t);
  h.local.remoteBuild = async () => {
    const error = Error('REMOTE_BUILD_FAILED');
    error.commandFailures = [{ version: 1, family: 'du', kind: 'TIMEOUT', stage: 'WORK', timeoutMs: 5000, elapsedMs: 5012,
      args: ['private-secret'], path: '/private-secret', input: 'private-secret', output: 'private-secret', env: { EXPO_TOKEN: 'private-secret' } },
    { version: 1, family: 'docker', operation: 'rm', kind: 'EXIT', stage: 'CLEANUP', timeoutMs: 60000, elapsedMs: 20, exitCode: 1 },
    { version: 1, family: 'private-secret', kind: 'TIMEOUT', stage: 'WORK', timeoutMs: 5000, elapsedMs: 5012 }];
    throw error;
  };
  await assert.rejects(h.run({ platform: 'android' }), /REMOTE_BUILD_FAILED/);
  const attempt = h.reports.at(-1).builds.android;
  assert.equal(attempt.status, 'ERRORED');
  assert.equal(attempt.temporaryCredentialsRemoved, false);
  assert.deepEqual(attempt.commandFailures, [
    { version: 1, family: 'du', kind: 'TIMEOUT', stage: 'WORK', timeoutMs: 5000, elapsedMs: 5012 },
    { version: 1, family: 'docker', operation: 'rm', kind: 'EXIT', stage: 'CLEANUP', timeoutMs: 60000, elapsedMs: 20, exitCode: 1 },
  ]);
  assert.ok(!JSON.stringify(attempt).includes('private-secret'));
});

test('the selected local attempt records constrained mode and the unchanged disk floor', async t => {
  const h = localHarness(t);
  h.local.diskBudget = { constrainedIos: true, initialRequiredFreeBytes: { ios: 12 * 1024 ** 3 },
    stopBelowFreeBytes: 4 * 1024 ** 3, minimumObservedFreeBytesByPath: { '/observed': 8 * 1024 ** 3 } };
  const report = await h.run({ platform: 'ios' });
  assert.equal(report.status, 'partial');
  assert.equal(report.builds.ios.constrainedIos, true);
  assert.deepEqual(report.diskBudget, report.builds.ios.diskBudget);
  assert.equal(report.diskBudget.stopBelowFreeBytes, 4 * 1024 ** 3);
});

test('caller environment cannot redirect EAS, replace sources/config or skip native compilation', () => {
  const env = buildEnvironment({ EXPO_TOKEN: 'test-only-token', ANDROID_HOME: '/sdk',
    EAS_NO_VCS: '1', EAS_LOCAL_BUILD_SKIP_NATIVE_BUILD: '1', EAS_LOCAL_BUILD_SKIP_CLEANUP: '1',
    EAS_LOCAL_BUILD_PLUGIN_PATH: '/fake', EAS_BUILD_GIT_COMMIT_HASH: 'wrong', EXPO_PUBLIC_API_URL: 'http://wrong',
    DEBUG: '*', EXPO_DEBUG: '1' }, { EAS_LOCAL_BUILD_WORKINGDIR: '/controlled' });
  assert.equal(env.EXPO_TOKEN, 'test-only-token');
  assert.equal(env.ANDROID_HOME, '/sdk');
  assert.equal(env.EAS_LOCAL_BUILD_WORKINGDIR, '/controlled');
  for (const key of ['EAS_NO_VCS', 'EAS_LOCAL_BUILD_SKIP_NATIVE_BUILD', 'EAS_LOCAL_BUILD_SKIP_CLEANUP',
    'EAS_LOCAL_BUILD_PLUGIN_PATH', 'EXPO_PUBLIC_API_URL', 'DEBUG', 'EXPO_DEBUG']) assert.equal(env[key], undefined);
  assert.deepEqual(safeBuildPhases('[RUN_GRADLEW] secret payload [UNRECOGNIZED] [EAGER_BUNDLE]'), ['RUN_GRADLEW', 'EAGER_BUNDLE']);
});

test('APK metadata refuses wrong identity/version, debug builds and missing launcher', () => {
  const good = "package: name='com.merh.unsaid' versionCode='37' versionName='3.0.0'\nlaunchable-activity: name='Main'\nsdkVersion:'24'\ntargetSdkVersion:'36'";
  assert.equal(androidMetadata(good, '3.0.0').versionCode, '37');
  for (const bad of [good.replace('com.merh.unsaid', 'another.app'), good.replace('3.0.0', '2.0.0'),
    `${good}\napplication-debuggable`, good.replace('launchable-activity:', 'other:')]) assert.throws(() => androidMetadata(bad, '3.0.0'));
});

test('APK ABI verification rejects partial universal, foreign, duplicate and empty native libraries', () => {
  const libraries = abis.map(abi => ({ name: `lib/${abi}/libreactnative.so`, bytes: 12 }));
  assert.deepEqual(androidAbiVerification(libraries).abis, abis);
  assert.deepEqual(androidAbiVerification(libraries.slice(0, 1), 'arm64').abis, ['arm64-v8a']);
  for (const bad of [libraries.slice(0, 1), [...libraries, libraries[0]],
    [...libraries, { name: 'lib/mips/libreactnative.so', bytes: 12 }],
    libraries.map(library => ({ ...library, bytes: 0 })),
    [...libraries, { name: 'lib/arm64-v8a/../private.so', bytes: 12 }]]) {
    assert.throws(() => androidAbiVerification(bad), /ABI|Bibliothèque/);
  }
  assert.throws(() => androidAbiVerification(libraries, 'arm64'), /ABI APK/);
});

test('artifact inspection reads the actual APK ZIP instead of trusting its requested architecture', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'unsaid-apk-abi-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const artifact = join(directory, 'fixture.apk');
  execFileSync('python3', ['-c', 'import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],"w") as z:\n z.writestr("lib/arm64-v8a/libreactnative.so",b"fixture")', artifact]);
  const run = async (command, args) => {
    if (command === 'aapt2') return args.includes('badging')
      ? "package: name='com.merh.unsaid' versionCode='49' versionName='3.0.0'\nlaunchable-activity: name='Main'\ntargetSdkVersion:'36'"
      : 'E: manifest\n E: application';
    if (command === 'apksigner') return `Signer #1 certificate SHA-256 digest: ${'a'.repeat(64)}`;
    assert.equal(command, 'python3'); return execFileSync(command, args, { encoding: 'utf8' });
  };
  const inspect = variant => inspectArtifact({ run, artifact, platform: 'android', version: '3.0.0',
    tools: { aapt2: 'aapt2', apksigner: 'apksigner' }, variant });
  await assert.rejects(inspect('universal'), /ABI APK/);
  const proof = await inspect('arm64');
  assert.deepEqual(proof.abiVerification, { version: 1, variant: 'arm64', abis: ['arm64-v8a'], libraryCounts: { 'arm64-v8a': 1 } });
  assert.equal(proof.metadata.package, 'com.merh.unsaid');
  assert.equal(proof.metadata.abiVerification, undefined);
});

test('official build-tools37 output retains minSdk and the V2 certificate fingerprint', () => {
  const badging = "package: name='com.merh.unsaid' versionCode='36' versionName='3.0.0' platformBuildVersionName='17' platformBuildVersionCode='37' compileSdkVersion='37' compileSdkVersionCodename='17'\nminSdkVersion:'24'\ntargetSdkVersion:'36'\nlaunchable-activity: name='com.merh.unsaid.MainActivity'";
  const digest = '56241e908758432ee13d954a7a34bd69980b0047079a96e8c80b4fa66d1ac628';
  assert.equal(androidMetadata(badging, '3.0.0').minSdk, '24');
  assert.equal(androidMetadata(badging.replace('minSdkVersion', 'sdkVersion'), '3.0.0').minSdk, '24');
  assert.deepEqual(androidSigningCertificates(`V2 Signer: certificate SHA-256 digest: ${digest}\n`), [digest]);
  assert.deepEqual(androidSigningCertificates(`Signer #1 certificate SHA-256 digest: ${digest}\n`), [digest]);
  assert.throws(() => androidSigningCertificates(`V2 Signer: public key SHA-256 digest: ${digest}`), /empreinte/);
});

test('the local preflight requires pnpm directly on PATH at the exact workspace version', async () => {
  const calls = [];
  const run = async (...args) => { calls.push(args); return '10.34.9\n'; };
  assert.equal(await checkPnpm({ run, cwd: '/exact-checkout', packageManager: 'pnpm@10.34.9' }), '10.34.9');
  assert.deepEqual(calls[0], ['pnpm', ['--version'], { cwd: '/exact-checkout', capture: true, quiet: true }]);
  await assert.rejects(checkPnpm({ run: async () => { throw Error('command not found'); }, cwd: '/checkout', packageManager: 'pnpm@10.34.9' }), /pnpm direct échouée/);
  await assert.rejects(checkPnpm({ run: async () => '11.0.0', cwd: '/checkout', packageManager: 'pnpm@10.34.9' }), /shims Corepack/);
});

test('an explicitly permissive Android network policy cannot pass even on target SDK36', () => {
  const manifest = 'E: manifest (line=1)\n  E: application (line=10)\n';
  const flag = '    A: android:usesCleartextTraffic(0x010104ec)=';
  assert.equal(androidNetworkPolicy(manifest, '36').policy, 'target-sdk-default');
  for (const value of ['false', '(type 0x12)0x0']) {
    assert.equal(androidNetworkPolicy(manifest + flag + value, '36').policy, 'explicit-false');
  }
  for (const value of ['true', '(type 0x12)0xffffffff', '@0x7f050001']) {
    assert.throws(() => androidNetworkPolicy(manifest + flag + value, '36'), /HTTP en clair/);
  }
  assert.throws(() => androidNetworkPolicy(manifest, '27'), /HTTP en clair/);
  assert.throws(() => androidNetworkPolicy('', '36'), /illisible/);
  assert.throws(() => androidNetworkPolicy(manifest + '    A: android:networkSecurityConfig(0x01010527)=@0x7f130001', '36'), /audité/);
});

test('iOS toolchain proof contains exact allowlisted versions and rejects missing versions', () => {
  const outputs = { xcode: 'Xcode 27.1\nBuild version 18B76', simulatorSdk: '27.1', cocoaPods: '1.17.0',
    fastlane: 'Extra diagnostic text\nfastlane 2.240.1', ruby: 'ruby 3.4.12 (2026-10-10 revision abc) [arm64-darwin]' };
  assert.deepEqual(iosToolchainVersions(outputs), { xcode: '27.1', xcodeBuild: '18B76', simulatorSdk: '27.1',
    cocoaPods: '1.17.0', fastlane: '2.240.1', ruby: '3.4.12' });
  assert.throws(() => iosToolchainVersions({ ...outputs, simulatorSdk: '' }), /simulatorSdk/);
});

test('disk guard stops before compilation without pretending Expo guarantees the estimate', () => {
  assert.throws(() => checkFreeSpace('/unused', 'ios', () => ({ bavail: 13, bsize: 1024 ** 3 })), /insuffisant/);
  assert.ok(checkFreeSpace('/unused', 'android', () => ({ bavail: 50, bsize: 1024 ** 3 })).freeBytes > 0);
});

test('the running build is terminated when disk drops below the safety floor', async () => {
  let samples = 0;
  const run = createRunner({ repo: tmpdir(), abort: new AbortController(), diskInterval: 20,
    diskStat: () => ({ bavail: ++samples > 2 ? 3 : 10, bsize: 1024 ** 3 }) });
  await assert.rejects(run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    quiet: true, localProgress: 'ios', env: { EAS_LOCAL_BUILD_ARTIFACTS_DIR: tmpdir() },
  }), /espace libre sous 4 Gio/);
});

test('the disk guard also interrupts dependency installation on a second volume before any checks or EAS', async () => {
  const calls = [], reports = [];
  const diskBudget = { constrainedIos: true, stopBelowFreeBytes: 4 * 1024 ** 3, minimumObservedFreeBytesByPath: {} };
  let artifactSamples = 0;
  const guarded = createRunner({ repo: tmpdir(), abort: new AbortController(), diskInterval: 20,
    diskPaths: () => ['/source-volume', '/artifact-volume'],
    diskStat: path => ({ bavail: path === '/artifact-volume' && ++artifactSamples > 1 ? 3 : 13, bsize: 1024 ** 3 }),
    onDiskSample: (path, free) => { diskBudget.minimumObservedFreeBytesByPath[path] = Math.min(diskBudget.minimumObservedFreeBytesByPath[path] ?? Infinity, free); },
  });
  const run = (command, args) => {
    calls.push([command, ...args]);
    assert.deepEqual([command, ...args], ['corepack', 'pnpm', 'install', '--frozen-lockfile']);
    return guarded(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { quiet: true });
  };
  await assert.rejects(pipeline({ run, cwd: tmpdir(), commit, platform: 'ios',
    local: { diskBudget }, save: value => reports.push(structuredClone(value)) }), /espace libre sous 4 Gio/);
  assert.equal(calls.length, 1);
  assert.equal(reports.at(-1).status, 'failed');
  assert.deepEqual(reports.at(-1).validation, []);
  assert.equal(reports.at(-1).diskBudget.minimumObservedFreeBytesByPath['/artifact-volume'], 3 * 1024 ** 3);
  assert.equal(reports.at(-1).diskBudget.minimumObservedFreeBytesByPath['/source-volume'], 13 * 1024 ** 3);
});

test('operator interruption cannot be reported as a successful local build', async () => {
  const abort = new AbortController();
  const run = createRunner({ repo: tmpdir(), abort });
  const task = run(process.execPath, ['-e', 'process.on("SIGINT", () => process.exit(0)); setInterval(() => {}, 1000)'], { quiet: true });
  setTimeout(() => abort.abort(), 50);
  await assert.rejects(task, /interrompu/);
});
