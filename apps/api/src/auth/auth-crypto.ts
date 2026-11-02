import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { readFileSync } from 'node:fs';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PLAINTEXT_BYTES = 64 * 1024;
const MAX_ENVELOPE_CHARACTERS = 100_000;
const INVITATION_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function base64(value: unknown, expectedBytes?: number): Buffer {
  if (typeof value !== 'string' || !value || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new Error('Invalid encoded value');
  }
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value || (expectedBytes !== undefined && decoded.length !== expectedBytes)) {
    throw new Error('Invalid encoded value');
  }
  return decoded;
}

function context(domain: string, entityId: string): Buffer {
  if (typeof domain !== 'string' || !domain || typeof entityId !== 'string' || !entityId) {
    throw new Error('Invalid authentication context');
  }
  return Buffer.from(JSON.stringify([1, domain, entityId]), 'utf8');
}

/** Reads a mounted, canonical base64-encoded 256-bit key without revealing it in errors. */
export function readKeyFile(path: string): Buffer {
  try {
    const encoded = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
    if (encoded.length !== 44) throw new Error('Invalid key');
    return base64(encoded, KEY_BYTES);
  } catch {
    throw new Error('Cannot read authentication key');
  }
}

/** Separate keys protect low-entropy code digests and recoverable delivery envelopes. */
export class AuthCrypto {
  readonly #codeKey: Buffer;
  readonly #envelopeKey: Buffer;

  constructor(codeKey: Buffer, envelopeKey: Buffer) {
    if (!Buffer.isBuffer(codeKey) || !Buffer.isBuffer(envelopeKey)
      || codeKey.length !== KEY_BYTES || envelopeKey.length !== KEY_BYTES
      || timingSafeEqual(codeKey, envelopeKey)) {
      throw new Error('Invalid authentication key configuration');
    }
    this.#codeKey = Buffer.from(codeKey);
    this.#envelopeKey = Buffer.from(envelopeKey);
  }

  digest(domain: string, value: string): string {
    if (typeof domain !== 'string' || !domain || typeof value !== 'string') {
      throw new Error('Invalid authentication digest input');
    }
    return createHmac('sha256', this.#codeKey)
      .update(JSON.stringify([domain, value]), 'utf8')
      .digest('hex');
  }

  matches(expectedHex: string, actualHex: string): boolean {
    const validExpected = typeof expectedHex === 'string' && /^[a-f0-9]{64}$/.test(expectedHex);
    const validActual = typeof actualHex === 'string' && /^[a-f0-9]{64}$/.test(actualHex);
    const expected = validExpected ? Buffer.from(expectedHex, 'hex') : Buffer.alloc(KEY_BYTES);
    const actual = validActual ? Buffer.from(actualHex, 'hex') : Buffer.alloc(KEY_BYTES);
    const equal = timingSafeEqual(expected, actual);
    return validExpected && validActual && equal;
  }

  encrypt<T>(domain: string, entityId: string, value: T): string {
    try {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) throw new Error('Invalid payload');
      const plaintext = Buffer.from(serialized, 'utf8');
      if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error('Invalid payload');
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', this.#envelopeKey, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(context(domain, entityId));
      const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      return JSON.stringify({
        version: 1,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
      });
    } catch {
      throw new Error('Cannot encrypt authentication data');
    }
  }

  decrypt<T>(domain: string, entityId: string, value: string): T {
    try {
      if (typeof value !== 'string' || value.length > MAX_ENVELOPE_CHARACTERS) throw new Error('Invalid envelope');
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Invalid envelope');
      const envelope = parsed as Record<string, unknown>;
      if (envelope.version !== 1 || Object.keys(envelope).sort().join(',') !== 'ciphertext,iv,tag,version') {
        throw new Error('Invalid envelope');
      }
      const iv = base64(envelope.iv, IV_BYTES);
      const tag = base64(envelope.tag, TAG_BYTES);
      const ciphertext = base64(envelope.ciphertext);
      if (ciphertext.length > MAX_PLAINTEXT_BYTES) throw new Error('Invalid envelope');
      const decipher = createDecipheriv('aes-256-gcm', this.#envelopeKey, iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(context(domain, entityId));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return JSON.parse(plaintext.toString('utf8')) as T;
    } catch {
      throw new Error('Invalid authentication envelope');
    }
  }

  otp(): string {
    return String(randomInt(1_000_000)).padStart(6, '0');
  }

  invitationCode(): string {
    return Array.from({ length: 6 }, () => INVITATION_ALPHABET[randomInt(INVITATION_ALPHABET.length)]).join('');
  }

  token(): string {
    return randomBytes(KEY_BYTES).toString('base64url');
  }

  tokenHash(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }
}
