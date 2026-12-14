import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('android_image_runner', Path(__file__).parents[1] / 'infrastructure/android-build/remote-runner.py')
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)


class AndroidToolchainTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.attempt = self.root / 'attempt'
        self.attempt.mkdir()
        self.context = self.attempt / 'context'
        self.context.mkdir()
        for name in runner.FILES:
            (self.context / name).write_text(name)
        (self.context / 'Dockerfile').write_text('FROM node:22-bookworm-slim@sha256:' + 'a' * 64 + '\nCOPY entrypoint.mjs /opt/unsaid-builder/\n')
        self.sdk_image = 'sha256:' + 'b' * 64
        self.runtime_image = 'sha256:' + 'c' * 64
        root_patch = patch.object(runner, 'ROOT', self.root)
        root_patch.start()
        self.addCleanup(root_patch.stop)

    def cache_sdk(self):
        sdk_hash = runner.sdk_configuration_hash(self.context)
        proof = {'configurationHash': sdk_hash, 'imageId': self.sdk_image, 'toolchain': {'synthetic': True}, 'provisioning': {'exitCode': 0}}
        (self.root / ('sdk-' + sdk_hash + '.json')).write_text(json.dumps(proof))
        return sdk_hash

    def command(self, args, **_):
        if '{{json .RootFS.Layers}}' in args:
            sdk = ['sha256:' + '1' * 64]
            return json.dumps(sdk) + '\n' + json.dumps(sdk + ['sha256:' + '2' * 64])
        if args[:3] == ['docker', 'image', 'inspect']:
            return self.sdk_image if 'sdk:' in args[-1] else self.runtime_image
        return ''

    def test_runtime_changes_keep_sdk_key_and_sdk_or_ninja_changes_invalidate_it(self):
        original = runner.sdk_configuration_hash(self.context)
        for name in ('entrypoint.mjs', 'build-settings.mjs', 'diagnostics.mjs'):
            (self.context / name).write_text('updated-runtime')
            self.assertEqual(runner.sdk_configuration_hash(self.context), original)
        for name in runner.SDK_INPUTS:
            saved = (self.context / name).read_text()
            (self.context / name).write_text(saved + 'updated-sdk')
            self.assertNotEqual(runner.sdk_configuration_hash(self.context), original)
            (self.context / name).write_text(saved)

    def test_reused_sdk_builds_new_hashed_runtime_without_running_installer(self):
        sdk_hash = self.cache_sdk()
        with patch.object(runner, 'run', side_effect=self.command) as run, patch.object(runner, 'bounded_container') as provision:
            proof = runner.prepare_image(self.context, self.attempt, 'a' * 40, 'd' * 64)
        provision.assert_not_called()
        self.assertEqual(proof['sdkImageId'], self.sdk_image)
        self.assertEqual(proof['imageId'], self.runtime_image)
        self.assertEqual(proof['sdkConfigurationHash'], sdk_hash)
        self.assertEqual(proof['configurationHash'], 'd' * 64)
        self.assertEqual(proof['preparation'], {'sdkImageReused': True, 'runtimeImageReused': False})
        builds = [call.args[0] for call in run.call_args_list if call.args[0][:2] == ['docker', 'build']]
        self.assertEqual(len(builds), 1)
        self.assertIn('--network=none', builds[0])
        dockerfile = (self.context / 'Runtime.Dockerfile').read_text()
        self.assertTrue(dockerfile.startswith('FROM unsaid-android-sdk:' + sdk_hash[:24] + '\nCOPY '))
        self.assertNotIn('RUN ', dockerfile)
        self.assertTrue(proof['sdkLayersVerified'])
        for name in runner.FILES[1:]:
            self.assertIn(name, dockerfile)

    def test_matching_runtime_image_reuses_only_after_immutable_id_check(self):
        self.cache_sdk()
        with patch.object(runner, 'run', side_effect=self.command):
            runner.prepare_image(self.context, self.attempt, 'a' * 40, 'd' * 64)
        with patch.object(runner, 'run', side_effect=self.command) as run, patch.object(runner, 'bounded_container') as provision:
            proof = runner.prepare_image(self.context, self.attempt, 'a' * 40, 'd' * 64)
        self.assertEqual(proof['preparation'], {'sdkImageReused': True, 'runtimeImageReused': True})
        provision.assert_not_called()
        self.assertFalse(any(call.args[0][:2] == ['docker', 'build'] for call in run.call_args_list))
        with patch.object(runner, 'run', return_value='sha256:' + 'e' * 64):
            with self.assertRaisesRegex(RuntimeError, 'IMAGE_CHANGED'):
                runner.prepare_image(self.context, self.attempt, 'a' * 40, 'd' * 64)

    def test_changed_sdk_id_fails_before_any_runtime_build(self):
        self.cache_sdk()
        with patch.object(runner, 'run', return_value='sha256:' + 'f' * 64) as run:
            with self.assertRaisesRegex(RuntimeError, 'IMAGE_CHANGED'):
                runner.prepare_image(self.context, self.attempt, 'a' * 40, 'd' * 64)
        self.assertFalse(any(call.args[0][:2] == ['docker', 'build'] for call in run.call_args_list))

    def test_missing_sdk_is_installed_only_in_bounded_provision_container(self):
        calls = []
        def command(args, **_):
            calls.append(args)
            if args[:2] == ['docker', 'cp']:
                (self.attempt / 'toolchain.json').write_text('{"synthetic":true}')
            if args[:2] == ['docker', 'commit']:
                return self.sdk_image
            return self.command(args)
        with patch.object(runner, 'run', side_effect=command), patch.object(runner, 'bounded_container', return_value={'exitCode': 0}) as provision, patch.object(runner, 'CONTAINER', 'synthetic'):
            proof = runner.prepare_image(self.context, self.attempt, 'a' * 40, 'd' * 64)
        provision.assert_called_once()
        self.assertEqual(provision.call_args.args[1], 'provision')
        self.assertEqual(proof['preparation'], {'sdkImageReused': False, 'runtimeImageReused': False})
        builds = [args for args in calls if args[:2] == ['docker', 'build']]
        self.assertEqual(len(builds), 2)
        self.assertTrue(all('--network=none' in args and '--pull=false' in args for args in builds))

    def test_runtime_cannot_replace_sdk_layers_or_add_unexpected_extra_layers(self):
        sdk = ['sha256:' + '1' * 64]
        invalid = [[], ['sha256:' + '2' * 64], sdk + ['sha256:' + '2' * 64, 'sha256:' + '3' * 64], ['private-path']]
        for layers in invalid:
            with patch.object(runner, 'run', return_value=json.dumps(sdk) + '\n' + json.dumps(layers)):
                with self.assertRaisesRegex(RuntimeError, 'IMAGE_CHANGED'):
                    runner.verify_sdk_layers(self.sdk_image, self.runtime_image)


if __name__ == '__main__':
    unittest.main()
