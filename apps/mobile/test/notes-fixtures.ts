import type { AuthorNoteResponse, Bootstrap, NotesPage, PartnerNoteCard } from '@unsaid/contracts';
export const coupleId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a620';
export const noteId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a621';
export const otherCouple = '7c6373b3-4aa4-4d4c-91a3-b97aff41a622';
export const operationId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a62a';
export const now = '2026-11-02T12:43:00.000Z';
export const bootstrap: Bootstrap = { self: { id: '7c6373b3-4aa4-4d4c-91a3-b97aff41a601', email: 'test@example.test' }, serverNow: now, version: 1, gate: 'READY', invitation: null,
  couple: { id: coupleId, status: 'ACTIVE', partner: { id: '7c6373b3-4aa4-4d4c-91a3-b97aff41a602' }, givenNickname: { value: 'Soleil', version: 1 }, receivedNickname: { value: 'Doudou' } },
};
export function author(content = 'Ces mots restent privés.', version = 1): AuthorNoteResponse {
  return { coupleId, version, serverNow: now, note: { id: noteId, operationId, ownership: 'AUTHOR', visibility: 'PRIVATE', content, excerpt: content, version, createdAt: now, updatedAt: now, shareRequest: null, revealAt: null, discussionId: null } };
}
export const partner = { id: noteId, ownership: 'PARTNER', visibility: 'PRIVATE', version: 1, createdAt: now, updatedAt: now, shareRequest: null, revealAt: null, discussionId: null } satisfies PartnerNoteCard;
export const page = (items: NotesPage['items'] = [], version = 0): NotesPage => ({ coupleId, version, serverNow: now, items, nextCursor: null });
export function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
