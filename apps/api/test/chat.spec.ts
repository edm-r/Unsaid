import { randomUUID } from 'node:crypto';
import { chatMessageSchema, discussionResponseSchema, listMessagesSchema, messageSequenceSchema, messagesPageSchema, sendTextSchema, voiceUploadManifestSchema } from '@unsaid/contracts';
import { messageProjection } from '../src/discussions/chat-projection.js';
import { mediaRange } from '../src/media/media-range.js';

describe('chat wire contracts, ownership and range boundaries', () => {
  it('allows only an actually revealed, coherent origin in a known discussion cache', () => {
    const noteId = randomUUID(); const discussionId = randomUUID(); const time = new Date(0).toISOString();
    const response = { coupleId: randomUUID(), version: 1, serverNow: time, discussion: {
      id: discussionId, noteId, state: 'OPEN', lastSequence: '0', createdAt: time, openedAt: time,
      note: { id: noteId, discussionId, ownership: 'AUTHOR', operationId: randomUUID(), visibility: 'SHARED', version: 1,
        createdAt: time, updatedAt: time, revealAt: time, shareRequest: null, excerpt: 'origin', content: 'origin' } } };
    expect(discussionResponseSchema.safeParse(response).success).toBe(true);
    for (const change of [{ visibility: 'PRIVATE' }, { visibility: 'SCHEDULED' }, { id: randomUUID() },
      { discussionId: randomUUID() }, { revealAt: null }, { revealAt: new Date(1).toISOString() }]) {
      expect(discussionResponseSchema.safeParse({ ...response, discussion: { ...response.discussion, note: { ...response.discussion.note, ...change } } }).success).toBe(false);
    }
    expect(discussionResponseSchema.safeParse({ ...response, discussion: { ...response.discussion, lastSequence: '9223372036854775808' } }).success).toBe(false);
  });
  it('preserves text but rejects blank, NUL, excess text and forged ownership', () => {
    expect(sendTextSchema.parse({ kind: 'TEXT', content: ' \nChéri 👨‍👩‍👧‍👦 ' }).content).toBe(' \nChéri 👨‍👩‍👧‍👦 ');
    for (const content of ['', ' \n\t', '\0', 'a'.repeat(10001)]) expect(sendTextSchema.safeParse({ kind: 'TEXT', content }).success).toBe(false);
    expect(sendTextSchema.safeParse({ kind: 'TEXT', content: 'Valid', authorUserId: randomUUID() }).success).toBe(false);
  });
  it('validates int64 cursors without throwing for malformed values or using JS number precision', () => {
    expect(messageSequenceSchema.parse('9223372036854775807')).toBe('9223372036854775807');
    for (const value of ['no', '-1', '01', '1e3', '9223372036854775808', '100000000000000000000000000000000']) {
      expect(messageSequenceSchema.safeParse(value).success).toBe(false);
    }
    expect(listMessagesSchema.parse({ after: '0', through: '9007199254740993' })).toEqual({ after: '0', through: '9007199254740993', limit: 30 });
    for (const input of [{ before: '1', after: '0' }, { before: '0' }, { through: '2' }, { limit: '101' }]) expect(listMessagesSchema.safeParse(input).success).toBe(false);
  });
  it('never leaks operation identities or internal ORM fields to the partner', () => {
    const authorUserId = randomUUID(); const operationId = randomUUID();
    const record = { id: randomUUID(), discussionId: randomUUID(), authorUserId, operationId, sequence: 9007199254740993n,
      createdAt: new Date(0), kind: 'TEXT' as const, content: 'message', media: null, objectKey: 'DO_NOT_LEAK' };
    const own = messageProjection(record, authorUserId); const partner = messageProjection(record, randomUUID());
    expect(own).toMatchObject({ sequence: '9007199254740993', ownership: 'AUTHOR', operationId });
    expect(partner).not.toHaveProperty('operationId'); expect(partner).not.toHaveProperty('objectKey');
    expect(chatMessageSchema.safeParse(partner).success).toBe(true);
    expect(chatMessageSchema.safeParse({ ...partner, operationId }).success).toBe(false);
  });
  it('refuses cross-thread, unsorted or inconsistent history cursors before caching', () => {
    const id = randomUUID(); const time = new Date(0).toISOString();
    const message = { id: randomUUID(), discussionId: id, authorUserId: randomUUID(), sequence: '1', createdAt: time,
      kind: 'TEXT', ownership: 'PARTNER', content: 'text' };
    const page = { coupleId: randomUUID(), discussionId: id, serverNow: time, lastSequence: '2', items: [message],
      nextBefore: null, nextAfter: '1', hasMore: true };
    expect(messagesPageSchema.safeParse(page).success).toBe(true);
    for (const changed of [{ nextAfter: '2' }, { hasMore: false }, { discussionId: randomUUID() },
      { items: [{ ...message, sequence: '2' }, message] }, { lastSequence: '0' }]) {
      expect(messagesPageSchema.safeParse({ ...page, ...changed }).success).toBe(false);
    }
  });
  it('rejects mutable/misindexed or oversized voice manifests', () => {
    const part = { index: 0, byteSize: 262144, sha256: 'a'.repeat(64) };
    const manifest = { contentType: 'audio/ogg', codec: 'opus', channels: 1, byteSize: 262145,
      durationMs: 900000, sha256: 'b'.repeat(64), chunks: [part, { ...part, index: 1, byteSize: 1 }] };
    expect(voiceUploadManifestSchema.safeParse(manifest).success).toBe(true);
    for (const changed of [{ byteSize: 5242881 }, { durationMs: 900001 }, { channels: 2 }, { chunks: [part] },
      { chunks: [part, { ...part, index: 0, byteSize: 1 }] }, { chunks: [{ ...part, byteSize: 1 }, { ...part, index: 1, byteSize: 1 }] }]) {
      expect(voiceUploadManifestSchema.safeParse({ ...manifest, ...changed }).success).toBe(false);
    }
  });
  it('handles bounded, suffix and open-ended reads and rejects invalid/unsatisfiable ranges', () => {
    expect(mediaRange(undefined, 100)).toBeNull();
    expect(mediaRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 });
    expect(mediaRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(mediaRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(mediaRange('bytes=-1000', 100)).toEqual({ start: 0, end: 99 });
    for (const range of ['bytes=100-', 'bytes=20-10', 'bytes=-0', 'bytes=-', 'bytes=0-1,4-5', 'items=0-5', 'bytes=999999999999999999999-']) {
      expect(() => mediaRange(range, 100)).toThrow('MEDIA_RANGE_INVALID');
    }
  });
});
