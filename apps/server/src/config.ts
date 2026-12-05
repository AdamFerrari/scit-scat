import { z } from 'zod';

const DEV_COOKIE_SECRET = 'dev-only-cookie-secret-change-me-0123456789';

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    /** Signs cookies. Required (and must not be the dev default) in production. */
    COOKIE_SECRET: z.string().min(32).default(DEV_COOKIE_SECRET),
    /** How long the dealer has to press Deal before the server deals for them (decision 13). */
    AUTO_DEAL_MS: z.coerce.number().int().min(10).default(30_000),
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.COOKIE_SECRET !== DEV_COOKIE_SECRET, {
    message: 'COOKIE_SECRET must be set in production',
    path: ['COOKIE_SECRET'],
  });

export type Config = z.infer<typeof Env> & {
  /** The temporary name-only login. Never available in production. */
  devLogin: boolean;
};

/** Parse and validate configuration from environment variables. Fails fast on bad values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = Env.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return { ...result.data, devLogin: result.data.NODE_ENV !== 'production' };
}
