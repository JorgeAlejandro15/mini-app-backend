import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  it('aplica defaults en desarrollo', () => {
    process.env.NODE_ENV = 'development';
    process.env.PERMISSION_SECRET = 'x'.repeat(32);
    const env = validateEnv({
      NODE_ENV: 'development',
      PERMISSION_SECRET: 'x'.repeat(32),
    });
    expect(env.PORT).toBe(3000);
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('trata REDIS_URL vacío como ausente en desarrollo', () => {
    const env = validateEnv({
      NODE_ENV: 'development',
      PERMISSION_SECRET: 'x'.repeat(32),
      REDIS_URL: '',
    });
    expect(env.REDIS_URL).toBeUndefined();
  });

  it('acepta las variables opcionales vacías del .env.example en desarrollo', () => {
    const env = validateEnv({
      NODE_ENV: 'development',
      PERMISSION_SECRET: 'x'.repeat(32),
      QVAPAY_APP_ID: '',
      QVAPAY_APP_SECRET: '',
      QVAPAY_WEBHOOK_URL: '',
      REDIS_URL: '',
      R2_ACCOUNT_ID: '',
      R2_ACCESS_KEY_ID: '',
      R2_SECRET_ACCESS_KEY: '',
      R2_BUCKET: '',
      R2_ENDPOINT: '',
    });
    expect(env.REDIS_URL).toBeUndefined();
    expect(env.QVAPAY_WEBHOOK_URL).toBeUndefined();
    expect(env.R2_ENDPOINT).toBeUndefined();
  });

  it('rechaza un REDIS_URL con formato inválido', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        PERMISSION_SECRET: 'x'.repeat(32),
        REDIS_URL: 'localhost:6379',
      }),
    ).toThrow(/REDIS_URL/);
  });

  it('convierte números y booleanos explícitamente', () => {
    const env = validateEnv({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      PORT: '3001',
      TRUST_PROXY: 'false',
    });
    expect(env.PORT).toBe(3001);
    expect(env.TRUST_PROXY).toBe(false);
  });

  it('falla en producción sin QvaPay, Redis o R2', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        PERMISSION_SECRET: 'x'.repeat(32),
      }),
    ).toThrow(/QVAPAY_APP_ID|REDIS_URL|R2_BUCKET/);
  });

  it('rechaza LOG_LEVEL inválido', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        LOG_LEVEL: 'verbose',
      }),
    ).toThrow(/LOG_LEVEL/);
  });

  it('aplica el presupuesto free-tier de R2 por defecto', () => {
    const env = validateEnv({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
    });
    expect(env.R2_FREE_TIER_STORAGE_BYTES).toBe(10_000_000_000);
    expect(env.R2_STORAGE_SAFETY_MARGIN_BYTES).toBe(1_000_000_000);
    expect(env.R2_STORAGE_WARNING_PERCENT).toBe(85);
  });

  it('rechaza un margen inferior al mínimo de seguridad', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        R2_STORAGE_SAFETY_MARGIN_BYTES: '999999999',
      }),
    ).toThrow(/R2_STORAGE_SAFETY_MARGIN_BYTES/);
  });

  it('rechaza un margen que no deja capacidad usable', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        R2_FREE_TIER_STORAGE_BYTES: '2000000000',
        R2_STORAGE_SAFETY_MARGIN_BYTES: '2000000000',
      }),
    ).toThrow(/R2_STORAGE_SAFETY_MARGIN_BYTES/);
  });

  it('rechaza un presupuesto superior al free tier', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        R2_FREE_TIER_STORAGE_BYTES: '10000000001',
      }),
    ).toThrow(/R2_FREE_TIER_STORAGE_BYTES/);
  });

  it('aplica los límites de entregas efímeras por defecto', () => {
    const env = validateEnv({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
    });
    expect(env.DELIVERY_TTL_SECONDS).toBe(600);
    expect(env.DELIVERY_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(env.DELIVERY_STORAGE_QUOTA_BYTES).toBe(500_000_000);
    expect(env.THROTTLE_DELIVERY_LIMIT).toBe(10);
  });

  it('rechaza entregas con TTL demasiado corto', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        DELIVERY_TTL_SECONDS: '30',
      }),
    ).toThrow(/DELIVERY_TTL_SECONDS/);
  });

  it('rechaza entregas por encima del body limit de 5 MiB', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        DELIVERY_MAX_BYTES: '5242881',
      }),
    ).toThrow(/DELIVERY_MAX_BYTES/);
  });

  it('rechaza una cuota de entregas demasiado pequeña', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        DELIVERY_STORAGE_QUOTA_BYTES: '9999999',
      }),
    ).toThrow(/DELIVERY_STORAGE_QUOTA_BYTES/);
  });
});
