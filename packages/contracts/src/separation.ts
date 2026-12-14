import { z } from 'zod';
import type { Bootstrap } from './index.ts';

/** One explicit agreement to delete the entire former space, including private notes. */
export const SEPARATION_CONSENT_VERSION = 1;
export const confirmSeparationSchema = z.object({
  consentVersion: z.literal(SEPARATION_CONSENT_VERSION),
  confirmSeparation: z.literal(true),
}).strict();

/** Account-level context for the new-cycle screen; never contains former content. */
export const separationSummarySchema = z.object({
  coupleId: z.uuid(),
  endedAt: z.iso.datetime(),
}).strict();

export const coupleSeparationStateSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('LINKED'),
    consentVersion: z.literal(SEPARATION_CONSENT_VERSION),
  }).strict(),
  z.object({
    state: z.literal('ENDED'),
    consentVersion: z.literal(SEPARATION_CONSENT_VERSION),
    endedAt: z.iso.datetime(),
  }).strict(),
]);

/** A hint only: the receiving account must fetch its current authorized bootstrap. */
export const coupleLifecycleChangedSchema = z.object({
  coupleId: z.uuid(),
  state: z.literal('ENDED'),
}).strict();

export type ConfirmSeparationInput = z.infer<typeof confirmSeparationSchema>;
export type SeparationSummary = z.infer<typeof separationSummarySchema>;
export type CoupleSeparationState = z.infer<typeof coupleSeparationStateSchema>;
export type CoupleLifecycleChanged = z.infer<typeof coupleLifecycleChangedSchema>;

export interface CoupleSeparationResponse {
  coupleId: string;
  serverNow: string;
  separation: CoupleSeparationState;
  /** Always read afresh, including when replaying an old command after a new link. */
  bootstrap: Bootstrap;
}

/** Validate the complete response before any irreversible local cleanup. */
export const coupleSeparationResponseSchema: z.ZodType<CoupleSeparationResponse> = z.object({
  coupleId: z.uuid(), serverNow: z.iso.datetime(), separation: coupleSeparationStateSchema,
  bootstrap: z.object({
    serverNow: z.iso.datetime(), version: z.number().int().nonnegative(),
    self: z.object({ id: z.uuid(), email: z.email().max(254) }).strict(),
    gate: z.enum(['INVITATION', 'NICKNAME_REQUIRED', 'WAITING_PARTNER_NICKNAME', 'READY']),
    invitation: z.object({ code: z.string().regex(/^[A-Z0-9]{6}$/) }).strict().nullable(),
    separation: separationSummarySchema.nullable().optional(),
    couple: z.object({
      id: z.uuid(), status: z.enum(['PENDING_NICKNAMES', 'ACTIVE']),
      partner: z.object({ id: z.uuid() }).strict(),
      givenNickname: z.object({ value: z.string().min(1).max(240), version: z.number().int().positive() }).strict().nullable(),
      receivedNickname: z.object({ value: z.string().min(1).max(240) }).strict().nullable(),
    }).strict().nullable(),
  }).strict(),
}).strict().superRefine((value, context) => {
  const bootstrap = value.bootstrap;
  if (bootstrap.gate === 'INVITATION' ? bootstrap.couple !== null : bootstrap.couple === null || bootstrap.invitation !== null)
    context.addIssue({ code: 'custom', message: 'Inconsistent relationship gate' });
  if (value.separation.state === 'ENDED' ? bootstrap.couple?.id === value.coupleId : bootstrap.couple?.id !== value.coupleId)
    context.addIssue({ code: 'custom', message: 'Inconsistent separation state' });
  if (bootstrap.separation && (bootstrap.gate !== 'INVITATION' || bootstrap.couple !== null))
    context.addIssue({ code: 'custom', message: 'Invalid separation context' });
  const couple = bootstrap.couple;
  if (couple) {
    const validGate = bootstrap.gate === 'READY'
      ? couple.status === 'ACTIVE' && !!couple.givenNickname && !!couple.receivedNickname
      : couple.status === 'PENDING_NICKNAMES' && (bootstrap.gate === 'NICKNAME_REQUIRED'
        ? couple.givenNickname === null
        : bootstrap.gate === 'WAITING_PARTNER_NICKNAME' && !!couple.givenNickname && couple.receivedNickname === null);
    if (!validGate || couple.partner.id === bootstrap.self.id)
      context.addIssue({ code: 'custom', message: 'Inconsistent relationship identity or readiness' });
  }
});
