import 'dotenv/config';
import { z } from 'zod';

/** Set by the Vercel function entries (apps/web/api, apps/admin/api): no long-running process or local disk. */
const serverless = process.env.SERVERLESS === 'true';

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0', 'yes', 'no'])
    .optional()
    .transform((v) => (v === undefined ? def : ['true', '1', 'yes'].includes(v)));

const list = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const schema = z.object({
  SERVERLESS: bool(false),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  TRUST_PROXY: z.coerce.number().int().min(0).default(serverless ? 1 : 0),
  API_PUBLIC_URL: z
    .string()
    .url()
    // On Vercel the API is served from the website's own address.
    .default((serverless && process.env.WEB_URL) || 'http://localhost:4000'),
  WEB_URL: z.string().url().default('http://localhost:5174'),
  ADMIN_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: list,

  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27018/hms?replicaSet=rs0'),
  REDIS_URL: z.string().optional().default(''),
  QUEUE_DRIVER: z.enum(['auto', 'bullmq', 'inline']).default('auto'),
  RUN_WORKERS_IN_API: bool(true),

  /** Bearer token for GET /api/cron, which runs due recurring jobs. The endpoint is off when unset. */
  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters').optional(),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: bool(serverless),
  COOKIE_DOMAIN: z.string().optional(),
  /** 64 hex chars (32 bytes) used for AES-256-GCM encryption of channel credentials. */
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 64 hex characters'),
  /** scrypt cost exponent (N = 2^cost). 15 in production; tests lower it for speed. */
  PASSWORD_HASH_COST: z.coerce.number().int().min(10).max(20).default(15),

  UPLOAD_DIR: z.string().default('uploads'),
  /** Vercel Blob credentials, added by Vercel when a Blob store is connected. Used instead of UPLOAD_DIR when present. */
  BLOB_READ_WRITE_TOKEN: z.string().optional(),
  BLOB_STORE_ID: z.string().optional(),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(8),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: bool(false),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: bool(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),

  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_API_VERSION: z.string().default('v21.0'),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().default('en'),

  /** Interactive API documentation at /api/docs. Off in production unless enabled. */
  API_DOCS_ENABLED: bool(process.env.NODE_ENV !== 'production'),
});

export type Env = z.infer<typeof schema>;

/** Settings that are fine in development but unsafe or broken on a live server. */
export function productionIssues(env: Env, mongoConfigured: boolean): string[] {
  const issues: string[] = [];
  if (!env.COOKIE_SECURE) issues.push('COOKIE_SECURE: must be true (refresh cookies would be sent over plain HTTP)');
  for (const key of ['API_PUBLIC_URL', 'WEB_URL', 'ADMIN_URL'] as const) {
    if (!env[key].startsWith('https://')) issues.push(`${key}: must be the public https:// URL`);
  }
  if (!mongoConfigured) issues.push('MONGODB_URI: must be set');
  if (env.JWT_ACCESS_SECRET.startsWith('change-me')) issues.push('JWT_ACCESS_SECRET: still the example value');
  if (/^(.)\1+$/.test(env.ENCRYPTION_KEY)) issues.push('ENCRYPTION_KEY: still the example value');
  if (env.SERVERLESS && !env.CRON_SECRET) issues.push('CRON_SECRET: must be set (expired holds, reminders and email retries depend on it)');
  if (env.SERVERLESS && !env.BLOB_READ_WRITE_TOKEN && !env.BLOB_STORE_ID) issues.push('BLOB_READ_WRITE_TOKEN: connect a Vercel Blob store to the project (uploads cannot be kept on disk)');
  return issues;
}

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    // eslint-disable-next-line no-console
    console.error(`Invalid environment configuration:\n${issues}`);
    process.exit(1);
  }
  const env = parsed.data;
  // Browsers send origins without a path, so "https://example.com/" must match "https://example.com".
  if (env.CORS_ORIGINS.length === 0) env.CORS_ORIGINS = [env.WEB_URL, env.ADMIN_URL].map((url) => new URL(url).origin);
  if (env.NODE_ENV === 'production') {
    const issues = productionIssues(env, Boolean(process.env.MONGODB_URI));
    if (issues.length) {
      // eslint-disable-next-line no-console
      console.error(`Unsafe production configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
      process.exit(1);
    }
  }
  return env;
}

export const env = load();

export const isTest = env.NODE_ENV === 'test';
export const isProd = env.NODE_ENV === 'production';

export function queueDriver(): 'bullmq' | 'inline' {
  // Nothing stays running to consume a Redis queue.
  if (env.SERVERLESS) return 'inline';
  if (env.QUEUE_DRIVER !== 'auto') return env.QUEUE_DRIVER;
  return env.REDIS_URL ? 'bullmq' : 'inline';
}
