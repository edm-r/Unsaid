#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const PROJECT_ID = '7fcb10f9-54c9-4551-9f77-5f3d1f7d3d2b';
const ACTIVE = new Set(['NEW', 'IN_QUEUE', 'IN_PROGRESS', 'PENDING_CANCEL']);
const EAS = ['--yes', 'eas-cli@latest'];

export function options(args) {
  const { values } = parseArgs({ args, options: {
    'check-only': { type: 'boolean', default: false },
    ref: { type: 'string', default: 'v3/base' },
    commit: { type: 'string' },
    'retry-failed': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  } });
  if (!values['check-only'] && values.ref !== 'v3/base') throw Error('Les builds sont réservés à v3/base. Utiliser --check-only pour vérifier une branche.');
  if (values.commit && !/^[a-f0-9]{40}$/.test(values.commit)) throw Error('--commit exige un SHA complet (40 caractères).');
  return values;
}

export function checkConfiguration(app, eas) {
  const preview = eas.build?.preview;
  if (app.expo?.owner !== 'merh' || app.expo?.slug !== 'Unsaid' ||
      app.expo?.extra?.eas?.projectId !== PROJECT_ID ||
      app.expo?.android?.package !== 'com.merh.unsaid' ||
      app.expo?.ios?.bundleIdentifier !== 'com.merh.unsaid' ||
      preview?.android?.buildType !== 'apk' || preview?.ios?.simulator !== true ||
      preview?.distribution !== 'internal') {
    throw Error('Configuration attendue : @merh/Unsaid, preview APK + iOS Simulator.');
  }
}

export function selectBuild(builds, platform, commit, retryFailed) {
  const matches = builds.filter(b => b.gitCommitHash === commit && b.buildProfile === 'preview' &&
    b.platform?.toLowerCase() === platform);
  if (platform === 'ios' && matches.some(b => b.isForIosSimulator !== true)) throw Error('Le build iOS trouvé n’est pas un build simulateur.');
  const reusable = matches.find(b => b.status === 'FINISHED' || ACTIVE.has(b.status));
  if (reusable) return reusable;
  if (matches.length && !retryFailed) throw Error(`${platform} : build précédent en échec/annulé. Examiner EAS puis utiliser --retry-failed.`);
  return null;
}

function summary(build) {
  return {
    id: build.id, platform: build.platform, status: build.status,
    commit: build.gitCommitHash,
    page: `https://expo.dev/accounts/merh/projects/Unsaid/builds/${build.id}`,
    download: build.artifacts?.buildUrl ?? null,
  };
}

export async function pipeline({ run, cwd, commit, checkOnly, retryFailed, save, pause, now = Date.now }) {
  const report = { integrationBranch: 'v3/base', commit, profile: 'preview', startedAt: new Date(now()).toISOString(), validation: [], builds: {}, errors: [] };
  const persist = () => save(report);
  const mobile = join(cwd, 'apps/mobile');
  const eas = async (...args) => JSON.parse(await run('npx', [...EAS, ...args, '--json'], { cwd: mobile, capture: true }));
  try {
    await run('corepack', ['pnpm', 'install', '--frozen-lockfile'], { cwd });
    for (const script of ['lint', 'typecheck', 'test']) {
      await run('corepack', ['pnpm', 'run', script], { cwd });
      report.validation.push(script); persist();
    }
    // A validator must not silently change the sources sent to EAS.
    const changes = await run('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd, capture: true });
    if (changes.trim()) throw Error('Les contrôles ont modifié le checkout ; aucun build lancé.');
    if (checkOnly) { report.status = 'validated'; persist(); return report; }

    // Submit/recover each platform independently, as in the Actions matrix.
    for (const platform of ['android', 'ios']) {
      try {
        const list = await eas('build:list', '--platform', platform, '--build-profile', 'preview',
          '--git-commit-hash', commit, '--limit', '50', '--non-interactive');
        let build = selectBuild(list, platform, commit, retryFailed);
        if (!build) {
          const created = await eas('build', '--platform', platform, '--profile', 'preview',
            '--non-interactive', '--no-wait', '--message', `v3/base ${commit}`);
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
        if (current.gitCommitHash !== commit || current.platform?.toLowerCase() !== platform ||
            current.buildProfile !== 'preview' || (platform === 'ios' && current.isForIosSimulator !== true)) {
          throw Error('Le build EAS ne correspond pas au commit, profil ou simulateur suivi.');
        }
        report.builds[platform] = summary(current); persist();
        console.log(`${platform} : ${current.status}`);
      }
    }
    const successful = ['android', 'ios'].every(p => report.builds[p]?.status === 'FINISHED' && report.builds[p]?.download);
    if (!successful || report.errors.length) throw Error(`Build incomplet. ${report.errors.join(' ')} Consulter le rapport et EAS.`);
    report.status = 'finished'; persist();
    for (const [platform, build] of Object.entries(report.builds)) console.log(`${platform} : ${build.download}`);
    return report;
  } catch (error) {
    report.status = 'failed'; report.error = error.message; persist(); throw error;
  }
}

export async function main(args = process.argv.slice(2)) {
  const opts = options(args);
  if (opts.help) {
    console.log('node scripts/build-integration.mjs [--commit SHA] [--retry-failed]\nnode scripts/build-integration.mjs --check-only [--ref BRANCHE] [--commit SHA]\nRécupère GitHub dans un checkout temporaire, valide puis construit sur EAS.');
    return;
  }
  if (Number(process.versions.node.split('.')[0]) !== 22) throw Error('Utiliser Node.js 22, comme .nvmrc.');
  const abort = new AbortController();
  const interrupt = () => abort.abort();
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const run = (command, commandArgs, { cwd = repo, capture = false, cleanup = false } = {}) => new Promise((res, rej) => {
    if (!capture) console.log(`> ${command} ${commandArgs.join(' ')}`);
    const env = { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' };
    // Never allow caller overrides to replace the verified Git commit or mobile build configuration.
    for (const key of ['EAS_NO_VCS', 'EAS_PROJECT_ROOT', 'EAS_BUILD_GIT_COMMIT_HASH', 'EXPO_PUBLIC_REVIEW']) delete env[key];
    for (const key of Object.keys(env)) if (key.startsWith('EXPO_PUBLIC_')) delete env[key];
    const child = spawn(command, commandArgs, { cwd, env, stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'], signal: cleanup ? undefined : abort.signal });
    let output = '';
    if (capture) child.stdout.on('data', data => { output += data; });
    child.on('error', rej);
    child.on('close', code => code === 0 ? res(output.trim()) : rej(Error(`${command} ${commandArgs[0]} a échoué (code ${code}).`)));
  });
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
    const reports = join(common, 'unsaid-builds', commit); mkdirSync(reports, { recursive: true });
    const reportFile = join(reports, opts['check-only'] ? 'validation.json' : 'builds.json');
    console.log(`Commit GitHub : ${commit}\nRapport : ${reportFile}`);
    temp = mkdtempSync(join(tmpdir(), 'unsaid-v3-'));
    const checkout = join(temp, 'checkout');
    await run('git', ['worktree', 'add', '--detach', checkout, commit]);
    checkConfiguration(JSON.parse(readFileSync(join(checkout, 'apps/mobile/app.json'))), JSON.parse(readFileSync(join(checkout, 'apps/mobile/eas.json'))));
    await pipeline({ run, cwd: checkout, commit, checkOnly: opts['check-only'], retryFailed: opts['retry-failed'],
      save: report => { writeFileSync(`${reportFile}.tmp`, JSON.stringify(report, null, 2)); renameSync(`${reportFile}.tmp`, reportFile); },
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
