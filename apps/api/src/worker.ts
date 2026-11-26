import 'reflect-metadata';
import { createServer } from 'node:http';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';
import { ChatWorker } from './discussions/chat-worker.js';
import { ClosureWorker } from './discussions/closure-worker.js';
import { SeparationWorker } from './couples/separation-worker.js';
import { NoteOutboxRunner } from './notes/note-outbox-runner.js';
import { NoteOutboxService } from './notes/note-outbox.service.js';
import { AuthConfig } from './auth/auth-config.js';
import { MailRunner } from './mail/mail-runner.js';
import { GmailTransport } from './mail/gmail-transport.js';
import { ConfigService } from './config/config.service.js';
import { DatabaseService } from './database/database.service.js';
import { HealthService } from './health/health.service.js';
import { createFoundationWorker } from './queue/foundation-worker.js';
import { operationalLog } from './common/operational-log.js';
import { NotificationsWorker } from './notifications/notifications-worker.js';

async function main() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: false, abortOnError: false });
  const config = app.get(ConfigService).values;
  const separation = app.get(SeparationWorker);
  await separation.start();
  const { worker, connection } = createFoundationWorker(config, app.get(DatabaseService));
  const mail = new MailRunner(app.get(DatabaseService), app.get(AuthConfig), config, new GmailTransport());
  await mail.start();
  const notes = new NoteOutboxRunner(app.get(DatabaseService), app.get(NoteOutboxService), config);
  await notes.start();
  const chat = app.get(ChatWorker);
  await chat.start();
  const closure = app.get(ClosureWorker);
  await closure.start();
  const notifications = app.get(NotificationsWorker);
  await notifications.start();
  const server = createServer((_request, response) => {
    if (_request.url !== '/health/ready') {
      response.writeHead(404).end();
      return;
    }
    void app.get(HealthService).ready().then((ready) => {
      const healthy = ready && worker.isRunning() && connection.status === 'ready' && mail.isRunning() && notes.isRunning() && chat.healthy() && closure.healthy() && separation.healthy() && notifications.healthy();
      response.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ service: 'unsaid-worker', status: healthy ? 'ok' : 'unavailable', revision: config.revision }));
    }).catch(() => response.writeHead(503).end());
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.listen(config.workerPort, '0.0.0.0');
  operationalLog('worker_started');
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    const httpClosed = new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    const deadline = setTimeout(() => process.exit(1), 25000);
    deadline.unref();
    void Promise.all([httpClosed, worker.close(), mail.close(), notes.close(), chat.close(), closure.close(), separation.close(), notifications.close()]).then(async () => {
      connection.disconnect();
      await app.close();
      operationalLog('worker_stopped');
    }).catch(() => process.exit(1));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

void main().catch(() => {
  operationalLog('worker_start_failed');
  process.exit(1);
});
