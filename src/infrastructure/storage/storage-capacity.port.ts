export type StorageCapacityStatus = 'ok' | 'warning' | 'blocked' | 'unknown';

export interface StorageCapacity {
  status: StorageCapacityStatus;
  usedBytes: number | null;
  objectCount: number | null;
  limitBytes: number;
  marginBytes: number;
  usableBytes: number;
  remainingBytes: number | null;
  warningPercent: number;
  checkedAt: string;
}

export interface StorageCapacityPort {
  inspect(): Promise<StorageCapacity>;
  assertCanStore(additionalBytes: number): Promise<StorageCapacity>;
}

export const STORAGE_CAPACITY = Symbol('STORAGE_CAPACITY');
