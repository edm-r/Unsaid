import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { createApp } from '../src/create-app.js';
import { ConfigService } from '../src/config/config.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { runtimeConfig } from '../src/config/runtime-config.js';
import { createFoundationWorker, FOUNDATION_QUEUE } from '../src/queue/foundation-worker.js';

// This suite is deliberately absent from the default test command. It is run
// inside the isolated test Compose project on EC2, never against staging data.
const config = runtimeConfig();
if (process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1' || process.env.NODE_ENV !== 'test'
  || !new URL(config.databaseUrl).pathname.startsWith('/unsaid_test_')
  || !config.queuePrefix.startsWith('unsaid-test-')) {
  throw new Error('Server integration tests require an explicitly isolated test database and queue prefix');
}

async function waitForReady(app: Awaited<ReturnType<typeof createApp>>) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await request(app.getHttpServer()).get('/health/ready');
    if (response.status === 200) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Isolated integration services did not become ready');
}

async function createWithEnvironment(override: NodeJS.ProcessEnv = {}) {
  const previous = { ...process.env };
  try {
    Object.assign(process.env, override);
    const app = await createApp();
    await app.init();
    return app;
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
}

describe('server foundation with real isolated dependencies', () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    app = await createWithEnvironment();
    await waitForReady(app);
  });
  afterAll(async () => { if (app) await app.close(); });

  it('probes PostgreSQL through Prisma and Redis, exposing only service/status/revision', async () => {
    const response = await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(response.body).toEqual({ service: 'unsaid-api', status: 'ok', revision: config.revision });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('executes a parameterized PostgreSQL transaction without retaining probe data', async () => {
    const client = app.get(DatabaseService).client;
    const marker = randomUUID();
    await client.$transaction(async (transaction) => {
      await transaction.$executeRaw`CREATE TEMPORARY TABLE foundation_probe (value text NOT NULL) ON COMMIT DROP`;
      await transaction.$executeRaw`INSERT INTO foundation_probe (value) VALUES (${marker})`;
      const rows = await transaction.$queryRaw<{ value: string }[]>`SELECT value FROM foundation_probe`;
      expect(rows).toEqual([{ value: marker }]);
    });
  });

  it.each(['DATABASE_URL', 'REDIS_URL'] as const)('fails readiness but preserves liveness when %s is unavailable', async (variable) => {
    const url = new URL(variable === 'DATABASE_URL' ? config.databaseUrl : config.redisUrl);
    url.hostname = '127.0.0.1';
    url.port = '1';
    const degraded = await createWithEnvironment({ [variable]: url.toString() });
    try {
      await request(degraded.getHttpServer()).get('/health/live').expect(200);
      const response = await request(degraded.getHttpServer()).get('/health/ready').expect(503);
      expect(response.body).toEqual({ statusCode: 503, error: 'SERVICE_UNAVAILABLE' });
      expect(JSON.stringify(response.body)).not.toMatch(/postgres|redis|127\.0\.0\.1|password/i);
    } finally {
      await degraded.close();
    }
    await request(app.getHttpServer()).get('/health/ready').expect(200);
  });

  it('does not echo an unknown request URL or query string', async () => {
    const response = await request(app.getHttpServer()).get('/private-secret?token=do-not-log').expect(404);
    expect(response.body).toEqual({ statusCode: 404, error: 'NOT_FOUND' });
  });

  it('processes a durable BullMQ probe through the separate worker and rejects unknown jobs', async () => {
    const queueConfig = { ...app.get(ConfigService).values, queuePrefix: `unsaid-test-${randomUUID()}` };
    const producerConnection = new Redis(queueConfig.redisUrl, { maxRetriesPerRequest: 1 });
    producerConnection.on('error', () => undefined);
    const queue = new Queue(FOUNDATION_QUEUE, { connection: producerConnection, prefix: queueConfig.queuePrefix });
    const events = new QueueEvents(FOUNDATION_QUEUE, {
      connection: { host: new URL(queueConfig.redisUrl).hostname, port: Number(new URL(queueConfig.redisUrl).port || 6379), db: Number(new URL(queueConfig.redisUrl).pathname.slice(1) || 0) },
      prefix: queueConfig.queuePrefix,
    });
    events.on('error', () => undefined);
    await events.waitUntilReady();
    const job = await queue.add('probe', {}, { attempts: 1 });
    expect(await job.getState()).toBe('waiting');
    const { worker, connection } = createFoundationWorker(queueConfig, app.get(DatabaseService));
    try {
      await worker.waitUntilReady();
      await expect(job.waitUntilFinished(events, 5000)).resolves.toEqual({ status: 'ok' });
      const invalid = await queue.add('unexpected', {}, { attempts: 1 });
      await expect(invalid.waitUntilFinished(events, 5000)).rejects.toThrow('Unsupported job');
    } finally {
      await worker.close();
      connection.disconnect();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
      producerConnection.disconnect();
    }
  });
});
