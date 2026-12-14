import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const requireValue = (value, code) => { if (!value) throw Error(code); };
export const CASES = {
  'open-thread': ['searchDirection'], 'send-text': ['label'], 'watch-text': ['label'],
  'verify-text': ['label', 'messageId', 'operationId', 'searchDirection'],
  'offline-send': ['label'], 'offline-after-cold': ['label', 'operationId', 'searchDirection'],
  'after-replay': ['label', 'messageId', 'operationId'], 'microphone-decline': [],
  'voice-hold': [], 'voice-read': ['messageId', 'seek'], 'history': ['label', 'messageId'],
};
export const templatePath = name => `.maestro/v3-04/templates/${name}.yaml`;
export const SOURCE_PATHS = ['scripts/render-journey04-flow.mjs', ...Object.keys(CASES).map(templatePath),
  'apps/mobile/src/app/discussion.tsx', 'apps/mobile/src/features/discussions/composer.tsx',
  'apps/mobile/src/features/discussions/message-bubble.tsx',
  'apps/mobile/src/features/discussions/microphone-sheet.tsx',
  'apps/mobile/src/features/discussions/known.ts', 'apps/mobile/src/app/space.tsx',
  'apps/mobile/src/features/notes/note-card.tsx'];
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function fileReference(value) {
  requireValue(exactKeys(value, ['path', 'sha256']) && typeof value.path === 'string' && isAbsolute(value.path)
    && typeof value.sha256 === 'string' && SHA.test(value.sha256), 'INVALID_FILE_REFERENCE');
}
export function validateJourney04Parameters(input, now = Date.now()) {
  requireValue(exactKeys(input, ['flow', 'runId', 'platform', 'deviceId', 'apiRevision', 'artifact', 'scope', 'args']), 'INVALID_PARAMETERS');
  requireValue(Object.hasOwn(CASES, input.flow) && typeof input.runId === 'string' && /^[A-F0-9]{8,16}$/.test(input.runId), 'INVALID_CASE_OR_RUN');
  requireValue(['android', 'ios'].includes(input.platform) && typeof input.deviceId === 'string'
    && /^[A-Za-z0-9:._-]{4,100}$/.test(input.deviceId) && typeof input.apiRevision === 'string' && COMMIT.test(input.apiRevision), 'INVALID_DEVICE_OR_API');
  fileReference(input.artifact);
  requireValue(/\.(?:apk|tar\.gz|zip)$/.test(input.artifact.path), 'NATIVE_ARCHIVE_REFERENCE_REQUIRED');
  requireValue(exactKeys(input.scope, ['coupleId', 'discussionId', 'noteId']) && Object.values(input.scope).every(value => typeof value === 'string' && UUID.test(value)), 'INVALID_SCOPE');
  requireValue(exactKeys(input.args, CASES[input.flow]), 'INVALID_CASE_PARAMETERS');
  for (const [name, value] of Object.entries(input.args)) {
    if (name.endsWith('Id')) requireValue(typeof value === 'string' && UUID.test(value), 'INVALID_IDENTIFIER');
    if (name === 'label') requireValue(typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,23}$/.test(value), 'SYNTHETIC_LABEL_REQUIRED');
    if (name === 'searchDirection') requireValue(['UP', 'DOWN'].includes(value), 'INVALID_SEARCH_DIRECTION');
  }
  if (input.args.seek) {
    const seek = input.args.seek;
    requireValue(exactKeys(seek, ['point', 'bounds', 'observedAtUtc', 'deviceId', 'hierarchy', 'screenshot']), 'INVALID_SEEK_OBSERVATION');
    const age = now - Date.parse(seek.observedAtUtc);
    requireValue(Number.isFinite(age) && age >= 0 && age <= 30_000 && seek.deviceId === input.deviceId, 'STALE_OR_OTHER_DEVICE_OBSERVATION');
    requireValue(Array.isArray(seek.point) && seek.point.length === 2 && Array.isArray(seek.bounds) && seek.bounds.length === 4
      && [...seek.point, ...seek.bounds].every(value => Number.isInteger(value) && value >= 0 && value <= 10000), 'INVALID_COORDINATE');
    const [x, y] = seek.point, [left, top, width, height] = seek.bounds;
    requireValue(width > 0 && height > 0 && x > left && x < left + width && y > top && y < top + height, 'POINT_OUTSIDE_OBSERVED_CONTROL');
    fileReference(seek.hierarchy); fileReference(seek.screenshot);
  }
  return input;
}
export function renderJourney04Flow(input, template, now = Date.now()) {
  validateJourney04Parameters(input, now);
  requireValue(template.split('# @render-journey04-parameters').length === 2
    && !/\b(?:clearState|clearKeychain|uninstall|logout|launchApp|setPermissions|setAirplaneMode|runScript|openLink)\b/.test(template)
    && !/retryTapIfNoChange:\s*true|\brepeat:|\bretry:/.test(template), 'UNSAFE_OR_CHANGED_TEMPLATE');
  const env = { JOURNEY04_RENDERED: 'yes', RUN_ID: input.runId, NOTE_ID: input.scope.noteId,
    DISCUSSION_ID: input.scope.discussionId, COUPLE_ID: input.scope.coupleId };
  if (input.args.label) env.BODY = `J04 ${input.runId} ${input.args.label}`;
  if (input.args.operationId) env.OPERATION_ID = input.args.operationId;
  if (input.args.messageId) env.MESSAGE_ID = input.args.messageId;
  let flow = template.replace('# @render-journey04-parameters', `env: ${JSON.stringify(env)}`);
  if (input.args.searchDirection) flow = flow.replaceAll('__SEARCH_DIRECTION__', input.args.searchDirection);
  if (input.args.seek) {
    requireValue(flow.split('__OBSERVED_SEEK_POINT__').length === 2, 'SEEK_SENTINEL_CHANGED');
    const [x, y] = input.args.seek.point, [left, top, width, height] = input.args.seek.bounds;
    // tapOn's point is relative to the selected element. Derive it from the
    // freshly observed absolute frame; never reuse another screen's pixels.
    requireValue(width > 0 && height > 0, 'INVALID_OBSERVED_BOUNDS');
    flow = flow.replace('__OBSERVED_SEEK_POINT__', JSON.stringify(`${x - left},${y - top}`));
    env.SEEK_OBSERVED_UNTIL_MS = String(Date.parse(input.args.seek.observedAtUtc) + 30_000);
    flow = flow.replace(/^env: .*$/m, `env: ${JSON.stringify(env)}`);
  }
  requireValue(!/__SEARCH_|__OBSERVED_|# @render-/.test(flow), 'UNRESOLVED_TEMPLATE');
  const sendTapCount = (flow.match(/- tapOn:\n    id: chat-send\n/g) ?? []).length;
  requireValue(sendTapCount === (['send-text', 'offline-send'].includes(input.flow) ? 1 : 0), 'SEND_COUNT_CHANGED');
  return { flow, env, sendTapCount, longPressCount: (flow.match(/- longPressOn:/g) ?? []).length };
}
function git(repo, args) { return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] }); }
export function verifySourceBytes(working, committed) { requireValue(working.equals(committed), 'SOURCE_DIFFERS_FROM_COMMIT'); return hash(working); }
export function verifyFileReference(value) {
  fileReference(value); const stat = lstatSync(value.path);
  requireValue(stat.isFile() && !stat.isSymbolicLink() && realpathSync(value.path) === value.path && stat.size > 0, 'REFERENCED_FILE_INVALID');
  requireValue(hash(readFileSync(value.path)) === value.sha256, 'REFERENCED_FILE_CHANGED');
  return { sha256: value.sha256, bytes: stat.size };
}
function outputPath(output, repo) {
  requireValue(isAbsolute(output) && realpathSync(dirname(output)) === dirname(output), 'OUTPUT_PARENT_MUST_BE_CANONICAL');
  const path = relative(repo, output);
  requireValue(path.startsWith('../') || isAbsolute(path), 'OUTPUT_MUST_BE_OUTSIDE_REPOSITORY');
  let inGit = false;
  try { inGit = git(dirname(output), ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; } catch { /* Private non-Git directory. */ }
  requireValue(!inGit, 'OUTPUT_MUST_BE_OUTSIDE_REPOSITORY');
}
export function writePreparedJourney04({ output, repo, flow, proof }) {
  requireValue(isAbsolute(output) && Object.hasOwn(CASES, proof.case) && COMMIT.test(proof.commit), 'INVALID_PRIVATE_OUTPUT');
  output = resolve(output); outputPath(output, realpathSync(repo)); mkdirSync(output, { mode: 0o700 });
  const file = `${proof.case}.yaml`; const outputHashes = { [file]: hash(flow) };
  const receipt = { ...proof, outputHashes, deviceCommandsExecuted: false, nativeValidationPassed: false,
    permissionChangesExecuted: false, fullNativeBuildProvenanceStillRequired: true, backendMetadataCheckpointsStillRequired: true };
  writeFileSync(join(output, file), flow, { flag: 'wx', mode: 0o600 });
  writeFileSync(join(output, 'provenance.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { flow: join(output, file), provenance: join(output, 'provenance.json') };
}
export function generateJourney04Flow({ paramsPath, output, commit, repo = ROOT, now = Date.now() }) {
  requireValue(COMMIT.test(commit) && git(repo, ['rev-parse', 'HEAD']).trim() === commit, 'EXACT_HEAD_REQUIRED');
  const sourceHashes = {}, sources = {};
  for (const path of SOURCE_PATHS) {
    const bytes = readFileSync(join(repo, path));
    sourceHashes[path] = verifySourceBytes(bytes, Buffer.from(git(repo, ['show', `${commit}:${path}`])));
    sources[path] = bytes.toString('utf8');
  }
  const stat = lstatSync(paramsPath);
  requireValue(stat.isFile() && !stat.isSymbolicLink() && !(stat.mode & 0o077) && stat.size <= 16384, 'PRIVATE_PARAMETER_FILE_REQUIRED');
  const bytes = readFileSync(paramsPath), input = validateJourney04Parameters(JSON.parse(bytes), now);
  const artifact = verifyFileReference(input.artifact);
  const observation = input.args.seek ? { hierarchy: verifyFileReference(input.args.seek.hierarchy),
    screenshot: verifyFileReference(input.args.seek.screenshot), observedAtUtc: input.args.seek.observedAtUtc,
    operatorSuppliedBounds: input.args.seek.bounds, operatorSuppliedPoint: input.args.seek.point } : null;
  const rendered = renderJourney04Flow(input, sources[templatePath(input.flow)], now);
  return writePreparedJourney04({ output, repo, flow: rendered.flow, proof: {
    kind: 'UNSAID_JOURNEY04_FLOW_RENDER', version: 1, commit, case: input.flow, runId: input.runId,
    generatedAtUtc: new Date(now).toISOString(), platform: input.platform, deviceId: input.deviceId,
    declaredApiRevision: input.apiRevision, scope: input.scope, artifact, sourceHashes,
    parameterFileSha256: hash(bytes), observation, sendTapCount: rendered.sendTapCount,
    longPressCount: rendered.longPressCount, permissionChangesExecuted: false,
  } });
}
function main(args) {
  requireValue(args.length === 6, 'USAGE_RENDER_JOURNEY04_FLOW'); const options = {};
  for (let index = 0; index < args.length; index += 2) {
    requireValue(['--commit', '--params-json', '--output-dir'].includes(args[index]) && !Object.hasOwn(options, args[index]), 'INVALID_ARGUMENTS');
    options[args[index]] = args[index + 1];
  }
  return generateJourney04Flow({ paramsPath: resolve(options['--params-json']), output: options['--output-dir'], commit: options['--commit'] });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.umask(0o077); console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch { console.error('Journey04 rendering refused: verify exact committed sources, private parameters, binary hash and fresh observations.'); process.exitCode = 1; }
}
