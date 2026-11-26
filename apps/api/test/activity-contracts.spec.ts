import { randomUUID } from 'node:crypto';
import { activityPageSchema, activityOpenResponseSchema, notificationPreferencesSchema, registerPushDeviceSchema, updateNotificationPreferencesSchema } from '@unsaid/contracts';
import { pushSettings } from '../src/notifications/notifications-config.js';

describe('activity and push public boundaries', () => {
  it('accepts only generic activity metadata and rejects private/server fields', () => {
    const row = { id: randomUUID(), kind: 'NOTE_DEPOSITED', createdAt: new Date().toISOString(), readAt: null };
    const page = { items: [row], unreadCount: 1, revision: 1, nextCursor: null, serverNow: row.createdAt };
    expect(activityPageSchema.parse(page)).toEqual(page);
    for (const extra of [{ content: 'private' }, { token: 'secret' }, { authorUserId: randomUUID() }, { sourceKey: 'internal' }]) {
      expect(activityPageSchema.safeParse({ ...page, items: [{ ...row, ...extra }] }).success).toBe(false);
    }
  });
  it('never accepts an arbitrary URL or an unauthorized navigation target', () => {
    const base = { serverNow: new Date().toISOString() };
    expect(activityOpenResponseSchema.safeParse({ ...base, destination: { screen: 'CONNECTION' } }).success).toBe(true);
    for (const destination of [{ url: 'http://external.test' }, { screen: 'NOTE', noteId: randomUUID() }, { screen: 'DISCUSSION', discussionId: randomUUID() }]) {
      expect(activityOpenResponseSchema.safeParse({ ...base, destination }).success).toBe(false);
    }
  });
  it('requires genuine booleans, expected versions and a permission-consistent token', () => {
    expect(updateNotificationPreferencesSchema.parse({ pushEnabled: true, expectedVersion: 0 })).toEqual({ pushEnabled: true, expectedVersion: 0 });
    for (const value of [{ pushEnabled: 'true', expectedVersion: 0 }, { pushEnabled: false, expectedVersion: -1 }, { pushEnabled: true, category: 'chat', expectedVersion: 0 }]) {
      expect(updateNotificationPreferencesSchema.safeParse(value).success).toBe(false);
    }
    const registration = { platform: 'android', permission: 'GRANTED', token: 'ExpoPushToken[abcdefghijklmnop]' };
    expect(registerPushDeviceSchema.safeParse(registration).success).toBe(true);
    for (const change of [{ permission: 'DENIED' }, { token: null }, { token: 'https://other.test' }, { userId: randomUUID() }]) {
      expect(registerPushDeviceSchema.safeParse({ ...registration, ...change }).success).toBe(false);
    }
    expect(notificationPreferencesSchema.safeParse({ pushEnabled: false, version: 0, deliveryAvailable: false, serverNow: new Date().toISOString() }).success).toBe(true);
  });
  it('defaults delivery to unavailable and rejects malformed operator configuration without reading secrets', () => {
    expect(pushSettings({})).toEqual({ enabled: false, accessToken: undefined });
    expect(pushSettings({ UNSAID_PUSH_ENABLED: '1' }).enabled).toBe(true);
    expect(() => pushSettings({ UNSAID_PUSH_ENABLED: 'yes' })).toThrow('Invalid push configuration');
  });
});
