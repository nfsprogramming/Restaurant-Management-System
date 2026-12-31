import 'dotenv/config';
import { z } from 'zod';
import { assertValidCorsOrigin, LOOPBACK_HOSTS } from './cors.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  CORS_ORIGIN: z.string().default('*'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('8h'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
  API_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  API_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  ENABLE_API_DOCS: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  METRICS_TOKEN: z.string().default(''),
  // Phase 19 observability — optional. Empty DSN disables Sentry entirely.
  // SENTRY_DSN is treated as a secret (it embeds a project key) and must come
  // from the platform secret store, never from Git.
  SENTRY_DSN: z.string().default(''),
  SENTRY_RELEASE: z.string().default('dev'),
  // Novelty 2 — predictive kitchen load (deterministic baseline). All values
  // are OPERATIONAL ASSUMPTIONS adjustable per deployment, documented in
  // docs/novelty-2/02-KITCHEN-LOAD-DEFINITION.md. Nothing here is a measured
  // constant: the data model keeps no kitchen timestamps, so per-item service
  // time and capacity must be configured, not inferred.
  KITCHEN_LOAD_CAPACITY: z.coerce.number().int().min(1).max(500).default(12),
  KITCHEN_SERVICE_TIME_MIN: z.coerce.number().min(0.5).max(120).default(5),
  KITCHEN_ARRIVAL_WINDOW_MIN: z.coerce.number().int().min(5).max(240).default(30),
  KITCHEN_ARRIVAL_BUCKETS: z.coerce.number().int().min(2).max(48).default(8),
  KITCHEN_AVG_ITEMS_PER_ORDER: z.coerce.number().min(1).max(50).default(2),
  KITCHEN_PREDICTION_HORIZONS_MIN: z.string().default('10,20,30'),
  // Novelty 3 — order flow intelligence. Stage thresholds are OPERATIONAL
  // ASSUMPTIONS (absolute-duration bottleneck rule, documented in
  // docs/novelty-3/02-BOTTLENECK-DEFINITION.md): elevated/delayed minutes per
  // stage. Historical comparison activates only when the recorded corpus
  // passes the sample-size and non-degeneracy gate below.
  FLOW_QUEUE_ELEVATED_MIN: z.coerce.number().min(1).max(600).default(8),
  FLOW_QUEUE_DELAYED_MIN: z.coerce.number().min(2).max(600).default(15),
  FLOW_PREPARATION_ELEVATED_MIN: z.coerce.number().min(1).max(600).default(15),
  FLOW_PREPARATION_DELAYED_MIN: z.coerce.number().min(2).max(600).default(25),
  FLOW_SERVING_ELEVATED_MIN: z.coerce.number().min(1).max(600).default(5),
  FLOW_SERVING_DELAYED_MIN: z.coerce.number().min(2).max(600).default(10),
  FLOW_SETTLEMENT_ELEVATED_MIN: z.coerce.number().min(1).max(600).default(5),
  FLOW_SETTLEMENT_DELAYED_MIN: z.coerce.number().min(2).max(600).default(10),
  FLOW_HISTORY_MIN_SAMPLES: z.coerce.number().int().min(1).max(10_000).default(30),
  FLOW_HISTORY_MIN_MEDIAN_SECONDS: z.coerce.number().min(1).max(86_400).default(60),
  // Operational bottleneck alerts through the existing in-app notification
  // system (no new provider). Deduplication is per order+stage per process.
  FLOW_ALERTS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // Novelty 8 — offline sync. Idempotency records are retained this long so a
  // replayed offline mutation is still recognised as a duplicate.
  IDEMPOTENCY_RETENTION_HOURS: z.coerce.number().int().min(1).max(720).default(48),
  SYNC_MAX_OPERATIONS_PER_REQUEST: z.coerce.number().int().min(1).max(100).default(25),
});

export type Env = z.infer<typeof envSchema>;

/** Placeholder/test secret patterns that must never back a public deployment. */
const PLACEHOLDER_SECRET = /^(ci-only-|local-dev-|local-only|changeme|example-)/i;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const data = result.data;

  // URL format: fail with our message, not Prisma's stack, on a malformed DB URL.
  if (!/^postgres(ql)?:\/\//.test(data.DATABASE_URL)) {
    throw new Error(
      'Invalid environment configuration: DATABASE_URL must be a postgres:// or postgresql:// connection string',
    );
  }

  // Auth configuration: JWT lifetime must be a signed duration (e.g. 8h, 30m).
  if (!/^\d+(ms|s|m|h|d|w|y)$/.test(data.JWT_EXPIRES_IN)) {
    throw new Error(
      'Invalid environment configuration: JWT_EXPIRES_IN must be a duration like 8h, 30m, or 3600s',
    );
  }

  // Fail fast: CORS must never reach production as a wildcard or empty list,
  // must be canonical bare origins, and must be https outside localhost
  // verification stacks (release hardening Phase 4).
  const allowedOrigins = assertValidCorsOrigin(data.CORS_ORIGIN, data.NODE_ENV);

  // Production security floor: prevent weak bcrypt cost in live deployments.
  if (data.NODE_ENV === 'production' && data.BCRYPT_ROUNDS < 10) {
    throw new Error('Invalid environment configuration: BCRYPT_ROUNDS must be at least 10 when NODE_ENV=production');
  }

  // Configured locally ≠ configured in production: a placeholder/test secret
  // is only tolerated while every allowed origin is loopback (the local
  // verification stack). The moment a public origin is listed, refuse to boot.
  if (data.NODE_ENV === 'production') {
    const hasPublicOrigin = allowedOrigins.some((origin) => {
      try {
        return !LOOPBACK_HOSTS.has(new URL(origin).hostname);
      } catch {
        return true;
      }
    });
    if (hasPublicOrigin && PLACEHOLDER_SECRET.test(data.JWT_SECRET)) {
      throw new Error(
        'Invalid environment configuration: JWT_SECRET is a placeholder/test value but CORS_ORIGIN lists a non-loopback origin — provision a real JWT_SECRET from the secret store',
      );
    }
  }
  return data;
}

function loadEnvOrExit(): Env {
  try {
    return loadEnv();
  } catch (err) {
    // Config fails before pino exists — print one actionable line, no stack,
    // and never echo other configuration values.
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

export const env = loadEnvOrExit();
