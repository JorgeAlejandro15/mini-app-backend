import { validateEnv } from './env.validation';
import { loadConfiguration } from './app.config';

describe('loadConfiguration', () => {
  it('maps validated environment into typed app config', () => {
    const env = validateEnv({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      PORT: '3001',
      QVAPAY_APP_ID: 'app-id',
      QVAPAY_APP_SECRET: 'app-secret',
      CORS_ORIGINS: 'http://a.test,http://b.test',
    });

    const config = loadConfiguration(env as unknown as Record<string, unknown>);

    expect(config.port).toBe(3001);
    expect(config.nodeEnv).toBe('test');
    expect(config.http.corsOrigins).toEqual(['http://a.test', 'http://b.test']);
    expect(config.qvapay.configured).toBe(true);
    expect(config.prices.catalog30d).toBe(99);
    expect(config.storage.driver).toBe('auto');
  });

  it('coerces raw process.env strings into typed values', () => {
    const config = loadConfiguration({
      SWAGGER_ENABLED: 'false',
      TRUST_PROXY: 'false',
      THROTTLE_LIMIT: '7',
      CORS_ORIGINS: 'http://a.test',
    });

    expect(config.swaggerEnabled).toBe(false);
    expect(config.http.trustProxy).toBe(false);
    expect(config.http.throttleLimit).toBe(7);
    expect(config.http.corsOrigins).toEqual(['http://a.test']);
  });
});
