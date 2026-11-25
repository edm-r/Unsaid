import { Module } from '@nestjs/common';
import { FoundationModule } from '../foundation.module.js';
import { BootstrapService } from '../couples/bootstrap.service.js';
import { CouplesService } from '../couples/couples.service.js';
import { CouplesController } from '../couples/couples.controller.js';
import { SeparationController } from '../couples/separation.controller.js';
import { SeparationService } from '../couples/separation.service.js';
import { SeparationLedgerService } from '../couples/separation-ledger.service.js';
import { SeparationWorker } from '../couples/separation-worker.js';
import { AuthConfig } from './auth-config.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { IdempotencyService } from './idempotency.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { AuthGuard } from './auth.guard.js';
import { RevocationService } from './revocation.service.js';

@Module({
  imports: [FoundationModule],
  controllers: [AuthController, CouplesController, SeparationController],
  providers: [AuthConfig, AuthService, IdempotencyService, BootstrapService, CouplesService, RateLimitService, AuthGuard, RevocationService,
    SeparationService, SeparationLedgerService, SeparationWorker],
  exports: [AuthConfig, AuthService, AuthGuard, IdempotencyService, RateLimitService, BootstrapService, CouplesService, FoundationModule, RevocationService,
    SeparationService, SeparationLedgerService, SeparationWorker],
})
export class AuthModule {}
