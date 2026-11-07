import { z } from 'zod';
import { splitGraphemes } from 'unicode-segmenter/grapheme';
import { coherentSchedule } from './schedule.ts';
import { messageSequenceSchema } from './chat.ts';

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
export const shareNoteSchema = z.object({ expectedVersion: z.number().int().min(1) }).strict();
export const scheduleNoteSchema = shareNoteSchema.extend({
  localDateTime: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  timeZone: z.string().min(1).max(100), offsetMinutes: z.number().int().min(-1439).max(1439),
  revealAt: z.iso.datetime(),
}).strict().refine(coherentSchedule, { message: 'SCHEDULE_TIME_INVALID', path: ['revealAt'] });
export type ShareNoteInput = z.infer<typeof shareNoteSchema>;
export type ScheduleNoteInput = z.infer<typeof scheduleNoteSchema>;
export type CreateNoteInput = z.infer<typeof createNoteSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;
export type ListNotesInput = z.infer<typeof listNotesSchema>;

const shareRequestSchema = z.object({ status: z.literal('PENDING'), requestedAt: z.iso.datetime() }).strict();
const common = {
  id: z.uuid(), visibility: z.enum(['PRIVATE', 'SCHEDULED', 'SHARED']), version: z.number().int().min(1),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
  revealAt: z.iso.datetime().nullable().default(null), discussionId: z.uuid().nullable().default(null),
  shareRequest: shareRequestSchema.nullable(),
};
// Author-only correlation with the durable mobile outbox. This is the original
// deposit Idempotency-Key, never a key for a subsequent edit or share request.
export const authorNoteCardSchema = z.object({ ...common, ownership: z.literal('AUTHOR'), operationId: z.uuid(), excerpt: z.string() }).strict();
export const partnerHiddenNoteCardSchema = z.object({ ...common, ownership: z.literal('PARTNER'),
  visibility: z.enum(['PRIVATE', 'SCHEDULED']), discussionId: z.null().default(null),
}).strict();
export const partnerSharedNoteCardSchema = z.object({ ...common, ownership: z.literal('PARTNER'),
  visibility: z.literal('SHARED'), discussionId: z.uuid(), excerpt: z.string(),
}).strict();
export const partnerNoteCardSchema = z.discriminatedUnion('visibility', [partnerHiddenNoteCardSchema, partnerSharedNoteCardSchema]);
export const noteCardSchema = z.union([authorNoteCardSchema, partnerNoteCardSchema]);
export const authorPrivateNoteSchema = authorNoteCardSchema.extend({ content: noteContentSchema }).strict();
export const partnerSharedNoteSchema = partnerSharedNoteCardSchema.extend({ content: noteContentSchema }).strict();
export const noteDetailSchema = z.union([authorPrivateNoteSchema, partnerSharedNoteSchema]);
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

export const noteResponseSchema = z.object({ ...envelope, note: noteDetailSchema }).strict();
export const discussionResponseSchema = z.object({ ...envelope, discussion: z.object({
  id: z.uuid(), noteId: z.uuid(), createdAt: z.iso.datetime(), openedAt: z.iso.datetime(), note: noteDetailSchema,
  state: z.literal('OPEN').default('OPEN'), lastSequence: messageSequenceSchema.default('0'),
}).strict() }).strict().refine(({ discussion, serverNow }) => discussion.note.visibility === 'SHARED'
  && discussion.note.id === discussion.noteId && discussion.note.discussionId === discussion.id
  && discussion.note.revealAt !== null && Date.parse(discussion.note.revealAt) === Date.parse(discussion.openedAt)
  && Date.parse(discussion.openedAt) <= Date.parse(serverNow), { message: 'DISCUSSION_UNAVAILABLE' });
export type NoteDetail = z.infer<typeof noteDetailSchema>;
export type NoteResponse = z.infer<typeof noteResponseSchema>;
export type DiscussionResponse = z.infer<typeof discussionResponseSchema>;
