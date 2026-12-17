import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z.string().optional().default(''),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_SECRET: z.string().min(16).optional(),
  JWT_EXPIRES_IN: z.string().default('7d'),
  COOKIE_NAME: z.string().default('dcp_token'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val === '') return undefined;
      return val === 'true' || val === '1';
    }),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      return val === 'true' || val === '1';
    }),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  EMAIL_FROM: z.string().optional().default(''),
  EMAIL_TRANSPORT: z.enum(['smtp', 'json']).optional(),
  ADMIN_EMAIL: z.string().email().optional().or(z.literal('')).default(''),
  ADMIN_EMAIL_MAP: z.string().optional().default(''),
  STORAGE_DRIVER: z.enum(['auto', 'r2', 'local']).default('auto'),
  R2_ENDPOINT: z.string().optional().default(''),
  R2_REGION: z.string().default('auto'),
  R2_ACCESS_KEY_ID: z.string().optional().default(''),
  R2_SECRET_ACCESS_KEY: z.string().optional().default(''),
  R2_BUCKET_NAME: z.string().optional().default(''),
  R2_PUBLIC_URL: z.string().optional().default(''),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().positive().max(25).default(5),
  RUN_WORKERS_IN_PROCESS: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      return val === 'true' || val === '1';
    }),
  SWAGGER_ACCESS: z.enum(['auto', 'public', 'admin', 'disabled']).default('auto'),
  APP_URL: z.string().default('http://localhost:5000'),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
});

function parseAdminEmailMap(raw) {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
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
  if (data.NODE_ENV === 'production' && !data.JWT_SECRET) {
    throw new Error('JWT_SECRET must be set in production.');
  }

  const jwtSecret =
    data.JWT_SECRET || 'dcp-dev-only-jwt-secret-change-before-production';

  const placeholderJwtSecrets = new Set([
    'change-this-in-production-min-32-characters',
    'replace-with-strong-random-jwt-secret-min-32-chars',
    'dcp-dev-only-jwt-secret-change-before-production',
  ]);
  const isDefaultJwtSecret = placeholderJwtSecrets.has(jwtSecret);

  const swaggerAccess =
    data.SWAGGER_ACCESS === 'auto'
      ? data.NODE_ENV === 'development' || data.NODE_ENV === 'test'
        ? 'public'
        : 'disabled'
      : data.SWAGGER_ACCESS;

  const hasR2Config = Boolean(
    data.R2_ENDPOINT &&
      data.R2_ACCESS_KEY_ID &&
      data.R2_SECRET_ACCESS_KEY &&
      data.R2_BUCKET_NAME
  );

  const storageDriver =
    data.STORAGE_DRIVER === 'auto'
      ? hasR2Config
        ? 'r2'
        : 'local'
      : data.STORAGE_DRIVER;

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
      : data.APP_URL.startsWith('https://');

  return {
    ...data,
    JWT_SECRET: jwtSecret,
    IS_DEFAULT_JWT_SECRET: isDefaultJwtSecret,
    SWAGGER_ACCESS: swaggerAccess,
    COOKIE_SECURE: cookieSecure,
    SMTP_SECURE: smtpSecure,
    EMAIL_FROM: data.EMAIL_FROM || data.SMTP_USER || 'no-reply@dcp.local',
    EMAIL_TRANSPORT: emailTransport,
    HAS_R2_CONFIG: hasR2Config,
    STORAGE_DRIVER: storageDriver,
    RUN_WORKERS_IN_PROCESS: runWorkersInProcess,
    ADMIN_EMAIL_MAP_PARSED: parseAdminEmailMap(data.ADMIN_EMAIL_MAP),
    CORS_ORIGINS: data.CORS_ORIGIN.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    MAX_UPLOAD_SIZE_BYTES: Math.floor(data.MAX_UPLOAD_SIZE_MB * 1024 * 1024),
  };
}

export const env = loadEnv();
export default env;
