import { Injectable } from '@nestjs/common';
import { RedisService } from '../queue/redis.service.js';
import { AuthConfig } from './auth-config.js';
import { DomainError } from '../common/domain-error.js';

@Injectable()
export class RateLimitService {
  constructor(private readonly redis: RedisService, private readonly config: AuthConfig) {}
  async check(kind: string, subject: string, limit: number, seconds: number): Promise<void> {
    const key = `auth-rate:${kind}:${this.config.crypto.digest('rate', subject)}`;
    let values: unknown;
    try {
      values = await this.redis.client.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end; return {n,redis.call('PTTL',KEYS[1])}",
        1, key, seconds * 1000,
      );
    } catch { throw new DomainError('SERVICE_UNAVAILABLE', 503); }
    const [count, ttl] = values as [number, number];
    if (count > limit) throw new DomainError('RATE_LIMITED', 429, new Date(Date.now() + Math.max(ttl, 1000)));
  }
}
