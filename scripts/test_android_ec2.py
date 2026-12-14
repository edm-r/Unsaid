import importlib.util
import os
import json
import shutil
import subprocess
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('android_runner', Path(__file__).parents[1] / 'infrastructure/android-build/remote-runner.py')
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)


class AndroidRunnerTest(unittest.TestCase):
    def test_failure_diagnostic_is_drained_after_container_process_has_already_exited(self):
        with tempfile.TemporaryDirectory() as directory:
            read_fd, write_fd = os.pipe()
            os.write(write_fd, b'{"diagnostic":"JAVA_HEAP_OOM"}\n{"diagnostic":"SECRET_MUST_BE_DROPPED"}\n')
            os.close(write_fd)
            class Exited:
                returncode = 1
                stdin = io.BytesIO()
                stdout = os.fdopen(read_fd, 'rb', buffering=0)
                def poll(self): return self.returncode
                def wait(self, **_): return self.returncode
            def command(args, **_):
                if '{{.State.Pid}}' in args: return '123'
                if '{{json .State}}' in args: return '{"ExitCode":1,"OOMKilled":false}'
                return ''
            collected = set()
            try:
                with patch.object(runner, 'run', side_effect=command), patch.object(runner.subprocess, 'Popen', return_value=Exited()), \
                        patch.object(runner, 'firewall'), patch.object(runner, 'resources', return_value={}), \
                        patch.object(runner, 'health', return_value='a' * 40), patch.object(runner, 'emit'), \
                        patch.object(runner, 'CONTAINER', None), patch.object(runner, 'NETWORK', None), \
                        patch.object(runner, 'FAILURE_DIAGNOSTICS', collected):
                    with self.assertRaisesRegex(RuntimeError, 'CONTAINER_FAILED'):
                        runner.bounded_container('test-image', 'provision', Path(directory), 'a' * 40)
                self.assertEqual(collected, {'JAVA_HEAP_OOM'})
            finally:
                Exited.stdout.close()

    def test_app_success_requires_java_and_sdk_preflight_acknowledgements(self):
        for confirmed, sdk_confirmed in ((False, False), (False, True), (True, False), (True, True)):
            with self.subTest(java=confirmed, sdk=sdk_confirmed), tempfile.TemporaryDirectory() as directory:
                read_fd, write_fd = os.pipe()
                if confirmed:
                    os.write(write_fd, b'{"check":"JAVA_TEMP_EXECUTION"}\n')
                if sdk_confirmed:
                    os.write(write_fd, b'{"check":"ANDROID_SDK_PACKAGES"}\n')
                os.close(write_fd)
                class Exited:
                    returncode = 0
                    stdin = io.BytesIO()
                    stdout = os.fdopen(read_fd, 'rb', buffering=0)
                    def poll(self): return self.returncode
                    def wait(self, **_): return self.returncode
                def command(args, **_):
                    if '{{.State.Pid}}' in args: return '123'
                    if '{{json .State}}' in args: return '{"ExitCode":0,"OOMKilled":false}'
                    return ''
                try:
                    with patch.object(runner, 'run', side_effect=command), patch.object(runner.subprocess, 'Popen', return_value=Exited()), \
                            patch.object(runner, 'firewall'), patch.object(runner, 'resources', return_value={}), \
                            patch.object(runner, 'health', return_value='a' * 40), patch.object(runner, 'emit'), \
                            patch.object(runner, 'CONTAINER', None), patch.object(runner, 'NETWORK', None), \
                            patch.object(runner, 'cache_directory', return_value=Path(directory)), \
                            patch.object(runner, 'cache_metadata', return_value={'synthetic': 0}), \
                            patch.object(runner, 'persistent_cache_bytes', return_value=0), \
                            patch.object(runner, 'REQUEST', {'commit': 'a' * 40, 'configurationHash': 'b' * 64,
                                                            'profile': 'preview', 'variant': 'universal'}, create=True):
                        if confirmed and sdk_confirmed:
                            result = runner.bounded_container('test-image', 'build', Path(directory), 'a' * 40)
                            self.assertTrue(result['javaTemporaryExecutionVerified'])
                            self.assertTrue(result['sdkPackagesVerified'])
                        else:
                            with self.assertRaisesRegex(RuntimeError, 'SDK_PREFLIGHT_UNCONFIRMED' if confirmed else 'JAVA_PREFLIGHT_UNCONFIRMED'):
                                runner.bounded_container('test-image', 'build', Path(directory), 'a' * 40)
                finally:
                    Exited.stdout.close()

    def test_failure_projection_reconstructs_only_safe_metadata(self):
        value = {'version': 1, 'sectionSeen': True, 'tasks': ['compileKotlin', 'private-task'],
                 'exceptions': ['java.io.IOException', 'private.SecretException'], 'operations': ['write', 'private-command'],
                 'errno': [13, 999], 'sdkPackages': ['build-tools;36.0.0', 'platforms;android-37.0', 'cmake;private', 'ndk;27.1.12297006/private', 'build-tools;٣٦.0.0'],
                 'paths': [{'root': '/work', 'pathHash': 'a' * 64, 'basename': 'private-keystore',
                                             'rawPath': '/work/private', 'content': 'secret',
                                             'stat': {'uid': 1000, 'gid': 1000, 'mode': '0600', 'type': 'file',
                                                      'read': True, 'write': True, 'execute': False, 'private': 'secret'}}],
                 'gradleEnvironment': {'javaTmp': True, 'gradleHome': False, 'javaOptions': True, 'raw': 'secret'}, 'job': 'secret'}
        result = runner.safe_gradle_failure(value)
        self.assertEqual(result['tasks'], ['compileKotlin'])
        self.assertEqual(result['exceptions'], ['java.io.IOException'])
        self.assertEqual(result['errno'], [13])
        self.assertEqual(result['sdkPackages'], ['build-tools;36.0.0', 'platforms;android-37.0'])
        self.assertEqual(result['paths'][0]['stat']['execute'], False)
        self.assertNotIn('basename', result['paths'][0])
        self.assertNotIn('private', json.dumps(result))
        self.assertNotIn('secret', json.dumps(result))
        self.assertIsNone(runner.safe_gradle_failure({'version': 99}))

    def test_ninja_cannot_restore_parallel_jobs_through_agp_arguments(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copy(Path(__file__).parents[1] / 'infrastructure/android-build/ninja-single.sh', root / 'ninja')
            executable = root / 'ninja.real'
            executable.write_text('#!/usr/bin/env python3\nimport json,sys\nprint(json.dumps(sys.argv[1:]))\n')
            executable.chmod(0o700)
            result = subprocess.run(['bash', str(root / 'ninja'), '-j8', '-j', '16', '--jobs=6', '-C', 'build', 'target'],
                                    check=True, capture_output=True, text=True)
            self.assertEqual(json.loads(result.stdout), ['-j1', '-C', 'build', 'target'])

    def test_preflight_recovers_memory_consuming_orphan_before_reserve_check(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            real_stat = Path.stat
            def stat(path, **kwargs):
                current = real_stat(path, **kwargs)
                if path != root:
                    return current
                fields = list(current)
                fields[4] = 1000
                return os.stat_result(fields)
            orphan = {'active': True}
            def recover():
                orphan['active'] = False
            def resources(**_):
                if orphan['active']:
                    raise RuntimeError('MEMORY_RESERVE')
                return {'availableMemoryBytes': 6 * runner.GIB}
            request = {'mode': 'preflight', 'commit': 'a' * 40, 'attemptId': '12345678-1234-1234-1234-123456789abc',
                       'configurationHash': 'b' * 64, 'files': {name: '' for name in runner.FILES}}
            with patch.object(runner, 'ROOT', root), patch.object(Path, 'stat', stat), patch.object(runner.os, 'getuid', return_value=1000), \
                    patch.object(runner.os, 'uname') as uname, patch.object(runner, 'verify_instance'), \
                    patch.object(runner, 'run', return_value=''), patch.object(runner.shutil, 'which', return_value='/usr/bin/tool'), \
                    patch.object(runner, 'recover_abandoned', side_effect=recover), patch.object(runner, 'resources', side_effect=resources), \
                    patch.object(runner, 'health', return_value='a' * 40):
                uname.return_value.machine = 'x86_64'
                result = runner.main(request)
            self.assertTrue(result['preflight'])
            self.assertFalse(orphan['active'])

    def test_firewall_precedes_release_and_covers_private_ipv4_ipv6_and_real_imds_probe(self):
        calls = []
        with patch.object(runner, 'run', side_effect=lambda args, **kwargs: calls.append(args)):
            runner.firewall(123)
        for subnet in runner.BLOCKED:
            self.assertTrue(any(call[-5:] == ['-C', 'OUTPUT', '-d', subnet, '-j', 'DROP'][-5:] for call in calls))
        self.assertTrue(any('ip6tables' in call and call[-3:] == ['-P', 'OUTPUT', 'DROP'] for call in calls))
        self.assertTrue(any('python3' in call and '169.254.169.254' in call[-1] for call in calls))
        allowed = [call for call in calls if 'iptables' in call and call[-1] == 'ACCEPT']
        self.assertEqual(len(allowed), 4)
        for call in allowed:
            self.assertIn('169.254.169.253/32', call)
            self.assertEqual(call[call.index('--dport') + 1], '53')

    def test_orphan_recovery_removes_only_labelled_containers_and_uuid_workspaces_under_exclusive_lock(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            abandoned = root / '12345678-1234-1234-1234-123456789abc'
            abandoned.mkdir()
            (abandoned / 'signing-temporary').write_text('synthetic')
            (root / 'retained-proof.json').write_text('{}')
            calls = []
            def command(args, **_):
                calls.append(args)
                if args[:3] == ['docker', 'ps', '-aq']:
                    return 'a' * 12
                if args[:4] == ['docker', 'network', 'ls', '-q']:
                    return 'b' * 12
                return ''
            # Local CI UID can differ from the EC2-only1000 ownership invariant.
            real_stat = Path.stat
            class Owned:
                st_uid = 1000
                st_mode = 0o40700
            def metadata(path, **kwargs):
                return Owned() if path == abandoned else real_stat(path, **kwargs)
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'run', side_effect=command), patch.object(Path, 'stat', metadata):
                runner.recover_abandoned()
            self.assertFalse(abandoned.exists())
            self.assertTrue((root / 'retained-proof.json').exists())
            self.assertIn(['docker', 'rm', '-f', 'a' * 12], calls)
            self.assertIn(['docker', 'network', 'rm', 'b' * 12], calls)

    def test_missing_container_does_not_prevent_network_cleanup(self):
        calls = []
        def command(args, **_):
            calls.append(args)
            return 'abc123' if args[:3] == ['docker', 'network', 'ls'] else ''
        with patch.object(runner, 'CONTAINER', 'unsaid-android-test'), patch.object(runner, 'NETWORK', 'unsaid-android-test'), patch.object(runner, 'run', side_effect=command):
            runner.remove_container()
        self.assertIn(['docker', 'network', 'rm', 'unsaid-android-test'], calls)

    def test_private_bundle_bounds_and_file_allowlist_are_enforced_before_disk(self):
        request = {'mode': 'build', 'commit': 'a' * 40, 'attemptId': '12345678-1234-1234-1234-123456789abc',
                   'configurationHash': 'b' * 64, 'files': {name: '' for name in runner.FILES},
                   'bundleBytes': 42, 'bundleSha256': 'c' * 64, 'runnerHash': 'd' * 64,
                   'profile': 'preview', 'variant': 'universal'}
        request['buildConfigurationHash'] = runner.build_configuration_hash(request)
        runner.validate(request)
        for value in (0, runner.GIB * 3):
            with self.assertRaisesRegex(RuntimeError, 'BUNDLE_INVALID'):
                runner.validate({**request, 'bundleBytes': value})
        with self.assertRaisesRegex(RuntimeError, 'FILES_INVALID'):
            runner.validate({**request, 'files': {**request['files'], '../../secret': ''}})
        for update in ({'variant': 'arm64'}, {'profile': 'production'}, {'runnerHash': '0' * 64}, {'buildConfigurationHash': '0' * 64}):
            with self.assertRaises(RuntimeError):
                runner.validate({**request, **update})


if __name__ == '__main__':
    unittest.main()
