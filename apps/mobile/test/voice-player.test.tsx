import { act, renderHook } from '@testing-library/react-native';
import { randomUUID } from 'expo-crypto';
import { useVoicePlayer } from '../src/features/discussions/player';
import type { VoicePlaybackRequest, VoicePlaybackState } from '../src/features/discussions/voice-types';

const mockPlay = jest.fn(async (_request: VoicePlaybackRequest) => undefined);
const mockSeek = jest.fn(async (_id: string, _position: number) => undefined);
const mockStop = jest.fn<Promise<void>, [string]>(async (_id: string) => undefined);
const mockCleanup = jest.fn(async () => undefined);
let mockListener: (event: VoicePlaybackState) => void;
const mockCredential = jest.fn(async () => 'test-memory-credential');
let mockInteractive = true;
const mockProtectionListeners = new Set<() => void>();
jest.mock('../src/features/protection/provider', () => {
  const canInteract = () => mockInteractive;
  const subscribeLocked = (listener: () => void) => { mockProtectionListeners.add(listener); return () => { mockProtectionListeners.delete(listener); }; };
  return { useProtection: () => ({ canInteract, subscribeLocked }) };
});
jest.mock('../src/features/discussions/voice-native', () => ({
  playVoiceAsync: (request: VoicePlaybackRequest) => mockPlay(request),
  seekVoiceAsync: (id: string, position: number) => mockSeek(id, position),
  stopVoiceAsync: (id: string) => mockStop(id),
  subscribeVoicePlayback: (listener: typeof mockListener) => { mockListener = listener; return { remove: jest.fn() }; },
}));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn(async () => undefined) }) }));
jest.mock('../src/auth/provider', () => ({ useAuth: () => ({
  snapshot: { accountId: '11111111-1111-4111-8111-111111111111' }, outbox: { allowsDiscussion: () => true, cleanupVoiceFiles: () => mockCleanup() },
}) }));
jest.mock('../src/features/notes/queries', () => ({ useNoteScope: () => ({
  generation: 1, isCurrent: () => true, session: { realtimeCredential: mockCredential },
}) }));

const source = { type: 'remote' as const, messageId: 'message', byteSize: 8192, sha256: 'a'.repeat(64), durationMs: 3000 };
const emit = (id: string, phase: VoicePlaybackState['phase']) => mockListener({ playbackId: id, phase,
  positionMs: phase === 'finished' ? 3000 : 1000, durationMs: 3000, needsAuth: false });
beforeEach(() => {
  mockInteractive = true; mockProtectionListeners.clear();
  mockPlay.mockClear(); mockSeek.mockClear(); mockStop.mockClear(); mockCredential.mockClear();mockCleanup.mockClear();
  jest.mocked(randomUUID).mockReset().mockReturnValueOnce('11111111-1111-4111-8111-111111111111').mockReturnValueOnce('22222222-2222-4222-8222-222222222222');
});

test('a credential resolving after lock and unlock cannot start the old player', async () => {
  let resolve!: (value: string) => void;
  mockCredential.mockReturnValueOnce(new Promise(value => { resolve = value; }));
  const view = await renderHook(() => useVoicePlayer('couple', 'discussion'));
  let operation!: Promise<void>;
  await act(async () => { operation = view.result.current.play('message', source); await Promise.resolve(); });
  await act(async () => { mockInteractive = false; mockProtectionListeners.forEach(listener => listener()); });
  mockInteractive = true;
  await act(async () => { resolve('new-memory-credential'); await operation; });
  expect(mockPlay).not.toHaveBeenCalled(); expect(view.result.current.messageId).toBeNull();
});

test('locking stops playback and refuses seek or a new play until verification', async () => {
  const view = await renderHook(() => useVoicePlayer('couple', 'discussion'));
  await act(async () => { await view.result.current.play('message', source); });
  const id = mockPlay.mock.calls[0][0].playbackId;
  await act(async () => { mockInteractive = false; mockProtectionListeners.forEach(listener => listener()); });
  await act(async () => { await view.result.current.seek('message', source, 500); await view.result.current.play('message', source); });
  expect(mockStop).toHaveBeenCalledWith(id); expect(mockPlay).toHaveBeenCalledTimes(1); expect(mockSeek).not.toHaveBeenCalled();
  expect(view.result.current.messageId).toBeNull();
});

test.each(['finished', 'stopped'] as const)('seek after terminal %s creates a new native player at the selected position', async phase => {
  const view = await renderHook(() => useVoicePlayer('couple', 'discussion'));
  await act(async () => view.result.current.play('message', source));
  const firstId = mockPlay.mock.calls[0][0].playbackId;
  await act(async () => emit(firstId, phase));
  await act(async () => view.result.current.seek('message', source, 750));
  expect(mockPlay).toHaveBeenCalledTimes(2);
  const secondId = mockPlay.mock.calls[1][0].playbackId;
  expect(secondId).not.toBe(firstId);
  expect(mockStop).toHaveBeenCalledWith(firstId);
  expect(mockSeek).toHaveBeenCalledTimes(1);
  expect(mockSeek).toHaveBeenCalledWith(secondId, 750);
  expect(mockPlay.mock.calls[1][0].source).toMatchObject({ type: 'remote', authorization: 'Bearer test-memory-credential' });
  // A late event from the dead reader cannot retire its replacement.
  await act(async () => emit(firstId, 'finished'));
  await act(async () => view.result.current.seek('message', source, 1250));
  expect(mockPlay).toHaveBeenCalledTimes(2);
  expect(mockSeek).toHaveBeenLastCalledWith(secondId, 1250);
  await view.unmount();
});

test('seek during nonterminal playback keeps the existing native reader', async () => {
  const view = await renderHook(() => useVoicePlayer('couple', 'discussion'));
  await act(async () => view.result.current.play('message', source));
  const id = mockPlay.mock.calls[0][0].playbackId;
  await act(async () => emit(id, 'playing'));
  await act(async () => view.result.current.seek('message', source, 1500));
  expect(mockPlay).toHaveBeenCalledTimes(1);
  expect(mockSeek).toHaveBeenCalledTimes(1);
  expect(mockSeek).toHaveBeenCalledWith(id, 1500);
  expect(mockStop).not.toHaveBeenCalled();
  await view.unmount();
});

test('terminal playback closes its native reader before retrying retained ACK cleanup', async()=>{
 const view=await renderHook(()=>useVoicePlayer('couple','discussion'));
 await act(async()=>view.result.current.play('message',source));
 const id=mockPlay.mock.calls[0][0].playbackId;
 let close!:()=>void;mockStop.mockImplementationOnce(()=>new Promise<void>(resolve=>{close=resolve;}));
 await act(async()=>emit(id,'finished'));
 expect(mockStop).toHaveBeenCalledWith(id);expect(mockCleanup).not.toHaveBeenCalled();
 await act(async()=>{close();await Promise.resolve();});
 expect(mockCleanup).toHaveBeenCalledTimes(1);
 await act(async()=>emit(id,'stopped'));
 expect(mockCleanup).toHaveBeenCalledTimes(1);
 await view.unmount();
});
