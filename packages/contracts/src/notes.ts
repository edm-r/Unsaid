import { z } from 'zod';
import { splitGraphemes } from 'unicode-segmenter/grapheme';

// Technical limits shared with the editor, not a limit inferred from Figma.
export const NOTE_CONTENT_MAX_LENGTH = 10_000;
export const NOTE_EXCERPT_MAX_GRAPHEMES = 160;
export function noteExcerpt(content: string): string {
  let result = '';
  let count = 0;
  for (const grapheme of splitGraphemes(content.trim().replace(/\s+/gu, ' '))) {
    if (count++ === NOTE_EXCERPT_MAX_GRAPHEMES) break;
    result += grapheme;
  }
  return result;
}
export const noteContentSchema = z.string().max(NOTE_CONTENT_MAX_LENGTH)
  .refine((value) => value.trim().length > 0 && !value.includes('\0'), { message: 'NOTE_CONTENT_INVALID' });
export const createNoteSchema = z.object({ content: noteContentSchema }).strict();
export const updateNoteSchema = z.object({ content: noteContentSchema, expectedVersion: z.number().int().min(1) }).strict();
export const listNotesSchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();
export type CreateNoteInput = z.infer<typeof createNoteSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;
export type ListNotesInput = z.infer<typeof listNotesSchema>;

const shareRequestSchema = z.object({ status: z.literal('PENDING'), requestedAt: z.iso.datetime() }).strict();
const common = {
  id: z.uuid(), visibility: z.literal('PRIVATE'), version: z.number().int().min(1),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), shareRequest: shareRequestSchema.nullable(),
};
// Author-only correlation with the durable mobile outbox. This is the original
// deposit Idempotency-Key, never a key for a subsequent edit or share request.
export const authorNoteCardSchema = z.object({ ...common, ownership: z.literal('AUTHOR'), operationId: z.uuid(), excerpt: z.string() }).strict();
export const partnerNoteCardSchema = z.object({ ...common, ownership: z.literal('PARTNER') }).strict();
export const noteCardSchema = z.discriminatedUnion('ownership', [authorNoteCardSchema, partnerNoteCardSchema]);
export const authorPrivateNoteSchema = authorNoteCardSchema.extend({ content: noteContentSchema }).strict();
const envelope = { coupleId: z.uuid(), version: z.number().int().min(0), serverNow: z.iso.datetime() };
export const notesPageSchema = z.object({ ...envelope, items: z.array(noteCardSchema), nextCursor: z.uuid().nullable() }).strict();
export const authorNoteResponseSchema = z.object({ ...envelope, note: authorPrivateNoteSchema }).strict();
export const noteCardResponseSchema = z.object({ ...envelope, note: noteCardSchema }).strict();
export type AuthorNoteCard = z.infer<typeof authorNoteCardSchema>;
export type PartnerNoteCard = z.infer<typeof partnerNoteCardSchema>;
export type NoteCard = z.infer<typeof noteCardSchema>;
export type AuthorPrivateNote = z.infer<typeof authorPrivateNoteSchema>;
export type NotesPage = z.infer<typeof notesPageSchema>;
export type AuthorNoteResponse = z.infer<typeof authorNoteResponseSchema>;
export type NoteCardResponse = z.infer<typeof noteCardResponseSchema>;
