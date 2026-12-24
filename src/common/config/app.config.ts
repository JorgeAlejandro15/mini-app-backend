import { registerAs } from '@nestjs/config';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  permission: {
    secret: string;
    issuer: 'qvatools';
    audience: 'qvatools-permission';
    calculatorTtlMinutes: number;
    quotesTtlMinutes: number;
    catalogTtlMinutes: number;
  };
  qvapay: {
    appId?: string;
    appSecret?: string;
    apiBaseUrl: string;
    webhookUrl?: string;
    webhookToleranceSeconds: number;
    timeoutMs: number;
    invoiceTtlMinutes: number;
    configured: boolean;
  };
  prices: {
    calculator: number;
    catalog30d: number;
    catalog90d: number;
    quote: number;
    quotePack5: number;
    entrepreneurPack: number;
  };
  redis: {
    url?: string;
    keyPrefix: string;
    quota: {
      enabled: boolean;
      email?: string;
      apiKey?: string;
      databaseId?: string;
      apiBaseUrl: string;
      freeTierCommands: number;
      safetyMarginCommands: number;
      warningPercent: number;
      orderCommandReserve: number;
      statsCacheSeconds: number;
    };
    availability: {
      commandTimeoutMs: number;
      retryAttempts: number;
      retryBackoffMs: number;
      circuitFailures: number;
      circuitCooldownSeconds: number;
    };
  };
  storage: {
    driver: 'auto' | 'memory' | 'r2';
    accountId?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    bucket?: string;
    endpoint?: string;
    quota: {
      storageBytes: number;
      marginBytes: number;
      warningPercent: number;
    };
    publicCatalogBaseUrl: string;
  };
  delivery: {
    ttlSeconds: number;
    maxBytes: number;
    quotaBytes: number;
  };
  http: {
    corsOrigins: string[];
    trustProxy: boolean;
    throttleTtlSeconds: number;
    throttleLimit: number;
    throttleCreateLimit: number;
    throttleVerifyLimit: number;
    throttlePublishLimit: number;
    throttleDeliveryLimit: number;
    throttleHealthLimit: number;
    webhookBodyLimitBytes: number;
    webhookRateLimitPerIp: number;
    webhookRateLimitGlobal: number;
    webhookRateWindowSeconds: number;
    webhookMaxConcurrent: number;
    webhookMaxTrackedIps: number;
  };
  swaggerEnabled: boolean;
}

export function loadConfiguration(
  values: Record<string, unknown> = process.env,
): AppConfig {
  const get = <T>(key: string): T | undefined => values[key] as T | undefined;
  const number = (key: string, fallback: number): number => {
    const raw = values[key];
    if (raw === undefined || raw === '') return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const bool = (key: string, fallback: boolean): boolean => {
    const raw = values[key];
    if (raw === undefined || raw === '') return fallback;
    return raw === true || raw === 'true';
  };
  const stringList = (key: string, fallback: string[]): string[] => {
    const raw = values[key];
    if (Array.isArray(raw)) return raw as string[];
    if (typeof raw === 'string') {
      return raw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    }
    return fallback;
  };

  const appId = get<string>('QVAPAY_APP_ID');
  const appSecret = get<string>('QVAPAY_APP_SECRET');
  const accountId = get<string>('R2_ACCOUNT_ID');
  const explicitWebhook = get<string>('QVAPAY_WEBHOOK_URL')?.trim();
  const renderExternalUrl = get<string>('RENDER_EXTERNAL_URL')?.trim();
  const webhookUrl = explicitWebhook
    ? explicitWebhook
    : renderExternalUrl
      ? `${renderExternalUrl.replace(/\/+$/, '')}/api/payments/webhook`
      : undefined;

  return {
    nodeEnv: get<AppConfig['nodeEnv']>('NODE_ENV') ?? 'development',
    port: number('PORT', 3000),
    logLevel: get<AppConfig['logLevel']>('LOG_LEVEL') ?? 'info',
    permission: {
      secret: get<string>('PERMISSION_SECRET') ?? '',
      issuer: 'qvatools',
      audience: 'qvatools-permission',
      calculatorTtlMinutes: number('PERMISSION_CALCULATOR_TTL_MINUTES', 30),
      quotesTtlMinutes: number('PERMISSION_QUOTES_TTL_MINUTES', 1440),
      catalogTtlMinutes: number('PERMISSION_CATALOG_TTL_MINUTES', 10080),
    },
    qvapay: {
      appId,
      appSecret,
      apiBaseUrl:
        get<string>('QVAPAY_API_BASE_URL') ?? 'https://api.qvapay.com',
      webhookUrl,
      webhookToleranceSeconds: number('QVAPAY_WEBHOOK_TOLERANCE_SECONDS', 300),
      timeoutMs: number('QVAPAY_TIMEOUT_MS', 10000),
      invoiceTtlMinutes: number('QVAPAY_INVOICE_TTL_MINUTES', 15),
      configured: Boolean(appId && appSecret),
    },
    prices: {
      calculator: number('PRICE_CALCULATOR_CENTS', 19),
      catalog30d: number('PRICE_CATALOG_30D_CENTS', 99),
      catalog90d: number('PRICE_CATALOG_90D_CENTS', 149),
      quote: number('PRICE_QUOTE_CENTS', 15),
      quotePack5: number('PRICE_QUOTE_PACK_5_CENTS', 49),
      entrepreneurPack: number('PRICE_ENTREPRENEUR_PACK_CENTS', 149),
    },
    redis: {
      url: get<string>('REDIS_URL'),
      keyPrefix: get<string>('REDIS_KEY_PREFIX') ?? 'qv',
      quota: {
        enabled: Boolean(
          get<string>('UPSTASH_EMAIL') &&
          get<string>('UPSTASH_API_KEY') &&
          get<string>('UPSTASH_DATABASE_ID'),
        ),
        email: get<string>('UPSTASH_EMAIL'),
        apiKey: get<string>('UPSTASH_API_KEY'),
        databaseId: get<string>('UPSTASH_DATABASE_ID'),
        apiBaseUrl:
          get<string>('UPSTASH_API_BASE_URL') ?? 'https://api.upstash.com/v2',
        freeTierCommands: number('REDIS_FREE_TIER_COMMANDS', 500_000),
        safetyMarginCommands: number('REDIS_COMMAND_SAFETY_MARGIN', 50_000),
        warningPercent: number('REDIS_COMMAND_WARNING_PERCENT', 85),
        orderCommandReserve: number('REDIS_ORDER_COMMAND_RESERVE', 60),
        statsCacheSeconds: number('REDIS_STATS_CACHE_SECONDS', 60),
      },
      availability: {
        commandTimeoutMs: number('REDIS_COMMAND_TIMEOUT_MS', 1500),
        retryAttempts: number('REDIS_RETRY_ATTEMPTS', 2),
        retryBackoffMs: number('REDIS_RETRY_BACKOFF_MS', 150),
        circuitFailures: number('REDIS_CIRCUIT_FAILURES', 3),
        circuitCooldownSeconds: number('REDIS_CIRCUIT_COOLDOWN_SECONDS', 15),
      },
    },
    storage: {
      driver:
        get<AppConfig['storage']['driver']>('CATALOG_STORAGE_DRIVER') ?? 'auto',
      accountId,
      accessKeyId: get<string>('R2_ACCESS_KEY_ID'),
      secretAccessKey: get<string>('R2_SECRET_ACCESS_KEY'),
      bucket: get<string>('R2_BUCKET'),
      endpoint:
        get<string>('R2_ENDPOINT') ??
        (accountId
          ? `https://${accountId}.r2.cloudflarestorage.com`
          : undefined),
      quota: {
        storageBytes: number('R2_FREE_TIER_STORAGE_BYTES', 10_000_000_000),
        marginBytes: number('R2_STORAGE_SAFETY_MARGIN_BYTES', 1_000_000_000),
        warningPercent: number('R2_STORAGE_WARNING_PERCENT', 85),
      },
      publicCatalogBaseUrl:
        get<string>('PUBLIC_CATALOG_BASE_URL') ??
        'http://localhost:5173/catalogo',
    },
    delivery: {
      ttlSeconds: number('DELIVERY_TTL_SECONDS', 600),
      maxBytes: number('DELIVERY_MAX_BYTES', 5 * 1024 * 1024),
      quotaBytes: number('DELIVERY_STORAGE_QUOTA_BYTES', 500_000_000),
    },
    http: {
      corsOrigins: stringList('CORS_ORIGINS', ['http://localhost:5173']),
      trustProxy: bool('TRUST_PROXY', false),
      throttleTtlSeconds: number('THROTTLE_TTL_SECONDS', 60),
      throttleLimit: number('THROTTLE_LIMIT', 60),
      throttleCreateLimit: number('THROTTLE_CREATE_LIMIT', 10),
      throttleVerifyLimit: number('THROTTLE_VERIFY_LIMIT', 30),
      throttlePublishLimit: number('THROTTLE_PUBLISH_LIMIT', 5),
      throttleDeliveryLimit: number('THROTTLE_DELIVERY_LIMIT', 10),
      throttleHealthLimit: number('THROTTLE_HEALTH_LIMIT', 30),
      webhookBodyLimitBytes: number('WEBHOOK_BODY_LIMIT_BYTES', 16_384),
      webhookRateLimitPerIp: number('WEBHOOK_RATE_LIMIT_PER_IP', 120),
      webhookRateLimitGlobal: number('WEBHOOK_RATE_LIMIT_GLOBAL', 300),
      webhookRateWindowSeconds: number('WEBHOOK_RATE_WINDOW_SECONDS', 60),
      webhookMaxConcurrent: number('WEBHOOK_MAX_CONCURRENT', 8),
      webhookMaxTrackedIps: number('WEBHOOK_MAX_TRACKED_IPS', 1_000),
    },
    swaggerEnabled: bool('SWAGGER_ENABLED', true),
  };
}

export const appConfig = registerAs('app', () =>
  loadConfiguration(process.env),
);
