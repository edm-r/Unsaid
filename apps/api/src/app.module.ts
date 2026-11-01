import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { FoundationModule } from './foundation.module.js';
import { HealthController } from './health/health.controller.js';

@Module({ imports: [FoundationModule, AuthModule], controllers: [HealthController] })
export class AppModule {}
