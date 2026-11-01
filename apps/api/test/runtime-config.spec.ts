import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { databaseUrl, runtimeConfig } from '../src/config/runtime-config.js';

const base = { DATABASE_URL: 'postgresql://test:secret@postgres:5432/unsaid_test_config' };

describe('runtime configuration', () => {
  it('accepts the internal Compose URLs and immutable deployment revision', () => {
    const revision = 'a'.repeat(40);
    expect(runtimeConfig({ ...base, REDIS_URL: 'redis://redis:6379', APP_REVISION: revision })).toMatchObject({
      port: 3000, workerPort: 3001, redisUrl: 'redis://redis:6379', revision,
    });
  });

  it('reads a mounted password without exposing its reserved characters in the URL', () => {
    const directory = mkdtempSync(join(tmpdir(), 'unsaid-config-'));
    try {
      const file = join(directory, 'password');
      writeFileSync(file, 'p@ss:/word!\n', { mode: 0o600 });
      const url = new URL(databaseUrl({ POSTGRES_PASSWORD_FILE: file }));
      expect(decodeURIComponent(url.password)).toBe('p@ss:/word!');
      expect(url.hostname).toBe('postgres');
      expect(url.pathname).toBe('/unsaid_staging');
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it('rejects ambiguous secret sources', () => {
    expect(() => databaseUrl({ ...base, DATABASE_URL_FILE: '/secret' })).toThrow('Configure only DATABASE_URL or DATABASE_URL_FILE');
  });

  it.each([
    { DATABASE_URL: 'https://private-content@example.com' },
    { REDIS_URL: 'https://private-content@example.com' },
    { PORT: '65536' },
    { PORT: '' },
    { QUEUE_PREFIX: 'private:value' },
    { APP_REVISION: 'main' },
  ])('rejects invalid configuration with a sanitized error', (override) => {
    expect(() => runtimeConfig({ ...base, ...override })).toThrow();
    try { runtimeConfig({ ...base, ...override }); } catch (error) {
      expect(String(error)).not.toContain('private-content');
    }
  });

  it('does not report secret file content or filesystem details', () => {
    expect(() => databaseUrl({ DATABASE_URL_FILE: '/missing/secret/location' })).toThrow('Cannot read DATABASE_URL_FILE');
  });
});
