import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '../modules/unsaid-voice');
const expected = {
  opus: ['1.6.1', '6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1'],
  opusenc: ['0.3', 'f616d3aff9b2034547894ccb8ab56c36cf1a4acb0d922c5d7119f97bbe58642c'],
  ogg: ['1.3.6', '83e6704730683d004d20e21b8f7f55dcb3383cdf84c0daedf30bde175f774638'],
  opusfile: ['0.12', '118d8601c12dd6a44f52423e68ca9083cc9f2bfe72da7a8c1acb22a80ae3550b'],
};

it('compiles only pinned, unchanged upstream codec sources and retains their licenses', () => {
  const manifest = JSON.parse(readFileSync(path.join(root, 'vendor-manifest.json'), 'utf8')) as {
    version: number;
    libraries: { name: keyof typeof expected; version: string; sourceUrl: string; archiveSha256: string; files: Record<string, string> }[];
  };
  expect(manifest.version).toBe(1);
  expect(manifest.libraries.map((library) => library.name).sort()).toEqual(Object.keys(expected).sort());
  const verified = new Set<string>();
  for (const library of manifest.libraries) {
    expect([library.version, library.archiveSha256]).toEqual(expected[library.name]);
    expect(library.sourceUrl).toMatch(/^https:\/\/downloads\.xiph\.org\/releases\//);
    expect(library.files.COPYING).toMatch(/^[a-f0-9]{64}$/);
    for (const [file, digest] of Object.entries(library.files)) {
      expect(file).not.toMatch(/(^\/|\.\.)/);
      const relative = `vendor/${library.name}/${file}`;
      expect(createHash('sha256').update(readFileSync(path.join(root, relative))).digest('hex')).toBe(digest);
      verified.add(relative);
    }
  }
  const sources = JSON.parse(readFileSync(path.join(root, 'codec-sources.json'), 'utf8')) as string[];
  expect(sources.length).toBe(149);
  expect(new Set(sources).size).toBe(sources.length);
  const wrappers: Record<string, string> = { 'common/OpusVersioned.c': 'vendor/opus/celt/celt.c', 'common/OpusEncVersioned.c': 'vendor/opusenc/src/opusenc.c' };
  for (const source of sources) {
    if (wrappers[source]) {
      expect(verified.has(wrappers[source])).toBe(true);
      expect(readFileSync(path.join(root, source), 'utf8')).toContain(`#include "../${wrappers[source]}"`);
    } else expect(verified.has(source)).toBe(true);
  }
  expect(readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8')).toContain('libopusenc-0.3.tar.gz');
});
