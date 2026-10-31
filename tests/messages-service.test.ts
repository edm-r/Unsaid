import {
  createMessagesService,
  messagesKey,
} from "@/features/messages/service";
import { roomPhase, type Storage } from "@/features/messages/model";

function setup() {
  const values = new Map<string, string>();
  const store: Storage = {
    getItem: async (k) => values.get(k) ?? null,
    setItem: async (k, v) => {
      values.set(k, v);
    },
  };
  let now = Date.UTC(2026, 9, 31, 12);
  let failDeposit: "before" | "after" | undefined;
  let failSend: "before" | "after" | undefined;
  const self = createMessagesService(store, "alex@example.com", {
    now: () => now,
    fault: (op, stage) => {
      if (op === "deposit" && stage === failDeposit) {
        failDeposit = undefined;
        throw Error("network");
      }
      if (op === "send" && stage === failSend) {
        failSend = undefined;
        throw Error("network");
      }
    },
  });
  const partner = createMessagesService(store, "alex@example.com", {
    actor: "partner",
    now: () => now,
  });
  return {
    self,
    partner,
    store,
    values,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    faultDeposit: (stage: "before" | "after") => {
      failDeposit = stage;
    },
    faultSend: (stage: "before" | "after") => {
      failSend = stage;
    },
  };
}
const manual = { kind: "manual" as const };
async function openRoom(s: ReturnType<typeof setup>) {
  await s.partner.deposit("original", "Des mots intacts", manual);
  await s.partner.reveal("original");
  const id = await s.self.invite("original", 48);
  await s.partner.respond(id, "accept");
  return id;
}
it("persists independent drafts, discards no other message, and isolates accounts", async () => {
  const s = setup();
  await s.self.saveDraft("a", "Premier", manual);
  await s.self.saveDraft("b", "Second", manual);
  await s.self.deleteDraft("a");
  expect((await s.self.snapshot()).messages.map((m) => m.body)).toEqual([
    "Second",
  ]);
  expect((await s.partner.snapshot()).messages).toEqual([]);
  expect(
    (await createMessagesService(s.store, "different@example.com").snapshot())
      .messages,
  ).toEqual([]);
  expect(
    (await createMessagesService(s.store, "alex@example.com").snapshot())
      .messages[0].body,
  ).toBe("Second");
});
it("never exposes unrevealed text to the recipient, including after a read request", async () => {
  const s = setup();
  await s.partner.deposit("a", "Secret privé", manual);
  await s.partner.deposit("b", "Autre secret", manual);
  await s.self.requestRead("a");
  expect(JSON.stringify(await s.self.snapshot())).not.toContain("Secret privé");
  expect(
    (await s.partner.snapshot()).messages.find((m) => m.id === "b")?.request,
  ).toBe("none");
  await s.partner.answerRead("a", false);
  await expect(s.self.requestRead("a")).rejects.toMatchObject({
    code: "requested",
  });
  expect((await s.self.snapshot()).messages[0].body).toBeUndefined();
  await s.partner.reveal("a");
  expect((await s.self.snapshot()).messages[0].body).toBe("Secret privé");
});
it("seals content and schedule, allows only the author to accept early reading, then reveals once", async () => {
  const s = setup();
  const plan = {
    kind: "scheduled" as const,
    at: s.now() + 86400000,
    zone: "Europe/Paris",
  };
  await s.self.deposit("a", "Intact", plan);
  await expect(s.self.saveDraft("a", "Modified", manual)).rejects.toMatchObject(
    { code: "immutable" },
  );
  await expect(s.self.deleteDraft("a")).rejects.toMatchObject({
    code: "immutable",
  });
  await expect(s.self.reveal("a")).rejects.toMatchObject({ code: "sealed" });
  await s.partner.requestRead("a");
  await s.self.answerRead("a", true);
  const first = (await s.self.snapshot()).messages[0].revealedAt;
  s.advance(200000000);
  expect((await s.partner.snapshot()).messages[0]).toMatchObject({
    body: "Intact",
    plan,
    revealedAt: first,
  });
});
it("rejects empty text and past dates; reveals at the stored instant even after restart", async () => {
  const s = setup();
  await expect(s.self.deposit("a", "  ", manual)).rejects.toMatchObject({
    code: "empty",
  });
  await expect(
    s.self.deposit("a", "Texte", {
      kind: "scheduled",
      at: s.now() - 1,
      zone: "Europe/Paris",
    }),
  ).rejects.toMatchObject({ code: "past" });
  const at = s.now() + 1000;
  await s.partner.deposit("a", "À lire", {
    kind: "scheduled",
    at,
    zone: "Europe/Paris",
  });
  s.advance(1000);
  expect((await s.self.snapshot()).messages[0]).toMatchObject({
    body: "À lire",
    revealedAt: at,
  });
});
it.each(["before", "after"] as const)(
  "recovers an uncertain deposit %s commit with a durable ID and no duplicate",
  async (stage) => {
    const s = setup();
    s.faultDeposit(stage);
    await expect(s.self.deposit("a", "Mes mots", manual)).rejects.toMatchObject(
      { code: "unknown" },
    );
    if (stage === "before")
      await expect(
        s.self.saveDraft("a", "Autre", manual),
      ).rejects.toMatchObject({ code: "immutable" });
    const restarted = createMessagesService(s.store, "alex@example.com", {
      now: s.now,
    });
    await restarted.verifyDeposit("a");
    await restarted.verifyDeposit("a");
    expect((await restarted.snapshot()).messages).toHaveLength(1);
    expect((await restarted.snapshot()).messages[0]).toMatchObject({
      body: "Mes mots",
      status: "deposited",
    });
  },
);
it("requires two participants, shares a real 60-second pause and includes it in the duration", async () => {
  const s = setup();
  await s.partner.deposit("a", "Révélé", manual);
  await expect(s.self.invite("a", 24)).rejects.toMatchObject({
    code: "locked",
  });
  await s.partner.reveal("a");
  const id = await s.self.invite("a", 24);
  await expect(s.self.respond(id, "accept")).rejects.toMatchObject({
    code: "agreement",
  });
  await s.partner.respond(id, "accept");
  let r = (await s.self.snapshot()).rooms[0];
  expect(r.endAt! - r.startAt!).toBe(86400000);
  expect(roomPhase(r, s.now())).toBe("reading");
  await expect(s.self.send(id, "x", "trop tôt")).rejects.toMatchObject({
    code: "closed",
  });
  s.advance(59999);
  await expect(s.self.send(id, "x", "trop tôt")).rejects.toThrow();
  s.advance(1);
  await s.self.send(id, "x", "Maintenant");
  r = (await s.self.snapshot()).rooms[0];
  expect(r.chat).toHaveLength(1);
});
it("does not start a counterproposal without agreement; expires old links", async () => {
  const s = setup();
  await s.partner.deposit("a", "Révélé", manual);
  await s.partner.reveal("a");
  const id = await s.self.invite("a", 48);
  await s.partner.respond(id, "later", s.now() + 1000);
  await expect(s.partner.respond(id, "accept")).rejects.toMatchObject({
    code: "agreement",
  });
  s.advance(1000);
  await expect(s.self.respond(id, "accept")).rejects.toMatchObject({
    code: "expired",
  });
  expect((await s.self.snapshot()).rooms[0].status).toBe("expired");
  expect((await s.self.snapshot()).messages[0].body).toBe("Révélé");
});
it("opens an agreed later time only at its start, followed by the same pause", async () => {
  const s = setup();
  await s.partner.deposit("a", "Révélé", manual);
  await s.partner.reveal("a");
  const id = await s.self.invite("a", 168);
  await s.partner.respond(id, "later", s.now() + 1000);
  await s.self.respond(id, "accept");
  const r = (await s.self.snapshot()).rooms[0];
  expect(roomPhase(r, s.now())).toBe("scheduled");
  s.advance(1000);
  expect(roomPhase(r, s.now())).toBe("reading");
  s.advance(60000);
  expect(roomPhase(r, s.now())).toBe("open");
});
it.each(["before", "after"] as const)(
  "preserves a failed send %s commit and retries exactly once",
  async (stage) => {
    const s = setup();
    const id = await openRoom(s);
    s.advance(60000);
    await s.self.saveChatDraft(id, "Un seul message", "client-a");
    s.faultSend(stage);
    await expect(
      s.self.send(id, "client-a", "Un seul message"),
    ).rejects.toThrow();
    await s.self.send(id, "client-a", "Un seul message");
    await s.self.send(id, "client-a", "Un seul message");
    const r = (await s.self.snapshot()).rooms[0];
    expect(r.chat).toHaveLength(1);
    expect(r.drafts.self).toBeNull();
  },
);
it("erases both drafts and messages on mutual closure and prevents stale links from restoring them", async () => {
  const s = setup();
  const id = await openRoom(s);
  s.advance(60000);
  await s.self.send(id, "a", "Éphémère");
  await s.partner.saveChatDraft(id, "Privé", "b");
  expect((await s.self.snapshot()).rooms[0].drafts.partner).toBeNull();
  await s.self.close(id, "propose");
  await expect(s.self.close(id, "accept")).rejects.toMatchObject({
    code: "agreement",
  });
  await s.partner.close(id, "keep");
  await s.self.close(id, "propose");
  await s.partner.close(id, "accept");
  const raw = s.values.get(messagesKey("alex@example.com"))!;
  expect(raw).not.toContain("Éphémère");
  expect(raw).not.toContain("Privé");
  expect(raw).toContain("Des mots intacts");
  await expect(s.self.send(id, "a", "Éphémère")).rejects.toMatchObject({
    code: "closed",
  });
  expect((await s.self.snapshot()).rooms[0]).toMatchObject({
    status: "closed",
    chat: [],
    drafts: { self: null, partner: null },
  });
});
it("erases drafts at the deadline before allowing a delayed retry", async () => {
  const s = setup();
  const id = await openRoom(s);
  s.advance(60000);
  await s.self.saveChatDraft(id, "Ne pas restaurer", "retry");
  s.advance(48 * 3600000);
  await expect(
    s.self.send(id, "retry", "Ne pas restaurer"),
  ).rejects.toMatchObject({ code: "closed" });
  expect(s.values.get(messagesKey("alex@example.com"))).not.toContain(
    "Ne pas restaurer",
  );
});
it("serializes competing operations without losing either draft", async () => {
  const s = setup();
  await Promise.all([
    s.self.saveDraft("a", "A", manual),
    s.partner.saveDraft("b", "B", manual),
  ]);
  expect((await s.self.snapshot()).messages).toHaveLength(1);
  expect((await s.partner.snapshot()).messages[0].body).toBe("B");
});
