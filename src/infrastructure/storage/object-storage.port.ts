export interface StoredObject {
  body: Buffer;
  contentType?: string;
  metadata?: Record<string, string>;
}

export interface StorageUsage {
  objectCount: number;
  bytes: number;
}

export interface ObjectStorage {
  put(
    key: string,
    body: Buffer,
    contentType: string,
    metadata?: Record<string, string>,
  ): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
  usage(prefix?: string): Promise<StorageUsage>;
  ping(): Promise<void>;
  close(): Promise<void>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
