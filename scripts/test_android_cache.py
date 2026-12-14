import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

SPEC = importlib.util.spec_from_file_location('android_cache_runner', Path(__file__).parents[1] / 'infrastructure/android-build/remote-runner.py')
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)
KEY = 'a' * 64


class AndroidCacheTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.attempt = self.root / 'attempt'
        self.attempt.mkdir()
        self.addCleanup(self.temporary.cleanup)
        self.root_patch = patch.object(runner, 'ROOT', self.root)
        self.root_patch.start()
        self.addCleanup(self.root_patch.stop)
        self.real_run = runner.run
        self.run_patch = patch.object(runner, 'run', side_effect=lambda args, **_: '\n'.join('4096\tprivate-name-not-reported' for _ in args[4:]) if args[:3] == ['du', '-s', '-B1'] else '')
        self.run_patch.start()
        self.addCleanup(self.run_patch.stop)

    def test_only_explicit_dependency_and_compiler_caches_are_mounted(self):
        before = runner.prepare_persistent_cache(self.attempt, KEY)
        self.assertEqual(set(before), set(runner.CACHE_BUCKETS))
        self.assertEqual(set(item.name for item in runner.cache_directory(KEY).iterdir()), set(runner.CACHE_BUCKETS))
        self.assertIn('/work/npm-cache/_cacache', runner.CACHE_BUCKETS.values())
        for private in ('/home/node', '/work/eas', '/work/source', '/work/gradle', '/work/npm-cache'):
            self.assertNotIn(private, runner.CACHE_BUCKETS.values())
        for target in runner.CACHE_BUCKETS.values():
            self.assertTrue((self.attempt / target.removeprefix('/')).is_dir())

    def test_toolchain_keys_are_separate_and_directory_traversal_is_refused(self):
        runner.prepare_persistent_cache(self.attempt, KEY)
        runner.prepare_persistent_cache(self.attempt, 'b' * 64)
        self.assertNotEqual(runner.cache_directory(KEY), runner.cache_directory('b' * 64))
        for key in ('../outside', '', 'A' * 64):
            with self.assertRaisesRegex(RuntimeError, 'CACHE_KEY_INVALID'):
                runner.cache_directory(key)

    def test_symlink_namespace_or_bucket_is_refused(self):
        outside = self.root / 'outside'
        outside.mkdir()
        base = self.root / runner.CACHE_NAME
        base.symlink_to(outside)
        with self.assertRaisesRegex(RuntimeError, 'CACHE_DIRECTORY_INVALID'):
            runner.prepare_persistent_cache(self.attempt, KEY)
        base.unlink()
        runner.prepare_persistent_cache(self.attempt, KEY)
        bucket = runner.cache_directory(KEY) / 'npm-cacache'
        bucket.rmdir()
        bucket.symlink_to(outside)
        with self.assertRaisesRegex(RuntimeError, 'CACHE_DIRECTORY_INVALID'):
            runner.cache_metadata(KEY)

    def test_shared_permissions_and_unexpected_entries_fail_closed(self):
        runner.prepare_persistent_cache(self.attempt, KEY)
        base = runner.cache_directory(KEY)
        base.chmod(0o755)
        with self.assertRaisesRegex(RuntimeError, 'CACHE_DIRECTORY_INVALID'):
            runner.cache_metadata(KEY)
        base.chmod(0o700)
        (base / 'credentials.json').write_text('synthetic-only')
        with self.assertRaisesRegex(RuntimeError, 'CACHE_DIRECTORY_INVALID'):
            runner.maintain_persistent_cache()

    def test_budget_covers_all_toolchain_keys_and_preserves_noncache_data(self):
        runner.prepare_persistent_cache(self.attempt, KEY)
        runner.prepare_persistent_cache(self.attempt, 'b' * 64)
        keep = [self.attempt / 'keep', self.root / 'retained.apk', self.root / 'toolchain.json']
        for path in keep:
            path.write_text('retained')
        with patch.object(runner, 'cache_metadata', return_value={'gradle-modules': 5 * runner.GIB}):
            runner.maintain_persistent_cache()
        self.assertFalse(list((self.root / runner.CACHE_NAME).iterdir()))
        self.assertTrue(all(path.exists() for path in keep))

    def test_low_disk_clears_only_regenerable_cache(self):
        runner.prepare_persistent_cache(self.attempt, KEY)
        with patch.object(runner.shutil, 'disk_usage', return_value=shutil._ntuple_diskusage(1, 1, 29 * runner.GIB)):
            runner.maintain_persistent_cache()
        self.assertTrue(self.attempt.exists())
        self.assertFalse(list((self.root / runner.CACHE_NAME).iterdir()))

    def test_partial_initialization_and_orphan_cleanup_keep_cache_namespace(self):
        (self.root / runner.CACHE_NAME).mkdir(mode=0o700)
        (self.root / runner.CACHE_NAME / KEY).mkdir(mode=0o700)
        self.assertEqual(sum(runner.cache_metadata(KEY).values()), 0)
        runner.prepare_persistent_cache(self.attempt, KEY)
        runner.recover_abandoned()
        self.assertTrue(runner.cache_directory(KEY).is_dir())

    def test_metadata_rejects_invalid_measurements_without_exposing_paths(self):
        runner.prepare_persistent_cache(self.attempt, KEY)
        with patch.object(runner, 'run', return_value='private-path-without-count'):
            with self.assertRaisesRegex(RuntimeError, 'CACHE_METADATA_INVALID'):
                runner.cache_metadata(KEY)
        self.assertNotIn('private', json.dumps(runner.cache_metadata(KEY)))

    def metadata_scan(self, seconds, counts):
        def command(args, **kwargs):
            timeout = kwargs['timeout']
            if timeout is None or not 0 < timeout <= 30:
                raise AssertionError('cache scan must keep a finite thirty-second maximum')
            if seconds > timeout:
                raise subprocess.TimeoutExpired(args, timeout, output=b'private-cache-path')
            output = '\n'.join(str(counts[Path(path).name]) + '\tprivate-cache-path' for path in args[4:])
            return subprocess.CompletedProcess(args, 0, stdout=output.encode())
        return command

    def test_slow_valid_scan_still_measures_cache_before_and_during_build_without_eviction(self):
        runner.prepare_persistent_cache(self.attempt, KEY)
        counts = {name: 4096 for name in runner.CACHE_BUCKETS}
        counts['gradle-modules'] = 2 * runner.GIB
        with patch.object(runner, 'run', wraps=self.real_run), \
                patch.object(runner.subprocess, 'run', side_effect=self.metadata_scan(8, counts)), \
                patch.object(runner.shutil, 'disk_usage', return_value=shutil._ntuple_diskusage(1, 1, 40 * runner.GIB)), \
                patch.object(runner.shutil, 'rmtree') as remove:
            runner.maintain_persistent_cache()
            self.assertEqual(runner.prepare_persistent_cache(self.attempt, KEY), counts)
            self.assertEqual(runner.persistent_cache_bytes(), sum(counts.values()))
            remove.assert_not_called()
        self.assertTrue(all((runner.cache_directory(KEY) / name).is_dir() for name in counts))

    def test_slow_completed_scan_cannot_bypass_the_cache_budget(self):
        runner.prepare_persistent_cache(self.attempt, KEY)
        counts = {name: 0 for name in runner.CACHE_BUCKETS}
        counts['gradle-modules'] = runner.CACHE_LIMIT + 4096
        with patch.object(runner, 'run', wraps=self.real_run), \
                patch.object(runner.subprocess, 'run', side_effect=self.metadata_scan(8, counts)):
            with self.assertRaisesRegex(RuntimeError, '^CACHE_BUDGET_EXCEEDED$'):
                runner.prepare_persistent_cache(self.attempt, KEY)
            self.assertGreater(runner.persistent_cache_bytes(), runner.CACHE_LIMIT)

    def test_hung_scan_fails_closed_without_eviction_or_success_and_redacts_paths(self):
        runner.prepare_persistent_cache(self.attempt, KEY)
        failures = []
        counts = {name: 4096 for name in runner.CACHE_BUCKETS}
        with patch.object(runner, 'run', wraps=self.real_run), \
                patch.object(runner.subprocess, 'run', side_effect=self.metadata_scan(31, counts)) as scan, \
                patch.object(runner, 'COMMAND_FAILURES', failures), patch.object(runner, 'COMMAND_STAGE', 'WORK'), \
                patch.object(runner.time, 'monotonic', side_effect=[1, 31.005]), \
                patch.object(runner.shutil, 'rmtree') as remove:
            with self.assertRaises(subprocess.TimeoutExpired) as caught:
                runner.maintain_persistent_cache()
            self.assertEqual(scan.call_count, 1)
            self.assertLess(caught.exception.timeout, 31)
            response = runner.failure_response(caught.exception)
            self.assertEqual(response['error'], 'REMOTE_BUILD_FAILED')
            self.assertNotIn('temporaryCredentialsRemoved', response)
            self.assertEqual([(event['family'], event['kind'], event['stage']) for event in response['commandFailures']],
                             [('du', 'TIMEOUT', 'WORK')])
            self.assertNotIn('private', json.dumps(response))
            remove.assert_not_called()
        self.assertTrue(runner.cache_directory(KEY).is_dir())

    def test_archive_abis_are_checked_independently_of_claimed_profile(self):
        artifact = self.root / 'app.apk'
        with zipfile.ZipFile(artifact, 'w') as archive:
            archive.writestr('lib/arm64-v8a/libexample.so', b'synthetic-native-library')
        self.assertEqual(runner.artifact_abis(artifact, 'arm64'), ['arm64-v8a'])
        with self.assertRaisesRegex(RuntimeError, 'ARTIFACT_ABI_INVALID'):
            runner.artifact_abis(artifact, 'universal')
        with zipfile.ZipFile(artifact, 'a') as archive:
            for abi in ('armeabi-v7a', 'x86', 'x86_64'):
                archive.writestr('lib/' + abi + '/libexample.so', b'synthetic-native-library')
        self.assertEqual(runner.artifact_abis(artifact, 'universal'), ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'])
        with self.assertRaisesRegex(RuntimeError, 'ARTIFACT_ABI_INVALID'):
            runner.artifact_abis(artifact, 'arm64')

    def test_build_configuration_hash_matches_mac_protocol(self):
        request = {'configurationHash': 'a' * 64, 'runnerHash': 'b' * 64, 'profile': 'preview', 'variant': 'universal'}
        self.assertEqual(runner.build_configuration_hash(request), 'faf9ef8c1951aa611182e49207af2ea5a276ff0aec534400ca26eac889a37946')


if __name__ == '__main__':
    unittest.main()
