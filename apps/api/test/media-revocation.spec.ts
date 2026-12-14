import { RevocationService } from '../src/auth/revocation.service.js';
const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;

describe('active media authorizers', () => {
  afterEach(() => jest.useRealTimers());
  it('aborts only the revoked session immediately and releases capacity', () => {
    const registry = new RevocationService(); let a = 0; let b = 0;
    const closeA = registry.watch('a', async () => undefined, () => { a++; });
    const closeB = registry.watch('b', async () => undefined, () => { b++; });
    registry.revokeSession('a'); expect(a).toBe(1); expect(b).toBe(0);
    closeA!(); closeB!(); registry.revokeSession('a'); expect(a).toBe(1);
  });
  it('fails closed on a changed scope and on an authorizer that never responds', async () => {
    jest.useFakeTimers(); const registry = new RevocationService(); let revoked = 0; let stalled = 0;
    const closeA = registry.watch('a', async () => { throw Error('gone'); }, () => { revoked++; });
    const closeB = registry.watch('b', () => new Promise<void>(() => undefined), () => { stalled++; });
    await jest.advanceTimersByTimeAsync(501); expect(revoked).toBe(1);
    await jest.advanceTimersByTimeAsync(2000); expect(stalled).toBe(1);
    closeA!(); closeB!();
  });
  it('aborts both participants of only the deleted discussion immediately', () => {
    const registry = new RevocationService(); let a = 0; let b = 0; let other = 0;
    const closeA = registry.watch('a', async () => undefined, () => { a++; }, 'closed');
    const closeB = registry.watch('b', async () => undefined, () => { b++; }, 'closed');
    const closeOther = registry.watch('a', async () => undefined, () => { other++; }, 'still-open');
    registry.revokeDiscussion('closed'); expect([a, b, other]).toEqual([1, 1, 0]);
    closeA!(); closeB!(); closeOther!(); registry.revokeDiscussion('closed'); expect([a, b, other]).toEqual([1, 1, 0]);
  });
  it('ends streams for both former members without revoking their other couple or account sessions', () => {
    const registry = new RevocationService(); let a = 0; let b = 0; let later = 0;
    const closeA = registry.watch('a', async () => undefined, () => { a++; }, 'd1', 'old');
    const closeB = registry.watch('b', async () => undefined, () => { b++; }, 'd2', 'old');
    const closeLater = registry.watch('a', async () => undefined, () => { later++; }, 'd3', 'new');
    registry.revokeCouple('old'); expect([a, b, later]).toEqual([1, 1, 0]);
    closeA!(); closeB!(); registry.revokeCouple('old'); expect([a, b, later]).toEqual([1, 1, 0]); closeLater!();
  });
});
