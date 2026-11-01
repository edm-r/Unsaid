import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthCrypto, readKeyFile } from '../src/auth/auth-crypto.js';

// Fixed test keys and codes never authorize a real account.
const codeKey = Buffer.alloc(32, 17);
const envelopeKey = Buffer.alloc(32, 42);
const cryptography = () => new AuthCrypto(codeKey, envelopeKey);

describe('authentication key files', () => {
  let directory: string;
  beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'unsaid-crypto-test-')); });
  afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

  it.each(['', '\n', '\r\n'])('accepts canonical 32-byte base64 with an optional file newline', (newline) => {
    const path = join(directory, 'key');
    writeFileSync(path, `${codeKey.toString('base64')}${newline}`, { mode: 0o600 });
    expect(readKeyFile(path)).toEqual(codeKey);
  });

  it.each([
    'not-a-key',
    Buffer.alloc(31).toString('base64'),
    Buffer.alloc(33).toString('base64'),
    Buffer.alloc(32).toString('base64').replace(/=$/, ''),
    `${Buffer.alloc(32).toString('base64')}\n\n`,
    `${Buffer.alloc(32).toString('base64').slice(0, -2)}B=`,
    ` ${Buffer.alloc(32).toString('base64')}`,
  ])('rejects malformed keys without revealing their content', (encoded) => {
    const path = join(directory, 'key');
    writeFileSync(path, encoded, { mode: 0o600 });
    expect(() => readKeyFile(path)).toThrow('Cannot read authentication key');
  });

  it('does not include a missing secret path in its error', () => {
    const path = join(directory, 'private-location');
    expect(() => readKeyFile(path)).toThrow(new Error('Cannot read authentication key'));
  });

  it('requires two different 256-bit keys and copies caller buffers', () => {
    expect(() => new AuthCrypto(Buffer.alloc(16), envelopeKey)).toThrow('Invalid authentication key configuration');
    expect(() => new AuthCrypto(codeKey, codeKey)).toThrow('Invalid authentication key configuration');
    const mutable = Buffer.from(codeKey);
    const crypto = new AuthCrypto(mutable, envelopeKey);
    const digest = crypto.digest('otp', 'test-value');
    mutable.fill(0);
    expect(crypto.digest('otp', 'test-value')).toBe(digest);
    expect(JSON.stringify(crypto)).toBe('{}');
  });
});

describe('authentication cryptography', () => {
  it('separates digest purposes and ambiguous concatenated inputs', () => {
    const crypto = cryptography();
    const digest = crypto.digest('otp', '012345');
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(crypto.matches(digest, crypto.digest('otp', '012345'))).toBe(true);
    expect(crypto.matches(digest, crypto.digest('invitation', '012345'))).toBe(false);
    expect(crypto.digest('a', 'b:c')).not.toBe(crypto.digest('a:b', 'c'));
    expect(crypto.digest('otp', '012345')).not.toBe(new AuthCrypto(Buffer.alloc(32, 3), envelopeKey).digest('otp', '012345'));
  });

  it.each(['', 'a', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), 'A'.repeat(64)])('safely rejects malformed comparison values', (invalid) => {
    const crypto = cryptography();
    const digest = crypto.digest('otp', '012345');
    expect(crypto.matches(digest, invalid)).toBe(false);
    expect(crypto.matches(invalid, digest)).toBe(false);
  });

  it('round-trips an authenticated JSON envelope with an independent random IV', () => {
    const crypto = cryptography();
    const payload = { code: '012345', recipient: 'test@example.invalid', nested: { expires: 123 } };
    const first = crypto.encrypt('delivery', 'challenge-1', payload);
    const second = crypto.encrypt('delivery', 'challenge-1', payload);
    expect(first).not.toBe(second);
    expect(first).not.toContain(payload.code);
    expect(first).not.toContain(payload.recipient);
    expect(crypto.decrypt('delivery', 'challenge-1', first)).toEqual(payload);
    expect(crypto.decrypt('delivery', 'challenge-1', second)).toEqual(payload);
  });

  it('rejects reuse in another domain, entity or with another encryption key', () => {
    const crypto = cryptography();
    const envelope = crypto.encrypt('delivery', 'challenge-1', { code: '012345' });
    expect(() => crypto.decrypt('invitation', 'challenge-1', envelope)).toThrow('Invalid authentication envelope');
    expect(() => crypto.decrypt('delivery', 'challenge-2', envelope)).toThrow('Invalid authentication envelope');
    expect(() => new AuthCrypto(codeKey, Buffer.alloc(32, 7)).decrypt('delivery', 'challenge-1', envelope)).toThrow('Invalid authentication envelope');
    const ambiguous = crypto.encrypt('a', 'b:c', { value: true });
    expect(() => crypto.decrypt('a:b', 'c', ambiguous)).toThrow('Invalid authentication envelope');
  });

  it.each(['iv', 'tag', 'ciphertext'])('authenticates %s and never returns modified plaintext', (field) => {
    const crypto = cryptography();
    const envelope = JSON.parse(crypto.encrypt('delivery', 'challenge-1', { code: '012345' })) as Record<string, string | number>;
    const bytes = Buffer.from(envelope[field] as string, 'base64');
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    envelope[field] = bytes.toString('base64');
    expect(() => crypto.decrypt('delivery', 'challenge-1', JSON.stringify(envelope))).toThrow('Invalid authentication envelope');
  });

  it.each([
    'not-json', 'null', '[]', '{}',
    JSON.stringify({ version: 2, iv: '', tag: '', ciphertext: '' }),
    JSON.stringify({ version: 1, iv: 'AQ==', tag: 'AQ==', ciphertext: 'AQ==' }),
    'x'.repeat(100_001),
  ])('rejects malformed envelopes without exposing input', (value) => {
    expect(() => cryptography().decrypt('delivery', 'challenge-1', value)).toThrow(new Error('Invalid authentication envelope'));
  });

  it('rejects unsupported extra fields and noncanonical base64', () => {
    const crypto = cryptography();
    const envelope = JSON.parse(crypto.encrypt('delivery', 'challenge-1', true)) as Record<string, unknown>;
    expect(() => crypto.decrypt('delivery', 'challenge-1', JSON.stringify({ ...envelope, unexpected: true }))).toThrow('Invalid authentication envelope');
    envelope.tag = String(envelope.tag).replace(/=+$/, '');
    expect(() => crypto.decrypt('delivery', 'challenge-1', JSON.stringify(envelope))).toThrow('Invalid authentication envelope');
  });

  it('rejects undefined and oversized payloads and empty encryption context', () => {
    const crypto = cryptography();
    expect(() => crypto.encrypt('delivery', 'challenge-1', undefined)).toThrow('Cannot encrypt authentication data');
    expect(() => crypto.encrypt('delivery', 'challenge-1', 'x'.repeat(65_536))).toThrow('Cannot encrypt authentication data');
    expect(() => crypto.encrypt('', 'challenge-1', true)).toThrow('Cannot encrypt authentication data');
    expect(() => crypto.encrypt('delivery', '', true)).toThrow('Cannot encrypt authentication data');
  });

  it('generates valid codes and full-size opaque tokens', () => {
    const crypto = cryptography();
    for (let index = 0; index < 64; index += 1) {
      expect(crypto.otp()).toMatch(/^[0-9]{6}$/);
      expect(crypto.invitationCode()).toMatch(/^[A-Z0-9]{6}$/);
      const token = crypto.token();
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    }
    expect(crypto.tokenHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
