import { z } from 'zod';

export const activityKindSchema = z.enum(['INVITATION_ACCEPTED', 'NOTE_DEPOSITED', 'SHARE_REQUESTED', 'NOTE_REVEALED', 'MESSAGE_RECEIVED', 'CLOSURE_REQUESTED', 'COUPLE_ENDED']);
export const activitySchema = z.object({ id: z.uuid(), kind: activityKindSchema, createdAt: z.iso.datetime(), readAt: z.iso.datetime().nullable() }).strict();
export const listActivitySchema = z.object({ cursor: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }).strict();
export const activityPageSchema = z.object({ items: z.array(activitySchema), unreadCount: z.number().int().nonnegative(), revision: z.number().int().nonnegative(), nextCursor: z.uuid().nullable(), serverNow: z.iso.datetime() }).strict();
export const activityReadResponseSchema = z.object({ activity: activitySchema, revision: z.number().int().nonnegative(), serverNow: z.iso.datetime() }).strict();
export const activityDestinationSchema = z.discriminatedUnion('screen', [
  z.object({ screen: z.literal('CONNECTION') }).strict(),
  z.object({ screen: z.literal('SPACE'), coupleId: z.uuid() }).strict(),
  z.object({ screen: z.literal('DISCUSSION'), coupleId: z.uuid(), discussionId: z.uuid() }).strict(),
]);
export const activityOpenResponseSchema = z.object({ destination: activityDestinationSchema, serverNow: z.iso.datetime() }).strict();
export const notificationPreferencesSchema = z.object({ pushEnabled: z.boolean(), version: z.number().int().nonnegative(), deliveryAvailable: z.boolean(), serverNow: z.iso.datetime() }).strict();
export const updateNotificationPreferencesSchema = z.object({ pushEnabled: z.boolean(), expectedVersion: z.number().int().min(0) }).strict();
export const pushPermissionSchema = z.enum(['GRANTED', 'DENIED', 'UNDETERMINED']);
export const expoPushTokenSchema = z.string().min(20).max(256).regex(/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/);
export const registerPushDeviceSchema = z.object({ platform: z.enum(['ios', 'android']), permission: pushPermissionSchema, token: expoPushTokenSchema.nullable() }).strict()
  .refine(value => value.permission === 'GRANTED' ? value.token !== null : value.token === null);
export const pushDeviceResponseSchema = z.object({ installationId: z.uuid(), registered: z.boolean(), permission: pushPermissionSchema, version: z.number().int().nonnegative(), serverNow: z.iso.datetime() }).strict();
export type ActivityKind = z.infer<typeof activityKindSchema>;
export type Activity = z.infer<typeof activitySchema>;
export type ListActivityInput = z.infer<typeof listActivitySchema>;
export type ActivityPage = z.infer<typeof activityPageSchema>;
export type ActivityReadResponse = z.infer<typeof activityReadResponseSchema>;
export type ActivityDestination = z.infer<typeof activityDestinationSchema>;
export type ActivityOpenResponse = z.infer<typeof activityOpenResponseSchema>;
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export type UpdateNotificationPreferencesInput = z.infer<typeof updateNotificationPreferencesSchema>;
export type RegisterPushDeviceInput = z.infer<typeof registerPushDeviceSchema>;
export type PushDeviceResponse = z.infer<typeof pushDeviceResponseSchema>;
