#!/usr/bin/env python3
"""Inspect an EAS Simulator archive without extracting any member or logging content."""
import hashlib
import json
import plistlib
import posixpath
import struct
import sys
import tarfile


def safe_path(value):
    if not value or value.startswith('/') or '\\' in value or '..' in value.split('/'):
        raise ValueError('Unsafe archive path.')
    return posixpath.normpath(value)


def macho_simulator(data):
    """Require every Mach-O slice to target iOS Simulator (LC_BUILD_VERSION)."""
    if len(data) < 32:
        raise ValueError('Missing Mach-O executable.')
    magic = data[:4]
    if magic in (b'\xca\xfe\xba\xbe', b'\xca\xfe\xba\xbf'):
        count = struct.unpack_from('>I', data, 4)[0]
        if not 1 <= count <= 8:
            raise ValueError('Invalid universal executable.')
        wide = magic == b'\xca\xfe\xba\xbf'
        for index in range(count):
            offset = 8 + index * (32 if wide else 20)
            start, size = struct.unpack_from('>QQ' if wide else '>II', data, offset + 8)
            if size < 32 or start + size > len(data):
                raise ValueError('Invalid Mach-O slice.')
            macho_simulator(data[start:start + size])
        return
    if magic not in (b'\xcf\xfa\xed\xfe', b'\xce\xfa\xed\xfe'):
        raise ValueError('Unsupported Mach-O executable.')
    commands = struct.unpack_from('<I', data, 16)[0]
    end = (32 if magic == b'\xcf\xfa\xed\xfe' else 28) + struct.unpack_from('<I', data, 20)[0]
    offset = 32 if magic == b'\xcf\xfa\xed\xfe' else 28
    if end > len(data) or commands > 10000:
        raise ValueError('Invalid Mach-O commands.')
    simulator = False
    for _ in range(commands):
        if offset + 8 > end:
            raise ValueError('Truncated Mach-O command.')
        command, length = struct.unpack_from('<II', data, offset)
        if length < 8 or offset + length > end:
            raise ValueError('Invalid Mach-O command length.')
        if command == 0x32:
            if length < 24 or struct.unpack_from('<I', data, offset + 8)[0] != 7:
                raise ValueError('Executable is not an iOS Simulator build.')
            simulator = True
        offset += length
    if not simulator:
        raise ValueError('Missing iOS Simulator Mach-O platform.')


def inspect(path, version):
    with tarfile.open(path, 'r:*') as archive:
        members = {}
        links = []
        for member in archive.getmembers():
            name = safe_path(member.name)
            if name in members:
                raise ValueError('Duplicate archive path.')
            if not (member.isfile() or member.isdir() or member.issym() or member.islnk()):
                raise ValueError('Unsupported archive member.')
            if member.issym() or member.islnk():
                if member.linkname.startswith('/') or '\\' in member.linkname:
                    raise ValueError('Unsafe archive link.')
                target = posixpath.normpath(posixpath.join(posixpath.dirname(name), member.linkname)
                                           if member.issym() else member.linkname)
                if target == '..' or target.startswith('../'):
                    raise ValueError('Archive link escapes root.')
                links.append(target)
            members[name] = member
        for target in links:
            if target not in members and not any(name.startswith(target + '/') for name in members):
                raise ValueError('Archive link target is absent.')
        roots = [name[:-len('/Info.plist')] for name, member in members.items()
                 if member.isfile() and name.endswith('.app/Info.plist') and name.count('.app/') == 1]
        if len(roots) != 1:
            raise ValueError('Expected exactly one app bundle.')
        root = roots[0]

        def read(name, limit):
            member = members.get(name)
            if not member or not member.isfile() or not 0 < member.size <= limit:
                raise ValueError('Missing or oversized app file.')
            return archive.extractfile(member).read(limit + 1)

        info = plistlib.loads(read(root + '/Info.plist', 1024 * 1024))
        if (info.get('CFBundleIdentifier') != 'com.merh.unsaid'
                or info.get('CFBundleShortVersionString') != version
                or info.get('DTPlatformName') != 'iphonesimulator'
                or info.get('CFBundleSupportedPlatforms') != ['iPhoneSimulator']):
            raise ValueError('Unexpected app identity, version or platform.')
        executable = info.get('CFBundleExecutable', '')
        if not executable or '/' in executable or executable in ('.', '..'):
            raise ValueError('Invalid app executable name.')
        binary = read(root + '/' + executable, 256 * 1024 * 1024)
        macho_simulator(binary)
        ats = info.get('NSAppTransportSecurity', {})
        if any(ats.get(key) for key in ('NSAllowsArbitraryLoads', 'NSAllowsArbitraryLoadsInWebContent',
                                       'NSAllowsArbitraryLoadsForMedia', 'NSAllowsLocalNetworking')):
            raise ValueError('Permissive App Transport Security configuration.')
        ip = ats.get('NSExceptionDomains', {}).get('13.62.247.76')
        if not isinstance(ip, dict) or ip.get('NSExceptionAllowsInsecureHTTPLoads', False):
            raise ValueError('Missing or insecure staging IP ATS declaration.')
        if ip.get('NSExceptionMinimumTLSVersion', 'TLSv1.2') not in ('TLSv1.2', 'TLSv1.3'):
            raise ValueError('Insecure minimum TLS version.')
        return {'bundleIdentifier': info['CFBundleIdentifier'], 'version': info['CFBundleShortVersionString'],
                'buildNumber': str(info.get('CFBundleVersion', '')), 'platform': info['DTPlatformName'],
                'supportedPlatforms': info['CFBundleSupportedPlatforms'],
                'executableSha256': hashlib.sha256(binary).hexdigest(), 'machoSimulatorVerified': True,
                'ats': ats}


if __name__ == '__main__':
    try:
        if len(sys.argv) != 3:
            raise ValueError('Expected archive and version.')
        print(json.dumps(inspect(sys.argv[1], sys.argv[2]), sort_keys=True))
    except Exception:
        # tar/plist parser exceptions can contain archive data; never print them.
        print('Invalid iOS Simulator artifact.', file=sys.stderr)
        sys.exit(1)
