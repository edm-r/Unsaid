import { type MessagesData, type Message, type Room } from "./model";
const original =
  "Quand notre appel a été écourté, je me suis senti loin de toi. J’avais besoin d’un peu plus de temps ensemble.";
export const reviewScenarios = [
  "received",
  "author",
  "invitation",
  "counter",
  "reading",
  "conversation",
  "closure",
  "deadline",
  "scheduled",
  "expired",
  "uncertain",
] as const;
export type ReviewScenario = (typeof reviewScenarios)[number];
/** Deterministic test fixtures, only loaded through the opt-in E2E build entry point. */
export function reviewFixture(
  scenario: ReviewScenario,
  now = Date.now(),
): { data: MessagesData; path: string } {
  const message: Message = {
    id: "original",
    author: "partner",
    body: original,
    createdAt: now - 86400000,
    updatedAt: now - 86400000,
    status: "deposited",
    plan: { kind: "manual" },
    revealedAt: now - 600000,
    request: "none",
  };
  const data: MessagesData = {
    version: 1,
    nextId: 10,
    messages: [message],
    rooms: [],
  };
  if (scenario === "received") {
    data.messages.unshift(
      {
        ...message,
        id: "scheduled",
        plan: { kind: "scheduled", at: now + 86400000, zone: "Europe/Paris" },
        revealedAt: undefined,
        updatedAt: now,
      },
      {
        ...message,
        id: "manual",
        revealedAt: undefined,
        updatedAt: now - 1000,
      },
    );
    return { data, path: "/space" };
  }
  if (scenario === "author") {
    message.author = "self";
    delete message.revealedAt;
    message.request = "pending";
    message.plan = {
      kind: "scheduled",
      at: now + 86400000,
      zone: "Europe/Paris",
    };
    return { data, path: "/message/original" };
  }
  if (scenario === "uncertain") {
    message.author = "self";
    message.status = "pending";
    delete message.revealedAt;
    return { data, path: "/space" };
  }
  const room: Room = {
    id: "room-1",
    messageId: message.id,
    inviter: "self",
    proposer: "self",
    hours: 48,
    status: "active",
    startAt: now - 120000,
    endAt: now + 48 * 3600000 - 120000,
    chat: [],
    drafts: { self: null, partner: null },
  };
  data.rooms.push(room);
  if (scenario === "invitation") {
    message.author = "self";
    room.inviter = "partner";
    room.proposer = "partner";
    room.status = "pending";
    return { data, path: "/message/original" };
  }
  if (scenario === "counter") {
    room.status = "counter";
    room.proposer = "partner";
    room.proposedAt = now + 86400000;
    return { data, path: "/message/original" };
  }
  if (scenario === "reading") room.startAt = now;
  if (scenario === "scheduled") {
    room.startAt = now + 5000;
    room.endAt = room.startAt + 48 * 3600000;
  }
  if (scenario === "expired") {
    room.status = "counter";
    room.proposer = "partner";
    room.proposedAt = now - 1000;
  }
  if (["conversation", "closure", "deadline"].includes(scenario))
    room.chat = [
      {
        id: "sam-1",
        author: "partner",
        body: "J’aimerais comprendre ce qui t’a manqué.",
        at: now - 60000,
      },
      {
        id: "me-1",
        author: "self",
        body: "J’avais surtout besoin de sentir que tu étais là.",
        at: now - 30000,
      },
    ];
  if (scenario === "closure") room.closeRequestedBy = "partner";
  if (scenario === "deadline") room.endAt = now + 5000;
  return { data, path: "/conversation/room-1" };
}
