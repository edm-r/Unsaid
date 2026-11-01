import { Module } from '@nestjs/common';
import { ConfigService } from './config/config.service.js';
import { DatabaseService } from './database/database.service.js';
import { HealthService } from './health/health.service.js';
import { RedisService } from './queue/redis.service.js';

@Module({
  providers: [ConfigService, DatabaseService, RedisService, HealthService],
  exports: [ConfigService, DatabaseService, RedisService, HealthService],
})
export class FoundationModule {}
