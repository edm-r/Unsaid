import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { NoteCard, NotesPage } from '@unsaid/contracts';
import { clearActivityQueries } from '@/features/activity/privacy';

/** Removing a query alone leaves its last value in a mounted observer. */
export function clearPrivateNoteQueries(client: QueryClient) {
  clearActivityQueries(client);
  for (const prefix of ['notes', 'discussion', 'messages', 'known-discussions', 'closure']) {
    void client.cancelQueries({ queryKey: [prefix] });
    for (const query of client.getQueryCache().findAll({ queryKey: [prefix] })) {
      query.setState({ data: undefined, dataUpdatedAt: 0, error: null, status: 'pending', fetchStatus: 'idle' });
    }
    client.removeQueries({ queryKey: [prefix] });
  }
}

export type NotesData = InfiniteData<NotesPage>;
export const notesKey = (generation: number, coupleId: string) => ['notes', generation, coupleId] as const;
/** A canonical thread denial also removes its origin-note excerpt from lists. */
export function filterDiscussionCards(data: NotesData, allows: (discussionId: string) => boolean): NotesData {
  return { ...data, pages: data.pages.map(page => ({ ...page,
    items: page.items.filter(note => !note.discussionId || allows(note.discussionId)),
  })) };
}
const versionOf = (data: NotesData) => Math.max(0, ...data.pages.map((page) => page.version));
const newestRead = (data: NotesData) => data.pages.reduce((latest, page) => page.serverNow > latest ? page.serverNow : latest, '');

/** Keep confirmed mutations when an older collection read finishes afterwards. */
export function reconcileNotes(previous: NotesData | undefined, incoming: NotesData): NotesData {
  if (!previous) return incoming;
  if (versionOf(incoming) < versionOf(previous)) return previous;
  if (versionOf(incoming) === versionOf(previous) && newestRead(incoming) < newestRead(previous)) return previous;
  const known = new Map<string, { note: NoteCard; version: number; serverNow: string }>();
  for (const page of previous.pages) for (const note of page.items) {
    const current = known.get(note.id);
    if (!current || current.version < page.version || (current.version === page.version && current.serverNow <= page.serverNow)) known.set(note.id, { note, version: page.version, serverNow: page.serverNow });
  }
  return { ...incoming, pages: incoming.pages.map((page) => ({ ...page, items: page.items.map((note) => {
    const current = known.get(note.id);
    return current && (current.version > page.version || (current.version === page.version && current.serverNow > page.serverNow)) ? current.note : note;
  }) })) };
}

/** Strip a detail response's content before placing its card in the memory-only list. */
export function applyNote(data: NotesData | undefined, result: { coupleId: string; version: number; serverNow: string; note: NoteCard }, insert: boolean): NotesData | undefined {
  if (data && (result.version < versionOf(data) || data.pages.some((page) => page.coupleId !== result.coupleId || (page.version === result.version && page.serverNow > result.serverNow)))) return data;
  const { note } = result;
  const common = { id: note.id, version: note.version, createdAt: note.createdAt, updatedAt: note.updatedAt, shareRequest: note.shareRequest, revealAt: note.revealAt, discussionId: note.discussionId };
  const card: NoteCard = note.ownership === 'AUTHOR'
    ? { ...common, operationId: note.operationId, ownership: note.ownership, visibility: note.visibility, excerpt: note.excerpt }
    : note.visibility === 'SHARED' ? { ...common, ownership: note.ownership, visibility: note.visibility, excerpt: note.excerpt, discussionId: note.discussionId }
      : { ...common, ownership: note.ownership, visibility: note.visibility, discussionId: null };
  if (!data) return insert ? { pageParams: [null], pages: [{ coupleId: result.coupleId, version: result.version, serverNow: result.serverNow, items: [card], nextCursor: null }] } : undefined;
  const exists = data.pages.some((page) => page.items.some((item) => item.id === card.id));
  return { ...data, pages: data.pages.map((page, index) => ({ ...page, version: result.version, serverNow: result.serverNow,
    items: [...(insert && !exists && index === 0 ? [card] : []), ...page.items.map((item) => item.id === card.id ? card : item)],
  })) };
}

export function noteCards(data?: NotesData): NoteCard[] {
  const cards = new Map<string, { note: NoteCard; version: number; serverNow: string }>();
  for (const page of data?.pages ?? []) for (const note of page.items) {
    const current = cards.get(note.id);
    if (!current || current.version < page.version || (current.version === page.version && current.serverNow <= page.serverNow)) cards.set(note.id, { note, version: page.version, serverNow: page.serverNow });
  }
  return [...cards.values()].map(({ note }) => note).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function noteDate(instant: string, year = false): string {
  const date = new Date(instant);
  return `${new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' as const } : {}) }).format(date)} · ${new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date)}`;
}
