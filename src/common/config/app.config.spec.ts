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
    expect(config.redis.quota.freeTierCommands).toBe(500_000);
    expect(config.redis.quota.safetyMarginCommands).toBe(50_000);
    expect(config.redis.quota.orderCommandReserve).toBe(60);
    expect(config.redis.availability.retryAttempts).toBe(2);
  });

  it('carga los defaults de protección del webhook y del bucket health', () => {
    const config = loadConfiguration({});
    expect(config.http.webhookBodyLimitBytes).toBe(16_384);
    expect(config.http.webhookRateLimitPerIp).toBe(120);
    expect(config.http.webhookRateLimitGlobal).toBe(300);
    expect(config.http.webhookRateWindowSeconds).toBe(60);
    expect(config.http.webhookMaxConcurrent).toBe(8);
    expect(config.http.webhookMaxTrackedIps).toBe(1_000);
    expect(config.http.throttleHealthLimit).toBe(30);
  });

  it('enables the Upstash gate only when all credentials are present', () => {
    const disabled = loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
    });
    expect(disabled.redis.quota.enabled).toBe(false);

    const enabled = loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      UPSTASH_EMAIL: 'dev@example.com',
      UPSTASH_API_KEY: 'read-only-key',
      UPSTASH_DATABASE_ID: 'db-1',
    });
    expect(enabled.redis.quota.enabled).toBe(true);
    expect(enabled.redis.quota.databaseId).toBe('db-1');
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

  it('derives the webhook URL from RENDER_EXTERNAL_URL', () => {
    const config = loadConfiguration({
      RENDER_EXTERNAL_URL: 'https://qvatools-api.onrender.com/',
    });

    expect(config.qvapay.webhookUrl).toBe(
      'https://qvatools-api.onrender.com/api/payments/webhook',
    );
  });

  it('prefers an explicit QVAPAY_WEBHOOK_URL', () => {
    const config = loadConfiguration({
      QVAPAY_WEBHOOK_URL: 'https://example.com/custom-webhook',
      RENDER_EXTERNAL_URL: 'https://qvatools-api.onrender.com',
    });

    expect(config.qvapay.webhookUrl).toBe('https://example.com/custom-webhook');
  });

  it('treats an empty QVAPAY_WEBHOOK_URL as absent', () => {
    const config = loadConfiguration({
      QVAPAY_WEBHOOK_URL: '',
      RENDER_EXTERNAL_URL: 'https://qvatools-api.onrender.com',
    });

    expect(config.qvapay.webhookUrl).toBe(
      'https://qvatools-api.onrender.com/api/payments/webhook',
    );
  });
});
