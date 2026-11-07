import { assertVoiceDuration, validateOggStructure } from '../src/media/ogg-validation.js';

function page(sequence: number, flags: number, payload: Buffer) {
  const sizes: number[] = []; for (let remaining = payload.length; remaining >= 255; remaining -= 255) sizes.push(255);
  sizes.push(payload.length % 255);
  const bytes = Buffer.alloc(27 + sizes.length + payload.length);
  bytes.write('OggS'); bytes[5] = flags; bytes.writeBigUInt64LE(BigInt(sequence * 960), 6);
  bytes.writeUInt32LE(1234, 14); bytes.writeUInt32LE(sequence, 18); bytes[26] = sizes.length;
  Buffer.from(sizes).copy(bytes, 27); payload.copy(bytes, 27 + sizes.length);
  let crc = 0; for (const byte of bytes) { crc ^= byte << 24; for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ ((crc & 0x80000000) ? 0x04c11db7 : 0)) >>> 0; }
  bytes.writeUInt32LE(crc, 22); return bytes;
}
function structure() {
  const head = Buffer.alloc(19); head.write('OpusHead'); head[8] = 1; head[9] = 1;
  const tags = Buffer.alloc(16); tags.write('OpusTags');
  return [page(0, 2, head), page(1, 0, tags), page(2, 4, Buffer.from([0xf8, 0xff, 0xfe]))];
}
describe('Ogg structural checks before mandatory actual server decoding', () => {
  it('accepts a single structurally consistent stream (not proof of successful decoding)', () => {
    expect(() => validateOggStructure(Buffer.concat(structure()))).not.toThrow();
  });
  it('rejects a renamed arbitrary file, trailing bytes, truncation and corrupt CRC', () => {
    const bytes = Buffer.concat(structure()); const corrupt = Buffer.from(bytes); corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 1;
    for (const input of [Buffer.from('not audio'), Buffer.concat([bytes, Buffer.from([0])]), bytes.subarray(0, -1), corrupt]) {
      expect(() => validateOggStructure(input)).toThrow('VOICE_INVALID');
    }
  });
  it('uses the same ceil(samples/48) duration as native and rejects even a one-ms false declaration', () => {
    expect(() => assertVoiceDuration(91000, 91000)).not.toThrow();
    for (const claimed of [90999, 91001, 1, 900000]) expect(() => assertVoiceDuration(claimed, 91000)).toThrow('VOICE_INVALID');
  });
  it('rejects absent EOS, chained streams, stereo and a missing OpusTags packet', () => {
    const good = structure(); const head = Buffer.alloc(19); head.write('OpusHead'); head[8] = 1; head[9] = 2;
    const cases = [Buffer.concat(good.slice(0, 2)), Buffer.concat([...good, ...good]),
      Buffer.concat([page(0, 2, head), ...good.slice(1)]), Buffer.concat([good[0]!, page(1, 4, Buffer.from([1]))])];
    for (const input of cases) expect(() => validateOggStructure(input)).toThrow('VOICE_INVALID');
  });
});
