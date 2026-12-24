import { plainToInstance, Transform } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export interface EnvironmentVariables {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  PERMISSION_SECRET: string;
  QVAPAY_APP_ID?: string;
  QVAPAY_APP_SECRET?: string;
  QVAPAY_API_BASE_URL: string;
  QVAPAY_WEBHOOK_URL?: string;
  RENDER_EXTERNAL_URL?: string;
  QVAPAY_WEBHOOK_TOLERANCE_SECONDS: number;
  QVAPAY_TIMEOUT_MS: number;
  QVAPAY_INVOICE_TTL_MINUTES: number;
  PRICE_CALCULATOR_CENTS: number;
  PRICE_CATALOG_30D_CENTS: number;
  PRICE_CATALOG_90D_CENTS: number;
  PRICE_QUOTE_CENTS: number;
  PRICE_QUOTE_PACK_5_CENTS: number;
  PRICE_ENTREPRENEUR_PACK_CENTS: number;
  PERMISSION_CALCULATOR_TTL_MINUTES: number;
  PERMISSION_QUOTES_TTL_MINUTES: number;
  PERMISSION_CATALOG_TTL_MINUTES: number;
  REDIS_URL?: string;
  REDIS_KEY_PREFIX: string;
  UPSTASH_EMAIL?: string;
  UPSTASH_API_KEY?: string;
  UPSTASH_DATABASE_ID?: string;
  UPSTASH_API_BASE_URL: string;
  REDIS_FREE_TIER_COMMANDS: number;
  REDIS_COMMAND_SAFETY_MARGIN: number;
  REDIS_COMMAND_WARNING_PERCENT: number;
  REDIS_ORDER_COMMAND_RESERVE: number;
  REDIS_STATS_CACHE_SECONDS: number;
  REDIS_COMMAND_TIMEOUT_MS: number;
  REDIS_RETRY_ATTEMPTS: number;
  REDIS_RETRY_BACKOFF_MS: number;
  REDIS_CIRCUIT_FAILURES: number;
  REDIS_CIRCUIT_COOLDOWN_SECONDS: number;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET?: string;
  R2_ENDPOINT?: string;
  CATALOG_STORAGE_DRIVER: 'auto' | 'memory' | 'r2';
  R2_FREE_TIER_STORAGE_BYTES: number;
  R2_STORAGE_SAFETY_MARGIN_BYTES: number;
  R2_STORAGE_WARNING_PERCENT: number;
  PUBLIC_CATALOG_BASE_URL: string;
  CORS_ORIGINS: string[];
  TRUST_PROXY: boolean;
  THROTTLE_TTL_SECONDS: number;
  THROTTLE_LIMIT: number;
  THROTTLE_CREATE_LIMIT: number;
  THROTTLE_VERIFY_LIMIT: number;
  THROTTLE_PUBLISH_LIMIT: number;
  THROTTLE_DELIVERY_LIMIT: number;
  THROTTLE_HEALTH_LIMIT: number;
  WEBHOOK_BODY_LIMIT_BYTES: number;
  WEBHOOK_RATE_LIMIT_PER_IP: number;
  WEBHOOK_RATE_LIMIT_GLOBAL: number;
  WEBHOOK_RATE_WINDOW_SECONDS: number;
  WEBHOOK_MAX_CONCURRENT: number;
  WEBHOOK_MAX_TRACKED_IPS: number;
  DELIVERY_TTL_SECONDS: number;
  DELIVERY_MAX_BYTES: number;
  DELIVERY_STORAGE_QUOTA_BYTES: number;
  SWAGGER_ENABLED: boolean;
  LOG_LEVEL: 'debug' | 'info' | 'warn' | 'error';
}

const numberWithDefault =
  (fallback: number) =>
  ({ value }: { value: unknown }) =>
    value === undefined || value === '' ? fallback : Number(value);

const booleanWithDefault =
  (fallback: boolean) =>
  ({ value }: { value: unknown }) =>
    value === undefined || value === ''
      ? fallback
      : value === true || value === 'true';

const DEFAULTS: Partial<EnvironmentVariables> = {
  NODE_ENV: 'development',
  PORT: 3000,
  TRUST_PROXY: false,
  QVAPAY_API_BASE_URL: 'https://api.qvapay.com',
  QVAPAY_WEBHOOK_TOLERANCE_SECONDS: 300,
  QVAPAY_TIMEOUT_MS: 10000,
  QVAPAY_INVOICE_TTL_MINUTES: 15,
  PRICE_CALCULATOR_CENTS: 19,
  PRICE_CATALOG_30D_CENTS: 99,
  PRICE_CATALOG_90D_CENTS: 149,
  PRICE_QUOTE_CENTS: 15,
  PRICE_QUOTE_PACK_5_CENTS: 49,
  PRICE_ENTREPRENEUR_PACK_CENTS: 149,
  PERMISSION_CALCULATOR_TTL_MINUTES: 30,
  PERMISSION_QUOTES_TTL_MINUTES: 1440,
  PERMISSION_CATALOG_TTL_MINUTES: 10080,
  REDIS_KEY_PREFIX: 'qv',
  UPSTASH_API_BASE_URL: 'https://api.upstash.com/v2',
  REDIS_FREE_TIER_COMMANDS: 500_000,
  REDIS_COMMAND_SAFETY_MARGIN: 50_000,
  REDIS_COMMAND_WARNING_PERCENT: 85,
  REDIS_ORDER_COMMAND_RESERVE: 60,
  REDIS_STATS_CACHE_SECONDS: 60,
  REDIS_COMMAND_TIMEOUT_MS: 1500,
  REDIS_RETRY_ATTEMPTS: 2,
  REDIS_RETRY_BACKOFF_MS: 150,
  REDIS_CIRCUIT_FAILURES: 3,
  REDIS_CIRCUIT_COOLDOWN_SECONDS: 15,
  CATALOG_STORAGE_DRIVER: 'auto',
  R2_FREE_TIER_STORAGE_BYTES: 10_000_000_000,
  R2_STORAGE_SAFETY_MARGIN_BYTES: 1_000_000_000,
  R2_STORAGE_WARNING_PERCENT: 85,
  PUBLIC_CATALOG_BASE_URL: 'http://localhost:5173/catalogo',
  CORS_ORIGINS: ['http://localhost:5173'],
  THROTTLE_TTL_SECONDS: 60,
  THROTTLE_LIMIT: 60,
  THROTTLE_CREATE_LIMIT: 10,
  THROTTLE_VERIFY_LIMIT: 30,
  THROTTLE_PUBLISH_LIMIT: 5,
  THROTTLE_DELIVERY_LIMIT: 10,
  THROTTLE_HEALTH_LIMIT: 30,
  WEBHOOK_BODY_LIMIT_BYTES: 16_384,
  WEBHOOK_RATE_LIMIT_PER_IP: 120,
  WEBHOOK_RATE_LIMIT_GLOBAL: 300,
  WEBHOOK_RATE_WINDOW_SECONDS: 60,
  WEBHOOK_MAX_CONCURRENT: 8,
  WEBHOOK_MAX_TRACKED_IPS: 1_000,
  DELIVERY_TTL_SECONDS: 600,
  DELIVERY_MAX_BYTES: 5 * 1024 * 1024,
  DELIVERY_STORAGE_QUOTA_BYTES: 500_000_000,
  SWAGGER_ENABLED: true,
  LOG_LEVEL: 'info',
};

const PERMISSION_SECRET_PLACEHOLDER =
  'replace-with-at-least-32-random-characters';

class EnvSchema implements EnvironmentVariables {
  @Transform(booleanWithDefault(false))
  @IsBoolean()
  TRUST_PROXY!: boolean;

  @Transform(numberWithDefault(3000))
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT!: number;

  @IsString()
  @MinLength(32)
  PERMISSION_SECRET!: string;

  @IsIn(['development', 'test', 'production'])
  NODE_ENV!: 'development' | 'test' | 'production';

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  QVAPAY_APP_ID?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  QVAPAY_APP_SECRET?: string;

  @Transform(
    ({ value }: { value: unknown }) => value ?? 'https://api.qvapay.com',
  )
  @Matches(/^https:\/\//)
  QVAPAY_API_BASE_URL!: string;

  @IsOptional()
  @Matches(/^https:\/\//)
  QVAPAY_WEBHOOK_URL?: string;

  @IsOptional()
  @Matches(/^https:\/\//)
  RENDER_EXTERNAL_URL?: string;

  @Transform(numberWithDefault(300))
  @IsInt()
  @Min(30)
  @Max(900)
  QVAPAY_WEBHOOK_TOLERANCE_SECONDS!: number;

  @Transform(numberWithDefault(10000))
  @IsInt()
  @Min(1000)
  @Max(30000)
  QVAPAY_TIMEOUT_MS!: number;

  @Transform(numberWithDefault(15))
  @IsInt()
  @Min(5)
  @Max(60)
  QVAPAY_INVOICE_TTL_MINUTES!: number;

  @Transform(numberWithDefault(19))
  @IsInt()
  @Min(1)
  PRICE_CALCULATOR_CENTS!: number;

  @Transform(numberWithDefault(99))
  @IsInt()
  @Min(1)
  PRICE_CATALOG_30D_CENTS!: number;

  @Transform(numberWithDefault(149))
  @IsInt()
  @Min(1)
  PRICE_CATALOG_90D_CENTS!: number;

  @Transform(numberWithDefault(15))
  @IsInt()
  @Min(1)
  PRICE_QUOTE_CENTS!: number;

  @Transform(numberWithDefault(49))
  @IsInt()
  @Min(1)
  PRICE_QUOTE_PACK_5_CENTS!: number;

  @Transform(numberWithDefault(149))
  @IsInt()
  @Min(1)
  PRICE_ENTREPRENEUR_PACK_CENTS!: number;

  @Transform(numberWithDefault(30))
  @IsInt()
  @Min(5)
  @Max(1440)
  PERMISSION_CALCULATOR_TTL_MINUTES!: number;

  @Transform(numberWithDefault(1440))
  @IsInt()
  @Min(60)
  @Max(10080)
  PERMISSION_QUOTES_TTL_MINUTES!: number;

  @Transform(numberWithDefault(10080))
  @IsInt()
  @Min(60)
  @Max(10080)
  PERMISSION_CATALOG_TTL_MINUTES!: number;

  @IsOptional()
  @Matches(/^rediss?:\/\//)
  REDIS_URL?: string;

  @Transform(({ value }: { value: unknown }) => value ?? 'qv')
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  REDIS_KEY_PREFIX!: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  UPSTASH_EMAIL?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  UPSTASH_API_KEY?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  UPSTASH_DATABASE_ID?: string;

  @Transform(
    ({ value }: { value: unknown }) => value ?? 'https://api.upstash.com/v2',
  )
  @Matches(/^https:\/\//)
  UPSTASH_API_BASE_URL!: string;

  @Transform(numberWithDefault(500_000))
  @IsInt()
  @Min(1)
  @Max(500_000)
  REDIS_FREE_TIER_COMMANDS!: number;

  @Transform(numberWithDefault(50_000))
  @IsInt()
  @Min(1_000)
  @Max(250_000)
  REDIS_COMMAND_SAFETY_MARGIN!: number;

  @Transform(numberWithDefault(85))
  @IsInt()
  @Min(1)
  @Max(100)
  REDIS_COMMAND_WARNING_PERCENT!: number;

  @Transform(numberWithDefault(60))
  @IsInt()
  @Min(10)
  @Max(500)
  REDIS_ORDER_COMMAND_RESERVE!: number;

  @Transform(numberWithDefault(60))
  @IsInt()
  @Min(10)
  @Max(300)
  REDIS_STATS_CACHE_SECONDS!: number;

  @Transform(numberWithDefault(1500))
  @IsInt()
  @Min(500)
  @Max(5000)
  REDIS_COMMAND_TIMEOUT_MS!: number;

  @Transform(numberWithDefault(2))
  @IsInt()
  @Min(1)
  @Max(3)
  REDIS_RETRY_ATTEMPTS!: number;

  @Transform(numberWithDefault(150))
  @IsInt()
  @Min(50)
  @Max(1000)
  REDIS_RETRY_BACKOFF_MS!: number;

  @Transform(numberWithDefault(3))
  @IsInt()
  @Min(1)
  @Max(10)
  REDIS_CIRCUIT_FAILURES!: number;

  @Transform(numberWithDefault(15))
  @IsInt()
  @Min(5)
  @Max(120)
  REDIS_CIRCUIT_COOLDOWN_SECONDS!: number;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  R2_ACCOUNT_ID?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  R2_ACCESS_KEY_ID?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  R2_SECRET_ACCESS_KEY?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  R2_BUCKET?: string;

  @IsOptional()
  @Matches(/^https:\/\//)
  R2_ENDPOINT?: string;

  @Transform(({ value }: { value: unknown }) => value ?? 'auto')
  @IsIn(['auto', 'memory', 'r2'])
  CATALOG_STORAGE_DRIVER!: 'auto' | 'memory' | 'r2';

  @Transform(numberWithDefault(10_000_000_000))
  @IsInt()
  @Min(1)
  @Max(10_000_000_000)
  R2_FREE_TIER_STORAGE_BYTES!: number;

  @Transform(numberWithDefault(1_000_000_000))
  @IsInt()
  @Min(1_000_000_000)
  R2_STORAGE_SAFETY_MARGIN_BYTES!: number;

  @Transform(numberWithDefault(85))
  @IsInt()
  @Min(1)
  @Max(100)
  R2_STORAGE_WARNING_PERCENT!: number;

  @Transform(
    ({ value }: { value: unknown }) =>
      value ?? 'http://localhost:5173/catalogo',
  )
  @IsString()
  @IsNotEmpty()
  PUBLIC_CATALOG_BASE_URL!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean)
      : Array.isArray(value)
        ? (value as string[])
        : ['http://localhost:5173'],
  )
  @IsArray()
  CORS_ORIGINS!: string[];

  @Transform(numberWithDefault(60))
  @IsInt()
  @Min(1)
  THROTTLE_TTL_SECONDS!: number;

  @Transform(numberWithDefault(60))
  @IsInt()
  @Min(1)
  THROTTLE_LIMIT!: number;

  @Transform(numberWithDefault(10))
  @IsInt()
  @Min(1)
  THROTTLE_CREATE_LIMIT!: number;

  @Transform(numberWithDefault(30))
  @IsInt()
  @Min(1)
  THROTTLE_VERIFY_LIMIT!: number;

  @Transform(numberWithDefault(5))
  @IsInt()
  @Min(1)
  THROTTLE_PUBLISH_LIMIT!: number;

  @Transform(numberWithDefault(10))
  @IsInt()
  @Min(1)
  @Max(120)
  THROTTLE_DELIVERY_LIMIT!: number;

  @Transform(numberWithDefault(30))
  @IsInt()
  @Min(1)
  @Max(120)
  THROTTLE_HEALTH_LIMIT!: number;

  @Transform(numberWithDefault(16_384))
  @IsInt()
  @Min(1024)
  @Max(65_536)
  WEBHOOK_BODY_LIMIT_BYTES!: number;

  @Transform(numberWithDefault(120))
  @IsInt()
  @Min(1)
  @Max(10_000)
  WEBHOOK_RATE_LIMIT_PER_IP!: number;

  @Transform(numberWithDefault(300))
  @IsInt()
  @Min(1)
  @Max(50_000)
  WEBHOOK_RATE_LIMIT_GLOBAL!: number;

  @Transform(numberWithDefault(60))
  @IsInt()
  @Min(1)
  @Max(300)
  WEBHOOK_RATE_WINDOW_SECONDS!: number;

  @Transform(numberWithDefault(8))
  @IsInt()
  @Min(1)
  @Max(64)
  WEBHOOK_MAX_CONCURRENT!: number;

  @Transform(numberWithDefault(1_000))
  @IsInt()
  @Min(16)
  @Max(100_000)
  WEBHOOK_MAX_TRACKED_IPS!: number;

  @Transform(numberWithDefault(600))
  @IsInt()
  @Min(60)
  @Max(3600)
  DELIVERY_TTL_SECONDS!: number;

  @Transform(numberWithDefault(5 * 1024 * 1024))
  @IsInt()
  @Min(65_536)
  @Max(5 * 1024 * 1024)
  DELIVERY_MAX_BYTES!: number;

  @Transform(numberWithDefault(500_000_000))
  @IsInt()
  @Min(10_000_000)
  @Max(2_000_000_000)
  DELIVERY_STORAGE_QUOTA_BYTES!: number;

  @Transform(booleanWithDefault(true))
  @IsBoolean()
  SWAGGER_ENABLED!: boolean;

  @Transform(({ value }: { value: unknown }) => value ?? 'info')
  @IsIn(['debug', 'info', 'warn', 'error'])
  LOG_LEVEL!: 'debug' | 'info' | 'warn' | 'error';
}

function parseHttpsUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

function isLoopbackHost(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
    hostname.toLowerCase(),
  );
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  // dotenv loads `VAR=` as an empty string. class-validator's @IsOptional()
  // only skips null/undefined, so empty optional vars would still be checked
  // against @Matches/@IsNotEmpty. Treat them as absent instead.
  const provided = Object.fromEntries(
    Object.entries(config).map(([key, value]) => [
      key,
      value === '' ? undefined : value,
    ]),
  );
  const env = plainToInstance(EnvSchema, { ...DEFAULTS, ...provided });
  const errors = validateSync(env, {
    whitelist: false,
    forbidUnknownValues: true,
  });
  const configErrors: string[] = [];

  if (env.NODE_ENV === 'production') {
    const required: Array<keyof EnvironmentVariables> = [
      'QVAPAY_APP_ID',
      'QVAPAY_APP_SECRET',
      'REDIS_URL',
      'UPSTASH_EMAIL',
      'UPSTASH_API_KEY',
      'UPSTASH_DATABASE_ID',
      'R2_ACCOUNT_ID',
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET',
    ];
    for (const key of required) {
      if (env[key] === undefined || env[key] === '')
        configErrors.push(`${key} is required`);
    }
    const permissionSecret =
      typeof env.PERMISSION_SECRET === 'string' ? env.PERMISSION_SECRET : '';
    if (permissionSecret.trim() === PERMISSION_SECRET_PLACEHOLDER) {
      configErrors.push(
        'PERMISSION_SECRET cannot be the .env.example placeholder in production',
      );
    }
    if (permissionSecret.trim().length < 32) {
      configErrors.push(
        'PERMISSION_SECRET must contain at least 32 non-whitespace characters in production',
      );
    }
    if (env.CATALOG_STORAGE_DRIVER === 'memory') {
      configErrors.push(
        'CATALOG_STORAGE_DRIVER cannot be memory in production',
      );
    }

    const catalogUrl = parseHttpsUrl(env.PUBLIC_CATALOG_BASE_URL);
    if (!catalogUrl || isLoopbackHost(catalogUrl.hostname)) {
      configErrors.push(
        'PUBLIC_CATALOG_BASE_URL must be a public https URL in production',
      );
    }

    if (env.CORS_ORIGINS.length === 0) {
      configErrors.push(
        'CORS_ORIGINS must contain at least one origin in production',
      );
    }
    for (const origin of env.CORS_ORIGINS) {
      const parsed = parseHttpsUrl(origin);
      if (
        !parsed ||
        parsed.origin !== origin ||
        isLoopbackHost(parsed.hostname)
      ) {
        configErrors.push(
          `CORS_ORIGINS contains an invalid production origin: ${origin}`,
        );
      }
    }

    const webhookUrl = env.QVAPAY_WEBHOOK_URL ?? env.RENDER_EXTERNAL_URL;
    if (!webhookUrl) {
      configErrors.push(
        'QVAPAY_WEBHOOK_URL or RENDER_EXTERNAL_URL is required in production',
      );
    }
  }

  if (env.R2_STORAGE_SAFETY_MARGIN_BYTES >= env.R2_FREE_TIER_STORAGE_BYTES) {
    configErrors.push(
      'R2_STORAGE_SAFETY_MARGIN_BYTES: the margin must be lower than R2_FREE_TIER_STORAGE_BYTES',
    );
  }

  if (env.REDIS_COMMAND_SAFETY_MARGIN >= env.REDIS_FREE_TIER_COMMANDS) {
    configErrors.push(
      'REDIS_COMMAND_SAFETY_MARGIN: the margin must be lower than REDIS_FREE_TIER_COMMANDS',
    );
  }

  if (
    env.REDIS_ORDER_COMMAND_RESERVE >=
    env.REDIS_FREE_TIER_COMMANDS - env.REDIS_COMMAND_SAFETY_MARGIN
  ) {
    configErrors.push(
      'REDIS_ORDER_COMMAND_RESERVE: the reserve must be lower than the usable commands',
    );
  }

  if (errors.length > 0 || configErrors.length > 0) {
    const detail = [
      ...errors.map(
        (error) =>
          `${error.property}: ${Object.values(error.constraints ?? {}).join(', ')}`,
      ),
      ...configErrors,
    ].join('; ');
    throw new Error(`Invalid environment configuration: ${detail}`);
  }

  return env;
}
