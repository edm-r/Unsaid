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
import stat
import subprocess
import sys
import time
import urllib.request
import zipfile

ROOT = Path('/opt/unsaid/mobile-builds')
GIB = 1024 ** 3
CACHE_NAME = 'cache-v2'
CACHE_LIMIT = 8 * GIB
CACHE_BUCKETS = {
    'gradle-modules': '/work/gradle/caches/modules-2',
    'gradle-wrapper': '/work/gradle/wrapper/dists',
    'gradle-build': '/work/gradle-build-cache',
    'pnpm-store': '/work/pnpm-store',
    # npm configuration, authentication and _logs are deliberately ephemeral.
    'npm-cacache': '/work/npm-cache/_cacache',
}
FILES = ('Dockerfile', 'provision.sh', 'entrypoint.mjs', 'diagnostics.mjs', 'build-settings.mjs', 'java-preflight.mjs', 'sdk-preflight.mjs', 'gradle-failure.mjs', 'ninja-single.sh')
SDK_INPUTS = ('Dockerfile', 'provision.sh', 'sdk-preflight.mjs', 'ninja-single.sh')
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
COMMAND_FAILURES = []
COMMAND_STAGE = 'WORK'
COMMAND_FAMILIES = {'du', 'df', 'docker', 'sudo', 'nsenter', 'python3', 'iptables', 'ip6tables', 'other'}
DOCKER_OPERATIONS = {'info', 'inspect', 'create', 'start', 'rm', 'network', 'image', 'build', 'commit', 'cp'}
COMMAND_FAILURE_LIMIT = 8
COMMAND_MILLISECONDS_LIMIT = 24 * 60 * 60 * 1000


def checked_cache_directory(path, create=False):
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        fail('CACHE_DIRECTORY_INVALID')
    return path


def cache_directory(key, create=False):
    if not isinstance(key, str) or not re.fullmatch('[a-f0-9]{64}', key):
        fail('CACHE_KEY_INVALID')
    base = checked_cache_directory(ROOT / CACHE_NAME, create=create)
    return checked_cache_directory(base / key, create=create)


def cache_metadata(key):
    base = cache_directory(key)
    if {item.name for item in base.iterdir()} - set(CACHE_BUCKETS):
        fail('CACHE_DIRECTORY_INVALID')
    result = {name: 0 for name in CACHE_BUCKETS}
    present = []
    for name in CACHE_BUCKETS:
        directory = base / name
        if directory.exists() or directory.is_symlink():
            checked_cache_directory(directory)
            present.append(name)
    if present:
        # Reused caches can take longer to traverse under I/O contention. Keep
        # one bounded scan; no filenames/content enter the protocol. The
        # synchronous monitor waits here before checking health/heartbeat.
        lines = run(['du', '-s', '-B1', '--', *[str(base / name) for name in present]], timeout=30).splitlines()
        if len(lines) != len(present):
            fail('CACHE_METADATA_INVALID')
        for name, line in zip(present, lines):
            measured = line.split()[0]
            if not measured.isdigit():
                fail('CACHE_METADATA_INVALID')
            result[name] = int(measured)
    return result


def maintain_persistent_cache():
    # Only under ROOT/lock and after labelled builders have been removed. The
    # budget covers all toolchain keys, never API volumes, artifacts or sources.
    base = ROOT / CACHE_NAME
    if not base.exists() and not base.is_symlink():
        return
    checked_cache_directory(base)
    keys = [item.name for item in base.iterdir()]
    sizes = {key: sum(cache_metadata(key).values()) for key in keys}
    if sum(sizes.values()) > CACHE_LIMIT or shutil.disk_usage(ROOT).free < 30 * GIB:
        for key in keys:
            shutil.rmtree(cache_directory(key))


def persistent_cache_bytes():
    base = checked_cache_directory(ROOT / CACHE_NAME)
    return sum(sum(cache_metadata(item.name).values()) for item in base.iterdir())


def prepare_persistent_cache(attempt, key):
    base = cache_directory(key, create=True)
    if {item.name for item in base.iterdir()} - set(CACHE_BUCKETS):
        fail('CACHE_DIRECTORY_INVALID')
    for name, target in CACHE_BUCKETS.items():
        checked_cache_directory(base / name, create=True)
        (attempt / target.removeprefix('/')).mkdir(mode=0o700, parents=True, exist_ok=True)
    metadata = cache_metadata(key)
    if sum(metadata.values()) > CACHE_LIMIT:
        fail('CACHE_BUDGET_EXCEEDED')
    return metadata


def build_configuration_hash(request):
    value = {name: request[name] for name in ('configurationHash', 'runnerHash', 'profile', 'variant')}
    return hashlib.sha256(json.dumps(value, separators=(',', ':')).encode()).hexdigest()


def artifact_abis(path, variant):
    expected = {'arm64-v8a'} if variant == 'arm64' else {'armeabi-v7a', 'arm64-v8a', 'x86', 'x86_64'}
    with zipfile.ZipFile(path) as archive:
        if len(archive.infolist()) > 100000:
            fail('ARTIFACT_INVALID')
        abis = {item.filename.split('/')[1] for item in archive.infolist()
                if re.fullmatch(r'lib/[^/]+/[^/]+\.so', item.filename) and item.file_size > 0}
    if abis != expected:
        fail('ARTIFACT_ABI_INVALID')
    return sorted(abis)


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


def safe_command_failure(value):
    if not isinstance(value, dict) or value.get('version') != 1 or type(value.get('version')) is not int:
        return None
    if any(type(value.get(key)) is not str for key in ('family', 'kind', 'stage')):
        return None
    if value['family'] not in COMMAND_FAMILIES or value['kind'] not in {'TIMEOUT', 'EXIT', 'OS'} or value['stage'] not in {'WORK', 'CLEANUP'}:
        return None
    if any(type(value.get(key)) is not int or not 0 <= value[key] <= COMMAND_MILLISECONDS_LIMIT for key in ('timeoutMs', 'elapsedMs')):
        return None
    result = {key: value[key] for key in ('version', 'family', 'kind', 'stage', 'timeoutMs', 'elapsedMs')}
    if value['family'] == 'docker' and type(value.get('operation')) is str and value['operation'] in DOCKER_OPERATIONS:
        result['operation'] = value['operation']
    if value['kind'] == 'EXIT':
        code = value.get('exitCode')
        if type(code) is not int or not -255 <= code <= 255 or code == 0:
            return None
        result['exitCode'] = code
    if value['kind'] == 'OS' and type(value.get('errno')) is int and 1 <= value['errno'] <= 255:
        result['errno'] = value['errno']
    return result


def record_command_failure(args, kind, timeout, started, **numbers):
    # Reconstruct metadata from fixed literals and bounded numbers. Never retain
    # argv, paths, input/output, environment or an exception's text/attributes.
    if type(timeout) not in (int, float) or not 0 <= timeout <= COMMAND_MILLISECONDS_LIMIT / 1000:
        return
    family = args[0] if args and type(args[0]) is str and args[0] in COMMAND_FAMILIES else 'other'
    if args[:3] == ['sudo', '-n', 'nsenter']:
        family = 'nsenter'
    value = {'version': 1, 'family': family, 'kind': kind, 'stage': COMMAND_STAGE,
             'timeoutMs': round(timeout * 1000),
             'elapsedMs': max(0, min(COMMAND_MILLISECONDS_LIMIT, round((time.monotonic() - started) * 1000))),
             **numbers}
    if family == 'docker' and len(args) > 1 and type(args[1]) is str and args[1] in DOCKER_OPERATIONS:
        value['operation'] = args[1]
    projected = safe_command_failure(value)
    if projected is not None:
        COMMAND_FAILURES.append(projected)
        del COMMAND_FAILURES[:-COMMAND_FAILURE_LIMIT]


def failure_response(error):
    allowed = {'API_UNHEALTHY', 'API_REVISION_CHANGED', 'DISK_RESERVE', 'MEMORY_RESERVE', 'CONTAINER_OOM',
               'CONTAINER_FAILED', 'INTERRUPTED_OR_DEADLINE', 'IMAGE_NOT_PREPARED', 'HOST_TOOL_MISSING',
               'CACHE_BUDGET_EXCEEDED', 'CACHE_DIRECTORY_INVALID', 'CACHE_KEY_INVALID', 'CACHE_METADATA_INVALID',
               'ARTIFACT_ABI_INVALID', 'BUILD_CONFIGURATION_INVALID', 'VARIANT_INVALID'}
    # Only fail(CODE)'s exact RuntimeError argument can become a public code.
    # Never stringify an exception, including TimeoutExpired's sensitive argv.
    code = error.args[0] if type(error) is RuntimeError and len(error.args) == 1 and type(error.args[0]) is str else None
    return {'error': code if code in allowed else 'REMOTE_BUILD_FAILED',
            'diagnostics': sorted(FAILURE_DIAGNOSTICS), 'gradleFailures': GRADLE_FAILURES,
            'commandFailures': [projected for value in COMMAND_FAILURES if (projected := safe_command_failure(value)) is not None]}


def run(args, timeout=60, input_data=None):
    command = args
    if args[0] == 'docker':
        args = ['sudo', '-n', *args]
    started = time.monotonic()
    try:
        result = subprocess.run(args, input=input_data, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        record_command_failure(command, 'TIMEOUT', timeout, started)
        raise
    except OSError as error:
        record_command_failure(command, 'OS', timeout, started, errno=error.errno)
        raise
    if result.returncode:
        record_command_failure(command, 'EXIT', timeout, started, exitCode=result.returncode)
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
        for name, target in CACHE_BUCKETS.items():
            args += ['--mount', 'type=bind,src=' + str(cache_directory(REQUEST['configurationHash']) / name) + ',dst=' + target]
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
            child.stdin.write(json.dumps({'commit': REQUEST['commit'], 'auth': auth,
                                          'profile': REQUEST['profile'], 'variant': REQUEST['variant']}).encode())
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
                if mode == 'build' and persistent_cache_bytes() > CACHE_LIMIT:
                    fail('CACHE_BUDGET_EXCEEDED')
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


def sdk_configuration_hash(context):
    digest = hashlib.sha256()
    for name in SDK_INPUTS:
        digest.update(name.encode() + b'\0' + (context / name).read_bytes())
    return digest.hexdigest()


def checked_image(proof, tag, configuration_hash):
    image = run(['docker', 'image', 'inspect', '--format', '{{.Id}}', tag])
    if not re.fullmatch('sha256:[a-f0-9]{64}', image) or image != proof.get('imageId') or proof.get('configurationHash') != configuration_hash:
        fail('IMAGE_CHANGED')
    return image


def verify_sdk_layers(sdk_image, image):
    lines = run(['docker', 'image', 'inspect', '--format', '{{json .RootFS.Layers}}', sdk_image, image]).splitlines()
    if len(lines) != 2:
        fail('IMAGE_CHANGED')
    sdk_layers, layers = (json.loads(line) for line in lines)
    if not all(isinstance(value, list) and value and all(isinstance(layer, str) and re.fullmatch('sha256:[a-f0-9]{64}', layer) for layer in value) for value in (sdk_layers, layers)):
        fail('IMAGE_CHANGED')
    if layers[:len(sdk_layers)] != sdk_layers or len(layers) not in (len(sdk_layers), len(sdk_layers) + 1):
        fail('IMAGE_CHANGED')


def prepare_image(context, attempt, revision, configuration_hash):
    tag = 'unsaid-android-toolchain:' + configuration_hash[:24]
    metadata = ROOT / (configuration_hash + '.json')
    sdk_hash = sdk_configuration_hash(context)
    if metadata.exists():
        proof = json.loads(metadata.read_text())
        checked_image(proof, tag, configuration_hash)
        if proof.get('sdkConfigurationHash') != sdk_hash or not re.fullmatch('sha256:[a-f0-9]{64}', proof.get('sdkImageId', '')) or proof.get('sdkLayersVerified') is not True:
            fail('IMAGE_CHANGED')
        verify_sdk_layers(proof['sdkImageId'], proof['imageId'])
        return {**proof, 'preparation': {'sdkImageReused': True, 'runtimeImageReused': True}}
    sdk_tag = 'unsaid-android-sdk:' + sdk_hash[:24]
    sdk_metadata = ROOT / ('sdk-' + sdk_hash + '.json')
    reused = sdk_metadata.exists()
    if reused:
        sdk_proof = json.loads(sdk_metadata.read_text())
        sdk_image = checked_image(sdk_proof, sdk_tag, sdk_hash)
    else:
        # The pinned base is already used by the API. Never pull/decompress a
        # new base or execute installation in an unbounded Docker build step.
        dockerfile = (context / 'Dockerfile').read_text()
        if re.search(r'^\s*(RUN|ONBUILD|ADD)\b', dockerfile, re.I | re.M):
            fail('UNBOUNDED_IMAGE_STEP')
        base = re.search(r'^FROM (node:22-bookworm-slim@sha256:[a-f0-9]{64})$', dockerfile, re.M)
        if not base:
            fail('BASE_IMAGE_INVALID')
        run(['docker', 'image', 'inspect', base[1]])
        bootstrap = 'unsaid-android-bootstrap:' + sdk_hash[:24]
        run(['docker', 'build', '--pull=false', '--network=none', '--tag', bootstrap, str(context)], timeout=600)
        execution = bounded_container(bootstrap, 'provision', attempt, revision)
        run(['docker', 'cp', CONTAINER + ':/opt/unsaid-builder/toolchain.json', str(attempt / 'toolchain.json')])
        toolchain = json.loads((attempt / 'toolchain.json').read_text())
        sdk_image = run(['docker', 'commit', CONTAINER, sdk_tag], timeout=180)
        if not re.fullmatch('sha256:[a-f0-9]{64}', sdk_image):
            fail('IMAGE_INVALID')
        sdk_proof = {'imageId': sdk_image, 'configurationHash': sdk_hash, 'toolchain': toolchain, 'provisioning': execution}
        sdk_metadata.write_text(json.dumps(sdk_proof))
        sdk_metadata.chmod(0o600)
    # Runtime helpers retain their complete byte hash and a distinct immutable
    # image ID. Replacing helpers never silently reuses an older entrypoint.
    runtime = context / 'Runtime.Dockerfile'
    # BuildKit resolves local tags, not config digests as FROM image names. The
    # tag is checked against its immutable ID before and after; the resulting
    # rootfs layers must independently retain exactly that SDK base.
    runtime.write_text('FROM ' + sdk_tag + '\nCOPY ' + ' '.join(FILES[1:]) + ' /opt/unsaid-builder/\n')
    run(['docker', 'build', '--pull=false', '--network=none', '--file', str(runtime), '--tag', tag, str(context)], timeout=600)
    image = run(['docker', 'image', 'inspect', '--format', '{{.Id}}', tag])
    if not re.fullmatch('sha256:[a-f0-9]{64}', image):
        fail('IMAGE_INVALID')
    checked_image(sdk_proof, sdk_tag, sdk_hash)
    verify_sdk_layers(sdk_image, image)
    proof = {**sdk_proof, 'imageId': image, 'configurationHash': configuration_hash,
             'sdkImageId': sdk_image, 'sdkConfigurationHash': sdk_hash, 'sdkLayersVerified': True}
    metadata.write_text(json.dumps(proof))
    metadata.chmod(0o600)
    return {**proof, 'preparation': {'sdkImageReused': reused, 'runtimeImageReused': False}}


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
    if request['mode'] == 'build':
        if (request.get('profile'), request.get('variant')) not in (('preview', 'universal'), ('preview-arm64', 'arm64')):
            fail('VARIANT_INVALID')
        if not re.fullmatch('[a-f0-9]{64}', request.get('runnerHash', '')) or request.get('buildConfigurationHash') != build_configuration_hash(request):
            fail('BUILD_CONFIGURATION_INVALID')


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
    global COMMAND_STAGE
    for command in ('docker', 'sudo', 'nsenter', 'iptables', 'ip6tables'):
        if not shutil.which(command):
            fail('HOST_TOOL_MISSING')
    run(['sudo', '-n', 'true'])
    run(['docker', 'info', '--format', '{{.OSType}}'])
    # An orphan may itself consume the reserve. Recover under the lock before
    # checking availability, including on preflight, or retries can deadlock.
    recover_abandoned()
    maintain_persistent_cache()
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
            return prepare_image(context, attempt, revision, request['configurationHash'])
        if not metadata.exists():
            fail('IMAGE_NOT_PREPARED')
        proof = json.loads(metadata.read_text())
        image = checked_image(proof, tag, request['configurationHash'])
        (attempt / 'input').mkdir(mode=0o700)
        (attempt / 'work').mkdir(mode=0o700)
        cache_before = prepare_persistent_cache(attempt, request['configurationHash'])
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
        abis = artifact_abis(output, request['variant'])
        if persistent_cache_bytes() > CACHE_LIMIT:
            fail('CACHE_BUDGET_EXCEEDED')
        cache = {'version': 1, 'key': request['configurationHash'], 'budgetBytes': CACHE_LIMIT,
                 'beforeBytes': cache_before, 'afterBytes': cache_metadata(request['configurationHash']),
                 'commit': request['commit'], 'profile': request['profile'], 'variant': request['variant'],
                 'buildConfigurationHash': request['buildConfigurationHash']}
        digest = hashlib.file_digest(output.open('rb'), 'sha256').hexdigest()
        artifact = ROOT / (request['attemptId'] + '.apk')
        output.rename(artifact)
        artifact.chmod(0o600)
        return {**proof, 'execution': execution, 'commit': request['commit'], 'bundleSha256': request['bundleSha256'],
                'artifact': str(artifact), 'sha256': digest, 'bytes': artifact.stat().st_size,
                'profile': request['profile'], 'variant': request['variant'], 'abis': abis,
                'buildConfigurationHash': request['buildConfigurationHash'], 'cache': cache}
    finally:
        # A failed cleanup fails the operation; no success or credential-removal claim.
        previous_stage = COMMAND_STAGE
        COMMAND_STAGE = 'CLEANUP'
        try:
            remove_container()
            shutil.rmtree(attempt)
            maintain_persistent_cache()
        finally:
            COMMAND_STAGE = previous_stage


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
        emit(failure_response(error))
        sys.exit(1)
