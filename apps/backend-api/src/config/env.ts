import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(200).default(10),
  REDIS_URL: z.string().optional(),
  /** HMAC secret for access tokens. >= 32 chars. Load from a secrets manager in production. */
  JWT_ACCESS_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  /** Pepper for hashing pairing codes / device tokens. */
  TOKEN_PEPPER: z.string().min(32),
  /** Optional dedicated key for MFA secrets at rest (else derived from TOKEN_PEPPER). */
  MFA_ENCRYPTION_KEY: z.string().min(32).optional(),
  /** Optional bearer token protecting GET /metrics (Prometheus). Unset = metrics disabled. */
  METRICS_TOKEN: z.string().min(16).optional(),
  /** Days of playback events / health reports to keep (retention job). */
  TELEMETRY_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  /** Comma separated origins allowed to call the API (admin-web, player-web). */
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:5173'),
  /** Public URL of the admin web app (used in QR codes for pairing). */
  ADMIN_PUBLIC_URL: z.string().url().default('http://localhost:3000'),
  PAIRING_CODE_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
  COMMAND_TTL_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
  HEARTBEAT_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
  /** Optional: enables richer YouTube metadata (duration, live, region restrictions). */
  YOUTUBE_API_KEY: z.string().optional(),
  /** Set false in tests to skip outbound metadata calls. */
  PROVIDER_METADATA_FETCH: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SCHEDULER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  INSTANCE_ID: z.string().default(`api-${process.pid}`),
  /** Max delay before queued device messages are written (batched ingestion). */
  INGEST_FLUSH_MS: z.coerce.number().int().min(1).max(1000).default(25),
  /** Force the refresh cookie's Secure flag. Unset = Secure only when NODE_ENV=production.
   *  Set false ONLY for local/LAN http setups (e.g. the one-click launcher). */
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  /** Allow "Preview on this computer": admin-created local player windows (one-click launcher only). */
  LOCAL_SCREENS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;
export function env(): Env {
  if (!cached) {
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
      throw new Error(`Invalid environment configuration:\n  ${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}
/** Secure flag for auth cookies (COOKIE_SECURE overrides the NODE_ENV default). */
export function cookieSecure(): boolean {
  const e = env();
  return e.COOKIE_SECURE ? e.COOKIE_SECURE === 'true' : e.NODE_ENV === 'production';
}
/** For tests only. */
export function resetEnvCache() {
  cached = null;
}
