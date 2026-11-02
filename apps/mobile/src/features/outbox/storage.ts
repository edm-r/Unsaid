import { noteContentSchema, type Bootstrap } from '@unsaid/contracts';
import { z } from 'zod';

export type OutboxState = 'PENDING' | 'SENDING' | 'ACKNOWLEDGED' | 'FAILED';
export interface OutboxEntry {
  operationId: string;
  accountId: string;
  coupleId: string;
  kind: 'CREATE_NOTE';
  content: string | null;
  localOrder: number;
  createdAt: string;
  updatedAt: string;
  lastAttemptAt: string | null;
  state: OutboxState;
  attempts: number;
  lastError: string | null;
}
export type EnqueueNote = Pick<OutboxEntry, 'operationId' | 'accountId' | 'coupleId' | 'createdAt'> & { content: string };
export type StorageErrorCode = 'STORAGE_UNAVAILABLE' | 'STORAGE_FULL' | 'STORAGE_CLEANUP_UNAVAILABLE' | 'STORAGE_INVALID_INPUT' | 'STORAGE_CONFLICT' | 'STORAGE_FINALIZED' | 'ENCRYPTION_UNAVAILABLE';
export class OutboxStorageError extends Error {
  constructor(readonly code: StorageErrorCode) { super(code); this.name = 'OutboxStorageError'; }
}

// No native imports: the same SQL is exercised against real SQLite in the tests.
export interface OutboxDatabase {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: (string | number | null)[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...params: (string | number | null)[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: (string | number | null)[]): Promise<T[]>;
  closeAsync(): Promise<void>;
}
export interface OutboxStorage {
  initialize(): Promise<void>;
  enqueue(input: EnqueueNote): Promise<OutboxEntry>;
  list(accountId: string, coupleId?: string): Promise<OutboxEntry[]>;
  markSending(operationId: string): Promise<void>;
  markPending(operationId: string, safeCode: string): Promise<void>;
  markFailed(operationId: string, safeCode: string): Promise<void>;
  acknowledge(operationId: string): Promise<void>;
  purgeAccount(accountId: string): Promise<void>;
  purgeCouple(accountId: string, coupleId: string): Promise<void>;
  recoverSending(): Promise<void>;
  saveBootstrap(bootstrap: Bootstrap): Promise<void>;
  loadBootstrap(accountId: string): Promise<Bootstrap | null>;
  clearBootstrap(accountId: string): Promise<void>;
}
export interface BootstrapProtection {
  invalidate(accountId: string): Promise<void>;
  isInvalidated(accountId: string): Promise<boolean>;
  validate(accountId: string): Promise<void>;
}

const enqueueSchema = z.object({
  operationId: z.uuid(), accountId: z.uuid(), coupleId: z.uuid(),
  content: noteContentSchema, createdAt: z.iso.datetime(),
}).strict();
const bootstrapSchema = z.object({
  serverNow: z.iso.datetime(), version: z.number().int().nonnegative(),
  self: z.object({ id: z.uuid(), email: z.email().max(254) }), gate: z.literal('READY'),
  invitation: z.null(),
  couple: z.object({ id: z.uuid(), status: z.literal('ACTIVE'), partner: z.object({ id: z.uuid() }),
    givenNickname: z.object({ value: z.string().min(1).max(240), version: z.number().int().positive() }),
    receivedNickname: z.object({ value: z.string().min(1).max(240) }),
  }),
});
const safeErrors = new Set(['NETWORK_UNAVAILABLE', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED', 'SESSION_EXPIRED',
  'SESSION_REVOKED', 'COUPLE_NOT_READY', 'COUPLE_ACCESS_REVOKED', 'VALIDATION_ERROR',
  'IDEMPOTENCY_CONFLICT', 'IDEMPOTENCY_KEY_EXPIRED', 'NOTE_UNAVAILABLE', 'REQUEST_FAILED', 'PROCESS_INTERRUPTED']);
const safeError = (code: string) => safeErrors.has(code) ? code : 'REQUEST_FAILED';

function mappedError(error: unknown): OutboxStorageError {
  if (error instanceof OutboxStorageError) return error;
  // Inspect only in memory; never retain the native error, which can include SQL/payload.
  const native = error as { code?: unknown; message?: unknown } | null;
  const code = native?.code;
  const full = code === 13 || code === 'SQLITE_FULL' || (typeof code === 'number' && (code & 255) === 13)
    || (typeof native?.message === 'string' && /\bSQLITE_FULL\b|database or disk is full|no space left on device/i.test(native.message));
  return new OutboxStorageError(full ? 'STORAGE_FULL' : 'STORAGE_UNAVAILABLE');
}

/** Owns its connection exclusively. No caller can run SQL around this mutex.
 * Explicit transactions avoid Expo's exclusive transaction's second connection,
 * which would require applying the SQLCipher key again before BEGIN.
 */
export class SqliteOutboxStorage implements OutboxStorage {
  private queue: Promise<unknown> = Promise.resolve();
  private db: OutboxDatabase | null = null;
  constructor(private readonly openEncrypted: () => Promise<OutboxDatabase>, private readonly now = () => new Date().toISOString(), private readonly protection?: BootstrapProtection,
    private readonly verifyEncryptedPersistence?: (db: OutboxDatabase) => Promise<void>) {}

  private serial<T>(work: (db: OutboxDatabase) => Promise<T>, beforeOpen?: () => Promise<void>): Promise<T> {
    const result = this.queue.then(async () => {
      try { await beforeOpen?.(); await this.open(); return await work(this.db!); }
      catch (error) { throw mappedError(error); }
    });
    this.queue = result.catch(() => undefined);
    return result;
  }
  private async transaction<T>(db: OutboxDatabase, work: () => Promise<T>): Promise<T> {
    await db.execAsync('BEGIN IMMEDIATE');
    try { const result = await work(); await db.execAsync('COMMIT'); return result; }
    catch (error) {
      try { await db.execAsync('ROLLBACK'); } catch {
        // Never reuse an ambiguously open transaction after an I/O error.
        this.db = null;
        try { await db.closeAsync(); } catch { /* Preserve the safe original failure. */ }
      }
      throw error;
    }
  }
  private async checkpointAfterDelete(db: OutboxDatabase): Promise<void> {
    // Called after COMMIT/autocommit, never inside transaction(). A failure here
    // does not undo the logical deletion, and must never trigger a fake rollback.
    // Together with secure_delete this removes old WAL frames, but cannot promise
    // forensic erasure of flash wear-levelled blocks or external OS snapshots.
    try {
      const result = await db.getFirstAsync<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)');
      if (result?.busy !== 0) throw new Error();
    } catch { throw new OutboxStorageError('STORAGE_CLEANUP_UNAVAILABLE'); }
  }
  private async open(): Promise<void> {
    if (this.db) return;
    const db = await this.openEncrypted();
    try {
      await db.execAsync('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
      const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      if (!version || version.user_version > 1) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
      if (version.user_version === 0) await this.transaction(db, async () => {
        await db.execAsync(`CREATE TABLE outbox (
          localOrder INTEGER PRIMARY KEY AUTOINCREMENT,
          operationId TEXT NOT NULL UNIQUE, accountId TEXT NOT NULL, coupleId TEXT NOT NULL,
          kind TEXT NOT NULL CHECK(kind = 'CREATE_NOTE'), content TEXT,
          createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, lastAttemptAt TEXT,
          state TEXT NOT NULL CHECK(state IN ('PENDING','SENDING','ACKNOWLEDGED','FAILED')),
          attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0), lastError TEXT,
          CHECK ((state IN ('PENDING','SENDING') AND content IS NOT NULL) OR (state IN ('ACKNOWLEDGED','FAILED') AND content IS NULL))
        );
        CREATE INDEX outbox_scope ON outbox(accountId, coupleId, localOrder);
        CREATE TABLE bootstrap (accountId TEXT PRIMARY KEY, coupleId TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL);
        PRAGMA user_version = 1;`);
      });
      await db.runAsync("UPDATE outbox SET state='PENDING', updatedAt=?, lastError='PROCESS_INTERRUPTED' WHERE state='SENDING'", this.now());
      await this.verifyEncryptedPersistence?.(db);
      this.db = db;
    } catch (error) { try { await db.closeAsync(); } catch { /* Preserve safe original failure. */ } throw error; }
  }
  initialize() { return this.serial(async () => undefined); }
  enqueue(input: EnqueueNote) {
    return this.serial(async (db) => {
      if (!enqueueSchema.safeParse(input).success) throw new OutboxStorageError('STORAGE_INVALID_INPUT');
      return this.transaction(db, async () => {
        const previous = await db.getFirstAsync<OutboxEntry>('SELECT * FROM outbox WHERE operationId = ?', input.operationId);
        if (previous) {
          if (previous.accountId !== input.accountId || previous.coupleId !== input.coupleId) throw new OutboxStorageError('STORAGE_CONFLICT');
          if (previous.state === 'ACKNOWLEDGED' || previous.state === 'FAILED') throw new OutboxStorageError('STORAGE_FINALIZED');
          if (previous.content !== input.content) throw new OutboxStorageError('STORAGE_CONFLICT');
          return previous;
        }
        await db.runAsync(`INSERT INTO outbox(operationId,accountId,coupleId,kind,content,createdAt,updatedAt,state)
          VALUES(?,?,?,'CREATE_NOTE',?,?,?,'PENDING')`, input.operationId, input.accountId, input.coupleId, input.content, input.createdAt, input.createdAt);
        const result = await db.getFirstAsync<OutboxEntry>('SELECT * FROM outbox WHERE operationId = ?', input.operationId);
        if (!result) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
        return result;
      });
    });
  }
  list(accountId: string, coupleId?: string) {
    return this.serial((db) => coupleId === undefined
      ? db.getAllAsync<OutboxEntry>('SELECT * FROM outbox WHERE accountId = ? ORDER BY localOrder', accountId)
      : db.getAllAsync<OutboxEntry>('SELECT * FROM outbox WHERE accountId = ? AND coupleId = ? ORDER BY localOrder', accountId, coupleId));
  }
  markSending(operationId: string) {
    return this.serial(async (db) => { const now = this.now(); await db.runAsync("UPDATE outbox SET state='SENDING', attempts=attempts+1, updatedAt=?, lastAttemptAt=?, lastError=NULL WHERE operationId=? AND state='PENDING'", now, now, operationId); });
  }
  markPending(operationId: string, code: string) {
    return this.serial(async (db) => { await db.runAsync("UPDATE outbox SET state='PENDING', updatedAt=?, lastError=? WHERE operationId=? AND state IN ('PENDING','SENDING')", this.now(), safeError(code), operationId); });
  }
  markFailed(operationId: string, code: string) {
    return this.serial(async (db) => {
      await db.runAsync("UPDATE outbox SET state='FAILED', content=NULL, updatedAt=?, lastError=? WHERE operationId=? AND state IN ('PENDING','SENDING')", this.now(), safeError(code), operationId);
      await this.checkpointAfterDelete(db);
    });
  }
  acknowledge(operationId: string) {
    return this.serial(async (db) => {
      await db.runAsync("UPDATE outbox SET state='ACKNOWLEDGED', content=NULL, updatedAt=?, lastError=NULL WHERE operationId=? AND state IN ('PENDING','SENDING')", this.now(), operationId);
      await this.checkpointAfterDelete(db);
    });
  }
  recoverSending() {
    return this.serial(async (db) => { await db.runAsync("UPDATE outbox SET state='PENDING', updatedAt=?, lastError='PROCESS_INTERRUPTED' WHERE state='SENDING'", this.now()); });
  }
  purgeAccount(accountId: string) {
    return this.serial(async (db) => {
      await this.transaction(db, async () => {
        await db.runAsync('DELETE FROM outbox WHERE accountId=?', accountId);
        await db.runAsync('DELETE FROM bootstrap WHERE accountId=?', accountId);
      });
      await this.checkpointAfterDelete(db);
    }, () => this.protection?.invalidate(accountId) ?? Promise.resolve());
  }
  purgeCouple(accountId: string, coupleId: string) {
    return this.serial(async (db) => {
      await this.transaction(db, async () => {
        await db.runAsync('DELETE FROM outbox WHERE accountId=? AND coupleId=?', accountId, coupleId);
        await db.runAsync('DELETE FROM bootstrap WHERE accountId=? AND coupleId=?', accountId, coupleId);
      });
      await this.checkpointAfterDelete(db);
    }, () => this.protection?.invalidate(accountId) ?? Promise.resolve());
  }
  saveBootstrap(value: Bootstrap) {
    return this.serial(async (db) => {
      const parsed = bootstrapSchema.safeParse(value);
      if (!parsed.success) throw new OutboxStorageError('STORAGE_INVALID_INPUT');
      const next = parsed.data;
      const previous = await db.getFirstAsync<{ version: number }>('SELECT version FROM bootstrap WHERE accountId=?', next.self.id);
      if (previous && previous.version > next.version) return;
      // Zod strips all unrecognized fields, including any accidentally attached credentials.
      await db.runAsync(`INSERT INTO bootstrap(accountId,coupleId,version,payload) VALUES(?,?,?,?)
        ON CONFLICT(accountId) DO UPDATE SET coupleId=excluded.coupleId,version=excluded.version,payload=excluded.payload
        WHERE excluded.version >= bootstrap.version`, next.self.id, next.couple.id, next.version, JSON.stringify(next));
      // Only a freshly confirmed server bootstrap may make offline access eligible again.
      await this.protection?.validate(next.self.id);
    });
  }
  loadBootstrap(accountId: string) {
    return this.serial(async (db) => {
      if (await this.protection?.isInvalidated(accountId)) return null;
      const row = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM bootstrap WHERE accountId=?', accountId);
      if (!row) return null;
      const parsed = bootstrapSchema.safeParse(JSON.parse(row.payload));
      if (!parsed.success || parsed.data.self.id !== accountId) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
      return parsed.data;
    });
  }
  clearBootstrap(accountId: string) {
    return this.serial(async (db) => {
      await db.runAsync('DELETE FROM bootstrap WHERE accountId=?', accountId);
      await this.checkpointAfterDelete(db);
    }, () => this.protection?.invalidate(accountId) ?? Promise.resolve());
  }
}
