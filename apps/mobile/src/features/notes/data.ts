import type { InfiniteData } from '@tanstack/react-query';
import type { NoteCard, NotesPage } from '@unsaid/contracts';

export type NotesData = InfiniteData<NotesPage>;
export const notesKey = (generation: number, coupleId: string) => ['notes', generation, coupleId] as const;
const versionOf = (data: NotesData) => Math.max(0, ...data.pages.map((page) => page.version));

/** Keep confirmed mutations when an older collection read finishes afterwards. */
export function reconcileNotes(previous: NotesData | undefined, incoming: NotesData): NotesData {
  if (!previous) return incoming;
  if (versionOf(incoming) < versionOf(previous)) return previous;
  const known = new Map<string, { note: NoteCard; version: number }>();
  for (const page of previous.pages) for (const note of page.items) {
    if ((known.get(note.id)?.version ?? -1) <= page.version) known.set(note.id, { note, version: page.version });
  }
  return { ...incoming, pages: incoming.pages.map((page) => ({ ...page, items: page.items.map((note) => {
    const current = known.get(note.id);
    return current && current.version > page.version ? current.note : note;
  }) })) };
}

/** Strip a detail response's content before placing its card in the memory-only list. */
export function applyNote(data: NotesData | undefined, result: { coupleId: string; version: number; serverNow: string; note: NoteCard }, insert: boolean): NotesData | undefined {
  if (data && (result.version < versionOf(data) || data.pages.some((page) => page.coupleId !== result.coupleId))) return data;
  const { note } = result;
  const card: NoteCard = note.ownership === 'AUTHOR'
    ? { id: note.id, operationId: note.operationId, ownership: note.ownership, visibility: note.visibility, version: note.version, createdAt: note.createdAt, updatedAt: note.updatedAt, shareRequest: note.shareRequest, excerpt: note.excerpt }
    : note;
  if (!data) return insert ? { pageParams: [null], pages: [{ coupleId: result.coupleId, version: result.version, serverNow: result.serverNow, items: [card], nextCursor: null }] } : undefined;
  const exists = data.pages.some((page) => page.items.some((item) => item.id === card.id));
  return { ...data, pages: data.pages.map((page, index) => ({ ...page, version: result.version, serverNow: result.serverNow,
    items: [...(insert && !exists && index === 0 ? [card] : []), ...page.items.map((item) => item.id === card.id ? card : item)],
  })) };
}

export function noteCards(data?: NotesData): NoteCard[] {
  const cards = new Map<string, { note: NoteCard; version: number }>();
  for (const page of data?.pages ?? []) for (const note of page.items) {
    if ((cards.get(note.id)?.version ?? -1) <= page.version) cards.set(note.id, { note, version: page.version });
  }
  return [...cards.values()].map(({ note }) => note).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function noteDate(instant: string, year = false): string {
  const date = new Date(instant);
  return `${new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' as const } : {}) }).format(date)} · ${new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date)}`;
}
