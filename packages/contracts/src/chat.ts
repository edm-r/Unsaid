import { z } from 'zod';

export const CHAT_TEXT_MAX_LENGTH = 10_000;
export const VOICE_CHUNK_BYTES = 262_144;
export const VOICE_MAX_BYTES = 5 * 1024 * 1024;
export const VOICE_MAX_DURATION_MS = 15 * 60 * 1000;
const MAX_SEQUENCE = 9_223_372_036_854_775_807n;
export const messageSequenceSchema = z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/)
  .refine((value) => /^(?:0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= MAX_SEQUENCE);
export const chatTextSchema = z.string().max(CHAT_TEXT_MAX_LENGTH)
  .refine((value) => value.trim().length > 0 && !value.includes('\0'));
export const sendTextSchema = z.object({ kind: z.literal('TEXT'), content: chatTextSchema }).strict();
export const listMessagesSchema = z.object({
  before: messageSequenceSchema.optional(), after: messageSequenceSchema.optional(),
  through: messageSequenceSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
}).strict().refine((input) => !(input.before !== undefined && input.after !== undefined))
  .refine((input) => input.before !== '0' && (input.through === undefined || input.after !== undefined));
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const voiceMetadata = {
  contentType: z.literal('audio/ogg'), codec: z.literal('opus'), channels: z.literal(1),
  byteSize: z.number().int().min(1).max(VOICE_MAX_BYTES),
  durationMs: z.number().int().min(1).max(VOICE_MAX_DURATION_MS), sha256,
};
export const voiceDescriptorSchema = z.object({ id: z.uuid(), ...voiceMetadata }).strict();
export const voiceUploadManifestSchema = z.object({
  ...voiceMetadata,
  chunks: z.array(z.object({ index: z.number().int().min(0).max(19),
    byteSize: z.number().int().min(1).max(VOICE_CHUNK_BYTES), sha256 }).strict()).min(1).max(20),
}).strict().refine((input) => input.chunks.length === Math.ceil(input.byteSize / VOICE_CHUNK_BYTES)
  && input.chunks.every((chunk, index) => chunk.index === index
    && chunk.byteSize === Math.min(VOICE_CHUNK_BYTES, input.byteSize - index * VOICE_CHUNK_BYTES)));
const common = { id: z.uuid(), discussionId: z.uuid(), authorUserId: z.uuid(),
  sequence: messageSequenceSchema.refine((value) => value !== '0'), createdAt: z.iso.datetime() };
const text = { ...common, kind: z.literal('TEXT'), content: chatTextSchema };
const voice = { ...common, kind: z.literal('VOICE'), voice: voiceDescriptorSchema };
export const chatMessageSchema = z.union([
  z.object({ ...text, ownership: z.literal('AUTHOR'), operationId: z.uuid() }).strict(),
  z.object({ ...text, ownership: z.literal('PARTNER') }).strict(),
  z.object({ ...voice, ownership: z.literal('AUTHOR'), operationId: z.uuid() }).strict(),
  z.object({ ...voice, ownership: z.literal('PARTNER') }).strict(),
]);
const envelope = { coupleId: z.uuid(), discussionId: z.uuid(), serverNow: z.iso.datetime(), lastSequence: messageSequenceSchema };
export const messageResponseSchema = z.object({ ...envelope, message: chatMessageSchema }).strict()
  .refine((value) => value.message.discussionId === value.discussionId);
export const messagesPageSchema = z.object({ ...envelope, items: z.array(chatMessageSchema),
  nextBefore: messageSequenceSchema.nullable(), nextAfter: messageSequenceSchema.nullable(), hasMore: z.boolean() }).strict().refine((value) => {
  try {
    return !(value.nextBefore && value.nextAfter) && value.hasMore === Boolean(value.nextBefore || value.nextAfter)
      && value.items.every((item, index) => item.discussionId === value.discussionId
        && BigInt(item.sequence) <= BigInt(value.lastSequence) && (index === 0 || BigInt(value.items[index - 1]!.sequence) < BigInt(item.sequence)))
      && (!value.nextBefore || value.nextBefore === value.items[0]?.sequence)
      && (!value.nextAfter || value.nextAfter === value.items.at(-1)?.sequence);
  } catch { return false; }
});
export const voiceUploadResponseSchema = z.object({ ...envelope, upload: z.object({
  id: z.uuid(), operationId: z.uuid(), status: z.enum(['UPLOADING', 'FINALIZING', 'ACCEPTED']),
  missingChunks: z.array(z.number().int().min(0).max(19)), message: chatMessageSchema.nullable(),
}).strict() }).strict().refine((value) => value.upload.status === 'ACCEPTED'
  ? value.upload.message?.ownership === 'AUTHOR' && value.upload.message.operationId === value.upload.operationId
    && value.upload.message.discussionId === value.discussionId && value.upload.message.kind === 'VOICE'
  : value.upload.message === null);
export const messagesChangedSchema = z.object({ coupleId: z.uuid(), discussionId: z.uuid(),
  lastSequence: messageSequenceSchema }).strict();
export type SendTextInput = z.infer<typeof sendTextSchema>;
export type ListMessagesInput = z.infer<typeof listMessagesSchema>;
export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type MessageResponse = z.infer<typeof messageResponseSchema>;
export type MessagesPage = z.infer<typeof messagesPageSchema>;
export type VoiceUploadManifest = z.infer<typeof voiceUploadManifestSchema>;
export type VoiceUploadResponse = z.infer<typeof voiceUploadResponseSchema>;
export type VoiceDescriptor = z.infer<typeof voiceDescriptorSchema>;
export type MessagesChanged = z.infer<typeof messagesChangedSchema>;
