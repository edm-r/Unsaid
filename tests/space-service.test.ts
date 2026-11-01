import {
  createPreferencesService,
  preferencesKey,
} from "@/features/space/service";
import { activitySignals, signalGroups } from "@/features/space/activity";
import { spaceFixture } from "@/features/space/review-fixtures";
import { emptyMessages } from "@/features/messages/model";
import { emptyJournal } from "@/features/journal/model";
import { emptyMemories } from "@/features/memories/model";
import { createJournalService } from "@/features/journal/service";

const memoryStore = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: jest.fn(async (key: string) => data.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
  };
};
it("defaults to the phone appearance, persists a choice, and isolates accounts", async () => {
  const store = memoryStore();
  const first = createPreferencesService(store, "Alex@Example.com");
  expect((await first.snapshot()).appearance).toBe("system");
  await first.setAppearance("dark");
  expect(
    (await createPreferencesService(store, "alex@example.com").snapshot())
      .appearance,
  ).toBe("dark");
  expect(
    (await createPreferencesService(store, "other@example.com").snapshot())
      .appearance,
  ).toBe("system");
  await first.setAppearance("system");
  expect((await first.snapshot()).appearance).toBe("system");
});
it("retains a saved preference on write failure and never overwrites unreadable preferences", async () => {
  const store = memoryStore();
  const service = createPreferencesService(store, "a");
  await service.setAppearance("dark");
  store.setItem.mockRejectedValueOnce(Error("disk full"));
  await expect(service.setAppearance("light")).rejects.toThrow(
    "n’a pas été enregistré",
  );
  expect((await service.snapshot()).appearance).toBe("dark");
  store.data.set(preferencesKey("a"), "{broken");
  await expect(service.snapshot()).rejects.toThrow("sans effacer");
  expect(store.data.get(preferencesKey("a"))).toBe("{broken");
  store.data.set(
    preferencesKey("a"),
    JSON.stringify({ version: 2, appearance: "dark" }),
  );
  await expect(service.snapshot()).rejects.toThrow("sans effacer");
});
it("shows only accessible signals, preserves destinations, and never includes hidden text", () => {
  const now = new Date("2026-11-04T12:00:00").getTime();
  const fixture = spaceFixture("space", now);
  fixture.journal.notes.push({
    ...fixture.journal.notes[0],
    id: "private-partner",
    shared: false,
  });
  fixture.messages.messages.push({
    ...fixture.messages.messages[0],
    id: "draft",
    status: "draft",
  });
  const signals = activitySignals(
    fixture.messages,
    fixture.journal,
    fixture.memories,
    "Camille",
    now,
  );
  expect(signals).toHaveLength(6);
  expect(signals[0].title).toBe("Un temps pour en parler");
  expect(signals.find((s) => s.id === "message-waiting")).toMatchObject({
    title: "Camille a déposé des mots",
    target: { kind: "message", id: "waiting" },
  });
  expect(JSON.stringify(signals)).not.toContain("Ces mots restent invisibles");
  expect(JSON.stringify(signals)).not.toContain("private-partner");
  expect(JSON.stringify(signals)).not.toContain("draft");
  expect(
    signalGroups(signals, now).map((g) => [g.title, g.signals.length]),
  ).toEqual([
    ["AUJOURD’HUI", 5],
    ["CETTE SEMAINE", 1],
  ]);
});
it("removes withdrawn or deleted content, pending requests after reveal, and closed rooms", () => {
  const now = Date.now();
  const f = spaceFixture("space", now);
  f.messages.rooms[0].endAt = now - 1;
  f.messages.messages.find((m) => m.id === "request")!.revealedAt = now;
  f.journal.notes[0].shared = false;
  f.memories.memories = [];
  const signals = activitySignals(
    f.messages,
    f.journal,
    f.memories,
    "Sam",
    now,
  );
  expect(signals.map((s) => s.id).sort()).toEqual([
    "message-revealed",
    "message-waiting",
  ]);
  expect(
    activitySignals(
      emptyMessages(),
      emptyJournal(),
      emptyMemories(),
      "Sam",
      now,
    ),
  ).toEqual([]);
});
it("dates shared pages by sharing time and keeps private pages out of activity", async () => {
  const store = memoryStore();
  let now = 1000;
  const journal = createJournalService(store, "a", { now: () => now });
  await journal.save("note", "Mon titre", "Mes mots");
  expect(
    activitySignals(
      emptyMessages(),
      await journal.snapshot(),
      emptyMemories(),
      "Sam",
      now,
    ),
  ).toEqual([]);
  now = 3000;
  await journal.share("note", true);
  now = 4000;
  await journal.save("note", "Mon titre", "Mes nouveaux mots", true);
  expect(
    activitySignals(
      emptyMessages(),
      await journal.snapshot(),
      emptyMemories(),
      "Sam",
      now,
    )[0],
  ).toMatchObject({ at: 3000, title: "Ta nouvelle page est partagée" });
  await journal.share("note", false);
  now = 5000;
  await journal.share("note", true);
  expect((await journal.snapshot()).notes[0].sharedAt).toBe(5000);
});
it("distinguishes existing and newly written shared pages and keeps both links accessible", () => {
  const now = Date.now();
  const f = spaceFixture("space-shared", now);
  const signals = activitySignals(
    f.messages,
    f.journal,
    f.memories,
    "Camille",
    now,
  );
  expect(signals.find((s) => s.id === "note-own-old")).toMatchObject({
    title: "Ta page est partagée",
    subtitle: "Camille peut maintenant lire cette note.",
    target: { kind: "note", id: "own-old" },
  });
  expect(signals.find((s) => s.id === "note-own-new")).toMatchObject({
    title: "Ta nouvelle page est partagée",
    subtitle: "Elle reste dans ton Journal.",
  });
  expect(signals.find((s) => s.id === "memory-own-memory")?.title).toBe(
    "Un souvenir ajouté à deux",
  );
  delete f.journal.notes[1].sharedAt;
  expect(
    activitySignals(f.messages, f.journal, f.memories, "Camille", now).find(
      (s) => s.id === "note-own-new",
    )?.title,
  ).toBe("Ta page est partagée");
});
