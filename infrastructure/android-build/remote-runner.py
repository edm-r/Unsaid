#!/usr/bin/env python3
"""Single bounded EC2 job. Protocol stdout contains allowlisted metadata only."""
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import signal
import subprocess
import sys
import time
import urllib.request

ROOT = Path('/opt/unsaid/mobile-builds')
GIB = 1024 ** 3
FILES = ('Dockerfile', 'provision.sh', 'entrypoint.mjs', 'diagnostics.mjs', 'build-settings.mjs', 'java-preflight.mjs', 'sdk-preflight.mjs', 'gradle-failure.mjs', 'ninja-single.sh')
BLOCKED = ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10')
PHASES = {'PREPARE_WORKINGDIR', 'READ_PACKAGE_JSON', 'READ_APP_CONFIG', 'INSTALL_DEPENDENCIES',
          'EAS_BUILD_POST_INSTALL_HOOK', 'EXPO_DOCTOR', 'PREBUILD', 'PREPARE_CREDENTIALS', 'INJECT_SIGNING_CONFIG',
          'RUN_GRADLEW', 'EAGER_BUNDLE', 'UPLOAD_APPLICATION_ARCHIVE'}
CONTAINER = None
NETWORK = None
ABORTED = False
DIAGNOSTICS = {'SDK_MISSING', 'BUILD_TOOLS_MISSING', 'NDK_MISSING', 'CMAKE_MISSING',
               'FILESYSTEM_PERMISSION', 'READ_ONLY_FILESYSTEM', 'NETWORK_DNS', 'NETWORK_DOWNLOAD',
               'JAVA_HEAP_OOM', 'JAVA_METASPACE_OOM', 'GRADLE_DAEMON_DISAPPEARED',
               'COMPILATION_FAILED', 'UNKNOWN_COMMAND_FAILURE', 'FINAL_CAUSE_UNKNOWN', 'JAVA_PREFLIGHT_FAILED', 'SDK_PREFLIGHT_FAILED',
               'TMP_EXEC_PERMISSION', 'WORK_EXEC_PERMISSION', 'SDK_WRITE_PERMISSION',
               'TMP_NATIVE_LOAD_PERMISSION', 'WORK_NATIVE_LOAD_PERMISSION',
               'GRADLE_TASK_CONFIGURE_CMAKE', 'GRADLE_TASK_COMPILE_KOTLIN', 'GRADLE_TASK_COMPILE_NATIVE', 'GRADLE_TASK_PACKAGE',
               'GRADLE_EXEC_NODE', 'GRADLE_EXEC_JAVA', 'GRADLE_EXEC_CMAKE', 'GRADLE_EXEC_NINJA',
               'GRADLE_EXEC_AAPT2', 'GRADLE_EXEC_CLANG', 'GRADLE_EXEC_HERMESC'}
FAILURE_DIAGNOSTICS = set()
GRADLE_FAILURES = []


def safe_gradle_failure(value):
    """Project every field again; never forward arbitrary container JSON."""
    if not isinstance(value, dict) or value.get('version') != 1:
        return None
    def items(name, allowed, limit=12):
        values = value.get(name, [])
        if not isinstance(values, list): return []
        result = []
        for item in values:
            if allowed(item) and item not in result: result.append(item)
            if len(result) == limit: break
        return result
    tasks = {'configureCMake', 'compileKotlin', 'compileJava', 'compileNative', 'package', 'mergeResources', 'sign', 'other'}
    operations = {'process_start', 'write', 'read', 'native_load', 'create_directory', 'create_service', 'delete', 'change_mode'}
    exception = r'(?:java\.(?:io|lang|nio\.file)|org\.gradle(?:\.[A-Za-z_$][\w$]*)*|com\.android(?:\.[A-Za-z_$][\w$]*)*)\.[A-Za-z_$][\w$]*(?:Exception|Error)'
    result = {'version': 1, 'sectionSeen': value.get('sectionSeen') is True, 'truncated': value.get('truncated') is True,
              'tasks': items('tasks', lambda item: isinstance(item, str) and item in tasks),
              'projects': items('projects', lambda item: isinstance(item, str) and item in {'app', 'react-native-screens', 'react-native-worklets', 'react-native-reanimated', 'expo', 'expo-modules-core', 'other'}),
              'unknownAbsolutePaths': max(0, min(32, value.get('unknownAbsolutePaths', 0))) if type(value.get('unknownAbsolutePaths', 0)) is int else 0,
              'exceptions': items('exceptions', lambda item: isinstance(item, str) and len(item) <= 160 and re.fullmatch(exception, item)),
              'operations': items('operations', lambda item: isinstance(item, str) and item in operations),
              'errno': items('errno', lambda item: type(item) is int and item in (1, 2, 13, 30)),
              'sdkPackages': items('sdkPackages', lambda item: isinstance(item, str) and re.fullmatch(r'(?:(?:build-tools|cmake|ndk);\d{1,3}\.\d{1,3}\.\d{1,9}|platforms;android-\d{1,3}(?:\.\d{1,3})?(?:-ext\d{1,3})?)', item, re.ASCII), 8),
              'paths': [], 'gradleEnvironment': None}
    environment = value.get('gradleEnvironment')
    if isinstance(environment, dict) and all(type(environment.get(key)) is bool for key in ('javaTmp', 'gradleHome', 'javaOptions')):
        result['gradleEnvironment'] = {key: environment[key] for key in ('javaTmp', 'gradleHome', 'javaOptions')}
    basenames = {'gradlew', 'gradle.properties', 'build.gradle', 'settings.gradle', 'CMakeLists.txt', 'node', 'java',
                 'ninja', 'ninja.real', 'cmake', 'aapt2', 'clang', 'clang++', 'hermesc', 'libnative-platform.so',
                 'libjnidispatch.so', 'libjvm.so', 'android.jar', 'zipalign', 'apksigner'}
    paths = value.get('paths', [])
    for path in paths[:8] if isinstance(paths, list) else []:
        if not isinstance(path, dict) or path.get('root') not in ('/opt/android', '/home/node', '/work', '/tmp', '/usr/local/bin', '/usr/lib/jvm', '/opt/corepack', '/root/.gradle', '/root') or not re.fullmatch('[a-f0-9]{64}', str(path.get('pathHash', ''))): continue
        item = {'root': path['root'], 'pathHash': path['pathHash']}
        if isinstance(path.get('basename'), str) and path['basename'] in basenames: item['basename'] = path['basename']
        if path.get('error') in ('EACCES', 'EPERM', 'EROFS', 'ENOENT', 'OTHER'): item['error'] = path['error']
        stat = path.get('stat')
        if isinstance(stat, dict) and all(type(stat.get(key)) is int and 0 <= stat[key] < 2 ** 32 for key in ('uid', 'gid')) and re.fullmatch('[0-7]{4}', str(stat.get('mode', ''))) and stat.get('type') in ('file', 'directory', 'symlink', 'other') and all(type(stat.get(key)) is bool for key in ('read', 'write', 'execute')):
            item['stat'] = {key: stat[key] for key in ('uid', 'gid', 'mode', 'type', 'read', 'write', 'execute')}
        result['paths'].append(item)
    return result


def fail(code):
    raise RuntimeError(code)


def emit(value):
    print(json.dumps(value, separators=(',', ':')), flush=True)


def run(args, timeout=60, input_data=None):
    if args[0] == 'docker':
        args = ['sudo', '-n', *args]
    result = subprocess.run(args, input=input_data, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=timeout, check=False)
    if result.returncode:
        fail('HOST_COMMAND_FAILED')
    return result.stdout.decode().strip()


def health():
    revisions = []
    for path in ('live', 'ready'):
        with urllib.request.urlopen('https://13.62.247.76/health/' + path, timeout=5) as response:
            body = json.load(response)
            if response.status != 200 or not re.fullmatch('[a-f0-9]{40}', body.get('revision', '')):
                fail('API_UNHEALTHY')
            revisions.append(body['revision'])
    if revisions[0] != revisions[1]:
        fail('API_REVISION_CHANGED')
    return revisions[0]


def verify_instance():
    # IMDS token remains in memory; never query credentials or trust environment
    # proxy settings for the fixed link-local identity endpoint.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    request = urllib.request.Request('http://169.254.169.254/latest/api/token', method='PUT',
                                     headers={'X-aws-ec2-metadata-token-ttl-seconds': '60'})
    with opener.open(request, timeout=3) as response:
        token = response.read(4096).decode()
    request = urllib.request.Request('http://169.254.169.254/latest/dynamic/instance-identity/document',
                                     headers={'X-aws-ec2-metadata-token': token})
    with opener.open(request, timeout=3) as response:
        identity = json.load(response)
    if identity.get('instanceId') != 'i-0d3fd959ec7d5adea' or identity.get('region') != 'eu-north-1':
        fail('HOST_IDENTITY_INVALID')


def resources(initial=False):
    free = shutil.disk_usage(ROOT).free
    memory = int(re.search(r'^MemAvailable:\s+(\d+)', Path('/proc/meminfo').read_text(), re.M)[1]) * 1024
    if free < (30 if initial else 12) * GIB:
        fail('DISK_RESERVE')
    if memory < (5 if initial else 1.25) * GIB:
        fail('MEMORY_RESERVE')
    return {'freeBytes': free, 'availableMemoryBytes': memory}


def firewall(pid):
    prefix = ['sudo', '-n', 'nsenter', '-t', str(pid), '-n']
    for subnet in BLOCKED:
        run(prefix + ['iptables', '-I', 'OUTPUT', '-d', subnet, '-j', 'DROP'])
        run(prefix + ['iptables', '-C', 'OUTPUT', '-d', subnet, '-j', 'DROP'])
    # Docker's embedded resolver may forward from this namespace. Permit only
    # DNS to the existing Amazon resolver, never IMDS on the adjacent address.
    for protocol in ('udp', 'tcp'):
        rule = ['OUTPUT', '-d', '169.254.169.253/32', '-p', protocol, '--dport', '53', '-j', 'ACCEPT']
        run(prefix + ['iptables', '-I', *rule])
        run(prefix + ['iptables', '-C', *rule])
    run(prefix + ['ip6tables', '-P', 'OUTPUT', 'DROP'])
    run(prefix + ['ip6tables', '-A', 'OUTPUT', '-d', '::1/128', '-j', 'ACCEPT'])
    # A real connection attempt supplements rule inspection. No response is read.
    probe = 'import socket,sys\ns=socket.socket();s.settimeout(2)\ntry:s.connect(("169.254.169.254",80))\nexcept OSError:sys.exit(0)\nsys.exit(1)'
    run(prefix + ['python3', '-c', probe], timeout=5)


def stop_signal(_signum, _frame):
    global ABORTED
    ABORTED = True


def bounded_container(image, mode, attempt, revision, auth=None):
    global CONTAINER, NETWORK
    CONTAINER = 'unsaid-android-' + attempt.name
    NETWORK = CONTAINER
    run(['docker', 'network', 'create', '--label', 'unsaid.android-builder=true', NETWORK])
    control = attempt / 'control'
    control.mkdir(mode=0o700)
    args = ['docker', 'create', '--name', CONTAINER, '--label', 'unsaid.android-builder=true',
            '--network', NETWORK, '--dns=169.254.169.253', '--cpus=1', '--cpu-shares=128', '--memory=4g', '--memory-swap=4g',
            '--pids-limit=512', '--log-driver=none', '--restart=no', '--security-opt=no-new-privileges',
            '--ulimit', 'core=0', '--mount', 'type=bind,src=' + str(control) + ',dst=/control,readonly']
    if mode == 'build':
        args += ['--user=1000:1000', '--cap-drop=ALL', '--read-only', '-i',
                 '--tmpfs', '/tmp:rw,nosuid,nodev,size=64m,uid=1000,gid=1000',
                 '--tmpfs', '/home/node:rw,nosuid,nodev,size=64m,uid=1000,gid=1000',
                 '--mount', 'type=bind,src=' + str(attempt / 'input') + ',dst=/input,readonly',
                 '--mount', 'type=bind,src=' + str(attempt / 'work') + ',dst=/work']
    else:
        args += ['--cap-drop=NET_RAW']
    run(args + [image, 'node', '/opt/unsaid-builder/entrypoint.mjs', mode])
    # Start attached only after the process exists. The entrypoint waits for ready.
    child = subprocess.Popen(['sudo', '-n', 'docker', 'start', '-a', '-i', CONTAINER], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    selector = None
    try:
        for _ in range(50):
            pid = int(run(['docker', 'inspect', '--format', '{{.State.Pid}}', CONTAINER]))
            if pid:
                break
            time.sleep(0.1)
        if not pid:
            fail('CONTAINER_NOT_STARTED')
        firewall(pid)
        (control / 'ready').touch(mode=0o600)
        if mode == 'build':
            child.stdin.write(json.dumps({'commit': REQUEST['commit'], 'auth': auth}).encode())
        child.stdin.close()
        selector = selectors.DefaultSelector()
        selector.register(child.stdout, selectors.EVENT_READ)
        pending = b''
        java_temporary_execution_verified = False
        sdk_packages_verified = False
        started = time.monotonic()
        checked = 0
        deadline = 45 * 60 if mode == 'provision' else 3 * 60 * 60
        # Drain until EOF as well as process exit: failure diagnostics are often
        # the very last frame and must not be lost when docker exits quickly.
        while child.poll() is None or selector.get_map():
            if ABORTED or time.monotonic() - started > deadline:
                fail('INTERRUPTED_OR_DEADLINE')
            if time.monotonic() - checked > 15:
                sample = resources()
                if health() != revision:
                    fail('API_REVISION_CHANGED')
                emit({'heartbeat': True, 'mode': mode, **sample})
                checked = time.monotonic()
            for key, _ in selector.select(timeout=1):
                chunk = os.read(key.fileobj.fileno(), 8192)
                if not chunk:
                    selector.unregister(key.fileobj)
                    continue
                pending += chunk
                if len(pending) > 65536:
                    fail('INVALID_CONTAINER_PROTOCOL')
                while b'\n' in pending:
                    line, pending = pending.split(b'\n', 1)
                    try:
                        event = json.loads(line)
                        if mode == 'build' and event.get('check') == 'JAVA_TEMP_EXECUTION':
                            java_temporary_execution_verified = True
                        if mode == 'build' and event.get('check') == 'ANDROID_SDK_PACKAGES':
                            sdk_packages_verified = True
                        if event.get('phase') in PHASES:
                            emit({'phase': event['phase']})
                        if mode == 'build' and len(GRADLE_FAILURES) < 2:
                            report = safe_gradle_failure(event.get('gradleFailure'))
                            if report: GRADLE_FAILURES.append(report)
                        if event.get('diagnostic') in DIAGNOSTICS:
                            FAILURE_DIAGNOSTICS.add(event['diagnostic'])
                    except (ValueError, TypeError):
                        pass
        state = json.loads(run(['docker', 'inspect', '--format', '{{json .State}}', CONTAINER]))
        if child.returncode or state['ExitCode'] or state['OOMKilled']:
            fail('CONTAINER_OOM' if state['OOMKilled'] else 'CONTAINER_FAILED')
        if mode == 'build' and not java_temporary_execution_verified:
            fail('JAVA_PREFLIGHT_UNCONFIRMED')
        if mode == 'build' and not sdk_packages_verified:
            fail('SDK_PREFLIGHT_UNCONFIRMED')
        if health() != revision:
            fail('API_REVISION_CHANGED')
        return {'sdkPackagesVerified': sdk_packages_verified, 'javaTemporaryExecutionVerified': java_temporary_execution_verified, 'exitCode': 0, 'oomKilled': False, 'cpuLimit': 1, 'memoryBytes': 4 * GIB,
                'swapBytes': 0, 'firewallVerified': True, 'apiRevision': revision}
    finally:
        if selector:
            selector.close()
        if child.poll() is None:
            subprocess.run(['sudo', '-n', 'docker', 'kill', CONTAINER], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20)
        try:
            child.wait(timeout=20)
        except subprocess.TimeoutExpired:
            child.kill()


def remove_container():
    global CONTAINER, NETWORK
    if CONTAINER:
        found = run(['docker', 'ps', '-aq', '--filter', 'name=^/' + CONTAINER + '$'])
        if found:
            run(['docker', 'rm', '-f', CONTAINER])
        CONTAINER = None
    if NETWORK:
        found = run(['docker', 'network', 'ls', '-q', '--filter', 'name=^' + NETWORK + '$'])
        if found:
            run(['docker', 'network', 'rm', NETWORK])
        NETWORK = None


def recover_abandoned():
    # Called only while holding the exclusive host job lock: a previous runner
    # cannot still be using these resources. Covers killed SSH/host restarts.
    for resource, listing in [('container', ['docker', 'ps', '-aq']), ('network', ['docker', 'network', 'ls', '-q'])]:
        found = run(listing + ['--filter', 'label=unsaid.android-builder=true']).split()
        for identifier in found:
            if not re.fullmatch('[a-f0-9]{12,64}', identifier):
                fail('ORPHAN_ID_INVALID')
            run(['docker', 'rm', '-f', identifier] if resource == 'container' else ['docker', 'network', 'rm', identifier])
    for path in ROOT.iterdir():
        if re.fullmatch('[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', path.name):
            if path.is_symlink() or not path.is_dir() or path.stat().st_uid != 1000:
                fail('ORPHAN_DIRECTORY_INVALID')
            shutil.rmtree(path)


def validate(request):
    if request.get('mode') not in ('preflight', 'prepare', 'build'):
        fail('MODE_INVALID')
    if not re.fullmatch('[a-f0-9]{40}', request.get('commit', '')) or not re.fullmatch('[a-f0-9-]{36}', request.get('attemptId', '')):
        fail('IDENTITY_INVALID')
    if not re.fullmatch('[a-f0-9]{64}', request.get('configurationHash', '')):
        fail('CONFIGURATION_INVALID')
    if set(request.get('files', {})) != set(FILES):
        fail('FILES_INVALID')
    if request['mode'] == 'build' and (not 1 <= request.get('bundleBytes', 0) <= 2 * GIB or
                                     not re.fullmatch('[a-f0-9]{64}', request.get('bundleSha256', ''))):
        fail('BUNDLE_INVALID')


def main(request):
    validate(request)
    if os.getuid() != 1000 or os.uname().machine != 'x86_64':
        fail('HOST_INVALID')
    verify_instance()
    ROOT.mkdir(mode=0o700, exist_ok=True)
    if ROOT.is_symlink() or ROOT.stat().st_uid != 1000:
        fail('DIRECTORY_INVALID')
    with (ROOT / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return locked_main(request)


def locked_main(request):
    for command in ('docker', 'sudo', 'nsenter', 'iptables', 'ip6tables'):
        if not shutil.which(command):
            fail('HOST_TOOL_MISSING')
    run(['sudo', '-n', 'true'])
    run(['docker', 'info', '--format', '{{.OSType}}'])
    # An orphan may itself consume the reserve. Recover under the lock before
    # checking availability, including on preflight, or retries can deadlock.
    recover_abandoned()
    revision = health()
    sample = resources(initial=True)
    if request['mode'] == 'preflight':
        return {'preflight': True, 'apiRevision': revision, **sample}
    attempt = ROOT / request['attemptId']
    attempt.mkdir(mode=0o700)
    context = attempt / 'context'
    context.mkdir(mode=0o700)
    hasher = hashlib.sha256()
    for name in FILES:
        data = base64.b64decode(request['files'][name], validate=True)
        if len(data) > 65536:
            fail('FILE_TOO_LARGE')
        hasher.update(name.encode() + b'\0' + data)
        (context / name).write_bytes(data)
    if hasher.hexdigest() != request['configurationHash']:
        fail('CONFIGURATION_MISMATCH')
    tag = 'unsaid-android-toolchain:' + request['configurationHash'][:24]
    metadata = ROOT / (request['configurationHash'] + '.json')
    output = attempt / 'work' / 'output' / 'app.apk'
    try:
        if request['mode'] == 'prepare':
            if metadata.exists():
                proof = json.loads(metadata.read_text())
                image = run(['docker', 'image', 'inspect', '--format', '{{.Id}}', tag])
                if image != proof['imageId']:
                    fail('IMAGE_CHANGED')
                return proof
            bootstrap = 'unsaid-android-bootstrap:' + request['configurationHash'][:24]
            # Dockerfile has no RUN. All expensive installation is in bounded_container.
            dockerfile = (context / 'Dockerfile').read_text()
            if re.search(r'^\s*(RUN|ONBUILD|ADD)\b', dockerfile, re.I | re.M):
                fail('UNBOUNDED_IMAGE_STEP')
            base = re.search(r'^FROM (node:22-bookworm-slim@sha256:[a-f0-9]{64})$', dockerfile, re.M)
            if not base:
                fail('BASE_IMAGE_INVALID')
            # This pinned base already serves the API. Never pull/decompress an
            # unbounded new base as a side effect of the mobile launcher.
            run(['docker', 'image', 'inspect', base[1]])
            run(['docker', 'build', '--pull=false', '--network=none', '--tag', bootstrap, str(context)], timeout=600)
            execution = bounded_container(bootstrap, 'provision', attempt, revision)
            run(['docker', 'cp', CONTAINER + ':/opt/unsaid-builder/toolchain.json', str(attempt / 'toolchain.json')])
            toolchain = json.loads((attempt / 'toolchain.json').read_text())
            image = run(['docker', 'commit', CONTAINER, tag], timeout=180)
            if not re.fullmatch('sha256:[a-f0-9]{64}', image):
                fail('IMAGE_INVALID')
            proof = {'imageId': image, 'configurationHash': request['configurationHash'], 'toolchain': toolchain,
                     'provisioning': execution}
            metadata.write_text(json.dumps(proof))
            metadata.chmod(0o600)
            return proof
        if not metadata.exists():
            fail('IMAGE_NOT_PREPARED')
        proof = json.loads(metadata.read_text())
        image = run(['docker', 'image', 'inspect', '--format', '{{.Id}}', tag])
        if image != proof['imageId']:
            fail('IMAGE_CHANGED')
        (attempt / 'input').mkdir(mode=0o700)
        (attempt / 'work').mkdir(mode=0o700)
        output.parent.mkdir(mode=0o700)
        bundle = attempt / 'input' / 'source.bundle'
        digest = hashlib.sha256()
        remaining = request['bundleBytes']
        with bundle.open('wb') as stream:
            while remaining:
                chunk = sys.stdin.buffer.read(min(1024 * 1024, remaining))
                if not chunk:
                    fail('BUNDLE_TRUNCATED')
                digest.update(chunk)
                stream.write(chunk)
                remaining -= len(chunk)
        if digest.hexdigest() != request['bundleSha256']:
            fail('BUNDLE_CHANGED')
        execution = bounded_container(image, 'build', attempt, revision, request.get('auth'))
        if output.is_symlink() or not output.is_file() or not 1 <= output.stat().st_size <= GIB:
            fail('ARTIFACT_INVALID')
        digest = hashlib.file_digest(output.open('rb'), 'sha256').hexdigest()
        artifact = ROOT / (request['attemptId'] + '.apk')
        output.rename(artifact)
        artifact.chmod(0o600)
        return {**proof, 'execution': execution, 'commit': request['commit'], 'bundleSha256': request['bundleSha256'],
                'artifact': str(artifact), 'sha256': digest, 'bytes': artifact.stat().st_size}
    finally:
        # A failed cleanup fails the operation; no success or credential-removal claim.
        remove_container()
        shutil.rmtree(attempt)


if __name__ == '__main__':
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop_signal)
    try:
        header = sys.stdin.buffer.readline(256 * 1024)
        if not header.endswith(b'\n'):
            fail('HEADER_TOO_LARGE')
        REQUEST = json.loads(header)
        result = main(REQUEST)
        emit({'result': result, 'temporaryCredentialsRemoved': True})
    except Exception as error:
        allowed = {'API_UNHEALTHY', 'API_REVISION_CHANGED', 'DISK_RESERVE', 'MEMORY_RESERVE', 'CONTAINER_OOM',
                   'CONTAINER_FAILED', 'INTERRUPTED_OR_DEADLINE', 'IMAGE_NOT_PREPARED', 'HOST_TOOL_MISSING'}
        emit({'error': str(error) if str(error) in allowed else 'REMOTE_BUILD_FAILED',
              'diagnostics': sorted(FAILURE_DIAGNOSTICS), 'gradleFailures': GRADLE_FAILURES})
        sys.exit(1)
