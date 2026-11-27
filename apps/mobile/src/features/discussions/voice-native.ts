import { requireNativeModule } from 'expo';

import {
  VOICE_CHUNK_BYTES,
  VOICE_MAX_BYTES,
  VOICE_MAX_DURATION_MS,
  type DurableVoice,
  type VoiceCaptureState,
  type VoiceErrorCode,
  type VoicePermission,
  type VoicePlaybackRequest,
  type VoicePlaybackState,
  type VoicePurgeScope,
  type VoiceRange,
  type VoiceScope,
} from './voice-types';

export type CaptureRequest = VoiceScope & { captureId: string; operationId: string };
export type CaptureEvent =
  | ({ captureId: string; type: 'state' } & VoiceCaptureState)
  | { captureId: string; type: 'committed'; voice: DurableVoice }
  | { captureId: string; type: 'error'; code: VoiceErrorCode };

type Subscription = { remove(): void };
type NativeVoice = {
  getInteractionEpoch(): number;
  getPermissionAsync(): Promise<VoicePermission>;
  requestPermissionAsync(): Promise<VoicePermission>;
  startCaptureAsync(request: string, epoch: number): Promise<void>;
  stopCaptureAsync(captureId: string, commit: boolean, epoch: number): Promise<string | null>;
  readRangeAsync(scope: string, token: string, offset: number, length: number): Promise<VoiceRange>;
  removeAsync(scope: string, token: string): Promise<void>;
  removeAcknowledgedAsync(scope: string, token: string): Promise<boolean>;
  purgeScopeAsync(scope: string): Promise<void>;
  listDurableAsync(scope: string): Promise<string>;
  playAsync(request: string, epoch: number): Promise<void>;
  pauseAsync(playbackId: string): Promise<void>;
  resumeAsync(playbackId: string, epoch: number): Promise<void>;
  seekAsync(playbackId: string, positionMs: number, epoch: number): Promise<void>;
  stopPlaybackAsync(playbackId: string): Promise<void>;
  addListener(name: 'onCapture', listener: (event: CaptureEvent) => void): Subscription;
  addListener(name: 'onPlayback', listener: (event: VoicePlaybackState) => void): Subscription;
};

let moduleInstance: NativeVoice | undefined;
const native = () => (moduleInstance ??= requireNativeModule<NativeVoice>('UnsaidVoice'));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash = /^[a-f0-9]{64}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const invalid = (): never => { throw new Error('VOICE_INVALID_FILE'); };
const codes = new Set([
  'VOICE_PERMISSION_REQUIRED', 'VOICE_CAPTURE_UNAVAILABLE', 'VOICE_CAPTURE_INTERRUPTED',
  'VOICE_EMPTY_RECORDING', 'VOICE_LOCAL_STORAGE_FAILED', 'VOICE_INVALID_SCOPE',
  'VOICE_DURABLE_RECOVERY_REQUIRED',
  'VOICE_INVALID_FILE', 'VOICE_ACCESS_REVOKED', 'VOICE_PLAYBACK_UNAVAILABLE',
]);
async function invoke<T>(action: () => Promise<T>, fallback = 'VOICE_CAPTURE_UNAVAILABLE'): Promise<T> {
  try { return await action(); }
  catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    const message = error instanceof Error ? error.message : undefined;
    const safe = typeof code === 'string' && codes.has(code) ? code : message && codes.has(message) ? message : fallback;
    throw Object.assign(new Error(safe), { code: safe });
  }
}

export function validateVoiceScope(scope: VoicePurgeScope, complete = true): void {
  if (typeof scope.accountId !== 'string' || !uuid.test(scope.accountId) || (complete && (!scope.coupleId || !scope.discussionId)) ||
    (scope.coupleId !== undefined && (typeof scope.coupleId !== 'string' || !uuid.test(scope.coupleId))) ||
    (scope.discussionId !== undefined && (typeof scope.discussionId !== 'string' || !scope.coupleId || !uuid.test(scope.discussionId)))) {
    throw new Error('VOICE_INVALID_SCOPE');
  }
}

export function validateDurableVoice(value: unknown): DurableVoice {
  if (!value || typeof value !== 'object') return invalid();
  const voice = value as DurableVoice;
  validateVoiceScope(voice);
  if (typeof voice.token !== 'string' || !tokenPattern.test(voice.token) || typeof voice.operationId !== 'string' ||
    !uuid.test(voice.operationId) || typeof voice.sha256 !== 'string' || !hash.test(voice.sha256) ||
    voice.mime !== 'audio/ogg' || voice.codec !== 'opus' || voice.channels !== 1 ||
    !Number.isSafeInteger(voice.byteSize) || voice.byteSize <= 0 || voice.byteSize > VOICE_MAX_BYTES ||
    !Number.isSafeInteger(voice.durationMs) || voice.durationMs <= 0 || voice.durationMs > VOICE_MAX_DURATION_MS ||
    !Array.isArray(voice.chunks) || voice.chunks.length !== Math.ceil(voice.byteSize / VOICE_CHUNK_BYTES)) return invalid();
  let total = 0;
  for (const [index, chunk] of voice.chunks.entries()) {
    const expected = Math.min(VOICE_CHUNK_BYTES, voice.byteSize - total);
    if (!chunk || typeof chunk !== 'object' || chunk.index !== index || chunk.byteSize !== expected ||
      typeof chunk.sha256 !== 'string' || !hash.test(chunk.sha256)) return invalid();
    total += chunk.byteSize;
  }
  if (total !== voice.byteSize) return invalid();
  return {
    accountId: voice.accountId, coupleId: voice.coupleId, discussionId: voice.discussionId,
    token: voice.token, operationId: voice.operationId, byteSize: voice.byteSize, sha256: voice.sha256,
    durationMs: voice.durationMs, mime: 'audio/ogg', codec: 'opus', channels: 1,
    chunks: voice.chunks.map((chunk) => ({ index: chunk.index, byteSize: chunk.byteSize, sha256: chunk.sha256 })),
  };
}

export const getVoicePermissionAsync = () => invoke(() => native().getPermissionAsync());
export const requestVoicePermissionAsync = () => invoke(() => native().requestPermissionAsync());

export const voiceCaptureNative = {
  getPermission: getVoicePermissionAsync,
  start: async (request: CaptureRequest): Promise<void> => {
    validateVoiceScope(request);
    if (!uuid.test(request.captureId) || !uuid.test(request.operationId)) return invalid();
    await invoke(() => native().startCaptureAsync(JSON.stringify(request), native().getInteractionEpoch()));
  },
  stop: async (captureId: string, commit: boolean): Promise<DurableVoice | null> => {
    return invoke(async () => {
      const result = await native().stopCaptureAsync(captureId, commit, native().getInteractionEpoch());
      if (result === null) return null;
      try { return validateDurableVoice(JSON.parse(result)); } catch { return invalid(); }
    });
  },
  subscribe: (listener: (event: CaptureEvent) => void) => native().addListener('onCapture', (event) => {
    if (event.type === 'committed') {
      try { listener({ captureId: event.captureId, type: 'committed', voice: validateDurableVoice(event.voice) }); }
      catch { listener({ captureId: event.captureId, type: 'error', code: 'VOICE_INVALID_FILE' }); }
    } else listener(event);
  }),
};

export async function readVoiceRangeAsync(scope: VoiceScope, token: string, offset: number, length: number): Promise<VoiceRange> {
  validateVoiceScope(scope);
  if (!tokenPattern.test(token) || !Number.isSafeInteger(offset) || offset < 0 ||
    !Number.isSafeInteger(length) || length <= 0 || length > VOICE_CHUNK_BYTES) return invalid();
  const result = await invoke(() => native().readRangeAsync(JSON.stringify(scope), token, offset, length), 'VOICE_LOCAL_STORAGE_FAILED');
  if (!Number.isSafeInteger(result.byteSize) || result.byteSize !== length || !hash.test(result.sha256) ||
    typeof result.base64 !== 'string' || result.base64.length !== 4 * Math.ceil(length / 3) ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(result.base64)) return invalid();
  return { base64: result.base64, byteSize: result.byteSize, sha256: result.sha256 };
}

export async function removeVoiceAsync(scope: VoiceScope, token: string): Promise<void> {
  validateVoiceScope(scope);
  if (!tokenPattern.test(token)) return invalid();
  await invoke(() => native().removeAsync(JSON.stringify(scope), token), 'VOICE_LOCAL_STORAGE_FAILED');
}

export async function purgeVoiceScopeAsync(scope: VoicePurgeScope): Promise<void> {
  validateVoiceScope(scope, false);
  await invoke(() => native().purgeScopeAsync(JSON.stringify(scope)), 'VOICE_LOCAL_STORAGE_FAILED');
}

export async function removeAcknowledgedVoiceAsync(scope: VoiceScope, token: string): Promise<boolean> {
  validateVoiceScope(scope);
  if (!tokenPattern.test(token)) return invalid();
  const removed = await invoke(() => native().removeAcknowledgedAsync(JSON.stringify(scope), token), 'VOICE_LOCAL_STORAGE_FAILED');
  if (typeof removed !== 'boolean') return invalid();
  return removed;
}

export async function listDurableVoicesAsync(scope: VoicePurgeScope): Promise<DurableVoice[]> {
  validateVoiceScope(scope, false);
  const json = await invoke(() => native().listDurableAsync(JSON.stringify(scope)), 'VOICE_LOCAL_STORAGE_FAILED');
  let result: unknown;
  try { result = JSON.parse(json); } catch { return invalid(); }
  if (!Array.isArray(result)) return invalid();
  const voices = result.map(validateDurableVoice);
  if (voices.some((voice) => voice.accountId !== scope.accountId || (scope.coupleId !== undefined && voice.coupleId !== scope.coupleId) ||
    (scope.discussionId !== undefined && voice.discussionId !== scope.discussionId))) throw new Error('VOICE_INVALID_SCOPE');
  return voices;
}

export async function playVoiceAsync(request: VoicePlaybackRequest): Promise<void> {
  validateVoiceScope(request.scope);
  if (!uuid.test(request.playbackId)) return invalid();
  if (request.source.type === 'local') {
    if (!tokenPattern.test(request.source.token)) return invalid();
  } else {
    const url = new URL(request.source.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !/^Bearer [^\s]+$/.test(request.source.authorization) ||
      !Number.isSafeInteger(request.source.byteSize) || request.source.byteSize <= 0 || request.source.byteSize > VOICE_MAX_BYTES ||
      !hash.test(request.source.sha256) || request.source.durationMs <= 0 || request.source.durationMs > VOICE_MAX_DURATION_MS) return invalid();
  }
  await invoke(() => native().playAsync(JSON.stringify(request), native().getInteractionEpoch()), 'VOICE_PLAYBACK_UNAVAILABLE');
}

export const pauseVoiceAsync = (id: string) => invoke(() => native().pauseAsync(id), 'VOICE_PLAYBACK_UNAVAILABLE');
export const resumeVoiceAsync = (id: string) => invoke(() => native().resumeAsync(id, native().getInteractionEpoch()), 'VOICE_PLAYBACK_UNAVAILABLE');
export const seekVoiceAsync = (id: string, positionMs: number) => {
  if (!Number.isFinite(positionMs) || positionMs < 0 || positionMs > VOICE_MAX_DURATION_MS) return Promise.reject(new Error('VOICE_INVALID_FILE'));
  return invoke(() => native().seekAsync(id, positionMs, native().getInteractionEpoch()), 'VOICE_PLAYBACK_UNAVAILABLE');
};
export const stopVoiceAsync = (id: string) => invoke(() => native().stopPlaybackAsync(id), 'VOICE_PLAYBACK_UNAVAILABLE');
export const subscribeVoicePlayback = (listener: (event: VoicePlaybackState) => void) => native().addListener('onPlayback', listener);
