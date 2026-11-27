const SEND_URL = 'https://exp.host/--/api/v2/push/send';
const RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const RESPONSE_MAX_BYTES = 16 * 1024;
const REQUEST_TIMEOUT_MS = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXPO_TOKEN = /^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/;
const PROVIDER_CODES = ['DeviceNotRegistered', 'MessageTooBig', 'MessageRateExceeded',
  'MismatchSenderId', 'InvalidCredentials'] as const;

export type PushErrorCode = typeof PROVIDER_CODES[number] | 'UNAUTHORIZED' | 'RATE_LIMITED'
  | 'INVALID_RESPONSE' | 'INVALID_REQUEST' | 'UNKNOWN';
export type PushSendResult = { status: 'ACCEPTED'; ticketId: string }
  | { status: 'REJECTED'; code: PushErrorCode; retryable: boolean } | { status: 'UNKNOWN' };
export type PushReceiptResult = { status: 'PENDING' } | { status: 'ACCEPTED' }
  | { status: 'REJECTED'; code: PushErrorCode };

export interface PushTransport {
  send(token: string, activityId: string): Promise<PushSendResult>;
  receipt(ticketId: string): Promise<PushReceiptResult>;
}

export type ExpoPushTransportOptions = { accessToken?: string; fetch?: typeof globalThis.fetch };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum;
}

function providerError(value: unknown): PushErrorCode | undefined {
  if (!record(value) || value.status !== 'error' || value.id !== undefined
    || value.message !== undefined && (typeof value.message !== 'string' || value.message.length > 4096)) return;
  if (value.details === undefined) return 'UNKNOWN';
  if (!record(value.details)) return;
  const code = value.details.error;
  if (code === undefined) return 'UNKNOWN';
  if (!boundedString(code, 128)) return;
  return PROVIDER_CODES.find(known => known === code) ?? 'UNKNOWN';
}

function requestError(value: unknown, status: number): PushSendResult | undefined {
  if (!record(value) || 'data' in value || !Array.isArray(value.errors)
    || value.errors.length < 1 || value.errors.length > 8) return;
  const codes: string[] = [];
  for (const error of value.errors) {
    if (!record(error) || !boundedString(error.code, 128)
      || error.message !== undefined && (typeof error.message !== 'string' || error.message.length > 4096)
      || error.details !== undefined && !record(error.details)) return;
    codes.push(error.code);
  }
  if (status === 429) {
    if (codes.every(code => code === 'TOO_MANY_REQUESTS')) {
      return { status: 'REJECTED', code: 'RATE_LIMITED', retryable: true };
    }
    return;
  }
  if (codes.includes('TOO_MANY_REQUESTS')) return;
  const code = codes[0] === 'UNAUTHORIZED' ? 'UNAUTHORIZED'
    : codes.every(code => ['PUSH_TOO_MANY_EXPERIENCE_IDS', 'PUSH_TOO_MANY_NOTIFICATIONS',
      'PUSH_TOO_MANY_RECEIPTS', 'VALIDATION_ERROR'].includes(code)) ? 'INVALID_REQUEST' : 'UNKNOWN';
  return { status: 'REJECTED', code, retryable: false };
}

function cancelBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

async function boundedJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  const declaredLength = response.headers.get('content-length');
  if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)
    || declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > RESPONSE_MAX_BYTES)
    || !response.body) {
    cancelBody(response);
    return;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > RESPONSE_MAX_BYTES) {
        void reader.cancel().catch(() => undefined);
        return;
      }
      chunks.push(next.value);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    return JSON.parse(text) as unknown;
  } finally {
    reader.releaseLock();
  }
}

/** Tickets acknowledge Expo's queue; receipts acknowledge FCM/APNs, never device reception. */
export class ExpoPushTransport implements PushTransport {
  readonly #fetcher: typeof globalThis.fetch;
  readonly #authorization?: string;

  constructor(options: ExpoPushTransportOptions = {}) {
    if (options.accessToken !== undefined && (!boundedString(options.accessToken, 4096)
      || !/^[\x21-\x7e]+$/.test(options.accessToken))) throw new Error('Invalid Expo push configuration');
    this.#authorization = options.accessToken === undefined ? undefined : `Bearer ${options.accessToken}`;
    this.#fetcher = options.fetch ?? globalThis.fetch;
  }

  async send(token: string, activityId: string): Promise<PushSendResult> {
    if (!boundedString(token, 256) || token.length < 20 || !EXPO_TOKEN.test(token)
      || !UUID.test(activityId)) return { status: 'REJECTED', code: 'INVALID_REQUEST', retryable: false };
    const result = await this.request(SEND_URL, { to: token, title: 'Unsaid',
      body: 'Une nouvelle activité est disponible.', data: { schemaVersion: 1, activityId } });
    // A lost/malformed acknowledgment may follow acceptance. Never retry it here.
    if (!result || result.status >= 500 || result.status === 408) return { status: 'UNKNOWN' };
    if (result.status === 429 || result.status >= 400 && result.status < 500) {
      return requestError(result.body, result.status) ?? { status: 'UNKNOWN' };
    }
    if (result.status !== 200 || !record(result.body)) return { status: 'UNKNOWN' };
    if (result.body.errors !== undefined && (!Array.isArray(result.body.errors) || result.body.errors.length > 0)) {
      return requestError(result.body, result.status) ?? { status: 'UNKNOWN' };
    }
    const data: unknown = Array.isArray(result.body.data)
      ? result.body.data.length === 1 ? result.body.data[0] : undefined : result.body.data;
    if (!record(data)) return { status: 'UNKNOWN' };
    if (data.status === 'ok' && typeof data.id === 'string' && UUID.test(data.id)
      && data.details === undefined && data.message === undefined) return { status: 'ACCEPTED', ticketId: data.id };
    const code = providerError(data);
    return code === undefined ? { status: 'UNKNOWN' }
      : { status: 'REJECTED', code, retryable: code === 'MessageRateExceeded' };
  }

  async receipt(ticketId: string): Promise<PushReceiptResult> {
    if (!UUID.test(ticketId)) return { status: 'REJECTED', code: 'INVALID_REQUEST' };
    const result = await this.request(RECEIPTS_URL, { ids: [ticketId] });
    // Receipt lookups are read-only: uncertain reads stay pending, without resubmission.
    if (!result || result.status !== 200 || !record(result.body) || !record(result.body.data)
      || result.body.errors !== undefined && (!Array.isArray(result.body.errors) || result.body.errors.length > 0)) {
      return { status: 'PENDING' };
    }
    const ids = Object.keys(result.body.data);
    if (ids.some(id => id !== ticketId) || !Object.hasOwn(result.body.data, ticketId)) return { status: 'PENDING' };
    const data = result.body.data[ticketId];
    if (!record(data)) return { status: 'PENDING' };
    if (data.status === 'ok' && data.message === undefined
      && (data.details === undefined || record(data.details) && data.details.error === undefined)) return { status: 'ACCEPTED' };
    const code = providerError(data);
    return code === undefined ? { status: 'PENDING' } : { status: 'REJECTED', code };
  }

  private async request(url: string, payload: object): Promise<{ status: number; body: unknown } | undefined> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    timeout.unref();
    try {
      const response = await this.#fetcher(url, { method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { accept: 'application/json', 'content-type': 'application/json',
          ...(this.#authorization ? { authorization: this.#authorization } : {}) }, body: JSON.stringify(payload) });
      if (response.status >= 500 || response.status === 408) {
        cancelBody(response);
        return { status: response.status, body: undefined };
      }
      return { status: response.status, body: await boundedJson(response) };
    } catch {
      return;
    } finally {
      clearTimeout(timeout);
    }
  }
}
