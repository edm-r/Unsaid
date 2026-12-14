import { spawn } from 'node:child_process';
import { existsSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { homedir } from 'node:os';
import { lookup } from 'node:dns/promises';
import { failureClassifier } from './diagnostics.mjs';
import { androidVariant, gradleProperties, JAVA_TOOL_OPTIONS, gradleDiagnosticInit, gradleCacheInit } from './build-settings.mjs';
import { verifyJavaTemporaryExecution } from './java-preflight.mjs';
import { verifyAndroidSdk } from './sdk-preflight.mjs';
import { gradleFailureCollector } from './gradle-failure.mjs';

// The host installs the namespace firewall before this gate opens. No downloads,
// project scripts or Expo authentication may run before that point.
for (let n = 0; !existsSync('/control/ready'); n++) {
  if (n >= 120) process.exit(72);
  await sleep(500);
}
const mode = process.argv[2];
const phases = new Set(['PREPARE_WORKINGDIR', 'READ_PACKAGE_JSON', 'READ_APP_CONFIG', 'INSTALL_DEPENDENCIES',
  'EAS_BUILD_POST_INSTALL_HOOK', 'EXPO_DOCTOR', 'PREBUILD', 'PREPARE_CREDENTIALS', 'INJECT_SIGNING_CONFIG',
  'RUN_GRADLEW', 'EAGER_BUNDLE', 'UPLOAD_APPLICATION_ARCHIVE']);
async function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    const timeout = options.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), options.timeoutMs) : null;
    let captured = '';
    const classifiers = [failureClassifier(), failureClassifier()];
    const failures = options.gradleDiagnostics ? [gradleFailureCollector(), gradleFailureCollector()] : [];
    [child.stdout, child.stderr].forEach((stream, index) => stream.on('data', bytes => {
      const text = bytes.toString();
      if (options.capture) { if (captured.length < 65536) captured += text; }
      else {
        classifiers[index].consume(text);
        failures[index]?.consume(text);
        for (const [, phase] of text.matchAll(/\[([A-Z_]+)\]/g)) {
          if (phases.has(phase)) process.stdout.write(JSON.stringify({ phase }) + '\n');
        }
      }
    }));
    child.on('error', () => { clearTimeout(timeout); reject(Error('COMMAND_FAILED')); });
    child.on('close', code => {
      clearTimeout(timeout);
      const diagnostics = [...new Set(classifiers.flatMap(classifier => classifier.finish()))];
      const reports = failures.map(collector => collector.finish());
      if (code === 0) resolve(captured.trim());
      else {
        for (const report of reports) {
          if (report.sectionSeen || report.gradleEnvironment) process.stdout.write(JSON.stringify({ gradleFailure: report }) + '\n');
        }
        const known = diagnostics.filter(value => value !== 'UNKNOWN_COMMAND_FAILURE');
        for (const diagnostic of known.length ? known : ['UNKNOWN_COMMAND_FAILURE']) {
          process.stdout.write(JSON.stringify({ diagnostic }) + '\n');
        }
        reject(Error('COMMAND_FAILED'));
      }
    });
  });
}
try {
  await lookup('registry.npmjs.org');
  await lookup('api.expo.dev');
  if (mode === 'provision') {
    await run('bash', ['/opt/unsaid-builder/provision.sh']);
  } else if (mode === 'build') {
    if (process.getuid() !== 1000 || homedir() !== '/home/node') throw Error('USER_INVALID');
    const env = { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_DOTENV: '1',
      EAS_LOCAL_BUILD_WORKINGDIR: '/work/eas', EAS_LOCAL_BUILD_ARTIFACTS_DIR: '/work/output',
      NODE_OPTIONS: '--max-old-space-size=1536', CMAKE_BUILD_PARALLEL_LEVEL: '1',
      GRADLE_USER_HOME: '/work/gradle', npm_config_cache: '/work/npm-cache',
      npm_config_store_dir: '/work/pnpm-store', XDG_DATA_HOME: '/work/data', XDG_CACHE_HOME: '/work/cache',
      PNPM_HOME: '/work/pnpm-home', TMPDIR: '/work/tmp', JAVA_TOOL_OPTIONS };
    mkdirSync(env.TMPDIR, { recursive: true });
    try { await verifyJavaTemporaryExecution({ run, env }); }
    catch {
      process.stdout.write(JSON.stringify({ diagnostic: 'JAVA_PREFLIGHT_FAILED' }) + '\n');
      throw Error('JAVA_PREFLIGHT_FAILED');
    }
    process.stdout.write(JSON.stringify({ check: 'JAVA_TEMP_EXECUTION' }) + '\n');
    try { verifyAndroidSdk(); }
    catch {
      process.stdout.write(JSON.stringify({ diagnostic: 'SDK_PREFLIGHT_FAILED' }) + '\n');
      throw Error('SDK_PREFLIGHT_FAILED');
    }
    process.stdout.write(JSON.stringify({ check: 'ANDROID_SDK_PACKAGES' }) + '\n');
    let raw = '';
    for await (const chunk of process.stdin) { raw += chunk; if (raw.length > 32768) throw Error('AUTH_INVALID'); }
    const input = JSON.parse(raw); raw = '';
    const selection = androidVariant(input);
    if (!/^[a-f0-9]{40}$/.test(input.commit) || !['token', 'session'].includes(input.auth?.kind) ||
        typeof input.auth.value !== 'string' || input.auth.value.length < 8 || input.auth.value.length > 16384) throw Error('AUTH_INVALID');
    if (input.auth.kind === 'token') env.EXPO_TOKEN = input.auth.value;
    else {
      mkdirSync('/home/node/.expo', { recursive: true, mode: 0o700 });
      writeFileSync('/home/node/.expo/state.json', JSON.stringify({ auth: { sessionSecret: input.auth.value } }), { mode: 0o600 });
    }
    input.auth.value = '';
    await run('git', ['clone', '--no-checkout', '/input/source.bundle', '/work/source'], { env });
    await run('git', ['checkout', '--detach', input.commit], { cwd: '/work/source', env });
    const head = await run('git', ['rev-parse', 'HEAD'], { cwd: '/work/source', env, capture: true });
    if (head !== input.commit) throw Error('SOURCE_MISMATCH');
    await run('git', ['remote', 'remove', 'origin'], { cwd: '/work/source', env });
    mkdirSync(env.GRADLE_USER_HOME, { recursive: true });
    writeFileSync('/work/gradle/gradle.properties', gradleProperties(selection), { mode: 0o600 });
    mkdirSync('/work/gradle/init.d', { mode: 0o700 });
    writeFileSync('/work/gradle/init.d/unsaid-diagnostics.gradle', gradleDiagnosticInit(), { mode: 0o600 });
    writeFileSync('/work/gradle/init.d/unsaid-cache.gradle', gradleCacheInit(), { mode: 0o600 });
    await run('corepack', ['pnpm', 'install', '--frozen-lockfile'], { cwd: '/work/source', env });
    const clean = await run('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: '/work/source', env, capture: true });
    if (clean) throw Error('SOURCE_CHANGED');
    await run('eas', ['build', '--local', '--platform', 'android', '--profile', selection.profile, '--non-interactive',
      '--freeze-credentials', '--output', '/work/output/app.apk'], { cwd: '/work/source/apps/mobile', env, gradleDiagnostics: true });
  } else throw Error('MODE_INVALID');
  process.stdout.write(JSON.stringify({ complete: true }) + '\n');
} catch {
  process.stdout.write(JSON.stringify({ failed: true }) + '\n'); process.exitCode = 1;
} finally {
  if (mode === 'build') {
    rmSync('/home/node/.expo/state.json', { force: true });
    // Gradle has individual cache submounts. Its properties/init scripts remain
    // in the private attempt and are removed by the host after container removal.
    for (const path of ['/work/eas', '/work/source']) rmSync(path, { recursive: true, force: true });
  }
}
