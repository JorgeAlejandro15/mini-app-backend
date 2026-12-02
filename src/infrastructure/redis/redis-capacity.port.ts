export type RedisCapacityStatus = 'ok' | 'warning' | 'blocked' | 'unknown';

export interface RedisCapacity {
  status: RedisCapacityStatus;
  usedCommands: number | null;
  limitCommands: number;
  marginCommands: number;
  usableCommands: number;
  remainingCommands: number | null;
  reserveCommands: number;
  warningPercent: number;
  bandwidthBytes: number | null;
  storageBytes: number | null;
  checkedAt: string | null;
}

export interface RedisCapacityPort {
  readonly enabled: boolean;
  inspect(): Promise<RedisCapacity>;
  assertCanRun(reserve: number): Promise<RedisCapacity>;
}

export const REDIS_CAPACITY = Symbol('REDIS_CAPACITY');
