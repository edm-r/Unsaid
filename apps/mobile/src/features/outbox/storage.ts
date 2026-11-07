import { discussionResponseSchema, noteCardSchema, voiceUploadManifestSchema, chatTextSchema, noteContentSchema, type DiscussionResponse, type Bootstrap, type NoteCard } from '@unsaid/contracts';
import { z } from 'zod';
import type { DurableVoice } from '../discussions/voice-types';
import { voiceManifest } from './voice-adapter';
export type { DurableVoice } from '../discussions/voice-types';

export type OutboxState = 'PENDING' | 'SENDING' | 'ACKNOWLEDGED' | 'FAILED';
export interface OutboxEntry {
  operationId: string;
  accountId: string;
  coupleId: string;
  kind: 'CREATE_NOTE' | 'SEND_TEXT' | 'SEND_VOICE';
  discussionId: string | null;
  voiceJson: string | null;
  uploadId: string | null;
  content: string | null;
  localOrder: number;
  createdAt: string;
  updatedAt: string;
  lastAttemptAt: string | null;
  state: OutboxState;
  attempts: number;
  lastError: string | null;
}
export type EnqueueMessage = Pick<OutboxEntry, 'operationId' | 'accountId' | 'coupleId' | 'createdAt'> & { discussionId: string } & ({ kind: 'SEND_TEXT'; content: string } | { kind: 'SEND_VOICE'; voice: DurableVoice });
export type VoiceCleanup = { operationId: string; accountId: string; coupleId: string; discussionId: string; token: string };
export type KnownDiscussionsPage = { items: NoteCard[]; nextCursor: string | null; resetCursor?: boolean };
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
  enqueueMessage(input: EnqueueMessage): Promise<OutboxEntry>;
  setUpload(operationId: string, uploadId: string): Promise<void>;
  saveDiscussion(accountId: string, response: DiscussionResponse): Promise<void>;
  loadDiscussion(accountId: string, coupleId: string, discussionId: string): Promise<DiscussionResponse | null>;
  listDiscussions(accountId: string, coupleId: string, cursor?: string, limit?: number): Promise<KnownDiscussionsPage>;
  purgeDiscussion(accountId: string, coupleId: string, discussionId: string): Promise<void>;
  listVoiceCleanup(accountId: string): Promise<VoiceCleanup[]>;
  finishVoiceCleanup(operationId: string): Promise<void>;
  list(accountId: string, coupleId?: string): Promise<OutboxEntry[]>;
  listCoupleIds(accountId: string): Promise<string[]>;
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
  invalidateDiscussion?(accountId: string, discussionId: string): Promise<void>;
  isDiscussionInvalidated?(accountId: string, discussionId: string): Promise<boolean>;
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
  'IDEMPOTENCY_CONFLICT', 'IDEMPOTENCY_KEY_EXPIRED', 'NOTE_UNAVAILABLE', 'DISCUSSION_UNAVAILABLE', 'VOICE_UPLOAD_UNAVAILABLE', 'VOICE_UPLOAD_CONFLICT', 'VOICE_INVALID', 'REQUEST_FAILED', 'PROCESS_INTERRUPTED']);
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
      if (!version || version.user_version > 2) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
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
      if (version.user_version < 2) await this.transaction(db, async () => {
        // Keep the existing filename/key and every note operation/order/tombstone.
        await db.execAsync(`ALTER TABLE outbox RENAME TO outbox_v1;
          CREATE TABLE outbox (
            localOrder INTEGER PRIMARY KEY AUTOINCREMENT,
            operationId TEXT NOT NULL UNIQUE, accountId TEXT NOT NULL, coupleId TEXT NOT NULL,
            kind TEXT NOT NULL CHECK(kind IN ('CREATE_NOTE','SEND_TEXT','SEND_VOICE')),
            discussionId TEXT, content TEXT, voiceJson TEXT, uploadId TEXT,
            createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, lastAttemptAt TEXT,
            state TEXT NOT NULL CHECK(state IN ('PENDING','SENDING','ACKNOWLEDGED','FAILED')),
            attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0), lastError TEXT,
            CHECK ((kind='CREATE_NOTE' AND discussionId IS NULL) OR (kind!='CREATE_NOTE' AND discussionId IS NOT NULL)),
            CHECK ((state IN ('ACKNOWLEDGED','FAILED') AND content IS NULL AND voiceJson IS NULL)
              OR (state IN ('PENDING','SENDING') AND ((kind='SEND_VOICE' AND content IS NULL AND voiceJson IS NOT NULL)
              OR (kind!='SEND_VOICE' AND content IS NOT NULL AND voiceJson IS NULL))))
          );
          INSERT INTO outbox(localOrder,operationId,accountId,coupleId,kind,content,createdAt,updatedAt,lastAttemptAt,state,attempts,lastError)
            SELECT localOrder,operationId,accountId,coupleId,kind,content,createdAt,updatedAt,lastAttemptAt,state,attempts,lastError FROM outbox_v1;
          DROP TABLE outbox_v1;
          CREATE INDEX outbox_scope ON outbox(accountId,coupleId,localOrder);
          CREATE INDEX outbox_discussion ON outbox(accountId,coupleId,discussionId,localOrder);
          CREATE TABLE known_discussions(accountId TEXT NOT NULL,coupleId TEXT NOT NULL,discussionId TEXT NOT NULL,version INTEGER NOT NULL,openedAt TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(accountId,coupleId,discussionId));
          CREATE INDEX known_discussions_order ON known_discussions(accountId,coupleId,openedAt DESC,discussionId DESC);
          CREATE TABLE denied_discussions(accountId TEXT NOT NULL,discussionId TEXT NOT NULL,PRIMARY KEY(accountId,discussionId));
          CREATE TABLE voice_cleanup(operationId TEXT PRIMARY KEY,accountId TEXT NOT NULL,coupleId TEXT NOT NULL,discussionId TEXT NOT NULL,token TEXT NOT NULL);
          PRAGMA user_version=2;`);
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
          if (previous.kind !== 'CREATE_NOTE' || previous.accountId !== input.accountId || previous.coupleId !== input.coupleId) throw new OutboxStorageError('STORAGE_CONFLICT');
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
  enqueueMessage(input: EnqueueMessage) {
    return this.serial(async (db) => {
      const base = z.object({ operationId: z.uuid(), accountId: z.uuid(), coupleId: z.uuid(), discussionId: z.uuid(), createdAt: z.iso.datetime() });
      const valid = base.safeParse(input).success && (input.kind === 'SEND_TEXT' ? chatTextSchema.safeParse(input.content).success
        : input.kind === 'SEND_VOICE' && /^[a-f0-9]{64}$/.test(input.voice.token)
          && input.voice.operationId === input.operationId && input.voice.accountId === input.accountId
          && input.voice.coupleId === input.coupleId && input.voice.discussionId === input.discussionId
          && input.voice.mime === 'audio/ogg' && voiceUploadManifestSchema.safeParse(voiceManifest(input.voice)).success);
      if (!valid) throw new OutboxStorageError('STORAGE_INVALID_INPUT');
      if (await this.protection?.isDiscussionInvalidated?.(input.accountId, input.discussionId)) throw new OutboxStorageError('STORAGE_FINALIZED');
      return this.transaction(db, async () => {
        const known = await db.getFirstAsync('SELECT discussionId FROM known_discussions WHERE accountId=? AND coupleId=? AND discussionId=?', input.accountId, input.coupleId, input.discussionId);
        const denied = await db.getFirstAsync('SELECT discussionId FROM denied_discussions WHERE accountId=? AND discussionId=?', input.accountId, input.discussionId);
        if (!known || denied) throw new OutboxStorageError('STORAGE_FINALIZED');
        const content = input.kind === 'SEND_TEXT' ? input.content : null;
        const voiceJson = input.kind === 'SEND_VOICE' ? JSON.stringify({ accountId: input.accountId, coupleId: input.coupleId, discussionId: input.discussionId,
          operationId: input.operationId, token: input.voice.token, mime: 'audio/ogg', codec: 'opus', channels: 1,
          byteSize: input.voice.byteSize, sha256: input.voice.sha256, durationMs: input.voice.durationMs,
          chunks: input.voice.chunks.map(({ index, byteSize, sha256 }) => ({ index, byteSize, sha256 })) }) : null;
        const previous = await db.getFirstAsync<OutboxEntry>('SELECT * FROM outbox WHERE operationId=?', input.operationId);
        if (previous) {
          if (previous.accountId !== input.accountId || previous.coupleId !== input.coupleId || previous.discussionId !== input.discussionId || previous.kind !== input.kind) throw new OutboxStorageError('STORAGE_CONFLICT');
          if (previous.state === 'ACKNOWLEDGED' || previous.state === 'FAILED') throw new OutboxStorageError('STORAGE_FINALIZED');
          if (previous.content !== content || previous.voiceJson !== voiceJson) throw new OutboxStorageError('STORAGE_CONFLICT');
          return previous;
        }
        await db.runAsync(`INSERT INTO outbox(operationId,accountId,coupleId,discussionId,kind,content,voiceJson,createdAt,updatedAt,state) VALUES(?,?,?,?,?,?,?,?,?,'PENDING')`, input.operationId,input.accountId,input.coupleId,input.discussionId,input.kind,content,voiceJson,input.createdAt,input.createdAt);
        const entry = await db.getFirstAsync<OutboxEntry>('SELECT * FROM outbox WHERE operationId=?',input.operationId);
        if (!entry) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
        return entry;
      });
    });
  }
  setUpload(operationId: string, uploadId: string) {
    return this.serial(async (db) => {
      if (!z.uuid().safeParse(uploadId).success) throw new OutboxStorageError('STORAGE_INVALID_INPUT');
      const previous = await db.getFirstAsync<OutboxEntry>('SELECT * FROM outbox WHERE operationId=?',operationId);
      if (previous?.uploadId && previous.uploadId !== uploadId) throw new OutboxStorageError('STORAGE_CONFLICT');
      await db.runAsync("UPDATE outbox SET uploadId=? WHERE operationId=? AND kind='SEND_VOICE' AND state IN ('PENDING','SENDING')",uploadId,operationId);
    });
  }
  saveDiscussion(accountId: string, response: DiscussionResponse) {
    return this.serial(async (db) => {
      const parsed = discussionResponseSchema.safeParse(response);
      if (!parsed.success || !z.uuid().safeParse(accountId).success || parsed.data.discussion.note.visibility !== 'SHARED') throw new OutboxStorageError('STORAGE_INVALID_INPUT');
      const next=parsed.data;
      if (await this.protection?.isDiscussionInvalidated?.(accountId,next.discussion.id) || await db.getFirstAsync('SELECT discussionId FROM denied_discussions WHERE accountId=? AND discussionId=?',accountId,next.discussion.id)) return;
      const previous=await db.getFirstAsync<{version:number;payload:string}>('SELECT version,payload FROM known_discussions WHERE accountId=? AND coupleId=? AND discussionId=?',accountId,next.coupleId,next.discussion.id);
      if (previous) {
        const old=discussionResponseSchema.parse(JSON.parse(previous.payload));
        if (previous.version>next.version || BigInt(old.discussion.lastSequence)>BigInt(next.discussion.lastSequence)
          || (previous.version===next.version && old.serverNow>next.serverNow)) return;
      }
      await db.runAsync(`INSERT INTO known_discussions(accountId,coupleId,discussionId,version,openedAt,payload) VALUES(?,?,?,?,?,?) ON CONFLICT(accountId,coupleId,discussionId) DO UPDATE SET version=excluded.version,openedAt=excluded.openedAt,payload=excluded.payload WHERE excluded.version>=known_discussions.version`,accountId,next.coupleId,next.discussion.id,next.version,new Date(next.discussion.openedAt).toISOString(),JSON.stringify(next));
    });
  }
  loadDiscussion(accountId: string,coupleId: string,discussionId: string) {
    return this.serial(async (db) => {
      if (await this.protection?.isInvalidated(accountId) || await this.protection?.isDiscussionInvalidated?.(accountId,discussionId)) return null;
      const denied=await db.getFirstAsync('SELECT discussionId FROM denied_discussions WHERE accountId=? AND discussionId=?',accountId,discussionId);
      if (denied) return null;
      const row=await db.getFirstAsync<{payload:string}>('SELECT payload FROM known_discussions WHERE accountId=? AND coupleId=? AND discussionId=?',accountId,coupleId,discussionId);
      if (!row) return null;
      const parsed=discussionResponseSchema.safeParse(JSON.parse(row.payload));
      if (!parsed.success || parsed.data.coupleId !== coupleId || parsed.data.discussion.id !== discussionId) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
      return parsed.data;
    });
  }
  listDiscussions(accountId: string, coupleId: string, cursor?: string, limit = 20): Promise<KnownDiscussionsPage> {
    if (!z.uuid().safeParse(accountId).success || !z.uuid().safeParse(coupleId).success ||
      (cursor !== undefined && !z.uuid().safeParse(cursor).success) || !Number.isSafeInteger(limit) || limit < 1 || limit > 20) {
      return Promise.reject(new OutboxStorageError('STORAGE_INVALID_INPUT'));
    }
    return this.serial(async (db) => {
      const empty = { items: [], nextCursor: null };
      if (await this.protection?.isInvalidated(accountId)) return empty;
      let anchor: { openedAt: string } | null = null;
      if (cursor) {
        anchor = await db.getFirstAsync('SELECT openedAt FROM known_discussions WHERE accountId=? AND coupleId=? AND discussionId=?', accountId, coupleId, cursor);
        if (!anchor) return { ...empty, resetCursor: true };
      }
      // The lookahead reads only identifiers. At most one page of authenticated bodies is loaded.
      const rows = await db.getAllAsync<{ discussionId: string; openedAt: string }>(`SELECT k.discussionId,k.openedAt FROM known_discussions k
        WHERE k.accountId=? AND k.coupleId=?
        AND NOT EXISTS(SELECT 1 FROM denied_discussions d WHERE d.accountId=k.accountId AND d.discussionId=k.discussionId)
        ${anchor ? 'AND (k.openedAt<? OR (k.openedAt=? AND k.discussionId<?))' : ''}
        ORDER BY k.openedAt DESC,k.discussionId DESC LIMIT ?`, accountId, coupleId,
        ...(anchor ? [anchor.openedAt, anchor.openedAt, cursor!] : []), limit + 1);
      const items: NoteCard[] = [];
      const scanned = rows.slice(0, limit);
      for (const row of scanned) {
        if (await this.protection?.isDiscussionInvalidated?.(accountId, row.discussionId)) continue;
        const payload = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM known_discussions WHERE accountId=? AND coupleId=? AND discussionId=?', accountId, coupleId, row.discussionId);
        if (!payload) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
        const parsed = discussionResponseSchema.safeParse(JSON.parse(payload.payload));
        if (!parsed.success || parsed.data.coupleId !== coupleId || parsed.data.discussion.id !== row.discussionId ||
          new Date(parsed.data.discussion.openedAt).toISOString() !== row.openedAt) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
        const note = parsed.data.discussion.note;
        const common = { id: note.id, visibility: 'SHARED' as const, version: note.version, createdAt: note.createdAt,
          updatedAt: note.updatedAt, revealAt: note.revealAt, discussionId: row.discussionId, shareRequest: note.shareRequest };
        const card = note.ownership === 'AUTHOR' ? { ...common, ownership: 'AUTHOR' as const, operationId: note.operationId, excerpt: note.excerpt }
          : { ...common, ownership: 'PARTNER' as const, excerpt: note.excerpt };
        items.push(noteCardSchema.parse(card));
      }
      if (await this.protection?.isInvalidated(accountId)) return empty;
      const visible: NoteCard[] = [];
      for (const card of items) if (!await this.protection?.isDiscussionInvalidated?.(accountId, card.discussionId!)) visible.push(card);
      return { items: visible, nextCursor: rows.length > limit ? scanned[scanned.length - 1].discussionId : null };
    });
  }
  private async retainVoiceCleanup(db: OutboxDatabase,where: string,params: (string|number|null)[]) {
    const rows=await db.getAllAsync<OutboxEntry>(`SELECT * FROM outbox WHERE ${where} AND voiceJson IS NOT NULL`,...params);
    for (const row of rows) {
      const voice=JSON.parse(row.voiceJson!) as DurableVoice;
      await db.runAsync('INSERT OR IGNORE INTO voice_cleanup(operationId,accountId,coupleId,discussionId,token) VALUES(?,?,?,?,?)',row.operationId,row.accountId,row.coupleId,row.discussionId,voice.token);
    }
  }
  purgeDiscussion(accountId: string,coupleId: string,discussionId: string) {
    return this.serial(async (db) => {
      await this.transaction(db,async () => {
        await db.runAsync('INSERT OR IGNORE INTO denied_discussions(accountId,discussionId) VALUES(?,?)',accountId,discussionId);
        await this.retainVoiceCleanup(db,'accountId=? AND coupleId=? AND discussionId=?',[accountId,coupleId,discussionId]);
        await db.runAsync('DELETE FROM outbox WHERE accountId=? AND coupleId=? AND discussionId=?',accountId,coupleId,discussionId);
        await db.runAsync('DELETE FROM known_discussions WHERE accountId=? AND coupleId=? AND discussionId=?',accountId,coupleId,discussionId);
      });
      await this.checkpointAfterDelete(db);
    },() => this.protection?.invalidateDiscussion?.(accountId,discussionId) ?? this.protection?.invalidate(accountId) ?? Promise.resolve());
  }
  listVoiceCleanup(accountId: string) { return this.serial((db) => db.getAllAsync<VoiceCleanup>('SELECT * FROM voice_cleanup WHERE accountId=?',accountId)); }
  finishVoiceCleanup(operationId: string) { return this.serial(async (db) => { await db.runAsync('DELETE FROM voice_cleanup WHERE operationId=?',operationId); }); }
  list(accountId: string, coupleId?: string) {
    return this.serial(async (db) => {
      const entries = await db.getAllAsync<OutboxEntry>(`SELECT o.* FROM outbox o WHERE o.accountId=?
        ${coupleId === undefined ? '' : 'AND o.coupleId=?'}
        AND NOT EXISTS (SELECT 1 FROM denied_discussions d WHERE d.accountId=o.accountId AND d.discussionId=o.discussionId)
        ORDER BY o.localOrder`, accountId, ...(coupleId === undefined ? [] : [coupleId]));
      const denied = new Set<string>();
      for (const id of new Set(entries.flatMap(entry => entry.discussionId ? [entry.discussionId] : []))) {
        if (await this.protection?.isDiscussionInvalidated?.(accountId, id)) denied.add(id);
      }
      // An out-of-database invalidation survives a disk-full purge and process
      // restart. Neither hydration nor replay may expose those retained rows.
      return entries.filter(entry => !entry.discussionId || !denied.has(entry.discussionId));
    });
  }
  listCoupleIds(accountId: string) {
    return this.serial(async (db) => (await db.getAllAsync<{ coupleId: string }>(`SELECT coupleId FROM outbox WHERE accountId=?
      UNION SELECT coupleId FROM known_discussions WHERE accountId=? UNION SELECT coupleId FROM voice_cleanup WHERE accountId=?`,accountId,accountId,accountId)).map((row) => row.coupleId));
  }
  markSending(operationId: string) {
    return this.serial(async (db) => { const now = this.now(); await db.runAsync("UPDATE outbox SET state='SENDING', attempts=attempts+1, updatedAt=?, lastAttemptAt=?, lastError=NULL WHERE operationId=? AND state='PENDING'", now, now, operationId); });
  }
  markPending(operationId: string, code: string) {
    return this.serial(async (db) => { await db.runAsync("UPDATE outbox SET state='PENDING', updatedAt=?, lastError=? WHERE operationId=? AND state IN ('PENDING','SENDING')", this.now(), safeError(code), operationId); });
  }
  markFailed(operationId: string, code: string) {
    return this.serial(async (db) => {
      await this.transaction(db,async () => {
        await this.retainVoiceCleanup(db,"operationId=? AND state IN ('PENDING','SENDING')",[operationId]);
        await db.runAsync("UPDATE outbox SET state='FAILED', content=NULL, voiceJson=NULL, updatedAt=?, lastError=? WHERE operationId=? AND state IN ('PENDING','SENDING')",this.now(),safeError(code),operationId);
      });
      await this.checkpointAfterDelete(db);
    });
  }
  acknowledge(operationId: string) {
    return this.serial(async (db) => {
      await this.transaction(db,async () => {
        await this.retainVoiceCleanup(db,"operationId=? AND state IN ('PENDING','SENDING')",[operationId]);
        await db.runAsync("UPDATE outbox SET state='ACKNOWLEDGED', content=NULL, voiceJson=NULL, updatedAt=?, lastError=? WHERE operationId=? AND state IN ('PENDING','SENDING')",this.now(),null,operationId);
      });
      await this.checkpointAfterDelete(db);
    });
  }
  recoverSending() {
    return this.serial(async (db) => { await db.runAsync("UPDATE outbox SET state='PENDING', updatedAt=?, lastError='PROCESS_INTERRUPTED' WHERE state='SENDING'", this.now()); });
  }
  purgeAccount(accountId: string) {
    return this.serial(async (db) => {
      await this.transaction(db, async () => {
        await this.retainVoiceCleanup(db,'accountId=?',[accountId]);
        await db.runAsync('DELETE FROM known_discussions WHERE accountId=?',accountId);
        await db.runAsync('DELETE FROM outbox WHERE accountId=?', accountId);
        await db.runAsync('DELETE FROM bootstrap WHERE accountId=?', accountId);
      });
      await this.checkpointAfterDelete(db);
    }, () => this.protection?.invalidate(accountId) ?? Promise.resolve());
  }
  purgeCouple(accountId: string, coupleId: string) {
    return this.serial(async (db) => {
      await this.transaction(db, async () => {
        await this.retainVoiceCleanup(db,'accountId=? AND coupleId=?',[accountId,coupleId]);
        await db.runAsync('DELETE FROM known_discussions WHERE accountId=? AND coupleId=?',accountId,coupleId);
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
