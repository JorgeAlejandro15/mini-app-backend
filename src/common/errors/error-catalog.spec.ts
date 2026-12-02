import { ERROR_CATALOG } from './error-catalog';

describe('ERROR_CATALOG Redis capacity codes', () => {
  it('exposes a 503 for the monthly command limit', () => {
    expect(ERROR_CATALOG.REDIS_CAPACITY_EXCEEDED.statusCode).toBe(503);
    expect(ERROR_CATALOG.REDIS_CAPACITY_EXCEEDED.message).toMatch(
      /límite temporal/,
    );
  });

  it('exposes a 503 for an unverifiable Redis state', () => {
    expect(ERROR_CATALOG.REDIS_CAPACITY_UNAVAILABLE.statusCode).toBe(503);
    expect(ERROR_CATALOG.REDIS_CAPACITY_UNAVAILABLE.message).toMatch(
      /No pudimos comprobar/,
    );
  });
});
