import { applyNote, noteCards, reconcileNotes, type NotesData } from '../src/features/notes/data';
import { author, noteId, now, page, partner } from './notes-fixtures';

test('a deposited note becomes one card without retaining its full content in the list cache', () => {
  const empty: NotesData = { pages: [page()], pageParams: [null] };
  const value = { ...author(), note: { ...author().note, content: 'Private full body', excerpt: 'Private…' } };
  const once = applyNote(empty, value, true)!;
  const twice = applyNote(once, value, true)!;
  expect(noteCards(twice)).toHaveLength(1);
  expect(noteCards(twice)[0]).not.toHaveProperty('content');
  expect(noteCards(twice)[0]).toHaveProperty('excerpt', 'Private…');
});
test('a late collection read cannot undo a confirmed request even when text version is unchanged', () => {
  const before: NotesData = { pages: [page([partner], 1)], pageParams: [null] };
  const confirmed = applyNote(before, { coupleId: page().coupleId, serverNow: now, version: 2, note: { ...partner, shareRequest: { status: 'PENDING', requestedAt: now } } }, false)!;
  expect(reconcileNotes(confirmed, before)).toBe(confirmed);
  expect(noteCards(confirmed)[0].shareRequest?.status).toBe('PENDING');
});
test('pagination deduplicates boundaries and preserves the newest collection representation', () => {
  const first = { ...partner, shareRequest: { status: 'PENDING' as const, requestedAt: now } };
  const older = { ...partner, id: '7c6373b3-4aa4-4d4c-91a3-b97aff41a623', createdAt: '2026-11-01T12:00:00.000Z' };
  const data: NotesData = { pages: [page([first], 3), page([partner, older], 2)], pageParams: [null, noteId] };
  expect(noteCards(data)).toEqual([first, older]);
});
