import { noteExcerpt, type AuthorNoteCard, type NoteCard } from '@unsaid/contracts';

export interface NoteMetadata {
  id: string;
  authorUserId: string;
  visibility: 'PRIVATE' | 'SCHEDULED' | 'SHARED';
  version: number;
  createdAt: Date;
  updatedAt: Date;
  revealAt: Date | null;
  discussion: { id: string } | null;
  shareRequest: { createdAt: Date } | null;
}

export function effectiveVisibility(note: Pick<NoteMetadata, 'visibility' | 'revealAt'>, serverNow: Date): NoteMetadata['visibility'] {
  if (note.visibility === 'PRIVATE') return 'PRIVATE';
  return note.revealAt && note.revealAt <= serverNow ? 'SHARED' : 'SCHEDULED';
}

// Explicit allowlist. Hidden partner cards never inherit content, excerpts,
// operation identities or the locked discussion ID from an ORM record.
export function noteCard(note: NoteMetadata, userId: string, serverNow: Date, visibleContent?: string, operationId?: string): NoteCard {
  const visibility = effectiveVisibility(note, serverNow);
  const common = {
    id: note.id, visibility, version: note.version,
    createdAt: note.createdAt.toISOString(), updatedAt: note.updatedAt.toISOString(),
    revealAt: note.revealAt?.toISOString() ?? null,
    shareRequest: visibility === 'SHARED' ? null
      : note.shareRequest ? { status: 'PENDING' as const, requestedAt: note.shareRequest.createdAt.toISOString() } : null,
  };
  if (note.authorUserId === userId) {
    if (visibleContent === undefined || operationId === undefined) throw Error('Author projection missing');
    return { ...common, ownership: 'AUTHOR', operationId, excerpt: noteExcerpt(visibleContent),
      discussionId: note.discussion?.id ?? null } satisfies AuthorNoteCard;
  }
  if (visibility === 'SHARED') {
    if (visibleContent === undefined || !note.discussion) throw Error('Shared projection missing');
    return { ...common, ownership: 'PARTNER', visibility, excerpt: noteExcerpt(visibleContent), discussionId: note.discussion.id };
  }
  return { ...common, ownership: 'PARTNER', visibility, discussionId: null };
}
