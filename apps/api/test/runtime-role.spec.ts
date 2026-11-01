import { configureRuntimeRole, permittedDatabase, verifyRuntimeRole, type RoleSqlClient } from '../src/operations/configure-runtime-role.js';

const syntheticPassword = Buffer.alloc(32, 7).toString('base64');
const safeFlags = { name: 'unsaid_app', rolcanlogin: true, rolsuper: false, rolcreatedb: false,
  rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolinherit: false };
const safeRights = { membership: false, schema_create: false, schema_usage: true,
  database_create: false, database_temp: false, migration_access: false };

class RecordingClient implements RoleSqlClient {
  readonly statements: string[] = [];
  constructor(private readonly respond: (sql: string) => Record<string, unknown>[] = () => []) {}
  async query(sql: string) { this.statements.push(sql); return { rows: this.respond(sql) }; }
}

function administrator(options: { owned?: boolean; wrongDatabase?: boolean; failure?: boolean } = {}) {
  return new RecordingClient((sql) => {
    if (sql.includes('session_user AS administrator')) return [{ database: options.wrongDatabase ? 'another_database' : 'unsaid_staging', administrator: 'unsaid', rolsuper: true }];
    if (sql.includes('AS owned')) return [{ owned: options.owned ?? false }];
    if (sql.startsWith('ALTER ROLE') && sql.includes(' PASSWORD ') && options.failure) {
      throw Error(`sensitive PostgreSQL diagnostic ${syntheticPassword}`);
    }
    return [];
  });
}

function application(overrides: Record<string, unknown> = {}, acceptsDdl = false) {
  return new RecordingClient((sql) => {
    if (sql.includes('rolcanlogin')) return [{ ...safeFlags, ...overrides }];
    if (sql.includes('AS migration_access')) return [{ ...safeRights, ...overrides }];
    if (sql.startsWith('SELECT c.relname')) return [{ relname: 'User', dml: true, elevated: false }];
    if (sql.startsWith('CREATE TABLE') && !acceptsDdl) throw Object.assign(Error('Permission denied'), { code: '42501' });
    return [];
  });
}

describe('operator runtime role safeguards', () => {
  it('allows test databases only behind the explicit isolated integration guard', () => {
    expect(permittedDatabase('unsaid_staging', {})).toBe(true);
    expect(permittedDatabase('unsaid_test_foundation', {})).toBe(false);
    expect(permittedDatabase('unsaid_test_foundation', { NODE_ENV: 'test', ALLOW_SERVER_INTEGRATION_TESTS: '1' })).toBe(true);
    expect(permittedDatabase('production', { NODE_ENV: 'test', ALLOW_SERVER_INTEGRATION_TESTS: '1' })).toBe(false);
  });

  it('rejects malformed credentials and database identifiers before any SQL', async () => {
    for (const password of ['', "'; DROP DATABASE unsaid_staging; --", Buffer.alloc(31).toString('base64')]) {
      const client = administrator();
      await expect(configureRuntimeRole(client, 'unsaid_staging', password)).rejects.toThrow('configuration failed');
      expect(client.statements).toEqual([]);
    }
    const client = administrator();
    await expect(configureRuntimeRole(client, 'unsaid_staging; --', syntheticPassword)).rejects.toThrow();
    expect(client.statements).toEqual([]);
  });

  it('disables statement and error logging before password SQL and excludes migrations after broad grants', async () => {
    const client = administrator();
    await configureRuntimeRole(client, 'unsaid_staging', syntheticPassword);
    const passwordIndex = client.statements.findIndex((sql) => sql.includes(' PASSWORD '));
    for (const setting of ["SET LOCAL log_statement = 'none'", "SET LOCAL log_min_error_statement = 'panic'", 'SET LOCAL log_min_duration_statement = -1', 'SET LOCAL log_min_duration_sample = -1']) {
      expect(client.statements.indexOf(setting)).toBeLessThan(passwordIndex);
    }
    const grantIndex = client.statements.findIndex((sql) => sql.startsWith('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES'));
    const revokeIndex = client.statements.findIndex((sql) => sql.startsWith('REVOKE ALL ON TABLE public._prisma_migrations'));
    expect(revokeIndex).toBeGreaterThan(grantIndex);
    expect(client.statements.at(-1)).toBe('COMMIT');
  });

  it('rolls back and hides server diagnostics that could contain password SQL', async () => {
    const client = administrator({ failure: true });
    await expect(configureRuntimeRole(client, 'unsaid_staging', syntheticPassword)).rejects.toThrow(/^Runtime database role configuration failed$/);
    expect(client.statements.at(-1)).toBe('ROLLBACK');
    expect(client.statements).not.toContain('COMMIT');
  });

  it('refuses another database and unexpected owned data without dropping anything', async () => {
    for (const options of [{ wrongDatabase: true }, { owned: true }]) {
      const client = administrator(options);
      await expect(configureRuntimeRole(client, 'unsaid_staging', syntheticPassword)).rejects.toThrow();
      expect(client.statements.at(-1)).toBe('ROLLBACK');
      expect(client.statements.some((sql) => /DROP|REASSIGN/.test(sql))).toBe(false);
    }
  });

  it('verifies effective rights, reads no private rows, and rolls back the denied DDL probe', async () => {
    const client = application();
    await expect(verifyRuntimeRole(client)).resolves.toBeUndefined();
    expect(client.statements).toContain('SELECT 1 FROM public."User" LIMIT 0');
    expect(client.statements.at(-1)).toBe('ROLLBACK');
  });

  it.each([{ rolsuper: true }, { rolinherit: true }, { membership: true }, { database_temp: true }, { migration_access: true }])('rejects unsafe effective permissions: %p', async (override) => {
    await expect(verifyRuntimeRole(application(override))).rejects.toThrow('configuration failed');
  });

  it('fails if DDL unexpectedly succeeds and still rolls back its test table', async () => {
    const client = application({}, true);
    await expect(verifyRuntimeRole(client)).rejects.toThrow('configuration failed');
    expect(client.statements.at(-1)).toBe('ROLLBACK');
  });
});
