import { captureNextCode, captureRequest, type CapturableChallenge } from '../src/operations/test-otp-capture.js';

const queued = (id: string, extra: Partial<CapturableChallenge> = {}): CapturableChallenge => ({
  id, deliveryEnvelope: 'synthetic-encrypted-envelope', delivery: 'QUEUED', mailAcceptedAt: null,
  invalidatedAt: null, consumedAt: null, expiresAt: new Date(300_000), ...extra,
});
function runner(sequence: (CapturableChallenge | null)[]) {
  let currentTime = 0;
  let index = 0;
  return captureNextCode({
    findCurrent: async () => sequence[Math.min(index++, sequence.length - 1)] ?? null,
    decrypt: () => ({ code: '123456' }), // Synthetic unit data only.
    now: () => currentTime,
    pause: async () => { currentTime += 1000; },
  });
}

describe('operator-only test capture', () => {
  it('rejects other recipients, revision mismatches and arbitrary selectors', () => {
    for (const input of [null, {}, { email: 'other@example.test', revision: 'a'.repeat(40) },
      { email: 'other@example.test', revision: 'a'.repeat(40), query: {} }]) {
      expect(() => captureRequest(input, 'a'.repeat(40))).toThrow();
    }
  });
  it('waits for SMTP acceptance even after the delivery envelope has been purged', async () => {
    await expect(runner([queued('a'), queued('a', { delivery: 'ACCEPTED', deliveryEnvelope: null, mailAcceptedAt: new Date(1000) })]))
      .resolves.toEqual({ challengeId: 'a', code: '123456' });
  });
  it('never releases a captured code after invalidation or consumption', async () => {
    for (const extra of [{ invalidatedAt: new Date(1000) }, { consumedAt: new Date(1000) }]) {
      await expect(runner([queued('a'), queued('a', { ...extra, delivery: 'ACCEPTED', mailAcceptedAt: new Date(1000) })]))
        .rejects.toThrow('timed out');
    }
  });
  it('does not associate an old captured code with a replacement challenge', async () => {
    await expect(runner([queued('a'), queued('b', { deliveryEnvelope: null, delivery: 'ACCEPTED', mailAcceptedAt: new Date(1000) })]))
      .rejects.toThrow('timed out');
  });
  it('stops within the bounded run when SMTP fails or the envelope was missed', async () => {
    await expect(runner([queued('a', { delivery: 'FAILED' })])).rejects.toThrow('timed out');
    await expect(runner([queued('a', { deliveryEnvelope: null, delivery: 'ACCEPTED', mailAcceptedAt: new Date(1) })])).rejects.toThrow('timed out');
  });
});
