#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends openjdk-17-jdk-headless git curl ca-certificates unzip zip python3 make g++
rm -rf /var/lib/apt/lists/*
curl --fail --location --proto '=https' --tlsv1.2 --retry 2 -o /tmp/android-tools.zip https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip
echo '4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583  /tmp/android-tools.zip' | sha256sum --check --status
mkdir -p /opt/android/cmdline-tools
unzip -q /tmp/android-tools.zip -d /opt/android/cmdline-tools
mv /opt/android/cmdline-tools/cmdline-tools /opt/android/cmdline-tools/latest
rm /tmp/android-tools.zip
# yes normally exits with SIGPIPE after sdkmanager finishes; inspect sdkmanager's status.
set +o pipefail
yes | sdkmanager --licenses >/dev/null
test "${PIPESTATUS[1]}" = 0
set -o pipefail
sdkmanager 'platforms;android-37.0' 'build-tools;37.0.0' 'platform-tools' 'ndk;27.1.12297006' 'cmake;3.30.5'
# AGP invokes Ninja directly, so CMAKE_BUILD_PARALLEL_LEVEL alone is insufficient.
mv /opt/android/cmake/3.30.5/bin/ninja /opt/android/cmake/3.30.5/bin/ninja.real
cp /opt/unsaid-builder/ninja-single.sh /opt/android/cmake/3.30.5/bin/ninja
chmod 755 /opt/android/cmake/3.30.5/bin/ninja
corepack enable pnpm
corepack prepare pnpm@10.34.9 --activate
npm install --global eas-cli@27.2.0
npm cache clean --force >/dev/null 2>&1
# These SDK packages are immutable during the app build; missing packages fail.
chmod -R a+rX /opt/android /opt/unsaid-builder /opt/corepack
node <<'JS'
const fs = require('fs'), cp = require('child_process');
const run = (command, args) => {
  const result = cp.spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) throw Error('TOOLCHAIN_INVALID');
  return (result.stdout + result.stderr).trim();
};
const revision = path => /^Pkg.Revision\s*=\s*(.+)$/m.exec(fs.readFileSync(path + '/source.properties', 'utf8'))?.[1].trim();
const proof = {
  node: process.versions.node, pnpm: run('pnpm', ['--version']),
  easCli: /eas-cli\/(\d+\.\d+\.\d+)/.exec(run('eas', ['--version']))?.[1],
  java: run('java', ['--version']), javac: run('javac', ['--version']),
  buildTools: revision('/opt/android/build-tools/37.0.0'), compileSdk: 37,
  ndk: revision('/opt/android/ndk/27.1.12297006'),
  cmake: /cmake version ([\d.]+)/.exec(run('/opt/android/cmake/3.30.5/bin/cmake', ['--version']))?.[1],
  gradleWorkers: 1, ninjaJobs: 1,
};
if (!proof.node.startsWith('22.') || proof.pnpm !== '10.34.9' || proof.easCli !== '27.2.0' ||
    !/^javac 17\./.test(proof.javac) || proof.buildTools !== '37.0.0' || proof.ndk !== '27.1.12297006' || proof.cmake !== '3.30.5') throw Error('TOOLCHAIN_MISMATCH');
fs.writeFileSync('/opt/unsaid-builder/toolchain.json', JSON.stringify(proof));
JS
