export interface RedisRunOptions {
  attempts?: number;
  wait?: (ms: number) => Promise<void>;
}

export interface RedisAvailability {
  canAttempt(): boolean;
  run<T>(operation: () => Promise<T>, options?: RedisRunOptions): Promise<T>;
  markFailure(): void;
  markSuccess(): void;
  isOpen(): boolean;
  isTransient(error: unknown): boolean;
}

export const REDIS_AVAILABILITY = Symbol('REDIS_AVAILABILITY');
