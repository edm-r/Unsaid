import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('android_command_runner', Path(__file__).parents[1] / 'infrastructure/android-build/remote-runner.py')
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)
SECRET = 'synthetic-private-value-never-report'


class AndroidCommandFailuresTest(unittest.TestCase):
    def setUp(self):
        self.failures = []
        for name, value in [('COMMAND_FAILURES', self.failures), ('COMMAND_STAGE', 'WORK')]:
            context = patch.object(runner, name, value)
            context.start()
            self.addCleanup(context.stop)

    def test_timeout_keeps_original_deadline_and_exception_without_sensitive_attributes(self):
        error = subprocess.TimeoutExpired(['du', SECRET], 5, output=SECRET.encode(), stderr=SECRET.encode())
        with patch.object(runner.subprocess, 'run', side_effect=error) as command, \
                patch.object(runner.time, 'monotonic', side_effect=[10, 15.012]):
            with self.assertRaises(subprocess.TimeoutExpired) as caught:
                runner.run(['du', '-s', '-B1', SECRET], timeout=5, input_data=SECRET.encode())
        self.assertIs(caught.exception, error)
        self.assertEqual(command.call_args.kwargs['timeout'], 5)
        self.assertEqual(command.call_args.kwargs['input'], SECRET.encode())
        self.assertEqual(self.failures, [{'version': 1, 'family': 'du', 'kind': 'TIMEOUT', 'stage': 'WORK',
                                        'timeoutMs': 5000, 'elapsedMs': 5012}])
        self.assertNotIn(SECRET, json.dumps(self.failures))

    def test_nonzero_exit_keeps_historical_error_and_docker_operation_only(self):
        result = subprocess.CompletedProcess(['docker', SECRET], 125, stdout=SECRET.encode())
        with patch.object(runner.subprocess, 'run', return_value=result) as command, \
                patch.object(runner.time, 'monotonic', side_effect=[10, 10.02]):
            with self.assertRaisesRegex(RuntimeError, '^HOST_COMMAND_FAILED$'):
                runner.run(['docker', 'inspect', SECRET])
        self.assertEqual(command.call_args.args[0], ['sudo', '-n', 'docker', 'inspect', SECRET])
        self.assertEqual(self.failures, [{'version': 1, 'family': 'docker', 'kind': 'EXIT', 'stage': 'WORK',
                                        'timeoutMs': 60000, 'elapsedMs': 20, 'operation': 'inspect', 'exitCode': 125}])
        self.assertNotIn(SECRET, json.dumps(self.failures))

    def test_os_failure_keeps_only_bounded_errno_and_unknown_command_is_other(self):
        error = FileNotFoundError(2, SECRET, '/private/' + SECRET)
        with patch.object(runner.subprocess, 'run', side_effect=error), \
                patch.object(runner.time, 'monotonic', side_effect=[10, 10.001]):
            with self.assertRaises(FileNotFoundError) as caught:
                runner.run(['/private/' + SECRET, SECRET])
        self.assertIs(caught.exception, error)
        self.assertEqual(self.failures[0]['family'], 'other')
        self.assertEqual(self.failures[0]['kind'], 'OS')
        self.assertEqual(self.failures[0]['errno'], 2)
        self.assertNotIn(SECRET, json.dumps(self.failures))

    def test_success_does_not_record_a_failure_or_change_captured_output(self):
        with patch.object(runner.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, stdout=b'fixed-result\n')):
            self.assertEqual(runner.run(['du', SECRET], timeout=5), 'fixed-result')
        self.assertEqual(self.failures, [])

    def test_response_never_stringifies_exceptions_and_keeps_historical_codes(self):
        class SensitiveError(Exception):
            def __str__(self):
                raise AssertionError('exception text must never be evaluated')
        self.assertEqual(runner.failure_response(SensitiveError(SECRET))['error'], 'REMOTE_BUILD_FAILED')
        self.assertEqual(runner.failure_response(RuntimeError(SECRET))['error'], 'REMOTE_BUILD_FAILED')
        self.assertEqual(runner.failure_response(RuntimeError('CONTAINER_FAILED'))['error'], 'CONTAINER_FAILED')
        response = runner.failure_response(subprocess.TimeoutExpired([SECRET], 5, output=SECRET.encode()))
        self.assertNotIn(SECRET, json.dumps(response))
        self.assertNotIn('temporaryCredentialsRemoved', response)

    def test_diagnostic_projection_cannot_replace_an_original_failure_with_an_invalid_timeout(self):
        error = subprocess.TimeoutExpired([SECRET], None)
        with patch.object(runner.subprocess, 'run', side_effect=error):
            with self.assertRaises(subprocess.TimeoutExpired) as caught:
                runner.run(['du', SECRET], timeout=None)
        self.assertIs(caught.exception, error)
        self.assertEqual(self.failures, [])

    def test_projection_drops_extra_fields_and_refuses_malformed_enums_and_numbers(self):
        valid = {'version': 1, 'family': 'docker', 'kind': 'OS', 'stage': 'CLEANUP',
                 'timeoutMs': 5000, 'elapsedMs': 5012, 'errno': 13,
                 'operation': SECRET, 'args': [SECRET], 'env': {'EXPO_TOKEN': SECRET},
                 'input': SECRET, 'output': SECRET, 'exception': SECRET}
        self.assertEqual(runner.safe_command_failure(valid), {key: valid[key] for key in
                         ['version', 'family', 'kind', 'stage', 'timeoutMs', 'elapsedMs', 'errno']})
        for key, value in [('version', True), ('family', {}), ('family', SECRET), ('kind', SECRET),
                           ('stage', []), ('timeoutMs', -1), ('timeoutMs', 86400001),
                           ('elapsedMs', float('nan')), ('elapsedMs', True)]:
            with self.subTest(key=key, value=value):
                self.assertIsNone(runner.safe_command_failure({**valid, key: value}))
        self.assertNotIn('errno', runner.safe_command_failure({**valid, 'errno': 999}))
        for value in [0, 256, -256, '1', True]:
            self.assertIsNone(runner.safe_command_failure({**valid, 'kind': 'EXIT', 'exitCode': value}))

    def test_recent_bounded_metadata_preserves_work_and_cleanup_as_distinct_events(self):
        with patch.object(runner.time, 'monotonic', return_value=1):
            for index in range(10):
                runner.record_command_failure(['du', SECRET], 'TIMEOUT', 5, 0)
            runner.COMMAND_STAGE = 'CLEANUP'
            runner.record_command_failure(['sudo', '-n', 'nsenter', SECRET], 'OS', 60, 0, errno=13)
        self.assertEqual(len(self.failures), runner.COMMAND_FAILURE_LIMIT)
        self.assertEqual(self.failures[-2]['stage'], 'WORK')
        self.assertEqual(self.failures[-1]['stage'], 'CLEANUP')
        self.assertEqual(self.failures[-1]['family'], 'nsenter')
        self.assertNotIn(SECRET, json.dumps(self.failures))

    def test_cleanup_failure_preserves_primary_timeout_and_does_not_become_success(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            contents = {name: name.encode() for name in runner.FILES}
            digest = hashlib.sha256()
            for name, data in contents.items():
                digest.update(name.encode() + b'\0' + data)
            request = {'mode': 'prepare', 'attemptId': '12345678-1234-1234-1234-123456789abc',
                       'configurationHash': digest.hexdigest(),
                       'files': {name: base64.b64encode(data).decode() for name, data in contents.items()}}
            def command(args, **_):
                if args[0] == 'du':
                    raise subprocess.TimeoutExpired([SECRET], 5, output=SECRET.encode())
                return subprocess.CompletedProcess(args, 7 if args[:4] == ['sudo', '-n', 'docker', 'rm'] else 0, stdout=b'')
            with patch.object(runner, 'ROOT', root), patch.object(runner.shutil, 'which', return_value='/fixed/tool'), \
                    patch.object(runner, 'recover_abandoned'), patch.object(runner, 'maintain_persistent_cache'), \
                    patch.object(runner, 'resources', return_value={}), patch.object(runner, 'health', return_value='a' * 40), \
                    patch.object(runner.subprocess, 'run', side_effect=command), \
                    patch.object(runner, 'prepare_image', side_effect=lambda *_: runner.run(['du', SECRET], timeout=5)), \
                    patch.object(runner, 'remove_container', side_effect=lambda: runner.run(['docker', 'rm', SECRET])):
                with self.assertRaisesRegex(RuntimeError, '^HOST_COMMAND_FAILED$'):
                    runner.locked_main(request)
            self.assertEqual([(value['kind'], value['stage']) for value in self.failures], [('TIMEOUT', 'WORK'), ('EXIT', 'CLEANUP')])
            self.assertEqual(runner.COMMAND_STAGE, 'WORK')
            self.assertNotIn(SECRET, json.dumps(self.failures))
            self.assertTrue((root / request['attemptId']).exists())


if __name__ == '__main__':
    unittest.main()
