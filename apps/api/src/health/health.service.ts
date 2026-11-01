import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../queue/redis.service.js';

@Injectable()
export class HealthService {
  constructor(private readonly database: DatabaseService, private readonly redis: RedisService) {}

  async ready(): Promise<boolean> {
    const results = await Promise.allSettled([this.database.ping(), this.redis.ping()]);
    return results.every((result) => result.status === 'fulfilled');
  }
}
