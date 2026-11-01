import {
  makeDraft,
  emptyMemories,
  dateKey,
  dateValue,
} from "@/features/memories/model";
import {
  createMemoriesService,
  memoriesKey,
} from "@/features/memories/service";
import { type Storage } from "@/features/messages/model";

function storage() {
  const rows = new Map<string, string>();
  return {
    getItem: jest.fn(async (key: string) => rows.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      rows.set(key, value);
    }),
  } satisfies Storage;
}
const photo = { id: "photo", file: "local-photo.jpg", width: 100, height: 200 };
it("accepts an anecdote, a date or a photo independently but rejects a title alone", async () => {
  const store = storage(),
    service = createMemoriesService(store, "alex");
  await expect(
    service.save({ ...makeDraft("title"), title: "Seul le titre" }),
  ).rejects.toMatchObject({ code: "empty" });
  await service.save({ ...makeDraft("text"), body: " Quelques mots " });
  await service.save({ ...makeDraft("date"), date: "2024-02-29" });
  await service.save({ ...makeDraft("photo"), photos: [photo] });
  expect(
    (await service.snapshot()).memories.map((m) => [m.id, m.body]),
  ).toEqual([
    ["text", "Quelques mots"],
    ["date", ""],
    ["photo", ""],
  ]);
});
it("validates calendar dates without timezone drift and refuses invalid metadata", async () => {
  const service = createMemoriesService(storage(), "alex");
  expect(dateKey(dateValue("2026-10-25"))).toBe("2026-10-25");
  await expect(
    service.save({ ...makeDraft("bad"), date: "2025-02-29" }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.save({
      ...makeDraft("bad"),
      photos: [{ ...photo, file: "../another-app.jpg" }],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    service.save({ ...makeDraft("bad"), body: "a".repeat(20001) }),
  ).rejects.toMatchObject({ code: "length" });
});
it("keeps accounts isolated and restores unfinished edits and photo confirmation after reopening", async () => {
  const store = storage(),
    service = createMemoriesService(store, "Alex@Example.com");
  const draft = {
    ...makeDraft("draft"),
    body: "Brouillon",
    pendingPhotos: [photo],
    pickerPending: true,
  };
  await service.persistDraft(draft);
  expect(
    (await createMemoriesService(store, "alex@example.com").snapshot()).draft,
  ).toEqual(draft);
  expect(
    await createMemoriesService(store, "sam@example.com").snapshot(),
  ).toEqual(emptyMemories());
  expect((await service.snapshot()).memories).toEqual([]);
});
it("lets both actors edit the common memory while preserving its original attribution and each contribution", async () => {
  const store = storage(),
    alex = createMemoriesService(store, "couple", { now: () => 10 }),
    sam = createMemoriesService(store, "couple", {
      actor: "partner",
      now: () => 20,
    });
  await sam.save({ ...makeDraft("common"), body: "Notre moment" });
  await Promise.all([
    alex.detail("common", "La lumière"),
    sam.detail("common", "La promenade"),
  ]);
  const original = (await alex.snapshot()).memories[0];
  await alex.save({ ...makeDraft("common", original), title: "Nouveau titre" });
  const updated = (await sam.snapshot()).memories[0];
  expect(updated.author).toBe("partner");
  expect(updated.createdAt).toBe(20);
  expect(updated.details.map((d) => d.body)).toEqual([
    "La lumière",
    "La promenade",
  ]);
  await alex.detail("common", "Mon détail corrigé");
  await alex.removeDetail("common");
  expect((await sam.snapshot()).memories[0].details).toEqual([
    { author: "partner", body: "La promenade", updatedAt: 20 },
  ]);
});
it("retries a failed save without publishing an incomplete memory or duplicating it", async () => {
  const store = storage();
  let fail = true;
  const service = createMemoriesService(store, "alex", {
    fault: (op) => {
      if (op === "save" && fail) {
        fail = false;
        throw Error("offline");
      }
    },
  });
  const draft = { ...makeDraft("once"), body: "À conserver", photos: [photo] };
  await service.persistDraft(draft);
  await expect(service.save(draft)).rejects.toThrow("offline");
  expect((await service.snapshot()).draft).toEqual(draft);
  expect((await service.snapshot()).memories).toHaveLength(0);
  await service.save(draft);
  await service.save(draft);
  expect((await service.snapshot()).memories).toHaveLength(1);
  expect((await service.snapshot()).draft).toBeNull();
});
it("does not resurrect a deleted memory from an old edit", async () => {
  const service = createMemoriesService(storage(), "alex");
  await service.save({ ...makeDraft("gone"), body: "Avant" });
  const draft = makeDraft("gone", (await service.snapshot()).memories[0]);
  await service.persistDraft(draft);
  await service.remove("gone");
  await expect(service.save({ ...draft, body: "Après" })).rejects.toMatchObject(
    { code: "missing" },
  );
  await expect(service.detail("gone", "Un détail")).rejects.toMatchObject({
    code: "missing",
  });
  expect(await service.snapshot()).toEqual(emptyMemories());
});
it("discards changes without editing an existing memory", async () => {
  const service = createMemoriesService(storage(), "alex");
  await service.save({
    ...makeDraft("kept"),
    date: "2026-07-12",
    photos: [photo],
  });
  const original = (await service.snapshot()).memories[0];
  await service.persistDraft({
    ...makeDraft("kept", original),
    date: null,
    photos: [],
    body: "Changed",
  });
  await service.persistDraft(null);
  expect((await service.snapshot()).memories[0]).toEqual(original);
});
it("keeps corrupt storage intact and serializes simultaneous updates", async () => {
  const store = storage(),
    service = createMemoriesService(store, "alex");
  await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      service.save({ ...makeDraft(String(i)), body: "Moment" }),
    ),
  );
  expect((await service.snapshot()).memories).toHaveLength(5);
  const corrupt = JSON.stringify({
    version: 1,
    memories: [{ id: "bad" }],
    draft: null,
  });
  await store.setItem(memoriesKey("alex"), corrupt);
  await expect(service.snapshot()).rejects.toMatchObject({ code: "storage" });
  await expect(
    service.save({ ...makeDraft("valid"), body: "Text" }),
  ).rejects.toMatchObject({ code: "storage" });
  expect(await store.getItem(memoriesKey("alex"))).toBe(corrupt);
});
