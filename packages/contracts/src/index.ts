import { z } from 'zod';
import { countGraphemes, splitGraphemes } from 'unicode-segmenter/grapheme';
import type { SeparationSummary } from './separation.ts';
export * from './notes.ts';
export * from './schedule.ts';
export * from './chat.ts';
export * from './closure.ts';
export * from './separation.ts';
export * from './activity.ts';

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const otpCodeSchema = z.string().regex(/^\d{6}$/);
export const invitationCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/);
export const idempotencyKeySchema = z.uuid();
export const opaqueTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const nicknameSchema = z.string().max(240).transform((value) => value.normalize('NFC')).refine((value) => {
  if (!/^\p{L}[\p{L}\p{M}]*$/u.test(value)) return false;
  const length = countGraphemes(value);
  return length >= 1 && length <= 30;
}, { message: 'NICKNAME_INVALID' });

export function nicknameInitial(value: string): string {
  return splitGraphemes(value.normalize('NFC')).next().value ?? '';
}

export const requestOtpSchema = z.object({ email: emailSchema }).strict();
export const verifyOtpSchema = z.object({ code: otpCodeSchema }).strict();
export const refreshSessionSchema = z.object({ refreshToken: opaqueTokenSchema }).strict();
export const acceptInvitationSchema = z.object({ code: invitationCodeSchema }).strict();
export const setPartnerNicknameSchema = z.object({ coupleId: z.uuid(), nickname: nicknameSchema, expectedVersion: z.number().int().min(0) }).strict();
export const emptyBodySchema = z.object({}).strict();

export type RequestOtpInput = z.infer<typeof requestOtpSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
export type RefreshSessionInput = z.infer<typeof refreshSessionSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type SetPartnerNicknameInput = z.infer<typeof setPartnerNicknameSchema>;
export type Gate = 'INVITATION' | 'NICKNAME_REQUIRED' | 'WAITING_PARTNER_NICKNAME' | 'READY';
export type DeliveryState = 'QUEUED' | 'ACCEPTED' | 'FAILED' | 'CLOSED';

export interface Bootstrap {
  serverNow: string;
  version: number;
  self: { id: string; email: string };
  gate: Gate;
  invitation: { code: string } | null;
  /** Present only for a separated account without a current couple, at INVITATION. */
  separation?: SeparationSummary | null;
  couple: null | {
    id: string;
    status: 'PENDING_NICKNAMES' | 'ACTIVE';
    partner: { id: string };
    givenNickname: { value: string; version: number } | null;
    receivedNickname: { value: string } | null;
  };
}
export interface ChallengeResponse {
  challengeId: string;
  delivery: DeliveryState;
  expiresAt: string;
  resendAvailableAt: string;
  serverNow: string;
}
export type ChallengeStatus = ChallengeResponse;
export interface RefreshResponse {
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
  serverNow: string;
}
export interface VerifyResponse extends RefreshResponse { bootstrap: Bootstrap }
export type ApiErrorCode =
  | 'ACTIVITY_UNAVAILABLE' | 'PREFERENCE_VERSION_CONFLICT' | 'PUSH_DEVICE_UNAVAILABLE'
  | 'VALIDATION_ERROR' | 'OTP_INVALID_OR_EXPIRED' | 'SESSION_EXPIRED' | 'SESSION_REVOKED'
  | 'REFRESH_ALREADY_ROTATED' | 'IDEMPOTENCY_CONFLICT' | 'IDEMPOTENCY_KEY_EXPIRED'
  | 'NICKNAME_VERSION_CONFLICT' | 'ALREADY_LINKED' | 'SELF_INVITATION'
  | 'INVITATION_UNAVAILABLE' | 'COUPLE_NOT_READY' | 'COUPLE_ACCESS_REVOKED'
  | 'NOTE_NOT_SHAREABLE' | 'SCHEDULE_NOT_FUTURE' | 'SCHEDULE_TIME_INVALID' | 'DISCUSSION_UNAVAILABLE'
  | 'MESSAGE_UNAVAILABLE' | 'VOICE_UPLOAD_UNAVAILABLE' | 'VOICE_UPLOAD_CONFLICT' | 'VOICE_UPLOAD_INCOMPLETE'
  | 'VOICE_INVALID' | 'MEDIA_RANGE_INVALID'
  | 'NOTE_UNAVAILABLE' | 'NOTE_ACTION_FORBIDDEN' | 'NOTE_VERSION_CONFLICT' | 'NOTE_NOT_EDITABLE'
  | 'RATE_LIMITED' | 'SERVICE_UNAVAILABLE' | 'NOT_FOUND' | 'REQUEST_FAILED';
export interface ApiError {
  error: { code: ApiErrorCode; fields?: { field: string; rule: string }[]; retryAt?: string };
  requestId: string;
  serverNow: string;
}
