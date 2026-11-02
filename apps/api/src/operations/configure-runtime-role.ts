// Operator-only CLI. Docker removes the complete operations directory from the
// public API/worker image. Never log SQL, credentials or PostgreSQL diagnostics.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, escapeIdentifier, escapeLiteral, type ClientConfig } from 'pg';
import { readKeyFile } from '../auth/auth-crypto.js';

const ROLE = 'unsaid_app';
const ROLE_IDENTIFIER = escapeIdentifier(ROLE);
const FAILURE = 'Runtime database role configuration failed';

export interface RoleSqlClient {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

function validPassword(password: string): boolean {
  return /^[A-Za-z0-9+/]{43}=$/.test(password)
    && Buffer.from(password, 'base64').length === 32
    && Buffer.from(password, 'base64').toString('base64') === password;
}

export function permittedDatabase(database: string, environment: NodeJS.ProcessEnv): boolean {
  return database === 'unsaid_staging' || (environment.NODE_ENV === 'test'
    && environment.ALLOW_SERVER_INTEGRATION_TESTS === '1' && /^unsaid_test_[a-z0-9_]+$/.test(database));
}

/** Idempotent, transactional grants. The password is never a command argument. */
export async function configureRuntimeRole(client: RoleSqlClient, database: string, password: string): Promise<void> {
  if (!/^unsaid_(?:staging|test_[a-z0-9_]+)$/.test(database) || !validPassword(password)) throw Error(FAILURE);
  let started = false;
  try {
    await client.query('BEGIN');
    started = true;
    // Disable all statement/error sampling before issuing the PASSWORD command.
    // These settings are local to this administrative transaction.
    for (const setting of [
      "SET LOCAL log_statement = 'none'",
      "SET LOCAL log_min_error_statement = 'panic'",
      'SET LOCAL log_min_duration_statement = -1',
      'SET LOCAL log_min_duration_sample = -1',
      'SET LOCAL log_statement_sample_rate = 0',
      'SET LOCAL log_duration = off',
      "SET LOCAL password_encryption = 'scram-sha-256'",
    ]) await client.query(setting);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('unsaid-runtime-role-setup', 0))");
    const identity = (await client.query('SELECT current_database() AS database, session_user AS administrator, rolsuper FROM pg_roles WHERE rolname = session_user')).rows[0];
    if (identity?.database !== database || identity.administrator !== 'unsaid' || identity.rolsuper !== true) throw Error(FAILURE);
    const exists = (await client.query('SELECT oid FROM pg_roles WHERE rolname = $1', [ROLE])).rows.length > 0;
    if (!exists) await client.query(`CREATE ROLE ${ROLE_IDENTIFIER} NOLOGIN`);
    // Refuse unexpected ownership instead of dropping or reassigning user data.
    const owned = (await client.query("SELECT EXISTS (SELECT 1 FROM pg_shdepend WHERE refclassid = 'pg_authid'::regclass AND refobjid = (SELECT oid FROM pg_roles WHERE rolname = $1) AND deptype = 'o') AS owned", [ROLE])).rows[0];
    if (owned?.owned !== false) throw Error(FAILURE);
    const memberships = await client.query('SELECT parent.rolname, grantor.rolname AS grantor FROM pg_auth_members membership JOIN pg_roles parent ON parent.oid = membership.roleid JOIN pg_roles grantor ON grantor.oid = membership.grantor JOIN pg_roles member ON member.oid = membership.member WHERE member.rolname = $1', [ROLE]);
    for (const membership of memberships.rows) {
      if (typeof membership.rolname !== 'string' || typeof membership.grantor !== 'string') throw Error(FAILURE);
      await client.query(`REVOKE ${escapeIdentifier(membership.rolname)} FROM ${ROLE_IDENTIFIER} GRANTED BY ${escapeIdentifier(membership.grantor)} CASCADE`);
    }
    await client.query(`ALTER ROLE ${ROLE_IDENTIFIER} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD ${escapeLiteral(password)}`);
    await client.query(`ALTER ROLE ${ROLE_IDENTIFIER} RESET ALL`);
    await client.query(`ALTER ROLE ${ROLE_IDENTIFIER} IN DATABASE ${escapeIdentifier(database)} RESET ALL`);
    await client.query(`REVOKE ALL ON DATABASE ${escapeIdentifier(database)} FROM ${ROLE_IDENTIFIER}`);
    await client.query(`REVOKE CREATE, TEMPORARY ON DATABASE ${escapeIdentifier(database)} FROM PUBLIC`);
    await client.query(`GRANT CONNECT ON DATABASE ${escapeIdentifier(database)} TO ${ROLE_IDENTIFIER}`);
    await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await client.query(`REVOKE ALL ON SCHEMA public FROM ${ROLE_IDENTIFIER}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${ROLE_IDENTIFIER}`);
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${ROLE_IDENTIFIER}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE_IDENTIFIER}`);
    await client.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${ROLE_IDENTIFIER}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ROLE_IDENTIFIER}`);
    // A previous broad default grant must not survive this maintenance step.
    for (const schema of ['', ' IN SCHEMA public']) {
      await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE unsaid${schema} REVOKE ALL ON TABLES FROM ${ROLE_IDENTIFIER}`);
      await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE unsaid${schema} REVOKE ALL ON SEQUENCES FROM ${ROLE_IDENTIFIER}`);
    }
    await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE unsaid IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ROLE_IDENTIFIER}`);
    await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE unsaid IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${ROLE_IDENTIFIER}`);
    // This must follow the broad product-table grant, on every deployment.
    await client.query(`REVOKE ALL ON TABLE public._prisma_migrations FROM ${ROLE_IDENTIFIER}, PUBLIC`);
    await client.query('COMMIT');
    started = false;
  } catch {
    if (started) await client.query('ROLLBACK').catch(() => undefined);
    throw Error(FAILURE);
  }
}

/** A fresh authenticated connection verifies effective rights, including PUBLIC. */
export async function verifyRuntimeRole(client: RoleSqlClient): Promise<void> {
  const flags = (await client.query('SELECT current_user AS name, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolinherit FROM pg_roles WHERE rolname = current_user')).rows[0];
  if (flags?.name !== ROLE || flags.rolcanlogin !== true
    || ['rolsuper', 'rolcreatedb', 'rolcreaterole', 'rolreplication', 'rolbypassrls', 'rolinherit'].some((flag) => flags[flag] !== false)) throw Error(FAILURE);
  const rights = (await client.query(`SELECT
    EXISTS (SELECT 1 FROM pg_auth_members WHERE member = (SELECT oid FROM pg_roles WHERE rolname = current_user)) AS membership,
    has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
    has_schema_privilege(current_user, 'public', 'USAGE') AS schema_usage,
    has_database_privilege(current_user, current_database(), 'CREATE') AS database_create,
    has_database_privilege(current_user, current_database(), 'TEMPORARY') AS database_temp,
    has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS migration_access`)).rows[0];
  if (!rights || rights.schema_usage !== true
    || ['membership', 'schema_create', 'database_create', 'database_temp', 'migration_access'].some((flag) => rights[flag] !== false)) throw Error(FAILURE);
  const tables = await client.query("SELECT c.relname, has_table_privilege(current_user, c.oid, 'SELECT') AND has_table_privilege(current_user, c.oid, 'INSERT') AND has_table_privilege(current_user, c.oid, 'UPDATE') AND has_table_privilege(current_user, c.oid, 'DELETE') AS dml, has_table_privilege(current_user, c.oid, 'TRUNCATE,REFERENCES,TRIGGER') AS elevated FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND c.relname <> '_prisma_migrations'");
  if (tables.rows.length === 0) throw Error(FAILURE);
  for (const table of tables.rows) {
    if (typeof table.relname !== 'string' || table.dml !== true || table.elevated !== false) throw Error(FAILURE);
    // LIMIT 0 verifies SELECT without reading or printing any private row.
    await client.query(`SELECT 1 FROM public.${escapeIdentifier(table.relname)} LIMIT 0`);
  }
  const sequences = await client.query("SELECT has_sequence_privilege(current_user, c.oid, 'USAGE') AND has_sequence_privilege(current_user, c.oid, 'SELECT') AS usable, has_sequence_privilege(current_user, c.oid, 'UPDATE') AS elevated FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'S'");
  if (sequences.rows.some((sequence) => sequence.usable !== true || sequence.elevated !== false)) throw Error(FAILURE);
  let denied = false;
  await client.query('BEGIN');
  try {
    await client.query('CREATE TABLE public.__unsaid_runtime_permission_probe (id integer)');
  } catch (error) {
    denied = typeof error === 'object' && error !== null && 'code' in error && error.code === '42501';
  } finally { await client.query('ROLLBACK'); }
  if (!denied) throw Error(FAILURE);
}

async function main(): Promise<void> {
  const env = process.env;
  const database = env.DB_NAME ?? 'unsaid_staging';
  const port = Number(env.DB_PORT ?? 5432);
  const host = env.DB_HOST ?? 'postgres';
  if (env.UNSAID_OPERATOR_RUNTIME_ROLE !== '1' || env.DB_USER !== 'unsaid'
    || !permittedDatabase(database, env) || !/^[a-zA-Z0-9.-]+$/.test(host)
    || !Number.isSafeInteger(port) || port < 1 || port > 65535
    || !env.POSTGRES_PASSWORD_FILE || !env.APP_DATABASE_PASSWORD_FILE) throw Error(FAILURE);
  const password = readKeyFile(env.APP_DATABASE_PASSWORD_FILE).toString('base64');
  const adminPassword = readFileSync(env.POSTGRES_PASSWORD_FILE, 'utf8').replace(/\r?\n$/, '');
  if (!adminPassword) throw Error(FAILURE);
  const common: ClientConfig = { host, port, database, connectionTimeoutMillis: 3000, statement_timeout: 5000, query_timeout: 5000, application_name: 'unsaid-runtime-role-setup' };
  const admin = new Client({ ...common, user: 'unsaid', password: adminPassword });
  admin.on('error', () => undefined);
  try {
    await admin.connect();
    await configureRuntimeRole(admin, database, password);
  } finally { await admin.end().catch(() => undefined); }
  const application = new Client({ ...common, user: ROLE, password });
  application.on('error', () => undefined);
  try {
    await application.connect();
    await verifyRuntimeRole(application);
  } finally { await application.end().catch(() => undefined); }
  process.stdout.write('Runtime database role verified: restricted application permissions.\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(() => {
    process.stderr.write(`${FAILURE}; no credentials displayed.\n`);
    process.exitCode = 1;
  });
}
