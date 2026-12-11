export function resolveTrustProxy(
  value: string | undefined,
): 'uniquelocal' | false {
  return value === 'true' ? 'uniquelocal' : false;
}
