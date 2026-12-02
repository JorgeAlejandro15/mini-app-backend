import { SkipThrottle } from '@nestjs/throttler';

export const THROTTLER_NAMES = [
  'default',
  'create',
  'verify',
  'publish',
  'delivery',
] as const;

export type ThrottlerName = (typeof THROTTLER_NAMES)[number];

export function OnlyThrottle(
  name: ThrottlerName,
): ReturnType<typeof SkipThrottle> {
  const skip = Object.fromEntries(
    THROTTLER_NAMES.filter((candidate) => candidate !== name).map(
      (candidate) => [candidate, true],
    ),
  );
  return SkipThrottle(skip);
}
