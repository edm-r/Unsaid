#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINNED_CERTIFICATE_SHA256 as cert, verifyPrintedSigner } from './certificate.mjs';

const source = dirname(fileURLToPath(import.meta.url));
const repo = resolve(source, '../../..');
const sdk = process.env.ANDROID_HOME;
const java = process.env.JAVA_HOME;
const options = process.argv.slice(2);
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const need = (condition, message) => { if (!condition) throw new Error(message); };
const argument = (name) => { const index = options.indexOf(name); return index < 0 ? undefined : options[index + 1]; };

try {
  need(Number(process.versions.node.split('.')[0]) === 22, 'Use Node 22.');
  need(sdk && java, 'Source the prepared toolchain env.sh (ANDROID_HOME and JAVA_HOME).');
  const tools = join(sdk, 'build-tools/37.0.0');
  if (options[0] === '--verify-signed' && options.length === 4 && options[2] === '--target-apk') {
    for (const [file, expected] of [[options[1], 'com.merh.unsaid.protection.harness'], [options[3], 'com.merh.unsaid']]) {
      const badging = run(join(tools, 'aapt2'), ['dump', 'badging', resolve(file)]);
      need(badging.match(/^package: name='([^']+)'/m)?.[1] === expected, 'APK package mismatch.');
      verifyPrintedSigner(run(join(tools, 'apksigner'), ['verify', '--print-certs', resolve(file)]));
      console.log(JSON.stringify({ package: expected, sha256: sha(file), signerSha256: cert }));
    }
    console.log('Both signatures verified. Manual installation may now follow the README.');
  } else {
    need((options.length === 2 || (options.length === 4 && options[2] === '--android-jar')) && options[0] === '--out' && argument('--out'), 'Usage: build.mjs --out <new external directory> [--android-jar <SDK37 android.jar>] | --verify-signed <harness.apk> --target-apk <release.apk>');
    const output = resolve(argument('--out'));
    const rel = relative(repo, output);
    need(rel.startsWith('../') && !existsSync(output), 'Output must be a new directory outside the repository.');
    const android = argument('--android-jar') ? resolve(argument('--android-jar'))
      : ['android-37.0', 'android-37'].map((platform) => join(sdk, 'platforms', platform, 'android.jar')).find(existsSync);
    need(android, 'SDK 37 android.jar is absent: pass --android-jar explicitly or prepare platforms/android-37.0 (then android-37).');
    for (const file of [android, join(java, 'bin/javac'), ...['aapt2', 'd8', 'zipalign'].map((name) => join(tools, name))]) need(existsSync(file), 'Prepared JDK 17 / Android SDK 37 is incomplete; no toolchain will be downloaded.');
    need(run(join(java, 'bin/javac'), ['-version']).trim().startsWith('javac 17.'), 'Use JDK 17.');
    mkdirSync(output, { mode: 0o700 });
    const classes = join(output, 'classes'), dex = join(output, 'dex');
    mkdirSync(classes); mkdirSync(dex);
    run(join(java, 'bin/javac'), ['-J-Xmx256m', '--release', '8', '-classpath', android, '-d', classes, join(source, 'PrivacyInstrumentation.java')]);
    const classFiles = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? classFiles(join(directory, entry.name)) : [join(directory, entry.name)]);
    run(join(tools, 'd8'), ['-JXmx256M', '--min-api', '29', '--lib', android, '--output', dex, ...classFiles(classes)]);
    const raw = join(output, 'resources.apk'), apk = join(output, 'privacy-harness-unsigned.apk');
    run(join(tools, 'aapt2'), ['link', '--manifest', join(source, 'AndroidManifest.xml'), '-I', android, '-o', raw]);
    run(join(java, 'bin/jar'), ['-J-Xmx256m', 'uf', raw, '-C', dex, 'classes.dex']);
    run(join(tools, 'zipalign'), ['-p', '-f', '4', raw, apk]);
    const sourceHashes = Object.fromEntries(['AndroidManifest.xml', 'PrivacyInstrumentation.java', 'build.mjs', 'certificate.mjs'].map((name) => [name, sha(join(source, name))]));
    const report = { schemaVersion: 1, unsigned: true, createdAt: new Date().toISOString(), gitRevision: run('git', ['-C', repo, 'rev-parse', 'HEAD']).trim(), sourceHashes, apkSha256: sha(apk), androidJarSha256: sha(android), sdk: 37, buildTools: '37.0.0', javaHeapMiB: 256 };
    writeFileSync(join(output, 'compile-receipt.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ unsignedApk: apk, sha256: report.apkSha256, signed: false }));
  }
} catch (error) {
  // External tool stderr is deliberately not copied: only compile diagnostics are useful locally.
  console.error(error.status === undefined ? error.message : `Tool failed (exit ${error.status}); inspect locally without forwarding app data or credentials.`);
  if (error.status !== undefined && options[0] === '--out') console.error(String(error.stderr ?? '').slice(0, 6000));
  process.exitCode = 1;
}
