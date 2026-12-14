import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/transactions.js';
import { lock, now } from '../database/transactions.js';
import { DomainError } from '../common/domain-error.js';
import { AuthConfig } from './auth-config.js';

@Injectable()
export class IdempotencyService {
  constructor(private readonly config: AuthConfig) {}

  async run<T>(tx: Transaction, scope: string, key: string, body: unknown, work: () => Promise<T>, ttl = 3600): Promise<T> {
    await lock(tx, `idempotency:${scope}:${key}`);
    const digest = this.config.crypto.digest('request', JSON.stringify(body));
    const existing = await tx.idempotencyRecord.findUnique({ where: { scope_key: { scope, key } } });
    const time = await now(tx);
    if (existing) {
      if (!this.config.crypto.matches(existing.requestDigest, digest)) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
      if (existing.expiresAt <= time) throw new DomainError('IDEMPOTENCY_KEY_EXPIRED', 409);
      return this.config.crypto.decrypt<T>('idempotency', `${scope}:${key}`, existing.responseEnvelope);
    }
    const response = await work();
    await tx.idempotencyRecord.create({ data: {
      scope, key, requestDigest: digest,
      responseEnvelope: this.config.crypto.encrypt('idempotency', `${scope}:${key}`, response),
      expiresAt: new Date(time.getTime() + ttl * 1000),
    } });
    return response;
  }
}
