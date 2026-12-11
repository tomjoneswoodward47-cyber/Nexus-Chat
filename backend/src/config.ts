// Runtime configuration. The signalling server is a standalone process, so it
// reads everything from the environment (loaded from `backend/.env` via dotenv)
// and validates it once at boot. No secret is ever hard-coded: in development an
// unset secret is generated ephemerally, and in production a missing secret is a
// hard startup failure.

import 'dotenv/config'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'

const booleanish = z
  .union([z.boolean(), z.string()])
  .transform((value) => (
    typeof value === 'boolean'
      ? value
      : ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
  ))

// PORT allows 0 so the test harness can bind an ephemeral port.
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).optional(),

  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  ALLOW_ANONYMOUS: booleanish.default(true),

  JWT_SECRET: z.string().min(32).optional(),
  JWT_TTL_SECONDS: z.coerce.number().int().positive().max(86_400).default(3600),

  // Backstop for an unanswered call: after this long in `ringing` the server
  // resolves it, so a caller that disappears cannot leave a callee ringing
  // forever. Slightly longer than the client's own 45 s ring timer so the
  // labelled client timer wins during normal operation.
  RING_TIMEOUT_SECONDS: z.coerce.number().int().positive().max(600).default(60),

  LIVEKIT_URL: z.string().min(1).default('ws://127.0.0.1:7880'),
  LIVEKIT_API_KEY: z.string().min(1).optional(),
  LIVEKIT_API_SECRET: z.string().min(1).optional(),

  REDIS_URL: z.string().min(1).optional(),

  TURN_URL: z.string().min(1).default('turn:127.0.0.1:3478'),
  TURN_USERNAME: z.string().min(1).optional(),
  TURN_CREDENTIAL: z.string().min(1).optional(),
  // Shared secret for coturn's `use-auth-secret` scheme. When set, the server
  // mints short-lived TURN credentials on demand so no static secret ever ships
  // in the client bundle.
  TURN_STATIC_AUTH_SECRET: z.string().min(1).optional(),
  TURN_TTL_SECONDS: z.coerce.number().int().positive().max(86_400).default(3600),
})

const parsed = envSchema.safeParse(process.env)
if (!parsed.success) {
  const detail = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
  throw new Error(`Invalid environment configuration — ${detail}`)
}

const env = parsed.data
const isProduction = env.NODE_ENV === 'production'

// In production a required secret must be supplied; elsewhere we mint a
// throwaway value so a fresh clone can boot and run the test suite.
function requiredSecret(name: string, value: string | undefined, bytes: number): string {
  if (value) return value
  if (isProduction) throw new Error(`${name} must be set when NODE_ENV=production`)
  return randomBytes(bytes).toString('base64url')
}

export interface AppConfig {
  readonly environment: 'development' | 'test' | 'production'
  readonly isProduction: boolean
  readonly logLevel: 'debug' | 'info' | 'warn' | 'error' | 'silent'
  readonly host: string
  readonly port: number
  readonly allowAnonymous: boolean
  readonly jwtSecret: string
  readonly jwtTtlSeconds: number
  readonly ringTimeoutSeconds: number
  readonly livekit: {
    readonly url: string
    readonly apiKey: string
    readonly apiSecret: string
  }
  readonly redisUrl: string | null
  readonly turn: {
    readonly url: string
    readonly username: string | null
    readonly credential: string | null
    readonly staticAuthSecret: string | null
    readonly ttlSeconds: number
  }
}

export const config: AppConfig = {
  environment: env.NODE_ENV,
  isProduction,
  logLevel: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
  host: env.HOST,
  port: env.PORT,
  allowAnonymous: env.ALLOW_ANONYMOUS,
  jwtSecret: requiredSecret('JWT_SECRET', env.JWT_SECRET, 48),
  jwtTtlSeconds: env.JWT_TTL_SECONDS,
  ringTimeoutSeconds: env.RING_TIMEOUT_SECONDS,
  livekit: {
    url: env.LIVEKIT_URL,
    apiKey: requiredSecret('LIVEKIT_API_KEY', env.LIVEKIT_API_KEY, 16),
    apiSecret: requiredSecret('LIVEKIT_API_SECRET', env.LIVEKIT_API_SECRET, 32),
  },
  redisUrl: env.REDIS_URL ?? null,
  turn: {
    url: env.TURN_URL,
    username: env.TURN_USERNAME ?? null,
    credential: env.TURN_CREDENTIAL ?? null,
    staticAuthSecret: env.TURN_STATIC_AUTH_SECRET ?? null,
    ttlSeconds: env.TURN_TTL_SECONDS,
  },
}
