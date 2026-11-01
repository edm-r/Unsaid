import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ConfigService } from '../config/config.service.js';
import { operationalLog } from '../common/operational-log.js';

@Injectable()
export class RedisService implements OnApplicationShutdown {
  readonly client: Redis;

  constructor(config: ConfigService) {
    this.client = new Redis(config.values.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      // onApplicationShutdown runs after HTTP requests have drained. No command
      // needs a half-close grace period; zero also avoids ioredis keeping a
      // 2-second fallback timer when a failed connection is already closed.
      disconnectTimeout: 0,
      commandTimeout: 3000,
      enableOfflineQueue: false,
      retryStrategy: (attempt) => Math.min(attempt * 250, 3000),
    });
    // No driver errors are printed: they may include hostnames or credentials.
    this.client.on('error', () => operationalLog('redis_connection_failed'));
    void this.client.connect().catch(() => undefined);
  }

  async ping(): Promise<void> {
    if (await this.client.ping() !== 'PONG') throw new Error('Redis unavailable');
  }

  onApplicationShutdown(): void {
    this.client.disconnect();
  }
}
