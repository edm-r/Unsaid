import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const directory = mkdtempSync(join(tmpdir(), 'unsaid-ninja-argv-'));
copyFileSync(new URL('../infrastructure/android-build/ninja-single.sh', import.meta.url), join(directory, 'ninja'));
// A real child process records argv, without starting Ninja, CMake or a build.
writeFileSync(join(directory, 'ninja.real'), `#!${process.execPath}\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o700 });
after(() => rmSync(directory, { recursive: true, force: true }));

function invoke(args) {
  return spawnSync('/bin/bash', [join(directory, 'ninja'), ...args], { encoding: 'utf8', timeout: 5000 });
}

test('Ninja subtools retain their original arguments and receive no injected job option', () => {
  for (const args of [
    ['-t', 'restat', 'build.ninja'],
    ['-C', 'build directory', '-j8', '-t', 'compdb', '-j-tool-argument'],
    ['-tcompdb', '-x', '--', '-j8'],
    ['--tool', 'restat', '-j-tool-argument'],
    ['--tool=restat', 'build.ninja'],
  ]) {
    const result = invoke(args);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), args);
  }
});

test('Ninja builds use one global job while preserving targets after --', () => {
  for (const [args, expected] of [
    [[], ['-j1']],
    [['-j', '24', '-C', 'build directory', 'worklets'], ['-j1', '-C', 'build directory', 'worklets']],
    [['-j64', '--jobs=0', '--jobs', '8', '-v'], ['-j1', '-v']],
    [['-j12', '--', '-j-target', '--tool=target'], ['-j1', '--', '-j-target', '--tool=target']],
    [['-f', '-j-manifest', '-C', '--tool', '-j2', 'target'], ['-j1', '-f', '-j-manifest', '-C', '--tool', 'target']],
  ]) {
    const result = invoke(args);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), expected);
  }
});

test('an incomplete job option remains an error instead of silently starting a build', () => {
  for (const args of [['-j'], ['--jobs']]) {
    const result = invoke(args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
  }
});
