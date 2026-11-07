const mockNative = {
  readRangeAsync: jest.fn(), removeAsync: jest.fn(), removeAcknowledgedAsync: jest.fn(), purgeScopeAsync: jest.fn(), listDurableAsync: jest.fn(),
};
jest.mock('expo', () => ({ requireNativeModule: () => mockNative }));

import { listDurableVoicesAsync, readVoiceRangeAsync, removeVoiceAsync, removeAcknowledgedVoiceAsync } from '../src/features/discussions/voice-native';

const scope = {
  accountId: '11111111-1111-4111-8111-111111111111',
  coupleId: '22222222-2222-4222-8222-222222222222',
  discussionId: '33333333-3333-4333-8333-333333333333',
};
const token = 'a'.repeat(64);
const voice = { ...scope, token, operationId: '44444444-4444-4444-8444-444444444444', byteSize: 4,
  sha256: 'b'.repeat(64), durationMs: 20, mime: 'audio/ogg', codec: 'opus', channels: 1,
  chunks: [{ index: 0, byteSize: 4, sha256: 'b'.repeat(64) }] };

it('keeps the native busy-reader result distinct from successful ACK deletion',async()=>{
 mockNative.removeAcknowledgedAsync.mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(undefined);
 await expect(removeAcknowledgedVoiceAsync(scope,token)).resolves.toBe(false);
 await expect(removeAcknowledgedVoiceAsync(scope,token)).resolves.toBe(true);
 await expect(removeAcknowledgedVoiceAsync(scope,token)).rejects.toThrow('VOICE_INVALID_FILE');
});

it('rejects overlarge ranges before crossing the native boundary', async () => {
  await expect(readVoiceRangeAsync(scope, token, 0, 262145)).rejects.toThrow('VOICE_INVALID_FILE');
  expect(mockNative.readRangeAsync).not.toHaveBeenCalled();
});

it('normalizes wrapped native errors without retaining private platform messages', async () => {
  mockNative.readRangeAsync.mockRejectedValueOnce(Object.assign(new Error('Call rejected: private/file/path'), { code: 'VOICE_ACCESS_REVOKED' }));
  await expect(readVoiceRangeAsync(scope, token, 0, 4)).rejects.toMatchObject({ message: 'VOICE_ACCESS_REVOKED', code: 'VOICE_ACCESS_REVOKED' });
  mockNative.readRangeAsync.mockRejectedValueOnce(new Error('platform details'));
  await expect(readVoiceRangeAsync(scope, token, 0, 4)).rejects.toMatchObject({ message: 'VOICE_LOCAL_STORAGE_FAILED' });
  mockNative.removeAsync.mockRejectedValueOnce(Object.assign(new Error('Wrapped path'), { code: 'VOICE_DURABLE_RECOVERY_REQUIRED' }));
  await expect(removeVoiceAsync(scope, token)).rejects.toMatchObject({ message: 'VOICE_DURABLE_RECOVERY_REQUIRED', code: 'VOICE_DURABLE_RECOVERY_REQUIRED' });
});

it('refuses a recovered descriptor from another account or discussion', async () => {
  mockNative.listDurableAsync.mockResolvedValueOnce(JSON.stringify([{ ...voice, accountId: scope.coupleId }]));
  await expect(listDurableVoicesAsync(scope)).rejects.toThrow('VOICE_INVALID_SCOPE');
  mockNative.listDurableAsync.mockResolvedValueOnce(JSON.stringify([{ ...voice, discussionId: scope.accountId }]));
  await expect(listDurableVoicesAsync(scope)).rejects.toThrow('VOICE_INVALID_SCOPE');
  mockNative.listDurableAsync.mockResolvedValueOnce(JSON.stringify([{ ...voice, path: '/private', key: 'never store' }]));
  await expect(listDurableVoicesAsync(scope)).resolves.toEqual([voice]);
});

it('returns only a bounded canonical decrypted range', async () => {
  mockNative.readRangeAsync.mockResolvedValueOnce({ base64: 'T2dnUw==', byteSize: 4, sha256: voice.sha256, path: '/private', key: 'never return' });
  await expect(readVoiceRangeAsync(scope, token, 0, 4)).resolves.toEqual({ base64: 'T2dnUw==', byteSize: 4, sha256: voice.sha256 });
});
