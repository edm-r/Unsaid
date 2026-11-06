#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, rmSync, existsSync, lstatSync, chmodSync, createReadStream, readdirSync, statfsSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { safeGradleFailures, remoteAndroid, ANDROID_SIGNER } from './build-android-ec2.mjs';

const PROJECT_ID = 'd4d529a7-d98a-4ddd-ab02-ea3a6ce43310';
const PROJECT_OWNER = 'edmr';
const PROJECT_SLUG = 'unsaid';
const ACTIVE = new Set(['NEW', 'IN_QUEUE', 'IN_PROGRESS', 'PENDING_CANCEL']);
const EAS = ['--yes', 'eas-cli@latest'];

export function options(args) {
  const { values } = parseArgs({ args, options: {
    'check-only': { type: 'boolean', default: false },
    ref: { type: 'string', default: 'v3/base' },
    commit: { type: 'string' },
    'retry-failed': { type: 'boolean', default: false },
    mode: { type: 'string', default: 'local' },
    platform: { type: 'string', default: 'all' },
    candidate: { type: 'boolean', default: false },
    'constrained-ios': { type: 'boolean', default: false },
    'android-executor': { type: 'string', default: 'local' },
    help: { type: 'boolean', default: false },
  } });
  if (!['local', 'cloud'].includes(values.mode)) throw Error('--mode doit être local ou cloud.');
  if (!['all', 'android', 'ios'].includes(values.platform)) throw Error('--platform doit être all, android ou ios.');
  if (!['local', 'aws'].includes(values['android-executor'])) throw Error('--android-executor doit être local ou aws.');
  if (values['android-executor'] === 'aws' && (values.mode !== 'local' || values.platform === 'ios' || values['check-only'])) {
    throw Error('--android-executor aws exige un build Android en mode local.');
  }
  if (values['constrained-ios'] && (values.mode !== 'local' || values.platform !== 'ios' || values['check-only'])) {
    throw Error('--constrained-ios exige --mode local --platform ios, sans --check-only.');
  }
  if (!values['check-only'] && values.ref !== 'v3/base' && !values.candidate) throw Error('Une branche exige --candidate --ref BRANCHE --commit SHA.');
  if (values.candidate && (values.ref === 'v3/base' || !/^codex\/v3-[a-z0-9-]+$/.test(values.ref) || !values.commit)) throw Error('--candidate exige une branche codex/v3-* et --commit SHA.');
  if (values.commit && !/^[a-f0-9]{40}$/.test(values.commit)) throw Error('--commit exige un SHA complet (40 caractères).');
  return values;
}

export function checkConfiguration(app, eas) {
  const preview = eas.build?.preview;
  if (app.expo?.owner !== PROJECT_OWNER || app.expo?.slug !== PROJECT_SLUG ||
      app.expo?.extra?.eas?.projectId !== PROJECT_ID ||
      app.expo?.android?.package !== 'com.merh.unsaid' ||
      app.expo?.ios?.bundleIdentifier !== 'com.merh.unsaid' ||
      preview?.android?.buildType !== 'apk' || preview?.ios?.simulator !== true ||
      preview?.distribution !== 'internal' || preview?.credentialsSource !== 'remote' ||
      preview?.env?.EXPO_PUBLIC_API_URL !== 'https://13.62.247.76' ||
      preview?.extends || preview?.android?.gradleCommand || preview?.config) {
    throw Error('Configuration attendue : @edmr/unsaid, preview APK + iOS Simulator.');
  }
}

function assertCloudProject(build) {
  if (build.app?.id !== PROJECT_ID || build.app?.slug !== PROJECT_SLUG ||
      build.app?.ownerAccount?.name !== PROJECT_OWNER) {
    throw Error('Le build EAS ne correspond pas au projet @edmr/unsaid attendu.');
  }
}

export function selectBuild(builds, platform, commit, retryFailed) {
  const matches = builds.filter(b => b.gitCommitHash === commit && b.buildProfile === 'preview' &&
    b.platform?.toLowerCase() === platform);
  matches.forEach(assertCloudProject);
  if (platform === 'ios' && matches.some(b => b.isForIosSimulator !== true)) throw Error('Le build iOS trouvé n’est pas un build simulateur.');
  const reusable = matches.find(b => b.status === 'FINISHED' || ACTIVE.has(b.status));
  if (reusable) return reusable;
  if (matches.length && !retryFailed) throw Error(`${platform} : build précédent en échec/annulé. Examiner EAS puis utiliser --retry-failed.`);
  return null;
}

function summary(build) {
  assertCloudProject(build);
  return {
    id: build.id, platform: build.platform, status: build.status,
    commit: build.gitCommitHash,
    projectId: PROJECT_ID, owner: PROJECT_OWNER, slug: PROJECT_SLUG,
    page: `https://expo.dev/accounts/${PROJECT_OWNER}/projects/${PROJECT_SLUG}/builds/${build.id}`,
    download: build.artifacts?.buildUrl ?? null,
  };
}

export async function artifactHash(path) {
  const file = lstatSync(path);
  if (!file.isFile() || file.size === 0) throw Error('Artefact absent, vide ou lien symbolique.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { bytes: file.size, sha256: hash.digest('hex') };
}

export function androidMetadata(badging, version) {
  const match = /^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/m.exec(badging);
  if (!match || match[1] !== 'com.merh.unsaid' || match[3] !== version || !/^\d+$/.test(match[2]) ||
      /^application-debuggable\b/m.test(badging) || !/^launchable-activity:/m.test(badging)) {
    throw Error('APK inattendu : identité, version, lancement ou mode release incorrect.');
  }
  return { package: match[1], versionCode: match[2], versionName: match[3],
    minSdk: /^(?:minSdkVersion|sdkVersion):'(\d+)'/m.exec(badging)?.[1], targetSdk: /^targetSdkVersion:'(\d+)'/m.exec(badging)?.[1] };
}

export function androidSigningCertificates(output) {
  // build-tools 37/apksigner 0.9 emits "V2 Signer:"; older tools emit
  // "Signer #1". Keep matching the certificate digest, not the public-key hash.
  const certificates = [...output.matchAll(/^(?:Signer #\d+|V2 Signer:) certificate SHA-256 digest: ([a-f0-9]{64})\s*$/gmi)]
    .map(match => match[1].toLowerCase());
  if (!certificates.length) throw Error('Signature APK sans empreinte SHA-256 vérifiable.');
  return [...new Set(certificates)].sort();
}

export async function checkPnpm({ run, cwd, packageManager }) {
  const expected = /^pnpm@(\d+\.\d+\.\d+)$/.exec(packageManager ?? '')?.[1];
  if (!expected) throw Error('packageManager doit fixer une version pnpm exacte.');
  let actual;
  try { actual = (await run('pnpm', ['--version'], { cwd, capture: true, quiet: true })).trim(); }
  catch (error) { throw Error(`Vérification pnpm direct échouée (version attendue ${expected}). ${error.message}`); }
  if (actual !== expected) throw Error(`pnpm direct doit résoudre la version ${expected} du checkout. Vérifier les shims Corepack dans PATH.`);
  return actual;
}

export function androidNetworkPolicy(xmltree, targetSdk) {
  if (!/^\s*E: manifest\b/m.test(xmltree) || !/^\s*E: application\b/m.test(xmltree)) {
    throw Error('Manifeste Android illisible ; politique réseau non vérifiée.');
  }
  // A network-security resource overrides this flag on Android 7+. Fail closed
  // until that newly introduced resource has an explicit policy inspection.
  if (/^\s*A: .*\bnetworkSecurityConfig\b/m.test(xmltree)) {
    throw Error('networkSecurityConfig doit être audité avant de valider cet APK.');
  }
  const flags = [...xmltree.matchAll(/^\s*A: .*\busesCleartextTraffic\b[^=\n]*=([^\n]*)$/gm)];
  if (flags.length > 1 || (flags.length === 1 && !/^(?:false|\(type 0x12\)0x0+)\s*$/i.test(flags[0][1].trim())) ||
      (flags.length === 0 && !(Number(targetSdk) >= 28))) {
    throw Error('APK autorisant le HTTP en clair, ou politique réseau non vérifiable.');
  }
  return { cleartextTraffic: false, policy: flags.length ? 'explicit-false' : 'target-sdk-default' };
}

export function iosToolchainVersions(outputs) {
  const version = (name, expression) => {
    const result = expression.exec(outputs[name])?.[1];
    if (!result) throw Error(`Version ${name} non vérifiable.`);
    return result;
  };
  return {
    xcode: version('xcode', /^Xcode ([\d.]+)$/m),
    xcodeBuild: version('xcode', /^Build version ([a-z0-9]+)$/im),
    simulatorSdk: version('simulatorSdk', /^([\d.]+)$/m),
    cocoaPods: version('cocoaPods', /^([\d.]+)$/m),
    fastlane: version('fastlane', /\bfastlane ([\d.]+)\b/),
    ruby: version('ruby', /^ruby ([\d.]+)\b/m),
  };
}

function androidTools(env = process.env) {
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (!sdk) throw Error('ANDROID_HOME doit désigner le SDK Android local préparé.');
  const versions = readdirSync(join(sdk, 'build-tools')).filter(v => /^\d+\.\d+\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const directory = versions.map(v => join(sdk, 'build-tools', v)).find(p => existsSync(join(p, 'aapt2')) && existsSync(join(p, 'apksigner')));
  if (!directory) throw Error('aapt2 et apksigner sont requis dans ANDROID_HOME/build-tools.');
  return { aapt2: join(directory, 'aapt2'), apksigner: join(directory, 'apksigner') };
}

export async function inspectArtifact({ run, artifact, platform, version, tools, inspector }) {
  const digest = await artifactHash(artifact);
  let metadata;
  if (platform === 'android') {
    const badging = await run(tools.aapt2, ['dump', 'badging', artifact], { capture: true, quiet: true });
    metadata = androidMetadata(badging, version);
    const manifest = await run(tools.aapt2, ['dump', 'xmltree', artifact, '--file', 'AndroidManifest.xml'], { capture: true, quiet: true });
    metadata.network = androidNetworkPolicy(manifest, metadata.targetSdk);
    const signing = await run(tools.apksigner, ['verify', '--print-certs', artifact], { capture: true, quiet: true });
    const certificates = androidSigningCertificates(signing);
    Object.assign(metadata, { signatureVerified: true, certificateSha256: certificates });
  } else {
    metadata = JSON.parse(await run('python3', [inspector, artifact, version], { capture: true, quiet: true }));
  }
  chmodSync(artifact, 0o600);
  return { ...digest, metadata };
}

// Local logs can contain a job payload or signing credentials. Only these fixed
// phase names are allowed out of the subprocess; raw output is never persisted.
const LOCAL_PHASES = new Set(['PREPARE_WORKINGDIR', 'READ_PACKAGE_JSON', 'READ_APP_CONFIG', 'INSTALL_DEPENDENCIES',
  'EAS_BUILD_POST_INSTALL_HOOK', 'EXPO_DOCTOR', 'PREBUILD', 'INSTALL_PODS', 'CONFIGURE_XCODE_PROJECT',
  'PREPARE_CREDENTIALS', 'INJECT_SIGNING_CONFIG', 'RUN_GRADLEW', 'RUN_FASTLANE', 'EAGER_BUNDLE', 'UPLOAD_APPLICATION_ARCHIVE']);
export function safeBuildPhases(chunk) {
  return [...chunk.matchAll(/\[([A-Z_]+)\]/g)].map(match => match[1]).filter(phase => LOCAL_PHASES.has(phase));
}

export function buildEnvironment(source, extra = {}) {
  const env = { ...source, CI: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_DOTENV: '1' };
  for (const key of Object.keys(env)) {
    if (key.startsWith('EXPO_PUBLIC_') || key.startsWith('EAS_') ||
        ['DEBUG', 'EXPO_DEBUG', 'EXPO_CONFIG', '__API_SERVER_URL', 'EXPO_API_URL'].includes(key)) delete env[key];
  }
  // EXPO_TOKEN is intentionally preserved for managed credentials. Never print env.
  return { ...env, ...extra };
}

export function checkFreeSpace(path, platform, stat = statfsSync, constrainedIos = false, androidExecutor = 'local') {
  const disk = stat(path);
  const free = Number(disk.bavail) * Number(disk.bsize);
  const required = (platform === 'android' ? androidExecutor === 'aws' ? 3 : 20 : constrainedIos ? 12 : 15) * 1024 ** 3;
  if (free < required) throw Error(`${platform} : espace libre insuffisant (${(free / 1024 ** 3).toFixed(1)} Gio ; minimum ${required / 1024 ** 3} Gio).`);
  return { freeBytes: free, requiredBytes: required };
}

export async function localBuilds({ run, cwd, commit, platforms, retryFailed, report, persist, now,
  directory, configurationHash, version, previous, inspect, diskBudget, prepare = async () => {}, remoteBuild }) {
  if (!directory || !configurationHash || !version || !inspect) throw Error('Contexte local incomplet.');
  if (previous && (previous.commit !== commit || previous.executor !== 'eas-local' ||
      previous.profile !== 'preview' || previous.configurationHash !== configurationHash)) {
    throw Error('Le rapport local ne correspond pas au commit ou à la configuration vérifiés.');
  }
  report.configurationHash = configurationHash;
  report.builds = structuredClone(previous?.builds ?? {});
  report.attempts = structuredClone(previous?.attempts ?? []);
  const verified = new Set();
  for (const platform of platforms) {
    try {
      let build = report.builds[platform];
      if (build) {
        if (build.commit !== commit || build.platform !== platform || build.profile !== 'preview' ||
            !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(build.attemptId) ||
            build.artifact !== join(directory, platform, build.attemptId, platform === 'android' ? 'app.apk' : 'app.tar.gz')) {
          throw Error('Provenance de l’artefact local incohérente.');
        }
        // A machine crash can bypass EAS/finally cleanup. The validated attempt
        // path is ours; remove only its temporary build tree, never its artifact.
        const abandonedWork = join(dirname(build.artifact), 'work');
        rmSync(abandonedWork, { recursive: true, force: true });
        if (existsSync(abandonedWork)) throw Error('Nettoyage de la tentative précédente non confirmé.');
        if (build.executorHost !== 'ec2') build.temporaryCredentialsRemoved = true;
        if (build.status === 'FINISHED' && build.exitCode === 0 && /^[a-f0-9]{64}$/.test(build.sha256) && build.metadata) {
          try {
            if (build.executorHost === 'ec2' && build.temporaryCredentialsRemoved !== true) throw Error('Nettoyage distant précédent non confirmé.');
            const proof = await inspect(build.artifact, platform);
            if (proof.sha256 !== build.sha256 || proof.bytes !== build.bytes || JSON.stringify(proof.metadata) !== JSON.stringify(build.metadata)) {
              throw Error('SHA-256 ou taille de l’artefact enregistré modifié.');
            }
            Object.assign(build, proof, { status: 'FINISHED', verifiedAt: new Date(now()).toISOString() });
            verified.add(platform); persist();
            console.log(`${platform} : artefact local vérifié, réutilisé (${proof.sha256}).`);
            continue;
          } catch (error) {
            if (!retryFailed) throw Error(`${error.message} Examiner puis utiliser --retry-failed.`);
          }
        } else if (!retryFailed) {
          throw Error('Tentative locale échouée ou interrompue sans succès enregistré. Examiner puis utiliser --retry-failed.');
        }
        report.attempts.push(build);
      }
      const toolchain = await prepare(platform);
      const attemptId = randomUUID();
      const attempt = join(directory, platform, attemptId);
      mkdirSync(attempt, { recursive: true, mode: 0o700 });
      const work = join(attempt, 'work');
      const artifact = join(attempt, platform === 'android' ? 'app.apk' : 'app.tar.gz');
      build = { executor: 'eas-local', executorHost: platform === 'android' && remoteBuild ? 'ec2' : 'local',
        platform, profile: 'preview', commit, attemptId, artifact, toolchain,
        constrainedIos: Boolean(diskBudget?.constrainedIos), diskBudget,
        status: 'RUNNING', startedAt: new Date(now()).toISOString() };
      report.builds[platform] = build; persist();
      console.log(`${platform} : compilation locale, tentative ${attemptId}.`);
      try {
        if (platform === 'android' && remoteBuild) {
          build.temporaryCredentialsRemoved = false; persist();
          Object.assign(build, await remoteBuild({ artifact, attemptId }));
          if (build.temporaryCredentialsRemoved !== true) throw Error('Nettoyage des credentials AWS non confirmé.');
        } else {
          await run('npx', [...EAS, 'build', '--local', '--platform', platform, '--profile', 'preview',
            '--non-interactive', '--freeze-credentials', '--output', artifact], {
            cwd: join(cwd, 'apps/mobile'), quiet: true, localProgress: platform,
            env: { EAS_LOCAL_BUILD_WORKINGDIR: work, EAS_LOCAL_BUILD_ARTIFACTS_DIR: attempt },
          });
        }
        // Recovery needs the complete FINISHED proof (including digest/manifest),
        // not just an output file or even a zero exit observed before a crash.
        Object.assign(build, { status: 'BUILT', exitCode: 0, completedAt: new Date(now()).toISOString() }); persist();
        Object.assign(build, await inspect(artifact, platform), { status: 'FINISHED', verifiedAt: new Date(now()).toISOString() });
        verified.add(platform); persist();
      } catch (error) {
        build.status = 'ERRORED'; build.error = error.message;
        if (build.executorHost === 'ec2') build.gradleFailures = safeGradleFailures(error.gradleFailures);
        persist(); throw error;
      } finally {
        // EAS normally removes this directory; also clean on failure/interruption.
        // It may temporarily contain signing credentials, so never retain it as logs.
        try {
          rmSync(work, { recursive: true, force: true });
          if (existsSync(work)) throw Error('Répertoire temporaire encore présent.');
          if (build.executorHost !== 'ec2') build.temporaryCredentialsRemoved = true;
          persist();
        } catch {
          build.status = 'ERRORED'; build.error = 'Nettoyage des fichiers temporaires non confirmé.'; persist();
          throw Error(build.error);
        }
      }
    } catch (error) { report.errors.push(`${platform} : ${error.message}`); persist(); }
  }
  if (report.errors.length || platforms.some(p => !verified.has(p))) throw Error(`Build local incomplet. ${report.errors.join(' ')}`);
  for (const platform of ['android', 'ios'].filter(p => !platforms.includes(p))) {
    const build = report.builds[platform];
    if (!build) continue;
    if (build.status === 'FINISHED' && build.exitCode === 0 && build.commit === commit && build.platform === platform &&
        build.profile === 'preview' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(build.attemptId) &&
        build.artifact === join(directory, platform, build.attemptId, platform === 'android' ? 'app.apk' : 'app.tar.gz')) {
      const abandonedWork = join(dirname(build.artifact), 'work');
      rmSync(abandonedWork, { recursive: true, force: true });
      if (existsSync(abandonedWork)) throw Error('Nettoyage de la tentative précédente non confirmé.');
      if (build.executorHost === 'ec2' && build.temporaryCredentialsRemoved !== true) throw Error('Nettoyage distant précédent non confirmé.');
      build.temporaryCredentialsRemoved = true;
      const proof = await inspect(build.artifact, platform);
      if (proof.sha256 !== build.sha256 || proof.bytes !== build.bytes || JSON.stringify(proof.metadata) !== JSON.stringify(build.metadata)) {
        throw Error(`${platform} : artefact non sélectionné modifié ; reprendre explicitement cette plateforme.`);
      }
      verified.add(platform);
    }
  }
  report.status = verified.size === 2 ? 'finished' : 'partial'; persist();
}

export async function pipeline({ run, cwd, commit, checkOnly, retryFailed, save, pause, now = Date.now,
  mode = 'local', platform = 'all', ref = 'v3/base', candidate = false, local }) {
  const platforms = platform === 'all' ? ['android', 'ios'] : [platform];
  const previous = mode === 'local' && !checkOnly ? local?.previous : undefined;
  if (previous && (previous.commit !== commit || previous.executor !== 'eas-local' ||
      previous.profile !== 'preview' || previous.configurationHash !== local.configurationHash)) {
    throw Error('Le rapport local ne correspond pas au commit ou à la configuration vérifiés.');
  }
  const report = { integrationBranch: 'v3/base', ref, candidate, executor: mode === 'local' ? 'eas-local' : 'eas-cloud',
    requestedPlatforms: platforms, commit, profile: 'preview', startedAt: new Date(now()).toISOString(), validation: [],
    builds: structuredClone(previous?.builds ?? {}), attempts: structuredClone(previous?.attempts ?? []), errors: [],
    ...(mode === 'local' && local ? { configurationHash: local.configurationHash, diskBudget: local.diskBudget } : {}) };
  const persist = () => save(report);
  const mobile = join(cwd, 'apps/mobile');
  const eas = async (...args) => JSON.parse(await run('npx', [...EAS, ...args, '--json'], { cwd: mobile, capture: true }));
  try {
    persist();
    if (mode === 'local' && !checkOnly) await local?.preflight?.();
    await run('corepack', ['pnpm', 'install', '--frozen-lockfile'], { cwd });
    for (const script of ['lint', 'typecheck', 'test']) {
      await run('corepack', ['pnpm', 'run', script], { cwd });
      report.validation.push(script); persist();
    }
    const head = await run('git', ['rev-parse', 'HEAD'], { cwd, capture: true });
    if (head !== commit) throw Error('Le checkout ne correspond pas au commit GitHub demandé.');
    // A validator must not silently change the sources sent to EAS.
    const changes = await run('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd, capture: true });
    if (changes.trim()) throw Error('Les contrôles ont modifié le checkout ; aucun build lancé.');
    if (checkOnly) { report.status = 'validated'; persist(); return report; }

    if (mode === 'local') {
      await localBuilds({ run, cwd, commit, platforms, retryFailed, report, persist, now, ...local });
      return report;
    }

    // Cloud remains an explicit opt-in; it never runs as fallback from local.
    for (const platform of platforms) {
      try {
        const list = await eas('build:list', '--platform', platform, '--build-profile', 'preview',
          '--git-commit-hash', commit, '--limit', '50', '--non-interactive');
        let build = selectBuild(list, platform, commit, retryFailed);
        if (!build) {
          const created = await eas('build', '--platform', platform, '--profile', 'preview',
            '--non-interactive', '--no-wait', '--message', `${ref} ${commit}`);
          build = selectBuild(created, platform, commit, true);
          if (!build) throw Error(`${platform} : EAS n’a pas renvoyé le build attendu ; vérifier EAS avant toute relance.`);
        }
        report.builds[platform] = summary(build); persist();
        console.log(`${platform} : ${report.builds[platform].page}`);
      } catch (error) { report.errors.push(`${platform} : ${error.message}`); persist(); }
    }
    const deadline = now() + 180 * 60_000;
    while (Object.values(report.builds).some(b => ACTIVE.has(b.status))) {
      if (now() >= deadline) throw Error('Attente de 180 minutes dépassée. Les builds EAS continuent ; relancer ce script pour reprendre leur suivi.');
      await pause();
      for (const [platform, build] of Object.entries(report.builds)) {
        if (!ACTIVE.has(build.status)) continue;
        const current = await eas('build:view', build.id);
        assertCloudProject(current);
        if (current.gitCommitHash !== commit || current.platform?.toLowerCase() !== platform ||
            current.buildProfile !== 'preview' || (platform === 'ios' && current.isForIosSimulator !== true)) {
          throw Error('Le build EAS ne correspond pas au commit, profil ou simulateur suivi.');
        }
        report.builds[platform] = summary(current); persist();
        console.log(`${platform} : ${current.status}`);
      }
    }
    const successful = platforms.every(p => report.builds[p]?.status === 'FINISHED' && report.builds[p]?.download);
    if (!successful || report.errors.length) throw Error(`Build incomplet. ${report.errors.join(' ')} Consulter le rapport et EAS.`);
    report.status = platforms.length === 2 ? 'finished' : 'partial'; persist();
    for (const [platform, build] of Object.entries(report.builds)) console.log(`${platform} : ${build.download}`);
    return report;
  } catch (error) {
    report.status = 'failed'; report.error = error.message; persist(); throw error;
  }
}

export function createRunner({ repo, abort, sourceEnv = process.env, diskStat = statfsSync, diskInterval = 5_000,
  diskPaths = () => [], onDiskSample = () => {}, minimumFreeBytes = () => 4 * 1024 ** 3 }) {
  return (command, commandArgs, { cwd = repo, capture = false, cleanup = false, quiet = false,
    env: additions = {}, localProgress } = {}) => new Promise((res, rej) => {
    if (!capture && !quiet) console.log(`> ${command} ${commandArgs.join(' ')}`);
    if (!cleanup && abort.signal.aborted) { rej(Error('Exécution interrompue.')); return; }
    const watched = cleanup ? [] : [...new Set([...diskPaths(), ...(localProgress ? [cwd, additions.EAS_LOCAL_BUILD_ARTIFACTS_DIR] : [])])];
    const sampleDisks = () => {
      for (const path of watched) {
        const disk = diskStat(path);
        const free = Number(disk.bavail) * Number(disk.bsize);
        if (!Number.isFinite(free)) throw Error('Contrôle disque impossible.');
        onDiskSample(path, free);
        if (free < minimumFreeBytes()) throw Error('Réserve disque insuffisante.');
      }
    };
    try { sampleDisks(); }
    catch { rej(Error(`Exécution arrêtée : espace libre sous ${minimumFreeBytes() / 1024 ** 3} Gio ou contrôle disque impossible.`)); return; }
    const child = spawn(command, commandArgs, { cwd, env: buildEnvironment(sourceEnv, additions),
      detached: true, stdio: ['ignore', capture || quiet ? 'pipe' : 'inherit', quiet ? 'pipe' : 'inherit'] });
    let output = '', phase = 'PREPARATION', interrupted = false, force, diskFailure = false;
    const terminate = () => {
      interrupted = true;
      try { process.kill(-child.pid, 'SIGINT'); } catch { /* already exited */ }
      force = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ } }, 10_000);
      force.unref();
    };
    if (!cleanup) abort.signal.addEventListener('abort', terminate, { once: true });
    const consume = data => { for (const value of safeBuildPhases(data.toString())) phase = value; };
    if (capture) child.stdout.on('data', data => { output += data; });
    else if (quiet) child.stdout.on('data', consume);
    if (quiet) child.stderr.on('data', consume);
    const diskGuard = watched.length && setInterval(() => {
      try { sampleDisks(); }
      catch { if (!interrupted) { diskFailure = true; terminate(); } }
    }, diskInterval);
    const progress = localProgress && setInterval(() => console.log(`${localProgress} : compilation locale en cours (${phase}).`), 30_000);
    const finish = () => {
      clearTimeout(force); if (progress) clearInterval(progress); if (diskGuard) clearInterval(diskGuard);
      abort.signal.removeEventListener('abort', terminate);
    };
    child.on('error', () => { finish(); rej(Error(`Impossible de démarrer ${command}. Vérifier les outils locaux.`)); });
    child.on('close', code => {
      // On interruption, terminate descendants before deleting temporary credentials.
      if (interrupted) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* no descendants */ } }
      finish();
      if (code === 0 && !interrupted) res(output.trim());
      else rej(Error(`${localProgress ? `Build local ${localProgress} (${phase})` : `${command} ${commandArgs[0]}`} a échoué (code ${code}${diskFailure ? `, espace libre sous ${minimumFreeBytes() / 1024 ** 3} Gio ou contrôle disque impossible` : interrupted ? ', interrompu' : ''}).`));
    });
  });
}

export async function main(args = process.argv.slice(2)) {
  const opts = options(args);
  if (opts.help) {
    console.log('node scripts/build-integration.mjs [--mode local|cloud] [--platform all|android|ios] [--commit SHA] [--retry-failed]\nnode scripts/build-integration.mjs --candidate --ref codex/v3-PARCOURS --commit SHA [--platform ios --constrained-ios]\nnode scripts/build-integration.mjs --platform android --android-executor aws\nnode scripts/build-integration.mjs --check-only [--ref BRANCHE] [--commit SHA]\nValide le SHA GitHub exact puis compile localement par défaut, Android puis iOS.');
    return;
  }
  if (Number(process.versions.node.split('.')[0]) !== 22) throw Error('Utiliser Node.js 22, comme .nvmrc.');
  const abort = new AbortController();
  const interrupt = () => abort.abort();
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  process.umask(0o077);
  let watchedPaths = [], diskBudget, currentReport, saveReport;
  const recordDiskSample = (path, freeBytes) => {
    if (!diskBudget) return;
    const previous = diskBudget.minimumObservedFreeBytesByPath[path];
    diskBudget.minimumObservedFreeBytesByPath[path] = Math.min(previous ?? Infinity, freeBytes);
    diskBudget.lastSampleAt = new Date().toISOString();
    if (currentReport && saveReport) saveReport(currentReport);
  };
  const run = createRunner({ repo, abort, diskPaths: () => watchedPaths, onDiskSample: recordDiskSample,
    minimumFreeBytes: () => diskBudget?.stopBelowFreeBytes ?? 4 * 1024 ** 3 });
  let temp, lock, acquired = false;
  try {
    const remote = await run('git', ['remote', 'get-url', 'origin'], { capture: true });
    if (!/^(https:\/\/github\.com\/|git@github\.com:)edm-r\/Unsaid(?:\.git)?$/.test(remote)) throw Error('origin doit pointer vers GitHub edm-r/Unsaid.');
    await run('git', ['check-ref-format', `refs/heads/${opts.ref}`], { capture: true });
    const common = resolve(repo, await run('git', ['rev-parse', '--git-common-dir'], { capture: true }));
    lock = join(common, 'unsaid-build-integration.lock');
    try { closeSync(openSync(lock, 'wx')); acquired = true; writeFileSync(lock, String(process.pid)); }
    catch { throw Error(`Une exécution est déjà active, ou son verrou subsiste : ${lock}. Vérifier le PID avant de retirer un verrou abandonné.`); }
    await run('git', ['fetch', 'origin', `+refs/heads/${opts.ref}:refs/remotes/origin/${opts.ref}`]);
    const remoteCommit = await run('git', ['rev-parse', `refs/remotes/origin/${opts.ref}^{commit}`], { capture: true });
    const commit = opts.commit ?? remoteCommit;
    await run('git', ['merge-base', '--is-ancestor', commit, remoteCommit], { capture: true });
    const reports = join(common, 'unsaid-builds', commit); mkdirSync(reports, { recursive: true, mode: 0o700 });
    const reportFile = join(reports, opts['check-only'] ? 'validation.json' : opts.mode === 'local' ? 'builds-local.json' : opts.candidate ? 'candidate-builds-cloud.json' : 'builds.json');
    console.log(`Commit GitHub : ${commit}\nRapport : ${reportFile}`);
    temp = mkdtempSync(join(tmpdir(), 'unsaid-v3-'));
    const checkout = join(temp, 'checkout');
    await run('git', ['worktree', 'add', '--detach', checkout, commit]);
    const app = JSON.parse(readFileSync(join(checkout, 'apps/mobile/app.json')));
    const eas = JSON.parse(readFileSync(join(checkout, 'apps/mobile/eas.json')));
    const workspace = JSON.parse(readFileSync(join(checkout, 'package.json')));
    checkConfiguration(app, eas);
    const directory = join(reports, 'local');
    if (opts.mode === 'local' && !opts['check-only']) {
      // Watch source/install, artifact/native work, temporary and user cache
      // locations even when an operator places them on separate volumes.
      watchedPaths = [...new Set([checkout, reports, tmpdir(), homedir(),
        ...['GRADLE_USER_HOME', 'CP_HOME_DIR', 'PNPM_HOME'].map(key => process.env[key]).filter(path => path && existsSync(path))])];
      diskBudget = {
        constrainedIos: opts['constrained-ios'],
        initialRequiredFreeBytes: { android: (opts['android-executor'] === 'aws' ? 3 : 20) * 1024 ** 3, ios: (opts['constrained-ios'] ? 12 : 15) * 1024 ** 3 },
        stopBelowFreeBytes: (opts['android-executor'] === 'aws' && opts.platform === 'android' ? 1.5 : 4) * 1024 ** 3, sampleIntervalMs: 5_000,
        minimumObservedFreeBytesByPath: {},
      };
    }
    let tools;
    const androidRemote = opts['android-executor'] === 'aws' ? remoteAndroid({ cwd: checkout, commit, run, signal: abort.signal,
      onPhase: phase => console.log(`android EC2 : ${phase}`) }) : undefined;
    const local = {
      directory, version: app.expo.version, diskBudget,
      configurationHash: createHash('sha256').update(JSON.stringify({ app, eas })).digest('hex'),
      previous: opts.mode === 'local' && !opts['check-only'] && existsSync(reportFile) ? JSON.parse(readFileSync(reportFile)) : undefined,
      preflight: async () => {
        // Avoid spending disk on installation when a new build cannot fit.
        // Reused artifacts still undergo every source check and native inspection.
        for (const platform of opts.platform === 'all' ? ['android', 'ios'] : [opts.platform]) {
          if (opts['constrained-ios'] || local.previous?.builds?.[platform]?.status !== 'FINISHED') {
            for (const path of watchedPaths) {
              const disk = statfsSync(path);
              recordDiskSample(path, Number(disk.bavail) * Number(disk.bsize));
              checkFreeSpace(path, platform, () => disk, opts['constrained-ios'], opts['android-executor']);
            }
          }
        }
        // EAS invokes pnpm directly, even though our source checks use Corepack.
        local.pnpmVersion = await checkPnpm({ run, cwd: checkout, packageManager: workspace.packageManager });
        if (androidRemote) {
          tools = androidTools();
          await androidRemote.preflight();
        }
      },
      inspect: async (artifact, platform) => {
        const proof = await inspectArtifact({ run, artifact, platform, version: app.expo.version,
          tools: platform === 'android' ? tools ??= androidTools() : undefined, inspector: join(repo, 'scripts/inspect-ios-artifact.py') });
        if (platform === 'android' && (proof.metadata.certificateSha256.length !== 1 || proof.metadata.certificateSha256[0] !== ANDROID_SIGNER)) {
          throw Error('Le certificat APK diffère de la signature existante vérifiée.');
        }
        return proof;
      },
      remoteBuild: androidRemote?.build,
      prepare: async platform => {
        // The constrained budget already includes installation; do not demand
        // the initial 12 GiB again after consuming it. The 4 GiB guard stays on.
        if (platform === 'android' && androidRemote) return androidRemote.prepare();
        if (!opts['constrained-ios']) for (const path of watchedPaths) checkFreeSpace(path, platform);
        const easVersion = await run('npx', [...EAS, '--version'], { cwd: join(checkout, 'apps/mobile'), capture: true, quiet: true });
        const cliVersion = /eas-cli\/([\d.]+)/.exec(easVersion)?.[1];
        if (!cliVersion) throw Error('Impossible de vérifier la version EAS CLI.');
        if (platform === 'android') { tools = androidTools(); return { node: process.versions.node, pnpm: local.pnpmVersion, easCli: cliVersion, buildTools: dirname(tools.aapt2).split('/').at(-1) }; }
        else {
          if (process.platform !== 'darwin') throw Error('Le build iOS local exige macOS et Xcode.');
          const outputs = {};
          for (const [key, command, args] of [['xcode', 'xcodebuild', ['-version']], ['simulatorSdk', 'xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version']],
            ['cocoaPods', 'pod', ['--version']], ['fastlane', 'fastlane', ['--version']], ['ruby', 'ruby', ['--version']]]) {
            outputs[key] = await run(command, args, { capture: true, quiet: true });
          }
          return { node: process.versions.node, pnpm: local.pnpmVersion, easCli: cliVersion, ...iosToolchainVersions(outputs) };
        }
      },
    };
    saveReport = report => {
      currentReport = report;
      writeFileSync(`${reportFile}.tmp`, JSON.stringify(report, null, 2), { mode: 0o600 });
      renameSync(`${reportFile}.tmp`, reportFile);
    };
    await pipeline({ run, cwd: checkout, commit, checkOnly: opts['check-only'], retryFailed: opts['retry-failed'],
      mode: opts.mode, platform: opts.platform, ref: opts.ref, candidate: opts.candidate, local,
      save: saveReport,
      pause: () => sleep(30_000, undefined, { signal: abort.signal }),
    });
    console.log(`Terminé. Rapport : ${reportFile}`);
  } finally {
    if (temp) {
      try { await run('git', ['worktree', 'remove', '--force', join(temp, 'checkout')], { cleanup: true }); rmSync(temp, { recursive: true, force: true }); }
      catch { console.error(`Nettoyage à terminer : ${temp}`); }
    }
    if (acquired) rmSync(lock, { force: true });
    process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', interrupt);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
