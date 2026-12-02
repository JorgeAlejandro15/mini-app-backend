import { randomUUID } from 'node:crypto';
import { Clock } from '../../common/clock/clock';
import { KeyValueStore } from './key-value-store.port';

interface Entry {
  value: unknown;
  expiresAt: number;
  lockToken?: string;
}

export class MemoryKeyValueStore implements KeyValueStore {
  private readonly store = new Map<string, Entry>();

  constructor(private readonly clock: Clock) {}

  get<T>(key: string): Promise<T | null> {
    const entry = this.live(key);
    return Promise.resolve(entry ? (entry.value as T) : null);
  }

  set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.store.set(key, {
      value,
      expiresAt: this.clock.now().getTime() + ttlSeconds * 1000,
    });
    return Promise.resolve();
  }

  setIfAbsent<T>(key: string, value: T, ttlSeconds: number): Promise<T | null> {
    const existing = this.live(key);
    if (existing) return Promise.resolve(existing.value as T);
    return this.set(key, value, ttlSeconds).then(() => null);
  }

  delete(key: string): Promise<void> {
    this.store.delete(key);
    return Promise.resolve();
  }

  deleteIfValue(key: string, value: unknown): Promise<void> {
    const entry = this.live(key);
    if (entry && JSON.stringify(entry.value) === JSON.stringify(value)) {
      this.store.delete(key);
    }
    return Promise.resolve();
  }

  exists(key: string): Promise<boolean> {
    return Promise.resolve(this.live(key) !== undefined);
  }

  acquireLock(key: string, ttlMs: number): Promise<string | null> {
    if (this.live(key)) return Promise.resolve(null);
    const token = randomUUID();
    this.store.set(key, {
      value: token,
      expiresAt: this.clock.now().getTime() + ttlMs,
      lockToken: token,
    });
    return Promise.resolve(token);
  }

  releaseLock(key: string, token: string): Promise<void> {
    const entry = this.live(key);
    if (entry?.lockToken === token) this.store.delete(key);
    return Promise.resolve();
  }

  ping(): Promise<void> {
    return Promise.resolve();
  }

  connect(): Promise<void> {
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.store.clear();
    return Promise.resolve();
  }

  private live(key: string): Entry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.clock.now().getTime()) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }
}
