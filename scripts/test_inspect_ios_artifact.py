import importlib.util
import io
import pathlib
import plistlib
import struct
import tarfile
import tempfile
import unittest


spec = importlib.util.spec_from_file_location('inspect_ios_artifact', pathlib.Path(__file__).with_name('inspect-ios-artifact.py'))
inspector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inspector)


class InspectIosArtifactTests(unittest.TestCase):
    def artifact(self, *, platform=7, info_changes=None, extra=None, binary=None):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = pathlib.Path(temp.name) / 'app.tar.gz'
        info = {'CFBundleIdentifier': 'com.merh.unsaid', 'CFBundleShortVersionString': '3.0.0',
                'CFBundleVersion': '1', 'DTPlatformName': 'iphonesimulator',
                'CFBundleSupportedPlatforms': ['iPhoneSimulator'], 'CFBundleExecutable': 'Unsaid',
                'NSAppTransportSecurity': {'NSExceptionDomains': {'13.62.247.76': {
                    'NSExceptionAllowsInsecureHTTPLoads': False, 'NSExceptionMinimumTLSVersion': 'TLSv1.2'}}}}
        info.update(info_changes or {})
        # Minimal arm64 Mach-O header and LC_BUILD_VERSION, no actual compilation.
        executable = binary if binary is not None else struct.pack('<8I', 0xfeedfacf, 0x100000c, 0, 2, 1, 24, 0, 0) + struct.pack('<6I', 0x32, 24, platform, 0, 0, 0)
        with tarfile.open(path, 'w:gz') as archive:
            for name, content in [('Unsaid.app/Info.plist', plistlib.dumps(info)), ('Unsaid.app/Unsaid', executable)]:
                member = tarfile.TarInfo(name)
                member.size = len(content)
                archive.addfile(member, io.BytesIO(content))
            if extra:
                archive.addfile(extra)
        return path

    def test_valid_simulator_preserves_native_build_number_and_hashes_executable(self):
        metadata = inspector.inspect(self.artifact(), '3.0.0')
        self.assertTrue(metadata['machoSimulatorVerified'])
        self.assertEqual(metadata['buildNumber'], '1')
        self.assertEqual(len(metadata['executableSha256']), 64)

    def test_metadata_cannot_disguise_an_iphone_executable(self):
        with self.assertRaises(ValueError):
            inspector.inspect(self.artifact(platform=2), '3.0.0')

    def test_other_bundle_version_or_supported_platform_is_rejected(self):
        for change in [{'CFBundleIdentifier': 'other.app'}, {'CFBundleShortVersionString': '2.0.0'},
                       {'CFBundleSupportedPlatforms': ['iPhoneOS']}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                inspector.inspect(self.artifact(info_changes=change), '3.0.0')

    def test_absolute_and_parent_paths_are_rejected_without_extraction(self):
        for name in ['/tmp/escape', '../escape', 'Unsaid.app/../../escape']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                inspector.inspect(self.artifact(extra=tarfile.TarInfo(name)), '3.0.0')

    def test_links_outside_archive_or_to_absent_targets_are_rejected(self):
        for target in ['../../escape', '/tmp/escape', 'missing']:
            member = tarfile.TarInfo('Unsaid.app/link')
            member.type = tarfile.SYMTYPE
            member.linkname = target
            with self.subTest(target=target), self.assertRaises(ValueError):
                inspector.inspect(self.artifact(extra=member), '3.0.0')

    def test_internal_framework_style_link_is_safe_without_extracting(self):
        member = tarfile.TarInfo('Unsaid.app/link')
        member.type = tarfile.SYMTYPE
        member.linkname = 'Unsaid'
        self.assertTrue(inspector.inspect(self.artifact(extra=member), '3.0.0')['machoSimulatorVerified'])

    def test_truncated_executable_and_duplicate_paths_fail(self):
        with self.assertRaises(ValueError):
            inspector.inspect(self.artifact(binary=b'not-a-native-build'), '3.0.0')
        with self.assertRaises(ValueError):
            inspector.inspect(self.artifact(extra=tarfile.TarInfo('Unsaid.app/Info.plist')), '3.0.0')

    def test_arbitrary_http_or_weakened_ip_tls_configuration_is_rejected(self):
        for ats in [{'NSAllowsArbitraryLoads': True}, {'NSExceptionDomains': {'13.62.247.76': {
            'NSExceptionMinimumTLSVersion': 'TLSv1.0'}}}]:
            with self.subTest(ats=ats), self.assertRaises(ValueError):
                inspector.inspect(self.artifact(info_changes={'NSAppTransportSecurity': ats}), '3.0.0')


if __name__ == '__main__':
    unittest.main()
