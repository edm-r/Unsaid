import { ApiFailure, createTransport, errorMessage } from '../src/api/client';

test('rejects cleartext, embedded credentials and query-bearing API roots', () => {
  for (const root of ['http://13.62.247.76', 'https://user:secret@example.test', 'https://example.test?token=secret']) expect(() => createTransport(root)).toThrow('HTTPS_API_URL_REQUIRED');
});
test('maps only allowlisted safe errors and never echoes server details', async () => {
  const fetcher = jest.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: { code: 'SECRET_SMTP_PASSWORD' }, message: 'private-data' }) });
  const send = createTransport('https://example.test', fetcher);
  await expect(send('/example')).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
  expect(errorMessage(new ApiFailure('REQUEST_FAILED'))).not.toContain('private-data');
});
test('sends bearer and idempotence only as headers, preserving rate-limit dates', async () => {
  const fetcher = jest.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({ error: { code: 'RATE_LIMITED', retryAt: '2026-11-01T12:01:00Z' }, serverNow: '2026-11-01T12:00:00Z' }) });
  const send = createTransport('https://example.test', fetcher);
  await expect(send('/example', { method: 'POST', body: {}, token: 'private-token', key: 'operation' })).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAt: '2026-11-01T12:01:00Z' });
  expect(fetcher).toHaveBeenCalledWith('https://example.test/v1/example', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer private-token', 'Idempotency-Key': 'operation' }) }));
});
test('turns low-level network exceptions into a safe recoverable error', async () => {
  const send = createTransport('https://example.test', jest.fn().mockRejectedValue(new Error('private network details')));
  await expect(send('/example')).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE', message: 'NETWORK_UNAVAILABLE' });
});

test('uploads only a bounded binary range with bearer/header scope and cancels in-flight fetch on purge', async () => {
  const aborted=new AbortController();let observed:RequestInit|undefined;
  const fetcher=jest.fn(async (_url:string,options:RequestInit) => {
    observed=options;
    return await new Promise<never>((_resolve,reject)=>options.signal!.addEventListener('abort',()=>reject(new Error('private native transfer detail'))));
  });
  const send=createTransport('https://example.test',fetcher as unknown as typeof fetch);
  const request=send('/couples/scoped/discussions/scoped/voice-uploads/upload/chunks/0',{method:'PUT',binary:new Uint8Array([79,103,103,83]),token:'private-token',signal:aborted.signal});
  aborted.abort();
  await expect(request).rejects.toMatchObject({code:'NETWORK_UNAVAILABLE'});
  expect(observed?.headers).toMatchObject({'Content-Type':'application/octet-stream',Authorization:'Bearer private-token'});
  expect(observed?.body).toBeInstanceOf(ArrayBuffer);
  expect(observed?.signal?.aborted).toBe(true);
});

test('refuses oversized, empty or mixed JSON/binary transfers before sending any network request',async()=>{
 const fetcher=jest.fn();const send=createTransport('https://example.test',fetcher);
 for(const binary of [new Uint8Array(),new Uint8Array(262145)]) await expect(send('/upload',{method:'PUT',binary})).rejects.toMatchObject({code:'INVALID_RESPONSE'});
 await expect(send('/upload',{method:'PUT',binary:new Uint8Array([1]),body:{}})).rejects.toMatchObject({code:'INVALID_RESPONSE'});
 expect(fetcher).not.toHaveBeenCalled();
});
