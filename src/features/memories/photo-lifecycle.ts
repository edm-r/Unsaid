import { type MemoriesData, type Photo } from "./model";
import { removePhotos } from "./photos";
const referenced = (data: MemoriesData): Photo[] => [
  ...data.memories.flatMap((m) => m.photos),
  ...(data.draft?.photos ?? []),
  ...(data.draft?.pendingPhotos ?? []),
  ...(data.draft?.original?.photos ?? []),
];
export function releaseUnusedPhotos(before: MemoriesData, after: MemoriesData) {
  const used = new Set(referenced(after).map((p) => p.file));
  const unused = referenced(before).filter((p) => !used.has(p.file));
  if (unused.length) removePhotos(unused);
}
