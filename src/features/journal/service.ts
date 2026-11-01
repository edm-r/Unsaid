import { type Actor, type Storage } from "@/features/messages/model";
import {
  emptyJournal,
  type JournalData,
  type Reaction,
  reactions,
  requireJournal,
} from "./model";

export const journalKey = (account: string) =>
  `unsaid.demo.journal.v1.${encodeURIComponent(account.toLowerCase())}`;
const queues = new WeakMap<Storage, Promise<unknown>>();
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
/** Local simulation only. Both test actors use the same adapter; no remote delivery. */
export function createJournalService(
  store: Storage,
  account: string,
  options: {
    actor?: Actor;
    now?: () => number;
    fault?: (operation: "save" | "share" | "remove" | "react") => void;
  } = {},
) {
  const actor = options.actor ?? "self";
  const now = options.now ?? Date.now;
  const key = journalKey(account);
  function serialize<T>(work: () => Promise<T>) {
    const next = (queues.get(store) ?? Promise.resolve())
      .catch(() => undefined)
      .then(work);
    queues.set(
      store,
      next.catch(() => undefined),
    );
    return next;
  }
  async function load(): Promise<JournalData> {
    const raw = await store.getItem(key);
    if (!raw) return emptyJournal();
    const data = JSON.parse(raw);
    requireJournal(
      data?.version === 1 &&
        Array.isArray(data.notes) &&
        data.notes.every(
          (n: Record<string, unknown>) =>
            n &&
            typeof n.id === "string" &&
            (n.author === "self" || n.author === "partner") &&
            typeof n.title === "string" &&
            typeof n.body === "string" &&
            typeof n.shared === "boolean" &&
            (n.sharedAt === undefined || Number.isFinite(n.sharedAt)) &&
            Number.isFinite(n.createdAt) &&
            Number.isFinite(n.updatedAt) &&
            Array.isArray(n.reactions) &&
            n.reactions.every((r) => reactions.includes(r)),
        ),
      "storage",
      "Impossible de retrouver tes pages. Réessaie sans effacer les données.",
    );
    return data;
  }
  function owned(data: JournalData, id: string) {
    const note = data.notes.find((n) => n.id === id);
    requireJournal(
      note && note.author === actor,
      "missing",
      "Cette page n’est plus disponible.",
    );
    return note;
  }
  function change(
    operation: "save" | "share" | "remove" | "react",
    work: (data: JournalData) => void,
  ) {
    return serialize(async () => {
      const data = await load();
      options.fault?.(operation);
      work(data);
      await store.setItem(key, JSON.stringify(data));
    });
  }
  return {
    actor,
    snapshot: () =>
      serialize(async () => ({
        version: 1 as const,
        notes: clone(
          (await load()).notes.filter((n) => n.author === actor || n.shared),
        ),
      })),
    save: (id: string, title: string, body: string, existing = false) =>
      change("save", (data) => {
        requireJournal(
          id && body.trim(),
          "empty",
          "Quelques mots sont nécessaires avant de continuer.",
        );
        requireJournal(
          title.length <= 200 && body.length <= 20_000,
          "length",
          "Le titre peut contenir 200 caractères et la note 20 000 caractères.",
        );
        let note = data.notes.find((n) => n.id === id);
        if (existing || note) note = owned(data, id);
        else {
          note = {
            id,
            author: actor,
            title: "",
            body: "",
            shared: false,
            reactions: [],
            createdAt: now(),
            updatedAt: now(),
          };
          data.notes.push(note);
        }
        note.title = title.trim();
        note.body = body.trim();
        note.updatedAt = now();
      }),
    share: (id: string, shared: boolean) =>
      change("share", (data) => {
        const note = owned(data, id);
        if (shared && !note.shared) note.sharedAt = now();
        note.shared = shared;
        // Withdrawing a page removes the recipient's interaction as well as access.
        if (!shared) note.reactions = [];
      }),
    remove: (id: string) =>
      change("remove", (data) => {
        owned(data, id);
        data.notes = data.notes.filter((n) => n.id !== id);
      }),
    react: (id: string, reaction: Reaction, selected: boolean) =>
      change("react", (data) => {
        const note = data.notes.find((n) => n.id === id);
        requireJournal(
          note?.shared && note.author !== actor,
          "missing",
          "Cette page n’est plus disponible.",
        );
        requireJournal(
          reactions.includes(reaction),
          "reaction",
          "Choisis un des quatre emojis.",
        );
        note.reactions = reactions.filter((r) =>
          r === reaction ? selected : note.reactions.includes(r),
        );
      }),
  };
}
export type JournalService = ReturnType<typeof createJournalService>;
