import type { ClosureResponse } from '@unsaid/contracts';
import { reconcileClosure } from '../src/features/discussions/closure';

const scope = { coupleId: '11111111-1111-4111-8111-111111111111', discussionId: '22222222-2222-4222-8222-222222222222' };
function response(closure: ClosureResponse['closure'], second = 0): ClosureResponse {
  return { ...scope, serverNow: `2026-11-10T12:00:${String(second).padStart(2, '0')}.000Z`, closure };
}
const open = response({ state: 'OPEN', consentVersion: 1 });
const peer = response({ state: 'PENDING', consentVersion: 1, requestedAt: open.serverNow, ownConsent: false }, 1);
const own = response({ ...peer.closure as Extract<ClosureResponse['closure'], { state: 'PENDING' }>, ownConsent: true }, 2);
const deleted = response({ state: 'DELETED', consentVersion: 1 }, 3);

test('late OPEN and pre-consent responses cannot undo an observed agreement', () => {
  expect(reconcileClosure(peer, open)).toBe(peer);
  expect(reconcileClosure(own, { ...peer, serverNow: response(peer.closure, 4).serverNow })).toBe(own);
  expect(reconcileClosure(peer, own)).toBe(own);
});
test('deletion is terminal even if an older history request finishes later with a newer timestamp', () => {
  expect(reconcileClosure(own, deleted)).toBe(deleted);
  expect(reconcileClosure(deleted, response({ state: 'OPEN', consentVersion: 1 }, 5))).toBe(deleted);
});
test('a result from another relationship or discussion cannot replace a closure state', () => {
  expect(() => reconcileClosure(peer, { ...own, coupleId: scope.discussionId })).toThrow('INVALID_RESPONSE');
  expect(() => reconcileClosure(peer, { ...own, discussionId: scope.coupleId })).toThrow('INVALID_RESPONSE');
});
