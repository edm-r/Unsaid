import { type Actor } from "@/features/messages/model";

export type Photo = {
  id: string;
  file: string;
  width: number;
  height: number;
  webData?: string;
};
export type MemoryContent = {
  title: string;
  body: string;
  date: string | null;
  photos: Photo[];
};
export type Memory = MemoryContent & {
  id: string;
  author: Actor;
  createdAt: number;
  updatedAt: number;
  details: { author: Actor; body: string; updatedAt: number }[];
};
export type MemoryDraft = MemoryContent & {
  id: string;
  original: Memory | null;
  pendingPhotos: Photo[];
  pickerPending: boolean;
};
export type MemoriesData = {
  version: 1;
  memories: Memory[];
  draft: MemoryDraft | null;
};
export const emptyMemories = (): MemoriesData => ({
  version: 1,
  memories: [],
  draft: null,
});
export const memoryTitle = (m: Pick<MemoryContent, "title">) =>
  m.title.trim() || "Un moment à nous";
export const hasMoment = (m: MemoryContent) =>
  Boolean(m.body.trim() || m.date || m.photos.length);
export const dateValue = (date: string) =>
  new Date(`${date}T12:00:00`).getTime();
export const dateKey = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const memoryDate = (date: string) =>
  new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(dateValue(date));
export const validDate = (date: unknown) =>
  date === null ||
  (typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(dateValue(date)) &&
    dateKey(dateValue(date)) === date);
export const makeDraft = (
  id: string,
  original: Memory | null = null,
): MemoryDraft => ({
  id,
  original,
  title: original?.title ?? "",
  body: original?.body ?? "",
  date: original?.date ?? null,
  photos: original?.photos ?? [],
  pendingPhotos: [],
  pickerPending: false,
});
export const draftChanged = (d: MemoryDraft) =>
  d.title !== (d.original?.title ?? "") ||
  d.body !== (d.original?.body ?? "") ||
  d.date !== (d.original?.date ?? null) ||
  JSON.stringify(d.photos) !== JSON.stringify(d.original?.photos ?? []) ||
  d.pendingPhotos.length > 0;
export class MemoryError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function requireMemory(
  value: unknown,
  code: string,
  message: string,
): asserts value {
  if (!value) throw new MemoryError(code, message);
}
