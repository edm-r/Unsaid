#!/usr/bin/env python3
"""Bounded component proof. Never generates an Expo project, app build or device action."""
import argparse
import concurrent.futures
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument('--output', required=True, type=pathlib.Path)
parser.add_argument('--include-swift', action='store_true')
options = parser.parse_args()
root = pathlib.Path(__file__).resolve().parents[1]
repository = root.parents[3]
output = options.output.expanduser().resolve()
if repository == output or repository in output.parents:
    raise SystemExit('POC_OUTPUT_MUST_BE_OUTSIDE_GIT')
output.mkdir(parents=True, exist_ok=True)
os.chmod(output, 0o700)
if shutil.disk_usage(output).free < 1024 ** 3:
    raise SystemExit('POC_DISK_GUARD')
started = time.monotonic()
diagnostics = []


def run(command):
    remaining = 290 - (time.monotonic() - started)
    if remaining <= 0:
        raise RuntimeError('POC_TIME_GUARD')
    result = subprocess.run(command, capture_output=True, text=True, timeout=remaining)
    if result.returncode:
        raise RuntimeError(result.stderr[-6000:])
    if result.stderr:
        diagnostics.append(result.stderr)
    return result.stdout


manifest = json.loads((root / 'vendor-manifest.json').read_text())
for library in manifest['libraries']:
    for name, expected in library['files'].items():
        file = root / 'vendor' / library['name'] / name
        if file.is_symlink() or hashlib.sha256(file.read_bytes()).hexdigest() != expected:
            raise SystemExit('PINNED_SOURCE_MISMATCH')

sources = json.loads((root / 'codec-sources.json').read_text()) + ['common/UnsaidVoiceCodec.c']
includes = ['common', 'vendor/opus', 'vendor/opus/include', 'vendor/opus/celt', 'vendor/opus/silk',
            'vendor/opus/silk/float', 'vendor/opusenc/include', 'vendor/opusenc/src', 'vendor/ogg/include',
            'vendor/opusfile/include', 'vendor/opusfile/src']
flags = ['-O2', '-std=c99', '-DOPUS_BUILD', '-DUSE_ALLOCA', '-DHAVE_LRINTF', '-DHAVE_LRINT', '-DHAVE_ROUND',
         '-DHAVE_STDINT_H', '-DOUTSIDE_SPEEX', '-DRANDOM_PREFIX=libopusenc', '-DOPUS_HAVE_OPUS_PROJECTION_H']
flags += ['-I' + str(root / name) for name in includes]


def compile_source(item):
    index, source = item
    target = output / (str(index) + '.o')
    run(['/usr/bin/clang', *flags, '-c', str(root / source), '-o', str(target)])
    return str(target)


with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    objects = list(pool.map(compile_source, enumerate(sources)))
run(['/usr/bin/clang', '-O2', *['-I' + str(root / name) for name in includes], str(root / 'tests/codec.c'),
     *objects, '-o', str(output / 'codec-poc')])
receipt = {'version': 1, 'codec': json.loads(run([str(output / 'codec-poc')])),
           'fullAppBuilt': False, 'deviceOrKeychainTested': False, 'sourceFiles': len(sources)}

if options.include_swift:
    run(['xcrun', 'swiftc', '-O', '-module-cache-path', str(output / 'swift-host-cache'),
         str(root / 'ios/VoiceCipher.swift'), str(root / 'tests/crypto.swift'), '-o', str(output / 'crypto-poc')])
    receipt['crypto'] = json.loads(run([str(output / 'crypto-poc')]))
    run(['xcrun', 'swiftc', '-O', '-whole-module-optimization', '-Xlinker', '-dead_strip',
         '-module-cache-path', str(output / 'swift-host-cache'), '-import-objc-header', str(root / 'common/UnsaidVoiceCodec.h'),
         str(root / 'ios/VoiceCipher.swift'), str(root / 'ios/VoiceStore.swift'), str(root / 'tests/protection.swift'),
         '-o', str(output / 'protection-poc')])
    receipt['protectionPolicy'] = json.loads(run([str(output / 'protection-poc')]))
    sdk = run(['xcrun', '--sdk', 'iphonesimulator', '--show-sdk-path']).strip()
    receipt['swiftDiagnostics'] = run(['xcrun', 'swiftc', '-typecheck', '-swift-version', '5', '-target',
         'arm64-apple-ios16.4-simulator', '-sdk', sdk, '-module-cache-path', str(output / 'swift-module-cache'),
         '-import-objc-header', str(root / 'common/UnsaidVoiceCodec.h'),
         *[str(root / 'ios' / name) for name in ['VoiceAudioSession.swift', 'VoiceCipher.swift', 'VoiceStore.swift', 'VoiceCapture.swift', 'VoicePlayback.swift']]])
    receipt['swiftComponentsTypechecked'] = True
    receipt['expoModuleNotTypecheckedUntilFullBuild'] = True

receipt['elapsedSeconds'] = time.monotonic() - started
receipt['diagnostics'] = diagnostics
inputs = ['codec-sources.json', 'vendor-manifest.json', 'common/UnsaidVoiceCodec.h', 'common/UnsaidVoiceCodec.c',
          'common/OpusVersioned.c', 'common/OpusEncVersioned.c',
          'ios/VoiceAudioSession.swift',
          'ios/VoiceCipher.swift', 'ios/VoiceStore.swift', 'ios/VoiceCapture.swift', 'ios/VoicePlayback.swift',
          'tests/codec.c', 'tests/crypto.swift', 'tests/protection.swift', 'tests/run-poc.py']
receipt['inputSha256'] = {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in inputs}
receipt['outputBytes'] = sum(file.stat().st_size for file in output.rglob('*') if file.is_file())
if receipt['outputBytes'] >= 1024 ** 3:
    raise SystemExit('POC_SIZE_GUARD')
target = output / 'component-receipt.json'
target.write_text(json.dumps(receipt, indent=2) + '\n')
os.chmod(target, 0o600)
print(json.dumps({'passed': True, 'receipt': str(target), 'seconds': round(receipt['elapsedSeconds'], 2),
                  'outputBytes': receipt['outputBytes'], 'fullAppBuilt': False}))
