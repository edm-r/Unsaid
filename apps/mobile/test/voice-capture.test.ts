jest.mock('expo', () => ({ requireNativeModule: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

import { createVoiceCapture } from '../src/features/discussions/voice-capture';
import { validateDurableVoice } from '../src/features/discussions/voice-native';
import type { CaptureEvent, CaptureRequest } from '../src/features/discussions/voice-native';
import type { DurableVoice, VoicePermission } from '../src/features/discussions/voice-types';

const scope = {
  accountId: '11111111-1111-4111-8111-111111111111',
  coupleId: '22222222-2222-4222-8222-222222222222',
  discussionId: '33333333-3333-4333-8333-333333333333',
};
const ids = ['44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555'];
const voice: DurableVoice = {
  ...scope, operationId: ids[1], token: 'a'.repeat(64), byteSize: 100,
  sha256: 'b'.repeat(64), durationMs: 1000, mime: 'audio/ogg', codec: 'opus', channels: 1,
  chunks: [{ index: 0, byteSize: 100, sha256: 'b'.repeat(64) }],
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};
const granted: VoicePermission = { status: 'granted', canAskAgain: true };

function harness() {
  let listener!: (event: CaptureEvent) => void;
  const implementation = {
    getPermission: jest.fn<Promise<VoicePermission>, []>().mockResolvedValue(granted),
    start: jest.fn<Promise<void>, [CaptureRequest]>().mockResolvedValue(undefined),
    stop: jest.fn<Promise<DurableVoice | null>, [string, boolean]>().mockResolvedValue(voice),
    subscribe: jest.fn((callback: (event: CaptureEvent) => void) => {
      listener = callback;
      return { remove: jest.fn() };
    }),
  };
  const callbacks = { onCommitted: jest.fn(), onError: jest.fn(), onState: jest.fn() };
  let index = 0;
  const controller = createVoiceCapture(callbacks, implementation, () => ids[index++]);
  return { implementation, callbacks, controller, event: (event: CaptureEvent) => listener(event) };
}

it('never requests permission or captures when the first hold is not already authorized', async () => {
  const h = harness();
  h.implementation.getPermission.mockResolvedValue({ status: 'undetermined', canAskAgain: true });
  await h.controller.pressIn(scope);
  expect(h.implementation.start).not.toHaveBeenCalled();
  expect(h.callbacks.onCommitted).not.toHaveBeenCalled();
  expect(h.callbacks.onError).toHaveBeenCalledWith('VOICE_PERMISSION_REQUIRED', ids[1]);
});

it('cancels a release while permission is being read without starting capture', async () => {
  const h = harness();
  const permission = deferred<VoicePermission>();
  h.implementation.getPermission.mockReturnValue(permission.promise);
  const start = h.controller.pressIn(scope);
  const release = h.controller.release();
  h.implementation.stop.mockResolvedValue(null);
  permission.resolve(granted);
  await Promise.all([start, release]);
  expect(h.implementation.start).not.toHaveBeenCalled();
  expect(h.implementation.stop).toHaveBeenCalledWith(ids[0], false);
  expect(h.callbacks.onCommitted).not.toHaveBeenCalled();
});

it('cancels a capture whose start resolves after the finger was released', async () => {
  const h = harness();
  const nativeStart = deferred<void>();
  h.implementation.start.mockReturnValue(nativeStart.promise);
  h.implementation.stop.mockResolvedValue(null);
  const start = h.controller.pressIn(scope);
  await Promise.resolve();
  const release = h.controller.release();
  nativeStart.resolve();
  await Promise.all([start, release]);
  expect(h.implementation.stop).toHaveBeenCalledTimes(1);
  expect(h.implementation.stop).toHaveBeenCalledWith(ids[0], false);
  expect(h.callbacks.onCommitted).not.toHaveBeenCalled();
});

it('commits once when two releases race with the native duration-cap event', async () => {
  const h = harness();
  await h.controller.pressIn(scope);
  const stop = deferred<DurableVoice | null>();
  h.implementation.stop.mockReturnValue(stop.promise);
  const release1 = h.controller.release();
  const release2 = h.controller.release();
  h.event({ captureId: ids[0], type: 'committed', voice });
  stop.resolve(voice);
  await Promise.all([release1, release2]);
  expect(h.implementation.stop).toHaveBeenCalledTimes(1);
  expect(h.callbacks.onCommitted).toHaveBeenCalledTimes(1);
});

it('commits the native duration cap without requiring a second release', async () => {
  const h = harness();
  await h.controller.pressIn(scope);
  h.event({ captureId: ids[0], type: 'committed', voice });
  await Promise.resolve();
  expect(h.callbacks.onCommitted).toHaveBeenCalledWith(voice);
  await h.controller.release();
  expect(h.implementation.stop).not.toHaveBeenCalled();
  expect(h.callbacks.onCommitted).toHaveBeenCalledTimes(1);
});

it('protects the committing phase while SQLCipher enqueue is still pending at the native duration cap', async () => {
  const h = harness();
  const enqueue = deferred<void>();
  h.callbacks.onCommitted.mockReturnValue(enqueue.promise);
  await h.controller.pressIn(scope);
  h.event({ captureId: ids[0], type: 'committed', voice: { ...voice, durationMs: 900000 } });
  expect(h.callbacks.onState).toHaveBeenLastCalledWith({ phase: 'committing', durationMs: 900000, metering: 0 });
  const released = h.controller.release();
  await h.controller.cancel();
  expect(h.callbacks.onCommitted).toHaveBeenCalledTimes(1);
  expect(h.implementation.stop).not.toHaveBeenCalled();
  enqueue.resolve();
  await released;
  expect(h.callbacks.onState).toHaveBeenLastCalledWith({ phase: 'idle', durationMs: 0, metering: 0 });
});

it('never enqueues a late callback after cancellation or from another scope', async () => {
  const h = harness();
  await h.controller.pressIn(scope);
  h.implementation.stop.mockResolvedValue(null);
  await h.controller.cancel();
  h.event({ captureId: ids[0], type: 'committed', voice });
  expect(h.callbacks.onCommitted).not.toHaveBeenCalled();
  const other = harness();
  await other.controller.pressIn(scope);
  other.event({ captureId: ids[0], type: 'committed', voice: { ...voice, discussionId: scope.accountId } });
  await other.controller.release();
  expect(other.callbacks.onCommitted).not.toHaveBeenCalled();
  expect(other.callbacks.onError).toHaveBeenCalledWith('VOICE_INVALID_SCOPE', ids[1]);
});

it('keeps an explicit committed operation alive when the screen disposes', async () => {
  const h = harness();
  await h.controller.pressIn(scope);
  const release = h.controller.release();
  await h.controller.dispose();
  await release;
  expect(h.callbacks.onCommitted).toHaveBeenCalledTimes(1);
  expect(h.implementation.stop).toHaveBeenCalledWith(ids[0], true);
});

it('preserves an ambiguous durable commit error so the UI can recover instead of inviting a second send', async () => {
  const h = harness();
  await h.controller.pressIn(scope);
  h.implementation.stop.mockRejectedValueOnce(Object.assign(new Error('Wrapped native rejection'), { code: 'VOICE_DURABLE_RECOVERY_REQUIRED' }));
  await h.controller.release();
  expect(h.callbacks.onError).toHaveBeenCalledWith('VOICE_DURABLE_RECOVERY_REQUIRED', ids[1]);
  expect(h.callbacks.onCommitted).not.toHaveBeenCalled();
});

it('requires a bounded actual Ogg-Opus manifest before accepting native persistence', () => {
  expect(validateDurableVoice(voice)).toEqual(voice);
  expect(() => validateDurableVoice({ ...voice, byteSize: 0 })).toThrow('VOICE_INVALID_FILE');
  expect(() => validateDurableVoice({ ...voice, mime: 'audio/aac' })).toThrow('VOICE_INVALID_FILE');
  expect(() => validateDurableVoice({ ...voice, durationMs: 900001 })).toThrow('VOICE_INVALID_FILE');
  expect(() => validateDurableVoice({ ...voice, chunks: [{ ...voice.chunks[0], index: 1 }] })).toThrow('VOICE_INVALID_FILE');
  expect(() => validateDurableVoice({ ...voice, chunks: [{ ...voice.chunks[0], byteSize: 99 }] })).toThrow('VOICE_INVALID_FILE');
  expect(() => validateDurableVoice({ ...voice, accountId: [voice.accountId] })).toThrow('VOICE_INVALID_SCOPE');
  expect(validateDurableVoice({ ...voice, path: '/private/file', key: 'secret', chunks: [{ ...voice.chunks[0], raw: 'private' }] })).toEqual(voice);
});
