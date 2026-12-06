import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),

  JWT_USER_SECRET: z.string().min(16, 'JWT_USER_SECRET must be at least 16 characters'),
  JWT_USER_EXPIRES_IN: z.string().min(1).default('1d'),

  JWT_ADMIN_SECRET: z.string().min(16, 'JWT_ADMIN_SECRET must be at least 16 characters'),
  JWT_ADMIN_EXPIRES_IN: z.string().min(1).default('12h'),

  SIGNUP_BONUS_KOBO: z.coerce.number().int().nonnegative().default(100_000),
  MAX_SIGNUP_BONUS_BUDGET_KOBO: z.coerce.number().int().nonnegative().default(10_000_000),
  TRANSFER_FEE_KOBO: z.coerce.number().int().nonnegative().default(1_000),

  SEED_ADMIN_EMAIL: z.string().email().default('admin@walletledger.local'),
  SEED_ADMIN_PASSWORD: z.string().min(8).default('AdminPassword123!'),
  SEED_ADMIN_NAME: z.string().min(1).default('Platform Administrator'),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${formatted}`);
  }
  return result.data;
}
