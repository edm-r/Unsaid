import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { stagingSshConfig } from './ssh-staging.mjs';
import { safeGradleFailure } from '../infrastructure/android-build/gradle-failure.mjs';
import { DIAGNOSTICS } from '../infrastructure/android-build/diagnostics.mjs';
import { SDK_PACKAGES } from '../infrastructure/android-build/sdk-preflight.mjs';

const FILES = ['Dockerfile', 'provision.sh', 'entrypoint.mjs', 'diagnostics.mjs', 'build-settings.mjs', 'java-preflight.mjs', 'sdk-preflight.mjs', 'gradle-failure.mjs', 'ninja-single.sh'];
export const ANDROID_SIGNER = '56241e908758432ee13d954a7a34bd69980b0047079a96e8c80b4fa66d1ac628';
const REMOTE_ROOT = '/opt/unsaid/mobile-builds';
const SHA = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PHASES = new Set(['PREPARE_WORKINGDIR', 'READ_PACKAGE_JSON', 'READ_APP_CONFIG', 'INSTALL_DEPENDENCIES',
  'EAS_BUILD_POST_INSTALL_HOOK', 'EXPO_DOCTOR', 'PREBUILD', 'PREPARE_CREDENTIALS', 'INJECT_SIGNING_CONFIG',
  'RUN_GRADLEW', 'EAGER_BUNDLE', 'UPLOAD_APPLICATION_ARCHIVE']);
const shell = text => "'" + text.replaceAll("'", "'\\''") + "'";

export function expoAuthentication({ env = process.env, home = homedir() } = {}) {
  if (env.EXPO_TOKEN) return checkedAuth('token', env.EXPO_TOKEN);
  const path = join(home, '.expo/state.json');
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.mode & 0o077 || stat.uid !== process.getuid()) throw Error();
    const state = JSON.parse(readFileSync(path, 'utf8'));
    // EAS CLI27.2 SessionManager.getSessionSecret reads only auth.sessionSecret.
    return checkedAuth('session', state.auth?.sessionSecret);
  } catch { throw Error('Authentification Expo privée indisponible ; connexion EAS locale ou EXPO_TOKEN requis.'); }
}

function checkedAuth(kind, value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 16384 ||
      [...value].some(character => character.codePointAt(0) < 32 || character.codePointAt(0) === 127)) {
    throw Error('Authentification Expo privée invalide.');
  }
  return { kind, value };
}

export function toolchainFiles(cwd) {
  const files = {};
  const hash = createHash('sha256');
  for (const name of FILES) {
    const bytes = readFileSync(join(cwd, 'infrastructure/android-build', name));
    if (bytes.length > 65536) throw Error('Fichier de toolchain trop volumineux.');
    files[name] = bytes.toString('base64');
    hash.update(name + '\0').update(bytes);
  }
  return { files, configurationHash: hash.digest('hex') };
}

export function validateRemoteResult(message, { commit, attemptId, mode }) {
  const result = message?.result;
  if (!result || message.temporaryCredentialsRemoved !== true) throw Error('Nettoyage distant non confirmé.');
  if (mode === 'preflight') {
    if (result.preflight !== true || !SHA.test(result.apiRevision)) throw Error('Préflight distant invalide.');
  } else {
    if (!/^sha256:[a-f0-9]{64}$/.test(result.imageId) || !/^[a-f0-9]{64}$/.test(result.configurationHash) ||
        result.toolchain?.pnpm !== '10.34.9' || result.toolchain?.easCli !== '27.2.0' || result.toolchain?.buildTools !== '37.0.0' ||
        result.toolchain?.libraryBuildTools !== '36.0.0' || JSON.stringify(result.toolchain?.sdkPackages) !== JSON.stringify(SDK_PACKAGES)) {
      throw Error('Toolchain distante non vérifiée.');
    }
    if (mode === 'build' && (result.commit !== commit || result.artifact !== `${REMOTE_ROOT}/${attemptId}.apk` ||
        !/^[a-f0-9]{64}$/.test(result.bundleSha256) ||
        !/^[a-f0-9]{64}$/.test(result.sha256) || !Number.isSafeInteger(result.bytes) || result.bytes <= 0 || result.bytes > 1024 ** 3 ||
        result.execution?.sdkPackagesVerified !== true || result.execution?.javaTemporaryExecutionVerified !== true || result.execution?.exitCode !== 0 || result.execution.oomKilled !== false || result.execution.firewallVerified !== true ||
        result.execution.cpuLimit !== 1 || result.execution.memoryBytes !== 4 * 1024 ** 3 || result.execution.swapBytes !== 0 ||
        !SHA.test(result.execution.apiRevision))) {
      throw Error('Résultat du build distant invalide.');
    }
  }
  return result;
}

async function hashFile(path) {
  const hash = createHash('sha256'); let bytes = 0;
  for await (const chunk of createReadStream(path)) { hash.update(chunk); bytes += chunk.length; }
  return { sha256: hash.digest('hex'), bytes };
}

// The caller owns checks, localBuilds and inspection/provenance. This adapter
// returns execution facts; it never creates a second build report or cloud ID.
export function remoteAndroid({ cwd, commit, run, signal, onPhase = () => {}, env = process.env }) {
  if (!SHA.test(commit)) throw Error('SHA complet requis pour Android AWS.');
  const ssh = stagingSshConfig({ env: { ...env, UNSAID_SSH_TRANSPORT: 'ssm' } });
  const config = toolchainFiles(cwd);
  const source = readFileSync(join(cwd, 'infrastructure/android-build/remote-runner.py'), 'utf8');
  let prepared;

  async function invoke(mode, extra = {}, bundle) {
    const attemptId = extra.attemptId ?? randomUUID();
    if (!UUID.test(attemptId)) throw Error('Identité de tentative invalide.');
    const request = { ...config, ...extra, mode, commit, attemptId };
    const child = spawn('ssh', [...ssh.options, '-T', ssh.host, `python3 -c ${shell(source)}`], {
      stdio: ['pipe', 'pipe', 'ignore'], signal,
    });
    child.stdin.on('error', () => {}); // completion reports SSH failure; never print its input
    // No credentials occur in SSH arguments, Docker configuration or a file.
    let final; let pending = ''; let protocolFailed = false;
    child.stdout.on('data', chunk => {
      pending += chunk.toString();
      if (pending.length > 65536) { protocolFailed = true; child.kill(); return; }
      let newline;
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
        try {
          const message = JSON.parse(line);
          if (PHASES.has(message.phase)) onPhase(message.phase);
          else if (message.result || message.error) final = message;
        } catch { protocolFailed = true; }
      }
    });
    const completion = new Promise((resolve, reject) => {
      child.once('error', () => reject(Error('Connexion de build AWS interrompue ; nettoyage distant à confirmer avant reprise.')));
      child.once('close', code => code === 0 && !protocolFailed ? resolve() : reject(Error(
        `Build AWS interrompu${typeof final?.error === 'string' && /^[A-Z_]{1,64}$/.test(final.error) ? ' (' + final.error + ')' : ''} ; aucun succès enregistré.`)));
    });
    // Attach a rejection handler before streaming to avoid an unhandled rejection
    // if SSH fails while the source bundle is still being sent.
    completion.catch(() => {});
    try {
      if (!child.stdin.write(JSON.stringify(request) + '\n')) await once(child.stdin, 'drain');
      if (request.auth) request.auth.value = '';
      if (bundle) await pipeline(createReadStream(bundle), child.stdin);
      else child.stdin.end();
      await completion;
      return validateRemoteResult(final, { commit, attemptId, mode });
    } catch {
      child.kill('SIGTERM');
      await completion.catch(() => {});
      const reason = ['API_UNHEALTHY', 'API_REVISION_CHANGED', 'DISK_RESERVE', 'MEMORY_RESERVE', 'CONTAINER_OOM',
        'CONTAINER_FAILED', 'INTERRUPTED_OR_DEADLINE', 'IMAGE_NOT_PREPARED', 'HOST_TOOL_MISSING'].includes(final?.error) ? ` (${final.error})` : '';
      const diagnostics = safeFailureDiagnostics(final?.diagnostics);
      const error = Error(`Exécution Android AWS incomplète${reason}${diagnostics.length ? ' [' + diagnostics.join(', ') + ']' : ''} ; nettoyage requis si SSH a été interrompu.`);
      error.gradleFailures = safeGradleFailures(final?.gradleFailures);
      throw error;
    }
  }

  async function checkedSource() {
    const head = await run('git', ['rev-parse', 'HEAD'], { cwd, capture: true, quiet: true });
    const dirty = await run('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd, capture: true, quiet: true });
    if (head !== commit || dirty.trim()) throw Error('Le checkout Android AWS doit être propre et au SHA validé.');
  }

  return {
    preflight: () => invoke('preflight'),
    prepare: async () => {
      await checkedSource();
      expoAuthentication({ env }); // fail before toolchain installation if no existing auth
      prepared = await invoke('prepare');
      return { ...prepared.toolchain, executor: 'ec2', imageId: prepared.imageId, configurationHash: config.configurationHash };
    },
    build: async ({ artifact, attemptId }) => {
      if (!prepared) throw Error('Préparation Android AWS requise.');
      await checkedSource();
      const temporary = mkdtempSync(join(tmpdir(), 'unsaid-android-source-'));
      const bundle = join(temporary, 'source.bundle');
      const remotePath = `${REMOTE_ROOT}/${attemptId}.apk`;
      try {
        await run('git', ['bundle', 'create', bundle, 'HEAD'], { cwd, quiet: true });
        const digest = await hashFile(bundle);
        const result = await invoke('build', { attemptId, bundleBytes: digest.bytes, bundleSha256: digest.sha256,
          auth: expoAuthentication({ env }) }, bundle);
        if (result.imageId !== prepared.imageId || result.configurationHash !== config.configurationHash || result.bundleSha256 !== digest.sha256) {
          throw Error('Image ou source Android modifiée.');
        }
        const child = spawn('ssh', [...ssh.options, '-T', ssh.host, `cat -- ${shell(remotePath)}`], { stdio: ['ignore', 'pipe', 'ignore'], signal });
        const completed = new Promise((resolve, reject) => {
          child.once('error', () => reject(Error('Téléchargement APK interrompu.')));
          child.once('close', code => code === 0 ? resolve() : reject(Error('Téléchargement APK échoué.')));
        });
        completed.catch(() => {});
        await pipeline(child.stdout, createWriteStream(artifact, { flags: 'wx', mode: 0o600 }));
        await completed;
        const downloaded = await hashFile(artifact);
        if (downloaded.sha256 !== result.sha256 || downloaded.bytes !== result.bytes) throw Error('Empreinte APK transféré incorrecte.');
        await run('ssh', [...ssh.options, '-T', ssh.host, `rm -- ${shell(remotePath)}`], { quiet: true, cleanup: true });
        return { executorHost: 'ec2', imageId: result.imageId, toolchain: result.toolchain,
          sourceBundleSha256: result.bundleSha256, execution: result.execution, temporaryCredentialsRemoved: true };
      } finally { rmSync(temporary, { recursive: true, force: true }); }
    },
  };
}

export function safeFailureDiagnostics(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(code => DIAGNOSTICS.includes(code)))].sort();
}

export function safeGradleFailures(value) {
  return Array.isArray(value) ? value.slice(0, 2).map(safeGradleFailure).filter(Boolean) : [];
}
