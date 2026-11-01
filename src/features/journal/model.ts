import { type Actor } from "@/features/messages/model";

export const reactions = ["heart", "tears", "hug", "sparkles"] as const;
export type Reaction = (typeof reactions)[number];
export type Note = {
  id: string;
  author: Actor;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  shared: boolean;
  sharedAt?: number;
  reactions: Reaction[];
};
export type JournalData = { version: 1; notes: Note[] };
export type Editor = {
  id: string;
  title: string;
  body: string;
  original: Note | null;
};
export const emptyJournal = (): JournalData => ({ version: 1, notes: [] });
export const noteTitle = (note: Pick<Note, "title">) =>
  note.title.trim() || "Une page pour toi";
export class JournalError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function requireJournal(
  value: unknown,
  code: string,
  message: string,
): asserts value {
  if (!value) throw new JournalError(code, message);
}
