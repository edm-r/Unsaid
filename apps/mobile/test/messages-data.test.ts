import type { ChatMessage, MessageResponse, MessagesPage } from '@unsaid/contracts';
import { applyMessage, compareSequence, mergeMessagesPage, messageKey, pendingWithoutAcknowledged, reconcileMessagesData, withKnownDiscussions } from '../src/features/discussions/data';
import { author, coupleId, now, operationId, otherCouple, partner } from './notes-fixtures';

const discussionId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a629';
const id = (n: number) => `7c6373b3-4aa4-4d4c-91a3-${String(n).padStart(12, '0')}`;
const message = (n: number, sequence = String(n), own = true): ChatMessage => ({ id: id(n), discussionId, authorUserId: id(own ? 700 : 701), kind: 'TEXT', content: `Message ${n}`, sequence, createdAt: now,
  ...(own ? { ownership: 'AUTHOR' as const, operationId: n === 1 ? operationId : id(n + 100) } : { ownership: 'PARTNER' as const }) });
const page = (items: ChatMessage[], lastSequence: string, fields: Partial<MessagesPage> = {}): MessagesPage => ({ coupleId, discussionId, items, lastSequence, serverNow: now, nextBefore: null, nextAfter: null, hasMore: false, ...fields });
const ack = (m: ChatMessage): MessageResponse => ({ coupleId, discussionId, serverNow: now, lastSequence: m.sequence, message: m });

test('orders PostgreSQL bigint sequences exactly, including beyond JavaScript safe integers and reversed device clocks', () => {
  const first = { ...message(1, '9007199254740992'), createdAt: '2030-01-01T12:00:00.000Z' };
  const second = { ...message(2, '9007199254740993'), createdAt: '2000-01-01T12:00:00.000Z' };
  expect(compareSequence(first.sequence, second.sequence)).toBe(-1);
  const data = mergeMessagesPage(undefined, page([second, first], second.sequence), 'initial');
  expect(data.items.map(item => item.id)).toEqual([first.id, second.id]);
});

test('a future HTTP ACK cannot skip an intervening partner message when reconnecting', () => {
  let data = mergeMessagesPage(undefined, page([message(1)], '1'), 'initial');
  data = applyMessage(data, ack(message(3, '3')))!;
  expect(data.lastSequence).toBe('3');
  expect(data.caughtUpThrough).toBe('1');
  data = mergeMessagesPage(data, page([message(2, '2', false), message(3)], '3'), 'after');
  expect(data.items.map(item => item.sequence)).toEqual(['1', '2', '3']);
  expect(data.caughtUpThrough).toBe('3');
});

test('socket-before-HTTP plus lost-ACK retries share one canonical row and one stable optimistic key', () => {
  const m = message(1);
  let data = mergeMessagesPage(undefined, page([m], '1'), 'initial');
  data = applyMessage(data, ack(m))!;
  data = mergeMessagesPage(data, page([m], '1'), 'after');
  const pending = [{ discussionId, operationId, localOrder: 1 }];
  expect(data.items).toEqual([m]);
  expect(pendingWithoutAcknowledged(pending, data, discussionId)).toEqual([]);
  expect(messageKey(m)).toBe(`operation:${operationId}`);
});

test('loading older history cannot rewind the catchup boundary or lose a confirmed send', () => {
  let data = mergeMessagesPage(undefined, page([message(20)], '20', { nextBefore: '20', hasMore: true }), 'initial');
  data = applyMessage(data, ack(message(22)))!;
  data = mergeMessagesPage(data, page([message(5)], '20', { nextBefore: '5', hasMore: true }), 'before');
  expect(data.items.map(item => item.sequence)).toEqual(['5', '20', '22']);
  expect(data.nextBefore).toBe('5'); expect(data.caughtUpThrough).toBe('20');
});

test('a paginated catchup advances only through its returned boundary until the last page', () => {
  let data = mergeMessagesPage(undefined, page([message(1)], '1'), 'initial');
  data = mergeMessagesPage(data, page([message(2)], '10', { nextAfter: '2', hasMore: true }), 'after');
  expect(data.caughtUpThrough).toBe('2'); expect(data.lastSequence).toBe('10');
  data = mergeMessagesPage(data, page([message(10)], '10'), 'after');
  expect(data.caughtUpThrough).toBe('10');
});

test('a send before opening history does not manufacture a page that hides prior messages', () => {
  expect(applyMessage(undefined, ack(message(12)))).toBeUndefined();
});

test('a stale catchup response cannot restore an old history cursor after an older-page read finished', () => {
  const initial = mergeMessagesPage(undefined, page([message(20)], '20', { nextBefore: '20' }), 'initial');
  const older = mergeMessagesPage(initial, page([message(1)], '20'), 'before');
  const catchup = mergeMessagesPage(initial, page([message(21)], '21'), 'after');
  const data = reconcileMessagesData(older, catchup);
  expect(data.items.map(item => item.sequence)).toEqual(['1', '20', '21']);
  expect(data.nextBefore).toBeNull(); expect(data.caughtUpThrough).toBe('21');
});

test.each(['couple', 'discussion', 'operation', 'sequence', 'changed-text', 'watermark'] as const)('rejects inconsistent %s responses instead of inserting private or contradictory data', mismatch => {
  const original = message(1);
  const data = mergeMessagesPage(undefined, page([original], '1'), 'initial');
  const value = page([message(2)], '2');
  if (mismatch === 'couple') value.coupleId = otherCouple;
  if (mismatch === 'discussion') value.discussionId = id(900);
  if (mismatch === 'operation') value.items = [{ ...original, id: id(900) }];
  if (mismatch === 'sequence') value.items = [{ ...message(2), sequence: '1' }];
  if (mismatch === 'changed-text') value.items = [{ ...original, kind: 'TEXT', content: 'Different private text' }];
  if (mismatch === 'watermark') value.lastSequence = '1';
  expect(() => mergeMessagesPage(data, value, 'after')).toThrow('INVALID_RESPONSE');
  expect(data.items).toEqual([original]);
});

test('pending ordering uses local commit order only within the selected discussion', () => {
  const pending = [{ discussionId, operationId: id(1), localOrder: 4 }, { discussionId: id(999), operationId: id(2), localOrder: 1 }, { discussionId, operationId: id(3), localOrder: 2 }];
  expect(pendingWithoutAcknowledged(pending, undefined, discussionId).map(item => item.localOrder)).toEqual([2, 4]);
});

test('a cached revealed thread survives a stale private list during an outage without duplicate rows or unshared cached content', () => {
  const own = author().note;
  const { content: _content, ...privateCard } = own;
  const shared = { ...privateCard, visibility: 'SHARED' as const, version: 2, discussionId, revealAt: now };
  expect(withKnownDiscussions([privateCard], [shared, shared])).toEqual([shared]);
  expect(withKnownDiscussions([], [partner])).toEqual([]);
  const newer = { ...shared, version: 3 };
  expect(withKnownDiscussions([newer], [shared])).toEqual([newer]);
});
