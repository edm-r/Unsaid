import assert from 'node:assert/strict';
import { test } from 'node:test';
import { constants } from 'node:fs';
import { SDK_PACKAGES, verifyAndroidSdk } from '../infrastructure/android-build/sdk-preflight.mjs';

function installedSdk() {
  const files = new Map();
  for (const id of SDK_PACKAGES) {
    const directory = '/opt/android/' + id.replace(';', '/');
    files.set(directory + '/source.properties', id.startsWith('platforms;') ? 'AndroidVersion.ApiLevel=37.0\n' : 'Pkg.Revision = ' + id.split(';')[1] + '\n');
    files.set(directory + '/package.xml', '<repository><localPackage path="' + id + '"/></repository>');
    const paths = id.startsWith('platforms;') ? ['android.jar'] : id.startsWith('build-tools;') ? ['aapt2', 'zipalign', 'd8', 'apksigner', 'lib/d8.jar'] : [];
    for (const path of paths) files.set(directory + '/' + path, '');
  }
  const read = path => { if (!files.has(path)) throw Error('ENOENT'); return files.get(path); };
  const access = (path, mode) => { assert.equal(mode & constants.W_OK, 0); read(path); };
  return { files, read, access };
}

test('app37 and AGP libraries36 are both required; a newer installed revision cannot replace the library default', () => {
  const sdk = installedSdk();
  const proof = verifyAndroidSdk(sdk);
  assert.equal(proof.buildTools, '37.0.0');
  assert.equal(proof.libraryBuildTools, '36.0.0');
  assert.deepEqual(proof.sdkPackages, SDK_PACKAGES);
  sdk.files.delete('/opt/android/build-tools/36.0.0/source.properties');
  assert.throws(() => verifyAndroidSdk(sdk), /ENOENT/);
});

test('SDK preflight rejects mismatched metadata and an incomplete tool installation, without requiring SDK write access', () => {
  for (const corrupt of [
    files => files.set('/opt/android/build-tools/36.0.0/source.properties', 'Pkg.Revision=37.0.0'),
    files => files.set('/opt/android/platforms/android-37.0/source.properties', 'AndroidVersion.ApiLevel=36'),
    files => files.set('/opt/android/cmake/3.30.5/package.xml', '<localPackage path="cmake;3.22.1"/>'),
    files => files.delete('/opt/android/build-tools/36.0.0/lib/d8.jar'),
    files => files.delete('/opt/android/platforms/android-37.0/android.jar'),
  ]) {
    const sdk = installedSdk(); corrupt(sdk.files);
    assert.throws(() => verifyAndroidSdk(sdk));
  }
});
