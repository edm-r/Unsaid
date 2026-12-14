import { randomUUID } from 'node:crypto';
import { authorNoteResponseSchema, createNoteSchema, listNotesSchema, noteCardSchema, noteExcerpt, updateNoteSchema } from '@unsaid/contracts';
import { noteCard } from '../src/notes/note-projection.js';

describe('private-note contracts and recipient projection', () => {
  it('keeps exact whitespace and Unicode of a deposited text', () => {
    const content = '  Une pensée\n\nChe\u0301ri 👨‍👩‍👧‍👦  ';
    expect(createNoteSchema.parse({ content })).toEqual({ content });
    expect(noteExcerpt(content)).toBe('Une pensée Che\u0301ri 👨‍👩‍👧‍👦');
    expect(createNoteSchema.safeParse({ content: 'a'.repeat(10_000) }).success).toBe(true);
  });
  it.each(['', ' \n\t\u00a0 ', '\0', 'Texte\0privé', 'a'.repeat(10_001)])('rejects empty, NUL or excessive text without coercion', (content) => {
    expect(createNoteSchema.safeParse({ content }).success).toBe(false);
  });
  it('rejects forged ownership and missing/invalid optimistic versions', () => {
    expect(createNoteSchema.safeParse({ content: 'Privé', authorUserId: randomUUID() }).success).toBe(false);
    expect(updateNoteSchema.safeParse({ content: 'Privé' }).success).toBe(false);
    expect(updateNoteSchema.safeParse({ content: 'Privé', expectedVersion: 0 }).success).toBe(false);
    expect(listNotesSchema.parse({})).toEqual({ limit: 20 });
    expect(listNotesSchema.parse({ limit: '50' })).toEqual({ limit: 50 });
    expect(listNotesSchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(listNotesSchema.safeParse({ cursor: 'forged', content: 'no' }).success).toBe(false);
  });
  it('cuts author snippets at grapheme boundaries without normalizing the note', () => {
    const grapheme = '👨‍👩‍👧‍👦';
    expect(noteExcerpt(grapheme.repeat(161))).toBe(grapheme.repeat(160));
    expect(noteExcerpt('e\u0301'.repeat(161))).toBe('e\u0301'.repeat(160));
  });
  it('never copies private ORM fields into a partner card, even if supplied accidentally', () => {
    const authorUserId = randomUUID();
    const operationId = randomUUID();
    const record = { id: randomUUID(), authorUserId, operationId, visibility: 'PRIVATE' as const, revealAt: null, discussion: null, version: 2, createdAt: new Date(0), updatedAt: new Date(1),
      shareRequest: { createdAt: new Date(2) }, content: 'PRIVATE_SENTINEL', excerpt: 'PRIVATE_SENTINEL', secret: 'PRIVATE_SENTINEL' };
    const card = noteCard(record, randomUUID(), new Date(3), record.content, operationId);
    expect(card).toEqual({ id: record.id, ownership: 'PARTNER', visibility: 'PRIVATE', revealAt: null, discussionId: null, version: 2,
      createdAt: record.createdAt.toISOString(), updatedAt: record.updatedAt.toISOString(),
      shareRequest: { status: 'PENDING', requestedAt: record.shareRequest.createdAt.toISOString() } });
    expect(JSON.stringify(card)).not.toContain('PRIVATE_SENTINEL');
    expect(noteCardSchema.safeParse(card).success).toBe(true);
    expect(noteCardSchema.safeParse({ ...card, content: record.content }).success).toBe(false);
    expect(noteCardSchema.safeParse({ ...card, excerpt: record.excerpt }).success).toBe(false);
    expect(noteCardSchema.safeParse({ ...card, operationId }).success).toBe(false);
    const own = noteCard(record, authorUserId, new Date(3), record.content, operationId);
    expect(own).toMatchObject({ operationId });
    expect(authorNoteResponseSchema.safeParse({ coupleId: randomUUID(), version: 1, serverNow: new Date().toISOString(), note: { ...own, content: record.content } }).success).toBe(true);
  });
  it('requires a stable UUID operation identity only for author cards', () => {
    const authorUserId = randomUUID();
    const note = { id: randomUUID(), authorUserId, visibility: 'PRIVATE' as const, revealAt: null, discussion: null, version: 1, createdAt: new Date(0), updatedAt: new Date(0), shareRequest: null };
    expect(() => noteCard(note, authorUserId, new Date(3), 'Private')).toThrow('Author projection missing');
    const own = noteCard(note, authorUserId, new Date(3), 'Private', randomUUID());
    expect(noteCardSchema.safeParse({ ...own, operationId: undefined }).success).toBe(false);
    expect(noteCardSchema.safeParse({ ...own, operationId: 'invalid' }).success).toBe(false);
    expect(noteCardSchema.safeParse(own).success).toBe(true);
  });
});
