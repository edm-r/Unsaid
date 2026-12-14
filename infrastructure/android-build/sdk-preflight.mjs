import { accessSync, constants, readFileSync } from 'node:fs';

// Expo58 sets 37.0.0 on :app. AGP9.2.1's unconfigured libraries keep its
// default 36.0.0; a newer installed revision does not satisfy that exact lookup.
export const SDK_PACKAGES = Object.freeze([
  'build-tools;36.0.0', 'build-tools;37.0.0', 'platforms;android-37.0',
  'ndk;27.1.12297006', 'cmake;3.30.5',
]);

export function verifyAndroidSdk({ read = readFileSync, access = accessSync } = {}) {
  const property = (text, key) => text.split(/\r?\n/).map(line => line.split('=').map(part => part.trim()))
    .find(parts => parts[0] === key)?.[1];
  for (const id of SDK_PACKAGES) {
    const directory = '/opt/android/' + id.replace(';', '/');
    const properties = read(directory + '/source.properties', 'utf8');
    const metadata = read(directory + '/package.xml', 'utf8');
    if (/<localPackage\b[^>]*\bpath="([^"]+)"/.exec(metadata)?.[1] !== id) throw Error('SDK_PACKAGE_MISMATCH');
    if (id.startsWith('platforms;')) {
      if (property(properties, 'AndroidVersion.ApiLevel') !== '37.0') throw Error('SDK_PACKAGE_MISMATCH');
      access(directory + '/android.jar', constants.R_OK);
    } else {
      if (property(properties, 'Pkg.Revision') !== id.split(';')[1]) throw Error('SDK_PACKAGE_MISMATCH');
      if (id.startsWith('build-tools;')) {
        for (const executable of ['aapt2', 'zipalign', 'd8', 'apksigner']) access(directory + '/' + executable, constants.R_OK | constants.X_OK);
        access(directory + '/lib/d8.jar', constants.R_OK);
      }
    }
  }
  return { buildTools: '37.0.0', libraryBuildTools: '36.0.0', compileSdk: 37,
    sdkPackages: [...SDK_PACKAGES], ndk: '27.1.12297006' };
}
