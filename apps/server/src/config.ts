import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Where `pnpm build` puts the web app. */
const DEFAULT_WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

const DEV_COOKIE_SECRET = 'dev-only-cookie-secret-change-me-0123456789';

const flag = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('127.0.0.1'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /**
     * How many proxies (load balancers) sit in front of the server, usually 1 on a hosting
     * platform. Client IPs and https are then read from the X-Forwarded-* headers those proxies
     * add; entries further back can be forged by the client, so they're ignored.
     */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
    /**
     * A header the proxy sets to the client's IP address (Fly.io: `fly-client-ip`). Only used when
     * TRUST_PROXY is set, since anyone can send it straight to the server otherwise.
     */
    CLIENT_IP_HEADER: z
      .string()
      .default('')
      .transform((v) => v.trim().toLowerCase()),
    /** The built web app to serve. Defaults to apps/web/dist in production; off otherwise. */
    WEB_DIST: z.string().default(''),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    DATABASE_URL: z.string().url().default('postgres://scitscat:scitscat@localhost:5432/scitscat'),
    /** Signs short-lived cookies (the Google sign-in handshake). Required in production. */
    COOKIE_SECRET: z.string().min(32).default(DEV_COOKIE_SECRET),
    /** The address people use to reach the app; Google redirects back to it after sign-in. */
    PUBLIC_URL: z.string().url().default('http://localhost:5173'),
    // Trimmed: a stray space or line break pasted into a secret is invisible but breaks sign-in.
    GOOGLE_CLIENT_ID: z
      .string()
      .default('')
      .transform((v) => v.trim()),
    GOOGLE_CLIENT_SECRET: z
      .string()
      .default('')
      .transform((v) => v.trim()),
    /** Overridable so tests can stand in for Google. */
    GOOGLE_AUTH_URL: z.string().url().default('https://accounts.google.com/o/oauth2/v2/auth'),
    GOOGLE_TOKEN_URL: z.string().url().default('https://oauth2.googleapis.com/token'),
    GOOGLE_ISSUER: z.string().default('https://accounts.google.com'),
    /** The owner can manage users. Matched against the verified Google email. */
    OWNER_EMAIL: z.string().default(''),
    /** Name-only login for local play-testing and automated tests. Never allowed in production. */
    DEV_LOGIN: flag,
    SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    /** How long the dealer has to press Deal before the server deals for them (decision 13). */
    AUTO_DEAL_MS: z.coerce.number().int().min(10).default(30_000),
    /** How long a bot's turn takes on average, in single player. */
    BOT_TURN_MS: z.coerce.number().int().min(1).default(2_000),
    /** How long the round's results stay up before a bot deals, in single player. */
    BOT_DEAL_MS: z.coerce.number().int().min(1).default(10_000),
    /** Game moves each user may make per 10 seconds (in bursts, or steadily). 0 turns it off. */
    RATE_LIMIT_MOVES: z.coerce.number().int().min(0).default(30),
    /** Table requests (create, join, leave, start, kick…) each user may make per minute. */
    RATE_LIMIT_TABLE: z.coerce.number().int().min(0).default(20),
    /** Chat messages each user may send per 10 seconds. */
    RATE_LIMIT_CHAT: z.coerce.number().int().min(0).default(5),
    /** HTTP requests per minute from one IP address. */
    RATE_LIMIT_HTTP: z.coerce.number().int().min(0).default(300),
    /** Sign-in attempts per minute from one IP address. */
    RATE_LIMIT_LOGIN: z.coerce.number().int().min(0).default(20),
    /** New socket connections per minute from one IP address. */
    RATE_LIMIT_SOCKETS: z.coerce.number().int().min(0).default(60),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const problem = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (env.COOKIE_SECRET === DEV_COOKIE_SECRET)
      problem('COOKIE_SECRET', 'must be set in production');
    if (env.DEV_LOGIN) problem('DEV_LOGIN', 'must not be enabled in production');
    if (!env.PUBLIC_URL.startsWith('https://'))
      problem('PUBLIC_URL', 'must be https in production');
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      problem('GOOGLE_CLIENT_ID', 'Google sign-in must be configured in production');
    }
    if (!env.GOOGLE_TOKEN_URL.startsWith('https://')) {
      problem('GOOGLE_TOKEN_URL', 'must be https in production');
    }
    if (!env.OWNER_EMAIL) problem('OWNER_EMAIL', 'must be set in production');
  });

export type Config = z.infer<typeof Env> & {
  /** The origin browsers use to reach the app, from PUBLIC_URL (e.g. https://scitscat.example). */
  publicOrigin: string;
  /** Google sign-in is available (client id and secret are set). */
  googleLogin: boolean;
  /** Cookies are marked Secure (sent over https only). */
  secureCookies: boolean;
};

/** Parse and validate configuration from environment variables. Fails fast on bad values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = Env.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  const data = result.data;
  return {
    ...data,
    OWNER_EMAIL: data.OWNER_EMAIL.trim().toLowerCase(),
    WEB_DIST: data.WEB_DIST || (data.NODE_ENV === 'production' ? DEFAULT_WEB_DIST : ''),
    publicOrigin: new URL(data.PUBLIC_URL).origin,
    googleLogin: Boolean(data.GOOGLE_CLIENT_ID && data.GOOGLE_CLIENT_SECRET),
    secureCookies: data.PUBLIC_URL.startsWith('https://'),
  };
}
