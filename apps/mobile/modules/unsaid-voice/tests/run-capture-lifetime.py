"""Compile/run the exact production Foundation permit, without an app or audio.

The legacy child intentionally reproduces the old native disposal trap. Core
dumps are disabled; neither simulator, microphone, Keychain nor API is touched.
"""
from pathlib import Path
import argparse, datetime, hashlib, json, os, resource, shutil, signal, subprocess, time

def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def main():
 parser = argparse.ArgumentParser()
 parser.add_argument('--output-directory', required=True)
 parser.add_argument('--reuse-module-cache')
 args = parser.parse_args()
 module = Path(__file__).resolve().parents[1]
 repository = module.parents[3]
 output = Path(args.output_directory).expanduser().resolve()
 if repository == output or repository in output.parents:
  raise RuntimeError('COMPONENT_OUTPUT_MUST_BE_OUTSIDE_GIT')
 cache = Path(args.reuse_module_cache).expanduser().absolute() if args.reuse_module_cache else output/'module-cache'
 if args.reuse_module_cache:
  if repository == cache or repository in cache.parents:
   raise RuntimeError('COMPONENT_CACHE_MUST_BE_OUTSIDE_GIT')
  if cache.resolve() != cache or not cache.is_dir() or cache.is_symlink() or cache.stat().st_uid != os.getuid() or cache.stat().st_mode & 0o022:
   raise RuntimeError('OWNED_PRIVATE_COMPONENT_CACHE_REQUIRED')
 # This small Foundation executable is not an iOS app build. Reusing its
 # already-created compiler cache avoids a new SDK cache graph; keep an
 # explicit one-GiB admission/output bound instead of the cold-cache4GiB.
 required = (1 if args.reuse_module_cache else 4) * 1024**3
 os.umask(0o077); output.parent.mkdir(parents=True, exist_ok=True)
 if shutil.disk_usage(output.parent).free < required: raise RuntimeError('COMPONENT_DISK_GUARD')
 output.mkdir(mode=0o700, exist_ok=False)
 production = module / 'ios/VoiceCapture.swift'
 source = production.read_text()
 begin = '// BEGIN CAPTURE_BUFFER_PERMIT_COMPONENT'
 end = '// END CAPTURE_BUFFER_PERMIT_COMPONENT'
 if source.count(begin) != 1 or source.count(end) != 1: raise RuntimeError('EXACT_PRODUCTION_COMPONENT_REQUIRED')
 component = source.split(begin, 1)[1].split(end, 1)[0]
 if 'self.queue.async { [weak self, permit] in' not in source or 'withExtendedLifetime(permit) { self?.consume(copy) }' not in source or 'self.pendingBuffers.signal()' in source:
  raise RuntimeError('PRODUCTION_PERMIT_INTEGRATION_CHANGED')
 extracted = output/'VoiceCaptureBufferPermit.swift'
 extracted.write_text('import Foundation\n'+component)
 binary = output/'capture-lifetime-component'
 started = time.monotonic()
 command = ['xcrun', 'swiftc', '-swift-version', '5', '-module-cache-path', str(cache), str(extracted), str(module/'tests/capture-lifetime.swift'), '-o', str(binary)]
 built = subprocess.run(command, capture_output=True, text=True, timeout=120)
 (output/'compile.log').write_text(built.stdout+built.stderr)
 if built.returncode: raise RuntimeError('COMPONENT_COMPILATION_FAILED')
 def no_core(): resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
 legacy = subprocess.run([str(binary), '--legacy-crash'], capture_output=True, text=True, timeout=10, preexec_fn=no_core)
 (output/'legacy.log').write_text(legacy.stdout+legacy.stderr)
 (output/'legacy-exit.json').write_text(json.dumps({'exitCode': legacy.returncode, 'stdout': legacy.stdout, 'stderrBytes': len(legacy.stderr)}, indent=2)+'\n')
 # Darwin libdispatch traps without a stderr backtrace. Bracket the exact
 # owner=nil release: a trap elsewhere, surviving release or our fallback
 # fatalError must never stand in for native semaphore-disposal reproduction.
 legacy_reproduced = legacy.returncode == -signal.SIGTRAP and legacy.stdout == 'LEGACY_RELEASE_BEGIN\n' and 'LEGACY_PATTERN_DID_NOT_REPRODUCE' not in legacy.stderr
 if not legacy_reproduced: raise RuntimeError('LEGACY_NATIVE_DISPOSAL_NOT_REPRODUCED')
 fixed = subprocess.run([str(binary), '--run'], capture_output=True, text=True, timeout=30, preexec_fn=no_core)
 (output/'fixed.log').write_text(fixed.stdout+fixed.stderr)
 if fixed.returncode or 'CAPTURE_BUFFER_LIFETIME_COMPONENT_PASS' not in fixed.stdout: raise RuntimeError('FIXED_LIFETIME_COMPONENT_FAILED')
 total = sum(p.stat().st_size for p in output.rglob('*') if p.is_file())
 if total > 1024**3: raise RuntimeError('COMPONENT_OUTPUT_BUDGET_EXCEEDED')
 receipt = {'kind': 'NATIVE_HOST_COMPONENT_ONLY', 'observedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
  'productionSource': {'path': str(production), 'sha256': sha(production)}, 'extractedProductionComponent': {'path': str(extracted), 'sha256': sha(extracted)},
  'testSource': {'path': str(module/'tests/capture-lifetime.swift'), 'sha256': sha(module/'tests/capture-lifetime.swift')},
  'runnerSource': {'path': str(Path(__file__).resolve()), 'sha256': sha(__file__)}, 'compileCommand': command, 'compileExitCode': built.returncode,
  'legacyExitCode': legacy.returncode, 'legacyNativeSemaphoreDisposalReproduced': legacy_reproduced, 'fixedExitCode': fixed.returncode,
  'fixedCases': 4, 'cancellationIterations': 101, 'elapsedSeconds': time.monotonic()-started, 'outputBytes': total, 'componentOnlyInitialFreeBytesRequired': required, 'reusedOwnedCompilerCache': bool(args.reuse_module_cache),
  'appOrSimulatorLaunched': False, 'microphoneApiKeychainOrDeviceUsed': False,
  'limits': 'Foundation lifetime component, not AVAudio capture, hardware or a full app; does not establish why the original capture ended before900s.'}
 (output/'receipt.json').write_text(json.dumps(receipt, indent=2)+'\n')
 for file in output.rglob('*'):
  if file.is_file(): file.chmod(0o700 if file == binary else 0o600)
 print(json.dumps({'receipt': str(output/'receipt.json'), 'sha256': sha(output/'receipt.json'), 'legacySignal': -legacy.returncode, 'fixedCases': 4, 'seconds': receipt['elapsedSeconds'], 'bytes': total}))

if __name__ == '__main__': main()
