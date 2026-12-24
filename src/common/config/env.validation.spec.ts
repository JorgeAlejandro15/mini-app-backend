import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  const productionEnv = {
    NODE_ENV: 'production',
    PERMISSION_SECRET: 'x'.repeat(32),
    PUBLIC_CATALOG_BASE_URL: 'https://qvatools.pages.dev/catalogo',
    CORS_ORIGINS: 'https://qvatools.pages.dev',
    RENDER_EXTERNAL_URL: 'https://qvatools-api.onrender.com',
    QVAPAY_APP_ID: 'app-id',
    QVAPAY_APP_SECRET: 'app-secret',
    REDIS_URL: 'rediss://default:secret@example.upstash.io:6379',
    UPSTASH_EMAIL: 'owner@example.com',
    UPSTASH_API_KEY: 'read-only-key',
    UPSTASH_DATABASE_ID: 'db-id',
    R2_ACCOUNT_ID: 'account',
    R2_ACCESS_KEY_ID: 'key',
    R2_SECRET_ACCESS_KEY: 'secret',
    R2_BUCKET: 'bucket',
  };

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

  it('rechaza límites de webhook fuera de rango', () => {
    const baseEnv = {
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
    };
    for (const [key, value] of [
      ['WEBHOOK_BODY_LIMIT_BYTES', '100'],
      ['WEBHOOK_RATE_LIMIT_PER_IP', '0'],
      ['WEBHOOK_MAX_CONCURRENT', '65'],
      ['THROTTLE_HEALTH_LIMIT', '0'],
      ['THROTTLE_HEALTH_LIMIT', '121'],
    ]) {
      expect(() => validateEnv({ ...baseEnv, [key]: value })).toThrow(
        new RegExp(key),
      );
    }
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

  it('aplica el presupuesto free-tier de Upstash por defecto', () => {
    const env = validateEnv({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
    });

    expect(env.UPSTASH_API_BASE_URL).toBe('https://api.upstash.com/v2');
    expect(env.REDIS_FREE_TIER_COMMANDS).toBe(500_000);
    expect(env.REDIS_COMMAND_SAFETY_MARGIN).toBe(50_000);
    expect(env.REDIS_COMMAND_WARNING_PERCENT).toBe(85);
    expect(env.REDIS_ORDER_COMMAND_RESERVE).toBe(60);
    expect(env.REDIS_STATS_CACHE_SECONDS).toBe(60);
    expect(env.REDIS_COMMAND_TIMEOUT_MS).toBe(1500);
    expect(env.REDIS_RETRY_ATTEMPTS).toBe(2);
    expect(env.REDIS_RETRY_BACKOFF_MS).toBe(150);
    expect(env.REDIS_CIRCUIT_FAILURES).toBe(3);
    expect(env.REDIS_CIRCUIT_COOLDOWN_SECONDS).toBe(15);
  });

  it('falla en producción sin credenciales de Upstash', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        PERMISSION_SECRET: 'x'.repeat(32),
        QVAPAY_APP_ID: 'app-id',
        QVAPAY_APP_SECRET: 'app-secret',
        REDIS_URL: 'rediss://default:secret@example.upstash.io:6379',
        R2_ACCOUNT_ID: 'account',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'secret',
        R2_BUCKET: 'bucket',
      }),
    ).toThrow(/UPSTASH_EMAIL|UPSTASH_API_KEY|UPSTASH_DATABASE_ID/);
  });

  it('rechaza un margen de comandos que no deja presupuesto usable', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        REDIS_FREE_TIER_COMMANDS: '1001',
        REDIS_COMMAND_SAFETY_MARGIN: '1001',
      }),
    ).toThrow(/REDIS_COMMAND_SAFETY_MARGIN/);
  });

  it('rechaza una reserva mayor o igual al presupuesto usable', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        REDIS_FREE_TIER_COMMANDS: '1001',
        REDIS_COMMAND_SAFETY_MARGIN: '1000',
        REDIS_ORDER_COMMAND_RESERVE: '10',
      }),
    ).toThrow(/REDIS_ORDER_COMMAND_RESERVE/);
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

  it('rechaza el placeholder público de PERMISSION_SECRET en producción', () => {
    expect(() =>
      validateEnv({
        ...productionEnv,
        PERMISSION_SECRET: 'replace-with-at-least-32-random-characters',
      }),
    ).toThrow(/PERMISSION_SECRET/);
  });

  it('rechaza el placeholder con espacios en producción', () => {
    expect(() =>
      validateEnv({
        ...productionEnv,
        PERMISSION_SECRET: ' replace-with-at-least-32-random-characters ',
      }),
    ).toThrow(/PERMISSION_SECRET/);
  });

  it('rechaza un PERMISSION_SECRET en blanco en producción', () => {
    expect(() =>
      validateEnv({
        ...productionEnv,
        PERMISSION_SECRET: ' '.repeat(32),
      }),
    ).toThrow(/PERMISSION_SECRET/);
  });

  it('acepta un secreto de 32 caracteres en producción', () => {
    expect(() =>
      validateEnv({ ...productionEnv, PERMISSION_SECRET: 'x'.repeat(32) }),
    ).not.toThrow();
  });

  it('permite el placeholder en desarrollo para no romper el .env.example', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        PERMISSION_SECRET: 'replace-with-at-least-32-random-characters',
      }),
    ).not.toThrow();
  });

  it('rechaza un catálogo público por HTTP en producción', () => {
    expect(() =>
      validateEnv({
        ...productionEnv,
        PUBLIC_CATALOG_BASE_URL: 'http://qvatools.pages.dev/catalogo',
      }),
    ).toThrow(/PUBLIC_CATALOG_BASE_URL/);
  });

  it('rechaza un catálogo público en localhost en producción', () => {
    expect(() =>
      validateEnv({
        ...productionEnv,
        PUBLIC_CATALOG_BASE_URL: 'https://localhost:5173/catalogo',
      }),
    ).toThrow(/PUBLIC_CATALOG_BASE_URL/);
  });

  it('rechaza CORS comodín en producción', () => {
    expect(() => validateEnv({ ...productionEnv, CORS_ORIGINS: '*' })).toThrow(
      /CORS_ORIGINS/,
    );
  });

  it('rechaza CORS localhost o HTTP en producción', () => {
    expect(() =>
      validateEnv({
        ...productionEnv,
        CORS_ORIGINS: 'http://localhost:5173',
      }),
    ).toThrow(/CORS_ORIGINS/);
    expect(() =>
      validateEnv({
        ...productionEnv,
        CORS_ORIGINS: 'https://qvatools.pages.dev/',
      }),
    ).toThrow(/CORS_ORIGINS/);
  });

  it('exige un webhook en producción', () => {
    const withoutRender: Record<string, unknown> = { ...productionEnv };
    delete withoutRender.RENDER_EXTERNAL_URL;

    expect(() => validateEnv(withoutRender)).toThrow(/webhook/i);
  });

  it('acepta RENDER_EXTERNAL_URL como origen del webhook', () => {
    expect(() => validateEnv(productionEnv)).not.toThrow();
  });

  it('acepta un QVAPAY_WEBHOOK_URL explícito', () => {
    const withoutRender: Record<string, unknown> = { ...productionEnv };
    delete withoutRender.RENDER_EXTERNAL_URL;

    expect(() =>
      validateEnv({
        ...withoutRender,
        QVAPAY_WEBHOOK_URL:
          'https://qvatools-api.onrender.com/api/payments/webhook',
      }),
    ).not.toThrow();
  });
});
