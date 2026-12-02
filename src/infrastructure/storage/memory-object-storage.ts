import type {
  ObjectStorage,
  StoredObject,
  StorageUsage,
} from './object-storage.port';

interface Entry {
  body: Buffer;
  contentType?: string;
  metadata?: Record<string, string>;
}

export class MemoryObjectStorage implements ObjectStorage {
  private readonly objects = new Map<string, Entry>();

  put(
    key: string,
    body: Buffer,
    contentType: string,
    metadata?: Record<string, string>,
  ): Promise<void> {
    this.objects.set(key, {
      body: Buffer.from(body),
      contentType,
      metadata: metadata ? { ...metadata } : undefined,
    });
    return Promise.resolve();
  }

  get(key: string): Promise<StoredObject | null> {
    const entry = this.objects.get(key);
    if (!entry) return Promise.resolve(null);
    const expiresAt = entry.metadata?.['expires-at'];
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      body: Buffer.from(entry.body),
      contentType: entry.contentType,
      metadata: entry.metadata ? { ...entry.metadata } : undefined,
    });
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  usage(prefix?: string): Promise<StorageUsage> {
    let bytes = 0;
    let objectCount = 0;
    for (const [key, entry] of this.objects.entries()) {
      if (prefix !== undefined && !key.startsWith(prefix)) continue;
      bytes += entry.body.byteLength;
      objectCount += 1;
    }
    return Promise.resolve({ objectCount, bytes });
  }

  ping(): Promise<void> {
    return Promise.resolve();
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
