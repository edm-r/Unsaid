import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CASES, renderJourney04Flow, templatePath, validateJourney04Parameters, verifyFileReference,
  verifySourceBytes, writePreparedJourney04 } from './render-journey04-flow.mjs';

const uuid = '3bd10731-7eaf-4671-aa5e-9f7eabc20415';
const now = Date.parse('2026-11-07T12:00:00Z');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function parameters(flow) {
  const values = { searchDirection: 'UP', label: 'TEXT_A', messageId: uuid, operationId: uuid,
    seek: { point: [160, 120], bounds: [100, 100, 120, 48], observedAtUtc: new Date(now - 1000).toISOString(),
      deviceId: 'SYNTHETIC-DEVICE', hierarchy: { path: '/private/synthetic-hierarchy.json', sha256: 'd'.repeat(64) },
      screenshot: { path: '/private/synthetic-screen.png', sha256: 'e'.repeat(64) } } };
  return { flow, runId: 'ABCDEF12', platform: 'android', deviceId: 'SYNTHETIC-DEVICE', apiRevision: 'a'.repeat(40),
    artifact: { path: '/private/synthetic.apk', sha256: 'b'.repeat(64) },
    scope: { coupleId: uuid, discussionId: uuid, noteId: uuid }, args: Object.fromEntries(CASES[flow].map(key => [key, values[key]])) };
}
const template = flow => readFileSync(templatePath(flow), 'utf8');

test('every dedicated flow renders without placeholders, resets, permission changes or implicit sends', () => {
  for (const name of Object.keys(CASES)) {
    const rendered = renderJourney04Flow(parameters(name), template(name), now);
    assert.doesNotMatch(rendered.flow, /__SEARCH_|__OBSERVED_|@render-/);
    assert.doesNotMatch(rendered.flow, /clearState|clearKeychain|uninstall|launchApp|setPermissions|setAirplaneMode|runScript|openLink/);
    assert.equal(rendered.sendTapCount, ['send-text', 'offline-send'].includes(name) ? 1 : 0);
    assert.equal(rendered.longPressCount, ['voice-hold', 'microphone-decline'].includes(name) ? 1 : 0);
    if (rendered.env.BODY) assert.equal(rendered.env.BODY, 'J04 ABCDEF12 TEXT_A');
    assert.match(rendered.flow, /retryTapIfNoChange: false|assertVisible/);
  }
});
test('mutating templates may not introduce repeated submits, scripting or reset commands', () => {
  const input = parameters('send-text'), text = template('send-text');
  for (const changed of [text + '\n- launchApp\n', text.replace('retryTapIfNoChange: false', 'retryTapIfNoChange: true'),
    text + '\n- tapOn:\n    id: chat-send\n', text + '\n- repeat:\n    times: 2\n', text.replace('# @render-journey04-parameters', '# drift')]) {
    assert.throws(() => renderJourney04Flow(input, changed, now));
  }
});
test('opening a long thread scrolls back to its origin inside the discussion before asserting it', () => {
  const result = renderJourney04Flow(parameters('open-thread'), template('open-thread'), now);
  const rendered = result.flow;
  const opened = rendered.indexOf('id: discussion-content');
  const scroll = rendered.indexOf('- scrollUntilVisible:\n    element:\n      id: shared-note-content\n    direction: UP');
  const descendant = rendered.indexOf('containsDescendants:\n      - id: shared-note-content');
  const assertion = rendered.indexOf('- assertVisible:\n    id: shared-note-content');
  assert.ok(opened >= 0 && scroll > opened && descendant > scroll && assertion > descendant);
  assert.equal(result.sendTapCount, 0);
});
test('synthetic text, exact scope and per-phase parameters reject secrets and injection before rendering', () => {
  const input = parameters('send-text');
  for (const changed of [{ ...input, extra: 'ignored?' }, { ...input, flow: '../unsafe' }, { ...input, runId: '${output.secret}' },
    { ...input, args: { label: 'private@example.org' } }, { ...input, args: { label: 'x\n- tapOn: send' } },
    { ...input, scope: { ...input.scope, coupleId: 'unknown' } }, { ...input, args: { label: 'TEXT_A', token: 'NEVER_ACCEPT' } }]) {
    assert.throws(() => validateJourney04Parameters(changed, now));
  }
});
test('seek points are freshly observed, within the current control, bound to this device and rendered as literals', () => {
  const input = parameters('voice-read');
  assert.match(renderJourney04Flow(input, template(input.flow), now).flow, /point: "60,20"/);
  for (const changed of [{ observedAtUtc: new Date(now - 30001).toISOString() }, { observedAtUtc: new Date(now + 1).toISOString() },
    { deviceId: 'OTHER-DEVICE' }, { point: [99, 120] }, { point: [160.2, 120] }, { bounds: [100, 100, 0, 48] }]) {
    assert.throws(() => validateJourney04Parameters({ ...input, args: { ...input.args, seek: { ...input.args.seek, ...changed } } }, now));
  }
});
test('binary and observation references are hashed from real files and reject symlinks or changed bytes', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'unsaid-j04-ref-')));
  try {
    const file = join(dir, 'synthetic.apk'); writeFileSync(file, 'SYNTHETIC_TEST_ONLY');
    const reference = { path: file, sha256: hash(readFileSync(file)) };
    assert.equal(verifyFileReference(reference).bytes, 19);
    symlinkSync(file, join(dir, 'alias.apk'));
    assert.throws(() => verifyFileReference({ ...reference, path: join(dir, 'alias.apk') }));
    writeFileSync(file, 'CHANGED'); assert.throws(() => verifyFileReference(reference), /CHANGED/);
    assert.throws(() => verifySourceBytes(Buffer.from('working'), Buffer.from('committed')), /SOURCE_DIFFERS/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('private render receipts cannot claim a build, device execution or native validation and never overwrite an attempt', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'unsaid-j04-output-')));
  try {
    const output = join(dir, 'prepared'), rendered = renderJourney04Flow(parameters('send-text'), template('send-text'), now);
    const result = writePreparedJourney04({ output, repo: process.cwd(), flow: rendered.flow,
      proof: { case: 'send-text', commit: 'a'.repeat(40), nativeValidationPassed: true, deviceCommandsExecuted: true } });
    const receipt = JSON.parse(readFileSync(result.provenance));
    assert.equal(receipt.nativeValidationPassed, false); assert.equal(receipt.deviceCommandsExecuted, false);
    assert.equal(receipt.fullNativeBuildProvenanceStillRequired, true); assert.equal(receipt.backendMetadataCheckpointsStillRequired, true);
    assert.equal(receipt.outputHashes['send-text.yaml'], hash(readFileSync(result.flow)));
    assert.equal(statSync(output).mode & 0o777, 0o700); assert.equal(statSync(result.flow).mode & 0o777, 0o600);
    assert.equal(statSync(result.provenance).mode & 0o777, 0o600);
    assert.throws(() => writePreparedJourney04({ output, repo: process.cwd(), flow: rendered.flow, proof: { case: 'send-text', commit: 'a'.repeat(40) } }), /EEXIST/);
    assert.throws(() => writePreparedJourney04({ output: join(process.cwd(), 'unsafe-j04-output'), repo: process.cwd(), flow: rendered.flow, proof: { case: 'send-text', commit: 'a'.repeat(40) } }), /OUTSIDE/);
    assert.throws(() => writePreparedJourney04({ output: join(dir, 'refused'), repo: process.cwd(), flow: rendered.flow, proof: { case: '../escape', commit: 'a'.repeat(40) } }), /INVALID/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
