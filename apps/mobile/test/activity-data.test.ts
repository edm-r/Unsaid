import type { ActivityPage, Bootstrap } from '@unsaid/contracts';
import { activityIdFromPayload, activityCopy, destinationMatchesBootstrap, mergeActivityPage } from '../src/features/activity/data';

const id = 'ca094efa-c91d-4c26-9769-644fb898ac28';
const coupleId = 'b90f2447-bb6c-4272-b79b-b449bb253412';
const page = (revision: number, readAt: string | null = null): ActivityPage => ({ revision, items: [{ id, kind: 'MESSAGE_RECEIVED', createdAt: '2026-11-26T21:00:00Z', readAt }], nextCursor: null, unreadCount: readAt ? 0 : 1, serverNow: '2026-11-26T21:00:00Z' });

test('only a versioned activity UUID can become an intent; URLs and resource IDs confer no access', () => {
  expect(activityIdFromPayload({ schemaVersion: 1, activityId: id })).toBe(id);
  for (const invalid of [null, { activityId: id }, { schemaVersion: 2, activityId: id }, { schemaVersion: 1, activityId: 'unsaid://discussion/private' }, { schemaVersion: 1, activityId: id, url: 'https://evil.test' }]) expect(activityIdFromPayload(invalid)).toBeNull();
});
test('all seven activity types use fixed copy without interpolating note, message, audio or partner data', () => {
  expect(Object.keys(activityCopy)).toHaveLength(7);
  expect(new Set(Object.values(activityCopy)).size).toBe(7);
});
test('an older first page and older cursor cannot resurrect a removed activity', () => {
  const newer = { ...page(3), items: [], unreadCount: 0 };
  expect(mergeActivityPage(newer, page(2), false)).toBe(newer);
  expect(mergeActivityPage(newer, page(2), true)).toBe(newer);
});
test('read state stays monotone while overlapping equal-revision cursor pages deduplicate', () => {
  const read = page(2, '2026-11-26T21:01:00Z');
  const merged = mergeActivityPage(read, page(2), true);
  expect(merged.items).toHaveLength(1); expect(merged.items[0].readAt).toBe(read.items[0].readAt);
});
test('a server destination still needs current bootstrap and current couple', () => {
  const ready = { gate: 'READY', couple: { id: coupleId } } as Bootstrap;
  expect(destinationMatchesBootstrap({ screen: 'DISCUSSION', discussionId: id, coupleId }, ready)).toBe(true);
  expect(destinationMatchesBootstrap({ screen: 'DISCUSSION', discussionId: id, coupleId: id }, ready)).toBe(false);
  expect(destinationMatchesBootstrap({ screen: 'CONNECTION' }, ready)).toBe(false);
  expect(destinationMatchesBootstrap({ screen: 'SPACE', coupleId }, { ...ready, gate: 'INVITATION', couple: null })).toBe(false);
  expect(destinationMatchesBootstrap({ screen: 'CONNECTION' }, { ...ready, gate: 'INVITATION', couple: null })).toBe(true);
});
