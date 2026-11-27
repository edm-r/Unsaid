import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ApiErrorCode, ChallengeResponse, RefreshResponse, VerifyResponse } from '@unsaid/contracts';
import type { OtpChallenge } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { lock, now, transaction, type Transaction } from '../database/transactions.js';
import { BootstrapService } from '../couples/bootstrap.service.js';
import { DomainError } from '../common/domain-error.js';
import { AuthConfig } from './auth-config.js';
import { IdempotencyService } from './idempotency.service.js';
import { RevocationService } from './revocation.service.js';
import { revokeSessionDevices } from '../notifications/activity-effects.js';

type Failure = { ok: false; code: ApiErrorCode; status: number };
type Issued = { ok: true; userId: string; sessionId: string; response: RefreshResponse };
const invalidOtp = (): Failure => ({ ok: false, code: 'OTP_INVALID_OR_EXPIRED', status: 401 });

@Injectable()
export class AuthService {
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    private readonly idempotency: IdempotencyService, private readonly bootstrap: BootstrapService,
    private readonly revocation: RevocationService) {}

  private challengeResponse(challenge: OtpChallenge, time: Date): ChallengeResponse {
    return {
      challengeId: challenge.id,
      delivery: challenge.consumedAt || challenge.invalidatedAt || challenge.expiresAt <= time ? 'CLOSED' : challenge.delivery,
      expiresAt: challenge.expiresAt.toISOString(), resendAvailableAt: challenge.resendAvailableAt.toISOString(), serverNow: time.toISOString(),
    };
  }

  async challengeStatus(id: string): Promise<ChallengeResponse> {
    return transaction(this.database.client, async (tx) => {
      const challenge = await tx.otpChallenge.findUnique({ where: { id } });
      if (!challenge) throw new DomainError('OTP_INVALID_OR_EXPIRED', 401);
      return this.challengeResponse(challenge, await now(tx));
    });
  }

  request(email: string, key: string, previousId?: string): Promise<ChallengeResponse> {
    return transaction(this.database.client, async (tx) => {
      await lock(tx, `email:${this.config.crypto.digest('email-lock', email)}`);
      const scope = previousId ? `otp-resend:${previousId}` : 'otp-request';
      const result = await this.idempotency.run(tx, scope, key, { email }, async () => {
        const time = await now(tx);
        const state = await tx.emailAuthState.findUnique({ where: { email } });
        if (previousId && state?.currentChallengeId !== previousId) throw new DomainError('OTP_INVALID_OR_EXPIRED', 401);
        if (state && state.resendAvailableAt > time) throw new DomainError('RATE_LIMITED', 429, state.resendAvailableAt);
        const recent = await tx.otpChallenge.findMany({ where: { email, createdAt: { gt: new Date(time.getTime() - 3600_000) } }, orderBy: { createdAt: 'asc' } });
        if (recent.length >= this.config.requestsPerHour) {
          throw new DomainError('RATE_LIMITED', 429, new Date(recent[0]!.createdAt.getTime() + 3600_000));
        }
        if (state?.currentChallengeId) {
          await tx.otpChallenge.update({ where: { id: state.currentChallengeId }, data: { invalidatedAt: time, deliveryEnvelope: null, delivery: 'CLOSED' } });
          await tx.mailOutbox.updateMany({ where: { challengeId: state.currentChallengeId, completedAt: null }, data: { completedAt: time } });
        }
        const id = randomUUID();
        const code = this.config.crypto.otp();
        const resendAvailableAt = new Date(time.getTime() + this.config.resendSeconds * 1000);
        await tx.otpChallenge.create({ data: {
          id, email, codeDigest: this.config.crypto.digest('otp-verification', `${id}:${code}`),
          deliveryEnvelope: this.config.crypto.encrypt('otp-delivery', id, { code }),
          expiresAt: new Date(time.getTime() + this.config.otpTtl * 1000), resendAvailableAt,
          outbox: { create: {} },
        } });
        await tx.emailAuthState.upsert({ where: { email }, create: { email, currentChallengeId: id, resendAvailableAt }, update: { currentChallengeId: id, resendAvailableAt } });
        return { id };
      });
      const challenge = await tx.otpChallenge.findUniqueOrThrow({ where: { id: result.id } });
      return this.challengeResponse(challenge, await now(tx));
    });
  }

  async resend(id: string, key: string): Promise<ChallengeResponse> {
    const challenge = await this.database.client.otpChallenge.findUnique({ where: { id } });
    if (!challenge) throw new DomainError('OTP_INVALID_OR_EXPIRED', 401);
    return this.request(challenge.email, key, id);
  }

  private async issue(tx: Transaction, sessionId: string, expiry: Date, time: Date): Promise<RefreshResponse> {
    const accessToken = this.config.crypto.token();
    const refreshToken = this.config.crypto.token();
    const accessExpiry = new Date(Math.min(time.getTime() + this.config.accessTtl * 1000, expiry.getTime()));
    await tx.accessToken.create({ data: { digest: this.config.crypto.tokenHash(accessToken), sessionId, expiresAt: accessExpiry } });
    await tx.refreshToken.create({ data: { digest: this.config.crypto.tokenHash(refreshToken), sessionId, expiresAt: expiry } });
    return { accessToken, refreshToken, accessExpiresAt: accessExpiry.toISOString(), refreshExpiresAt: expiry.toISOString(), serverNow: time.toISOString() };
  }

  async verify(id: string, code: string, key: string): Promise<VerifyResponse> {
    const result = await transaction(this.database.client, async (tx) => {
      const challenge = await tx.otpChallenge.findUnique({ where: { id } });
      if (!challenge) return invalidOtp();
      await lock(tx, `email:${this.config.crypto.digest('email-lock', challenge.email)}`);
      const outcome = await this.idempotency.run<Issued | Failure>(tx, `otp-verify:${id}`, key, { code }, async () => {
        const current = await tx.otpChallenge.findUniqueOrThrow({ where: { id } });
        const state = await tx.emailAuthState.findUnique({ where: { email: challenge.email } });
        const time = await now(tx);
        if (current.consumedAt || current.invalidatedAt || current.expiresAt <= time || current.attempts >= this.config.otpAttempts
          || current.delivery !== 'ACCEPTED' || !current.mailAcceptedAt || state?.currentChallengeId !== id) return invalidOtp();
        const digest = this.config.crypto.digest('otp-verification', `${id}:${code}`);
        if (!this.config.crypto.matches(current.codeDigest, digest)) {
          await tx.otpChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } });
          return invalidOtp(); // Return, do not throw: the attempt must commit.
        }
        await tx.otpChallenge.update({ where: { id }, data: { consumedAt: time, deliveryEnvelope: null, delivery: 'CLOSED' } });
        const user = await tx.user.upsert({ where: { email: challenge.email }, create: { email: challenge.email }, update: {} });
        const expiry = new Date(time.getTime() + this.config.refreshTtl * 1000);
        const session = await tx.session.create({ data: { userId: user.id, expiresAt: expiry } });
        const response = await this.issue(tx, session.id, expiry, time);
        return { ok: true, userId: user.id, sessionId: session.id, response };
      }, this.config.replayTtl);
      if (!outcome.ok) return outcome;
      const session = await tx.session.findUnique({ where: { id: outcome.sessionId } });
      const time = await now(tx);
      if (!session || session.revokedAt || session.expiresAt <= time) return { ok: false, code: 'SESSION_REVOKED', status: 401 } as Failure;
      const refresh = await tx.refreshToken.findUnique({ where: { digest: this.config.crypto.tokenHash(outcome.response.refreshToken) } });
      if (!refresh || refresh.consumedAt) return { ok: false, code: 'REFRESH_ALREADY_ROTATED', status: 409 } as Failure;
      return { ok: true as const, response: { ...outcome.response, serverNow: time.toISOString(), bootstrap: await this.bootstrap.read(tx, outcome.userId) } };
    });
    if (!result.ok) throw new DomainError(result.code, result.status);
    return result.response;
  }

  async refresh(refreshToken: string, key: string): Promise<RefreshResponse> {
    const digest = this.config.crypto.tokenHash(refreshToken);
    const result = await transaction(this.database.client, async (tx) => {
      const token = await tx.refreshToken.findUnique({ where: { digest } });
      if (!token) return { ok: false, code: 'SESSION_EXPIRED', status: 401 } as Failure;
      await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${token.sessionId}::uuid FOR UPDATE`;
      const session = await tx.session.findUniqueOrThrow({ where: { id: token.sessionId } });
      const current = await tx.refreshToken.findUniqueOrThrow({ where: { digest } });
      const time = await now(tx);
      if (session.revokedAt) return { ok: false, code: 'SESSION_REVOKED', status: 401 } as Failure;
      if (session.expiresAt <= time || current.expiresAt <= time) return { ok: false, code: 'SESSION_EXPIRED', status: 401 } as Failure;
      if (current.consumedAt) {
        if (current.replayExpiresAt && current.replayExpiresAt > time) {
          if (current.replayKey === key && current.replayEnvelope) {
            const response = this.config.crypto.decrypt<RefreshResponse>('refresh-replay', digest, current.replayEnvelope);
            const replacement = await tx.refreshToken.findUnique({ where: { digest: this.config.crypto.tokenHash(response.refreshToken) } });
            if (replacement && !replacement.consumedAt) return { ok: true as const, response: { ...response, serverNow: time.toISOString() } };
          }
          return { ok: false, code: 'REFRESH_ALREADY_ROTATED', status: 409 } as Failure;
        }
        await tx.session.update({ where: { id: session.id }, data: { revokedAt: time } });
        await revokeSessionDevices(tx, session.id, time);
        return { ok: false, code: 'SESSION_REVOKED', status: 401 } as Failure;
      }
      const response = await this.issue(tx, session.id, session.expiresAt, time);
      await tx.refreshToken.update({ where: { digest }, data: {
        consumedAt: time, replayKey: key, replayEnvelope: this.config.crypto.encrypt('refresh-replay', digest, response),
        replayExpiresAt: new Date(time.getTime() + this.config.replayTtl * 1000),
      } });
      return { ok: true as const, response };
    });
    if (!result.ok) throw new DomainError(result.code, result.status);
    return result.response;
  }

  async authenticate(accessToken: string): Promise<{ userId: string; sessionId: string }> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(accessToken)) throw new DomainError('SESSION_EXPIRED', 401);
    const token = await this.database.client.accessToken.findUnique({ where: { digest: this.config.crypto.tokenHash(accessToken) }, include: { session: true } });
    if (!token) throw new DomainError('SESSION_EXPIRED', 401);
    if (token.session.revokedAt) throw new DomainError('SESSION_REVOKED', 401);
    if (token.expiresAt <= new Date() || token.session.expiresAt <= new Date()) throw new DomainError('SESSION_EXPIRED', 401);
    return { userId: token.session.userId, sessionId: token.sessionId };
  }

  async logout(sessionId: string): Promise<void> {
    await transaction(this.database.client, async tx => {
      await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${sessionId}::uuid FOR UPDATE`;
      const time = await now(tx);
      await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: time } });
      await revokeSessionDevices(tx, sessionId, time);
    });
    this.revocation.revokeSession(sessionId);
  }
  async revoke(refreshToken: string): Promise<void> {
    const token = await this.database.client.refreshToken.findUnique({ where: { digest: this.config.crypto.tokenHash(refreshToken) } });
    if (token) await this.logout(token.sessionId);
  }
}
