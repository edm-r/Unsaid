import { HealthService } from '../src/health/health.service.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { RedisService } from '../src/queue/redis.service.js';

function health(database: () => Promise<void>, redis: () => Promise<void>) {
  return new HealthService({ ping: database } as DatabaseService, { ping: redis } as RedisService);
}

describe('readiness', () => {
  const ok = async () => undefined;
  const fail = async () => { throw new Error('private-driver-message'); };
  it('requires both dependencies', async () => {
    await expect(health(ok, ok).ready()).resolves.toBe(true);
  });
  it.each([[fail, ok], [ok, fail], [fail, fail]])('reports a failure without exposing dependency details', async (database, redis) => {
    await expect(health(database, redis).ready()).resolves.toBe(false);
  });
});
