export type Actor = "self" | "partner";
export type Plan =
  | { kind: "manual" }
  | { kind: "scheduled"; at: number; zone: string };
export type Message = {
  id: string;
  author: Actor;
  body?: string;
  createdAt: number;
  updatedAt: number;
  status: "draft" | "pending" | "deposited";
  plan: Plan;
  revealedAt?: number;
  request: "none" | "pending" | "declined" | "accepted";
};
export type Room = {
  id: string;
  messageId: string;
  inviter: Actor;
  proposer: Actor;
  hours: 24 | 48 | 168;
  status:
    | "pending"
    | "counter"
    | "active"
    | "closed"
    | "expired"
    | "declined"
    | "withdrawn";
  proposedAt?: number;
  startAt?: number;
  endAt?: number;
  closeRequestedBy?: Actor;
  closedReason?: "mutual" | "deadline";
  chat: { id: string; author: Actor; body: string; at: number }[];
  drafts: Record<Actor, { id: string; body: string } | null>;
};
export type MessagesData = {
  version: 1;
  nextId: number;
  messages: Message[];
  rooms: Room[];
};
export type Draft = {
  id: string;
  body: string;
  plan: Plan;
  savedBody: string;
  savedPlan: Plan;
  saved: boolean;
};
export interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}
export const emptyMessages = (): MessagesData => ({
  version: 1,
  nextId: 1,
  messages: [],
  rooms: [],
});
export const other = (actor: Actor): Actor =>
  actor === "self" ? "partner" : "self";
export const isRevealed = (m: Message) =>
  m.status === "deposited" && m.revealedAt !== undefined;
export function roomPhase(room: Room, now: number) {
  if (room.status !== "active") return room.status;
  if (now >= room.endAt!) return "closed";
  if (now < room.startAt!) return "scheduled";
  if (now < room.startAt! + 60_000) return "reading";
  return "open";
}
export class MessageError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function requireThat(
  condition: unknown,
  code: string,
  message: string,
): asserts condition {
  if (!condition) throw new MessageError(code, message);
}
