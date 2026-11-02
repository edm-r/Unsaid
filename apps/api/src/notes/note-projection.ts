import { noteExcerpt, type AuthorNoteCard, type NoteCard } from '@unsaid/contracts';

export interface NoteMetadata {
  id: string;
  authorUserId: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  shareRequest: { createdAt: Date } | null;
}

// Explicit allowlist: the recipient projection cannot inherit content or future
// private columns through an ORM spread, even if the caller fetched such data.
export function noteCard(note: NoteMetadata, userId: string, ownContent?: string): NoteCard {
  const common = {
    id: note.id, visibility: 'PRIVATE' as const, version: note.version,
    createdAt: note.createdAt.toISOString(), updatedAt: note.updatedAt.toISOString(),
    shareRequest: note.shareRequest ? { status: 'PENDING' as const, requestedAt: note.shareRequest.createdAt.toISOString() } : null,
  };
  if (note.authorUserId !== userId) return { ...common, ownership: 'PARTNER' };
  if (ownContent === undefined) throw Error('Author content projection missing');
  return { ...common, ownership: 'AUTHOR', excerpt: noteExcerpt(ownContent) } satisfies AuthorNoteCard;
}
