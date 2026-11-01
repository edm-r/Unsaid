import { readFileSync } from 'node:fs';

export type Environment = NodeJS.ProcessEnv;

function secret(env: Environment, name: string): string | undefined {
  const value = env[name];
  const file = env[`${name}_FILE`];
  if (value !== undefined && file !== undefined) {
    throw new Error(`Configure only ${name} or ${name}_FILE`);
  }
  if (file !== undefined) {
    try {
      const result = readFileSync(file, 'utf8').replace(/\r?\n$/, '');
      if (!result) throw new Error('empty');
      return result;
    } catch {
      throw new Error(`Cannot read ${name}_FILE`);
    }
  }
  return value;
}

function integer(value: string | undefined, fallback: number, name: string, min: number, max: number): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid ${name}`);
  }
  return parsed;
}

export function databaseUrl(env: Environment = process.env): string {
  const supplied = secret(env, 'DATABASE_URL');
  if (supplied !== undefined) {
    try {
      const url = new URL(supplied);
      if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname || !url.pathname.slice(1)) {
        throw new Error('invalid');
      }
      return supplied;
    } catch {
      throw new Error('Invalid DATABASE_URL');
    }
  }
  const password = secret(env, 'POSTGRES_PASSWORD');
  if (!password) throw new Error('POSTGRES_PASSWORD or POSTGRES_PASSWORD_FILE is required');
  const host = env.DB_HOST ?? 'postgres';
  if (!/^[a-zA-Z0-9.-]+$/.test(host)) throw new Error('Invalid DB_HOST');
  const port = integer(env.DB_PORT, 5432, 'DB_PORT', 1, 65535);
  return `postgresql://${encodeURIComponent(env.DB_USER ?? 'unsaid')}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(env.DB_NAME ?? 'unsaid_staging')}`;
}

export function runtimeConfig(env: Environment = process.env) {
  const redisUrl = secret(env, 'REDIS_URL') ?? 'redis://redis:6379/0';
  try {
    const url = new URL(redisUrl);
    if (!['redis:', 'rediss:'].includes(url.protocol) || !url.hostname || !/^\/?(?:[0-9]|1[0-5])?$/.test(url.pathname)) {
      throw new Error('invalid');
    }
  } catch {
    throw new Error('Invalid REDIS_URL');
  }
  const queuePrefix = env.QUEUE_PREFIX ?? 'unsaid-v3';
  if (!/^[a-z0-9-]{1,64}$/.test(queuePrefix)) throw new Error('Invalid QUEUE_PREFIX');
  if (env.NODE_ENV === 'production' && !env.APP_REVISION) throw new Error('APP_REVISION is required in production');
  const revision = env.APP_REVISION ?? 'development';
  if (!/^(?:[0-9a-f]{40}|development)$/.test(revision)) throw new Error('Invalid APP_REVISION');
  return Object.freeze({
    revision,
    databaseUrl: databaseUrl(env),
    redisUrl,
    queuePrefix,
    port: integer(env.PORT, 3000, 'PORT', 1, 65535),
    workerPort: integer(env.WORKER_PORT, 3001, 'WORKER_PORT', 1, 65535),
  });
}

export type RuntimeConfig = ReturnType<typeof runtimeConfig>;
