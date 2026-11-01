import { type Actor, type Storage } from "@/features/messages/model";
import {
  emptyMemories,
  hasMoment,
  requireMemory,
  validDate,
  type MemoriesData,
  type MemoryDraft,
  type Photo,
} from "./model";

export const memoriesKey = (account: string) =>
  `unsaid.demo.memories.v1.${encodeURIComponent(account.toLowerCase())}`;
const queues = new WeakMap<Storage, Promise<unknown>>();
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const isActor = (v: unknown) => v === "self" || v === "partner";
function photosValid(photos: unknown): photos is Photo[] {
  return (
    Array.isArray(photos) &&
    photos.every(
      (p) =>
        p &&
        typeof p.id === "string" &&
        typeof p.file === "string" &&
        /^[a-zA-Z0-9_.-]+$/.test(p.file) &&
        p.file !== "." &&
        p.file !== ".." &&
        Number.isFinite(p.width) &&
        p.width > 0 &&
        Number.isFinite(p.height) &&
        p.height > 0 &&
        (p.webData === undefined ||
          (typeof p.webData === "string" &&
            p.webData.startsWith("data:image/"))),
    )
  );
}
function contentValid(m: Record<string, unknown>) {
  return (
    typeof m.id === "string" &&
    typeof m.title === "string" &&
    typeof m.body === "string" &&
    validDate(m.date) &&
    photosValid(m.photos)
  );
}
/** Simulated shared space, persisted on this device only. Actor checks protect each contribution. */
export function createMemoriesService(
  store: Storage,
  account: string,
  options: {
    actor?: Actor;
    now?: () => number;
    fault?: (operation: "save" | "remove" | "detail" | "draft") => void;
  } = {},
) {
  const actor = options.actor ?? "self",
    now = options.now ?? Date.now,
    key = memoriesKey(account);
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
  async function load(): Promise<MemoriesData> {
    const raw = await store.getItem(key);
    if (!raw) return emptyMemories();
    const data = JSON.parse(raw);
    requireMemory(
      data?.version === 1 &&
        Array.isArray(data.memories) &&
        data.memories.every(
          (m: Record<string, unknown>) =>
            m &&
            contentValid(m) &&
            isActor(m.author) &&
            Number.isFinite(m.createdAt) &&
            Number.isFinite(m.updatedAt) &&
            Array.isArray(m.details) &&
            m.details.every(
              (d) =>
                d &&
                isActor(d.author) &&
                typeof d.body === "string" &&
                Number.isFinite(d.updatedAt),
            ),
        ) &&
        (data.draft === null ||
          (data.draft &&
            contentValid(data.draft) &&
            photosValid(data.draft.pendingPhotos) &&
            typeof data.draft.pickerPending === "boolean" &&
            (data.draft.original === null ||
              (data.draft.original && contentValid(data.draft.original))))),
      "storage",
      "Impossible de retrouver vos souvenirs. Réessaie sans effacer les données.",
    );
    return data;
  }
  function change(
    operation: "save" | "remove" | "detail" | "draft",
    work: (d: MemoriesData) => void,
  ) {
    return serialize(async () => {
      const data = await load();
      options.fault?.(operation);
      work(data);
      await store.setItem(key, JSON.stringify(data));
      return clone(data);
    });
  }
  function find(data: MemoriesData, id: string) {
    const m = data.memories.find((m) => m.id === id);
    requireMemory(m, "missing", "Ce souvenir n’est plus disponible.");
    return m;
  }
  return {
    actor,
    snapshot: () => serialize(async () => clone(await load())),
    persistDraft: (draft: MemoryDraft | null) =>
      change("draft", (data) => {
        data.draft = clone(draft);
      }),
    save: (draft: MemoryDraft) =>
      change("save", (data) => {
        requireMemory(
          hasMoment(draft),
          "empty",
          "Ajoute une photo, une date ou quelques mots pour garder ce moment.",
        );
        requireMemory(
          draft.id && validDate(draft.date) && photosValid(draft.photos),
          "invalid",
          "Vérifie la date et les photos de ce souvenir.",
        );
        requireMemory(
          draft.title.length <= 200 && draft.body.length <= 20_000,
          "length",
          "Le titre peut contenir 200 caractères et le récit 20 000 caractères.",
        );
        let m = data.memories.find((m) => m.id === draft.id);
        if (draft.original) m = find(data, draft.id);
        if (!m) {
          m = {
            id: draft.id,
            author: actor,
            createdAt: now(),
            updatedAt: now(),
            title: "",
            body: "",
            date: null,
            photos: [],
            details: [],
          };
          data.memories.push(m);
        }
        Object.assign(m, {
          title: draft.title.trim(),
          body: draft.body.trim(),
          date: draft.date,
          photos: clone(draft.photos),
          updatedAt: now(),
        });
        if (data.draft?.id === draft.id) data.draft = null;
      }),
    remove: (id: string) =>
      change("remove", (data) => {
        find(data, id);
        data.memories = data.memories.filter((m) => m.id !== id);
        if (data.draft?.id === id) data.draft = null;
      }),
    detail: (id: string, body: string) =>
      change("detail", (data) => {
        requireMemory(
          body.trim() && body.length <= 20_000,
          "empty",
          "Quelques mots sont nécessaires pour ajouter ton détail.",
        );
        const m = find(data, id),
          detail = m.details.find((d) => d.author === actor);
        if (detail)
          Object.assign(detail, { body: body.trim(), updatedAt: now() });
        else
          m.details.push({
            author: actor,
            body: body.trim(),
            updatedAt: now(),
          });
      }),
    removeDetail: (id: string) =>
      change("detail", (data) => {
        const m = find(data, id);
        m.details = m.details.filter((d) => d.author !== actor);
      }),
  };
}
export type MemoriesService = ReturnType<typeof createMemoriesService>;
