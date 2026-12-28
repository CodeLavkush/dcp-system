import 'dotenv/config';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import {
  extractDatabasePassword,
  resolveDatabaseUrl,
} from '../utils/databaseUrl.js';
import {
  extractRedisPassword,
  resolveRedisUrl,
} from '../utils/redisUrl.js';
import { getPasswordValidationError } from '../utils/password.js';

function parseOptionalBoolean(val) {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'boolean') return val;
  const normalized = String(val).trim().toLowerCase();
  if (normalized === '') return undefined;
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return normalized;
}

export function parseTrustProxy(val) {
  if (val === undefined || val === null) return false;
  if (typeof val === 'boolean') {
    if (val === true) {
      throw new Error(
        'TRUST_PROXY cannot be "true" (use "false", a hop count such as "1", or explicit trusted subnets such as "loopback,uniquelocal").'
      );
    }
    return false;
  }

  const trimmed = String(val).trim();
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  if (lower === 'false' || lower === 'off') {
    return false;
  }
  if (lower === 'true') {
    throw new Error(
      'TRUST_PROXY cannot be "true" (use "false", a hop count such as "1", or explicit trusted subnets such as "loopback,uniquelocal").'
    );
  }

  if (/^-?\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (!Number.isInteger(hops) || hops < 0 || hops > 10) {
      throw new Error('TRUST_PROXY integer hop count must be between 0 and 10.');
    }
    return hops === 0 ? false : hops;
  }

  const parts = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return false;
  }
  return parts.length === 1 ? parts[0] : parts;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  TRUST_PROXY: z.preprocess(
    parseTrustProxy,
    z.union([z.boolean(), z.number().int().min(1).max(10), z.string(), z.array(z.string())]).default(false)
  ),
  DATABASE_URL: z.string().optional().default(''),
  POSTGRES_HOST: z.string().optional(),
  POSTGRES_PORT: z.coerce.number().int().positive().optional(),
  POSTGRES_USER: z.string().optional(),
  POSTGRES_PASSWORD: z.string().optional(),
  POSTGRES_DB: z.string().optional(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  REDIS_PASSWORD: z.string().optional().default(''),
  JWT_SECRET: z.string().min(16).optional(),
  ADMIN_SECRET_CODE: z.string().optional().default(''),
  JWT_EXPIRES_IN: z.string().trim().optional().default(''),
  COOKIE_NAME: z.string().default('dcp_token'),
  COOKIE_SAME_SITE: z.preprocess(
    (val) => {
      if (val === undefined || val === null) return undefined;
      const trimmed = String(val).trim().toLowerCase();
      return trimmed === '' ? undefined : trimmed;
    },
    z.enum(['lax', 'strict', 'none']).default('lax')
  ),
  COOKIE_SECURE: z.preprocess(parseOptionalBoolean, z.boolean().optional()),
  CORS_ORIGIN: z.string().optional().default(''),
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_SECURE: z.preprocess(parseOptionalBoolean, z.boolean().optional()),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  EMAIL_FROM: z.string().optional().default(''),
  EMAIL_TRANSPORT: z.enum(['smtp', 'json']).optional(),
  ADMIN_EMAIL: z.string().email().optional().or(z.literal('')).default(''),
  SUPABASE_URL: z.string().optional().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),
  SUPABASE_STORAGE_BUCKET: z.string().optional().default(''),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().positive().max(25).default(5),
  UNBOUND_UPLOAD_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(604800)
    .default(3600),
  MAX_UNBOUND_UPLOADS_PER_USER: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(5),
  UPLOAD_CLEANUP_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(86400000)
    .default(300000),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(15 * 60 * 1000),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().min(1).max(1000).default(20),
  RATE_LIMIT_ADMIN_AUTH_MAX: z.coerce.number().int().min(1).max(500).default(10),
  RATE_LIMIT_UPLOAD_MAX: z.coerce.number().int().min(1).max(1000).default(20),
  RATE_LIMIT_UPLOAD_DELETE_MAX: z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(30),
  RATE_LIMIT_ISSUE_CREATE_MAX: z.coerce.number().int().min(1).max(1000).default(30),
  RATE_LIMIT_API_MAX: z.coerce.number().int().min(1).max(10000).default(200),
  RUN_WORKERS_IN_PROCESS: z.preprocess(parseOptionalBoolean, z.boolean().optional()),
  SWAGGER_ACCESS: z.enum(['auto', 'public', 'admin', 'disabled']).default('auto'),
  APP_URL: z.string().optional().default(''),
  FRONTEND_URL: z.string().optional().default(''),
});

const PLACEHOLDER_JWT_SECRETS = new Set([
  'change-this-in-production-min-32-characters',
  'replace-with-strong-random-jwt-secret-min-32-chars',
  'dcp-dev-only-jwt-secret-change-before-production',
]);

const WEAK_DB_PASSWORDS = new Set([
  'postgres',
  'password',
  'admin',
  '123456',
  '12345678',
  'changeme',
  'change-this-postgres-password',
]);

function isPlaceholderOrWeakSecret(secret) {
  const trimmed = String(secret || '').trim();
  const normalized = trimmed.toLowerCase();
  if (PLACEHOLDER_JWT_SECRETS.has(normalized)) {
    return true;
  }
  if (/^(.)\1+$/.test(trimmed)) {
    return true;
  }
  if (
    normalized.includes('change-this') ||
    normalized.includes('replace-with') ||
    normalized.includes('dev-only')
  ) {
    return true;
  }
  return false;
}

const WEAK_OR_PLACEHOLDER_ADMIN_SECRETS = new Set([
  'admin',
  'admin123',
  'admin1234',
  'admin12345',
  'secret',
  'secret123',
  'password',
  'password123',
  'changeme',
  '12345678',
  '1234567890',
  'your-admin-secret',
  'your-secret-code',
  'dcp-admin-dev-2026!',
  'example-admin-secret',
]);

export function getAdminSecretConfigError(sourceEnv = {}) {
  const raw = sourceEnv?.ADMIN_SECRET_CODE;
  const minLength = sourceEnv?.NODE_ENV === 'production' ? 12 : 8;
  const validationErr = getPasswordValidationError(raw, {
    label: 'ADMIN_SECRET_CODE',
    minLength,
  });
  if (validationErr) {
    return validationErr;
  }

  const normalized = String(raw).trim().toLowerCase();
  if (
    WEAK_OR_PLACEHOLDER_ADMIN_SECRETS.has(normalized) ||
    isPlaceholderOrWeakSecret(raw)
  ) {
    return 'ADMIN_SECRET_CODE cannot use a weak, repeated, or placeholder value';
  }

  return null;
}

export function assertValidAdminSecretConfig(sourceEnv = {}) {
  const errMsg = getAdminSecretConfigError(sourceEnv);
  if (errMsg) {
    throw new Error(`Invalid Admin authentication configuration: ${errMsg}`);
  }
}

export function validateBackendApiStartupConfig(appEnv = env) {
  if (appEnv.NODE_ENV === 'production') {
    if (appEnv.IS_DEFAULT_JWT_SECRET) {
      throw new Error(
        'Refusing to start in production with a default/placeholder JWT_SECRET.'
      );
    }
    assertSafeProductionUrls(appEnv);
  }
  assertValidAdminSecretConfig(appEnv);
}

export function isWeakDbPassword(password) {
  const trimmed = String(password ?? '').trim();
  const normalized = trimmed.toLowerCase();
  if (!trimmed) {
    return true;
  }
  if (WEAK_DB_PASSWORDS.has(normalized)) {
    return true;
  }
  if (
    normalized.includes('change-this') ||
    normalized.includes('replace-with')
  ) {
    return true;
  }
  return false;
}

function isPlaceholderRedisPassword(password) {
  const normalized = String(password ?? '').trim().toLowerCase();
  return (
    normalized.includes('change-this') || normalized.includes('replace-with')
  );
}

export function isPlaceholderSupabaseValue(value) {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  return (
    normalized.includes('your_project_id') ||
    normalized.includes('your-project-id') ||
    normalized.includes('<project-id>') ||
    normalized.includes('<your-project-id>') ||
    normalized.includes('your_supabase_secret_key') ||
    normalized.includes('your_supabase_service_role_key') ||
    normalized.includes('change-this') ||
    normalized.includes('replace-with')
  );
}

export function isValidSupabaseBucketName(bucketName) {
  const trimmed = String(bucketName ?? '').trim();
  if (!trimmed || trimmed.length > 63 || trimmed.includes('..')) {
    return false;
  }
  return /^[a-z0-9][a-z0-9._-]{0,62}$/.test(trimmed);
}

function validateCompleteSupabaseSettings({
  supabaseUrl,
  supabaseServiceRoleKey,
  supabaseStorageBucket,
  nodeEnv,
}) {
  if (
    isPlaceholderSupabaseValue(supabaseUrl) ||
    isPlaceholderSupabaseValue(supabaseServiceRoleKey)
  ) {
    throw new Error(
      'Supabase Storage cannot use sample placeholder values for SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.'
    );
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(supabaseUrl);
  } catch {
    throw new Error('SUPABASE_URL must be a valid URL.');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('SUPABASE_URL must use https:// or http://.');
  }
  if (nodeEnv === 'production' && parsedUrl.protocol !== 'https:') {
    throw new Error('SUPABASE_URL must use https:// in production.');
  }

  if (!isValidSupabaseBucketName(supabaseStorageBucket)) {
    throw new Error(
      'SUPABASE_STORAGE_BUCKET must be 1-63 lowercase alphanumeric characters, dots, underscores, or hyphens.'
    );
  }

  return true;
}

export function assertValidSupabaseStorageConfig(sourceEnv = {}) {
  const supabaseUrl = String(sourceEnv?.SUPABASE_URL ?? '').trim();
  const supabaseServiceRoleKey = String(
    sourceEnv?.SUPABASE_SERVICE_ROLE_KEY ?? ''
  ).trim();
  const supabaseStorageBucket = String(
    sourceEnv?.SUPABASE_STORAGE_BUCKET ?? ''
  ).trim();
  const nodeEnv = sourceEnv?.NODE_ENV || 'development';

  const missing = [];
  if (!supabaseUrl) missing.push('SUPABASE_URL');
  if (!supabaseServiceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseStorageBucket) missing.push('SUPABASE_STORAGE_BUCKET');
  if (missing.length > 0) {
    throw new Error(
      `Supabase Storage configuration is incomplete; missing: ${missing.join(', ')}.`
    );
  }

  return validateCompleteSupabaseSettings({
    supabaseUrl,
    supabaseServiceRoleKey,
    supabaseStorageBucket,
    nodeEnv,
  });
}

function resolveSupabaseEnvConfig({
  supabaseUrl,
  supabaseServiceRoleKey,
  supabaseStorageBucket,
  nodeEnv,
}) {
  const hasUrl = Boolean(supabaseUrl);
  const hasKey = Boolean(supabaseServiceRoleKey);

  // Allow non-storage scripts (such as db-init) and unconfigured local/test imports
  // when neither Supabase URL nor service-role key is supplied.
  if (!hasUrl && !hasKey) {
    return false;
  }

  return assertValidSupabaseStorageConfig({
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: supabaseServiceRoleKey,
    SUPABASE_STORAGE_BUCKET: supabaseStorageBucket,
    NODE_ENV: nodeEnv,
  });
}

export function parseJwtExpiresIn(rawExpiresIn) {
  const trimmed = String(rawExpiresIn ?? '').trim();
  if (!trimmed) {
    throw new Error('JWT_EXPIRES_IN cannot be empty.');
  }
  const normalized = /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
  let decoded;
  try {
    const sample = jwt.sign(
      { probe: true },
      'dcp-validation-probe-secret-32-chars',
      {
        algorithm: 'HS256',
        expiresIn: normalized,
      }
    );
    decoded = jwt.decode(sample);
  } catch (err) {
    throw new Error(`Invalid JWT_EXPIRES_IN "${rawExpiresIn}": ${err.message}`);
  }

  const expiresInSeconds = Number(decoded?.exp) - Number(decoded?.iat);
  if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
    throw new Error(
      `Invalid JWT_EXPIRES_IN "${rawExpiresIn}": must resolve to a positive lifetime.`
    );
  }

  return {
    expiresIn: normalized,
    expiresInSeconds,
    maxAgeMs: expiresInSeconds * 1000,
  };
}

function isLoopbackHost(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0'
    );
  } catch {
    return true;
  }
}

export function assertSafeProductionUrls(appEnv) {
  if (appEnv?.NODE_ENV !== 'production') {
    return;
  }

  const appUrl = String(appEnv.APP_URL || '').trim();
  const frontendUrl = String(appEnv.FRONTEND_URL || '').trim();
  const corsOrigins = Array.isArray(appEnv.CORS_ORIGINS) ? appEnv.CORS_ORIGINS : [];

  if (!appUrl) {
    throw new Error(
      'APP_URL must be explicitly set in production (cannot silently default to localhost).'
    );
  }
  if (!frontendUrl) {
    throw new Error(
      'FRONTEND_URL must be explicitly set in production (cannot silently default to localhost).'
    );
  }
  if (corsOrigins.length === 0) {
    throw new Error(
      'CORS_ORIGIN must be explicitly set in production (cannot silently default to localhost).'
    );
  }

  if (isLoopbackHost(appUrl)) {
    throw new Error(
      'APP_URL cannot use localhost or loopback addresses in production.'
    );
  }
  if (new URL(appUrl).protocol !== 'https:') {
    throw new Error('APP_URL must use https:// in production.');
  }
  if (isLoopbackHost(frontendUrl)) {
    throw new Error(
      'FRONTEND_URL cannot use localhost or loopback addresses in production.'
    );
  }
  if (new URL(frontendUrl).protocol !== 'https:') {
    throw new Error('FRONTEND_URL must use https:// in production.');
  }
  for (const origin of corsOrigins) {
    if (isLoopbackHost(origin)) {
      throw new Error(
        'CORS_ORIGIN cannot include localhost or loopback origins in production.'
      );
    }
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error(
        'CORS_ORIGIN must contain valid https:// origins in production.'
      );
    }
    if (parsedOrigin.protocol !== 'https:') {
      throw new Error('CORS_ORIGIN must use https:// origins in production.');
    }
  }
}

export function assertSafeProductionDbCredentials({
  databaseUrl,
  postgresPassword,
  nodeEnv,
}) {
  if (nodeEnv !== 'production') {
    return;
  }

  if (postgresPassword !== undefined && isWeakDbPassword(postgresPassword)) {
    throw new Error(
      'POSTGRES_PASSWORD cannot use default or weak credentials in production.'
    );
  }

  if (databaseUrl && String(databaseUrl).trim() !== '') {
    const dbPassword = extractDatabasePassword(databaseUrl);
    if (isWeakDbPassword(dbPassword)) {
      throw new Error(
        'DATABASE_URL cannot use empty, default, or weak PostgreSQL credentials in production.'
      );
    }
  }
}

export function loadEnv(source = process.env) {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = parsed.data;
  let resolvedDatabaseUrl = data.DATABASE_URL;
  try {
    resolvedDatabaseUrl = resolveDatabaseUrl({
      ...source,
      DATABASE_URL: data.DATABASE_URL,
    });
  } catch (err) {
    if (data.NODE_ENV === 'production') {
      throw err;
    }
  }

  let resolvedRedisUrl = resolveRedisUrl({
    redisUrl: data.REDIS_URL,
    redisPassword: data.REDIS_PASSWORD,
  });
  const resolvedRedisPassword =
    extractRedisPassword(resolvedRedisUrl) || data.REDIS_PASSWORD || '';

  if (data.NODE_ENV === 'production') {
    if (!data.JWT_SECRET) {
      throw new Error('JWT_SECRET must be set in production.');
    }
    if (data.JWT_SECRET.trim().length < 32) {
      throw new Error(
        'JWT_SECRET must be at least 32 characters in production.'
      );
    }
    if (isPlaceholderOrWeakSecret(data.JWT_SECRET)) {
      throw new Error(
        'JWT_SECRET cannot use a placeholder or default value in production.'
      );
    }
    if (
      resolvedRedisPassword &&
      isPlaceholderRedisPassword(resolvedRedisPassword)
    ) {
      throw new Error(
        'REDIS_PASSWORD cannot use a template placeholder value in production.'
      );
    }

    assertSafeProductionDbCredentials({
      databaseUrl: resolvedDatabaseUrl,
      postgresPassword: source.POSTGRES_PASSWORD,
      nodeEnv: data.NODE_ENV,
    });
  }

  const appUrl =
    data.APP_URL.trim() ||
    (data.NODE_ENV === 'production' ? '' : 'http://localhost:5000');
  const frontendUrl =
    data.FRONTEND_URL.trim() ||
    (data.NODE_ENV === 'production' ? '' : 'http://localhost:5173');
  const corsOriginRaw =
    data.CORS_ORIGIN.trim() ||
    (data.NODE_ENV === 'production' ? '' : 'http://localhost:5173');

  if (data.NODE_ENV === 'production') {
    for (const [label, urlValue] of [
      ['APP_URL', appUrl],
      ['FRONTEND_URL', frontendUrl],
    ]) {
      if (urlValue) {
        try {
          new URL(urlValue);
        } catch {
          throw new Error(`${label} must be a valid URL in production.`);
        }
      }
    }
  }

  const jwtExpiresRaw =
    data.JWT_EXPIRES_IN || (data.NODE_ENV === 'production' ? '24h' : '7d');
  const {
    expiresIn: jwtExpiresIn,
    expiresInSeconds: jwtExpiresSeconds,
    maxAgeMs: jwtCookieMaxAgeMs,
  } = parseJwtExpiresIn(jwtExpiresRaw);

  const jwtSecret =
    data.JWT_SECRET || 'dcp-dev-only-jwt-secret-change-before-production';

  const isDefaultJwtSecret = isPlaceholderOrWeakSecret(jwtSecret);

  const swaggerAccess =
    data.SWAGGER_ACCESS === 'auto'
      ? data.NODE_ENV === 'development' || data.NODE_ENV === 'test'
        ? 'public'
        : 'disabled'
      : data.SWAGGER_ACCESS;

  const supabaseUrl = data.SUPABASE_URL.trim();
  const supabaseServiceRoleKey = data.SUPABASE_SERVICE_ROLE_KEY.trim();
  const supabaseStorageBucket = data.SUPABASE_STORAGE_BUCKET.trim();
  const hasSupabaseConfig = resolveSupabaseEnvConfig({
    supabaseUrl,
    supabaseServiceRoleKey,
    supabaseStorageBucket,
    nodeEnv: data.NODE_ENV,
  });

  const hasSmtpConfig = Boolean(data.SMTP_USER && data.SMTP_PASS);
  const emailTransport =
    data.EMAIL_TRANSPORT ||
    (data.NODE_ENV === 'test' || !hasSmtpConfig ? 'json' : 'smtp');

  const smtpSecure =
    data.SMTP_SECURE !== undefined ? data.SMTP_SECURE : data.SMTP_PORT === 465;

  const runWorkersInProcess =
    data.RUN_WORKERS_IN_PROCESS !== undefined
      ? data.RUN_WORKERS_IN_PROCESS
      : data.NODE_ENV === 'development';

  const cookieSecure =
    data.COOKIE_SECURE !== undefined
      ? data.COOKIE_SECURE
      : /^https:\/\//i.test(appUrl);

  if (data.COOKIE_SAME_SITE === 'none' && !cookieSecure) {
    throw new Error(
      'Invalid environment configuration: COOKIE_SAME_SITE=none requires secure cookies (set COOKIE_SECURE=true or use an https:// APP_URL).'
    );
  }

  const corsOrigins = corsOriginRaw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (data.NODE_ENV === 'production' && corsOrigins.includes('*')) {
    throw new Error(
      'Invalid environment configuration: CORS_ORIGIN cannot include wildcard "*" when credentials are enabled in production.'
    );
  }

  return {
    ...data,
    DATABASE_URL: resolvedDatabaseUrl,
    REDIS_URL: resolvedRedisUrl,
    REDIS_PASSWORD: resolvedRedisPassword,
    APP_URL: appUrl,
    FRONTEND_URL: frontendUrl,
    CORS_ORIGIN: corsOriginRaw,
    JWT_SECRET: jwtSecret,
    ADMIN_SECRET_CODE: data.ADMIN_SECRET_CODE,
    JWT_EXPIRES_IN: jwtExpiresIn,
    JWT_EXPIRES_SECONDS: jwtExpiresSeconds,
    JWT_COOKIE_MAX_AGE_MS: jwtCookieMaxAgeMs,
    IS_DEFAULT_JWT_SECRET: isDefaultJwtSecret,
    SWAGGER_ACCESS: swaggerAccess,
    COOKIE_SECURE: cookieSecure,
    SMTP_SECURE: smtpSecure,
    EMAIL_FROM: data.EMAIL_FROM || data.SMTP_USER || 'no-reply@dcp.local',
    EMAIL_TRANSPORT: emailTransport,
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: supabaseServiceRoleKey,
    SUPABASE_STORAGE_BUCKET: supabaseStorageBucket,
    HAS_SUPABASE_CONFIG: hasSupabaseConfig,
    RUN_WORKERS_IN_PROCESS: runWorkersInProcess,
    CORS_ORIGINS: corsOrigins,
    MAX_UPLOAD_SIZE_BYTES: Math.floor(data.MAX_UPLOAD_SIZE_MB * 1024 * 1024),
  };
}

export const env = loadEnv();
export default env;
