import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { createApp } from '../src/create-app.js';
import { runtimeConfig } from '../src/config/runtime-config.js';
import { DatabaseService } from '../src/database/database.service.js';
import { AuthConfig } from '../src/auth/auth-config.js';
import { AuthService } from '../src/auth/auth.service.js';
import { CouplesService } from '../src/couples/couples.service.js';
import { BootstrapService } from '../src/couples/bootstrap.service.js';
import { DomainError } from '../src/common/domain-error.js';
import { transaction } from '../src/database/transactions.js';
import { MailRunner, MAIL_QUEUE } from '../src/mail/mail-runner.js';
import type { OtpMailTransport } from '../src/mail/gmail-transport.js';
import { RedisService } from '../src/queue/redis.service.js';

const runtime = runtimeConfig();
if (process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1' || process.env.NODE_ENV !== 'test'
  || !new URL(runtime.databaseUrl).pathname.startsWith('/unsaid_test_') || !runtime.queuePrefix.startsWith('unsaid-test-')) {
  throw new Error('Auth integration tests require isolated server test services');
}

// Test-only injection. The actual worker always constructs GmailTransport.
class RecordingMail implements OtpMailTransport {
  readonly accepted: { email: string; code: string }[] = [];
  failures = 0;
  beforeSend?: () => Promise<void>;
  async send(email: string, code: string): Promise<void> {
    if (this.failures > 0) { this.failures -= 1; throw new Error('TEST_SMTP_FAILURE'); }
    await this.beforeSend?.();
    this.accepted.push({ email, code });
  }
  close() {}
}

function expectDomain(reason: unknown, code: string) {
  expect(reason).toBeInstanceOf(DomainError);
  expect((reason as DomainError).code).toBe(code);
}

async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 60; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for isolated test state');
}

describe('real authentication and couple persistence', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let db: DatabaseService;
  let config: AuthConfig;
  let auth: AuthService;
  let couples: CouplesService;
  let bootstrap: BootstrapService;
  let mail: MailRunner;
  const transport = new RecordingMail();
  const testRuntime = { ...runtime, queuePrefix: `unsaid-test-${randomUUID()}` };

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DatabaseService);
    config = app.get(AuthConfig);
    auth = app.get(AuthService);
    couples = app.get(CouplesService);
    bootstrap = app.get(BootstrapService);
    mail = new MailRunner(db, config, testRuntime, transport);
    await until(async () => (await request(app.getHttpServer()).get('/health/ready')).status === 200);
  });
  afterAll(async () => { if (mail) await mail.close(); if (app) await app.close(); });

  async function challenge(email = `${randomUUID()}@example.test`) {
    const response = await auth.request(email, randomUUID());
    const row = await db.client.otpChallenge.findUniqueOrThrow({ where: { id: response.challengeId }, include: { outbox: true } });
    const { code } = config.crypto.decrypt<{ code: string }>('otp-delivery', row.id, row.deliveryEnvelope!);
    return { ...response, email, code, outboxId: row.outbox!.id };
  }
  async function account() {
    const current = await challenge();
    await mail.deliver(current.outboxId);
    const credentials = await auth.verify(current.challengeId, current.code, randomUUID());
    return { ...credentials, userId: credentials.bootstrap.self.id, email: current.email };
  }

  async function actor(userId: string) {
    const session = await db.client.session.findFirstOrThrow({ where: { userId, revokedAt: null, expiresAt: { gt: new Date() } } });
    return { userId, sessionId: session.id };
  }

  it('does not create a user or invitation before proof, or verify before SMTP accepts', async () => {
    const current = await challenge();
    expect(await db.client.user.findUnique({ where: { email: current.email } })).toBeNull();
    await expect(auth.verify(current.challengeId, current.code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
    await mail.deliver(current.outboxId);
    const result = await auth.verify(current.challengeId, current.code, randomUUID());
    expect(result.bootstrap).toMatchObject({ gate: 'INVITATION', invitation: null, couple: null });
    expect(await db.client.invitation.count({ where: { ownerId: result.bootstrap.self.id } })).toBe(0);
    const persisted = await db.client.otpChallenge.findUniqueOrThrow({ where: { id: current.challengeId } });
    expect(persisted.deliveryEnvelope).toBeNull();
    expect(persisted.codeDigest).not.toContain(current.code);
  });

  it('replays a request and verification after a lost response without sending new codes or creating sessions', async () => {
    const email = `${randomUUID()}@example.test`;
    const key = randomUUID();
    const first = await auth.request(email, key);
    const second = await auth.request(email, key);
    expect(second.challengeId).toBe(first.challengeId);
    expect(await db.client.otpChallenge.count({ where: { email } })).toBe(1);
    await expect(auth.request(`${randomUUID()}@example.test`, key)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    const row = await db.client.otpChallenge.findUniqueOrThrow({ where: { id: first.challengeId }, include: { outbox: true } });
    const { code } = config.crypto.decrypt<{ code: string }>('otp-delivery', row.id, row.deliveryEnvelope!);
    await mail.deliver(row.outbox!.id);
    const verifyKey = randomUUID();
    const [a, b] = await Promise.all([auth.verify(row.id, code, verifyKey), auth.verify(row.id, code, verifyKey)]);
    expect(a.accessToken).toBe(b.accessToken);
    expect(a.refreshToken).toBe(b.refreshToken);
    expect(await db.client.session.count({ where: { userId: a.bootstrap.self.id } })).toBe(1);
    await expect(auth.verify(row.id, code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
  });

  it('does not replay already rotated credentials through an old OTP verification', async () => {
    const current = await challenge();
    await mail.deliver(current.outboxId);
    const key = randomUUID();
    const session = await auth.verify(current.challengeId, current.code, key);
    const rotated = await auth.refresh(session.refreshToken, randomUUID());
    await expect(auth.verify(current.challengeId, current.code, key)).rejects.toMatchObject({ code: 'REFRESH_ALREADY_ROTATED' });
    await expect(auth.authenticate(rotated.accessToken)).resolves.toHaveProperty('userId');
  });

  it('rejects a superseded code even if an SMTP send already in progress is accepted later', async () => {
    const current = await challenge();
    let release!: () => void;
    let entered!: () => void;
    const inFlight = new Promise<void>((resolve) => { entered = resolve; });
    transport.beforeSend = async () => { entered(); await new Promise<void>((resolve) => { release = resolve; }); };
    const sending = mail.deliver(current.outboxId);
    try {
      await inFlight;
      await db.client.emailAuthState.update({ where: { email: current.email }, data: { resendAvailableAt: new Date(0) } });
      await auth.resend(current.challengeId, randomUUID());
    } finally {
      transport.beforeSend = undefined;
      release();
      await sending;
    }
    expect((await auth.challengeStatus(current.challengeId)).delivery).toBe('CLOSED');
    await expect(auth.verify(current.challengeId, current.code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
  });

  it('commits incorrect attempts under concurrency, limits five and rejects the later correct code', async () => {
    const current = await challenge();
    await mail.deliver(current.outboxId);
    const wrong = `${(Number(current.code[0]) + 1) % 10}${current.code.slice(1)}`;
    const outcomes = await Promise.allSettled(Array.from({ length: 5 }, () => auth.verify(current.challengeId, wrong, randomUUID())));
    for (const outcome of outcomes) { expect(outcome.status).toBe('rejected'); if (outcome.status === 'rejected') expectDomain(outcome.reason, 'OTP_INVALID_OR_EXPIRED'); }
    expect((await db.client.otpChallenge.findUniqueOrThrow({ where: { id: current.challengeId } })).attempts).toBe(5);
    await expect(auth.verify(current.challengeId, current.code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
  });

  it('expires challenges and invalidates old codes/jobs on resend while keeping retries idempotent', async () => {
    const old = await challenge();
    await expect(auth.resend(old.challengeId, randomUUID())).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await db.client.emailAuthState.update({ where: { email: old.email }, data: { resendAvailableAt: new Date(0) } });
    const key = randomUUID();
    const replacement = await auth.resend(old.challengeId, key);
    expect((await auth.resend(old.challengeId, key)).challengeId).toBe(replacement.challengeId);
    await mail.deliver(old.outboxId);
    expect(transport.accepted.some((item) => item.email === old.email)).toBe(false);
    await expect(auth.verify(old.challengeId, old.code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
    const next = await db.client.otpChallenge.findUniqueOrThrow({ where: { id: replacement.challengeId }, include: { outbox: true } });
    const { code } = config.crypto.decrypt<{ code: string }>('otp-delivery', next.id, next.deliveryEnvelope!);
    await mail.deliver(next.outbox!.id);
    await db.client.otpChallenge.update({ where: { id: next.id }, data: { expiresAt: new Date(0) } });
    await expect(auth.verify(next.id, code, randomUUID())).rejects.toMatchObject({ code: 'OTP_INVALID_OR_EXPIRED' });
  });

  it('returns safe field/rate errors and does not reveal account existence', async () => {
    const response = await request(app.getHttpServer()).post('/v1/auth/otp/challenges').set('Idempotency-Key', randomUUID()).send({ email: 'secret-invalid-value', userId: 'forged' }).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(response.body)).not.toMatch(/secret-invalid-value|forged/);
    const email = `${randomUUID()}@example.test`;
    const first = await request(app.getHttpServer()).post('/v1/auth/otp/challenges').set('Idempotency-Key', randomUUID()).send({ email }).expect(202);
    expect(first.body).not.toHaveProperty('userExists');
    const limited = await request(app.getHttpServer()).post('/v1/auth/otp/challenges').set('Idempotency-Key', randomUUID()).send({ email }).expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited.body.error.retryAt).toBeDefined();
  });

  it('rotates refresh once across retries and concurrent requests without revoking a legitimate session', async () => {
    const user = await account();
    const key = randomUUID();
    const [a, b] = await Promise.all([auth.refresh(user.refreshToken, key), auth.refresh(user.refreshToken, key)]);
    expect(a.refreshToken).toBe(b.refreshToken);
    expect(a.accessToken).toBe(b.accessToken);
    await expect(auth.refresh(user.refreshToken, randomUUID())).rejects.toMatchObject({ code: 'REFRESH_ALREADY_ROTATED' });
    await expect(auth.authenticate(a.accessToken)).resolves.toMatchObject({ userId: user.userId });
    await db.client.refreshToken.update({ where: { digest: config.crypto.tokenHash(user.refreshToken) }, data: { replayExpiresAt: new Date(0) } });
    await expect(auth.refresh(user.refreshToken, randomUUID())).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
    await expect(auth.authenticate(a.accessToken)).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('revokes with a refresh credential even when the access token has expired, and blocks replay after logout', async () => {
    const user = await account();
    await db.client.accessToken.update({ where: { digest: config.crypto.tokenHash(user.accessToken) }, data: { expiresAt: new Date(0) } });
    await expect(auth.authenticate(user.accessToken)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    await request(app.getHttpServer()).post('/v1/auth/session/revoke').send({ refreshToken: user.refreshToken }).expect(204);
    await request(app.getHttpServer()).post('/v1/auth/session/revoke').send({ refreshToken: user.refreshToken }).expect(204);
    await expect(auth.refresh(user.refreshToken, randomUUID())).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('generates exactly one explicit invitation across concurrent taps and reconnects', async () => {
    const user = await account();
    expect((await couples.read(await actor(user.userId))).invitation).toBeNull();
    const results = await Promise.all([couples.generate(await actor(user.userId), randomUUID()), couples.generate(await actor(user.userId), randomUUID())]);
    expect(results[0]!.invitation).toEqual(results[1]!.invitation);
    expect((await couples.read(await actor(user.userId))).invitation).toEqual(results[0]!.invitation);
    const row = await db.client.invitation.findFirstOrThrow({ where: { ownerId: user.userId } });
    expect(row.codeDigest).not.toBe(results[0]!.invitation!.code);
    expect(row.codeEnvelope).not.toContain(`"code":"${results[0]!.invitation!.code}"`);
    await expect(couples.accept(await actor(user.userId), results[0]!.invitation!.code, randomUUID())).rejects.toMatchObject({ code: 'SELF_INVITATION' });

    let absentCode = config.crypto.invitationCode();
    while (await db.client.invitation.count({ where: { codeDigest: config.crypto.digest('invitation-code', absentCode) } })) {
      absentCode = config.crypto.invitationCode();
    }
    const absentKey = randomUUID();
    const absent = await request(app.getHttpServer()).post('/v1/couple/invitations/accept')
      .set('Authorization', `Bearer ${user.accessToken}`).set('Idempotency-Key', absentKey)
      .send({ code: absentCode }).expect(404);
    expect(absent.body.error.code).toBe('INVITATION_UNAVAILABLE');
    expect(await db.client.membership.count({ where: { userId: user.userId } })).toBe(0);
    expect(await db.client.idempotencyRecord.count({ where: { scope: `invitation-accept:${user.userId}`, key: absentKey } })).toBe(0);
  });

  it('allows only one recipient to consume a code and clears both pending invitations', async () => {
    const [a, b, c] = await Promise.all([account(), account(), account()]);
    const code = (await couples.generate(await actor(a.userId), randomUUID())).invitation!.code;
    await couples.generate(await actor(b.userId), randomUUID());
    await couples.generate(await actor(c.userId), randomUUID());
    const results = await Promise.allSettled([couples.accept(await actor(b.userId), code, randomUUID()), couples.accept(await actor(c.userId), code, randomUUID())]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected?.status === 'rejected') expectDomain(rejected.reason, 'INVITATION_UNAVAILABLE');
    const owner = await couples.read(await actor(a.userId));
    expect(owner.gate).toBe('NICKNAME_REQUIRED');
    expect(owner.invitation).toBeNull();
    expect(await db.client.membership.count({ where: { coupleId: owner.couple!.id } })).toBe(2);
    const winner = owner.couple!.partner.id;
    expect((await couples.read(await actor(winner))).invitation).toBeNull();
    expect(await db.client.invitation.count({ where: { ownerId: { in: [a.userId, winner] }, codeEnvelope: { not: null } } })).toBe(0);
    await expect(couples.generate(await actor(a.userId), randomUUID())).rejects.toMatchObject({ code: 'ALREADY_LINKED' });

    const winnerSession = winner === b.userId ? b : c;
    const loser = winner === b.userId ? c : b;
    const remainingInvitation = (await couples.read(await actor(loser.userId))).invitation;
    expect(remainingInvitation).not.toBeNull();
    const participants = [a.userId, b.userId, c.userId];
    const persistedState = async () => ({
      users: await db.client.user.findMany({ where: { id: { in: participants } }, select: { id: true, version: true }, orderBy: { id: 'asc' } }),
      memberships: await db.client.membership.findMany({ where: { userId: { in: participants } }, select: { userId: true, coupleId: true, endedAt: true }, orderBy: { userId: 'asc' } }),
      couples: await db.client.couple.findMany({ where: { memberships: { some: { userId: { in: participants } } } }, select: { id: true, status: true, version: true }, orderBy: { id: 'asc' } }),
      invitations: await db.client.invitation.findMany({ where: { ownerId: { in: participants } }, select: { ownerId: true, consumedAt: true, revokedAt: true, coupleId: true }, orderBy: { ownerId: 'asc' } }),
      acceptances: await db.client.idempotencyRecord.count({ where: { scope: { in: participants.map((id) => `invitation-accept:${id}`) } } }),
    });
    const before = await persistedState();
    const consumed = await request(app.getHttpServer()).post('/v1/couple/invitations/accept')
      .set('Authorization', `Bearer ${loser.accessToken}`).set('Idempotency-Key', randomUUID())
      .send({ code }).expect(404);
    expect(consumed.body.error.code).toBe('INVITATION_UNAVAILABLE');
    expect(await persistedState()).toEqual(before);

    const alreadyLinked = await request(app.getHttpServer()).post('/v1/couple/invitations/accept')
      .set('Authorization', `Bearer ${winnerSession.accessToken}`).set('Idempotency-Key', randomUUID())
      .send({ code: remainingInvitation!.code }).expect(409);
    expect(alreadyLinked.body.error.code).toBe('ALREADY_LINKED');
    expect(await persistedState()).toEqual(before);
  });

  it('resolves reciprocal simultaneous invitations as one relationship without replacing partners', async () => {
    const [a, b] = await Promise.all([account(), account()]);
    const ac = (await couples.generate(await actor(a.userId), randomUUID())).invitation!.code;
    const bc = (await couples.generate(await actor(b.userId), randomUUID())).invitation!.code;
    const results = await Promise.allSettled([couples.accept(await actor(a.userId), bc, randomUUID()), couples.accept(await actor(b.userId), ac, randomUUID())]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const [aa, bb] = await Promise.all([couples.read(await actor(a.userId)), couples.read(await actor(b.userId))]);
    expect(aa.couple!.id).toBe(bb.couple!.id);
    expect(aa.couple!.partner.id).toBe(b.userId);
    expect(await db.client.membership.count({ where: { userId: { in: [a.userId, b.userId] }, endedAt: null } })).toBe(2);
  });

  it('enforces cross nicknames, independent versions, readiness and repeated mutation recovery', async () => {
    const [a, b] = await Promise.all([account(), account()]);
    const code = (await couples.generate(await actor(a.userId), randomUUID())).invitation!.code;
    const acceptKey = randomUUID();
    await couples.accept(await actor(b.userId), code, acceptKey);
    await expect(transaction(db.client, (tx) => bootstrap.requireReady(tx, a.userId))).rejects.toMatchObject({ code: 'COUPLE_NOT_READY' });
    const nicknameKey = randomUUID();
    const first = await couples.setNickname(await actor(a.userId), { coupleId: (await couples.read(await actor(a.userId))).couple!.id, nickname: 'Chéri', expectedVersion: 0 }, nicknameKey);
    expect(first.gate).toBe('WAITING_PARTNER_NICKNAME');
    expect(first.couple!.receivedNickname).toBeNull();
    expect((await couples.read(await actor(b.userId))).couple!.receivedNickname).toEqual({ value: 'Chéri' });
    await couples.setNickname(await actor(a.userId), { coupleId: (await couples.read(await actor(a.userId))).couple!.id, nickname: 'Chéri', expectedVersion: 0 }, nicknameKey);
    await expect(transaction(db.client, (tx) => bootstrap.requireReady(tx, b.userId))).rejects.toMatchObject({ code: 'COUPLE_NOT_READY' });
    await couples.setNickname(await actor(b.userId), { coupleId: (await couples.read(await actor(b.userId))).couple!.id, nickname: 'Doudou', expectedVersion: 0 }, randomUUID());
    expect((await couples.read(await actor(a.userId))).gate).toBe('READY');
    await expect(transaction(db.client, (tx) => bootstrap.requireReady(tx, a.userId))).resolves.toBe(first.couple!.id);
    expect((await couples.accept(await actor(b.userId), code, acceptKey)).gate).toBe('READY');
    const concurrent = await Promise.allSettled([
      couples.setNickname(await actor(a.userId), { coupleId: (await couples.read(await actor(a.userId))).couple!.id, nickname: 'Soleil', expectedVersion: 1 }, randomUUID()),
      couples.setNickname(await actor(a.userId), { coupleId: (await couples.read(await actor(a.userId))).couple!.id, nickname: 'Amour', expectedVersion: 1 }, randomUUID()),
    ]);
    expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = concurrent.find((result) => result.status === 'rejected');
    if (rejected?.status === 'rejected') expectDomain(rejected.reason, 'NICKNAME_VERSION_CONFLICT');
    const unauthorized = await request(app.getHttpServer()).put('/v1/couple/partner-nickname').set('Authorization', `Bearer ${a.accessToken}`).set('Idempotency-Key', randomUUID()).send({ coupleId: first.couple!.id, nickname: 'Moi', expectedVersion: 2, targetUserId: a.userId }).expect(400);
    expect(unauthorized.body.error.code).toBe('VALIDATION_ERROR');
    expect((await couples.read(await actor(a.userId))).couple!.receivedNickname).toEqual({ value: 'Doudou' });
  });

  it('creates only one relationship when one person simultaneously accepts two different codes', async () => {
    const [a, b, c] = await Promise.all([account(), account(), account()]);
    const bc = (await couples.generate(await actor(b.userId), randomUUID())).invitation!.code;
    const cc = (await couples.generate(await actor(c.userId), randomUUID())).invitation!.code;
    const results = await Promise.allSettled([couples.accept(await actor(a.userId), bc, randomUUID()), couples.accept(await actor(a.userId), cc, randomUUID())]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await db.client.membership.count({ where: { userId: a.userId, endedAt: null } })).toBe(1);
    const actual = await couples.read(await actor(a.userId));
    const untouched = actual.couple!.partner.id === b.userId ? c.userId : b.userId;
    expect((await couples.read(await actor(untouched))).gate).toBe('INVITATION');
    expect((await couples.read(await actor(untouched))).invitation).not.toBeNull();
  });

  it('accepts both initial nickname submissions concurrently and enforces SQL membership constraints', async () => {
    const [a, b] = await Promise.all([account(), account()]);
    const code = (await couples.generate(await actor(a.userId), randomUUID())).invitation!.code;
    const paired = await couples.accept(await actor(b.userId), code, randomUUID());
    const results = await Promise.all([
      couples.setNickname(await actor(a.userId), { coupleId: (await couples.read(await actor(a.userId))).couple!.id, nickname: 'Soleil', expectedVersion: 0 }, randomUUID()),
      couples.setNickname(await actor(b.userId), { coupleId: (await couples.read(await actor(b.userId))).couple!.id, nickname: 'Étoile', expectedVersion: 0 }, randomUUID()),
    ]);
    expect(results).toHaveLength(2);
    expect((await couples.read(await actor(a.userId))).gate).toBe('READY');
    expect((await couples.read(await actor(b.userId))).couple!.receivedNickname).toEqual({ value: 'Soleil' });
    const outsider = await account();
    await expect(db.client.membership.create({ data: { coupleId: paired.couple!.id, userId: outsider.userId } })).rejects.toThrow();
    await expect(db.client.couple.create({ data: {} })).rejects.toThrow();
    expect(await db.client.membership.count({ where: { coupleId: paired.couple!.id } })).toBe(2);
  });

  it('exposes the complete HTTP login and explicit generation contract with bearer authorization', async () => {
    const current = await challenge();
    await mail.deliver(current.outboxId);
    const verified = await request(app.getHttpServer()).post(`/v1/auth/otp/challenges/${current.challengeId}/verify`)
      .set('Idempotency-Key', randomUUID()).send({ code: current.code }).expect(200);
    const accessToken = verified.body.accessToken as string;
    expect(verified.body.bootstrap.invitation).toBeNull();
    await request(app.getHttpServer()).get('/v1/me/bootstrap').expect(401);
    const generated = await request(app.getHttpServer()).post('/v1/couple/invitations')
      .set('Authorization', `Bearer ${accessToken}`).set('Idempotency-Key', randomUUID()).send({}).expect(201);
    expect(generated.body.invitation.code).toMatch(/^[A-Z0-9]{6}$/);
    const read = await request(app.getHttpServer()).get('/v1/me/bootstrap').set('Authorization', `Bearer ${accessToken}`).expect(200);
    expect(read.body.invitation).toEqual(generated.body.invitation);
    await request(app.getHttpServer()).post('/v1/auth/session/logout').set('Authorization', `Bearer ${accessToken}`).send({}).expect(204);
    await request(app.getHttpServer()).get('/v1/me/bootstrap').set('Authorization', `Bearer ${accessToken}`).expect(401);
  });

  it('purges expired secret envelopes without exposing their values', async () => {
    const current = await challenge();
    await db.client.otpChallenge.update({ where: { id: current.challengeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const user = await account();
    await auth.refresh(user.refreshToken, randomUUID());
    await db.client.refreshToken.update({ where: { digest: config.crypto.tokenHash(user.refreshToken) }, data: { replayExpiresAt: new Date(0) } });
    await mail.cleanupExpired();
    expect((await db.client.otpChallenge.findUniqueOrThrow({ where: { id: current.challengeId } })).deliveryEnvelope).toBeNull();
    expect((await db.client.refreshToken.findUniqueOrThrow({ where: { digest: config.crypto.tokenHash(user.refreshToken) } })).replayEnvelope).toBeNull();
  });

  it.each([
    { mutation: 'generate', subject: 'user', kind: 'invitation-generate', limit: 20, origin: '198.51.100.71' },
    { mutation: 'generate', subject: 'origin', kind: 'invitation-generate', limit: 60, origin: '198.51.100.72' },
    { mutation: 'nickname', subject: 'user', kind: 'nickname-write', limit: 30, origin: '198.51.100.73' },
    { mutation: 'nickname', subject: 'origin', kind: 'nickname-write', limit: 90, origin: '198.51.100.74' },
  ] as const)('bounds $mutation writes by $subject before changing persistence', async ({ mutation, subject, kind, limit, origin }) => {
    const user = await account();
    if (mutation === 'nickname') {
      const partner = await account();
      const code = (await couples.generate(await actor(partner.userId), randomUUID())).invitation!.code;
      await couples.accept(await actor(user.userId), code, randomUUID());
    }
    const redis = app.get(RedisService).client;
    const userKey = `auth-rate:${kind}-user:${config.crypto.digest('rate', user.userId)}`;
    const originKey = `auth-rate:${kind}-origin:${config.crypto.digest('rate', origin)}`;
    // Seed the isolated Redis counter at the boundary instead of sending a load
    // loop. Both HTTP requests still run the actual guards, limiter and storage.
    await redis.set(subject === 'user' ? userKey : originKey, String(limit - 1), 'PX', 60_000);
    const scope = mutation === 'generate' ? `invitation-generate:${user.userId}` : `nickname:${user.userId}`;
    const snapshot = async () => ({
      user: await db.client.user.findUniqueOrThrow({ where: { id: user.userId }, select: { version: true } }),
      invitations: await db.client.invitation.count({ where: { ownerId: user.userId } }),
      nicknames: await db.client.nicknameAssignment.findMany({ where: { authorUserId: user.userId }, select: { version: true, updatedAt: true } }),
      idempotencyRecords: await db.client.idempotencyRecord.count({ where: { scope } }),
    });
    const targetCoupleId = (await couples.read(await actor(user.userId))).couple?.id;
    const send = (expectedVersion: number) => {
      const agent = request(app.getHttpServer());
      const call = mutation === 'generate' ? agent.post('/v1/couple/invitations') : agent.put('/v1/couple/partner-nickname');
      return call.set('Authorization', `Bearer ${user.accessToken}`).set('Idempotency-Key', randomUUID())
        .set('X-Forwarded-For', origin).send(mutation === 'generate' ? {} : { coupleId: targetCoupleId, nickname: 'Soleil', expectedVersion });
    };
    try {
      await send(0).expect(mutation === 'generate' ? 201 : 200);
      const before = await snapshot();
      expect(before.idempotencyRecords).toBe(1);
      const rejected = await send(1).expect(429);
      expect(rejected.body.error.code).toBe('RATE_LIMITED');
      expect(rejected.body.error.retryAt).toBeDefined();
      expect(Number(rejected.headers['retry-after'])).toBeGreaterThan(0);
      expect(await snapshot()).toEqual(before);
    } finally {
      await redis.del(userKey, originKey);
    }
  });

  it('recovers queued mail from the database and retries SMTP without putting OTP or e-mail in Redis', async () => {
    const current = await challenge();
    transport.failures = 1;
    await mail.deliver(current.outboxId);
    expect((await auth.challengeStatus(current.challengeId)).delivery).toBe('QUEUED');
    await db.client.mailOutbox.update({ where: { id: current.outboxId }, data: { availableAt: new Date(0) } });
    const connection = new Redis(testRuntime.redisUrl, { maxRetriesPerRequest: 1, disconnectTimeout: 0 });
    connection.on('error', () => undefined);
    const queue = new Queue(MAIL_QUEUE, { connection, prefix: testRuntime.queuePrefix });
    try {
      await queue.pause();
      await mail.reconcile();
      const jobs = await queue.getJobs(['paused', 'waiting', 'active']);
      const job = jobs.find((entry) => entry.data.outboxId === current.outboxId);
      expect(job?.data).toEqual({ outboxId: current.outboxId });
      expect(JSON.stringify(jobs.map((entry) => entry.data))).not.toContain(current.code);
      expect(JSON.stringify(jobs.map((entry) => entry.data))).not.toContain(current.email);
      await queue.resume();
      await until(async () => (await auth.challengeStatus(current.challengeId)).delivery === 'ACCEPTED');
      expect(transport.accepted.filter((item) => item.email === current.email)).toHaveLength(1);
      await expect(auth.verify(current.challengeId, current.code, randomUUID())).resolves.toHaveProperty('accessToken');
    } finally {
      await queue.resume();
      await queue.close();
      connection.disconnect();
    }
  });
});
