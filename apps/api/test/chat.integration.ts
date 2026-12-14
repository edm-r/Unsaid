import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';
import { messageResponseSchema, messagesPageSchema } from '@unsaid/contracts';
import { chatFixture } from './chat-fixture.js';
import { ChatWorker } from '../src/discussions/chat-worker.js';

describe('durable chat via real PostgreSQL/Redis and restricted HTTP services on AWS', () => {
  let f: Awaited<ReturnType<typeof chatFixture>>;
  beforeAll(async () => { f = await chatFixture(); });
  afterAll(async () => { if (f) await f.close(); });
  it('accepts concurrent retry keys once, preserves text, and excludes partner operation IDs', async () => {
    const p = await f.pair(); const operationId = randomUUID(); const content = '  Unicode 👨‍👩‍👧‍👦\n exact  ';
    const responses = await Promise.all(Array.from({ length: 6 }, () => f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content }, operationId).expect(201)));
    const accepted = messageResponseSchema.parse(responses[0]!.body);
    expect(responses.every((response) => response.body.message.id === accepted.message.id)).toBe(true);
    expect(accepted.message).toMatchObject({ kind: 'TEXT', content, sequence: '1', operationId });
    expect(await f.db.client.chatMessage.count({ where: { discussionId: p.discussionId } })).toBe(1);
    expect(await f.db.client.messageCreationReceipt.count({ where: { authorUserId: p.a.userId, operationId } })).toBe(1);
    const partner = messagesPageSchema.parse((await f.http(p.b, 'get', `${p.path}/messages`).expect(200)).body);
    expect(partner.items[0]).toMatchObject({ ownership: 'PARTNER', content }); expect(partner.items[0]).not.toHaveProperty('operationId');
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'different' }, operationId).expect(409);
    const other = await f.discussion(p.a, p.coupleId);
    await f.http(p.a, 'post', `/v1/couples/${p.coupleId}/discussions/${other.id}/messages`, { kind: 'TEXT', content }, operationId).expect(409);
  });
  it('orders accepted concurrent sends on the server and paginates without skips at a fixed reconnect watermark', async () => {
    const p = await f.pair();
    await Promise.all(Array.from({ length: 8 }, (_, index) => f.http(index % 2 ? p.a : p.b, 'post', `${p.path}/messages`, { kind: 'TEXT', content: `message-${index}` }).expect(201)));
    const newest = messagesPageSchema.parse((await f.http(p.a, 'get', `${p.path}/messages?limit=3`).expect(200)).body);
    expect(newest.items.map((item) => item.sequence)).toEqual(['6', '7', '8']); expect(newest.nextBefore).toBe('6');
    const older = messagesPageSchema.parse((await f.http(p.a, 'get', `${p.path}/messages?before=6&limit=3`).expect(200)).body);
    expect(older.items.map((item) => item.sequence)).toEqual(['3', '4', '5']);
    await f.http(p.b, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'later' }).expect(201);
    const missed = messagesPageSchema.parse((await f.http(p.a, 'get', `${p.path}/messages?after=0&through=8&limit=100`).expect(200)).body);
    expect(missed.items.map((item) => item.sequence)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']); expect(missed.lastSequence).toBe('8');
    await f.http(p.a, 'get', `${p.path}/messages?before=5&after=1`).expect(400);
    await f.http(p.a, 'get', `${p.path}/messages?after=malformed`).expect(400);
  });
  it('refuses outsiders, pre-revelation, DELETING, revoked sessions and ended links for reads and writes', async () => {
    const p = await f.pair(); const outsider = await f.account();
    await f.http(outsider, 'get', `${p.path}/messages`).expect(403);
    await f.db.client.discussion.update({ where: { id: p.discussionId }, data: { openedAt: new Date(Date.now() + 60_000) } });
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'too early' }).expect(404);
    await f.db.client.discussion.update({ where: { id: p.discussionId }, data: { openedAt: new Date(0), state: 'DELETING' } });
    for (const actor of [p.a, p.b]) {
      await f.http(actor, 'get', `${p.path}/messages`).expect(404);
      await f.http(actor, 'get', p.path).expect(404);
      await f.http(actor, 'get', `/v1/couples/${p.coupleId}/notes/${p.noteId}`).expect(404);
    }
    await f.db.client.discussion.update({ where: { id: p.discussionId }, data: { state: 'OPEN' } });
    await f.http(p.a, 'post', '/v1/auth/session/logout', {}).expect(204);
    await f.http(p.a, 'get', `${p.path}/messages`).expect(401);
    await f.db.client.couple.update({ where: { id: p.coupleId }, data: { status: 'ENDED', endedAt: new Date() } });
    await f.http(p.b, 'get', `${p.path}/messages`).expect(403);
    await f.http(p.b, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'old link' }).expect(403);
  });
  it('retains only the content-free receipt after purge, never resurrecting an old operation', async () => {
    const p = await f.pair(); const key = randomUUID();
    const first = await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'PURGED_MESSAGE_SENTINEL' }, key).expect(201);
    await f.db.client.discussion.delete({ where: { id: p.discussionId } });
    expect(await f.db.client.chatMessage.findUnique({ where: { id: first.body.message.id } })).toBeNull();
    const receipt = await f.db.client.messageCreationReceipt.findUnique({ where: { authorUserId_operationId: { authorUserId: p.a.userId, operationId: key } } });
    expect(receipt).not.toBeNull(); expect(JSON.stringify(receipt)).not.toContain('PURGED_MESSAGE_SENTINEL');
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'PURGED_MESSAGE_SENTINEL' }, key).expect(404);
    const next = await f.discussion(p.a, p.coupleId);
    await f.http(p.a, 'post', `/v1/couples/${p.coupleId}/discussions/${next.id}/messages`, { kind: 'TEXT', content: 'PURGED_MESSAGE_SENTINEL' }, key).expect(409);
  });
  it('publishes only persisted minimal invalidations and REST recovers a disconnected receiver', async () => {
    const p = await f.pair(); const worker = f.app.get(ChatWorker);
    const socket = io(await f.app.getUrl(), { path: '/v1/realtime', transports: ['websocket'], autoConnect: false,
      auth: { accessToken: p.b.token, coupleId: p.coupleId }, reconnection: false });
    const events: unknown[] = []; socket.on('messages:changed', (event: unknown) => events.push(event));
    try {
      await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); socket.connect(); });
      const posted = await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'SOCKET_PRIVATE_SENTINEL' }).expect(201);
      await worker.publish();
      for (let i = 0; i < 30 && !events.length; i++) await new Promise((resolve) => setTimeout(resolve, 50));
      expect(events).toContainEqual({ coupleId: p.coupleId, discussionId: p.discussionId, lastSequence: '1' });
      expect(JSON.stringify(events)).not.toContain('SOCKET_PRIVATE_SENTINEL'); expect(JSON.stringify(events)).not.toContain(posted.body.message.operationId);
      socket.disconnect();
      await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'missed' }).expect(201); await worker.publish();
      const recovered = messagesPageSchema.parse((await f.http(p.b, 'get', `${p.path}/messages?after=1`).expect(200)).body);
      expect(recovered.items).toHaveLength(1); expect(recovered.items[0]).toMatchObject({ kind: 'TEXT', content: 'missed', sequence: '2' });
    } finally { socket.disconnect(); }
  });
});
