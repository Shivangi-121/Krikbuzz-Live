import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const WEAK_SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /dev-only/i,
  /replace-with/i,
  /change-me/i,
  /^(.)\1+$/,
];

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),

  // Comma-separated list of allowed frontend origins for CORS
  CLIENT_URL: z
    .string()
    .default('http://localhost:5173')
    .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean))
    .pipe(z.array(z.string().url()).min(1)),

  // PostgreSQL connection string used by Prisma
  DATABASE_URL: z
    .string({ required_error: 'DATABASE_URL is required (see server/.env.example)' })
    .min(1, 'DATABASE_URL is required (see server/.env.example)')
    .refine(
      (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
      'DATABASE_URL must be a PostgreSQL connection string (postgresql://...)'
    ),

  // Redis configuration (horizontal scaling: Socket.IO adapter & distributed chat rate limiter)
  REDIS_URL: z
    .string()
    .optional()
    .transform((value) => (value && value.trim().length > 0 ? value.trim() : undefined))
    .refine(
      (value) => !value || value.startsWith('redis://') || value.startsWith('rediss://'),
      'REDIS_URL must be a Redis connection string (redis://... or rediss://...)'
    ),
  // Explicit opt-in/opt-out for single-instance local development.
  // In production, Redis is required unless explicitly disabled with REDIS_REQUIRED=false.
  REDIS_REQUIRED: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  // Express trust proxy setting (disabled by default to prevent spoofed X-Forwarded-For bypass).
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Distributed API abuse protection / AI cost-control rate limits
  CHAT_PREMOD_RATE_MAX: z.coerce.number().int().min(1).max(200).default(15),
  CHAT_PREMOD_RATE_WINDOW_MS: z.coerce.number().int().min(1000).max(300000).default(10000),
  AI_ASK_RATE_MAX: z.coerce.number().int().min(1).max(200).default(15),
  AI_ASK_RATE_WINDOW_MS: z.coerce.number().int().min(1000).max(300000).default(60000),
  ENRICHMENT_REFRESH_RATE_MAX: z.coerce.number().int().min(1).max(100).default(5),
  ENRICHMENT_REFRESH_RATE_WINDOW_MS: z.coerce.number().int().min(1000).max(300000).default(60000),
  PREDICTION_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(1000).max(600000).default(60000),
  PREDICTION_RECONCILE_LEASE_KEY: z
    .string()
    .min(1)
    .default('krikbuzz:leader:prediction-reconciliation'),
  PREDICTION_RECONCILE_LEASE_TTL_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),

  // Not consumed until the authentication milestone; validated early so misconfiguration surfaces now.
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters').optional(),

  // Ball simulator configuration (Milestone 3)
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  SIMULATOR_MATCH_ID: z.string().min(1).default('demo'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(500).max(60000).default(3000),
  SIMULATOR_LEASE_KEY: z.string().min(1).default('krikbuzz:leader:ball-simulator'),
  SIMULATOR_LEASE_TTL_MS: z.coerce.number().int().min(1000).max(300000).default(15000),
  MATCH_MAX_LEGAL_BALLS: z.coerce.number().int().min(6).max(3000).default(120),

  // External cricket data provider configuration
  CRICKET_DATA_PROVIDER: z.enum(['sportscore', 'sportmonks']).default('sportscore'),
  SPORTSCORE_API_BASE_URL: z.string().url().default('https://sportscore.com'),
  SPORTSCORE_API_KEY: z.string().optional(),
  CRICKET_API_BASE_URL: z
    .string()
    .url()
    .default('https://cricket.sportmonks.com/api/v2.0'),
  CRICKET_API_TOKEN: z.string().optional(),
  CRICKET_SYNC_INTERVAL_MS: z.coerce.number().int().min(5000).max(300000).default(30000),
  CRICKET_SYNC_LEASE_KEY: z.string().min(1).default('krikbuzz:leader:cricket-data-sync'),
  CRICKET_SYNC_LEASE_TTL_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
  CRICKET_SNAPSHOT_TTL_MS: z.coerce.number().int().min(5000).max(300000).default(90000),
  CRICKET_DETAIL_CACHE_TTL_MS: z.coerce.number().int().min(5000).max(300000).default(30000),
  CRICKET_SCORECARD_CACHE_TTL_MS: z.coerce.number().int().min(5000).max(300000).default(20000),
  CRICKET_COMMENTARY_CACHE_TTL_MS: z.coerce.number().int().min(5000).max(300000).default(15000),
  CRICKET_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(10000),

  // Groq AI configuration (Milestone 4) — keep GROQ_API_KEY exclusively server-side
  GROQ_API_KEY: z.string().optional(),
  GROQ_API_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  GROQ_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),
  GROQ_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(10000),

  // Player Enrichment Research Provider (defaults to Groq browser_search; Gemini kept behind flag)
  PLAYER_ENRICHMENT_PROVIDER: z.enum(['groq', 'gemini']).default('groq'),
  GROQ_RESEARCH_API_KEY: z.string().optional(),
  GROQ_RESEARCH_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),

  // Google Gemini Web-Grounded Player Enrichment — keep GEMINI_API_KEY exclusively server-side
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(2000).max(60000).default(20000),
  PLAYER_ENRICHMENT_CACHE_TTL_MS: z.coerce
    .number()
    .int()
    .min(60000)
    .max(604800000)
    .default(6 * 60 * 60 * 1000), // 6 hours
  PLAYER_ENRICHMENT_REQUEST_DELAY_MS: z.coerce.number().int().min(0).max(60000).default(4000),
  PLAYER_ENRICHMENT_COOLDOWN_BASE_MS: z.coerce
    .number()
    .int()
    .min(10000)
    .max(86400000)
    .default(60000), // 1 min base backoff on 429
  PLAYER_ENRICHMENT_ADMIN_TOKEN: z.string().optional(),

  // Gemini-powered AI Live Commentary Engine (separated from Groq Ask the Match)
  COMMENTARY_AI_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  COMMENTARY_LANGUAGE: z.enum(['english', 'hindi', 'hinglish']).default('english'),
  COMMENTARY_POLICY: z.enum(['highlights', 'all']).default('highlights'),
  COMMENTARY_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(1),
  COMMENTARY_MAX_QUEUE_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  COMMENTARY_MAX_PER_MATCH: z.coerce.number().int().min(1).max(500).default(40),
  // Keep demo AI commentary DISABLED by default so simulated balls never drain AI quota.
  DEMO_AI_COMMENTARY_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
}).superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production') {
    if (!data.JWT_SECRET || data.JWT_SECRET.trim().length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET is required in production and must be at least 32 characters',
      });
      return;
    }

    const trimmed = data.JWT_SECRET.trim();
    if (WEAK_SECRET_PATTERNS.some((pattern) => pattern.test(trimmed))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET is too weak or uses a placeholder value in production',
      });
    }
  }
});

export function parseEnvConfig(rawEnv: NodeJS.ProcessEnv) {
  return envSchema.safeParse(rawEnv);
}

const parsed = parseEnvConfig(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
