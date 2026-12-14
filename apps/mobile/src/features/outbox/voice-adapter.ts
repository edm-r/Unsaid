import type { VoiceUploadManifest } from '@unsaid/contracts';
import type { DurableVoice, VoicePurgeScope, VoiceRange, VoiceScope } from '../discussions/voice-types';

/** Native implementation owns authenticated encryption, backup exclusions and scope checks. */
export type EncryptedVoiceAdapter = {
  readRange(scope: VoiceScope, token: string, offset: number, length: number): Promise<VoiceRange>;
  remove(scope: VoiceScope, token: string): Promise<void>;
  /** Keep an acknowledged file while its already-started local reader needs it. */
  removeAcknowledged?(scope: VoiceScope, token: string): Promise<boolean>;
  purgeScope(scope: VoicePurgeScope): Promise<void>;
  /** Only explicitly committed captures, never an unreleased recording stage. */
  listDurable?(scope: VoicePurgeScope): Promise<DurableVoice[]>;
};
export const voiceManifest = (voice: DurableVoice): VoiceUploadManifest => ({
  contentType: voice.mime, codec: voice.codec, channels: voice.channels, byteSize: voice.byteSize,
  durationMs: voice.durationMs, sha256: voice.sha256, chunks: voice.chunks,
});

/** Decode at most one bounded native range, never the full audio file. */
export function binaryRange(base64: string, expectedLength: number): Uint8Array {
  if (!Number.isSafeInteger(expectedLength) || expectedLength < 1 || expectedLength > 262_144
    || base64.length > 349_528 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error('VOICE_INVALID_RANGE');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  if (base64.length / 4 * 3 - padding !== expectedLength) throw new Error('VOICE_INVALID_RANGE');
  const bytes = new Uint8Array(expectedLength);
  let offset = 0;
  for (let index = 0; index < base64.length; index += 4) {
    const a = alphabet.indexOf(base64[index]); const b = alphabet.indexOf(base64[index + 1]);
    const c = base64[index + 2] === '=' ? 0 : alphabet.indexOf(base64[index + 2]);
    const d = base64[index + 3] === '=' ? 0 : alphabet.indexOf(base64[index + 3]);
    if (index + 4 === base64.length && ((padding === 2 && (b & 15) !== 0) || (padding === 1 && (c & 3) !== 0))) throw new Error('VOICE_INVALID_RANGE');
    bytes[offset++] = (a << 2) | (b >> 4);
    if (offset < expectedLength) bytes[offset++] = (b << 4) | (c >> 2);
    if (offset < expectedLength) bytes[offset++] = (c << 6) | d;
  }
  return bytes;
}
