import { QueryClient, QueryClientProvider as MockQueryProvider, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import type { Bootstrap, ChatMessage, ClosureResponse, DiscussionResponse } from '@unsaid/contracts';
import { renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useEffect, useSyncExternalStore as mockUseSyncExternalStore, type PropsWithChildren } from 'react';
import { Alert, FlatList, Text } from 'react-native';
import { ApiFailure } from '../src/api/client';
import RootLayout from '../src/app/_layout';
import DiscussionRoute from '../src/app/discussion';
import { clearPrivateNoteQueries } from '../src/features/notes/data';
import { messagesKey, type MessagesData } from '../src/features/discussions/data';
import { closureKey } from '../src/features/discussions/closure';
import type { VoiceCaptureCallbacks, VoicePermission } from '../src/features/discussions/voice-types';
import { author, bootstrap as fixture, coupleId, deferred, noteId, now, operationId, otherCouple, partner } from './notes-fixtures';

// Real route, guards, query/schema and screen; only external auth/network/font/native
// boundaries are replaced. These synthetic fixtures are not native evidence.
jest.unmock('expo-router');
jest.mock('@expo-google-fonts/plus-jakarta-sans', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: async () => undefined, hideAsync: async () => undefined }));
jest.mock('../src/features/notes/realtime', () => ({ useNotesRealtime: () => undefined }));
let mockComposerSend: () => void = () => undefined;
jest.mock('../src/features/discussions/composer', () => {
  const actual = jest.requireActual<typeof import('../src/features/discussions/composer')>('../src/features/discussions/composer');
  return { ...actual, MessageComposer: (props: Parameters<typeof actual.MessageComposer>[0]) => {
    mockComposerSend = props.onSendText;
    return <actual.MessageComposer {...props} />;
  } };
});
let mockCaptureCallbacks: VoiceCaptureCallbacks | null = null;
const mockPermission = jest.fn<Promise<VoicePermission>, []>(async () => ({ status: 'granted', canAskAgain: true }));
const mockRequestPermission = jest.fn(async () => ({ status: 'granted', canAskAgain: true }));
const mockRemoveVoice = jest.fn<Promise<void>, [unknown, string]>(async () => undefined);
const mockCaptureCancel = jest.fn(async () => undefined);
const mockCaptureDispose = jest.fn(async () => undefined);
jest.mock('../src/features/discussions/voice-native', () => ({
  getVoicePermissionAsync: () => mockPermission(), requestVoicePermissionAsync: () => mockRequestPermission(),
  removeVoiceAsync: (scope: unknown, token: string) => mockRemoveVoice(scope, token),
  subscribeVoicePlayback: () => ({ remove: () => undefined }), stopVoiceAsync: async () => undefined,
}));
jest.mock('../src/features/discussions/voice-capture', () => ({ createVoiceCapture: (callbacks: VoiceCaptureCallbacks) => {
  mockCaptureCallbacks = callbacks;
  return { pressIn: async () => undefined, release: async () => null, cancel: () => mockCaptureCancel(), dispose: () => mockCaptureDispose() };
} }));
const mockListeners = new Set<() => void>();
const mockRequest = jest.fn();
const mockMessagesRequest = jest.fn();
const mockClosureRequest = jest.fn();
let mockSnapshot = { status: 'signedIn', generation: 1 };
let mockBootstrap: Bootstrap = fixture;
let mockDiscussionBlocked = false;
let mockDiscussionClosed = false;
let mockClient: QueryClient;
const mockSession = { snapshot: () => mockSnapshot, request: (path: string, ...args: unknown[]) => path.endsWith('/closure') ? mockClosureRequest(path, ...args) : path.includes('/messages?') ? mockMessagesRequest(path, ...args) : mockRequest(path, ...args) };
const mockQueue = { pendingNotes: [], pendingMessages: [], ready: true, online: true, failure: null, scope: `1:${fixture.self.id}:${coupleId}` };
const mockOutbox = { separationPending: () => false, revision: () => 0, allows: () => true, allowsDiscussion: () => !mockDiscussionBlocked,
  discussionWasClosed: () => mockDiscussionClosed,
  checkingDiscussionClosure: () => false,
  acceptDiscussionClosure: jest.fn(async (value: unknown) => {
    const result = value as ClosureResponse;
    if (result.closure.state === 'DELETED') { mockDiscussionClosed = true; mockDiscussionBlocked = true; }
    return result;
  }),
  readDiscussionClosure: jest.fn(async (id: string) => mockClosureRequest(`/couples/${coupleId}/discussions/${id}/closure`)),
  scope: () => ({ accountId: mockBootstrap.self.id, coupleId, generation: mockSnapshot.generation }),
  snapshot: () => mockQueue, subscribe: () => () => undefined,
  rememberDiscussion: jest.fn(async () => undefined), loadKnownDiscussion: jest.fn<Promise<DiscussionResponse | null>, [string]>(async () => null),
  handleDiscussionFailure: jest.fn(async () => undefined), reconcileMessages: jest.fn(async () => undefined),
  enqueueText: jest.fn<Promise<void>, [string, string, string?]>(async () => undefined), enqueueVoice: jest.fn<Promise<void>, unknown[]>(async () => undefined),
  scopeChanged: jest.fn<Promise<void>, []>(async () => undefined), operationState: jest.fn<Promise<'PENDING' | 'SENDING' | 'ACKNOWLEDGED' | 'FAILED' | undefined>, [string]>(async () => undefined),
};
jest.mock('../src/auth/provider', () => ({
  AppProvider: ({ children }: PropsWithChildren) => <MockQueryProvider client={mockClient}>{children}</MockQueryProvider>,
  useAuth: () => ({ snapshot: { ...mockUseSyncExternalStore((listener) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; }, () => mockSnapshot), accountId: mockBootstrap.self.id }, session: mockSession, outbox: mockOutbox, initialReady: true, initialError: null }),
  useBootstrap: () => ({ data: mockBootstrap, error: null, refetch: jest.fn() }),
}));
const discussionId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a629';
const key = (generation = 1) => ['discussion', generation, coupleId, discussionId];
const route = `/discussion?coupleId=${coupleId}&discussionId=${discussionId}`;
const routes = { _layout: RootLayout, index: () => <Text>Bienvenue</Text>, email: () => <Text>E-mail</Text>, otp: () => <Text>OTP</Text>, profile: () => <Text>Profil</Text>, connection: () => <Text>Liaison</Text>, space: () => <Text>Espace</Text>, note: () => <Text>Éditeur</Text>, discussion: DiscussionRoute };
function response(ownership: 'AUTHOR' | 'PARTNER' = 'PARTNER', content = 'Un texte partagé.\nSa seconde ligne reste entière.'): DiscussionResponse {
  const note = ownership === 'AUTHOR'
    ? { ...author(content, 2).note, visibility: 'SHARED' as const, discussionId, revealAt: now }
    : { ...partner, visibility: 'SHARED' as const, version: 2, discussionId, revealAt: now, excerpt: 'Un texte partagé.', content };
  return { coupleId, version: 2, serverNow: now, discussion: { id: discussionId, noteId, createdAt: now, openedAt: now, note, state: 'OPEN', lastSequence: '0' } };
}
async function changeSession(status: string, generation: number, bootstrap = mockBootstrap) {
  await act(async () => {
    mockSnapshot = { status, generation }; mockBootstrap = bootstrap;
    mockClient.setQueryData(['bootstrap', generation], bootstrap);
    mockListeners.forEach(listener => listener());
  });
}
beforeEach(() => {
  mockRequest.mockReset(); mockSnapshot = { status: 'signedIn', generation: 1 }; mockBootstrap = fixture;
  mockDiscussionBlocked = false;
  mockDiscussionClosed = false;
  mockClosureRequest.mockReset().mockResolvedValue({ coupleId, discussionId, serverNow: now, closure: { state: 'OPEN', consentVersion: 1 } });
  mockOutbox.acceptDiscussionClosure.mockClear(); mockOutbox.readDiscussionClosure.mockClear();
  mockQueue.online = true;
  mockOutbox.loadKnownDiscussion.mockReset().mockResolvedValue(null);
  mockOutbox.enqueueText.mockReset().mockResolvedValue(undefined);
  mockOutbox.enqueueVoice.mockReset().mockResolvedValue(undefined);
  mockOutbox.scopeChanged.mockReset().mockResolvedValue(undefined); mockOutbox.operationState.mockReset().mockResolvedValue(undefined);
  mockCaptureCallbacks = null; mockPermission.mockReset().mockResolvedValue({ status: 'granted', canAskAgain: true });
  mockCaptureCancel.mockClear();
  mockCaptureDispose.mockClear();
  mockRemoveVoice.mockReset().mockResolvedValue(undefined); mockRequestPermission.mockClear();
  mockMessagesRequest.mockReset().mockResolvedValue({ coupleId, discussionId, items: [], serverNow: now, lastSequence: '0', nextBefore: null, nextAfter: null, hasMore: false });
  onlineManager.setOnline(true);
  mockClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  // The auth boundary above replaces the bootstrap observer, so retain its
  // canonical cache explicitly while discussion queries use production gcTime.
  mockClient.setQueryDefaults(['bootstrap'], { gcTime: Infinity });
  mockClient.setQueryData(['bootstrap', 1], fixture);
});
afterEach(() => { mockClient.clear(); onlineManager.setOnline(true); });

test.each(['AUTHOR', 'PARTNER'] as const)('loads the full %s text from the scoped response, with the correct side and the V3 message composer', async ownership => {
  const pending = deferred<DiscussionResponse>(); mockRequest.mockReturnValue(pending.promise);
  await renderRouter(routes, { initialUrl: route });
  expect(screen.getByLabelText('Ouverture de la discussion')).toBeVisible();
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  const result = response(ownership);
  await act(async () => pending.resolve(result));
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toHaveProp('children', result.discussion.note.content));
  expect(screen.getByTestId('message-origin-note')).toHaveStyle({ alignSelf: ownership === 'AUTHOR' ? 'flex-end' : 'flex-start' });
  expect(screen.getByText('Soleil')).toBeVisible();
  expect(screen.getByText('S')).toBeVisible();
  expect(screen.queryByLabelText('Ouverture de la discussion')).not.toBeOnTheScreen();
  expect(screen.getByTestId('chat-message-input')).toBeVisible();
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest).toHaveBeenCalledWith(`/couples/${coupleId}/discussions/${discussionId}`);
});

test('the discussion uses the Figma Aujourd’hui separator for a note opened on the current local day', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
  try {
    mockRequest.mockResolvedValue(response());
    await renderRouter(routes, { initialUrl: route });
    await waitFor(() => expect(screen.getByText('Aujourd’hui')).toBeVisible());
    expect(screen.getByTestId('shared-note-content')).toBeVisible();
  } finally { clock.mockRestore(); }
});

test('a rejected read offers a real retry and renders only its successful response', async () => {
  mockRequest.mockRejectedValueOnce(new ApiFailure('REQUEST_FAILED', 400)).mockResolvedValueOnce(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Réessayer' })).toBeVisible());
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toBeVisible());
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('a temporary failed read stays contextual and reconnecting rereads the real endpoint', async () => {
  mockRequest.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValueOnce(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByText('Cette discussion est disponible en ligne.')).toBeVisible());
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await act(async () => onlineManager.setOnline(false));
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toBeVisible());
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

test.each(['DISCUSSION_UNAVAILABLE', 'COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY', 'SESSION_REVOKED'] as const)('a %s response hides cached text and returns to the notes', async code => {
  mockClient.setQueryData(key(), response());
  mockRequest.mockRejectedValue(new ApiFailure(code, code === 'DISCUSSION_UNAVAILABLE' ? 404 : code === 'SESSION_REVOKED' ? 401 : 403));
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Revenir aux notes' })).toBeVisible());
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Revenir aux notes' }));
  expect(screen).toHavePathname('/space');
});

test.each(['couple', 'discussion', 'hidden-partner'] as const)('rejects an inconsistent %s response without displaying its content', async mismatch => {
  const value = response();
  if (mismatch === 'couple') value.coupleId = otherCouple;
  else if (mismatch === 'discussion') value.discussion.id = noteId;
  else (value.discussion.note as { visibility: string }).visibility = 'SCHEDULED';
  mockRequest.mockResolvedValue(value);
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Réessayer' })).toBeVisible());
  expect(mockClient.getQueryState(key())?.error).toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  expect(mockClient.getQueryData(key())).toBeUndefined();
});

test.each([
  '/discussion',
  `/discussion?coupleId=invalid&discussionId=${discussionId}`,
  `/discussion?coupleId=${coupleId}&discussionId=invalid`,
  `/discussion?coupleId=${otherCouple}&discussionId=${discussionId}`,
])('the real route rejects %s before any discussion request', async initialUrl => {
  await renderRouter(routes, { initialUrl });
  expect(screen).toHavePathname('/space');
  expect(mockRequest).not.toHaveBeenCalled();
});

test.each(['session', 'gate', 'couple'] as const)('a %s change removes an open discussion and prevents any late read from restoring it', async kind => {
  const pending = deferred<DiscussionResponse>();
  mockRequest.mockReturnValue(pending.promise); mockClient.setQueryData(key(), response());
  await renderRouter(routes, { initialUrl: route });
  expect(screen.getByTestId('shared-note-content')).toBeVisible();
  const changed = kind === 'gate' ? { ...fixture, gate: 'INVITATION' as const, couple: null }
    : kind === 'couple' ? { ...fixture, couple: { ...fixture.couple!, id: otherCouple } } : fixture;
  await changeSession(kind === 'session' ? 'signedOut' : 'signedIn', kind === 'session' ? 2 : 1, changed);
  await act(async () => pending.resolve(response('PARTNER', 'Une ancienne réponse privée')));
  expect(screen).toHavePathname(kind === 'session' ? '/' : kind === 'gate' ? '/connection' : '/space');
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  expect(screen.queryByText('Une ancienne réponse privée')).not.toBeOnTheScreen();
  await waitFor(() => expect(mockClient.getQueryData(key())).toBeUndefined());
});

test('a response from the prior session cannot replace a newly loaded discussion', async () => {
  const prior = deferred<DiscussionResponse>();
  mockRequest.mockReturnValueOnce(prior.promise).mockResolvedValue(response('AUTHOR', 'Texte de la session actuelle'));
  await renderRouter(routes, { initialUrl: route });
  await changeSession('signedIn', 2);
  await waitFor(() => expect(screen.getByText('Texte de la session actuelle')).toBeVisible());
  await act(async () => prior.resolve(response('PARTNER', 'Ancienne réponse à ignorer')));
  expect(screen.getByText('Texte de la session actuelle')).toBeVisible();
  expect(screen.queryByText('Ancienne réponse à ignorer')).not.toBeOnTheScreen();
  expect(mockClient.getQueryData(key(2))).toMatchObject({ discussion: { note: { content: 'Texte de la session actuelle' } } });
  await waitFor(() => expect(mockClient.getQueryData(key(1))).toBeUndefined());
});

test('purging an observed discussion removes its displayed content while bootstrap is still cached', async () => {
  mockRequest.mockResolvedValue(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toBeVisible());
  await act(async () => {
    // Real purges first install the coordinator's scope/thread barrier; clearing
    // queries alone cannot revoke a server permission while auth is unchanged.
    mockDiscussionBlocked = true;
    clearPrivateNoteQueries(mockClient);
  });
  expect(mockClient.getQueryData(['bootstrap', 1])).toEqual(fixture);
  expect(mockClient.getQueryData(key())).toBeUndefined();
  await waitFor(() => expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen());
});

test('send waits for the durable enqueue before clearing the memory-only draft and never posts directly', async () => {
  const committed = deferred<void>(); mockOutbox.enqueueText.mockReturnValueOnce(committed.promise);
  mockRequest.mockResolvedValue(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.changeText(screen.getByTestId('chat-message-input'), 'Mon texte à envoyer');
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer le message' }));
  expect(mockOutbox.enqueueText).toHaveBeenCalledWith(discussionId, 'Mon texte à envoyer', expect.any(String));
  expect(screen.getByTestId('chat-message-input')).toHaveProp('value', 'Mon texte à envoyer');
  expect(screen.getByRole('button', { name: 'Envoyer le message' })).toBeDisabled();
  await act(async () => committed.resolve());
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toHaveProp('value', ''));
  expect(mockRequest.mock.calls.every(([, options]) => !options || !('method' in options))).toBe(true);
});

test.each([['a different next draft', 'Le message suivant reste à envoyer'], ['the same text retyped after clearing', 'Premier message confirmé']])('editing %s during a durable commit preserves it and rejects another send until that commit finishes', async (_case, nextDraft) => {
  const committed = deferred<void>(); mockOutbox.enqueueText.mockReturnValueOnce(committed.promise);
  mockRequest.mockResolvedValue(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.changeText(screen.getByTestId('chat-message-input'), 'Premier message confirmé');
  const send = mockComposerSend;
  // Two gestures can arrive before React renders the disabled button. The
  // imperative guard must still enqueue the explicit intention only once.
  await act(async () => { send(); send(); });
  expect(mockOutbox.enqueueText).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('chat-message-input')).toHaveProp('editable', true);
  await fireEvent.changeText(screen.getByTestId('chat-message-input'), '');
  expect(screen.getByTestId('chat-microphone')).toBeDisabled();
  await fireEvent.changeText(screen.getByTestId('chat-message-input'), nextDraft);
  expect(screen.getByRole('button', { name: 'Envoyer le message' })).toBeDisabled();
  await act(async () => send());
  expect(mockOutbox.enqueueText).toHaveBeenCalledTimes(1);
  await act(async () => committed.resolve());
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toHaveProp('value', nextDraft));
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer le message' }));
  await waitFor(() => expect(mockOutbox.enqueueText).toHaveBeenCalledTimes(2));
  expect(mockOutbox.enqueueText.mock.calls.map(call => call[1])).toEqual(['Premier message confirmé', nextDraft]);
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toHaveProp('value', ''));
});

test('a failed local commit keeps the draft visible and offers no false pending acknowledgement', async () => {
  mockOutbox.enqueueText.mockRejectedValueOnce(new ApiFailure('LOCAL_STORAGE_UNAVAILABLE'));
  mockRequest.mockResolvedValue(response()); await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.changeText(screen.getByTestId('chat-message-input'), 'Le disque est plein');
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer le message' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Ton texte est encore ici\./));
  expect(screen.getByTestId('chat-message-input')).toHaveProp('value', 'Le disque est plein');
  expect(screen.queryByLabelText('En attente de connexion')).not.toBeOnTheScreen();
  const firstOperation = mockOutbox.enqueueText.mock.calls[0][2];
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer le message' }));
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toHaveProp('value', ''));
  expect(mockOutbox.enqueueText.mock.calls[1][2]).toBe(firstOperation);
});

test('a previously authorized encrypted discussion opens offline and still permits explicit durable text send', async () => {
  mockQueue.online = false; onlineManager.setOnline(false);
  mockOutbox.loadKnownDiscussion.mockResolvedValue(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toBeVisible());
  expect(mockRequest).not.toHaveBeenCalled(); expect(mockMessagesRequest).not.toHaveBeenCalled();
  expect(screen.queryByText('Cette discussion est disponible en ligne.')).not.toBeOnTheScreen();
  await fireEvent.changeText(screen.getByTestId('chat-message-input'), 'Message sans réseau');
  expect(screen.getByRole('button', { name: 'Envoyer le message' })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer le message' }));
  expect(mockOutbox.enqueueText).toHaveBeenCalledWith(discussionId, 'Message sans réseau', expect.any(String));
});

test('permission confirmation never starts a recording until a new explicit hold', async () => {
  mockPermission.mockResolvedValue({ status: 'undetermined', canAskAgain: true });
  mockRequest.mockResolvedValue(response()); await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeVisible());
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
  await waitFor(() => expect(screen.getByText('Autoriser le microphone ?')).toBeVisible());
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressOut');
  mockPermission.mockResolvedValue({ status: 'granted', canAskAgain: true });
  await fireEvent.press(screen.getByRole('button', { name: 'Autoriser' }));
  await waitFor(() => expect(screen.queryByText('Autoriser le microphone ?')).not.toBeOnTheScreen());
  expect(mockCaptureCallbacks).toBeNull(); expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
  await waitFor(() => expect(mockCaptureCallbacks).not.toBeNull());
});

test('a release while permission lookup is pending cannot start a late orphan recording', async () => {
  const permission = deferred<VoicePermission>(); mockPermission.mockReturnValueOnce(permission.promise);
  mockRequest.mockResolvedValue(response()); await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeVisible());
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressOut');
  await act(async () => permission.resolve({ status: 'granted', canAskAgain: true }));
  expect(mockCaptureCallbacks).toBeNull(); expect(mockOutbox.enqueueVoice).not.toHaveBeenCalled();
});

test('ambiguous native durability blocks later sends until the original operation has been recovered', async () => {
  const recovered = deferred<void>(); mockOutbox.scopeChanged.mockReturnValueOnce(recovered.promise);
  mockOutbox.operationState.mockResolvedValue('ACKNOWLEDGED');
  mockRequest.mockResolvedValue(response()); await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeVisible());
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
  await waitFor(() => expect(mockCaptureCallbacks).not.toBeNull());
  await act(async () => mockCaptureCallbacks!.onError!('VOICE_DURABLE_RECOVERY_REQUIRED', operationId));
  expect(screen.getByTestId('chat-microphone')).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent(/Ton vocal est conservé/);
  await act(async () => recovered.resolve());
  await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeEnabled());
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(mockOutbox.operationState).toHaveBeenCalledWith(operationId);
  expect(mockOutbox.enqueueVoice).not.toHaveBeenCalled();
});

test.each(['PENDING', 'SENDING', 'ACKNOWLEDGED'] as const)('a lost SQL commit response with state %s never deletes the only vocal file', async state => {
  mockOutbox.enqueueVoice.mockRejectedValueOnce(new ApiFailure('LOCAL_STORAGE_UNAVAILABLE'));
  mockOutbox.operationState.mockResolvedValueOnce(state);
  mockRequest.mockResolvedValue(response()); await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeVisible());
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
  await waitFor(() => expect(mockCaptureCallbacks).not.toBeNull());
  const voice = { accountId: fixture.self.id, coupleId, discussionId, operationId, token: 'a'.repeat(64),
    mime: 'audio/ogg' as const, codec: 'opus' as const, channels: 1 as const, byteSize: 4, durationMs: 100,
    sha256: 'b'.repeat(64), chunks: [{ index: 0, byteSize: 4, sha256: 'b'.repeat(64) }] };
  await act(async () => mockCaptureCallbacks!.onCommitted(voice));
  expect(mockRemoveVoice).not.toHaveBeenCalled();
  expect(mockOutbox.scopeChanged).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('an unreadable SQL commit result retains the vocal and blocks later sends until recovery finishes', async () => {
  const recovery = deferred<void>();
  mockOutbox.enqueueVoice.mockRejectedValueOnce(new ApiFailure('LOCAL_STORAGE_UNAVAILABLE'));
  mockOutbox.operationState.mockRejectedValueOnce(new ApiFailure('LOCAL_STORAGE_UNAVAILABLE')).mockResolvedValue('ACKNOWLEDGED');
  mockOutbox.scopeChanged.mockReturnValueOnce(recovery.promise);
  mockRequest.mockResolvedValue(response()); await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeVisible());
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
  await waitFor(() => expect(mockCaptureCallbacks).not.toBeNull());
  const voice = { accountId: fixture.self.id, coupleId, discussionId, operationId, token: 'a'.repeat(64),
    mime: 'audio/ogg' as const, codec: 'opus' as const, channels: 1 as const, byteSize: 4, durationMs: 100,
    sha256: 'b'.repeat(64), chunks: [{ index: 0, byteSize: 4, sha256: 'b'.repeat(64) }] };
  let settled!: Promise<void>;
  await act(async () => { settled = Promise.resolve(mockCaptureCallbacks!.onCommitted(voice)); });
  expect(screen.getByTestId('chat-microphone')).toBeDisabled();
  expect(mockRemoveVoice).not.toHaveBeenCalled();
  await act(async () => { recovery.resolve(); await settled; });
  expect(screen.getByTestId('chat-microphone')).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('a screen leaving during an ambiguous SQL commit never discards its explicit vocal send', async () => {
  const commit = deferred<void>(); mockOutbox.enqueueVoice.mockReturnValueOnce(commit.promise);
  mockRequest.mockResolvedValue(response()); await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeVisible());
  await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
  await waitFor(() => expect(mockCaptureCallbacks).not.toBeNull());
  const voice = { accountId: fixture.self.id, coupleId, discussionId, operationId, token: 'a'.repeat(64),
    mime: 'audio/ogg' as const, codec: 'opus' as const, channels: 1 as const, byteSize: 4, durationMs: 100,
    sha256: 'b'.repeat(64), chunks: [{ index: 0, byteSize: 4, sha256: 'b'.repeat(64) }] };
  let settled!: Promise<void>;
  await act(async () => { settled = Promise.resolve(mockCaptureCallbacks!.onCommitted(voice)); });
  await changeSession('signedOut', 2);
  await act(async () => { commit.reject(new ApiFailure('LOCAL_STORAGE_UNAVAILABLE')); await settled; });
  expect(mockRemoveVoice).not.toHaveBeenCalled();
  expect(mockOutbox.operationState).not.toHaveBeenCalled();
});

function observeDiscussionScroll() {
  let next = 0;
  const frames = new Map<number, (time: number) => void>();
  const request = jest.spyOn(global, 'requestAnimationFrame').mockImplementation(callback => {
    const id = ++next; frames.set(id, callback); return id;
  });
  const cancel = jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(id => { if (typeof id === 'number') frames.delete(id); });
  const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => undefined);
  return { scroll, flush: async () => {
    await act(async () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback(0)); });
  }, restore: () => { request.mockRestore(); cancel.mockRestore(); scroll.mockRestore(); } };
}
function historyMessage(sequence: number): ChatMessage {
  return { id: `11111111-1111-4111-8111-${String(sequence).padStart(12, '0')}`, discussionId,
    authorUserId: fixture.couple!.partner!.id, ownership: 'PARTNER', kind: 'TEXT', sequence: String(sequence),
    createdAt: now, content: `Message précédent ${sequence}` };
}
const scrollEvent = (y: number, height: number, contentHeight: number) => ({ nativeEvent: {
  contentOffset: { x: 0, y }, layoutMeasurement: { width: 360, height }, contentSize: { width: 360, height: contentHeight },
} });
const listLayout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
async function openOlderHistory(scroll: ReturnType<typeof observeDiscussionScroll>) {
  mockRequest.mockResolvedValue(response());
  mockMessagesRequest.mockImplementation(async (path: string) => {
    const older = path.includes('before=6');
    return { coupleId, discussionId, serverNow: now, lastSequence: '35',
      items: Array.from({ length: older ? 5 : 30 }, (_, index) => historyMessage(index + (older ? 1 : 6))),
      nextBefore: older ? null : '6', nextAfter: null, hasMore: !older };
  });
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Voir les messages précédents' })).toBeVisible());
  const list = screen.getByTestId('discussion-content');
  await fireEvent(list, 'layout', listLayout(600));
  await fireEvent(list, 'contentSizeChange', 360, 3600);
  await scroll.flush(); scroll.scroll.mockClear();
  await fireEvent(list, 'scrollBeginDrag', scrollEvent(500, 600, 3600));
  await fireEvent.scroll(list, scrollEvent(500, 600, 3600));
  await fireEvent(list, 'scrollEndDrag', scrollEvent(500, 600, 3600));
  await fireEvent.press(screen.getByRole('button', { name: 'Voir les messages précédents' }));
  await waitFor(() => expect(mockClient.getQueryData<MessagesData>(messagesKey(1, coupleId, discussionId))?.items).toHaveLength(35));
  await fireEvent(list, 'contentSizeChange', 360, 4200);
  await scroll.flush();
  expect(scroll.scroll).not.toHaveBeenCalled();
  return list;
}

test('an own ACK published before enqueue resolves is revealed above the composer after reading older history', async () => {
  const scroll = observeDiscussionScroll();
  try {
    const list = await openOlderHistory(scroll);
    const commit = deferred<void>(); mockOutbox.enqueueText.mockReturnValueOnce(commit.promise);
    await fireEvent.changeText(screen.getByTestId('chat-message-input'), 'Une seule intention texte');
    await fireEvent.press(screen.getByRole('button', { name: 'Envoyer le message' }));
    const operation = mockOutbox.enqueueText.mock.calls[0][2]!;
    await act(async () => mockClient.setQueryData<MessagesData>(messagesKey(1, coupleId, discussionId), previous => ({
      ...previous!, lastSequence: '36', items: [...previous!.items, { ...historyMessage(36),
        authorUserId: fixture.self.id, ownership: 'AUTHOR', operationId: operation, content: 'Une seule intention texte' }],
    })));
    await fireEvent(list, 'contentSizeChange', 360, 4380);
    await scroll.flush();
    expect(scroll.scroll).not.toHaveBeenCalled();
    await act(async () => commit.resolve());
    await scroll.flush();
    expect(scroll.scroll).toHaveBeenLastCalledWith({ offset: 3780, animated: false });
    expect(screen.getByTestId('chat-message-input')).toHaveProp('value', '');
    // A delayed native scroll notification must not cancel following while the
    // final bubble/pending replacement is still being measured.
    await fireEvent.scroll(list, scrollEvent(3500, 600, 4400));
    await fireEvent(list, 'contentSizeChange', 360, 4400);
    await scroll.flush();
    expect(scroll.scroll).toHaveBeenLastCalledWith({ offset: 3800, animated: false });
    expect(mockOutbox.enqueueText).toHaveBeenCalledTimes(1);
  } finally { scroll.restore(); }
});

test('passive keyboard viewport changes keep the measured latest message in view', async () => {
  const scroll = observeDiscussionScroll();
  try {
    mockRequest.mockResolvedValue(response());
    await renderRouter(routes, { initialUrl: route });
    await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
    const list = screen.getByTestId('discussion-content');
    await fireEvent(list, 'layout', listLayout(600));
    await fireEvent(list, 'contentSizeChange', 360, 1400);
    await scroll.flush();
    expect(scroll.scroll).toHaveBeenLastCalledWith({ offset: 800, animated: false });
    await fireEvent.scroll(list, scrollEvent(800, 340, 1400));
    await fireEvent(list, 'layout', listLayout(340));
    await scroll.flush();
    expect(scroll.scroll).toHaveBeenLastCalledWith({ offset: 1060, animated: false });
    await fireEvent(list, 'layout', listLayout(600));
    await scroll.flush();
    expect(scroll.scroll).toHaveBeenLastCalledWith({ offset: 800, animated: false });
  } finally { scroll.restore(); }
});

test('older-history reading is not pulled to the bottom by a partner message or passive relayout', async () => {
  const scroll = observeDiscussionScroll();
  try {
    const list = await openOlderHistory(scroll);
    await act(async () => mockClient.setQueryData<MessagesData>(messagesKey(1, coupleId, discussionId), previous => ({
      ...previous!, lastSequence: '36', items: [...previous!.items, historyMessage(36)],
    })));
    await fireEvent(list, 'contentSizeChange', 360, 4380);
    await fireEvent(list, 'layout', listLayout(340));
    await scroll.flush();
    expect(scroll.scroll).not.toHaveBeenCalled();
  } finally { scroll.restore(); }
});

test('returning to the bottom by gesture resumes following newly measured messages', async () => {
  const scroll = observeDiscussionScroll();
  try {
    const list = await openOlderHistory(scroll);
    await fireEvent(list, 'scrollBeginDrag', scrollEvent(3600, 600, 4200));
    await fireEvent.scroll(list, scrollEvent(3600, 600, 4200));
    await fireEvent(list, 'scrollEndDrag', scrollEvent(3600, 600, 4200));
    await fireEvent(list, 'contentSizeChange', 360, 4380);
    await scroll.flush();
    expect(scroll.scroll).toHaveBeenLastCalledWith({ offset: 3780, animated: false });
  } finally { scroll.restore(); }
});

test('a committed own voice published before enqueue resolves is revealed after reading older history', async () => {
  const scroll = observeDiscussionScroll();
  try {
    const list = await openOlderHistory(scroll);
    await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
    await waitFor(() => expect(mockCaptureCallbacks).not.toBeNull());
    const commit = deferred<void>(); mockOutbox.enqueueVoice.mockReturnValueOnce(commit.promise);
    const voice = { accountId: fixture.self.id, coupleId, discussionId, operationId, token: 'a'.repeat(64),
      byteSize: 12000, durationMs: 4000, sha256: 'b'.repeat(64), mime: 'audio/ogg' as const, codec: 'opus' as const,
      channels: 1 as const, chunks: [{ index: 0, byteSize: 12000, sha256: 'b'.repeat(64) }] };
    let settled: Promise<unknown> | undefined;
    await act(async () => { settled = Promise.resolve(mockCaptureCallbacks!.onCommitted(voice)); });
    await act(async () => mockClient.setQueryData<MessagesData>(messagesKey(1, coupleId, discussionId), previous => ({
      ...previous!, lastSequence: '36', items: [...previous!.items, { ...historyMessage(36),
        authorUserId: fixture.self.id, ownership: 'AUTHOR', operationId, kind: 'VOICE',
        voice: { id: '22222222-2222-4222-8222-222222222222', byteSize: voice.byteSize, durationMs: voice.durationMs,
          sha256: voice.sha256, contentType: voice.mime, codec: voice.codec, channels: voice.channels } }],
    })));
    await fireEvent(list, 'contentSizeChange', 360, 4380);
    await scroll.flush();
    expect(scroll.scroll).not.toHaveBeenCalled();
    await act(async () => { commit.resolve(); await settled; });
    await scroll.flush();
    expect(scroll.scroll).toHaveBeenLastCalledWith({ offset: 3780, animated: false });
    expect(mockOutbox.enqueueVoice).toHaveBeenCalledTimes(1);
  } finally { scroll.restore(); }
});

function closureResponse(state: ClosureResponse['closure']): ClosureResponse {
  return { coupleId, discussionId, serverNow: now, closure: state };
}
const openClosure = () => closureResponse({ state: 'OPEN', consentVersion: 1 });
const pendingClosure = (ownConsent: boolean) => closureResponse({ state: 'PENDING', consentVersion: 1, requestedAt: now, ownConsent });
const closurePosts = () => mockClosureRequest.mock.calls.filter(([, options]) => options?.method === 'POST');

test('the proposal names the origin note and cancellation keeps the memory-only draft without any consent', async () => {
  mockRequest.mockResolvedValue(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.changeText(screen.getByTestId('chat-message-input'), 'Un brouillon à garder');
  await fireEvent.press(screen.getByRole('button', { name: 'Clore' }));
  expect(screen.getByRole('header', { name: 'Clore cette discussion ?' })).toBeVisible();
  expect(screen.getByText(/la note d’origine, la discussion, les messages et les vocaux seront définitivement supprimés/)).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Garder la discussion' }));
  expect(screen.getByTestId('chat-message-input')).toHaveProp('value', 'Un brouillon à garder');
  expect(closurePosts()).toHaveLength(0);
  expect(mockOutbox.enqueueText).not.toHaveBeenCalled();
});

test('the first explicit agreement keeps the chat open and disables only another agreement by that author', async () => {
  mockRequest.mockResolvedValue(response());
  mockClosureRequest.mockImplementation(async (_path, options) => options?.method === 'POST' ? pendingClosure(true) : openClosure());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.press(screen.getByRole('button', { name: 'Clore' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Proposer la clôture' }));
  await waitFor(() => expect(screen.getByText('Ta demande de clôture attend son accord.')).toBeVisible());
  expect(screen.queryByRole('header', { name: 'Clore cette discussion ?' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Clore' })).toBeDisabled();
  expect(screen.getByTestId('shared-note-content')).toBeVisible();
  await fireEvent.changeText(screen.getByTestId('chat-message-input'), 'La discussion continue');
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer le message' }));
  expect(mockOutbox.enqueueText).toHaveBeenCalledWith(discussionId, 'La discussion continue', expect.any(String));
  expect(closurePosts()).toEqual([[`/couples/${coupleId}/discussions/${discussionId}/closure`, expect.objectContaining({ key: expect.any(String), body: { consentVersion: 1, confirmDeletion: true } })]]);
});

test('reviewing and choosing Plus tard preserves the request; accepting later removes the thread silently', async () => {
  mockRequest.mockResolvedValue(response());
  mockClosureRequest.mockImplementation(async (_path, options) => options?.method === 'POST'
    ? closureResponse({ state: 'DELETED', consentVersion: 1 }) : pendingClosure(false));
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Examiner la demande' })).toBeVisible());
  await fireEvent.press(screen.getByRole('button', { name: 'Examiner la demande' }));
  expect(screen.getByRole('header', { name: 'Clore ensemble ?' })).toBeVisible();
  expect(screen.getByText(/suppression définitive de la note d’origine/)).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Plus tard' }));
  expect(closurePosts()).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Examiner la demande' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Examiner la demande' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Accepter et supprimer' }));
  await waitFor(() => expect(screen.getByText('Espace')).toBeVisible());
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  expect(closurePosts()).toHaveLength(1);
});

test('a lost consent ACK reconciles the authenticated first agreement without another automatic POST', async () => {
  let accepted = false;
  mockRequest.mockResolvedValue(response());
  mockClosureRequest.mockImplementation(async (_path, options) => {
    if (options?.method === 'POST') { accepted = true; throw new ApiFailure('NETWORK_UNAVAILABLE'); }
    return accepted ? pendingClosure(true) : openClosure();
  });
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.press(screen.getByRole('button', { name: 'Clore' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Proposer la clôture' }));
  await waitFor(() => expect(screen.getByText('Ta demande de clôture attend son accord.')).toBeVisible());
  expect(closurePosts()).toHaveLength(1);
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(mockOutbox.enqueueText).not.toHaveBeenCalled();
});

test('an explicit retry after an unresolved consent request keeps its original operation UUID', async () => {
  let posts = 0;
  mockRequest.mockResolvedValue(response());
  mockClosureRequest.mockImplementation(async (_path, options) => {
    if (options?.method === 'POST') {
      if (++posts === 1) throw new ApiFailure('NETWORK_UNAVAILABLE');
      return pendingClosure(true);
    }
    return openClosure();
  });
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.press(screen.getByRole('button', { name: 'Clore' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Proposer la clôture' }));
  await waitFor(() => expect(screen.getByRole('alert')).toBeVisible());
  expect(closurePosts()).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Proposer la clôture' }));
  await waitFor(() => expect(screen.getByText('Ta demande de clôture attend son accord.')).toBeVisible());
  expect(closurePosts()).toHaveLength(2);
  expect(closurePosts()[1][1].key).toBe(closurePosts()[0][1].key);
});

test('offline closure is disabled and does not queue any agreement', async () => {
  mockQueue.online = false;
  mockOutbox.loadKnownDiscussion.mockResolvedValue(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  expect(screen.getByRole('button', { name: 'Clore' })).toBeDisabled();
  expect(mockClosureRequest).not.toHaveBeenCalled();
  expect(mockOutbox.enqueueText).not.toHaveBeenCalled();
});

test('a remotely proven closure cancels capture and exits without a draft-abandonment prompt', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  try {
    mockRequest.mockResolvedValue(response());
    await renderRouter(routes, { initialUrl: route });
    await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeVisible());
    await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
    await waitFor(() => expect(mockCaptureCallbacks).not.toBeNull());
    await act(async () => mockCaptureCallbacks!.onState!({ phase: 'recording', durationMs: 2000, metering: 0 }));
    await act(async () => {
      const proof = closureResponse({ state: 'DELETED', consentVersion: 1 });
      await mockOutbox.acceptDiscussionClosure(proof);
      mockClient.setQueryData(closureKey(1, coupleId, discussionId), proof);
    });
    await waitFor(() => expect(screen.getByText('Espace')).toBeVisible());
    expect(mockCaptureCancel).toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(mockOutbox.enqueueVoice).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  } finally { alert.mockRestore(); }
});

test('a closed discussion retained under Profile stops its own capture without replacing Profile, then exits when refocused', async () => {
  let mountedDiscussions = 0;
  function RetainedDiscussion() {
    useEffect(() => {
      mountedDiscussions++;
      return () => { mountedDiscussions--; };
    }, []);
    return <DiscussionRoute />;
  }
  const alert = jest.spyOn(Alert, 'alert');
  try {
    mockRequest.mockResolvedValue(response());
    await renderRouter({ ...routes, discussion: RetainedDiscussion }, { initialUrl: route });
    await waitFor(() => expect(screen.getByTestId('chat-microphone')).toBeVisible());
    await fireEvent(screen.getByTestId('chat-microphone'), 'pressIn');
    await waitFor(() => expect(mockCaptureCallbacks).not.toBeNull());
    expect(mountedDiscussions).toBe(1);

    await act(async () => router.push('/profile'));
    await waitFor(() => expect(screen.getByText('Profil')).toBeVisible());
    // This route must actually remain mounted for the background closure case.
    expect(mountedDiscussions).toBe(1);
    expect(mockCaptureDispose).not.toHaveBeenCalled();

    await act(async () => {
      const proof = closureResponse({ state: 'DELETED', consentVersion: 1 });
      await mockOutbox.acceptDiscussionClosure(proof);
      mockClient.setQueryData(closureKey(1, coupleId, discussionId), proof);
    });
    await waitFor(() => expect(mockCaptureCancel).toHaveBeenCalled());
    expect(screen).toHavePathname('/profile');
    expect(screen.getByText('Profil')).toBeVisible();
    expect(mountedDiscussions).toBe(1);
    expect(mockCaptureDispose).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();

    await act(async () => router.back());
    await waitFor(() => expect(screen.getByText('Espace')).toBeVisible());
    expect(screen).toHavePathname('/space');
    expect(alert).not.toHaveBeenCalled();
    expect(mockOutbox.enqueueVoice).not.toHaveBeenCalled();
  } finally { alert.mockRestore(); }
});

test.each(['session', 'couple'] as const)('a closure response after a %s change cannot purge or navigate the current scope', async kind => {
  const consent = deferred<ClosureResponse>();
  mockRequest.mockResolvedValue(response());
  mockClosureRequest.mockImplementation(async (_path, options) => options?.method === 'POST' ? consent.promise : openClosure());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.press(screen.getByRole('button', { name: 'Clore' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Proposer la clôture' }));
  const changed = kind === 'couple' ? { ...fixture, couple: { ...fixture.couple!, id: otherCouple } } : fixture;
  await changeSession(kind === 'session' ? 'signedOut' : 'signedIn', 2, changed);
  await act(async () => consent.resolve(closureResponse({ state: 'DELETED', consentVersion: 1 })));
  expect(mockOutbox.acceptDiscussionClosure).not.toHaveBeenCalled();
  expect(screen).toHavePathname(kind === 'session' ? '/' : '/space');
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('changing thread while consent is pending gives the next thread its own operation and busy state', async () => {
  const nextId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a630';
  jest.mocked(randomUUID).mockReturnValueOnce(operationId).mockReturnValueOnce('7c6373b3-4aa4-4d4c-91a3-b97aff41a631');
  const first = deferred<ClosureResponse>(), second = deferred<ClosureResponse>();
  mockRequest.mockImplementation(async path => path.includes(nextId) ? { ...response(), discussion: { ...response().discussion, id: nextId, note: { ...response().discussion.note, discussionId: nextId } } } : response());
  mockClosureRequest.mockImplementation(async (path, options) => {
    const id = path.includes(nextId) ? nextId : discussionId;
    if (options?.method === 'POST') return id === nextId ? second.promise : first.promise;
    return { ...openClosure(), discussionId: id };
  });
  mockMessagesRequest.mockImplementation(async path => ({ coupleId, discussionId: path.includes(nextId) ? nextId : discussionId, items: [], serverNow: now, lastSequence: '0', nextBefore: null, nextAfter: null, hasMore: false }));
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('chat-message-input')).toBeVisible());
  await fireEvent.press(screen.getByRole('button', { name: 'Clore' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Proposer la clôture' }));
  await act(async () => router.setParams({ discussionId: nextId }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Clore' })).toBeEnabled());
  await fireEvent.press(screen.getByRole('button', { name: 'Clore' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Proposer la clôture' }));
  expect(screen.getByRole('button', { name: 'Proposer la clôture' })).toBeDisabled();
  await act(async () => first.resolve(closureResponse({ state: 'DELETED', consentVersion: 1 })));
  expect(mockOutbox.acceptDiscussionClosure).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Proposer la clôture' })).toBeDisabled();
  expect(closurePosts()).toHaveLength(2);
  expect(closurePosts()[1][1].key).not.toBe(closurePosts()[0][1].key);
  await act(async () => second.resolve({ ...pendingClosure(true), discussionId: nextId }));
  await waitFor(() => expect(screen.getByText('Ta demande de clôture attend son accord.')).toBeVisible());
  expect(screen).toHavePathname('/discussion');
});
