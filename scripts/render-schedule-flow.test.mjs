import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { generateScheduleFlow, renderScheduleFlow, SOURCES, validateScheduleParameters } from './render-schedule-flow.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sources = Object.fromEntries(Object.entries(SOURCES).map(([key, path]) => [key, readFileSync(join(root, path), 'utf8')]));
const params = () => ({ NOTE_ID: 'a7738903-8258-4e7a-b911-74376d215323', NOTE_BODY: 'Partage synthetique uniquement',
  NOTE_SEARCH_DIRECTION: 'UP', HOUR: '00', MINUTE: '32', CONFIRMATION_LABEL: '3 novembre · 00:32',
  OCCURRENCE_LABEL: 'NON_AMBIGUOUS_DO_NOT_SELECT', HOUR_SWIPE_START: '109,745', HOUR_SWIPE_END: '109,570',
  MINUTE_SWIPE_START: '292,745', MINUTE_SWIPE_END: '292,570' });

test('renders distinct hour/minute literal swipes and keeps the bounded scenario and one submission', () => {
  const { files } = renderScheduleFlow(params(), sources);
  const hour = files['helpers/select-hour.yaml'], minute = files['helpers/select-minute.yaml'];
  assert.match(hour, /start: "109,745"\n\s+end: "109,570"/);
  assert.match(minute, /start: "292,745"\n\s+end: "292,570"/);
  assert.match(hour, /"TIME_VALUE_LABEL":"00 heures"/); assert.match(minute, /"TIME_VALUE_LABEL":"32 minutes"/);
  for (const [helper, value, preview] of [[hour, '00', 'hour'], [minute, '32', 'minute']]) {
    assert.match(helper, new RegExp(`"TIME_VALUE":"${value}"`));
    assert.match(helper, new RegExp(`"TIME_PREVIEW_ID":"share-time-preview-${preview}"`));
    assert.match(helper, /output.timeValueSwipes < 24/);
    assert.match(helper, /retryTapIfNoChange: false/);
    assert.match(helper, /- assertTrue: \$\{output.timeValueFound\}/);
    assert.match(helper, /- assertVisible:\n    id: \$\{TIME_PREVIEW_ID\}\n    text: \$\{TIME_VALUE\}/);
    assert.doesNotMatch(helper, /visible: \$\{TIME_VALUE_LABEL\}/);
    assert.doesNotMatch(helper, /__OBSERVED|TIME_SWIPE_START|TIME_SWIPE_END/);
  }
  assert.equal(files['helpers/find-note.yaml'], sources.findNote);
  assert.equal(files['04-author-confirm-schedule.yaml'].split('- tapOn:\n    text: "Programmer le partage"\n').length - 1, 1);
  assert.match(files['04-author-confirm-schedule.yaml'], /runFlow: helpers\/select-hour.yaml/);
  assert.match(files['04-author-confirm-schedule.yaml'], /runFlow: helpers\/select-minute.yaml/);
});

test('relative points become integer literals; bounds, mixed units and nonvertical gestures fail', () => {
  const input = { ...params(), HOUR_SWIPE_START: '27%, 85%', HOUR_SWIPE_END: '27%,65%',
    MINUTE_SWIPE_START: '73%,85%', MINUTE_SWIPE_END: '73%,65%' };
  assert.match(renderScheduleFlow(input, sources).files['helpers/select-hour.yaml'], /start: "27%,85%"/);
  for (const point of ['101%,85%', '27%,85', '-1,2', '1.2,3', '10001,2', '1,2,3', '${x},2', '1,2\n- tapOn: Submit']) {
    assert.throws(() => validateScheduleParameters({ ...params(), HOUR_SWIPE_START: point }));
  }
  assert.throws(() => validateScheduleParameters({ ...params(), HOUR_SWIPE_END: '110,570' }), /COLUMN/);
  assert.throws(() => validateScheduleParameters({ ...params(), HOUR_SWIPE_END: '109,745' }), /COLUMN/);
  assert.throws(() => validateScheduleParameters({ ...params(), MINUTE_SWIPE_START: '109,745', MINUTE_SWIPE_END: '109,570' }), /DISTINCT/);
});

test('rejects extra fields, unsafe text, invalid times and mismatched confirmation before generating anything', () => {
  for (const delta of [{ EXTRA: 'ignored?' }, { NOTE_ID: '../../file' }, { NOTE_BODY: '${output.leak}' },
    { NOTE_BODY: 'private@example.org' }, { NOTE_BODY: 'one\ntwo' }, { NOTE_BODY: 'x'.repeat(51) },
    { HOUR: '24' }, { MINUTE: '60' }, { HOUR: '1' }, { NOTE_SEARCH_DIRECTION: 'LEFT' },
    { CONFIRMATION_LABEL: '3 novembre · 00:33' }, { OCCURRENCE_LABEL: '.*' }]) {
    assert.throws(() => renderScheduleFlow({ ...params(), ...delta }, sources));
  }
  const missing = params(); delete missing.HOUR; assert.throws(() => validateScheduleParameters(missing));
});

test('serializes env as JSON-compatible YAML and escapes DST plus as a regex literal', () => {
  const { files } = renderScheduleFlow({ ...params(), OCCURRENCE_LABEL: 'Premier passage, UTC+02:00' }, sources);
  const env = JSON.parse(files['04-author-confirm-schedule.yaml'].split('\n').find(line => line.startsWith('env: ')).slice(5));
  assert.equal(env.OCCURRENCE_LABEL, 'Premier passage, UTC\\+02:00');
  assert.ok(new RegExp(`^${env.OCCURRENCE_LABEL}$`).test('Premier passage, UTC+02:00'));
  assert.equal(env.CONFIRMATION_LABEL, '3 novembre · 00:32');
});

test('template drift and repeated sentinel lines fail closed instead of broad substitutions', () => {
  for (const changed of [{ ...sources, selection: sources.selection.replace('< 24', '< 25') },
    { ...sources, selection: sources.selection + '\n          start: "__OBSERVED_START__"\n' },
    { ...sources, flow: sources.flow.replace('# @render-schedule-parameters', '# changed') }]) {
    assert.throws(() => renderScheduleFlow(params(), changed));
  }
});

function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'unsaid-schedule-render-'))), repo = join(dir, 'repo'); mkdirSync(repo);
  for (const [key, path] of Object.entries(SOURCES)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), sources[key]);
  }
  const git = args => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q']); git(['add', '.']);
  git(['-c', 'user.name=Synthetic test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture']);
  const paramsPath = join(dir, 'params.json'); writeFileSync(paramsPath, JSON.stringify(params()), { mode: 0o600 });
  return { dir, repo, paramsPath, output: join(dir, 'rendered'), commit: git(['rev-parse', 'HEAD']).trim() };
}

test('exclusive private rendering hashes exact committed sources, parameters and every output', () => {
  const data = fixture();
  try {
    const output = generateScheduleFlow(data), proof = JSON.parse(readFileSync(output.provenance));
    assert.equal(proof.commit, data.commit); assert.equal(proof.deviceCommandsExecuted, false); assert.equal(proof.nativeValidationPassed, false);
    assert.equal(statSync(data.output).mode & 0o777, 0o700);
    for (const [path, expected] of Object.entries(proof.outputHashes)) {
      const file = join(data.output, path); assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), expected);
    }
    assert.equal(proof.sourceHashes[SOURCES.findNote], createHash('sha256').update(sources.findNote).digest('hex'));
    assert.throws(() => generateScheduleFlow(data), /EEXIST/);
  } finally { rmSync(data.dir, { recursive: true, force: true }); }
});

test('refuses dirty source, a different revision and output in Git or through a symlink parent', () => {
  const data = fixture();
  try {
    assert.throws(() => generateScheduleFlow({ ...data, commit: 'f'.repeat(40) }), /HEAD_DIFFERS/);
    assert.throws(() => generateScheduleFlow({ ...data, output: join(data.repo, 'rendered') }), /OUTSIDE/);
    symlinkSync(data.dir, join(data.dir, 'alias'));
    assert.throws(() => generateScheduleFlow({ ...data, output: join(data.dir, 'alias/rendered') }), /CANONICAL/);
    writeFileSync(join(data.repo, SOURCES.selection), sources.selection + '# drift\n');
    assert.throws(() => generateScheduleFlow(data), /SOURCE_DIFFERS/);
  } finally { rmSync(data.dir, { recursive: true, force: true }); }
});
