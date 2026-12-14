const mockDb = { getFirstAsync: jest.fn(), execAsync: jest.fn(), runAsync: jest.fn(), closeAsync: jest.fn() };
const mockProtection = { prepareDirectoryAsync: jest.fn() };
const mockUnkeyed = { getFirstAsync: jest.fn(), execAsync: jest.fn(), closeAsync: jest.fn() };
jest.mock('expo', () => ({ requireNativeModule: jest.fn(() => mockProtection) }));
jest.mock('expo-sqlite', () => ({ defaultDatabaseDirectory: '/private/SQLite', openDatabaseAsync: jest.fn(async () => mockDb) }));
jest.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only', getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock('expo-crypto', () => ({ getRandomBytesAsync: jest.fn(async () => new Uint8Array(32).fill(7)) }));

describe('native encryption initialization fails closed', () => {
  beforeEach(() => {
    jest.resetModules();
    mockDb.getFirstAsync.mockReset(); mockDb.execAsync.mockReset(); mockDb.closeAsync.mockReset();
    mockProtection.prepareDirectoryAsync.mockReset().mockResolvedValue('/private/protected-outbox');
    mockUnkeyed.getFirstAsync.mockReset().mockRejectedValue(new Error('file is not a database'));
    mockUnkeyed.execAsync.mockReset(); mockUnkeyed.closeAsync.mockReset();
    jest.requireMock('expo-sqlite').openDatabaseAsync.mockReset().mockResolvedValueOnce(mockDb).mockResolvedValue(mockUnkeyed);
  });
  it('does not write SQL or create a key if SQLCipher is absent', async () => {
    mockDb.getFirstAsync.mockResolvedValue(null);
    const secure = jest.requireMock('expo-secure-store');
    const storage = await jest.requireActual('../src/features/outbox/storage-native').getOutboxStorage();
    await expect(storage.initialize()).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
    expect(mockDb.execAsync).not.toHaveBeenCalled(); expect(secure.setItemAsync).not.toHaveBeenCalled();
    expect(mockDb.closeAsync).toHaveBeenCalledTimes(1);
  });
  it('persists a device-only random key before the first keyed query and migration', async () => {
    mockDb.getFirstAsync.mockImplementation(async (sql: string) => sql === 'PRAGMA cipher_version' ? { cipher_version: '4.11' } : sql === 'PRAGMA user_version' ? { user_version: 1 } : sql === 'PRAGMA wal_checkpoint(TRUNCATE)' ? { busy: 0 } : { count: 0 });
    const secure = jest.requireMock('expo-secure-store'); secure.getItemAsync.mockResolvedValue(null);
    const storage = await jest.requireActual('../src/features/outbox/storage-native').getOutboxStorage();
    await storage.initialize();
    await storage.initialize();
    expect(secure.setItemAsync).toHaveBeenCalledWith('unsaid.outbox.sqlcipher.v1', '07'.repeat(32), { keychainAccessible: 'device-only' });
    expect(mockDb.execAsync.mock.calls[0][0]).toBe(`PRAGMA key = "x'${'07'.repeat(32)}'";`);
    expect(jest.requireMock('expo-sqlite').openDatabaseAsync).toHaveBeenCalledWith('outbox-v1.db', { useNewConnection: true }, '/private/protected-outbox');
    expect(mockProtection.prepareDirectoryAsync.mock.invocationCallOrder[0]).toBeLessThan(jest.requireMock('expo-sqlite').openDatabaseAsync.mock.invocationCallOrder[0]);
    expect(secure.setItemAsync.mock.invocationCallOrder[0]).toBeLessThan(mockDb.execAsync.mock.invocationCallOrder[0]);
    expect(mockUnkeyed.execAsync).toHaveBeenCalledWith('PRAGMA query_only = ON');
    expect(mockUnkeyed.getFirstAsync).toHaveBeenCalledWith('SELECT count(*) FROM sqlite_master');
    expect(mockUnkeyed.closeAsync).toHaveBeenCalledTimes(1);
    expect(jest.requireMock('expo-sqlite').openDatabaseAsync).toHaveBeenCalledTimes(2);
  });
  it('does not replace a malformed or unavailable key with a new one', async () => {
    mockDb.getFirstAsync.mockResolvedValue({ cipher_version: '4.11' });
    const secure = jest.requireMock('expo-secure-store'); secure.getItemAsync.mockResolvedValue('bad key');
    await expect((await jest.requireActual('../src/features/outbox/storage-native').getOutboxStorage()).initialize()).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
    expect(mockDb.execAsync).not.toHaveBeenCalled(); expect(secure.setItemAsync).not.toHaveBeenCalled();
  });
  it('never leaks native error text from failed key or database access', async () => {
    mockDb.getFirstAsync.mockResolvedValue({ cipher_version: '4.11' });
    const secure = jest.requireMock('expo-secure-store'); secure.getItemAsync.mockRejectedValue(new Error('a private token'));
    await expect((await jest.requireActual('../src/features/outbox/storage-native').getOutboxStorage()).initialize()).rejects.toEqual(expect.objectContaining({ message: 'STORAGE_UNAVAILABLE' }));
    expect(mockDb.execAsync).not.toHaveBeenCalled();
  });
  it('does not open SQLite or key storage when native backup protection fails', async () => {
    mockProtection.prepareDirectoryAsync.mockRejectedValue(new Error('private platform details'));
    await expect((await jest.requireActual('../src/features/outbox/storage-native').getOutboxStorage()).initialize()).rejects.toMatchObject({ message: 'STORAGE_UNAVAILABLE' });
    expect(jest.requireMock('expo-sqlite').openDatabaseAsync).not.toHaveBeenCalled();
    expect(jest.requireMock('expo-secure-store').getItemAsync).not.toHaveBeenCalled();
  });
  it('refuses an unusable directory from the native adapter', async () => {
    mockProtection.prepareDirectoryAsync.mockResolvedValue(null);
    await expect((await jest.requireActual('../src/features/outbox/storage-native').getOutboxStorage()).initialize()).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    expect(jest.requireMock('expo-sqlite').openDatabaseAsync).not.toHaveBeenCalled();
  });
  it.each(['readable', 'io-error'])('refuses a %s keyless verification instead of claiming encryption', async (failure) => {
    mockDb.getFirstAsync.mockImplementation(async (sql: string) => sql === 'PRAGMA cipher_version' ? { cipher_version: '4.11' } : sql === 'PRAGMA user_version' ? { user_version: 1 } : sql === 'PRAGMA wal_checkpoint(TRUNCATE)' ? { busy: 0 } : { count: 0 });
    jest.requireMock('expo-secure-store').getItemAsync.mockResolvedValue('07'.repeat(32));
    if (failure === 'readable') mockUnkeyed.getFirstAsync.mockResolvedValue({ count: 2 });
    else mockUnkeyed.getFirstAsync.mockRejectedValue(new Error('disk I/O private details'));
    await expect((await jest.requireActual('../src/features/outbox/storage-native').getOutboxStorage()).initialize()).rejects.toMatchObject({ code: failure === 'readable' ? 'ENCRYPTION_UNAVAILABLE' : 'STORAGE_UNAVAILABLE' });
    expect(mockUnkeyed.closeAsync).toHaveBeenCalledTimes(1);
    expect(mockDb.closeAsync).toHaveBeenCalledTimes(1);
  });
});
