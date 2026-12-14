import type { Server as HttpServer } from 'node:http';
import { Injectable, type BeforeApplicationShutdown } from '@nestjs/common';
import { Server, type Socket } from 'socket.io';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { coupleLifecycleChangedSchema, discussionLifecycleChangedSchema, messagesChangedSchema, type CoupleLifecycleChanged, type DiscussionLifecycleChanged, type MessagesChanged } from '@unsaid/contracts';
import { AuthService } from '../auth/auth.service.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { ConfigService } from '../config/config.service.js';
import { DatabaseService } from '../database/database.service.js';
import { transaction } from '../database/transactions.js';
import { requireNotesAccess } from '../notes/note-access.js';
import { RedisService } from '../queue/redis.service.js';
import { requireDiscussionAccess } from '../discussions/discussion-access.js';
import { RevocationService } from '../auth/revocation.service.js';
import { requireCoupleSession } from '../couples/couple-session.js';

const credential = z.object({ accessToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/), coupleId: z.uuid() }).strict();
export const notesChangedSchema = z.object({ coupleId: z.uuid(), version: z.number().int().nonnegative() }).strict();
type NotesChanged = z.infer<typeof notesChangedSchema>;
type Subscription = z.infer<typeof credential>;

/** Invalidation only. Private text, authors, operation IDs and tokens are never emitted. */
@Injectable()
export class NotesRealtimeService implements BeforeApplicationShutdown {
  private io?: Server;
  private subscriber?: Redis;
  private timer?: ReturnType<typeof setInterval>;
  private checking = false;
  private stopLifecycle?: () => void;
  private readonly subscriptions = new Map<Socket, Subscription>();
  constructor(private readonly auth: AuthService, private readonly rate: RateLimitService,
    private readonly database: DatabaseService, private readonly redis: RedisService, private readonly config: ConfigService,
    private readonly revocation: RevocationService) {}

  attach(http: HttpServer) {
    const io = this.io = new Server(http, { path: '/v1/realtime', transports: ['websocket'],
      maxHttpBufferSize: 4096, connectTimeout: 10_000, serveClient: false });
    io.use((socket, next) => {
      socket.conn.once('close', () => this.subscriptions.delete(socket));
      void (async () => {
        const parsed = credential.safeParse(socket.handshake.auth);
        // Do not retain credentials in an inspectable handshake or query string.
        socket.handshake.auth = {};
        if (!parsed.success || this.subscriptions.size >= 1024) throw Error('REALTIME_UNAVAILABLE');
        const actor = await this.auth.authenticate(parsed.data.accessToken);
        await this.rate.check('realtime', actor.sessionId, 30, 60);
        await transaction(this.database.client, (tx) => requireNotesAccess(tx, actor, parsed.data.coupleId, false));
        if (socket.conn.readyState !== 'open' || this.subscriptions.size >= 1024) throw Error('REALTIME_UNAVAILABLE');
        this.subscriptions.set(socket, parsed.data);
        next();
      })().catch(() => next(Error('REALTIME_UNAVAILABLE')));
    });
    io.on('connection', (socket) => {
      socket.on('disconnect', () => this.subscriptions.delete(socket));
      // A reconnect always asks the client for authoritative REST state, even
      // when Pub/Sub lost events during its own outage.
      void this.authorizedEmit(socket);
    });
    const subscriber = this.subscriber = this.redis.client.duplicate({ lazyConnect: true });
    const channel = `${this.config.values.queuePrefix}:notes-changed`;
    const chatChannel = `${this.config.values.queuePrefix}:messages-changed`;
    const lifecycleChannel = `${this.config.values.queuePrefix}:discussions-lifecycle`;
    const coupleChannel = `${this.config.values.queuePrefix}:couples-lifecycle`;
    this.stopLifecycle = this.revocation.onCoupleEnded(coupleId => {
      for (const [socket, subscription] of this.subscriptions) {
        if (subscription.coupleId === coupleId) void this.authorizedCoupleEnded(socket, { coupleId, state: 'ENDED' });
      }
    });
    subscriber.on('error', () => undefined);
    subscriber.on('ready', () => { void subscriber.subscribe(channel, chatChannel, lifecycleChannel, coupleChannel).catch(() => undefined); });
    subscriber.on('message', (receivedChannel, raw) => {
      if (![channel, chatChannel, lifecycleChannel, coupleChannel].includes(receivedChannel) || raw.length > 512) return;
      let decoded: unknown;
      try { decoded = JSON.parse(raw); } catch { return; }
      if (receivedChannel === coupleChannel) {
        const event = coupleLifecycleChangedSchema.safeParse(decoded);
        if (event.success) for (const [socket, subscription] of this.subscriptions) {
          if (subscription.coupleId === event.data.coupleId) void this.authorizedCoupleEnded(socket, event.data);
        }
        return;
      }
      if (receivedChannel === lifecycleChannel) {
        const event = discussionLifecycleChangedSchema.safeParse(decoded);
        if (event.success) for (const [socket, subscription] of this.subscriptions) {
          if (subscription.coupleId === event.data.coupleId) void this.authorizedLifecycleEmit(socket, event.data);
        }
        return;
      }
      if (receivedChannel === chatChannel) {
        const event = messagesChangedSchema.safeParse(decoded);
        if (event.success) for (const [socket, subscription] of this.subscriptions) {
          if (subscription.coupleId === event.data.coupleId) void this.authorizedChatEmit(socket, event.data);
        }
        return;
      }
      const event = notesChangedSchema.safeParse(decoded);
      if (!event.success) return;
      for (const [socket, subscription] of this.subscriptions) {
        if (subscription.coupleId === event.data.coupleId) void this.authorizedEmit(socket, event.data);
      }
    });
    void subscriber.connect().catch(() => undefined);
    // Expiry/revocation is checked even for an idle socket; every delivery also
    // rechecks under the same session/couple locks as the REST routes.
    this.timer = setInterval(() => {
      if (this.checking) return;
      this.checking = true;
      void Promise.allSettled([...this.subscriptions.keys()].map((socket) => this.authorizedEmit(socket)))
        .finally(() => { this.checking = false; });
    }, 30_000);
    this.timer.unref();
  }

  /** Ending access cannot be authorized by readyCouple. Only a still-valid
   * account session and the irreversible former-member act authorize this hint. */
  private async authorizedCoupleEnded(socket: Socket, event: CoupleLifecycleChanged) {
    const subscription = this.subscriptions.get(socket);
    if (!subscription || !socket.connected || subscription.coupleId !== event.coupleId) return;
    try {
      const actor = await this.auth.authenticate(subscription.accessToken);
      await transaction(this.database.client, async tx => {
        await requireCoupleSession(tx, actor);
        await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${event.coupleId}::uuid FOR SHARE`;
        const ended = await tx.coupleSeparation.findUnique({ where: { coupleId: event.coupleId } });
        if (!ended || ![ended.memberAId, ended.memberBId].includes(actor.userId)) throw Error('Former membership unavailable');
        if (socket.connected && this.subscriptions.get(socket) === subscription) socket.emit('couples:lifecycle', event);
      });
      this.subscriptions.delete(socket); socket.disconnect(true);
    } catch {
      // A forged/early hint never emits an ENDED state; ordinary periodic
      // authorization continues independently if no act has committed yet.
    }
  }

  private async authorizedLifecycleEmit(socket: Socket, event: DiscussionLifecycleChanged) {
    const subscription = this.subscriptions.get(socket);
    if (!subscription || !socket.connected) return;
    try {
      const actor = await this.auth.authenticate(subscription.accessToken);
      await transaction(this.database.client, async tx => {
        await requireNotesAccess(tx, actor, subscription.coupleId, false);
        const closure = await tx.discussionClosure.findUnique({ where: { discussionId: event.discussionId } });
        if (closure?.coupleId !== subscription.coupleId || !socket.connected || this.subscriptions.get(socket) !== subscription) return;
        socket.emit('discussions:lifecycle', { coupleId: subscription.coupleId, discussionId: event.discussionId });
      });
    } catch { /* A hint never grants access or resurrects a deleted thread. */ }
  }

  private async authorizedChatEmit(socket: Socket, event: MessagesChanged) {
    const subscription = this.subscriptions.get(socket);
    if (!subscription || !socket.connected) return;
    try {
      const actor = await this.auth.authenticate(subscription.accessToken);
      await transaction(this.database.client, async (tx) => {
        const { discussion } = await requireDiscussionAccess(tx, actor, subscription.coupleId, event.discussionId, false);
        if (!socket.connected || this.subscriptions.get(socket) !== subscription || BigInt(event.lastSequence) > discussion.lastSequence) return;
        socket.emit('messages:changed', { coupleId: subscription.coupleId, discussionId: discussion.id,
          lastSequence: discussion.lastSequence.toString() });
      });
    } catch {
      // A stale message event grants no access. The regular session/couple
      // authorizer still disconnects revoked subscriptions independently.
    }
  }

  private async authorizedEmit(socket: Socket, event?: NotesChanged) {
    const subscription = this.subscriptions.get(socket);
    if (!subscription) return;
    if (!socket.connected) { this.subscriptions.delete(socket); return; }
    try {
      const actor = await this.auth.authenticate(subscription.accessToken);
      await transaction(this.database.client, async (tx) => {
        const couple = await requireNotesAccess(tx, actor, subscription.coupleId, false);
        if (!socket.connected || this.subscriptions.get(socket) !== subscription) return;
        // Never trust Pub/Sub to invent a newer collection version.
        if (!event || event.version <= couple.notesVersion) socket.emit('notes:changed', {
          coupleId: subscription.coupleId, version: couple.notesVersion,
        });
      });
    } catch {
      this.subscriptions.delete(socket);
      socket.disconnect(true);
    }
  }

  async beforeApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.subscriber?.disconnect();
    this.stopLifecycle?.();
    this.subscriptions.clear();
    if (this.io) await new Promise<void>((resolve) => this.io!.close(() => resolve()));
  }
}
