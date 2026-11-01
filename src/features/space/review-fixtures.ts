import { emptyMessages, type MessagesData } from "@/features/messages/model";
import { emptyJournal, type JournalData } from "@/features/journal/model";
import { emptyMemories, type MemoriesData } from "@/features/memories/model";

export const spaceScenarios = [
  "space",
  "space-empty",
  "space-retry",
  "space-shared",
] as const;
export type SpaceScenario = (typeof spaceScenarios)[number];
/** Opt-in native review only; normal accounts start with their own empty data. */
export function spaceFixture(
  scenario: SpaceScenario,
  now = Date.now(),
): {
  messages: MessagesData;
  journal: JournalData;
  memories: MemoriesData;
  path: string;
} {
  const messages = emptyMessages();
  const journal = emptyJournal();
  const memories = emptyMemories();
  if (scenario === "space-shared") {
    journal.notes.push(
      {
        id: "own-old",
        author: "self",
        title: "Une page gardée",
        body: "Des mots écrits il y a quelques jours.",
        shared: true,
        createdAt: now - 172800000,
        updatedAt: now - 172800000,
        sharedAt: now - 2000,
        reactions: [],
      },
      {
        id: "own-new",
        author: "self",
        title: "Une nouvelle page",
        body: "Des mots écrits et partagés aujourd’hui.",
        shared: true,
        createdAt: now - 5000,
        updatedAt: now - 5000,
        sharedAt: now - 1000,
        reactions: [],
      },
    );
    memories.memories.push({
      id: "own-memory",
      author: "self",
      title: "Notre nouveau souvenir",
      body: "Un moment écrit à deux.",
      date: null,
      photos: [],
      details: [],
      createdAt: now,
      updatedAt: now,
    });
  }
  if (scenario === "space") {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const at = today.getTime();
    const message = {
      id: "revealed",
      author: "partner" as const,
      body: "J’aimerais que l’on prenne le temps de se retrouver.",
      createdAt: now - 86400000 * 2,
      updatedAt: now,
      status: "deposited" as const,
      plan: { kind: "manual" as const },
      revealedAt: now - 86400000,
      request: "none" as const,
    };
    messages.messages.push(
      message,
      {
        ...message,
        id: "waiting",
        body: "Ces mots restent invisibles.",
        createdAt: at + 3000,
        revealedAt: undefined,
      },
      {
        ...message,
        id: "request",
        author: "self",
        body: "Des mots qui prennent leur temps.",
        updatedAt: at + 2000,
        revealedAt: undefined,
        plan: { kind: "scheduled", at: now + 86400000, zone: "Europe/Paris" },
        request: "pending",
      },
    );
    messages.rooms.push({
      id: "space-room",
      messageId: "revealed",
      inviter: "partner",
      proposer: "partner",
      hours: 48,
      status: "active",
      startAt: now - 120000,
      endAt: now + 172800000,
      chat: [],
      drafts: { self: null, partner: null },
    });
    journal.notes.push({
      id: "shared-page",
      author: "partner",
      title: "Une page pour nous",
      body: "J’ai aimé prendre ce temps ensemble.",
      shared: true,
      createdAt: at + 1000,
      updatedAt: at + 1000,
      sharedAt: at + 1000,
      reactions: [],
    });
    memories.memories.push({
      id: "space-memory",
      author: "partner",
      title: "Notre balade",
      body: "Les petites rues, le soleil, nous deux.",
      date: null,
      photos: [],
      details: [],
      createdAt: at,
      updatedAt: at,
    });
  }
  return { messages, journal, memories, path: "/our-space" };
}
