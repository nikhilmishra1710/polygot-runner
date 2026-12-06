export interface RunLimits {
  wallTimeSec?: number;
  cpuTimeSec?: number;
  memoryMb?: number;
  pidsLimit?: number;
  fileSizeMb?: number;
}

// Keep in sync with runtime/src/model/resource_limits.rs
export const DEFAULT_LIMITS = {
  wallTimeMs: 5_000,
  cpuLimitMs: 5_000,
  memoryBytes: 96 * 1024 * 1024,
  pids: 32,
  fileSizeBytes: 10 * 1024 * 1024,
} as const;

export const DEFAULT_RUN_LIMITS = {
  wallTimeSec: DEFAULT_LIMITS.wallTimeMs / 1000,
  cpuTimeSec: DEFAULT_LIMITS.cpuLimitMs / 1000,
  memoryMb: DEFAULT_LIMITS.memoryBytes / (1024 * 1024),
  pidsLimit: DEFAULT_LIMITS.pids,
  fileSizeMb: DEFAULT_LIMITS.fileSizeBytes / (1024 * 1024),
} as const;

export function hasCustomLimits(limits: RunLimits): boolean {
  return (Object.keys(DEFAULT_RUN_LIMITS) as Array<keyof RunLimits>).some((key) => {
    const value = limits[key];
    return (
      value !== undefined &&
      !Number.isNaN(value) &&
      value !== DEFAULT_RUN_LIMITS[key]
    );
  });
}
