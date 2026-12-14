import { ChatWorker } from '../src/discussions/chat-worker.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { RedisService } from '../src/queue/redis.service.js';
import type { ConfigService } from '../src/config/config.service.js';
import type { MediaStorageService } from '../src/media/media-storage.service.js';
import type { Transaction } from '../src/database/transactions.js';
const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;

describe('bounded orphan reconciliation after a crash or late PUT', () => {
  it('preserves current references and grace, queues only old orphans, and advances one page', async () => {
    const old = new Date(Date.now() - 700000); const queued: string[] = []; const seen: (string | undefined)[] = [];
    const tx = {
      mediaAsset: { findMany: async () => [{ objectKey: 'accepted' }] },
      mediaFragment: { findMany: async () => [{ objectKey: 'current-fragment' }] },
      voiceUpload: { findMany: async () => [{ assembledKey: 'leased-finalization' }] },
      mediaPurge: { upsert: async (input: { where: { objectKey: string } }) => { queued.push(input.where.objectKey); } },
    };
    const database = { client: { $transaction: <T>(run: (value: Transaction) => Promise<T>) => run(tx as unknown as Transaction) } };
    const storage = { inventory: async (cursor?: string) => { seen.push(cursor); return { next: 'page2', objects: [
      ...['accepted', 'current-fragment', 'leased-finalization', 'crash-orphan'].map((key) => ({ key, modifiedAt: old })),
      { key: 'new-put-in-progress', modifiedAt: new Date() },
    ] }; } };
    const worker = new ChatWorker(database as unknown as DatabaseService, {} as RedisService, {} as ConfigService, storage as MediaStorageService);
    await worker.sweep(); await worker.sweep();
    expect(queued).toEqual(['crash-orphan', 'crash-orphan']); expect(seen).toEqual([undefined, 'page2']);
  });
  it('retains a successful delete tombstone for late writes instead of losing its identity', async () => {
    const remove = jest.fn(async () => undefined); const updates: unknown[] = [];
    const tx = { voiceUpload: { findMany: async () => [] }, mediaPurge: {
      findMany: async () => [{ objectKey: 'old-key', createdAt: new Date(), attempts: 0 }],
      updateMany: async (input: unknown) => { updates.push(input); }, deleteMany: jest.fn(async () => undefined),
    }, mediaAsset: { findUnique: async () => null } };
    const database = { client: tx };
    const worker = new ChatWorker(database as unknown as DatabaseService, {} as RedisService, {} as ConfigService,
      { remove, settings: { enabled: false } } as unknown as MediaStorageService);
    await worker.clean(); await worker.clean();
    expect(remove).toHaveBeenCalledTimes(2); expect(tx.mediaPurge.deleteMany).not.toHaveBeenCalled(); expect(updates).toHaveLength(2);
  });
});
