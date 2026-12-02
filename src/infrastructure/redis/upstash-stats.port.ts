export interface UpstashUsage {
  commandsThisMonth: number;
  bandwidthBytesThisMonth: number;
  storageBytes: number;
  checkedAt: string;
}

export interface UpstashStatsPort {
  fetch(): Promise<UpstashUsage>;
}

export const UPSTASH_STATS = Symbol('UPSTASH_STATS');
