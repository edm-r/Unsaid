import assert from 'node:assert/strict';
import { test } from 'node:test';
import { options, checkConfiguration, selectBuild, pipeline } from './build-integration.mjs';

const commit = 'a'.repeat(40);
const build = (platform, status = 'FINISHED', extra = {}) => ({
  id: `${platform}-build`, platform: platform.toUpperCase(), status,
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
    if (command === 'git') return dirty ? ' M app.json' : '';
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
  return { calls, reports, locations, run: extra => pipeline({ run, cwd: '/unused-test-checkout', commit,
    save: value => reports.push(structuredClone(value)), pause: async () => {}, ...extra }) };
}

test('builds require v3/base; checking a feature branch never authorizes its build', () => {
  assert.throws(() => options(['--ref', 'feat/messages']), /réservés à v3\/base/);
  assert.equal(options(['--check-only', '--ref', 'feat/messages']).ref, 'feat/messages');
  assert.throws(() => options(['--commit', 'HEAD']), /SHA complet/);
  assert.throws(() => options(['--skip-tests']), /Unknown option/);
});

test('the target is always the existing merh project, APK and simulator', () => {
  const app = { expo: { owner: 'merh', slug: 'Unsaid', android: { package: 'com.merh.unsaid' }, ios: { bundleIdentifier: 'com.merh.unsaid' }, extra: { eas: { projectId: '7fcb10f9-54c9-4551-9f77-5f3d1f7d3d2b' } } } };
  const eas = { build: { preview: { android: { buildType: 'apk' }, ios: { simulator: true }, distribution: 'internal' } } };
  checkConfiguration(app, eas);
  assert.throws(() => checkConfiguration(app, { build: { preview: { ...eas.build.preview, ios: { simulator: false } } } }));
  assert.throws(() => checkConfiguration({ expo: { owner: 'someone-else' } }, eas));
});

test('reuses only the same platform, profile and exact commit; never a device IPA', () => {
  const right = build('android');
  assert.equal(selectBuild([build('ios'), build('android', 'FINISHED', { gitCommitHash: 'b'.repeat(40) }), right], 'android', commit), right);
  assert.equal(selectBuild([build('android', 'FINISHED', { buildProfile: 'e2e' })], 'android', commit), null);
  assert.throws(() => selectBuild([build('ios', 'FINISHED', { isForIosSimulator: false })], 'ios', commit), /simulateur/);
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
