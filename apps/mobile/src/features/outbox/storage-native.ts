import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { requireNativeModule } from 'expo';
import { Platform } from 'react-native';
import { OutboxStorageError, SqliteOutboxStorage, type OutboxDatabase, type OutboxStorage } from './storage';

const KEY_NAME = 'unsaid.outbox.sqlcipher.v1';
const KEY_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const OUTBOX_DATABASE_NAME = 'outbox-v1.db';
const directories = new WeakMap<OutboxDatabase, string>();

async function openEncrypted() {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') throw new OutboxStorageError('ENCRYPTION_UNAVAILABLE');
  let db: SQLite.SQLiteDatabase | undefined;
  try {
    // The native module checks backup exclusion before SQLite can create any file.
    // It rejects safely instead of crashing the app if disk/protection is unavailable.
    const protection = requireNativeModule<{ prepareDirectoryAsync(): Promise<string> }>('UnsaidOutboxProtection');
    const directory = await protection.prepareDirectoryAsync();
    if (typeof directory !== 'string' || !directory.startsWith('/') || directory.includes('\0')) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
    db = await SQLite.openDatabaseAsync(OUTBOX_DATABASE_NAME, { useNewConnection: true }, directory);
    const cipher = await db.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version');
    if (!cipher?.cipher_version) throw new OutboxStorageError('ENCRYPTION_UNAVAILABLE');
    let key = await SecureStore.getItemAsync(KEY_NAME, KEY_OPTIONS);
    if (key === null) {
      key = Array.from(await Crypto.getRandomBytesAsync(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
      await SecureStore.setItemAsync(KEY_NAME, key, KEY_OPTIONS);
    }
    if (!/^[0-9a-f]{64}$/.test(key)) throw new OutboxStorageError('ENCRYPTION_UNAVAILABLE');
    // Strict hex only; the key never enters bound parameters, logs or error messages.
    await db.execAsync(`PRAGMA key = "x'${key}'";`);
    await db.getFirstAsync('SELECT count(*) FROM sqlite_master');
    directories.set(db, directory);
    return db;
  } catch (error) {
    try { await db?.closeAsync(); } catch { /* Never expose native error details. */ }
    if (error instanceof OutboxStorageError) throw error;
    throw new OutboxStorageError('STORAGE_UNAVAILABLE');
  }
}

async function verifyEncryptedPersistence(db: OutboxDatabase) {
  const directory = directories.get(db);
  if (!directory) throw new OutboxStorageError('ENCRYPTION_UNAVAILABLE');
  // Materialize the migrated pages before opening an independent, unkeyed handle.
  const checkpoint = await db.getFirstAsync<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)');
  if (checkpoint?.busy !== 0) throw new OutboxStorageError('STORAGE_UNAVAILABLE');
  const unkeyed = await SQLite.openDatabaseAsync(OUTBOX_DATABASE_NAME, { useNewConnection: true }, directory);
  let denied = false;
  try {
    await unkeyed.execAsync('PRAGMA query_only = ON');
    try { await unkeyed.getFirstAsync('SELECT count(*) FROM sqlite_master'); }
    catch (error) {
      // Expo SQLite wraps the native SQLite error. Inspect only the fixed NOTADB
      // reason in memory; never retain/log the error or accept generic I/O failure.
      const message = error instanceof Error ? error.message : '';
      if (/\bSQLITE_NOTADB\b|\bfile is not a database\b/i.test(message)) denied = true;
      else throw new OutboxStorageError('STORAGE_UNAVAILABLE');
    }
    if (!denied) throw new OutboxStorageError('ENCRYPTION_UNAVAILABLE');
  } finally { await unkeyed.closeAsync(); }
}

let storage: SqliteOutboxStorage | undefined;
const revokedKey = (accountId: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) throw new OutboxStorageError('STORAGE_INVALID_INPUT');
  return `unsaid.outbox.revoked.${accountId}`;
};
const revokedDiscussionKey = (accountId: string, discussionId: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(discussionId)) throw new OutboxStorageError('STORAGE_INVALID_INPUT');
  return `${revokedKey(accountId)}.discussion.${discussionId}`;
};
export async function getOutboxStorage(): Promise<OutboxStorage> {
  storage ??= new SqliteOutboxStorage(openEncrypted, undefined, {
    invalidate: (accountId) => SecureStore.setItemAsync(revokedKey(accountId), '1', KEY_OPTIONS),
    isInvalidated: async (accountId) => (await SecureStore.getItemAsync(revokedKey(accountId), KEY_OPTIONS)) !== null,
    validate: (accountId) => SecureStore.deleteItemAsync(revokedKey(accountId), KEY_OPTIONS),
    invalidateDiscussion: (accountId, discussionId) => SecureStore.setItemAsync(revokedDiscussionKey(accountId, discussionId), '1', KEY_OPTIONS),
    isDiscussionInvalidated: async (accountId, discussionId) => (await SecureStore.getItemAsync(revokedDiscussionKey(accountId, discussionId), KEY_OPTIONS)) !== null,
  }, verifyEncryptedPersistence);
  // Lazy opening lets purge/clear invalidate offline eligibility even when SQLite
  // cannot open (for example a full disk). Every operation owns initialization.
  return storage;
}
