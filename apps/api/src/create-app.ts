import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response, NextFunction } from 'express';
import { AppModule } from './app.module.js';
import { SafeExceptionFilter } from './common/safe-exception.filter.js';
import { NotesRealtimeService } from './realtime/notes-realtime.service.js';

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
  app.get(NotesRealtimeService).attach(app.getHttpServer());
  return app;
}
