import { spawn } from 'node:child_process';
import { VOICE_MAX_BYTES, VOICE_MAX_DURATION_MS } from '@unsaid/contracts';
import { DomainError } from '../common/domain-error.js';

const invalid = () => new DomainError('VOICE_INVALID', 400);
export function assertVoiceDuration(claimedMs: number, decodedMs: number): void {
  if (claimedMs !== decodedMs) throw invalid();
}
function crc(bytes: Uint8Array): number {
  let value = 0;
  for (const byte of bytes) {
    value ^= byte << 24;
    for (let bit = 0; bit < 8; bit++) value = ((value << 1) ^ ((value & 0x80000000) ? 0x04c11db7 : 0)) >>> 0;
  }
  return value >>> 0;
}
/** Single logical Ogg-Opus stream; rejects corruption/chaining/trailing bytes. */
export function validateOggStructure(bytes: Buffer): void {
  if (!bytes.length || bytes.length > VOICE_MAX_BYTES) throw invalid();
  let offset = 0; let serial: number | undefined; let sequence = 0; let eos = false;
  let packetParts: Buffer[] = []; let packetCount = 0; let previousGranule = 0n;
  while (offset < bytes.length) {
    if (eos || offset + 27 > bytes.length || bytes.toString('ascii', offset, offset + 4) !== 'OggS' || bytes[offset + 4] !== 0) throw invalid();
    const flags = bytes[offset + 5]!; const segments = bytes[offset + 26]!;
    const continued = packetParts.length > 0;
    if ((flags & ~7) || Boolean(flags & 1) !== continued || Boolean(flags & 2) !== (sequence === 0)
      || offset + 27 + segments > bytes.length || !segments) throw invalid();
    const size = bytes.subarray(offset + 27, offset + 27 + segments).reduce((total, value) => total + value, 0);
    const end = offset + 27 + segments + size;
    if (end > bytes.length) throw invalid();
    const page = Buffer.from(bytes.subarray(offset, end)); const expected = page.readUInt32LE(22); page.fill(0, 22, 26);
    if (crc(page) !== expected || bytes.readUInt32LE(offset + 18) !== sequence++) throw invalid();
    const pageSerial = bytes.readUInt32LE(offset + 14);
    if (serial !== undefined && serial !== pageSerial) throw invalid();
    serial = pageSerial;
    const granule = bytes.readBigUInt64LE(offset + 6);
    if (granule !== 0xffffffffffffffffn) {
      if (granule < previousGranule) throw invalid();
      previousGranule = granule;
    }
    let cursor = offset + 27 + segments;
    for (let index = 0; index < segments; index++) {
      const length = bytes[offset + 27 + index]!;
      packetParts.push(bytes.subarray(cursor, cursor + length)); cursor += length;
      if (length === 255) continue;
      const packet = Buffer.concat(packetParts); packetParts = [];
      if (packetCount === 0) {
        if (packet.length !== 19 || packet.toString('ascii', 0, 8) !== 'OpusHead'
          || packet[8] !== 1 || packet[9] !== 1 || packet[18] !== 0) throw invalid();
      } else if (packetCount === 1) {
        if (packet.length < 16 || packet.toString('ascii', 0, 8) !== 'OpusTags') throw invalid();
        let position = 12 + packet.readUInt32LE(8);
        if (position + 4 > packet.length) throw invalid();
        const count = packet.readUInt32LE(position); position += 4;
        if (count > packet.length / 4) throw invalid();
        for (let comment = 0; comment < count; comment++) {
          if (position + 4 > packet.length) throw invalid();
          const length = packet.readUInt32LE(position); position += 4 + length;
          if (position > packet.length) throw invalid();
        }
      } else if (!packet.length) throw invalid();
      packetCount++;
    }
    eos = Boolean(flags & 4);
    if (eos && (packetParts.length || granule === 0xffffffffffffffffn)) throw invalid();
    offset = end;
  }
  if (!eos || packetParts.length || packetCount < 3) throw invalid();
}

function runDecoder(command: string, args: string[], input: Buffer, maxOutput: number, countOnly = false): Promise<Buffer | number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
    const buffers: Buffer[] = []; let size = 0; let failed = false; let unavailable = false;
    const timeout = setTimeout(() => { failed = true; child.kill('SIGKILL'); }, 30_000);
    timeout.unref();
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxOutput) { failed = true; child.kill('SIGKILL'); }
      else if (!countOnly) buffers.push(chunk);
    });
    child.stdin.on('error', () => undefined);
    child.on('error', () => { failed = true; unavailable = true; });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (unavailable) reject(new DomainError('SERVICE_UNAVAILABLE', 503));
      else if (failed || code !== 0) reject(invalid()); else resolve(countOnly ? size : Buffer.concat(buffers));
    });
    child.stdin.end(input);
  });
}

export async function validateVoice(bytes: Buffer): Promise<{ durationMs: number }> {
  validateOggStructure(bytes);
  const raw = await runDecoder('/usr/bin/ffprobe', ['-v', 'error', '-protocol_whitelist', 'pipe', '-f', 'ogg',
    '-i', 'pipe:0', '-show_entries', 'stream=codec_name,channels,sample_rate', '-of', 'json'], bytes, 65_536);
  let parsed: unknown;
  try { parsed = JSON.parse((raw as Buffer).toString('utf8')); } catch { throw invalid(); }
  const streams = parsed && typeof parsed === 'object'
    ? (parsed as { streams?: { codec_name?: string; channels?: number; sample_rate?: string }[] }).streams : null;
  if (!Array.isArray(streams) || streams.length !== 1 || streams[0]?.codec_name !== 'opus'
    || streams[0]?.channels !== 1 || streams[0]?.sample_rate !== '48000') throw invalid();
  // Count decoded PCM; neither the client duration nor container granules grant acceptance.
  const count = await runDecoder('/usr/bin/ffmpeg', ['-v', 'error', '-xerror', '-err_detect', 'explode', '-threads', '1',
    '-protocol_whitelist', 'pipe', '-f', 'ogg', '-i', 'pipe:0', '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'],
  bytes, VOICE_MAX_DURATION_MS * 96, true) as number;
  const durationMs = Math.ceil(count / 96);
  if (!count || durationMs > VOICE_MAX_DURATION_MS) throw invalid();
  return { durationMs };
}
