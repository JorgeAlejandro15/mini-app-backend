import { randomUUID } from 'node:crypto';
import { KeyValueStore } from './key-value-store.port';

export interface RedisClient {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    ...args: Array<string | number>
  ): Promise<string | null>;
  del(key: string): Promise<number>;
  exists(key: string): Promise<number>;
  eval(
    script: string,
    numKeys: number,
    ...args: Array<string | number>
  ): Promise<unknown>;
  ping(): Promise<string>;
  quit(): Promise<string>;
}

const COMPARE_AND_DELETE = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
else
  return 0
end
`;

export class RedisKeyValueStore implements KeyValueStore {
  constructor(
    private readonly client: RedisClient,
    private readonly keyPrefix: string,
  ) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.client.get(this.name(key));
    return raw === null ? null : (JSON.parse(raw) as T);
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.client.set(
      this.name(key),
      JSON.stringify(value),
      'PX',
      ttlSeconds * 1000,
    );
  }

  async setIfAbsent<T>(
    key: string,
    value: T,
    ttlSeconds: number,
  ): Promise<T | null> {
    const result = await this.client.set(
      this.name(key),
      JSON.stringify(value),
      'PX',
      ttlSeconds * 1000,
      'NX',
      'GET',
    );
    return result === null ? null : (JSON.parse(result) as T);
  }

  async delete(key: string): Promise<void> {
    await this.client.del(this.name(key));
  }

  async deleteIfValue(key: string, value: unknown): Promise<void> {
    await this.client.eval(
      COMPARE_AND_DELETE,
      1,
      this.name(key),
      JSON.stringify(value),
    );
  }

  async exists(key: string): Promise<boolean> {
    return (await this.client.exists(this.name(key))) > 0;
  }

  async acquireLock(key: string, ttlMs: number): Promise<string | null> {
    const token = randomUUID();
    const result = await this.client.set(
      this.name(key),
      token,
      'PX',
      ttlMs,
      'NX',
    );
    return result === 'OK' ? token : null;
  }

  async releaseLock(key: string, token: string): Promise<void> {
    await this.client.eval(COMPARE_AND_DELETE, 1, this.name(key), token);
  }

  async ping(): Promise<void> {
    await this.client.ping();
  }

  async connect(): Promise<void> {
    const withConnect = this.client as RedisClient & {
      connect?: () => Promise<unknown>;
    };
    if (withConnect.connect) await withConnect.connect();
  }

  async close(): Promise<void> {
    await this.client.quit();
  }

  private name(key: string): string {
    return `${this.keyPrefix}:${key}`;
  }
}
