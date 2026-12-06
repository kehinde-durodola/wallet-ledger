import { registerAs } from '@nestjs/config';

export const appConfig = registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  redis: {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
  },
  jwt: {
    userSecret: process.env.JWT_USER_SECRET!,
    userExpiresIn: process.env.JWT_USER_EXPIRES_IN ?? '1d',
    adminSecret: process.env.JWT_ADMIN_SECRET!,
    adminExpiresIn: process.env.JWT_ADMIN_EXPIRES_IN ?? '12h',
  },
  policies: {
    signupBonusKobo: BigInt(process.env.SIGNUP_BONUS_KOBO ?? 100_000),
    maxSignupBonusBudgetKobo: BigInt(process.env.MAX_SIGNUP_BONUS_BUDGET_KOBO ?? 10_000_000),
    transferFeeKobo: BigInt(process.env.TRANSFER_FEE_KOBO ?? 1_000),
  },
}));
