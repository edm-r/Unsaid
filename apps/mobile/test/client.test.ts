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
