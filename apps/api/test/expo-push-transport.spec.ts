import { ExpoPushTransport, type PushTransport } from '../src/notifications/expo-push-transport.js';

const testClock = (import.meta as ImportMeta & { jest: typeof jest }).jest;
const token = 'ExpoPushToken[synthetic_registration_01]';
const activityId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ticketId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const json = (value: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });

function fixture(response: () => Response | Promise<Response>, accessToken?: string) {
  const calls: { url: string; options?: RequestInit }[] = [];
  const fetcher: typeof globalThis.fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    return response();
  };
  const transport: PushTransport = new ExpoPushTransport({ fetch: fetcher, accessToken });
  return { calls, transport };
}

describe('Expo push transport', () => {
  it('sends one generic activity hint to the fixed HTTPS endpoint and retains only its queue ticket', async () => {
    const f = fixture(() => json({ data: { status: 'ok', id: ticketId } }), 'synthetic_access_token');
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'ACCEPTED', ticketId });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toMatchObject({ url: 'https://exp.host/--/api/v2/push/send',
      options: { method: 'POST', redirect: 'error', headers: { accept: 'application/json',
        'content-type': 'application/json', authorization: 'Bearer synthetic_access_token' } } });
    expect(f.calls[0]!.options!.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(f.calls[0]!.options!.body as string)).toEqual({ to: token, title: 'Unsaid',
      body: 'Une nouvelle activité est disponible.', data: { schemaVersion: 1, activityId } });
  });

  it('accepts a one-ticket array, the older token prefix and an omitted access token', async () => {
    const f = fixture(() => json({ data: [{ status: 'ok', id: ticketId }], errors: [] }));
    expect(await f.transport.send('ExponentPushToken[synthetic_registration_01]', activityId))
      .toEqual({ status: 'ACCEPTED', ticketId });
    expect(f.calls[0]!.options!.headers).not.toHaveProperty('authorization');
  });

  it.each([
    ['plain token', activityId], ['ExpoPushToken[x]', activityId],
    [`ExpoPushToken[${'a'.repeat(256)}]`, activityId], ['ExpoPushToken[invalid value]', activityId],
    [token, 'untrusted_activity'], [token, `${activityId}\nprivate`],
  ])('rejects malformed or unbounded input locally without fetching', async (candidate, activity) => {
    const f = fixture(() => { throw Error('must not send'); });
    expect(await f.transport.send(candidate, activity)).toEqual({ status: 'REJECTED', code: 'INVALID_REQUEST', retryable: false });
    expect(f.calls).toHaveLength(0);
  });

  it.each(['', 'synthetic\nprivate', 'private token', 'x'.repeat(4097)])('rejects unsafe access-token configuration with a generic error', (accessToken) => {
    expect(() => new ExpoPushTransport({ accessToken })).toThrow('Invalid Expo push configuration');
  });

  it('keeps the configured access token out of serialization and own properties', () => {
    const transport = new ExpoPushTransport({ accessToken: 'synthetic_private_access_token' });
    expect(JSON.stringify(transport)).toBe('{}');
    expect(Object.getOwnPropertyNames(transport)).toEqual([]);
  });

  it.each(['DeviceNotRegistered', 'MessageTooBig', 'MessageRateExceeded', 'MismatchSenderId', 'InvalidCredentials'])(
    'keeps the allowlisted explicit rejection %s without provider text', async code => {
      const f = fixture(() => json({ data: { status: 'error', message: `private ${token}`,
        details: { error: code, private: 'provider-private-value' } } }));
      expect(await f.transport.send(token, activityId)).toEqual({ status: 'REJECTED', code,
        retryable: code === 'MessageRateExceeded' });
      expect(f.calls).toHaveLength(1);
    });

  it('sanitizes an unknown explicit provider error instead of returning token-bearing diagnostics', async () => {
    const f = fixture(() => json({ data: { status: 'error', message: token, details: { error: token } } }));
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'REJECTED', code: 'UNKNOWN', retryable: false });
  });

  it('allows the caller to retry only a validated whole-request 429 rejection, without retrying internally', async () => {
    const f = fixture(() => json({ errors: [{ code: 'TOO_MANY_REQUESTS', message: 'private diagnostic' }] }, 429));
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'REJECTED', code: 'RATE_LIMITED', retryable: true });
    expect(f.calls).toHaveLength(1);
  });

  it.each([
    [401, 'UNAUTHORIZED', 'UNAUTHORIZED'], [400, 'PUSH_TOO_MANY_EXPERIENCE_IDS', 'INVALID_REQUEST'],
    [400, 'PUSH_TOO_MANY_NOTIFICATIONS', 'INVALID_REQUEST'], [400, 'VALIDATION_ERROR', 'INVALID_REQUEST'],
    [400, 'private_unknown_error', 'UNKNOWN'],
  ])('returns a sanitized certain request rejection for HTTP %s/%s', async (status, code, safeCode) => {
    const f = fixture(() => json({ errors: [{ code, message: token }] }, status as number));
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'REJECTED', code: safeCode, retryable: false });
  });

  it.each([
    [500, { errors: [{ code: 'UNAUTHORIZED' }] }], [503, { data: { status: 'ok', id: ticketId } }],
    [408, { errors: [{ code: 'UNAUTHORIZED' }] }], [429, { errors: [{ code: 'UNAUTHORIZED' }] }],
    [429, { errors: [{ code: 'TOO_MANY_REQUESTS' }], data: { status: 'ok', id: ticketId } }],
    [429, { errors: [] }], [302, { data: { status: 'ok', id: ticketId } }],
    [200, { data: [] }], [200, { data: [{ status: 'ok', id: ticketId }, { status: 'ok', id: otherId }] }],
    [200, { data: { status: 'ok', id: 'not-a-ticket' } }],
    [200, { data: { status: 'ok', id: ticketId, details: { error: 'DeviceNotRegistered' } } }],
    [200, { data: { status: 'ok', id: ticketId }, errors: [{ code: 'UNAUTHORIZED' }] }],
    [200, { data: { status: 'error', details: { error: 'x'.repeat(129) } } }],
    [200, { data: { status: 'error', id: ticketId, details: { error: 'MessageRateExceeded' } } }],
    [200, { data: { status: 'error', details: 'private' } }],
    [400, { errors: [{ code: 'UNAUTHORIZED', message: { token } }] }],
  ])('keeps an ambiguous HTTP %s submission unknown without resubmitting', async (status, value) => {
    const f = fixture(() => json(value, status as number));
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'UNKNOWN' });
    expect(f.calls).toHaveLength(1);
  });

  it.each([
    () => { throw new Error(`network lost after acceptance ${token}`); },
    () => new Response('not JSON', { headers: { 'content-type': 'application/json' } }),
    () => new Response(JSON.stringify({ data: { status: 'ok', id: ticketId } }), { headers: { 'content-type': 'text/html' } }),
    () => new Response(new Uint8Array([0xc3, 0x28]), { headers: { 'content-type': 'application/json' } }),
  ])('does not expose network/body errors or retry a possibly accepted send', async response => {
    const f = fixture(response);
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'UNKNOWN' });
    expect(f.calls).toHaveLength(1);
  });

  it('aborts a stalled request after ten seconds and does not issue a second send', async () => {
    testClock.useFakeTimers();
    let calls = 0; let aborted = false;
    try {
      const transport = new ExpoPushTransport({ fetch: async (_input, options) => {
        calls++;
        return new Promise<Response>((_resolve, reject) => options!.signal!.addEventListener('abort', () => {
          aborted = true; reject(new Error('private abort diagnostic'));
        }, { once: true }));
      } });
      const result = transport.send(token, activityId);
      await testClock.advanceTimersByTimeAsync(10_000);
      expect(await result).toEqual({ status: 'UNKNOWN' });
      expect(aborted).toBe(true); expect(calls).toBe(1); expect(testClock.getTimerCount()).toBe(0);
    } finally { testClock.useRealTimers(); }
  });

  it('keeps the same timeout active while a response body stalls after HTTP headers', async () => {
    testClock.useFakeTimers();
    let calls = 0; let aborted = false;
    try {
      const transport = new ExpoPushTransport({ fetch: async (_input, options) => {
        calls++;
        const body = new ReadableStream<Uint8Array>({ start(controller) {
          options!.signal!.addEventListener('abort', () => {
            aborted = true; controller.error(new Error('private body timeout'));
          }, { once: true });
        } });
        return new Response(body, { headers: { 'content-type': 'application/json' } });
      } });
      const result = transport.send(token, activityId);
      await testClock.advanceTimersByTimeAsync(10_000);
      expect(await result).toEqual({ status: 'UNKNOWN' });
      expect(aborted).toBe(true); expect(calls).toBe(1); expect(testClock.getTimerCount()).toBe(0);
    } finally { testClock.useRealTimers(); }
  });

  it('bounds streamed response bytes even without a Content-Length, cancelling before the next chunk', async () => {
    let cancelled = false; let pulls = 0;
    const body = new ReadableStream<Uint8Array>({ pull(controller) {
      pulls++; controller.enqueue(new Uint8Array(16 * 1024 + 1));
    }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
    const f = fixture(() => new Response(body, { headers: { 'content-type': 'application/json' } }));
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'UNKNOWN' });
    expect(cancelled).toBe(true); expect(pulls).toBe(1); expect(f.calls).toHaveLength(1);
  });

  it('rejects a declared oversized response without consuming its body', async () => {
    let pulls = 0; let cancelled = false;
    const body = new ReadableStream<Uint8Array>({ pull() { pulls++; }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
    const f = fixture(() => new Response(body, { headers: { 'content-type': 'application/json', 'content-length': '16385' } }));
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'UNKNOWN' });
    expect(cancelled).toBe(true); expect(pulls).toBe(0);
  });

  it('treats a partial response-body failure as unknown instead of leaking the error or retrying', async () => {
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error(token)); } });
    const f = fixture(() => new Response(body, { headers: { 'content-type': 'application/json' } }));
    expect(await f.transport.send(token, activityId)).toEqual({ status: 'UNKNOWN' });
    expect(f.calls).toHaveLength(1);
  });

  it('looks up the exact receipt on its fixed endpoint; accepted means provider handoff only', async () => {
    const f = fixture(() => json({ data: { [ticketId]: { status: 'ok', details: { provider: 'opaque' } } } }));
    expect(await f.transport.receipt(ticketId)).toEqual({ status: 'ACCEPTED' });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe('https://exp.host/--/api/v2/push/getReceipts');
    expect(JSON.parse(f.calls[0]!.options!.body as string)).toEqual({ ids: [ticketId] });
  });

  it.each(['DeviceNotRegistered', 'MessageTooBig', 'MessageRateExceeded', 'MismatchSenderId', 'InvalidCredentials', 'private_provider_error'])(
    'returns only the allowlisted receipt failure %s', async code => {
      const f = fixture(() => json({ data: { [ticketId]: { status: 'error', message: token, details: { error: code } } } }));
      expect(await f.transport.receipt(ticketId)).toEqual({ status: 'REJECTED',
        code: code === 'private_provider_error' ? 'UNKNOWN' : code });
      expect(f.calls).toHaveLength(1);
    });

  it.each([
    [200, { data: {} }], [200, { data: { [otherId]: { status: 'ok' } } }],
    [200, { data: { [ticketId]: { status: 'ok' }, [otherId]: { status: 'ok' } } }],
    [200, { data: { [ticketId]: { status: 'ok', details: { error: 'DeviceNotRegistered' } } } }],
    [200, { data: [] }], [200, { data: { [ticketId]: { status: 'unknown' } } }],
    [200, { data: { [ticketId]: { status: 'error', details: 'private' } } }],
    [200, { data: { [ticketId]: { status: 'error', id: ticketId, details: { error: 'DeviceNotRegistered' } } } }],
    [200, { data: { [ticketId]: { status: 'ok' } }, errors: [{ code: 'UNAUTHORIZED' }] }],
    [429, { errors: [{ code: 'TOO_MANY_REQUESTS' }] }], [503, { errors: [{ code: 'UNAUTHORIZED' }] }],
  ])('keeps absent or uncertain HTTP %s receipts pending without submitting a notification', async (status, value) => {
    const f = fixture(() => json(value, status as number));
    expect(await f.transport.receipt(ticketId)).toEqual({ status: 'PENDING' });
    expect(f.calls).toHaveLength(1); expect(f.calls[0]!.url).toContain('/getReceipts');
  });

  it('keeps receipt network/JSON errors pending and rejects malformed ticket IDs before fetching', async () => {
    const failing = fixture(() => { throw new Error(token); });
    expect(await failing.transport.receipt(ticketId)).toEqual({ status: 'PENDING' });
    expect(failing.calls).toHaveLength(1);
    const malformed = fixture(() => new Response('private invalid JSON', { headers: { 'content-type': 'application/json' } }));
    expect(await malformed.transport.receipt(ticketId)).toEqual({ status: 'PENDING' });
    expect(await malformed.transport.receipt('private malformed ticket')).toEqual({ status: 'REJECTED', code: 'INVALID_REQUEST' });
    expect(malformed.calls).toHaveLength(1);
  });
});
