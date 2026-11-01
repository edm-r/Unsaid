import { createJournalService, journalKey } from "@/features/journal/service";
import { type Storage } from "@/features/messages/model";

function setup(fault?: (operation: string) => void) {
  const values = new Map<string, string>();
  const store: Storage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
  };
  let now = 100;
  return {
    store,
    values,
    self: createJournalService(store, "alex@example.com", {
      now: () => ++now,
      fault,
    }),
    partner: createJournalService(store, "alex@example.com", {
      actor: "partner",
    }),
  };
}
it("keeps notes private, shares only the chosen page and preserves that share when adding or editing another", async () => {
  const { self, partner } = setup();
  await self.save("a", "Page A", "Mes mots");
  expect((await partner.snapshot()).notes).toEqual([]);
  await self.share("a", true);
  await self.save("b", "", "Seconde note privée");
  await self.save("a", "Titre modifié", "Nouveaux mots", true);
  const received = (await partner.snapshot()).notes;
  expect(received).toHaveLength(1);
  expect(received[0]).toMatchObject({
    id: "a",
    title: "Titre modifié",
    body: "Nouveaux mots",
    shared: true,
    createdAt: 101,
  });
  expect((await self.snapshot()).notes.find((n) => n.id === "b")?.shared).toBe(
    false,
  );
});
it("allows four independent reversible reactions and idempotent retries", async () => {
  const { self, partner } = setup();
  await self.save("a", "", "Note");
  await self.share("a", true);
  await Promise.all([
    partner.react("a", "heart", true),
    partner.react("a", "hug", true),
    partner.react("a", "tears", true),
    partner.react("a", "sparkles", true),
  ]);
  await partner.react("a", "heart", false);
  await partner.react("a", "hug", true);
  expect((await self.snapshot()).notes[0].reactions).toEqual([
    "tears",
    "hug",
    "sparkles",
  ]);
});
it("revokes access and reactions when a page becomes private, and never exposes it on stale recipient actions", async () => {
  const { self, partner } = setup();
  await self.save("a", "", "Note");
  await self.share("a", true);
  await partner.react("a", "hug", true);
  await self.share("a", false);
  expect((await partner.snapshot()).notes).toEqual([]);
  await expect(partner.react("a", "heart", true)).rejects.toMatchObject({
    code: "missing",
  });
  await self.share("a", true);
  expect((await partner.snapshot()).notes[0].reactions).toEqual([]);
  await self.remove("a");
  expect((await partner.snapshot()).notes).toEqual([]);
  await expect(self.save("a", "", "Stale editor", true)).rejects.toMatchObject({
    code: "missing",
  });
});
it("rejects attempts to read or mutate a partner's private page and to edit shared pages as recipient", async () => {
  const { self, partner } = setup();
  await partner.save("secret", "", "Private");
  expect((await self.snapshot()).notes).toEqual([]);
  for (const work of [
    () => self.save("secret", "", "Overwrite"),
    () => self.share("secret", true),
    () => self.remove("secret"),
    () => self.react("secret", "heart", true),
  ])
    await expect(work()).rejects.toMatchObject({ code: "missing" });
  await partner.share("secret", true);
  await expect(
    self.save("secret", "", "Overwrite", true),
  ).rejects.toMatchObject({ code: "missing" });
  await expect(partner.react("secret", "heart", true)).rejects.toMatchObject({
    code: "missing",
  });
});
it("recovers from a failed write without changing the saved page or duplicating the retry", async () => {
  let fail = false;
  const { self, store } = setup(() => {
    if (fail) throw Error("Storage unavailable");
  });
  await self.save("a", "Before", "Original");
  fail = true;
  await expect(self.save("a", "After", "New words", true)).rejects.toThrow();
  expect((await self.snapshot()).notes[0].body).toBe("Original");
  fail = false;
  await self.save("a", "After", "New words", true);
  await self.save("a", "After", "New words", true);
  expect(
    (await createJournalService(store, "alex@example.com").snapshot()).notes,
  ).toHaveLength(1);
});
it("isolates accounts, rejects invalid text and leaves corrupt storage untouched", async () => {
  const { self, store, values } = setup();
  await expect(self.save("a", "Title", "  \n")).rejects.toMatchObject({
    code: "empty",
  });
  await expect(self.save("a", "x".repeat(201), "Body")).rejects.toMatchObject({
    code: "length",
  });
  await expect(self.save("a", "", "x".repeat(20001))).rejects.toMatchObject({
    code: "length",
  });
  await self.save("a", "", "Body");
  expect(
    (await createJournalService(store, "other@example.com").snapshot()).notes,
  ).toEqual([]);
  const broken = '{"version":1,"notes":[{"id":"a"}]}';
  values.set(journalKey("alex@example.com"), broken);
  await expect(self.snapshot()).rejects.toMatchObject({ code: "storage" });
  await expect(self.save("a", "", "Recovery")).rejects.toMatchObject({
    code: "storage",
  });
  expect(values.get(journalKey("alex@example.com"))).toBe(broken);
});
