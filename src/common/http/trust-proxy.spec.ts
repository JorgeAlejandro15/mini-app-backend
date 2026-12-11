import { resolveTrustProxy } from './trust-proxy';

describe('resolveTrustProxy', () => {
  it('trusts Render internal proxies when TRUST_PROXY is true', () => {
    expect(resolveTrustProxy('true')).toBe('uniquelocal');
  });

  it('does not trust proxies when TRUST_PROXY is false or absent', () => {
    expect(resolveTrustProxy('false')).toBe(false);
    expect(resolveTrustProxy(undefined)).toBe(false);
    expect(resolveTrustProxy('')).toBe(false);
  });
});
