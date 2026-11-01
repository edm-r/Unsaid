import { Worker, UnrecoverableError } from 'bullmq';
import { Redis } from 'ioredis';
import type { RuntimeConfig } from '../config/runtime-config.js';
import type { DatabaseService } from '../database/database.service.js';
import { operationalLog } from '../common/operational-log.js';

export const FOUNDATION_QUEUE = 'foundation-health';

export function createFoundationWorker(config: RuntimeConfig, database: DatabaseService) {
  const connection = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
    connectTimeout: 3000,
    retryStrategy: (attempt) => Math.min(attempt * 250, 3000),
  });
  connection.on('error', () => operationalLog('worker_connection_failed'));
  const worker = new Worker(FOUNDATION_QUEUE, async (job) => {
    // Infrastructure probe only, with no product payload or public enqueue API.
    if (job.name !== 'probe') throw new UnrecoverableError('Unsupported job');
    await database.ping();
    return { status: 'ok' };
  }, { connection, prefix: config.queuePrefix, concurrency: 1 });
  worker.on('error', () => operationalLog('worker_connection_failed'));
  worker.on('failed', () => operationalLog('worker_job_failed'));
  return { worker, connection };
}
