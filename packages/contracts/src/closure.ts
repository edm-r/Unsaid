import { z } from 'zod';

/** Version of the explicit two-person agreement, including the origin note. */
export const CLOSURE_CONSENT_VERSION = 1;
export const confirmClosureSchema = z.object({
  consentVersion: z.literal(CLOSURE_CONSENT_VERSION),
  confirmDeletion: z.literal(true),
}).strict();

export const closureStateSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('OPEN'), consentVersion: z.literal(CLOSURE_CONSENT_VERSION) }).strict(),
  z.object({ state: z.literal('PENDING'), consentVersion: z.literal(CLOSURE_CONSENT_VERSION),
    requestedAt: z.iso.datetime(), ownConsent: z.boolean() }).strict(),
  z.object({ state: z.literal('DELETED'), consentVersion: z.literal(CLOSURE_CONSENT_VERSION) }).strict(),
]);
export const closureResponseSchema = z.object({
  coupleId: z.uuid(), discussionId: z.uuid(), serverNow: z.iso.datetime(), closure: closureStateSchema,
}).strict();

/** A content-free hint. REST reauthorizes and supplies the current lifecycle state. */
export const discussionLifecycleChangedSchema = z.object({ coupleId: z.uuid(), discussionId: z.uuid() }).strict();
export type ConfirmClosureInput = z.infer<typeof confirmClosureSchema>;
export type ClosureState = z.infer<typeof closureStateSchema>;
export type ClosureResponse = z.infer<typeof closureResponseSchema>;
export type DiscussionLifecycleChanged = z.infer<typeof discussionLifecycleChangedSchema>;
