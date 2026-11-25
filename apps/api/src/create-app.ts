import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response, NextFunction } from 'express';
import { AppModule } from './app.module.js';
import { SafeExceptionFilter } from './common/safe-exception.filter.js';
import { NotesRealtimeService } from './realtime/notes-realtime.service.js';
import { ClosureService } from './discussions/closure.service.js';
import { DeletionLedgerService } from './discussions/deletion-ledger.service.js';
import { SeparationLedgerService } from './couples/separation-ledger.service.js';
import { SeparationService } from './couples/separation.service.js';

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
    abortOnError: false,
  });
  app.disable('x-powered-by');
  // Caddy is the sole proxy and the API port is never published on the host.
  // Caddy rebuilds X-Forwarded-For; do not trust an arbitrary client chain.
  app.set('trust proxy', 1);
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Request-Id', randomUUID());
    next();
  });
  app.useGlobalFilters(new SafeExceptionFilter());
  app.enableShutdownHooks();
  try {
    const ledger = app.get(DeletionLedgerService);
    if (ledger.settings.enabled) await ledger.fenceOpenRecords();
    const separations = app.get(SeparationLedgerService);
    if (separations.settings.enabled) await separations.fenceOpenRecords();
    await app.get(SeparationService).reconcileLedger();
    await app.get(ClosureService).reconcileLedger();
  } catch (error) { await app.close(); throw error; }
  app.get(NotesRealtimeService).attach(app.getHttpServer());
  return app;
}
