export interface KeyValueStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  setIfAbsent<T>(key: string, value: T, ttlSeconds: number): Promise<T | null>;
  delete(key: string): Promise<void>;
  deleteIfValue(key: string, value: unknown): Promise<void>;
  exists(key: string): Promise<boolean>;
  acquireLock(key: string, ttlMs: number): Promise<string | null>;
  releaseLock(key: string, token: string): Promise<void>;
  ping(): Promise<void>;
  connect(): Promise<void>;
  close(): Promise<void>;
}

export const KEY_VALUE_STORE = Symbol('KEY_VALUE_STORE');
